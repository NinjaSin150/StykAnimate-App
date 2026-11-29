// Builds VFX clip records for a document from the app's preset catalogue
// (src/vfx-presets.mjs — the same definitions the editor adds), so an MCP
// client gets the identical effect the app would add, without running the app.

import {VFX_PRESETS, presetDefinition} from '../../src/vfx-presets.mjs';

let clipCounter = 0;

/** The catalogue, for list purposes: name → {category, duration, target, effects}. */
export function presetCatalogue() {
  return Object.entries(VFX_PRESETS).map(([name, preset]) => ({
    name, category: preset.category, duration: preset.duration ?? null,
    target: preset.target === 'scene' ? 'scene' : 'figure',
    effects: preset.effects.map(([type]) => type),
  }));
}

export function hasPreset(name) {
  return Object.hasOwn(VFX_PRESETS, name);
}

/**
 * Build a `_styk.vfxClips` clip record from a preset.
 * target: {kind:'figure', uid} or {kind:'scene'}
 * options: {atTick, duration?, strength?, fadeIn?, fadeOut?, params?: {effectIndex: {param: value}}}
 */
export function presetClip(name, target, options = {}) {
  const preset = VFX_PRESETS[name];
  if (!preset) throw new Error(`unknown VFX preset '${name}'`);
  const definition = presetDefinition(preset);
  const id = `mcp-fx-${Date.now().toString(36)}-${(clipCounter++).toString(36)}`;
  const start = Math.max(0, Math.round(options.atTick ?? 0));
  const duration = Math.max(1, Math.round(options.duration ?? definition.duration ?? 48));
  const effects = definition.effects.map(([type, params], index) => {
    const overrides = options.params?.[index] ?? {};
    return {version: 2, id: `fx-${index + 1}`, type, enabled: true, params: {...params, ...overrides}};
  });
  // Preset keys are [effectIndex, param, keys]; clip keys are keyed channels.
  const keys = {};
  for (const [effectIndex, param, keyList] of definition.keys ?? []) {
    const effect = effects[effectIndex];
    if (!effect) continue;
    const overridden = options.params?.[effectIndex]?.[param];
    if (overridden !== undefined) continue;   // an explicit param wins over preset animation
    keys[`vfx1:${effect.type}:${effect.id}:${param}`] = keyList.map(k => ({...k}));
  }
  return {
    id, name, target: {...target}, start, duration, offset: 0, enabled: true,
    strength: clamp(options.strength ?? 1, 0, 1),
    fadeIn: clamp(options.fadeIn ?? definition.fadeIn ?? 0, 0, duration),
    fadeOut: clamp(options.fadeOut ?? definition.fadeOut ?? 0, 0, duration),
    includeAttached: false, effects, keys,
  };
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** Map an impact (from the choreography impact table) to a VFX preset. */
export function presetForImpact(impact) {
  switch (impact.kind) {
    case 'punch': return impact.power >= 0.7 ? 'Heavy impact' : 'Punch impact';
    case 'kick': return impact.power >= 0.7 ? 'Heavy impact' : 'Kick impact';
    case 'blast': return 'Power burst';
    case 'slam': return 'Ground slam';
    default: return 'Kick impact';
  }
}
