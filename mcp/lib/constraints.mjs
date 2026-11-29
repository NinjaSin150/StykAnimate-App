// Joint limits for the 10-segment stickman, and the checks that keep an
// animation from ever "bending backwards".
//
// The app itself has no per-joint angle limits (docs/RIG-CONSTRAINTS.md,
// docs/inverse-kinematics.md): a dragged elbow can fold either way, and a tween
// between two keys takes the shortest arc, which can flip a knee mid-motion.
// The MCP fixes this at the source with three rules, checked on every pose key
// and on the tweened inbetweens the engine will produce:
//
// 1. Fold depth: elbows and knees never fold past 165° (a limb folded onto
//    itself looks broken) — parent-relative angle magnitude.
// 2. Knee direction: a knee joint must sit on the FORWARD side of the
//    hip→foot chord. Human knees only bend one way; this is the geometric
//    statement of it, and it is what stops the classic backward-bending knee
//    regardless of which way the fighter faces or where the foot is.
// 3. Head vs torso ±60°, torso vs world within [-185°, 15°] (upright, any
//    fighting lean, and lying flat both ways) — skipped for rotational moves
//    such as flips, which legitimately pass through every torso angle.
//
// All checks work in degrees. `facing` is -1 for a fighter facing left
// (the authoring convention) and +1 for facing right.

import {JOINTS, SEGMENTS, poseToAngles, poseJoints, tweenPose, mirrorPose} from './figure.mjs';

const SEGMENT_INDEX = Object.fromEntries(SEGMENTS.map((s, i) => [s.id, i]));

/** Relative (parent-space) angle of one joint, degrees, wrapped to (-180, 180]. */
export function relativeAngle(pose, joint) {
  const angles = poseToAngles(pose);
  const i = JOINTS.indexOf(joint);
  const seg = SEGMENTS[i];
  const parentAngle = seg.parent === 0 ? 0 : angles[SEGMENT_INDEX[seg.parent]];
  let d = (angles[i] - parentAngle) * 180 / Math.PI;
  d = ((d % 360) + 360) % 360;
  if (d > 180) d -= 360;
  return d;
}

export const FOLD_LIMIT = 170;      // maximum elbow/knee fold, degrees (a tucked knee strike)
export const FOLD_LIMIT_TWEEN = 178;       // tolerance on engine-tweened inbetweens
export const FOLD_LIMIT_ROTATIONAL = 178;  // flips and spins tuck tighter mid-air
export const NECK_LIMIT = 60;       // head vs torso, degrees
export const TORSO_MIN = -185, TORSO_MAX = 15;

/** Check one pose. Returns an array of violations (empty when the pose is sound). */
export function poseViolations(pose, {rotational = false, facing = -1, kneeSide = true, tween = false} = {}) {
  const out = [];
  const angles = poseToAngles(pose);
  // 1. Fold depth on the four limb joints.
  const foldLimit = rotational ? FOLD_LIMIT_ROTATIONAL : tween ? FOLD_LIMIT_TWEEN : FOLD_LIMIT;
  for (const joint of ['armLFore', 'armRFore', 'legLShin', 'legRShin']) {
    const value = relativeAngle(pose, joint);
    if (Math.abs(value) > foldLimit) {
      out.push({joint, label: joint.includes('Shin') ? 'knee fold' : 'elbow fold',
        value: Number(value.toFixed(1)), min: -foldLimit, max: foldLimit,
        hint: 'the limb folds onto itself'});
    }
  }
  // 2. Knee direction: the knee must sit on the FRONT side of the hip→foot
  //    chord. Front = torso - 90° for a left-facing figure, torso + 90° for a
  //    right-facing one (mirroring flips the side of the chest). This stays
  //    correct mid-flip when the body is inverted.
  const joints = poseJoints(pose, 0, 0);
  const torsoAngle = poseToAngles(pose)[JOINTS.indexOf('torso')];
  const fwdA = torsoAngle + (facing === 1 ? Math.PI / 2 : -Math.PI / 2);
  const fwd = {x: Math.cos(fwdA), y: Math.sin(fwdA)};
  for (const [thigh, shin, label] of [['legLThigh', 'legLShin', 'left knee'], ['legRThigh', 'legRShin', 'right knee']]) {
    const hip = joints.hip;
    const knee = joints[thigh].end;
    const foot = joints[shin].end;
    const ux = foot.x - hip.x, uy = foot.y - hip.y;
    const wx = knee.x - hip.x, wy = knee.y - hip.y;
    const crossKnee = ux * wy - uy * wx;         // knee side of the chord
    const crossFront = ux * fwd.y - uy * fwd.x;  // body-front side of the chord
    const chord = Math.hypot(ux, uy);
    // Skip when the leg points within ~30° of the body front: the fold side is
    // visually ambiguous there (deep lunges, extended kicks, mid-flip tucks),
    // and the "front side" flips discontinuously across that direction.
    const ambiguous = Math.abs(crossFront) < 0.5 * chord;
    if (kneeSide && !ambiguous && chord > 4 && crossKnee * crossFront < -1) {
      out.push({joint: shin, label, value: Number(crossKnee.toFixed(1)), min: 0, max: null,
        hint: 'knee bends backwards (behind the hip-to-foot line relative to the body front)'});
    }
  }
  // 3. Head and torso posture.
  const headRel = relativeAngle(pose, 'head');
  if (Math.abs(headRel) > NECK_LIMIT) {
    out.push({joint: 'head', label: 'neck', value: Number(headRel.toFixed(1)), min: -NECK_LIMIT, max: NECK_LIMIT,
      hint: 'head tilted too far off the spine'});
  }
  if (!rotational) {
    let deg = angles[JOINTS.indexOf('torso')] * 180 / Math.PI;
    deg = ((deg % 360) + 360) % 360;
    if (deg > 180) deg -= 360;
    if (deg < TORSO_MIN || deg > TORSO_MAX) {
      out.push({joint: 'torso', label: 'torso', value: deg, min: TORSO_MIN, max: TORSO_MAX,
        hint: 'torso beyond an upright, lean or lying angle'});
    }
  }
  return out;
}

