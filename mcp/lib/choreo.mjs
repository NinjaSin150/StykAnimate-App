// The fight choreographer: turns a beat list into per-fighter timelines and a
// merged document timeline.
//
// Design goals, in order:
// 1. Nobody ever stands still — every gap between beats is filled with the
//    fighter's idle loop, so both fighters are alive at every tick.
// 2. Reactions land exactly on the attacker's impact tick: the defender's
//    current action is cut and the reaction takes over (a real hit interrupts).
// 3. Every action starts and ends in a guard, so consecutive actions blend
//    with a short eased transition unless a hit cuts in.
// 4. Impacts are returned in a table (tick, attacker, defender, kind, power)
//    so VFX, SFX and camera shake can be synced to the exact frame.

import {resolveAction, sampleAt} from './actions.mjs';
import {GUARD_POSE, mirrorPose, tweenPose} from './figure.mjs';
import {easedProgress, keyEasing} from '../../src/keyframe-easing.mjs';

const EASE_RECORDS = {
  linear: {interpolation: 'linear'},
  'ease-in': {interpolation: 'ease-in'},
  'ease-out': {interpolation: 'ease-out'},
  auto: {interpolation: 'auto'},
  constant: {interpolation: 'constant'},
  'ease-in-out': {interpolation: 'bezier', bezier: [0.42, 0, 0.58, 1]},
};
export function easeRecord(name) {
  return EASE_RECORDS[name] ?? EASE_RECORDS.auto;
}

const IDLE_DEFAULTS = {kungfu: 'guard-idle', brawler: 'brawler-idle'};

/**
 * Build the choreography state for a fight.
 * fighters: [{id, uid?, name, rgb, x, facing (-1 left | 1 right), style?, thickness?}]
 */
export function createFight(fighters, {fps = 24, groundY = 440} = {}) {
  const state = {
    fps, groundY,
    fighters: fighters.map((f, i) => ({
      id: f.id ?? `f${i + 1}`, uid: f.uid ?? i + 1, name: f.name ?? `Fighter ${i + 1}`,
      rgb: f.rgb ?? [13, 153, 255], x: f.x ?? 320, facing: f.facing ?? 1,
      style: f.style ?? 'kungfu', thickness: f.thickness ?? 13,
      idle: IDLE_DEFAULTS[f.style ?? 'kungfu'] ?? 'guard-idle',
      beats: [],                 // {start, resolved, id, cut}
    })),
    impacts: [],
  };
  return state;
}

function beatKeyTicks(resolved) {
  return resolved.keys.map(k => k.t);
}

/**
 * Schedule one action for one fighter.
 * beat: {fighter, action, atTick, speed?, mirror?, hold?: ticks to hold the end pose}
 * `mirror` defaults to the fighter's facing (authored facing left, so a
 * right-facing fighter plays mirrored).
 */
export function scheduleBeat(state, lib, beat) {
  const fighter = state.fighters.find(f => f.id === beat.fighter || f.name === beat.fighter || String(f.uid) === String(beat.fighter));
  if (!fighter) throw new Error(`unknown fighter '${beat.fighter}'`);
  const base = lib.byId.get(beat.action);
  if (!base) throw new Error(`unknown action '${beat.action}'`);
  const mirror = beat.mirror ?? (fighter.facing === 1);
  const resolved = resolveAction(base, {mirror, speed: beat.speed ?? 1});
  const start = Math.max(0, Math.round(beat.atTick ?? 0));
  fighter.beats.push({start, resolved, id: beat.action,
    hold: beat.hold ?? 0, reaction: beat.reaction ?? null});
  return {fighter: fighter.id, action: beat.action, start, end: start + resolved.duration + (beat.hold ?? 0)};
}

/**
 * Auto-schedule reactions: for every impact the defender's timeline is cut and
 * a reaction plays from the exact impact tick. Reactions are chosen by impact
 * power, but they must FIT: a reaction never stacks on one already playing,
 * and it never swallows the defender's next scheduled move — when there is no
 * room for a knockdown, the fighter takes a stagger; no room for a stagger, a
 * quick head snap; no room at all, the hit lands without interrupting (the
 * impact still fires VFX and sound).
 *   launch (>= 0.9 or launch) → launched-fly + crash-land + ground-getup
 *   power >= 0.7 → knockdown + ground-getup
 *   power >= 0.5 → hit-stagger
 *   else → hit-head-snap (head hits) / hit-gut-fold (body hits)
 */
