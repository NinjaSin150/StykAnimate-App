import test from 'node:test';
import assert from 'node:assert/strict';
import {SFX_CATALOGUE, synthesize, sfxForImpact} from '../mcp/lib/sfx-synth.mjs';
import {addSfx} from '../mcp/lib/audio.mjs';
import {emptyProject} from '../mcp/lib/project.mjs';

// The SFX pack is synthesized locally and deterministically; these tests pin
// the WAV format the app accepts (src/audio-pcm.mjs) and the document shape
// the audio model validates (src/audio-model.mjs).

const view = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const text = (v, at, len) => String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + at, len));

test('every catalogue sound synthesizes to a well-formed stereo WAV', () => {
  for (const {id, seconds} of SFX_CATALOGUE) {
    const {bytes, duration} = synthesize(id);
    const v = view(bytes);
    assert.equal(text(v, 0, 4), 'RIFF', `${id}: RIFF`);
    assert.equal(text(v, 8, 4), 'WAVE', `${id}: WAVE`);
    assert.equal(text(v, 12, 4), 'fmt ', `${id}: fmt chunk`);
    assert.equal(v.getUint16(20, true), 1, `${id}: PCM`);
    assert.equal(v.getUint16(22, true), 2, `${id}: stereo`);
    assert.equal(v.getUint32(24, true), 48000, `${id}: 48 kHz`);
    assert.equal(v.getUint16(34, true), 16, `${id}: 16-bit`);
    assert.equal(text(v, 36, 4), 'data', `${id}: data chunk`);
    assert.equal(v.getUint32(40, true), bytes.length - 44, `${id}: data size`);
    assert.ok(Math.abs(duration - seconds) < 0.02, `${id}: duration ${duration} ≈ ${seconds}`);
    // The samples are not silent and not clipped.
    let peak = 0;
    for (let at = 44; at < bytes.length; at += 2) peak = Math.max(peak, Math.abs(v.getInt16(at, true)));
    assert.ok(peak > 20000, `${id}: audible (peak ${peak})`);
    assert.ok(peak <= 32767, `${id}: not clipped`);
  }
});

test('synthesis is deterministic', () => {
  const a = synthesize('punch-heavy'), b = synthesize('punch-heavy');
  assert.deepEqual([...a.bytes], [...b.bytes]);
  // Different sounds differ.
  const c = synthesize('kick');
  assert.notDeepEqual([...a.bytes], [...c.bytes]);
});

test('sounds embed into a document in the audio model\'s shape', () => {
  const project = emptyProject({});
  const first = addSfx(project, 'punch-light', {tick: 12, gain: 1.2});
  const second = addSfx(project, 'punch-light', {tick: 36});   // reuses the asset
  const audio = project._styk.audio;
  assert.equal(Object.keys(audio.assets).length, 1, 'the same sound reuses its asset');
  assert.equal(audio.tracks.length, 1);
  assert.equal(audio.tracks[0].clips.length, 2);
  const asset = audio.assets[first.assetId];
  assert.equal(asset.size, asset.chunks.reduce((sum, c) => sum + Buffer.from(c.data_base64, 'base64').length, 0));
  assert.ok(asset.duration > 0 && asset.duration <= 1, 'a short one-shot');
  assert.ok(asset.peaks.length >= 8 && asset.peaks.every(p => p >= 0 && p <= 1));
  // tick 12 at 24 fps = 0.5 s.
  assert.ok(Math.abs(audio.tracks[0].clips[0].start - 0.5) < 1e-9);
  assert.equal(audio.tracks[0].clips[0].gain, 1.2);
  assert.equal(second.assetId, first.assetId);
});

test('impacts map to sensible sounds', () => {
  assert.equal(sfxForImpact({kind: 'punch', power: 0.35}), 'punch-light');
  assert.equal(sfxForImpact({kind: 'punch', power: 0.8}), 'punch-heavy');
  assert.equal(sfxForImpact({kind: 'kick', power: 0.6}), 'kick');
  assert.equal(sfxForImpact({kind: 'kick', power: 0.9}), 'impact-heavy');
  assert.equal(sfxForImpact({kind: 'blast', power: 1}), 'power-burst');
  assert.equal(sfxForImpact({kind: 'slam', power: 1}), 'shockwave');
});

test('a long sound is split into 192 KiB chunks', () => {
  const project = emptyProject({});
  const {assetId} = addSfx(project, 'dark-charge', {tick: 0});
  const asset = project._styk.audio.assets[assetId];
  assert.equal(asset.duration, 1.4);
  // 1.4 s × 48000 × 2ch × 2B = 268800 bytes — split across two chunks.
  const sizes = asset.chunks.map(c => Buffer.from(c.data_base64, 'base64').length);
  assert.ok(sizes.length >= 2, `expected chunking, got ${JSON.stringify(sizes)}`);
  assert.ok(sizes[0] === 192 * 1024, 'first chunk is exactly 192 KiB');
  assert.equal(asset.size, sizes.reduce((a, b) => a + b, 0));
});
