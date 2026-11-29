// The built-in SFX pack: every sound is synthesized from scratch (deterministic,
// seeded — the same bytes every run), so nothing is downloaded and the licence
// is unambiguous. Output is 48 kHz stereo 16-bit PCM WAV, which the app reads
// natively everywhere (src/audio-pcm.mjs) and embeds in projects.
//
// The recipes follow Foley practice: a thud is a fast pitch-dropping sine plus
// a filtered noise burst; a whoosh is band-passed noise with a moving centre;
// a power-up is detuned oscillators sweeping upward. Everything is mono-summed
// to stereo with a tiny inter-channel delay for width.

export const AUDIO_RATE = 48000;

/** Sound catalogue: id → {name, seconds, description}. */
export const SFX_CATALOGUE = [
  {id: 'punch-light', name: 'Punch (light)', seconds: 0.16, description: 'Snappy jab contact: short thud with a click.'},
  {id: 'punch-heavy', name: 'Punch (heavy)', seconds: 0.30, description: 'Cross or hook landing: deep thud with body.'},
  {id: 'hit-flesh', name: 'Hit flesh', seconds: 0.22, description: 'Wet slap for flush body shots.'},
  {id: 'kick', name: 'Kick', seconds: 0.30, description: 'Shin or foot landing hard.'},
  {id: 'whoosh', name: 'Whoosh', seconds: 0.28, description: 'Fast limb swing passing by.'},
  {id: 'whoosh-heavy', name: 'Whoosh (heavy)', seconds: 0.42, description: 'A big committed swing.'},
  {id: 'block', name: 'Block', seconds: 0.20, description: 'Strike caught on the guard: cloth knock.'},
  {id: 'impact-heavy', name: 'Heavy impact', seconds: 0.55, description: 'Power hit: boom, crunch and debris.'},
  {id: 'shockwave', name: 'Shockwave', seconds: 0.80, description: 'Deep radial boom with a long tail.'},
  {id: 'land', name: 'Land', seconds: 0.35, description: 'Body hitting the ground, with dust.'},
  {id: 'dash', name: 'Dash', seconds: 0.24, description: 'Explosive step: burst of air and grit.'},
  {id: 'clash', name: 'Clash', seconds: 0.45, description: 'Two powers colliding: bright crack plus rumble.'},
  {id: 'power-charge', name: 'Power charge (blue)', seconds: 1.20, description: 'Blue energy gathering: rising shimmer.'},
  {id: 'power-burst', name: 'Power burst (blue)', seconds: 0.60, description: 'Blue energy release: zap and bloom.'},
  {id: 'zap', name: 'Zap', seconds: 0.18, description: 'Energy beam discharge.'},
  {id: 'dark-charge', name: 'Dark charge (red)', seconds: 1.40, description: 'Red power rising: low growl building.'},
  {id: 'dark-burst', name: 'Dark eruption', seconds: 0.90, description: 'The cliffhanger: dark power erupting.'},
];

// --- Deterministic noise ----------------------------------------------------
function makeRng(seed) {
  let s = seed >>> 0;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >> 17;
    s ^= s << 5; s >>>= 0;
    return (s >>> 0) / 4294967296;
  };
}

// --- Simple biquad band-pass ------------------------------------------------
function bandpass(samples, rate, centre, q) {
  const out = new Float32Array(samples.length);
  const w = 2 * Math.PI * centre / rate;
  const alpha = Math.sin(w) / (2 * q);
  const b0 = alpha, b1 = 0, b2 = -alpha;
  const a0 = 1 + alpha, a1 = -2 * Math.cos(w), a2 = 1 - alpha;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i];
    const y = (b0 / a0) * x + (b1 / a0) * x1 + (b2 / a0) * x2 - (a1 / a0) * y1 - (a2 / a0) * y2;
    out[i] = y;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
  }
  return out;
}

const env = (t, attack, hold, release, total) => {
  if (t < attack) return t / attack;
  if (t < attack + hold) return 1;
  const r = (t - attack - hold) / Math.max(1e-6, total - attack - hold);
  return Math.max(0, 1 - r) ** 1.6;
};