export function addReactions(state, lib, {defenderOf} = {}) {
  // Plan all reactions first (impacts are known before any beat is added).
  const plans = [];
  for (const attacker of state.fighters) {
    for (const beat of [...attacker.beats]) {
      if (beat.reaction === false) continue;
      for (const imp of beat.resolved.impact ?? []) {
        const tick = Math.round(beat.start + imp.t);
        const defender = state.fighters.find(f => f !== attacker && (defenderOf ? f.id === defenderOf(attacker.id) : true));
        if (!defender) continue;
        plans.push({tick, attacker, defender, imp, beatStart: beat.start, action: beat.id});
      }
    }
  }
  plans.sort((a, b) => a.tick - b.tick);
  const scheduled = [];   // {defender, start, end} of accepted reactions
  const overlapsReaction = (defender, tick) => scheduled.some(r => r.defender === defender && tick >= r.start && tick < r.end);
  const roomUntil = (defender, tick) => {
    // The defender's next authored (non-reaction) beat after the impact.
    const next = defender.beats
      .filter(b => !b.isReaction && b.start > tick)
      .map(b => b.start).sort((a, b) => a - b)[0];
    // Or the next already-scheduled reaction.
    const nextReaction = scheduled.filter(r => r.defender === defender && r.start > tick)
      .map(r => r.start).sort((a, b) => a - b)[0];
    const soonest = [next, nextReaction].filter(v => v !== undefined).sort((a, b) => a - b)[0];
    return soonest === undefined ? Infinity : soonest - tick;
  };
  const duration = id => lib.byId.get(id).duration;
  for (const plan of plans) {
    const {tick, attacker, defender, imp} = plan;
    if (overlapsReaction(defender, tick)) continue;   // already reeling: the hit adds VFX, not another reaction
    const room = roomUntil(defender, tick);
    const mirror = defender.facing === 1;
    const candidates = [];
    if (imp.launch || imp.power >= 0.9) candidates.push(['launched-fly', 'crash-land', 'ground-getup']);
    if (imp.power >= 0.7) candidates.push(['knockdown', 'ground-getup']);
    if (imp.power >= 0.5) candidates.push(['hit-stagger']);
    candidates.push([imp.target === 'gut' || imp.target === 'legs' ? 'hit-gut-fold' : 'hit-head-snap']);
    let chain = null;
    for (const option of candidates) {
      if (option.reduce((sum, id) => sum + duration(id), 0) <= room) {chain = option; break;}
    }
    if (!chain) continue;   // no room: the hit lands on a fighter already committed
    let cursor = tick;
    for (const id of chain) {
      const resolved = resolveAction(lib.byId.get(id), {mirror});
      const beat = {start: cursor, resolved, id, cut: true, isReaction: true};
      defender.beats.push(beat);
      scheduled.push({defender, start: cursor, end: cursor + resolved.duration});
      cursor += resolved.duration;
    }
    state.impacts.push({tick, attacker: attacker.id, attackerUid: attacker.uid, defender: defender.id, defenderUid: defender.uid,
      ...imp, beatStart: plan.beatStart, action: plan.action, reacted: true});
  }
  // Impacts that did not interrupt still count (VFX and sound fire on them).
  for (const plan of plans) {
    if (!state.impacts.some(i => i.tick === plan.tick && i.attacker === plan.attacker.id && i.action === plan.action)) {
      state.impacts.push({tick: plan.tick, attacker: plan.attacker.id, attackerUid: plan.attacker.uid,
        defender: plan.defender.id, defenderUid: plan.defender.uid, ...plan.imp, beatStart: plan.beatStart, action: plan.action, reacted: false});
    }
  }
}

/**
 * Compile every fighter's timeline into segments with idle fill, ready for
 * sampling at any tick. Returns {totalTicks, segments per fighter}.
 */
export function buildTimelines(state, lib, {idleLimit = 4, endPad = 8} = {}) {
  const timelines = [];
  const warnings = [];
  let total = 0;
  for (const fighter of state.fighters) {
    fighter.beats.sort((a, b) => a.start - b.start);
    const segments = [];
    let cursor = 0;
    for (const beat of fighter.beats) {
      let start = beat.start;
      if (start < cursor) {
        // An overlapping beat (usually a manual beat colliding with a chained
        // reaction): clamp it to start when the previous one ends, and say so.
        warnings.push(`${fighter.name}: '${beat.id}' at tick ${start} overlaps the previous beat; moved to ${cursor}`);
        start = cursor;
      }
      const beatEnd = start + beat.resolved.duration + (beat.hold ?? 0);
      if (start > cursor + idleLimit) {
        // Fill the gap with the idle loop, tiled.
        segments.push(...tileIdle(lib, fighter, cursor, start - 1));
      } else if (start > cursor) {
        // Short gap: hold the previous end pose.
        segments.push({kind: 'hold', start: cursor, end: start - 1});
      }
      segments.push({kind: 'action', start, end: beatEnd - 1, beat, cut: beat.cut});
      cursor = Math.max(cursor, beatEnd);
    }
    // The tail stays alive: the guard loop keeps bouncing (a cliffhanger or a
    // loop point), never a frozen frame.
    if (cursor + endPad > cursor) segments.push(...tileIdle(lib, fighter, cursor, cursor + endPad));
    timelines.push({fighter, segments});
    total = Math.max(total, cursor + endPad);
  }
  // Trim any trailing hold to the shared total.
  for (const t of timelines) {
    const last = t.segments[t.segments.length - 1];
    if (last.kind === 'hold') last.end = total;
  }
  return {timelines, totalTicks: total, warnings};
}

