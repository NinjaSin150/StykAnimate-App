// The stickman pose model used by the MCP action library and choreography.
//
// A figure is the app's classic 10-segment stickman (the same topology as the
// startup figure "Blue": torso, circle head, two arms, two legs). Poses are
// authored with friendly joint names in degrees, absolute, y-down (so -90 is
// straight up). The document stores one absolute angle per segment, in segment
// order, in radians — exactly what `keyframes[].objects[].angles` expects.

export const JOINTS = [
  'torso', 'head',
  'armLUpper', 'armLFore', 'armRUpper', 'armRFore',
  'legLThigh', 'legLShin', 'legRThigh', 'legRShin',
];

// segment_id, parent_id, length — mirrors src/startup-blue-data.mjs / src/demo.mjs.
export const SEGMENTS = [
  {id: 1, parent: 0, length: 78, joint: 'torso'},
  {id: 2, parent: 1, length: 44, joint: 'head'},
  {id: 3, parent: 1, length: 53, joint: 'armLUpper'},
  {id: 4, parent: 3, length: 48, joint: 'armLFore'},
  {id: 5, parent: 1, length: 53, joint: 'armRUpper'},
  {id: 6, parent: 5, length: 48, joint: 'armRFore'},
  {id: 7, parent: 0, length: 66, joint: 'legLThigh'},
  {id: 8, parent: 7, length: 63, joint: 'legLShin'},
  {id: 9, parent: 0, length: 66, joint: 'legRThigh'},
  {id: 10, parent: 9, length: 63, joint: 'legRShin'},
];

const JOINT_TO_SEGMENT = Object.fromEntries(SEGMENTS.map(s => [s.joint, s.id]));
const SEGMENT_INDEX = Object.fromEntries(SEGMENTS.map((s, i) => [s.id, i]));

export const jointSegment = joint => JOINT_TO_SEGMENT[joint];

/** The figure definition record placed in `figure_types`. */
export function stickmanFigure(figureTypeId, {name = 'Fighter', rgb = [13, 153, 255], thickness = 13} = {}) {
  const t = thickness;
  const arm = Math.max(1, Math.round(t * 0.75));
  const leg = Math.max(1, Math.round(t * 0.9));
  const segments = [
    {segment_id: 1, parent_id: 0, length: 78, angle_rad: -Math.PI / 2, thickness: t, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 1, name: 'Torso'},
    {segment_id: 2, parent_id: 1, length: 44, angle_rad: -Math.PI / 2, thickness: 0,
      primitive_code: 3, aux_code: 0, flags: 3, segment_type: 'circle', segment_kind: 'circleFill',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 2, name: 'Head'},
    {segment_id: 3, parent_id: 1, length: 53, angle_rad: 1.05, thickness: arm, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 3, name: 'Left upper arm'},
    {segment_id: 4, parent_id: 3, length: 48, angle_rad: 1.32, thickness: arm, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 4, name: 'Left forearm'},
    {segment_id: 5, parent_id: 1, length: 53, angle_rad: 2.091592653589793, thickness: arm, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 5, name: 'Right upper arm'},
    {segment_id: 6, parent_id: 5, length: 48, angle_rad: 1.821592653589793, thickness: arm, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 6, name: 'Right forearm'},
    {segment_id: 7, parent_id: 0, length: 66, angle_rad: 1.12, thickness: leg, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 7, name: 'Left thigh'},
    {segment_id: 8, parent_id: 7, length: 63, angle_rad: 1.52, thickness: leg, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 8, name: 'Left shin'},
    {segment_id: 9, parent_id: 0, length: 66, angle_rad: 2.021592653589793, thickness: leg, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 9, name: 'Right thigh'},
    {segment_id: 10, parent_id: 9, length: 63, angle_rad: 1.621592653589793, thickness: leg, bend_rad: 0,
      primitive_code: 0, aux_code: 0, flags: 0, segment_type: 'line', segment_kind: 'line',
      color_rgb: rgb, transparency: 0, visible: true, z_order: 10, name: 'Right shin'},
  ];
  return {figure_type_id: figureTypeId, name, segment_count: segments.length, segments,
    polyfills: [], image_assets: [], text_assets: []};
}

/** Degrees pose {joint: degrees} → the document's `angles` array (radians, segment order). */
export function poseToAngles(poseDegrees) {
  return SEGMENTS.map(s => (poseDegrees[s.joint] ?? 0) * Math.PI / 180);
}

