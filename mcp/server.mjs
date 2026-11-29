#!/usr/bin/env node
// stykanimate-mcp — the StykAnimate Model Context Protocol server.
//
// Gives any MCP client (Claude Desktop, Cursor, VS Code, …) everything needed
// to choreograph, VFX, score and export a complete stick-figure fight as a
// `.styk` project the StykAnimate app opens directly — no Python, no browser
// automation, no engine build. Poses are validated against anatomical joint
// limits (no backward-bending knees) with the app's own tween maths, and the
// finished document passes the app's own validators before it is written.
//
// Run: node mcp/server.mjs      (or `npx stykanimate-mcp` from the repo root)

import {mkdirSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createStdioServer} from './lib/rpc.mjs';
import {loadActions, action, resolveAction, sampleAt, catalogueEntry} from './lib/actions.mjs';
import {poseViolations, clampPose} from './lib/constraints.mjs';
import {JOINTS, GUARD_POSE, mirrorPose} from './lib/figure.mjs';
import {createFight, scheduleBeat, addReactions, buildTimelines, sampleFighter} from './lib/choreo.mjs';
import {emptyProject, addFighterFigure, compileFight, validateProject, saveProject, loadProject, HIP_Y} from './lib/project.mjs';
import {presetClip, presetCatalogue, presetForImpact, hasPreset} from './lib/vfx.mjs';
import {SFX_CATALOGUE, sfxForImpact} from './lib/sfx-synth.mjs';
import {addSfx} from './lib/audio.mjs';
import {renderFrameSvg, renderContactSheetSvg, asciiPose} from './lib/preview.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const lib = loadActions();

// --- Session state ----------------------------------------------------------
const state = {
  project: null,
  fight: null,
  timelines: null,
  totalTicks: 0,
  path: null,
};

const FIGHTER_COLORS = {
  blue: [13, 153, 255],
  red: [255, 64, 64],
  black: [34, 34, 40],
  gray: [120, 126, 140],
  white: [235, 238, 245],
  green: [64, 200, 120],
};

function ensureFight() {
  if (!state.fight) throw new Error('no fight in progress — call create_project first');
}
function findFighter(idOrName) {
  ensureFight();
  const f = state.fight.fighters.find(f => f.id === idOrName || f.name === idOrName || String(f.uid) === String(idOrName));
  if (!f) throw new Error(`unknown fighter '${idOrName}' — fighters: ${state.fight.fighters.map(f => f.name).join(', ')}`);
  return f;
}

