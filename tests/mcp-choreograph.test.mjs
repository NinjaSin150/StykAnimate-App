import test from 'node:test';
import assert from 'node:assert/strict';
import {loadActions} from '../mcp/lib/actions.mjs';
import {createFight, scheduleBeat, addReactions, buildTimelines, sampleFighter} from '../mcp/lib/choreo.mjs';
import {emptyProject, addFighterFigure, compileFight, validateProject} from '../mcp/lib/project.mjs';
import {GUARD_POSE} from '../mcp/lib/figure.mjs';
import {poseViolations} from '../mcp/lib/constraints.mjs';

// The choreographer's promises: nobody stands still, reactions land on impact
// ticks, and the compiled document passes the app's own validators.

const lib = loadActions();

function buildFight() {
  const project = emptyProject({name: 'Test fight'});
  const fight = createFight([
    {id: 'blue', uid: 1, name: 'Blue', rgb: [13, 153, 255], x: 320, facing: 1, style: 'kungfu'},
    {id: 'red', uid: 2, name: 'Red', rgb: [255, 64, 64], x: 640, facing: -1, style: 'brawler'},
  ]);
  fight.fighters.forEach((f, i) => addFighterFigure(project, f, i));
  return {project, fight};
}

test('a short exchange compiles to a valid document', async () => {
  const {project, fight} = buildFight();
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'dash-forward', atTick: 0});
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'jab', atTick: 11});
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'cross', atTick: 20});
  scheduleBeat(fight, lib, {fighter: 'red', action: 'haymaker', atTick: 14});
  scheduleBeat(fight, lib, {fighter: 'red', action: 'roundhouse-kick', atTick: 34});
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'backflip', atTick: 42});
  addReactions(fight, lib);
  const {timelines, totalTicks} = buildTimelines(fight, lib);
  const stats = compileFight(project, timelines, totalTicks);

  assert.ok(stats.frames > 40, `expected a real timeline, got ${stats.frames} frames`);
  assert.ok(stats.ticks > 60);

  // The document must pass the app's own validators.
  const problems = await validateProject(project);
  assert.deepEqual(problems, []);

  // Both fighters exist in every keyframe with stable identity.
  for (const frame of project.keyframes) {
    assert.deepEqual(frame.objects.map(o => o.unique_id).sort(), [1, 2]);
  }
  // Frame durations are positive and the last is a single tick.
  for (let i = 0; i < project.keyframes.length; i++) {
    assert.ok(project.keyframes[i].duration_raw >= 1);
  }
  assert.equal(project.keyframes[project.keyframes.length - 1].duration_raw, 1);
  // Frame ids are unique and well-formed.
  const ids = project.keyframes.map(f => f._styk.frameId);
  assert.equal(new Set(ids).size, ids.length);
});

test('reactions cut in exactly on impact ticks', () => {
  const {fight} = buildFight();
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'jab', atTick: 10});
  // jab impacts at t=4 → tick 14.
  addReactions(fight, lib);
  assert.equal(fight.impacts.length, 1);
  assert.equal(fight.impacts[0].tick, 14);
  assert.equal(fight.impacts[0].defender, 'red');
  const reaction = fight.fighters.find(f => f.id === 'red').beats.find(b => b.cut);
  assert.ok(reaction, 'the defender has a cut-in reaction');
  assert.equal(reaction.start, 14);
});

test('a launcher chains fly, crash and get up', () => {
  const {fight} = buildFight();
  scheduleBeat(fight, lib, {fighter: 'red', action: 'push-launch-kick', atTick: 0});
  addReactions(fight, lib);
  const blue = fight.fighters.find(f => f.id === 'blue');
  const ids = blue.beats.map(b => b.id);
  assert.ok(ids.includes('launched-fly'));
  assert.ok(ids.includes('crash-land'));
  assert.ok(ids.includes('ground-getup'));
  // Chained in order without overlap.
  for (let i = 1; i < blue.beats.length; i++) {
    assert.ok(blue.beats[i].start >= blue.beats[i - 1].start, 'beats sorted');
  }
});

test('nobody ever stands still: every sampled tick shows motion', () => {
  const {fight} = buildFight();
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'jab', atTick: 0});
  scheduleBeat(fight, lib, {fighter: 'red', action: 'brawler-idle', atTick: 0});
  // Blue has nothing scheduled after the jab — the gap must be idle-filled.
  const {timelines, totalTicks} = buildTimelines(fight, lib);
  const blue = timelines.find(t => t.fighter.id === 'blue');
  // No frozen stretch: three consecutive identical sampled poses means the
  // fighter stopped moving (a single seam match is a natural blend).
  const poses = [];
  for (let t = 0; t <= totalTicks; t += 2) poses.push(JSON.stringify(sampleFighter(blue, t).pose));
  for (let i = 2; i < poses.length; i++) {
    assert.ok(!(poses[i] === poses[i - 1] && poses[i] === poses[i - 2]),
      `the fighter froze at sample ${i} (tick ${(i) * 2})`);
  }

  // A big idle gap is filled with the guard loop, not a frozen hold.
  const kinds = blue.segments.map(s => s.kind);
  assert.ok(kinds.includes('idle'), `expected idle fill, got ${kinds.join(',')}`);
});

test('the whole sampled fight stays inside the joint limits', () => {
  const {fight} = buildFight();
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'dash-forward', atTick: 0});
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'roundhouse-kick', atTick: 12});
  scheduleBeat(fight, lib, {fighter: 'red', action: 'haymaker', atTick: 8});
  scheduleBeat(fight, lib, {fighter: 'red', action: 'overhead-smash', atTick: 26});
  scheduleBeat(fight, lib, {fighter: 'blue', action: 'duck-under', atTick: 24});
  addReactions(fight, lib);
  const {timelines, totalTicks} = buildTimelines(fight, lib);
  const violations = [];
  for (const timeline of timelines) {
    for (let t = 0; t <= totalTicks; t++) {
      const s = sampleFighter(timeline, t);
      // Mid-transition, the hip-to-foot chord can sweep under a lagging knee (as in a
      // snap or a get-up), so the sampled check is fold + posture; the knee-side
      // rule is enforced on the library's key poses in mcp-actions.test.mjs.
      for (const v of poseViolations(s.pose, {facing: timeline.fighter.facing, kneeSide: false})) {
        violations.push(`${timeline.fighter.name} t${t} (${s.action}): ${v.joint} ${v.hint}`);
      }
    }
  }
  assert.deepEqual(violations.slice(0, 5), [], `joint violations in compiled fight:\n${violations.slice(0, 5).join('\n')}`);
});

test('the guard pose itself is sound, both facings', () => {
  assert.deepEqual(poseViolations(GUARD_POSE, {facing: -1}), []);
});
