# Reverse It — free "say it backwards" party game

Live: **https://reverse.timwhiting.org**

A free, ad-free, account-free version of the reverse-audio party game. Record a phrase,
hear it played backwards, copy the gibberish, then flip your copy back — did it turn into
real words? Installable as a phone app (PWA), works offline, and recordings never leave
the device.

## What's inside

| File | Purpose |
|---|---|
| `index.html` | App shell: home, Just Play, Game Night, results, how-to |
| `app.mjs` | Screens, round state machine, scoring, install flow |
| `audio.mjs` | Browser audio: MediaRecorder, decode, flip, playback |
| `audio-core.mjs` | Pure DSP helpers (reverse, mix, silence-trim, WAV encode) — unit-tested |
| `prompts.mjs` | 5 built-in phrase packs (300 phrases) |
| `style.css` | Dark stage, lime/magenta chunky UI |
| `sw.js` | Service worker (network-first shell, offline fallback) |
| `manifest.webmanifest`, `icons/` | PWA metadata + icons |
| `server.mjs` | Zero-dependency static server (`REVERSE_PORT`, default 8972) |
| `start.sh` | Detached launcher for the server |
| `scripts/test-audio.mjs`, `scripts/test-prompts.mjs` | Node unit tests |
| `scripts/verify.py` | One-command gate: tests + syntax + manifest/icons + served endpoints |
| `scripts/make_icons.py` | Regenerates the icons + favicon |

## The trick

Everything is one idea: record with `MediaRecorder` → `AudioContext.decodeAudioData` →
copy each channel's `Float32Array` → reverse the samples → re-encode as 16-bit WAV and
play it. Copying the reversed sounds and flipping your take back uses the same function
twice. No speech recognition, no server, no uploads.

## Run it locally

```bash
node server.mjs            # → http://localhost:8972
python3 scripts/verify.py  # full gate (spawns its own test port)
```

## Deploy notes (this instance)

- Served by `node server.mjs` on port **8972**, registered in
  `~/.agent37/hooks/post-restart.sh` so it comes back after a container restart.
- Public link: `/home/node/timwhiting-proxy/src/worker.js` maps
  `reverse.timwhiting.org` (in `UPSTREAMS`) to the exposed `agent37.app` URL.
- After changing files, just reload: the server reads from disk per request and the
  service worker is network-first. Bump `VERSION` in `sw.js` only when the shell list
  changes.
