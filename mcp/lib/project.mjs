// Project state for the MCP: builds the plain-JSON `.styk` document the app
// opens (the reader accepts any file whose first non-BOM byte is `{`), runs it
// through the app's own pure-JS validators (src/pivot/model.mjs and friends)
// and writes it to disk. No engine build required — this is exactly the path
// the app's import pipeline uses before the Rust engine takes over.

import {mkdirSync, readFileSync, writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {stickmanFigure, poseToAngles, GUARD_POSE, mirrorPose} from './figure.mjs';
import {sampleFighter, easeForTick} from './choreo.mjs';

export const HIP_Y = 332;   // hip height above the canvas top for a 540-high canvas, ground at 440

export function emptyProject({name = 'Untitled fight', width = 960, height = 540, fps = 24} = {}) {
  return {
    version: 5, canvas_width: width, canvas_height: height, fps,
    auto_easing: false, auto_easing_disabled_raw: 1, auto_easing_source: 'file',
    backgrounds: [], figure_types: [], keyframes: [],
    _styk: {
      format: 'StykAnimate', format_version: 1, name,
      layers: defaultLayers(), frameSources: {},
      vfxClips: {version: 1, clips: []},
      audio: {version: 1, assets: {}, tracks: []},
      cameraMotion: {version: 1, clips: []},
    },
  };
}

function defaultLayers() {
  return {version: 1, nextId: 2, order: ['layer-1'],
    byId: {'layer-1': {name: 'Fight', visible: true, locked: false}},
    assignments: {}, defaultLayerId: 'layer-1', activeId: 'layer-1',
    fixed: {scene: {visible: true, locked: false}, camera: {visible: true, locked: false}}};
}

/** Add a fighter figure definition; returns its figure_type_id. */
export function addFighterFigure(project, fighter, index) {
  const id = index + 1;
  project.figure_types.push(stickmanFigure(id, {name: fighter.name, rgb: fighter.rgb, thickness: fighter.thickness ?? 13}));
  return id;
}

/**
 * Compile the choreography timelines into the document's keyframes.
 * Both fighters appear in every keyframe (stable unique_id per fighter), which
 * is exactly how a hand-animated Pivot fight is structured.
 */
export function compileFight(project, timelines, totalTicks) {
  const ticks = fightKeyTicks(timelines, totalTicks);
  const frames = [];
  for (let i = 0; i < ticks.length; i++) {
    const tick = ticks[i];
    const objects = timelines.map((t, fi) => {
      const s = sampleFighter(t, tick);
      const fig = project.figure_types[fi];
      return {
        object_slot: fi, unique_id: t.fighter.uid, figure_type_id: fig.figure_type_id,
        root_x: round2(t.fighter.x + s.dx), root_y: round2(HIP_Y + s.dy), scale: 1,
        color_override_raw: 0, field28: 0,
        angles: poseToAngles(s.pose).map(round4),
        len_flag: 0, lengths: [], bend_flag: 0, bends: [], join: null,
      };
    });
    const easing = easeForTick(timelines, tick);
    frames.push({
      duration_raw: 1, background_id: 0, background_id_b: 0, background_mix: 0,
      camera: {is_default: true, x: 0, y: 0, scale: 1, angle_rad: 0},
      objects, object_draw_order: objects.map((_, i) => i),
      object_draw_order_unique_ids: objects.map(o => o.unique_id),
      _styk: {easing, frameId: `frame-${i + 1}`},
    });
  }
  // Frame durations: from this tick to the next; the last frame lasts 1 tick.
  for (let i = 0; i < frames.length; i++) {
    frames[i].duration_raw = i + 1 < frames.length ? Math.max(1, ticks[i + 1] - ticks[i]) : 1;
  }
  project.keyframes = frames;
  // Layer assignments per fighter.
  const assignments = {};
  for (const t of timelines) assignments[String(t.fighter.uid)] = 'layer-1';
  project._styk.layers.assignments = assignments;
  return {frames: frames.length, ticks: totalTicks};
}

function fightKeyTicks(timelines, total) {
  const set = new Set([0]);
  for (const t of timelines) {
    for (const seg of t.segments) {
      if (seg.kind === 'action') {
        for (const k of seg.beat.resolved.keys) set.add(seg.start + Math.round(k.t));
        set.add(seg.end);
      } else if (seg.kind === 'idle') {
        for (let i = seg.start; i <= seg.end; i++) if ((i - seg.start) % 4 === 0) set.add(i);
      } else {
        set.add(seg.start); set.add(seg.end);
      }
    }
  }
  set.add(total);
  return [...set].filter(t => t >= 0 && t <= total).sort((a, b) => a - b);
}

const round2 = v => Math.round(v * 100) / 100;
const round4 = v => Math.round(v * 10000) / 10000;

/** Run the app's own document validators. Returns a list of problems (empty = valid). */
export async function validateProject(project) {
  const problems = [];
  const {syncDerived, validateScene} = await import('../../src/pivot/model.mjs');
  const {validateLayerState} = await import('../../src/layers.mjs');
  const {validateFrameIdentities} = await import('../../src/editor-frames.mjs');
  const {validateAnimationDocument} = await import('../../src/animation-channels.mjs');
  const {validateVfxClips} = await import('../../src/vfx-clips.mjs');
  try {
    syncDerived(project);
    validateScene(project);
    validateLayerState(project._styk.layers, {apply: false});
    validateFrameIdentities(project);
    validateAnimationDocument(project);
    if (project._styk?.vfxClips !== undefined) validateVfxClips(project._styk.vfxClips);
  } catch (error) {
    problems.push(String(error?.message ?? error));
  }
  return problems;
}

/** Write the document as plain JSON (a `.styk` file the app opens directly). */
export function saveProject(project, path) {
  mkdirSync(dirname(path), {recursive: true});
  writeFileSync(path, JSON.stringify(project));
  const bytes = JSON.stringify(project).length;
  return {path, bytes};
}

/** Read a `.styk` JSON document (or any JSON document the app could open). */
export function loadProject(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
