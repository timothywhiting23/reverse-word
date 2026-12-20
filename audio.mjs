// Reverse It — browser audio glue: record, decode, flip, play.
// Everything happens on the device. Nothing is uploaded or stored.

import { reverseChannels, mixToMono, trimSilence, encodeWav } from './audio-core.mjs';

const MIME_PREFERENCE = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/mp4',
  'audio/ogg;codecs=opus',
];

let ctx = null;

export function audioContext() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('This browser does not support Web Audio.');
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

export function micSupported() {
  return !!(
    navigator.mediaDevices &&
    todayGetUserMedia() &&
    typeof window.MediaRecorder !== 'undefined'
  );
}

function todayGetUserMedia() {
  return navigator.mediaDevices && navigator.mediaDevices.getUserMedia
    ? navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
    : null;
}

export function pickMimeType() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const t of MIME_PREFERENCE) {
    try {
      if (MediaRecorder.isTypeSupported(t)) return t;
    } catch {
      /* ignore */
    }
  }
  return '';
}

/** One shared recorder: start() opens the mic, stop() resolves with the recorded Blob. */
export function createRecorder() {
  let stream = null;
  let mr = null;
  let chunks = [];
  let stopped = null;
  let resolveStopped = null;

  function release() {
    if (stream) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        /* ignore */
      }
      stream = null;
    }
  }

  return {
    async start() {
      const gum = todayGetUserMedia();
      if (!gum || typeof MediaRecorder === 'undefined') {
        throw new DOMException('Microphone recording is not supported in this browser.', 'NotSupportedError');
      }
      release();
      stream = await gum({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      const mime = pickMimeType();
      try {
        mr = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      } catch {
        mr = new MediaRecorder(stream);
      }
      chunks = [];
      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      stopped = new Promise((resolve) => {
        resolveStopped = resolve;
      });
      mr.onstop = () => {
        if (resolveStopped) {
          const r = resolveStopped;
          resolveStopped = null;
          r();
        }
      };
      mr.start(100);
    },

    async stop() {
      if (!mr) return new Blob([]);
      if (mr.state !== 'inactive') {
        try {
          mr.stop();
        } catch {
          /* ignore */
        }
      }
      await stopped;
      if (!mr) return new Blob([]); // cancelled while stopping
      const type = mr.mimeType || 'audio/webm';
      const blob = new Blob(chunks, { type });
      mr = null;
      chunks = [];
      release();
      return blob;
    },

    cancel() {
      try {
        if (mr && mr.state !== 'inactive') mr.stop();
      } catch {
        /* ignore */
      }
      mr = null;
      chunks = [];
      release();
      if (resolveStopped) {
        const r = resolveStopped;
        resolveStopped = null;
        r();
      }
    },
  };
}

function decodeAudio(arrayBuffer) {
  const ac = audioContext();
  const copy = arrayBuffer.slice(0);
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (b) => {
      if (!settled) {
        settled = true;
        resolve(b);
      }
    };
    const bad = (e) => {
      if (!settled) {
        settled = true;
        reject(e || new Error('Could not decode the recording.'));
      }
    };
    try {
      const p = ac.decodeAudioData(copy, ok, bad);
      if (p && typeof p.then === 'function') p.then(ok, bad);
    } catch (e) {
      bad(e);
    }
  });
}

/**
 * Turn a raw recording into two WAV Blobs: the clip forwards and the same clip
 * reversed (mono, silence-trimmed). This is the whole trick.
 */
export async function flipClip(blob) {
  if (!blob || blob.size === 0) throw new Error('The recording came out empty — try again.');
  const raw = await blob.arrayBuffer();
  const decoded = await decodeAudio(raw);
  const chans = [];
  for (let c = 0; c < decoded.numberOfChannels; c++) chans.push(decoded.getChannelData(c).slice());
  const mono = mixToMono(chans);
  const trimmed = trimSilence(mono, decoded.sampleRate, { padMs: 70 });
  const reversed = reverseChannels(trimmed);
  const originalBlob = new Blob([encodeWav(trimmed, decoded.sampleRate)], { type: 'audio/wav' });
  const reversedBlob = new Blob([encodeWav(reversed, decoded.sampleRate)], { type: 'audio/wav' });
  return {
    originalBlob,
    reversedBlob,
    duration: trimmed[0].length / decoded.sampleRate,
    sampleRate: decoded.sampleRate,
  };
}

/** Wrap a flipClip() result in the object URLs the UI plays. */
export function makeClip(result) {
  return {
    originalBlob: result.originalBlob,
    reversedBlob: result.reversedBlob,
    duration: result.duration,
    origUrl: URL.createObjectURL(result.originalBlob),
    revUrl: URL.createObjectURL(result.reversedBlob),
  };
}

export function releaseClip(clip) {
  if (!clip) return;
  for (const k of ['origUrl', 'revUrl']) {
    if (clip[k]) {
      try {
        URL.revokeObjectURL(clip[k]);
      } catch {
        /* ignore */
      }
      clip[k] = null;
    }
  }
}

/** Play a URL through the single shared <audio id="player">. */
export function playUrl(url, opts = {}) {
  const rate = opts.rate || 1;
  const el = document.getElementById('player');
  if (!el || !url) return Promise.resolve();
  try {
    el.pause();
  } catch {
    /* ignore */
  }
  el.src = url;
  try {
    el.preservesPitch = false;
    el.mozPreservesPitch = false;
    el.webkitPreservesPitch = false;
  } catch {
    /* ignore */
  }
  try {
    el.playbackRate = rate;
  } catch {
    /* ignore */
  }
  try {
    el.currentTime = 0;
  } catch {
    /* ignore */
  }
  let p;
  try {
    p = el.play();
  } catch {
    return Promise.resolve();
  }
  if (p && p.then) {
    return p
      .then(() => {
        try {
          el.playbackRate = rate;
        } catch {
          /* ignore */
        }
      })
      .catch(() => {});
  }
  return Promise.resolve();
}

export function stopPlayback() {
  const el = document.getElementById('player');
  if (!el) return;
  try {
    el.pause();
  } catch {
    /* ignore */
  }
  try {
    el.currentTime = 0;
  } catch {
    /* ignore */
  }
}
