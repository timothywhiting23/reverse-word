#!/usr/bin/env node
// Reverse It — audio-core unit tests. Run: node scripts/test-audio.mjs
import assert from 'node:assert/strict';
import {
  reverseChannels,
  mixToMono,
  trimSilence,
  encodeWav,
  durationSeconds,
} from '../audio-core.mjs';

let passed = 0;
const t = (name, fn) => {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    console.error('FAIL   ' + name);
    console.error(err);
    process.exit(1);
  }
};

t('reverseChannels reverses a short sequence exactly', () => {
  const out = reverseChannels([Float32Array.from([1, 2, 3, 4])]);
  assert.deepEqual([...out[0]], [4, 3, 2, 1]);
});

t('reverseChannels does not mutate its input', () => {
  const src = Float32Array.from([0.1, -0.2, 0.3]);
  const snap = [...src];
  reverseChannels([src]);
  assert.deepEqual([...src], snap);
});

t('reverseChannels reverses every channel independently (stereo)', () => {
  const out = reverseChannels([Float32Array.from([1, 2]), Float32Array.from([10, 20])]);
  assert.deepEqual([...out[0]], [2, 1]);
  assert.deepEqual([...out[1]], [20, 10]);
});

t('double reverse is the identity', () => {
  const src = [Float32Array.from([1, -2, 3, -4, 5])];
  const once = reverseChannels(src);
  const twice = reverseChannels(once);
  assert.deepEqual([...twice[0]], [1, -2, 3, -4, 5]);
});

t('reverse handles odd lengths and preserves length', () => {
  const out = reverseChannels([Float32Array.from([1, 2, 3, 4, 5])]);
  assert.equal(out[0].length, 5);
  assert.deepEqual([...out[0]], [5, 4, 3, 2, 1]);
});

t('mixToMono averages channels', () => {
  const out = mixToMono([Float32Array.from([1, 0]), Float32Array.from([0, 1])]);
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0][0] - 0.5) < 1e-6);
  assert.ok(Math.abs(out[0][1] - 0.5) < 1e-6);
});

t('mixToMono copies a mono input', () => {
  const src = Float32Array.from([0.25, -0.25]);
  const out = mixToMono([src]);
  assert.deepEqual([...out[0]], [...src]);
});

t('trimSilence removes dead air and keeps the signal', () => {
  const sr = 1000;
  const n = 4000;
  const ch = new Float32Array(n); // silence
  for (let i = 2000; i < 2200; i++) ch[i] = 0.5; // 200-sample burst
  const out = trimSilence([ch], sr, { padMs: 10 });
  // 200-sample burst + 10-sample pad each side
  assert.equal(out[0].length, 2200 - 2000 + 20);
  assert.ok(out[0].includes(0.5));
});

t('trimSilence is a no-op (copy) on all-silence input', () => {
  const ch = new Float32Array(500);
  const out = trimSilence([ch], 1000);
  assert.equal(out[0].length, 500);
});

t('trimSilence handles empty arrays', () => {
  const out = trimSilence([new Float32Array(0)], 1000);
  assert.equal(out[0].length, 0);
});

t('encodeWav writes a valid RIFF/WAVE header for mono', () => {
  const sr = 8000;
  const ch = [Float32Array.from([0, 0.5, -0.5, 1, -1])];
  const wav = encodeWav(ch, sr);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const ascii = (o) => String.fromCharCode(...wav.slice(o, o + 4));
  assert.equal(ascii(0), 'RIFF');
  assert.equal(ascii(8), 'WAVE');
  assert.equal(ascii(12), 'fmt ');
  assert.equal(ascii(36), 'data');
  assert.equal(view.getUint32(4, true), 36 + 5 * 2);
  assert.equal(view.getUint16(20, true), 1); // PCM
  assert.equal(view.getUint16(22, true), 1); // mono
  assert.equal(view.getUint32(24, true), sr);
  assert.equal(view.getUint32(28, true), sr * 1 * 2); // byte rate
  assert.equal(view.getUint16(32, true), 2); // block align
  assert.equal(view.getUint16(34, true), 16); // bits
  assert.equal(view.getUint32(40, true), 10); // data size
  assert.equal(wav.byteLength, 44 + 10);
});

t('encodeWav converts samples to int16 and clamps', () => {
  const ch = [Float32Array.from([0, 1, -1, 2, -2])];
  const wav = encodeWav(ch, 8000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const s = (i) => view.getInt16(44 + i * 2, true);
  assert.equal(s(0), 0);
  assert.equal(s(1), 32767);
  assert.equal(s(2), -32768);
  assert.equal(s(3), 32767); // clamped
  assert.equal(s(4), -32768); // clamped
});

t('encodeWav interleaves stereo samples L,R,L,R', () => {
  const ch = [Float32Array.from([1, 0]), Float32Array.from([-1, 0])];
  const wav = encodeWav(ch, 8000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  assert.equal(view.getUint16(22, true), 2); // stereo
  const s = (i) => view.getInt16(44 + i * 2, true);
  assert.equal(s(0), 32767); // L0
  assert.equal(s(1), -32768); // R0
  assert.equal(s(2), 0); // L1
  assert.equal(s(3), 0); // R1
  assert.equal(wav.byteLength, 44 + 2 * 2 * 2);
});

t('reverse then encodeWav yields reversed PCM samples', () => {
  const ch = [Float32Array.from([0.25, 0.5, 0.75])];
  const rev = reverseChannels(ch);
  const wav = encodeWav(rev, 8000);
  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength);
  const s = (i) => view.getInt16(44 + i * 2, true);
  assert.ok(s(0) > s(1) && s(1) > s(2));
  assert.equal(s(0), Math.round(0.75 * 0x7fff));
  assert.equal(s(2), Math.round(0.25 * 0x7fff));
});

t('durationSeconds = frames / sampleRate', () => {
  assert.equal(durationSeconds([new Float32Array(8000)], 8000), 1);
  assert.equal(durationSeconds([new Float32Array(0)], 8000), 0);
});

console.log(`PASSED — ${passed} audio-core checks`);
