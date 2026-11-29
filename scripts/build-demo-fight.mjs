// Generates mcp/examples/blue-vs-red-demo.styk — a showcase fight built with
// the same MCP libraries the server exposes. Committed as an example: open it
// in StykAnimate (File → Open) to see a complete fight with VFX, SFX, camera
// work and reactions.
import {createFight, scheduleBeat, addReactions, buildTimelines} from '../mcp/lib/choreo.mjs';
import {loadActions} from '../mcp/lib/actions.mjs';
import {emptyProject, addFighterFigure, compileFight, validateProject, saveProject} from '../mcp/lib/project.mjs';
import {presetClip, presetForImpact} from '../mcp/lib/vfx.mjs';
import {addSfx, } from '../mcp/lib/audio.mjs';
import {sfxForImpact} from '../mcp/lib/sfx-synth.mjs';
import {join, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';

const lib = loadActions();
const project = emptyProject({name: 'Blue vs Red — demo fight', fps: 24});
const fight = createFight([
  {id: 'blue', uid: 1, name: 'Blue', rgb: [13, 153, 255], x: 330, facing: 1, style: 'kungfu'},
  {id: 'red', uid: 2, name: 'Red', rgb: [255, 64, 64], x: 630, facing: -1, style: 'brawler'},
]);
fight.fighters.forEach((f, i) => addFighterFigure(project, f, i));

const beats = [
  // Opening: Blue presses, first trade.
  ['blue', 'step-forward', 16], ['blue', 'jab', 30], ['red', 'haymaker', 34],
  ['blue', 'cross', 40], ['red', 'front-kick', 52],
  // Red swings momentum.
  ['red', 'roundhouse-kick', 66], ['blue', 'duck-under', 64],
  ['blue', 'uppercut', 76], ['red', 'low-sweep', 90], ['blue', 'jump', 88],
  // Blue strings a combo.
  ['blue', 'chain-punches', 104], ['red', 'overhead-smash', 118], ['blue', 'backstep-evade', 116],
  ['blue', 'snap-kick', 130],
  // Red's power phase: Blue gets launched.
  ['red', 'push-launch-kick', 146], ['red', 'step-forward', 172],
  ['blue', 'ground-getup', 168],
  // Both charge up.
  ['red', 'rage-charge', 196], ['blue', 'power-charge', 204],
  // Power exchange.
  ['blue', 'power-dash', 236], ['red', 'dark-slam', 250], ['blue', 'backflip', 262],
  ['blue', 'butterfly-kick', 284], ['red', 'spin-dodge', 282],
  // Blue's finisher combo.
  ['blue', 'aura-burst', 312], ['blue', 'power-palm', 328], ['blue', 'roundhouse-kick', 352],
  // Red rises — the cliffhanger. Blue steps in to finish it and has to brace
  // as Red erupts: the ending stages them close, not a screen apart.
  ['blue', 'step-forward', 372], ['blue', 'step-forward', 382],
  ['blue', 'guard-brace', 402], ['red', 'dark-eruption', 404, {hold: 40}],
];
for (const [fighter, action, atTick, extra] of beats) scheduleBeat(fight, lib, {fighter, action, atTick, ...extra});

addReactions(fight, lib);
const {timelines, totalTicks} = buildTimelines(fight, lib);
const stats = compileFight(project, timelines, totalTicks);

// Impact VFX + SFX on every hit.
for (const impact of fight.impacts) {
  project._styk.vfxClips.clips.push(presetClip(presetForImpact(impact), {kind: 'figure', uid: impact.defenderUid}, {atTick: impact.tick}));
  addSfx(project, sfxForImpact(impact), {tick: impact.tick, gain: 0.55 + impact.power * 0.6});
}
// Whooshes on big committed swings.
for (const [fighter, action, atTick] of beats) {
  const a = lib.byId.get(action);
  if (['roundhouse-kick', 'haymaker', 'butterfly-kick', 'axe-kick', 'push-launch-kick'].includes(action)) {
    addSfx(project, 'whoosh-heavy', {tick: atTick + Math.floor((a.impact[0]?.t ?? 4) / 2), gain: 0.5});
  }
  if (action === 'jab' || action === 'snap-kick') addSfx(project, 'whoosh', {tick: atTick + 1, gain: 0.4});
}
// Power moments: charge sounds, auras, dust.
addSfx(project, 'power-charge', {tick: 204, gain: 1});
addSfx(project, 'dark-charge', {tick: 196, gain: 1});
addSfx(project, 'power-burst', {tick: 312, gain: 1});
addSfx(project, 'dark-burst', {tick: 400, gain: 1});
addSfx(project, 'shockwave', {tick: 250, gain: 0.9});
project._styk.vfxClips.clips.push(presetClip('Energy charge', {kind: 'figure', uid: 1}, {atTick: 204}));
project._styk.vfxClips.clips.push(presetClip('Dark power up', {kind: 'figure', uid: 2}, {atTick: 196}));
project._styk.vfxClips.clips.push(presetClip('Hero aura', {kind: 'figure', uid: 1}, {atTick: 236, duration: 140}));
project._styk.vfxClips.clips.push(presetClip('Villain aura', {kind: 'figure', uid: 2}, {atTick: 196, duration: 60}));
project._styk.vfxClips.clips.push(presetClip('Villain aura', {kind: 'figure', uid: 2}, {atTick: 400, duration: totalTicks - 400}));
project._styk.vfxClips.clips.push(presetClip('Ground slam', {kind: 'figure', uid: 2}, {atTick: 250}));
project._styk.vfxClips.clips.push(presetClip('Dust kick', {kind: 'figure', uid: 1}, {atTick: 168}));
project._styk.vfxClips.clips.push(presetClip('Impact sparks', {kind: 'figure', uid: 2}, {atTick: 352}));
project._styk.vfxClips.clips.push(presetClip('Dark power up', {kind: 'figure', uid: 2}, {atTick: 400, duration: totalTicks - 400}));
project._styk.vfxClips.clips.push(presetClip('Battle heat', {kind: 'scene'}, {atTick: 0, duration: totalTicks}));
// Background + camera.
project.backgrounds.push({background_id: 1, kind: 3, color_a: 0xff1b2440, color_b: 0xff05070f, x1: 0.5, y1: 0, x2: 0.5, y2: 1, name: 'Midnight'});
for (const frame of project.keyframes) frame.background_id = 1;
project._styk.cameraMotion.clips.push({id: 'motion-follow-1', type: 'follow', start: 0, duration: totalTicks, enabled: true,
  targets: [{uid: 1, weight: 1}, {uid: 2, weight: 1}],
  params: {strength: 1, followX: 1, followY: 0.6, offsetX: 0, offsetY: 0, lag: 5, deadZone: 0.1, lookAhead: 3, zoomFit: 0.6, padding: 0.15, maxZoom: 2.5, fadeIn: 4, fadeOut: 5}});

const problems = await validateProject(project);
if (problems.length) { console.error('VALIDATION FAILED', problems); process.exit(1); }

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'mcp', 'examples', 'blue-vs-red-demo.styk');
const {bytes} = saveProject(project, out);
const seconds = (totalTicks / 24).toFixed(1);
console.log(`Demo fight: ${stats.frames} keyframes, ${totalTicks} ticks (${seconds}s), ${fight.impacts.length} impacts, ${(bytes / 1024).toFixed(0)} KiB -> ${out}`);