// --- Tools ------------------------------------------------------------------
const tools = {

  create_project: {
    description: 'Start a fight project. Creates the document, the fighters (classic 10-segment stickmen) and the choreography state. Default: Blue (kung fu hero, left, facing right) vs Red (brawler villain, right, facing left) on a 960x540 stage at 24 fps.',
    inputSchema: {type: 'object', properties: {
      name: {type: 'string', description: 'Project name'},
      fps: {type: 'number', default: 24},
      width: {type: 'number', default: 960},
      height: {type: 'number', default: 540},
      fighters: {type: 'array', description: 'Fighters; defaults to Blue vs Red', items: {type: 'object', properties: {
        name: {type: 'string'},
        color: {type: 'string', enum: [...Object.keys(FIGHTER_COLORS)]},
        rgb: {type: 'array', items: {type: 'number'}, description: 'Override color [r,g,b]'},
        x: {type: 'number', description: 'Starting position on the stage (0..width)'},
        facing: {type: 'integer', enum: [-1, 1], description: '-1 faces left, 1 faces right'},
        style: {type: 'string', enum: ['kungfu', 'brawler'], description: 'kungfu = quick technical hero, brawler = heavy villain'},
      }}},
    }},
    run({name = 'Untitled fight', fps = 24, width = 960, height = 540, fighters} = {}) {
      const list = fighters ?? [
        {name: 'Blue', color: 'blue', x: Math.round(width * 0.33), facing: 1, style: 'kungfu'},
        {name: 'Red', color: 'red', x: Math.round(width * 0.67), facing: -1, style: 'brawler'},
      ];
      state.project = emptyProject({name, width, height, fps});
      state.fight = createFight(list.map((f, i) => ({
        ...f,
        rgb: f.rgb ?? FIGHTER_COLORS[f.color ?? (i === 0 ? 'blue' : 'red')] ?? FIGHTER_COLORS.blue,
        x: f.x ?? Math.round(width * (i === 0 ? 0.33 : 0.67)),
        facing: f.facing ?? (i === 0 ? 1 : -1),
      })), {fps});
      state.fight.fighters.forEach((f, i) => addFighterFigure(state.project, f, i));
      state.timelines = null;
      return {
        text: `Project '${name}' created: ${state.fight.fighters.map(f => `${f.name} (x=${f.x}, faces ${f.facing === 1 ? 'right' : 'left'}, ${f.style})`).join(' vs ')} at ${fps} fps.`,
        project: {fighters: state.fight.fighters.map(f => ({id: f.id, name: f.name, uid: f.uid, x: f.x, facing: f.facing})), fps, width, height},
      };
    },
  },

  load_project: {
    description: 'Read an existing .styk/.json project file and make it the active project (for inspection and re-saving). Re-choreographing works from create_project.',
    inputSchema: {type: 'object', required: ['path'], properties: {path: {type: 'string'}}},
    run({path}) {
      const project = loadProject(resolve(path));
      state.project = project;
      state.fight = null;
      state.timelines = null;
      return {text: `Loaded '${path}': ${project.keyframes?.length ?? 0} keyframes, ${project.figure_types?.length ?? 0} figures, ${project.fps} fps.`};
    },
  },

  save_project: {
    description: 'Validate and write the active project as a plain-JSON .styk document the StykAnimate app opens directly (File → Open). Run choreograph first if you created a fight.',
    inputSchema: {type: 'object', required: ['path'], properties: {path: {type: 'string', description: 'Destination path, e.g. fight.styk'}}},
    async run({path}) {
      if (!state.project) throw new Error('no active project');
      const problems = await validateProject(state.project);
      if (problems.length) throw new Error(`the project failed validation: ${problems.join('; ')}`);
      const full = resolve(path);
      const {bytes} = saveProject(state.project, full);
      state.path = full;
      const seconds = ((state.project.keyframes.reduce((sum, f) => sum + f.duration_raw, 0)) / (state.project.fps ?? 24)).toFixed(1);
      return {text: `Saved ${full} (${(bytes / 1024).toFixed(0)} KiB, ${state.project.keyframes.length} keyframes, ${seconds}s). Open it in StykAnimate with File → Open.`};
    },
  },

  list_actions: {
    description: 'List the combat action library: punches, kicks, kung fu moves, defense, reactions, acrobatics and power moves. Each action lists its duration, impact ticks and difficulty.',
    inputSchema: {type: 'object', properties: {
      category: {type: 'string', enum: lib.categories},
      search: {type: 'string'},
    }},
    run({category, search} = {}) {
      let entries = [...lib.byId.values()].map(catalogueEntry);
      if (category) entries = entries.filter(e => e.category === category);
      if (search) entries = entries.filter(e => (e.id + ' ' + e.name + ' ' + e.tags.join(' ')).toLowerCase().includes(search.toLowerCase()));
      return {text: `${entries.length} actions. Categories: ${lib.categories.join(', ')}. Use describe_action for full detail.`,
        actions: entries};
    },
  },

  describe_action: {
    description: 'Full detail of one action: every key pose (named joints, degrees), root motion, impact ticks and easing.',
    inputSchema: {type: 'object', required: ['id'], properties: {id: {type: 'string'}}},
    run({id}) {
      const a = action(id, lib);
      return {text: `${a.name} (${a.category}, ${a.duration} ticks): ${a.description}`,
        action: {...catalogueEntry(a), keys: a.keys.map(k => ({t: k.t, ease: k.ease, dx: k.dx, dy: k.dy, pose: k.pose}))}};
    },
  },

  apply_action: {
    description: 'Schedule one action for one fighter at a tick (schedules only; run choreograph to compile everything into the document). Returns the end tick.',
    inputSchema: {type: 'object', required: ['fighter', 'action', 'atTick'], properties: {
      fighter: {type: 'string'}, action: {type: 'string'}, atTick: {type: 'number'},
      speed: {type: 'number', description: 'Playback speed multiplier (2 = twice as fast)'},
      mirror: {type: 'boolean', description: 'Play mirrored (defaults to the fighter\'s facing)'},
      hold: {type: 'number', description: 'Ticks to hold the end pose'},
    }},
    run({fighter, action: actionId, atTick, speed, mirror, hold}) {
      ensureFight();
      const result = scheduleBeat(state.fight, lib, {fighter, action: actionId, atTick, speed, mirror, hold});
      return {text: `${actionId} scheduled for ${fighter} at tick ${result.start}, ends ${result.end}. Run choreograph (or choreograph with no new beats) to compile.`, ...result};
    },
  },

  set_pose: {
    description: 'The joint-dragging tool: set or nudge one fighter\'s pose at a tick, in degrees, by friendly joint names (torso, head, armLUpper, armLFore, armRUpper, armRFore, legLThigh, legLShin, legRThigh, legRShin). Angles are absolute, y-down (-90 = straight up). The pose is checked against joint limits; pass fix: true to auto-clamp.',
    inputSchema: {type: 'object', required: ['fighter', 'tick', 'pose'], properties: {
      fighter: {type: 'string'}, tick: {type: 'number'},
      pose: {type: 'object', description: 'Joint → degrees', additionalProperties: {type: 'number'}},
      mode: {type: 'string', enum: ['replace', 'nudge'], default: 'replace'},
      fix: {type: 'boolean', description: 'Clamp into the joint limits instead of failing'},
      hold: {type: 'number', description: 'Ticks to hold the pose (default until next beat or 8)'},
    }},
    run({fighter: fighterId, tick, pose, mode = 'replace', fix = false, hold}) {
      ensureFight();
      const fighter = findFighter(fighterId);
      const current = state.timelines
        ? sampleFighter(state.timelines.find(t => t.fighter === fighter), tick)
        : {pose: fighter.facing === 1 ? mirrorPose(GUARD_POSE) : GUARD_POSE};
      const base = current.pose ?? GUARD_POSE;
      const merged = mode === 'nudge'
        ? Object.fromEntries(JOINTS.map(j => [j, (base[j] ?? 0) + (pose[j] ?? 0)]))
        : {...base, ...pose};
      for (const [joint, value] of Object.entries(merged)) {
        if (!JOINTS.includes(joint)) throw new Error(`unknown joint '${joint}' — joints: ${JOINTS.join(', ')}`);
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`joint '${joint}' needs a number of degrees`);
      }
      let poseFinal = merged;
      const violations = poseViolations(poseFinal, {facing: fighter.facing});
      if (violations.length && fix) poseFinal = clampPose(poseFinal);
      else if (violations.length) {
        throw new Error('pose violates joint limits: ' + violations.map(v => `${v.label} ${v.hint} (${v.value}°)`).join('; ') + '. Pass fix: true to clamp.');
      }
      // A pose override is a single-key action segment in the timeline.
      fighter.beats.push({start: Math.max(0, Math.round(tick)), end: Math.max(0, Math.round(tick)) + (hold ?? 8),
        resolved: {keys: [{t: 0, ease: 'auto', dx: 0, dy: 0, pose: poseFinal}], duration: 0, impact: []},
        id: 'pose', cut: false});
      return {text: `${fighter.name} pose set at tick ${tick}. Compile with choreograph to see it.`, pose: poseFinal};
    },
  },

  get_pose: {
    description: 'Read a fighter\'s interpolated pose at a tick: friendly joint angles in degrees plus the root position.',
    inputSchema: {type: 'object', required: ['fighter', 'tick'], properties: {fighter: {type: 'string'}, tick: {type: 'number'}}},
    run({fighter: fighterId, tick}) {
      ensureFight();
      const fighter = findFighter(fighterId);
      if (!state.timelines) return {text: 'no compiled timeline yet — run choreograph first'};
      const s = sampleFighter(state.timelines.find(t => t.fighter === fighter), tick);
      return {text: `${fighter.name} at tick ${tick} (${s.action}):`, pose: s.pose, root: {x: fighter.x + s.dx, y: HIP_Y + s.dy}};
    },
  },

  choreograph: {
    description: 'Compile the fight into the document. Takes a beat list (or compiles what was scheduled with apply_action/set_pose), auto-cuts reactions on every impact (nobody takes a hit without reacting), fills every idle gap with the fighters\' guard loops (nobody stands still), and can auto-place impact VFX, SFX and camera shake. Returns the beat map and the impact table.',
    inputSchema: {type: 'object', properties: {
      beats: {type: 'array', items: {type: 'object', required: ['fighter', 'action', 'atTick'], properties: {
        fighter: {type: 'string'}, action: {type: 'string'}, atTick: {type: 'number'},
        speed: {type: 'number'}, mirror: {type: 'boolean'}, hold: {type: 'number'},
      }}},
      autoReact: {type: 'boolean', default: true, description: 'Cut reactions into every impact'},
      autoVfx: {type: 'boolean', default: true, description: 'Add the matching impact effect at every impact tick'},
      autoSfx: {type: 'boolean', default: true, description: 'Embed the matching impact sound at every impact tick'},
      autoCamera: {type: 'boolean', default: true, description: 'Follow both fighters with the camera; shake on heavy hits'},
    }},
    run(params = {}) {
      ensureFight();
      for (const beat of params.beats ?? []) scheduleBeat(state.fight, lib, beat);
      if (params.autoReact !== false) addReactions(state.fight, lib);
      const {timelines, totalTicks, warnings} = buildTimelines(state.fight, lib);
      state.timelines = timelines;
      state.totalTicks = totalTicks;
      const stats = compileFight(state.project, timelines, totalTicks);
      if (params.autoVfx !== false) {
        for (const impact of state.fight.impacts) {
          const preset = presetForImpact(impact);
          state.project._styk.vfxClips.clips.push(presetClip(preset, {kind: 'figure', uid: impact.defenderUid}, {atTick: impact.tick}));
        }
      }
      if (params.autoSfx !== false) {
        for (const impact of state.fight.impacts) {
          addSfx(state.project, sfxForImpact(impact), {tick: impact.tick, gain: 0.6 + impact.power * 0.6});
        }
      }
      if (params.autoCamera !== false) {
        const uids = state.fight.fighters.map(f => ({uid: f.uid, weight: 1}));
        state.project._styk.cameraMotion.clips.push({
          id: `motion-follow-${state.project._styk.cameraMotion.clips.length + 1}`, type: 'follow',
          start: 0, duration: totalTicks, enabled: true, targets: uids,
          params: {strength: 1, followX: 1, followY: 0.6, offsetX: 0, offsetY: 0, lag: 5, deadZone: 0.1,
            lookAhead: 3, zoomFit: 0.6, padding: 0.15, maxZoom: 2.5, fadeIn: 4, fadeOut: 5},
        });
        for (const impact of state.fight.impacts.filter(i => i.power >= 0.6)) {
          state.project._styk.cameraMotion.clips.push({
            id: `motion-shake-${state.project._styk.cameraMotion.clips.length + 1}`, type: 'shake',
            start: impact.tick, duration: 6, enabled: true,
            params: {strength: impact.power, moveX: 10 + 18 * impact.power, moveY: 8 + 12 * impact.power, roll: 1,
              zoom: 0.04, frequency: 9, roughness: 0.5, direction: 0, recovery: 4, phase: 0, fadeIn: 1, fadeOut: 3, seed: impact.tick},
          });
        }
      }
      return {
        text: `Fight compiled: ${stats.frames} keyframes over ${totalTicks} ticks (${(totalTicks / (state.project.fps ?? 24)).toFixed(1)}s), ${state.fight.impacts.length} impacts.` + (warnings.length ? ` Warnings: ${warnings.join(' | ')}` : ''),
        stats, impacts: state.fight.impacts, warnings,
        beats: state.fight.fighters.map(f => ({fighter: f.name, beats: f.beats.map(b => ({action: b.id, start: b.start}))})),
      };
    },
  },

  add_vfx: {
    description: 'Add a VFX clip to the project from the app\'s preset catalogue — the combat pack (Punch/Kick/Heavy impact, Ground slam, Impact sparks, Dust kick, Speed blur, Power burst, Energy charge, Dark power up, Energy blast, Lightning strike, Hero/Villain aura, Battle heat, Midnight duel) plus every built-in preset.',
    inputSchema: {type: 'object', required: ['preset', 'atTick'], properties: {
      preset: {type: 'string'}, atTick: {type: 'number'},
      target: {type: 'string', description: 'Fighter name/uid, or "scene"'},
      duration: {type: 'number'}, strength: {type: 'number'},
      fadeIn: {type: 'number'}, fadeOut: {type: 'number'},
      params: {type: 'object', description: 'Per-effect parameter overrides: {"0": {"angle": 25}}'},
    }},
    run({preset, atTick, target = 'scene', duration, strength, fadeIn, fadeOut, params}) {
      if (!state.project) throw new Error('no active project');
      if (!hasPreset(preset)) throw new Error(`unknown preset '${preset}'`);
      let vfxTarget;
      if (target === 'scene') vfxTarget = {kind: 'scene'};
      else {
        const fighter = state.fight ? findFighter(target) : null;
        if (!fighter) throw new Error(`unknown target '${target}' — use "scene" or a fighter name`);
        vfxTarget = {kind: 'figure', uid: fighter.uid};
      }
      const clip = presetClip(preset, vfxTarget, {atTick, duration, strength, fadeIn, fadeOut,
        params: params ? Object.fromEntries(Object.entries(params).map(([k, v]) => [Number(k), v])) : undefined});
      state.project._styk.vfxClips.clips.push(clip);
      return {text: `${preset} added${target === 'scene' ? ' to the scene' : ` on ${target}`} at tick ${atTick} (${clip.duration} ticks).`};
    },
  },

  add_sfx: {
    description: 'Embed a synthesized sound effect at a tick. The pack: punch-light, punch-heavy, hit-flesh, kick, whoosh, whoosh-heavy, block, impact-heavy, shockwave, land, dash, clash, power-charge, power-burst, zap, dark-charge, dark-burst. All generated locally, 48 kHz stereo WAV embedded in the project.',
    inputSchema: {type: 'object', required: ['sound', 'atTick'], properties: {
      sound: {type: 'string'}, atTick: {type: 'number'},
      gain: {type: 'number', default: 1}, fadeIn: {type: 'number', default: 0}, fadeOut: {type: 'number', default: 0},
    }},
    run({sound, atTick, gain = 1, fadeIn = 0, fadeOut = 0}) {
      if (!state.project) throw new Error('no active project');
      const added = addSfx(state.project, sound, {tick: atTick, gain, fadeIn, fadeOut});
      return {text: `${sound} embedded at tick ${atTick} (${added.startSeconds.toFixed(2)}s, ${added.duration.toFixed(2)}s long).`};
    },
  },

  set_camera: {
    description: 'Camera work: a static framing (x/y/zoom keys) or a motion preset — follow-duo tracks both fighters, impact-shake adds a heavy shake, dramatic-zoom pushes in over a range of ticks.',
    inputSchema: {type: 'object', properties: {
      preset: {type: 'string', enum: ['static', 'follow-duo', 'impact-shake', 'dramatic-zoom']},
      atTick: {type: 'number'}, duration: {type: 'number'},
      x: {type: 'number'}, y: {type: 'number'},
      zoom: {type: 'number', description: 'Viewport scale; smaller zooms in (0.5 = 2x)'},
    }},
    run({preset = 'static', atTick = 0, duration = 24, x = 0, y = 0, zoom = 1}) {
      if (!state.project) throw new Error('no active project');
      const motion = state.project._styk.cameraMotion;
      if (preset === 'static') {
        // Apply to the keyframes covering atTick..atTick+duration.
        let applied = 0;
        let tickCursor = 0;
        for (const frame of state.project.keyframes) {
          if (tickCursor >= atTick && tickCursor < atTick + duration) {
            frame.camera = {is_default: false, x: Math.round(x), y: Math.round(y), scale: Math.max(0.05, zoom), angle_rad: 0};
            applied++;
          }
          tickCursor += frame.duration_raw;
        }
        return {text: `Static camera applied to ${applied} keyframes from tick ${atTick}.`};
      }
      if (preset === 'follow-duo') {
        const uids = (state.fight?.fighters ?? []).map(f => ({uid: f.uid, weight: 1}));
        motion.clips.push({id: `motion-follow-${motion.clips.length + 1}`, type: 'follow', start: Math.round(atTick),
          duration: Math.round(duration), enabled: true, targets: uids,
          params: {strength: 1, followX: 1, followY: 0.6, offsetX: 0, offsetY: 0, lag: 5, deadZone: 0.1, lookAhead: 3,
            zoomFit: 0.6, padding: 0.15, maxZoom: 2.5, fadeIn: 4, fadeOut: 5}});
        return {text: `Follow camera added from tick ${atTick} for ${duration} ticks.`};
      }
      if (preset === 'impact-shake') {
        motion.clips.push({id: `motion-shake-${motion.clips.length + 1}`, type: 'shake', start: Math.round(atTick),
          duration: Math.round(duration), enabled: true,
          params: {strength: 1, moveX: 24, moveY: 16, roll: 2, zoom: 0.05, frequency: 8, roughness: 0.5,
            direction: 0, recovery: 5, phase: 0, fadeIn: 1, fadeOut: 4, seed: 1}});
        return {text: `Impact shake added at tick ${atTick}.`};
      }
      // dramatic-zoom
      motion.clips.push({id: `motion-zoom-${motion.clips.length + 1}`, type: 'pulse', start: Math.round(atTick),
        duration: Math.round(duration), enabled: true,
        params: {strength: 1, moveX: 0, moveY: 0, roll: 0, zoom: 0.18, frequency: 0.5, roughness: 0.2,
          direction: 0, recovery: 8, phase: 0, fadeIn: 2, fadeOut: 6, seed: 2}});
      return {text: `Dramatic zoom added at tick ${atTick}.`};
    },
  },

  set_background: {
    description: 'Set the stage backdrop: a preset mood (midnight, void, dojo, sunset) or a custom solid/gradient.',
    inputSchema: {type: 'object', properties: {
      style: {type: 'string', enum: ['midnight', 'void', 'dojo', 'sunset']},
      colorA: {type: 'string', description: '#rrggbb for custom gradients (with style omitted)'},
      colorB: {type: 'string'},
    }},
    run({style = 'midnight', colorA, colorB}) {
      if (!state.project) throw new Error('no active project');
      const presets = {
        midnight: {kind: 3, color_a: 0xff1b2440, color_b: 0xff05070f, x1: 0.5, y1: 0, x2: 0.5, y2: 1, name: 'Midnight'},
        void: {kind: 2, color: 0xff07080d, name: 'Void'},
        dojo: {kind: 3, color_a: 0xff3a3352, color_b: 0xff191627, x1: 0.5, y1: 0, x2: 0.5, y2: 1, name: 'Dojo'},
        sunset: {kind: 3, color_a: 0xff4a2c52, color_b: 0xffc25e3a, x1: 0.5, y1: 0, x2: 0.5, y2: 1, name: 'Sunset'},
      };
      let background = presets[style];
      if (colorA && colorB) {
        background = {kind: 3, color_a: argb(colorA), color_b: argb(colorB), x1: 0.5, y1: 0, x2: 0.5, y2: 1, name: 'Custom'};
      }
      const id = (state.project.backgrounds.reduce((m, b) => Math.max(m, b.background_id), 0) || 0) + 1;
      state.project.backgrounds.push({background_id: id, ...background});
      for (const frame of state.project.keyframes) frame.background_id = id;
      return {text: `Background '${background.name}' set on ${state.project.keyframes.length} keyframes.`};
    },
  },

  preview: {
    description: 'Render preview frames of the fight as SVG files (openable in any browser) and return ASCII sketches for a quick in-terminal look. Run after choreograph.',
    inputSchema: {type: 'object', properties: {
      from: {type: 'number'}, to: {type: 'number'}, step: {type: 'number', default: 4},
      ticks: {type: 'array', items: {type: 'number'}, description: 'Explicit ticks (wins over from/to)'},
      path: {type: 'string', description: 'Output directory (default ./preview)'},
      contactSheet: {type: 'boolean', default: true, description: 'Also write one contact-sheet SVG of all frames'},
      ascii: {type: 'boolean', default: true, description: 'Include ASCII sketches in the reply (first 3 ticks)'},
    }},
    run({from = 0, to, step = 4, ticks, path = './preview', contactSheet = true, ascii = true} = {}) {
      if (!state.timelines) throw new Error('nothing to preview — run choreograph first');
      const list = ticks ?? range(from, to ?? state.totalTicks, step);
      const frames = list.map(tick => {
        const fighters = state.timelines.map(tl => {
          const s = sampleFighter(tl, tick);
          return {name: tl.fighter.name, rgb: tl.fighter.rgb, pose: s.pose,
            x: tl.fighter.x + s.dx, y: HIP_Y + s.dy};
        });
        const stars = state.fight.impacts.filter(i => i.tick === tick)
          .map(i => ({x: fighters.find(f => f.name === i.defender)?.x ?? 480, y: HIP_Y - 60, r: 20}));
        return {tick, fighters, impactStars: stars, label: `tick ${tick}`};
      });
      const dir = resolve(path);
      mkdirSync(dir, {recursive: true});
      const files = frames.map(f => {
        const file = join(dir, `frame-${String(f.tick).padStart(4, '0')}.svg`);
        writeFileSync(file, renderFrameSvg(f.fighters, {groundY: 440, width: state.project.canvas_width, height: state.project.canvas_height, impactStars: f.impactStars}));
        return file;
      });
      let sheet = null;
      if (contactSheet && frames.length) {
        sheet = join(dir, 'contact-sheet.svg');
        writeFileSync(sheet, renderContactSheetSvg(frames, {groundY: 440, width: state.project.canvas_width, height: state.project.canvas_height}));
      }
      const sketches = ascii ? frames.slice(0, 3).map(f =>
        `--- tick ${f.tick} ---\n` + f.fighters.map(fighter =>
          asciiPose({pose: fighter.pose, x: fighter.x, y: fighter.y}).join('\n')).join('\n')) : [];
      return {text: `Wrote ${files.length} frame SVGs${sheet ? ' and a contact sheet' : ''} to ${dir}.`, files, contactSheet: sheet, ascii: sketches};
    },
  },

  validate: {
    description: 'Run the full quality gate on the active project: the app\'s own document validators, plus a joint-limit report over every fighter timeline (the backward-bend check).',
    inputSchema: {type: 'object', properties: {}},
    async run() {
      if (!state.project) throw new Error('no active project');
      const problems = await validateProject(state.project);
      let jointReport = [];
      if (state.timelines) {
        for (const tl of state.timelines) {
          const ticks = range(0, state.totalTicks, 2);
          for (const tick of ticks) {
            const s = sampleFighter(tl, tick);
            const violations = poseViolations(s.pose, {facing: tl.fighter.facing, kneeSide: false, rotational: s.action === 'backflip' || s.action === 'butterfly-kick'});
            for (const v of violations) jointReport.push({fighter: tl.fighter.name, tick, action: s.action, ...v});
          }
        }
      }
      const ok = problems.length === 0 && jointReport.length === 0;
      return {
        text: ok ? 'Valid: the document passes the app\'s validators and every sampled pose respects the joint limits.'
          : `${problems.length} document problems, ${jointReport.length} joint-limit violations.`,
        ok, documentProblems: problems, jointViolations: jointReport.slice(0, 50),
      };
    },
  },
};

