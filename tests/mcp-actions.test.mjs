import test from 'node:test';
import assert from 'node:assert/strict';
import {loadActions, resolveAction, sampleAt, catalogueEntry} from '../mcp/lib/actions.mjs';
import {actionViolations, poseViolations, FOLD_LIMIT} from '../mcp/lib/constraints.mjs';
import {JOINTS} from '../mcp/lib/figure.mjs';

// The combat action library is data the choreographer trusts completely: every
// action must have a sound schema, and every pose — at the keys and at the
// inbetweens the engine will tween between them, facing either way — must
// respect the anatomical joint limits. That is what keeps an MCP-authored
// fight free of the classic backward-bending stickman.

const lib = loadActions();

test('the action library loads with a broad, useful catalogue', () => {
  assert.ok(lib.byId.size >= 45, `expected at least 45 actions, found ${lib.byId.size}`);
  for (const category of ['stances', 'movement', 'punches', 'kicks', 'defense', 'reactions', 'power']) {
    assert.ok(lib.byCategory.has(category), `missing category ${category}`);
  }
  // The signature moves the fight needs.
  for (const id of ['jab', 'cross', 'roundhouse-kick', 'butterfly-kick', 'chain-punches',
    'knockdown', 'ground-getup', 'launched-fly', 'power-charge', 'power-palm', 'aura-burst',
    'rage-charge', 'dark-slam', 'dark-eruption', 'guard-idle', 'brawler-idle']) {
    assert.ok(lib.byId.has(id), `missing action ${id}`);
  }
});

test('every action has a valid schema', () => {
  for (const [id, a] of lib.byId) {
    assert.equal(typeof a.name, 'string', `${id}: name`);
    assert.equal(typeof a.category, 'string', `${id}: category`);
    assert.ok(Array.isArray(a.keys) && a.keys.length >= 2, `${id}: keys`);
    assert.ok(a.keys[0].t === 0, `${id}: first key at t=0`);
    assert.equal(a.duration, a.keys[a.keys.length - 1].t, `${id}: duration matches last key`);
    for (let i = 1; i < a.keys.length; i++) {
      assert.ok(a.keys[i].t > a.keys[i - 1].t, `${id}: strictly increasing key times`);
    }
    for (const k of a.keys) {
      for (const joint of JOINTS) {
        assert.equal(typeof k.pose[joint], 'number', `${id} t${k.t}: joint ${joint}`);
      }
      assert.equal(typeof k.dx, 'number', `${id} t${k.t}: dx`);
      assert.equal(typeof k.dy, 'number', `${id} t${k.t}: dy`);
    }
    for (const impact of a.impact ?? []) {
      assert.ok(impact.t >= 0 && impact.t <= a.duration, `${id}: impact ${impact.t} inside the action`);
      assert.ok(impact.power > 0 && impact.power <= 1, `${id}: impact power in (0,1]`);
      assert.ok(['punch', 'kick', 'blast', 'slam'].includes(impact.kind), `${id}: impact kind`);
    }
    // Looping actions must return to their first pose.
    if (a.loop) {
      const first = a.keys[0].pose, last = a.keys[a.keys.length - 1].pose;
      for (const joint of JOINTS) {
        assert.ok(Math.abs(first[joint] - last[joint]) < 0.6, `${id}: loop seam at ${joint}`);
      }
    }
  }
});

test('every pose key and every tweened inbetween respects the joint limits, both facings', () => {
  const problems = [];
  for (const [id, a] of lib.byId) {
    for (const mirror of [false, true]) {
      const {violations, sampled} = actionViolations(a.keys, {mirror, rotational: a.rotational});
      if (violations.length) {
        problems.push(`${id}${mirror ? ' irrored]' : ''}: ${violations.slice(0, 3).map(v => `${v.joint}=${v.value} (${v.hint})`).join('; ')}`);
      }
      assert.ok(sampled >= (a.keys.length - 1) * 6, `${id}: sampled the interval`);
    }
  }
  assert.deepEqual(problems, [], `joint limit violations:\n${problems.join('\n')}`);
});

test('a deliberately backwards knee is caught', () => {
  // Left leg with the knee behind the hip-to-foot line: the classic mistake.
  const bad = {torso: -97, head: -91,
    armLUpper: 100, armLFore: 150, armRUpper: -100, armRFore: -150,
    legLThigh: 40, legLShin: 110, legRThigh: 116, legRShin: 60};
  const violations = poseViolations(bad, {facing: -1});
  assert.ok(violations.length >= 1, 'a backwards knee must be reported');
});

test('sampling respects the easing and holds at both ends', () => {
  const a = resolveAction(lib.byId.get('jab'), {});
  assert.deepEqual(Object.keys(sampleAt(a, -5).pose), JOINTS);
  const start = sampleAt(a, 0).pose, end = sampleAt(a, 999).pose;
  assert.equal(start.torso, a.keys[0].pose.torso);
  assert.equal(end.torso, a.keys[a.keys.length - 1].pose.torso);
  // Mirror flips the pose across the vertical axis.
  const mirrored = resolveAction(lib.byId.get('jab'), {mirror: true});
  const left = sampleAt(a, 4), right = sampleAt(mirrored, 4);
  assert.ok(Math.abs(right.pose.torso - (180 - left.pose.torso)) < 0.2, 'torso mirrors');
  assert.ok(Math.abs(right.dx - (-left.dx)) < 0.2, 'root motion mirrors');
});

test('the catalogue entries are compact and complete', () => {
  for (const [id] of lib.byId) {
    const entry = catalogueEntry(lib.byId.get(id));
    assert.equal(entry.id, id);
    assert.equal(typeof entry.duration, 'number');
    assert.ok(Array.isArray(entry.tags));
  }
});
