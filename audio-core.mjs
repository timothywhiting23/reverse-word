// Reverse It — pure audio helpers. No browser APIs, so they unit-test in Node.

/** Reverse every channel of a list of Float32Arrays. Does not mutate the input. */
export function reverseChannels(channels) {
  return channels.map((ch) => {
    const n = ch.length;
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = ch[n - 1 - i];
    return out;
  });
}

/** Average any number of channels down to one mono channel. */
export function mixToMono(channels) {
  if (channels.length === 1) return [channels[0].slice()];
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (const ch of channels) {
    for (let i = 0; i < n; i++) out[i] += ch[i];
  }
  for (let i = 0; i < n; i++) out[i] /= channels.length;
  return [out];
}

/**
 * Trim leading/trailing near-silence so the reversed clip starts right away
 * (dead air at the end of a recording becomes dead air at the start once flipped).
 * Keeps `padMs` of padding on each side. Returns new arrays.
 */
export function trimSilence(channels, sampleRate, opts = {}) {
  const padMs = opts.padMs ?? 60;
  const n = channels[0] ? channels[0].length : 0;
  if (n === 0) return channels.map((c) => c.slice());

  let peak = 0;
  for (const ch of channels) {
    for (let i = 0; i < n; i++) {
      const a = Math.abs(ch[i]);
      if (a > peak) peak = a;
    }
  }
  if (peak < 1e-4) return channels.map((c) => c.slice());

  const thr = Math.max(0.006, peak * 0.04);
  let first = -1;
  let last = -1;
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (const ch of channels) {
      const a = Math.abs(ch[i]);
      if (a > m) m = a;
    }
    if (m > thr) {
      if (first < 0) first = i;
      last = i;
    }
  }
  if (first < 0) return channels.map((c) => c.slice());

  const pad = Math.round((sampleRate * padMs) / 1000);
  const start = Math.max(0, first - pad);
  const end = Math.min(n, last + pad + 1);
  return channels.map((c) => c.slice(start, end));
}

function writeAscii(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

/**
 * Encode channels as a 16-bit PCM WAV file (interleaved if stereo).
 * Returns a Uint8Array.
 */
export function encodeWav(channels, sampleRate) {
  const numCh = channels.length;
  const frames = channels[0].length;
  const bytesPerSample = 2;
  const dataSize = frames * numCh * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numCh, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numCh * bytesPerSample, true); // byte rate
  view.setUint16(32, numCh * bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = channels[c][i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      offset += 2;
    }
  }
  return new Uint8Array(buffer);
}

export function durationSeconds(channels, sampleRate) {
  return channels[0] ? channels[0].length / sampleRate : 0;
}
