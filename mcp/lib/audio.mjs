// Embeds synthesized SFX into a document's audio timeline (`_styk.audio`),
// in exactly the shape the app's audio model expects (src/audio-model.mjs):
// assets as base64 chunks of at most 192 KiB, times in seconds, a clip per
// trigger at `start = tick / fps`. Peaks follow the app's wavePeaks maths so
// the timeline draws the same waveform the app would.

import {Buffer} from 'node:buffer';
import {AUDIO_RATE, synthesize} from './sfx-synth.mjs';

const CHUNK_BYTES = 192 * 1024;

const toBase64 = bytes => Buffer.from(bytes).toString('base64');

/** Waveform peaks the way the app computes them (src/audio-pcm.mjs wavePeaks). */
function peaksOf(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const frames = Math.floor((bytes.length - 44) / 4);   // stereo s16 after the header
  const bins = Math.min(512, Math.max(1, Math.floor(frames / 64)));
  const peaks = [];
  const per = Math.max(1, Math.floor(frames / bins));
  for (let b = 0; b < bins; b++) {
    let peak = 0;
    for (let i = b * per; i < Math.min(frames, (b + 1) * per); i++) {
      const l = Math.abs(view.getInt16(44 + i * 4, true)) / 32768;
      if (l > peak) peak = l;
    }
    peaks.push(Number(peak.toFixed(3)));
  }
  return peaks;
}

let counter = 0;
const freshId = prefix => `${prefix}-${Date.now().toString(36)}-${(counter++).toString(36)}`;

/**
 * Add a sound to the project's audio timeline.
 * Returns the asset id (reused when the same sound is added again).
 */
export function addSfx(project, soundId, {tick, gain = 1, fadeIn = 0, fadeOut = 0, trackName = 'SFX'}) {
  const audio = project._styk.audio;
  const fps = project.fps ?? 24;
  const synth = synthesize(soundId);
  let asset = Object.values(audio.assets).find(a => a.soundId === soundId);
  if (!asset) {
    const id = freshId('sound');
    const chunks = [];
    for (let at = 0; at < synth.bytes.length; at += CHUNK_BYTES) {
      chunks.push({data_base64: toBase64(synth.bytes.subarray(at, at + CHUNK_BYTES))});
    }
    asset = {id, soundId, name: `${soundId}.wav`, size: synth.bytes.length,
      duration: synth.duration, peaks: peaksOf(synth.bytes), chunks};
    audio.assets[id] = asset;
  }
  let track = audio.tracks.find(t => t.name === trackName);
  if (!track) {
    track = {id: freshId('audio'), name: trackName, gain: 1, mute: false, solo: false, clips: []};
    audio.tracks.push(track);
  }
  const clip = {id: freshId('clip'), assetId: asset.id,
    start: Math.max(0, tick) / fps, offset: 0, duration: asset.duration,
    gain: Math.min(4, Math.max(0, gain)), fadeIn, fadeOut: Math.min(fadeOut, asset.duration)};
  track.clips.push(clip);
  return {assetId: asset.id, clipId: clip.id, startSeconds: clip.start, duration: clip.duration};
}