/** The document's `angles` array → a degrees pose with joint names. */
export function anglesToPose(angles) {
  const pose = {};
  SEGMENTS.forEach((s, i) => {pose[s.joint] = Number((angles[i] * 180 / Math.PI).toFixed(1));});
  return pose;
}

/** Mirror a degrees pose across the vertical axis (an action authored facing right, played facing left). */
export function mirrorPose(pose) {
  const m = a => 180 - a;
  return {
    torso: m(pose.torso), head: m(pose.head),
    armLUpper: m(pose.armRUpper), armLFore: m(pose.armRFore),
    armRUpper: m(pose.armLUpper), armRFore: m(pose.armLFore),
    legLThigh: m(pose.legRThigh), legLShin: m(pose.legRShin),
    legRThigh: m(pose.legLThigh), legRShin: m(pose.legLShin),
  };
}

/**
 * Interpolate two poses the way the engine's tween does (styk-eval eval.rs):
 * ease the progress once, then interpolate every segment's angle relative to
 * its parent with shortest-arc unwrapping, rebuilding absolutes from the root.
 */
export function tweenPose(from, to, p) {
  const fromA = poseToAngles(from), toA = poseToAngles(to);
  const out = new Array(SEGMENTS.length);
  const parentAngle = new Map([[0, 0]]);
  for (let i = 0; i < SEGMENTS.length; i++) {
    const seg = SEGMENTS[i];
    const parent = seg.parent;
    const pAbs = parentAngle.get(parent) ?? 0;
    const relFrom = fromA[i] - (parent === 0 ? 0 : fromA[SEGMENT_INDEX[parent]]);
    const relTo = toA[i] - (parent === 0 ? 0 : toA[SEGMENT_INDEX[parent]]);
    const rel = relFrom + shortestArc(relFrom, relTo) * p;
    out[i] = (parent === 0 ? 0 : pAbs) + rel;
    parentAngle.set(seg.id, out[i]);
  }
  return anglesToPose(out);
}

/** Shortest signed arc from `a` toward `b` (radians). */
export function shortestArc(a, b) {
  let d = (b - a) % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
}

/**
 * World joint positions for a pose, matching the engine's FK:
 * a segment starts at its parent's end (the figure root for parent 0) and ends
 * at start + length * (cos, sin) of its own absolute angle. y grows downward.
 * Returns {jointName: {start, end}} plus `hip`.
 */
export function poseJoints(poseDegrees, rootX, rootY, scale = 1) {
  const angles = poseToAngles(poseDegrees);
  const pos = new Map([[0, {x: rootX, y: rootY}]]);
  const out = {hip: {x: rootX, y: rootY}};
  for (let i = 0; i < SEGMENTS.length; i++) {
    const seg = SEGMENTS[i];
    const from = pos.get(seg.parent);
    const len = seg.length * scale;
    const to = {x: from.x + len * Math.cos(angles[i]), y: from.y + len * Math.sin(angles[i])};
    pos.set(seg.id, to);
    out[seg.joint] = {start: from, end: to};
  }
  return out;
}

/** Head center + radius (the head is a filled circle centred on its span). */
export function headCircle(joints, scale = 1) {
  const h = joints.head;
  const cx = (h.start.x + h.end.x) / 2, cy = (h.start.y + h.end.y) / 2;
  return {cx, cy, r: 22 * scale};
}

/** Lowest foot point (max y) and both foot ends, for ground contact checks. */
export function feet(poseDegrees, rootX, rootY, scale = 1) {
  const j = poseJoints(poseDegrees, rootX, rootY, scale);
  const lFoot = j.legLShin.end, rFoot = j.legRShin.end;
  return {left: lFoot, right: rFoot, lowest: Math.max(lFoot.y, rFoot.y)};
}

/**
 * The neutral fight guard pose (solved with the same IK as the action library,
 * so the knees fold forward). Authored facing LEFT: lead limbs on the left
 * side. `mirrorPose` flips it to face right.
 */
export const GUARD_POSE = {
  torso: -97, head: -91,
  armLUpper: 147.7, armLFore: -77.6,   // lead guard hand high
  armRUpper: -168.1, armRFore: -19.1,  // rear hand near the chin
  legLThigh: 135.8, legLShin: 79.7,    // lead leg forward, knee bent forward
  legRThigh: 100.4, legRShin: 43.2,    // rear leg back
};