function synth(id) {
  const def = SFX_CATALOGUE.find(s => s.id === id);
  if (!def) throw new Error(`unknown sound '${id}'`);
  const n = Math.floor(def.seconds * AUDIO_RATE);
  const out = new Float32Array(n);
  const rng = makeRng(hash(id));
  const noise = new Float32Array(n);
  for (let i = 0; i < n; i++) noise[i] = rng() * 2 - 1;
  const t = i => i / AUDIO_RATE;

  switch (id) {
    case 'punch-light': {
      const thud = pitchDrop(n, 210, 70, 0.10, 0.5);
      const click = bandpass(noise, AUDIO_RATE, 2600, 2);
      for (let i = 0; i < n; i++) out[i] = 1.0 * thud[i] * env(t(i), 0.001, 0.01, 0.14, def.seconds)
        + 0.45 * click[i] * env(t(i), 0.0005, 0.004, 0.05, def.seconds);
      break;
    }
    case 'punch-heavy': {
      const thud = pitchDrop(n, 130, 42, 0.22, 0.7);
      const crunch = bandpass(noise, AUDIO_RATE, 900, 1.2);
      for (let i = 0; i < n; i++) out[i] = 1.15 * thud[i] * env(t(i), 0.002, 0.02, 0.26, def.seconds)
        + 0.5 * crunch[i] * env(t(i), 0.001, 0.01, 0.16, def.seconds);
      break;
    }
    case 'hit-flesh': {
      const thud = pitchDrop(n, 160, 60, 0.12, 0.55);
      const slap = bandpass(noise, AUDIO_RATE, 1500, 1.0);
      for (let i = 0; i < n; i++) out[i] = 0.9 * thud[i] * env(t(i), 0.001, 0.012, 0.18, def.seconds)
        + 0.55 * slap[i] * env(t(i), 0.0005, 0.006, 0.09, def.seconds);
      break;
    }
    case 'kick': {
      const thud = pitchDrop(n, 110, 36, 0.24, 0.65);
      const air = bandpass(noise, AUDIO_RATE, 700, 0.9);
      for (let i = 0; i < n; i++) out[i] = 1.15 * thud[i] * env(t(i), 0.002, 0.025, 0.26, def.seconds)
        + 0.5 * air[i] * env(t(i), 0.001, 0.015, 0.2, def.seconds);
      break;
    }
    case 'whoosh':
    case 'whoosh-heavy': {
      const heavy = id === 'whoosh-heavy';
      const lo = heavy ? 220 : 420, hi = heavy ? 900 : 1900;
      const swept = sweepBand(noise, AUDIO_RATE, lo, hi, n);
      for (let i = 0; i < n; i++) {
        const bell = Math.sin(Math.PI * i / n) ** 2;
        out[i] = 0.9 * swept[i] * bell;
      }
      break;
    }
    case 'block': {
      const knock = pitchDrop(n, 320, 140, 0.07, 0.4);
      const cloth = bandpass(noise, AUDIO_RATE, 1100, 1.4);
      for (let i = 0; i < n; i++) out[i] = 0.8 * knock[i] * env(t(i), 0.001, 0.008, 0.16, def.seconds)
        + 0.35 * cloth[i] * env(t(i), 0.001, 0.01, 0.12, def.seconds);
      break;
    }
    case 'impact-heavy': {
      const boom = pitchDrop(n, 95, 30, 0.4, 0.8);
      const crunch = bandpass(noise, AUDIO_RATE, 520, 0.8);
      const debris = bandpass(noise, AUDIO_RATE, 2400, 3);
      for (let i = 0; i < n; i++) {
        const d = t(i);
        out[i] = 1.2 * boom[i] * env(d, 0.002, 0.03, 0.5, def.seconds)
          + 0.55 * crunch[i] * env(d, 0.001, 0.012, 0.2, def.seconds)
          + 0.3 * debris[i] * env(Math.max(0, d - 0.06), 0.01, 0.02, 0.3, def.seconds);
      }
      break;
    }
    case 'shockwave': {
      const boom = pitchDrop(n, 70, 24, 0.7, 0.85);
      const rumble = bandpass(noise, AUDIO_RATE, 120, 0.7);
      for (let i = 0; i < n; i++) out[i] = 1.25 * boom[i] * env(t(i), 0.003, 0.05, 0.72, def.seconds)
        + 0.5 * rumble[i] * env(t(i), 0.01, 0.1, 0.68, def.seconds);
      break;
    }
    case 'land': {
      const thud = pitchDrop(n, 85, 32, 0.3, 0.7);
      const dust = bandpass(noise, AUDIO_RATE, 800, 0.8);
      for (let i = 0; i < n; i++) out[i] = 1.2 * thud[i] * env(t(i), 0.002, 0.025, 0.3, def.seconds)
        + 0.4 * dust[i] * env(Math.max(0, t(i) - 0.02), 0.01, 0.02, 0.25, def.seconds);
      break;
    }
    case 'dash': {
      const air = sweepBand(noise, AUDIO_RATE, 300, 2400, n);
      const grit = bandpass(noise, AUDIO_RATE, 1600, 2);
      for (let i = 0; i < n; i++) out[i] = 0.85 * air[i] * env(t(i), 0.004, 0.03, 0.2, def.seconds)
        + 0.3 * grit[i] * env(t(i), 0.001, 0.01, 0.1, def.seconds);
      break;
    }
    case 'clash': {
      const crack = bandpass(noise, AUDIO_RATE, 3200, 1.2);
      const boom = pitchDrop(n, 120, 45, 0.35, 0.6);
      const shimmer = new Float32Array(n);
      for (let i = 0; i < n; i++) shimmer[i] = Math.sin(2 * Math.PI * (1900 + 500 * rng()) * t(i));
      for (let i = 0; i < n; i++) out[i] = 0.9 * crack[i] * env(t(i), 0.0005, 0.01, 0.18, def.seconds)
        + 0.8 * boom[i] * env(t(i), 0.002, 0.02, 0.4, def.seconds)
        + 0.25 * shimmer[i] * env(t(i), 0.002, 0.02, 0.25, def.seconds);
      break;
    }
    case 'power-charge': {
      const detunes = [0, 3, 7, 12];
      for (let i = 0; i < n; i++) {
        const d = t(i);
        const p = d / def.seconds;
        const f = 220 * (1 + 2.2 * p);
        let v = 0;
        for (const det of detunes) v += Math.sin(2 * Math.PI * (f + det) * d) / detunes.length;
        const sparkle = bandpassAt(noise, AUDIO_RATE, 3000 + 3000 * p, 6, i);
        out[i] = 0.65 * v * env(d, 0.15, 0.6, 0.4, def.seconds)
          + 0.3 * sparkle * env(d, 0.1, 0.7, 0.3, def.seconds) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 9 * d));
      }
      break;
    }
    case 'power-burst': {
      const zap = sweepSine(n, 1400, 180, 0.12, 0.5);
      const bloom = bandpass(noise, AUDIO_RATE, 900, 0.8);
      const sparkle = bandpass(noise, AUDIO_RATE, 4200, 4);
      for (let i = 0; i < n; i++) out[i] = 0.9 * zap[i] * env(t(i), 0.001, 0.02, 0.4, def.seconds)
        + 0.7 * bloom[i] * env(t(i), 0.002, 0.04, 0.5, def.seconds)
        + 0.3 * sparkle[i] * env(t(i), 0.001, 0.02, 0.3, def.seconds);
      break;
    }
    case 'zap': {
      const zap = sweepSine(n, 2200, 260, 0.1, 0.55);
      const fizz = bandpass(noise, AUDIO_RATE, 5200, 5);
      for (let i = 0; i < n; i++) out[i] = 0.95 * zap[i] * env(t(i), 0.0005, 0.008, 0.15, def.seconds)
        + 0.35 * fizz[i] * env(t(i), 0.0005, 0.006, 0.12, def.seconds);
      break;
    }
    case 'dark-charge': {
      const growl = pitchDrop(n, 55, 30, 1.3, 0.9);
      const rumble = bandpass(noise, AUDIO_RATE, 90, 0.6);
      for (let i = 0; i < n; i++) {
        const d = t(i), p = d / def.seconds;
        out[i] = (1.0 * growl[i] + 0.55 * rumble[i] * (0.5 + 0.5 * Math.sin(2 * Math.PI * (4 + 8 * p) * d)))
          * env(d, 0.25, 0.75, 0.4, def.seconds);
      }
      break;
    }
    case 'dark-burst': {
      const boom = pitchDrop(n, 80, 26, 0.8, 0.85);
      const roar = bandpass(noise, AUDIO_RATE, 200, 0.5);
      const debris = bandpass(noise, AUDIO_RATE, 1800, 2.5);
      for (let i = 0; i < n; i++) {
        const d = t(i);
        out[i] = 1.25 * boom[i] * env(d, 0.004, 0.08, 0.78, def.seconds)
          + 0.7 * roar[i] * env(d, 0.01, 0.15, 0.7, def.seconds)
          + 0.35 * debris[i] * env(Math.max(0, d - 0.1), 0.01, 0.03, 0.4, def.seconds);
      }
      break;
    }
    default: throw new Error(`no recipe for '${id}'`);
  }
  // Soft-clip and normalize to -1 dBFS.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  const gain = peak > 0 ? 0.891 / peak : 1;
  for (let i = 0; i < n; i++) out[i] = Math.tanh(out[i] * gain * 1.2) * 0.92;
  return out;
}