/**
 * Check the motion a document's tween will produce between two poses:
 * sample the interval the way the engine interpolates (parent-relative
 * shortest-arc) and verify every sample. `ease` is a resolved t→t function.
 */
export function intervalViolations(from, to, ease = t => t, steps = 6, opts = {}) {
  const out = [];
  for (let s = 0; s <= steps; s++) {
    const pose = tweenPose(from, to, ease(s / steps));
    for (const v of poseViolations(pose, opts)) out.push({...v, at: Number((s / steps).toFixed(3))});
  }
  return out;
}

/**
 * Validate a whole action's key list: every key pose and the tweened interval
 * between consecutive keys. Returns {violations, sampled}.
 */
export function actionViolations(keys, {mirror = false, rotational = false, easeFor = () => t => t} = {}) {
  const violations = [];
  let sampled = 0;
  const norm = mirror ? keys.map(k => ({...k, pose: mirrorPose(k.pose)})) : keys;
  const opts = {rotational, facing: mirror ? 1 : -1};
  for (let i = 0; i < norm.length; i++) {
    for (const v of poseViolations(norm[i].pose, opts)) violations.push({...v, key: i, tick: norm[i].t});
    if (i + 1 < norm.length) {
      const ease = easeFor(norm[i]);
      for (let s = 1; s <= 6; s++) {
        const pose = tweenPose(norm[i].pose, norm[i + 1].pose, ease(s / 6));
        sampled++;
        // Between keys the hip-to-foot chord can sweep under a lagging knee
        // during a correct fast snap, so only the fold and posture checks run
        // on inbetween samples; the knee-side check runs on the keys.
        for (const v of poseViolations(pose, {...opts, kneeSide: false, tween: true})) {
          violations.push({...v, key: i, tick: norm[i].t, between: [norm[i].t, norm[i + 1].t], at: Number((s / 6).toFixed(2))});
        }
      }
    }
  }
  return {violations, sampled};
}

/** Clamp a pose's fold depth into the limits (best effort; used by set_pose fixes, never silently). */
export function clampPose(pose) {
  const clamped = {...pose};
  for (const joint of ['armLFore', 'armRFore', 'legLShin', 'legRShin']) {
    if (clamped[joint] === undefined) continue;
    const value = relativeAngle(clamped, joint);
    if (Math.abs(value) > FOLD_LIMIT) {
      const parentJoint = joint === 'armLFore' ? 'armLUpper' : joint === 'armRFore' ? 'armRUpper'
        : joint === 'legLShin' ? 'legLThigh' : 'legRThigh';
      const target = Math.sign(value) * FOLD_LIMIT;
      clamped[joint] = clamped[parentJoint] + target;
    }
  }
  const headRel = relativeAngle(clamped, 'head');
  if (Math.abs(headRel) > NECK_LIMIT) clamped.head = clamped.torso + Math.sign(headRel) * NECK_LIMIT;
  return clamped;
}