function range(from, to, step) {
  const out = [];
  for (let t = from; t <= to; t += Math.max(1, step)) out.push(Math.round(t));
  return out;
}
function argb(hex) {
  const h = hex.replace('#', '');
  return parseInt(h, 16) | 0xff000000;
}

// --- Resources and prompts ---------------------------------------------------
const resources = [
  {uri: 'stykanimate://actions', name: 'Combat action library', mimeType: 'application/json',
    content: () => JSON.stringify([...lib.byId.values()].map(catalogueEntry), null, 1)},
  {uri: 'stykanimate://vfx', name: 'VFX preset catalogue', mimeType: 'application/json',
    content: () => JSON.stringify(presetCatalogue(), null, 1)},
  {uri: 'stykanimate://sfx', name: 'SFX pack catalogue', mimeType: 'application/json',
    content: () => JSON.stringify(SFX_CATALOGUE, null, 1)},
  {uri: 'stykanimate://guide', name: 'Fight authoring guide', mimeType: 'text/markdown',
    content: () => guideMarkdown()},
];
const prompts = [
  {name: 'quick-fight', description: 'Choreograph a short exchange and save it', arguments: [],
    messages: [{role: 'user', content: {type: 'text', text: 'Use the StykAnimate MCP: create a Blue vs Red project, choreograph a 15-20 second exchange using varied actions from list_actions (both fighters must stay active the whole time), add VFX and SFX, preview a few frames to check quality, then save the project as fight.styk.'}}]},
  {name: 'storyboard-fight', description: 'Plan a longer fight with phases before animating', arguments: [],
    messages: [{role: 'user', content: {type: 'text', text: 'Plan a storyboard for a multi-phase stickman fight (opening staredown, first exchange, villain dominance, hero comeback with power-up, cliffhanger ending where Red erupts with dark power). For each phase list: tick ranges, which fighter leads, actions from the library, VFX moments, SFX and camera. Then execute it phase by phase with the StykAnimate MCP, previewing after each phase.'}}]},
  {name: 'polish', description: 'Review and polish an existing fight', arguments: [],
    messages: [{role: 'user', content: {type: 'text', text: 'Review the current fight: check that both fighters move at every moment (no standing still), reactions land on impact ticks, no knees bend backwards (use validate), and heavy moments have VFX, SFX and camera shake. Fix what you find, then save.'}}]},
];

