// Visual preview of poses and fight frames: SVG files an agent (or a person)
// can open, and a compact ASCII sketch returned directly in the tool result so
// a text-only agent can sanity-check a pose without opening anything.
//
// The SVG uses the same forward kinematics as the engine (figure.mjs), so what
// you see here is what the app draws.

import {poseJoints, headCircle, SEGMENTS} from './figure.mjs';

const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;

/**
 * Render one frame of the fight as SVG.
 * fighters: [{name, rgb, pose, x, y, scale?, alpha?}]
 * options: {width, height, groundY, showLabels, impactStars: [{x, y, r}]}
 */
export function renderFrameSvg(fighters, options = {}) {
  const width = options.width ?? 960, height = options.height ?? 540;
  const groundY = options.groundY ?? 440;
  const parts = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`);
  // Background: sky gradient over a ground band.
  parts.push(`<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#0b1020"/><stop offset="0.72" stop-color="#141b33"/><stop offset="1" stop-color="#1b2440"/>
  </linearGradient></defs>`);
  parts.push(`<rect width="${width}" height="${height}" fill="url(#bg)"/>`);
  parts.push(`<rect x="0" y="${groundY}" width="${width}" height="${height - groundY}" fill="#0e1526"/>`);
  parts.push(`<line x1="0" y1="${groundY}" x2="${width}" y2="${groundY}" stroke="#2c3a5e" stroke-width="2"/>`);
  for (const f of fighters) {
    const scale = f.scale ?? 1;
    const alpha = f.alpha ?? 1;
    const joints = poseJoints(f.pose, f.x, f.y, scale);
    const color = rgb(f.rgb);
    const limb = (j, w) => `<line x1="${j.start.x.toFixed(1)}" y1="${j.start.y.toFixed(1)}" x2="${j.end.x.toFixed(1)}" y2="${j.end.y.toFixed(1)}" stroke="${color}" stroke-width="${(w * scale).toFixed(1)}" stroke-linecap="round" opacity="${alpha}"/>`;
    const g = [];
    g.push(limb(joints.legLThigh, 12), limb(joints.legLShin, 11));
    g.push(limb(joints.legRThigh, 12), limb(joints.legRShin, 11));
    g.push(limb(joints.torso, 13));
    g.push(limb(joints.armLUpper, 10), limb(joints.armLFore, 9));
    g.push(limb(joints.armRUpper, 10), limb(joints.armRFore, 9));
    const head = headCircle(joints, scale);
    g.push(`<circle cx="${head.cx.toFixed(1)}" cy="${head.cy.toFixed(1)}" r="${head.r.toFixed(1)}" fill="${color}" opacity="${alpha}"/>`);
    parts.push(`<g>${g.join('')}</g>`);
    if (options.showLabels !== false) {
      parts.push(`<text x="${f.x}" y="${(f.y - 150 * scale).toFixed(0)}" fill="${color}" font-family="sans-serif" font-size="15" text-anchor="middle" opacity="0.9">${f.name}</text>`);
    }
  }
  for (const star of options.impactStars ?? []) {
    const spikes = 8, r1 = star.r, r2 = star.r * 0.45;
    let d = '';
    for (let i = 0; i < spikes * 2; i++) {
      const a = (Math.PI * i / spikes) + (star.rotate ?? 0);
      const r = i % 2 ? r2 : r1;
      d += `${i ? 'L' : 'M'}${(star.x + r * Math.cos(a)).toFixed(1)},${(star.y + r * Math.sin(a)).toFixed(1)}`;
    }
    parts.push(`<path d="${d}Z" fill="${star.color ?? '#ffe36b'}" opacity="0.9"/>`);
  }
  parts.push('</svg>');
  return parts.join('');
}

/**
 * ASCII sketch of one fighter's pose (~30x30 grid, y-down). Good enough for a
 * text-only agent to tell a guard from a kick. Returns an array of lines.
 */
export function asciiPose(fighter, {cols = 34, rows = 30} = {}) {
  const joints = poseJoints(fighter.pose, fighter.x, fighter.y, fighter.scale ?? 1);
  // Bounds over every joint end.
  const pts = [];
  for (const j of SEGMENTS) {pts.push(joints[j.joint].start, joints[j.joint].end);}
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs) - 8, maxX = Math.max(...xs) + 8;
  const minY = Math.min(...ys) - 8, maxY = Math.max(...ys) + 8;
  const spanX = Math.max(1e-6, maxX - minX), spanY = Math.max(1e-6, maxY - minY);
  const grid = Array.from({length: rows}, () => new Array(cols).fill(' '));
  const put = (x, y, ch) => {
    const c = Math.round((x - minX) / spanX * (cols - 1));
    const r = Math.round((y - minY) / spanY * (rows - 1));
    if (r >= 0 && r < rows && c >= 0 && c < cols) grid[r][c] = ch;
  };
  const line = (a, b, ch) => {
    const steps = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) / 2;
    for (let s = 0; s <= steps; s++) put(a.x + (b.x - a.x) * s / steps, a.y + (b.y - a.y) * s / steps, ch);
  };
  line(joints.legLThigh.start, joints.legLThigh.end, '/');
  line(joints.legRThigh.start, joints.legRThigh.end, '\\');
  line(joints.legLShin.start, joints.legLShin.end, '/');
  line(joints.legRShin.start, joints.legRShin.end, '\\');
  line(joints.torso.start, joints.torso.end, '|');
  line(joints.armLUpper.start, joints.armLUpper.end, '-');
  line(joints.armRUpper.start, joints.armRUpper.end, '-');
  line(joints.armLFore.start, joints.armLFore.end, '-');
  line(joints.armRFore.start, joints.armRFore.end, '-');
  const head = headCircle(joints, fighter.scale ?? 1);
  put(head.cx, head.cy, 'O');
  return grid.map(r => r.join(''));
}

/** Write an SVG contact sheet: one row per requested tick, both fighters.
 * Each row is a full-size frame scaled by `options.scale` (default 0.6). */
export function renderContactSheetSvg(frames, options = {}) {
  const width = options.width ?? 960, height = options.height ?? 540;
  const scale = options.scale ?? 0.6;
  const pad = 14, labelH = 26;
  const cellH = height * scale;
  const rows = frames.length;
  const svgH = rows * (cellH + labelH) + pad;
  const parts = [`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${svgH.toFixed(0)}" viewBox="0 0 ${width} ${svgH.toFixed(0)}">`];
  frames.forEach((frame, i) => {
    const y0 = i * (cellH + labelH);
    parts.push(`<g transform="translate(0 ${(y0 + labelH).toFixed(1)}) scale(${scale})">`);
    const inner = renderFrameSvg(frame.fighters, {...options, width, height, showLabels: false});
    parts.push(inner.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, ''));
    if (frame.impactStars) for (const star of frame.impactStars) {
      parts.push(`<circle cx="${star.x}" cy="${star.y}" r="${(star.r ?? 18).toFixed(1)}" fill="none" stroke="#ffe36b" stroke-width="3" opacity="0.85"/>`);
    }
    parts.push(`</g>`);
    parts.push(`<text x="10" y="${(y0 + 17).toFixed(0)}" fill="#8fa3d0" font-family="monospace" font-size="14">${frame.label ?? `tick ${frame.tick}`}</text>`);
    parts.push(`<line x1="0" y1="${(y0 + cellH + labelH - 2).toFixed(0)}" x2="${width}" y2="${(y0 + cellH + labelH - 2).toFixed(0)}" stroke="#233250" stroke-width="1"/>`);
  });
  parts.push('</svg>');
  return parts.join('');
}