function tileIdle(lib, fighter, from, to) {
  const idle = resolveAction(lib.byId.get(fighter.idle), {mirror: fighter.facing === 1});
  const out = [];
  let cursor = from;
  while (cursor <= to) {
    const end = Math.min(to, cursor + idle.duration - 1);
    out.push({kind: 'idle', start: cursor, end, idle, phase: cursor - from});
    cursor = end + 1;
  }
  return out;
}

function segmentAt(timeline, tick) {
  for (const seg of timeline.segments) {
    if (tick >= seg.start && tick <= seg.end) return seg;
  }
  return null;
}

/** Sample a fighter's whole state (pose + root position) at a tick. */
export function sampleFighter(timeline, tick) {
  const seg = segmentAt(timeline, tick);
  const f = timeline.fighter;
  if (!seg) return {pose: mirrorGuard(f), dx: 0, dy: 0, action: 'guard'};
  if (seg.kind === 'action') {
    const s = sampleAt(seg.beat.resolved, tick - seg.start);
    return {...s, action: seg.beat.id};
  }
  if (seg.kind === 'idle') {
    const s = sampleAt(seg.idle, (tick - seg.start) % seg.idle.duration);
    // Root drift from the idle bounce is cosmetic only; keep the fighter put.
    return {pose: s.pose, dx: 0, dy: 0, action: f.idle};
  }
  // Hold: keep the last action's end pose (or guard).
  if (seg.guard) return {pose: mirrorGuard(f), dx: 0, dy: 0, action: 'guard'};
  const prev = prevActionEnd(timeline, seg.start);
  return prev ?? {pose: mirrorGuard(f), dx: 0, dy: 0, action: 'guard'};
}

function prevActionEnd(timeline, tick) {
  let best = null;
  for (const seg of timeline.segments) {
    if (seg.kind === 'action' && seg.end < tick) best = seg;
  }
  if (!best) return null;
  const s = sampleAt(best.beat.resolved, best.beat.resolved.duration);
  return {...s, action: best.beat.id + ' (held)'};
}

function mirrorGuard(fighter) {
  return fighter.facing === 1 ? mirrorPose(GUARD_POSE) : GUARD_POSE;
}

/**
 * The set of ticks that should become document keyframes: every action key of
 * every fighter (mapped to absolute ticks), plus one key per idle loop turn,
 * plus transition keys where a fighter's pose source changes.
 */
export function keyTicks(timelines) {
  const ticks = new Set();
  for (const t of timelines) {
    for (const seg of t.segments) {
      if (seg.kind === 'action') {
        for (const k of seg.beat.resolved.keys) ticks.add(seg.start + Math.round(k.t));
        ticks.add(seg.end + 1);
      } else if (seg.kind === 'idle') {
        for (let i = seg.start; i <= seg.end; i++) if ((i - seg.start) % 4 === 0) ticks.add(i);
        ticks.add(seg.end + 1);
      } else {
        ticks.add(seg.start);
        ticks.add(seg.end + 1);
      }
    }
  }
  return [...ticks].filter(t => t >= 0).sort((a, b) => a - b);
}

/**
 * Easing for the document frame that starts at `tick`: prefer the ease of a
 * striking fighter's action key landing on that tick, then any action key,
 * then a smooth default.
 */
export function easeForTick(timelines, tick) {
  let fallback = null;
  for (const t of timelines) {
    for (const seg of t.segments) {
      if (seg.kind !== 'action' || tick < seg.start || tick > seg.end) continue;
      const local = tick - seg.start;
      const key = seg.beat.resolved.keys.find(k => Math.round(k.t) === local);
      if (!key) continue;
      const record = easeRecord(key.ease);
      if ((seg.beat.resolved.impact ?? []).some(i => Math.round(i.t) === local)) return record;
      fallback = fallback ?? record;
    }
  }
  return fallback ?? EASE_RECORDS.auto;
}