function pitchDrop(n, fromHz, toHz, dropSeconds, level) {
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const d = i / AUDIO_RATE;
    const p = Math.min(1, d / dropSeconds);
    const f = fromHz + (toHz - fromHz) * p ** 0.7;
    phase += 2 * Math.PI * f / AUDIO_RATE;
    out[i] = Math.sin(phase) * level;
  }
  return out;
}

function sweepSine(n, fromHz, toHz, sweepSeconds, level) {
  const out = new Float32Array(n);
  let phase = 0;
  for (let i = 0; i < n; i++) {
    const d = i / AUDIO_RATE;
    const p = Math.min(1, d / sweepSeconds);
    const f = fromHz * (toHz / fromHz) ** p;
    phase += 2 * Math.PI * f / AUDIO_RATE;
    out[i] = Math.sin(phase) * level * (0.7 + 0.3 * Math.sin(2 * Math.PI * 60 * d));
  }
  return out;
}

function sweepBand(noise, rate, lo, hi, n) {
  // Approximate a swept band-pass by cross-fading two static filters.
  const a = bandpass(noise, rate, lo, 1.2);
  const b = bandpass(noise, rate, hi, 1.2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const p = i / n;
    out[i] = a[i] * (1 - p) + b[i] * p;
  }
  return out;
}