function guideMarkdown() {
  return `# StykAnimate fight authoring guide

## The workflow
1. \`create_project\` — Blue vs Red appears by default.
2. \`list_actions\` → \`choreograph\` with a beat list. Every beat is {fighter, action, atTick}.
3. \`choreograph\` auto-fills: reactions cut in at every impact, idle guard loops fill every gap, VFX + SFX land on impact ticks, the camera follows and shakes on heavy hits.
4. \`preview\` to look at frames; \`get_pose\`/\`set_pose\` to fix any joint.
5. \`validate\` then \`save_project\` — the .styk opens in StykAnimate (File → Open) and exports to MP4/WebM/GIF.

## Rules of a good fight
- Both fighters act at every tick — the auto idle fill guarantees it; keep beats dense (every 10-20 ticks per fighter).
- Alternate initiative but overlap it: the defender's reaction starts ON the attacker's impact tick.
- Mix heights and powers: jabs (fast, light) set up crosses; roundhouses and launches punctuate; power moves end phases.
- Every 30-60 ticks, change range (advance/retreat/sidestep) so the fight travels across the stage.
- Save heavy impacts for big moments: power >= 0.7 auto-knockdowns, >= 0.9 or launch: true sends the defender flying.
- Cliffhanger: end on \`dark-eruption\` (Red) holding the rise — it does not return to guard.

## Joint safety
Poses are checked against anatomical limits (knees never bend backwards; elbows and knees never fold past limits; head and torso stay in range). \`set_pose\` reports violations and can clamp with fix: true.

## Tick maths
Everything is in ticks at the project fps (24 default): one second = 24 ticks. A jab lands at tick+4, a roundhouse at tick+7.
`;
}