function bandpassAt(noise, rate, centre, q, index) {
  // Single-sample band-pass for inline use (sparkle paths).
  const w = 2 * Math.PI * centre / rate, alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha, a1 = -2 * Math.cos(w), a2 = 1 - alpha;
  bandpassAt.state ??= {x1: 0, x2: 0, y1: 0, y2: 0};
  const s = bandpassAt.state;
  const x = noise[index];
  const y = (alpha / a0) * x - (alpha / a0) * s.x2 - (a1 / a0) * s.y1 - (a2 / a0) * s.y2;
  s.x2 = s.x1; s.x1 = x; s.y2 = s.y1; s.y1 = y;
  return y;
}

function hash(id) {
  let h = 2166136261;
  for (const ch of id) h = (h ^ ch.charCodeAt(0)) * 16777619 >>> 0;
  return h >>> 0;
}

/** Encode mono Float32 samples as a stereo 16-bit WAV file (Uint8Array). */
export function encodeWav(samples) {
  const bytesPerSample = 2, channels = 2;
  const dataBytes = samples.length * channels * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const ascii = (at, text) => {for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));};
  ascii(0, 'RIFF'); view.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, AUDIO_RATE, true);
  view.setUint32(28, AUDIO_RATE * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true); view.setUint16(34, 16, true);
  ascii(36, 'data'); view.setUint32(40, dataBytes, true);
  let at = 44;
  for (let i = 0; i < samples.length; i++) {
    const l = Math.max(-1, Math.min(1, samples[i]));
    const r = Math.max(-1, Math.min(1, samples[i] * 0.96 + (samples[i - 1] ?? 0) * 0.04));
    view.setInt16(at, Math.round(l * 32767), true); at += 2;
    view.setInt16(at, Math.round(r * 32767), true); at += 2;
  }
  return new Uint8Array(buffer);
}

/** Synthesize a catalogue sound → {bytes: Uint8Array, duration: seconds}. */
export function synthesize(id) {
  const samples = synth(id);
  return {bytes: encodeWav(samples), duration: samples.length / AUDIO_RATE};
}

/** Map an impact (from the choreography table) to a sound id. */
export function sfxForImpact(impact) {
  switch (impact.kind) {
    case 'punch': return impact.power >= 0.7 ? 'punch-heavy' : 'punch-light';
    case 'kick': return impact.power >= 0.7 ? 'impact-heavy' : 'kick';
    case 'blast': return 'power-burst';
    case 'slam': return 'shockwave';
    default: return 'kick';
  }
}