// --- Dispatch ----------------------------------------------------------------
const PROTOCOL = '2025-06-18';

async function handle(message, {notify}) {
  if (message.method === 'initialize') {
    return {protocolVersion: PROTOCOL, capabilities: {tools: {}, resources: {}, prompts: {}},
      serverInfo: {name: 'stykanimate-mcp', version: '1.0.0'}};
  }
  if (message.method === 'ping') return {};
  if (notify) return undefined;
  if (message.method === 'tools/list') {
    return {tools: Object.entries(tools).map(([name, tool]) => ({
      name, description: tool.description, inputSchema: tool.inputSchema ?? {type: 'object', properties: {}},
    }))};
  }
  if (message.method === 'tools/call') {
    const name = message.params?.name;
    const tool = tools[name];
    if (!tool) throw Object.assign(new Error(`unknown tool '${name}'`), {code: -32602});
    try {
      const result = await tool.run(message.params?.arguments ?? {});
      return {content: [{type: 'text', text: typeof result === 'string' ? result : (result?.text ?? JSON.stringify(result))}],
        structuredContent: typeof result === 'object' ? result : undefined};
    } catch (error) {
      return {content: [{type: 'text', text: `Error: ${error.message}`}], isError: true};
    }
  }
  if (message.method === 'resources/list') {
    return {resources: resources.map(({uri, name, mimeType}) => ({uri, name, mimeType}))};
  }
  if (message.method === 'resources/read') {
    const resource = resources.find(r => r.uri === message.params?.uri);
    if (!resource) throw Object.assign(new Error(`unknown resource '${message.params?.uri}'`), {code: -32602});
    return {contents: [{uri: resource.uri, mimeType: resource.mimeType, text: resource.content()}]};
  }
  if (message.method === 'prompts/list') {
    return {prompts: prompts.map(({name, description, arguments: args}) => ({name, description, arguments: args}))};
  }
  if (message.method === 'prompts/get') {
    const prompt = prompts.find(p => p.name === message.params?.name);
    if (!prompt) throw Object.assign(new Error(`unknown prompt '${message.params?.name}'`), {code: -32602});
    return {description: prompt.description, messages: prompt.messages};
  }
  if (message.method === 'notifications/initialized' || message.method?.startsWith?.('notifications/')) return undefined;
  throw Object.assign(new Error(`method not found: ${message.method}`), {code: -32601});
}

createStdioServer(handle);
