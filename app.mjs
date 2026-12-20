// Reverse It — app screens, game flow, install flow. Vanilla JS, no dependencies.
import { drawPrompt } from './prompts.mjs';
import {
  createRecorder,
  flipClip,
  makeClip,
  releaseClip,
  playUrl,
  stopPlayback,
} from './audio.mjs';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const state = {
  screen: 'home',
  solo: null,
  game: null,
  setup: { names: ['', ''], rounds: 4 },
};

const recorder = createRecorder();

let toastTimer = null;
function toast(msg, ms = 2400) {
  const el = $('#toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, ms);
}

/* ======================================================================
   Hold-to-record pad
   ====================================================================== */

function attachHoldPad(el, opts) {
  if (!el) return;
  const labelEl = $('.pad-label', el);
  const timeEl = $('.pad-time', el);
  const iconEl = $('.pad-icon', el);
  const labelDefault = labelEl ? labelEl.textContent : '';
  const iconDefault = iconEl ? iconEl.textContent : '';
  let active = false;
  let started = false;
  let stopRequested = false;
  let t0 = 0;
  let tick = null;

  function beginUI() {
    t0 = performance.now();
    el.classList.add('recording');
    if (iconEl) iconEl.textContent = '⏺';
    if (labelEl) labelEl.textContent = opts.recLabel || 'LISTENING…';
    if (timeEl) timeEl.textContent = '0.0s';
    tick = setInterval(() => {
      if (timeEl) timeEl.textContent = ((performance.now() - t0) / 1000).toFixed(1) + 's';
    }, 100);
  }

  function endUI() {
    if (tick) {
      clearInterval(tick);
      tick = null;
    }
    el.classList.remove('recording', 'down', 'starting');
    if (iconEl) iconEl.textContent = iconDefault;
    if (labelEl) labelEl.textContent = labelDefault;
    if (timeEl) timeEl.textContent = '';
  }

  async function doStart() {
    active = true;
    started = false;
    stopRequested = false;
    el.classList.add('starting');
    try {
      await recorder.start();
    } catch (err) {
      active = false;
      started = false;
      endUI();
      opts.onError(err);
      return;
    }
    el.classList.remove('starting');
    started = true;
    if (stopRequested || !active) {
      active = false;
      started = false;
      try {
        await recorder.stop();
      } catch {
        /* ignore */
      }
      endUI();
      opts.onTooShort();
      return;
    }
    beginUI();
  }

  async function doStop() {
    if (!started) return;
    started = false;
    const elapsed = (performance.now() - t0) / 1000;
    endUI();
    let blob;
    try {
      blob = await recorder.stop();
    } catch (err) {
      opts.onError(err);
      return;
    }
    if (elapsed < 0.35 || !blob || blob.size === 0) {
      opts.onTooShort();
      return;
    }
    try {
      await opts.onDone(blob, elapsed);
    } catch (err) {
      opts.onError(err);
    }
  }

  function down(e) {
    if (e && e.type === 'pointerdown') {
      e.preventDefault();
      try {
        el.setPointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
    }
    if (active) return;
    el.classList.add('down');
    doStart();
  }

  function up(e) {
    if (e && e.type === 'keyup') e.preventDefault();
    if (!active && !started) return;
    el.classList.remove('down');
    active = false;
    if (started) doStop();
    else stopRequested = true;
  }

  el.addEventListener('pointerdown', down);
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('keydown', (e) => {
    if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
      e.preventDefault();
      down(null);
    }
  });
  el.addEventListener('keyup', (e) => {
    if (e.key === ' ' || e.key === 'Enter') up(e);
  });
  el.addEventListener('click', (e) => e.preventDefault());
}

/* ======================================================================
   Microphone errors
   ====================================================================== */

function micErrorInfo(err) {
  const name = err && err.name ? err.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return {
      title: 'Microphone is blocked',
      body: 'Tap the lock / settings icon in your browser&rsquo;s address bar, set <b>Microphone</b> to <b>Allow</b>, then reload this page. On Android Chrome: tap <b>⋮</b> &rarr; <b>Settings</b> &rarr; <b>Site settings</b> &rarr; <b>Microphone</b>.',
    };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return {
      title: 'No microphone found',
      body: 'This device didn&rsquo;t report a microphone. Check that nothing else is using it, then try again.',
    };
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return {
      title: 'Microphone is busy',
      body: 'Another app is using the microphone. Close it and try again.',
    };
  }
  if (name === 'NotSupportedError') {
    return {
      title: 'Recording isn&rsquo;t available here',
      body: 'This browser can&rsquo;t record audio, or the page isn&rsquo;t on a secure (https) connection. Open this site in Chrome or Safari over https.',
    };
  }
  return {
    title: 'Couldn&rsquo;t start recording',
    body: 'Something stopped the microphone from starting. Check the microphone permission for this site and try again.',
  };
}

function showMicError(err) {
  console.warn('mic error', err);
  const info = micErrorInfo(err);
  const modal = $('#mic-modal');
  if (!modal) return;
  $('#mic-modal-title').textContent = info.title;
  $('#mic-modal-body').innerHTML = info.body;
  modal.hidden = false;
}

/* ======================================================================
   Sharing
   ====================================================================== */

function shareFilesSupported() {
  try {
    if (!navigator.share || !navigator.canShare) return false;
    const probe = new File([new Uint8Array([1, 2, 3])], 'probe.wav', { type: 'audio/wav' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

async function shareClip(clip) {
  if (!clip) return;
  try {
    const file = new File([clip.reversedBlob], 'reverse-it-flip.wav', { type: 'audio/wav' });
    await navigator.share({
      files: [file],
      title: 'Reverse It',
      text: 'Can you tell what this was before it was flipped?',
    });
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    toast('Sharing isn’t available here — use “Save the audio”.');
  }
}

/* ======================================================================
   Solo: Just Play
   ====================================================================== */

function freshSolo() {
  return { phase: 'record', clip: null, mimic: null, slow: false };
}

function resetSolo() {
  if (state.solo) {
    releaseClip(state.solo.clip);
    releaseClip(state.solo.mimic);
  }
  state.solo = freshSolo();
}

function renderSolo() {
  const s = state.solo || (state.solo = freshSolo());
  const body = $('#solo-body');
  if (!body) return;
  const phases = ['record', 'backwards', 'mimic', 'reveal'];
  const labels = ['Record', 'Listen', 'Copy', 'Reveal'];
  const idx = phases.indexOf(s.phase);
  let html = `<div class="crumbs">${phases
    .map((p, i) => `<span class="${i === idx ? 'on' : i < idx ? 'done' : ''}">${labels[i]}</span>`)
    .join('')}</div>`;

  if (s.phase === 'record') {
    html += `
      <h2 class="screen-title">Just Play</h2>
      <p class="hint">Say a word or a short phrase, then hear what it sounds like backwards.</p>
      <div class="padwrap">
        <button class="pad pad-lime" id="solo-pad" type="button">
          <span class="pad-icon">🎙</span>
          <span class="pad-label">HOLD TO RECORD</span>
          <span class="pad-time"></span>
        </button>
      </div>
      <p class="micro">Short phrase works best. Nothing is saved or uploaded — it disappears when you leave this screen.</p>`;
  } else if (s.phase === 'backwards') {
    html += `
      <h2 class="screen-title">That’s you, <span class="grad">backwards.</span></h2>
      <p class="hint">Listen a couple of times. The trick is to copy the <b>sounds</b> you hear — not the spelling.</p>
      <div class="stack">
        <button class="btn btn-lime btn-xl" data-act="solo-play-rev" type="button">▶ Play it backwards</button>
        <button class="btn btn-ghost ${s.slow ? 'on' : ''}" data-act="solo-slow" type="button">🐢 ${s.slow ? 'Slow-mo: ON (0.75×)' : 'Slow it down (0.75×)'}</button>
      </div>
      <button class="btn btn-magenta btn-big" data-act="solo-to-mimic" type="button">Now you copy it →</button>`;
  } else if (s.phase === 'mimic') {
    html += `
      <h2 class="screen-title">Your turn 🎤</h2>
      <p class="hint">Hold the button and copy those backwards sounds as closely as you can. It’s supposed to sound weird.</p>
      <button class="btn btn-ghost" data-act="solo-play-rev" type="button">↩ Hear the backwards sound again</button>
      <div class="padwrap">
        <button class="pad pad-magenta" id="solo-pad" type="button">
          <span class="pad-icon">🎙</span>
          <span class="pad-label">HOLD TO COPY IT</span>
          <span class="pad-time"></span>
        </button>
      </div>`;
  } else {
    const m = s.mimic;
    const canShare = shareFilesSupported();
    html += `
      <h2 class="screen-title">Flipped back 🔄</h2>
      <p class="hint">This is your copy, played the right way round. Does it sound like what you said?</p>
      <div class="stack">
        <button class="btn btn-magenta btn-xl" data-act="solo-play-flip" type="button">▶ Play your copy, flipped back</button>
        <button class="btn btn-lime btn-big" data-act="solo-play-orig" type="button">★ Hear the original</button>
      </div>
      <div class="stack stack-tight">
        <button class="btn btn-ghost" data-act="solo-mimic-again" type="button">🎙 Try the copy again</button>
        ${canShare ? '<button class="btn btn-ghost" data-act="solo-share" type="button">📤 Share it</button>' : ''}
        <a class="btn btn-ghost" href="${m.revUrl}" download="reverse-it-flip.wav">💾 Save the audio</a>
      </div>
      <button class="btn btn-ghost" data-act="solo-restart" type="button">↩ Start over</button>`;
  }

  body.innerHTML = html;

  const padEl = $('#solo-pad', body);
  if (padEl) {
    attachHoldPad(padEl, {
      recLabel: 'LISTENING…',
      onDone: async (blob) => {
        try {
          const result = await flipClip(blob);
          if (!state.solo) return;
          if (state.solo.phase === 'record') {
            releaseClip(state.solo.clip);
            state.solo.clip = makeClip(result);
            state.solo.phase = 'backwards';
            state.solo.slow = false;
          } else {
            releaseClip(state.solo.mimic);
            state.solo.mimic = makeClip(result);
            state.solo.phase = 'reveal';
          }
          renderSolo();
        } catch (err) {
          console.warn(err);
          toast((err && err.message) || 'Could not flip that recording — try again.', 3000);
          renderSolo();
        }
      },
      onTooShort: () => toast('Hold the button while you talk 🎙'),
      onError: (err) => showMicError(err),
    });
  }
}

/* ======================================================================
   Setup
   ====================================================================== */

function renderSetup() {
  const st = state.setup;
  const body = $('#setup-body');
  if (!body) return;
  const rows = st.names
    .map(
      (name, i) => `
      <div class="namerow">
        <span class="pnum">${i + 1}</span>
        <input class="nameinput" data-idx="${i}" type="text" maxlength="14" placeholder="Player ${i + 1}"
               value="${esc(name)}" autocomplete="off" autocapitalize="words" spellcheck="false" enterkeyhint="done">
        ${
          st.names.length > 2
            ? `<button class="mini" data-act="setup-remove" data-idx="${i}" aria-label="Remove player ${i + 1}" type="button">✕</button>`
            : '<span class="mini-spacer"></span>'
        }
      </div>`
    )
    .join('');

  body.innerHTML = `
    <h2 class="screen-title">Game Night</h2>
    <p class="hint">One phone gets passed around. Every round, each player records once and guesses once.</p>
    <div class="panel">
      <div class="kicker">Players</div>
      <div class="namelist">${rows}</div>
      ${
        st.names.length < 8
          ? '<button class="btn btn-ghost" data-act="setup-add" type="button">＋ Add a player</button>'
          : '<p class="micro">8 players max — that’s the whole living room.</p>'
      }
    </div>
    <div class="panel">
      <div class="kicker">Rounds</div>
      <div class="chips">
        ${[2, 4, 6]
          .map((n) => `<button class="chip ${st.rounds === n ? 'on' : ''}" data-act="setup-rounds" data-n="${n}" type="button">${n} round${n > 1 ? 's' : ''}</button>`)
          .join('')}
      </div>
    </div>
    <button class="btn btn-lime btn-big" data-act="setup-start" type="button">Start the game →</button>`;
}

/* ======================================================================
   Round flow
   ====================================================================== */

function startGame(names, rounds) {
  state.game = {
    players: names.map((name) => ({ name, score: 0 })),
    rounds,
    round: 0,
    turn: 0,
    phase: 'pass-recorder',
    clip: null,
    mimic: null,
    prompt: '',
    promptPack: '',
    lastPrompt: '',
    slow: false,
  };
  showScreen('round');
}

function clearTurnClips() {
  const g = state.game;
  if (!g) return;
  releaseClip(g.clip);
  releaseClip(g.mimic);
  g.clip = null;
  g.mimic = null;
}

function finishTurn(correct) {
  const g = state.game;
  if (!g) return;
  stopPlayback();
  const gue = g.players[(g.turn + 1) % g.players.length];
  if (correct) gue.score += 1;
  const n = g.players.length;
  clearTurnClips();
  g.turn += 1;
  if (g.turn >= n) {
    g.turn = 0;
    g.round += 1;
  }
  if (g.round >= g.rounds) {
    showScreen('results');
    return;
  }
  g.phase = 'pass-recorder';
  g.prompt = '';
  g.promptPack = '';
  g.slow = false;
  renderRound();
}

function renderRound() {
  const g = state.game;
  const body = $('#round-body');
  if (!body) return;
  if (!g) {
    body.innerHTML = '';
    return;
  }
  const rec = g.players[g.turn];
  const gue = g.players[(g.turn + 1) % g.players.length];
  const anyScore = g.players.some((p) => p.score > 0);
  let html = `<div class="progress">Round ${g.round + 1} of ${g.rounds} · Turn ${g.turn + 1} of ${g.players.length}</div>`;
  if (anyScore) {
    html += `<div class="scores-mini">${g.players
      .map((p) => `<span class="scorechip ${p.score > 0 ? 'has' : ''}">${esc(p.name)} <b>${p.score}</b></span>`)
      .join('')}</div>`;
  }

  if (g.phase === 'pass-recorder') {
    html += `
      <div class="bigcard">
        <div class="kicker">Pass the phone to</div>
        <div class="bigname">${esc(rec.name)}</div>
        <p class="hint">You’ll say a secret phrase. Then <b>${esc(gue.name)}</b> has to copy it <b>backwards</b>.</p>
      </div>
      <button class="btn btn-lime btn-big" data-act="round-ready-rec" type="button">I’m ${esc(rec.name)} — ready</button>`;
  } else if (g.phase === 'record') {
    html += `
      <div class="bigcard">
        <div class="kicker">${esc(rec.name)}’s secret phrase${g.promptPack ? ' · ' + esc(g.promptPack) : ''}</div>
        <div class="phrase">${esc(g.prompt)}</div>
        ${g.clip ? '' : '<button class="btn btn-ghost btn-small" data-act="round-new-prompt" type="button">🎲 Give me a different phrase</button>'}
        <p class="micro">Say it clearly. Don’t let ${esc(gue.name)} see this screen!</p>
      </div>`;
    if (g.clip) {
      html += `
      <div class="stack">
        <button class="btn btn-ghost" data-act="round-check-rec" type="button">▶ Check my recording (forwards)</button>
        <button class="btn btn-lime btn-big" data-act="round-use-rec" type="button">Use this recording →</button>
        <button class="btn btn-ghost btn-small" data-act="round-redo-rec" type="button">Record again</button>
      </div>`;
    } else {
      html += `
      <div class="padwrap">
        <button class="pad pad-lime" id="round-pad" type="button">
          <span class="pad-icon">🎙</span>
          <span class="pad-label">HOLD TO RECORD</span>
          <span class="pad-time"></span>
        </button>
      </div>
      <p class="micro">Hold the phone near your mouth, say it a little slowly, release when you’re done.</p>`;
    }
  } else if (g.phase === 'pass-guesser') {
    html += `
      <div class="bigcard">
        <div class="kicker">Pass the phone to</div>
        <div class="bigname">${esc(gue.name)}</div>
        <p class="hint">You’ll hear <b>${esc(rec.name)}’s</b> phrase played <b>backwards</b>. Copy those sounds, and we’ll flip your copy back.</p>
      </div>
      <button class="btn btn-lime btn-big" data-act="round-ready-gue" type="button">I’m ${esc(gue.name)} — ready</button>`;
  } else if (g.phase === 'listen') {
    html += `
      <div class="bigcard">
        <div class="kicker">${esc(gue.name)}, listen closely</div>
        <div class="listenicon">🔁</div>
        <p class="hint">This is <b>${esc(rec.name)}’s</b> phrase, played backwards. Play it as many times as you like.</p>
      </div>
      <div class="stack">
        <button class="btn btn-lime btn-xl" data-act="round-play-rev" type="button">▶ Play it backwards</button>
        <button class="btn btn-ghost ${g.slow ? 'on' : ''}" data-act="round-slow" type="button">🐢 ${g.slow ? 'Slow-mo: ON (0.75×)' : 'Slow it down (0.75×)'}</button>
      </div>
      <button class="btn btn-magenta btn-big" data-act="round-to-mimic" type="button">I’m ready to copy it →</button>`;
  } else if (g.phase === 'mimic') {
    html += `
      <div class="bigcard">
        <div class="kicker">Now copy it, ${esc(gue.name)}</div>
        <p class="hint">Say the weird sounds you just heard, as closely as you can.</p>
      </div>
      <button class="btn btn-ghost" data-act="round-play-rev" type="button">↩ Hear it backwards again</button>
      <div class="padwrap">
        <button class="pad pad-magenta" id="round-pad" type="button">
          <span class="pad-icon">🎙</span>
          <span class="pad-label">HOLD TO COPY IT</span>
          <span class="pad-time"></span>
        </button>
      </div>`;
  } else if (g.phase === 'flip') {
    html += `
      <div class="bigcard">
        <div class="kicker">${esc(gue.name)}’s copy — flipped back</div>
        <div class="listenicon">↩️</div>
        <p class="hint">Does it sound like real words? ${esc(gue.name)}, say your guess out loud.</p>
      </div>
      <div class="stack">
        <button class="btn btn-magenta btn-xl" data-act="round-play-flip" type="button">▶ Play the flip</button>
        <button class="btn btn-ghost" data-act="round-play-rev" type="button">↩ Compare: the backwards version</button>
      </div>
      <button class="btn btn-lime btn-big" data-act="round-to-reveal" type="button">Reveal the real phrase →</button>`;
  } else if (g.phase === 'reveal') {
    html += `
      <div class="bigcard">
        <div class="kicker">The secret phrase was</div>
        <div class="phrase">${esc(g.prompt)}</div>
        <button class="btn btn-lime" data-act="round-play-orig" type="button">▶ Hear ${esc(rec.name)} say it</button>
      </div>
      <div class="bigcard">
        <div class="kicker">Did ${esc(gue.name)} get it?</div>
        <div class="judgerow">
          <button class="btn btn-lime btn-big" data-act="round-yes" type="button">✓ Got it!<span>+1 for ${esc(gue.name)}</span></button>
          <button class="btn btn-ghost btn-big" data-act="round-no" type="button">✗ Not quite</button>
        </div>
      </div>`;
  }

  body.innerHTML = html;

  const padEl = $('#round-pad', body);
  if (padEl) {
    attachHoldPad(padEl, {
      recLabel: 'LISTENING…',
      onDone: async (blob) => {
        try {
          const result = await flipClip(blob);
          const g2 = state.game;
          if (!g2) return;
          if (g2.phase === 'record') {
            releaseClip(g2.clip);
            g2.clip = makeClip(result);
          } else if (g2.phase === 'mimic') {
            releaseClip(g2.mimic);
            g2.mimic = makeClip(result);
            g2.phase = 'flip';
          }
          renderRound();
        } catch (err) {
          console.warn(err);
          toast((err && err.message) || 'Could not flip that recording — try again.', 3000);
          renderRound();
        }
      },
      onTooShort: () => toast('Hold the button while you talk 🎙'),
      onError: (err) => showMicError(err),
    });
  }
}

function renderResults() {
  const g = state.game;
  const body = $('#results-body');
  if (!body) return;
  if (!g) {
    body.innerHTML = '';
    return;
  }
  const sorted = [...g.players].sort((a, b) => b.score - a.score);
  const top = sorted[0].score;
  const winners = sorted.filter((p) => p.score === top).map((p) => p.name);
  const winLine =
    winners.length === 1
      ? `${esc(winners[0])} wins!`
      : `It’s a tie: ${winners.map(esc).join(' &amp; ')}`;
  const medals = ['🥇', '🥈', '🥉'];
  body.innerHTML = `
    <div class="trophy">🏆</div>
    <h2 class="screen-title center">${winLine}</h2>
    <p class="hint center">${g.rounds} round${g.rounds > 1 ? 's' : ''} of glorious gibberish.</p>
    <div class="scorelist">
      ${sorted
        .map(
          (p, i) => `<div class="scorerow ${i === 0 && top > 0 ? 'top' : ''}">
            <span class="rank">${i < 3 && top > 0 ? medals[i] : '#' + (i + 1)}</span>
            <span class="sname">${esc(p.name)}</span>
            <span class="spts">${p.score}<small> pt${p.score === 1 ? '' : 's'}</small></span>
          </div>`
        )
        .join('')}
    </div>
    <div class="stack">
      <button class="btn btn-lime btn-big" data-act="results-again" type="button">🔁 Play again</button>
      <button class="btn btn-ghost" data-act="go-setup" type="button">Change players</button>
    </div>`;
}

/* ======================================================================
   Install (PWA)
   ====================================================================== */

let deferredPrompt = null;
const NUDGE_KEY = 'rv-nudge-dismissed-v1';

function isStandalone() {
  return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
}
function isIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}
function isAndroid() {
  return /android/i.test(navigator.userAgent);
}
function isIOSOtherBrowser() {
  return isIOS() && /crios|fxios|edgios/i.test(navigator.userAgent);
}

function renderNudge() {
  const el = $('#install-nudge');
  const menuBtn = $('#menu-install-btn');
  if (menuBtn) menuBtn.hidden = !deferredPrompt || isStandalone();
  if (!el) return;
  if (isStandalone()) {
    el.hidden = true;
    el.innerHTML = '';
    return;
  }
  let dismissed = false;
  try {
    const at = Number(localStorage.getItem(NUDGE_KEY) || 0);
    dismissed = at > 0 && Date.now() - at < 14 * 24 * 3600 * 1000;
  } catch {
    /* ignore */
  }
  let html = '';
  if (deferredPrompt) {
    html = `
      <div class="nudge-row">
        <button class="btn btn-lime" data-act="install-prompt" type="button">📲 Install app</button>
        <button class="nudge-x" data-act="nudge-dismiss" aria-label="Dismiss" type="button">✕</button>
      </div>
      <p class="micro">Adds Reverse It to your home screen and works offline.</p>`;
  } else if (!dismissed && isIOS()) {
    html = `
      <div class="nudge-row">
        <p class="nudge-text">📲 Put it on your home screen: tap <b>Share</b> <span class="ios-share">⬆︎</span>, then <b>Add to Home Screen</b>.</p>
        <button class="nudge-x" data-act="nudge-dismiss" aria-label="Dismiss" type="button">✕</button>
      </div>
      ${isIOSOtherBrowser() ? '<p class="micro">Open this page in Safari to install it.</p>' : ''}`;
  } else if (!dismissed && isAndroid()) {
    html = `
      <div class="nudge-row">
        <p class="nudge-text">📲 Put it on your home screen: tap <b>⋮</b>, then <b>Install app</b> (or <b>Add to Home screen</b>).</p>
        <button class="nudge-x" data-act="nudge-dismiss" aria-label="Dismiss" type="button">✕</button>
      </div>`;
  }
  el.innerHTML = html;
  el.hidden = !html;
}

/* ======================================================================
   Screens & menu
   ====================================================================== */

function showScreen(name) {
  state.screen = name;
  $$('.screen').forEach((s) => s.classList.toggle('active', s.id === 'screen-' + name));
  const back = $('#btn-back');
  if (back) back.hidden = name === 'home';
  window.scrollTo(0, 0);
  closeMenu();
  if (name === 'home') renderNudge();
  if (name === 'solo') renderSolo();
  if (name === 'setup') renderSetup();
  if (name === 'round') renderRound();
  if (name === 'results') renderResults();
}

function openMenu() {
  const s = $('#sheet-menu');
  if (s) s.hidden = false;
}
function closeMenu() {
  const s = $('#sheet-menu');
  if (s) s.hidden = true;
}

/* ======================================================================
   Actions
   ====================================================================== */

const actions = {
  /* home / nav */
  'go-solo': () => {
    stopPlayback();
    resetSolo();
    showScreen('solo');
  },
  'go-setup': () => {
    stopPlayback();
    if (state.game) {
      state.setup.names = state.game.players.map((p) => p.name);
      state.setup.rounds = state.game.rounds;
    }
    showScreen('setup');
  },
  'go-howto': () => {
    stopPlayback();
    showScreen('howto');
  },
  'menu-close': () => closeMenu(),

  /* solo */
  'solo-play-rev': () => {
    const s = state.solo;
    if (s && s.clip) playUrl(s.clip.revUrl, { rate: s.slow ? 0.75 : 1 });
  },
  'solo-slow': () => {
    const s = state.solo;
    if (!s) return;
    s.slow = !s.slow;
    renderSolo();
  },
  'solo-to-mimic': () => {
    const s = state.solo;
    if (!s) return;
    stopPlayback();
    releaseClip(s.mimic);
    s.mimic = null;
    s.phase = 'mimic';
    renderSolo();
  },
  'solo-play-flip': () => {
    const s = state.solo;
    if (s && s.mimic) playUrl(s.mimic.revUrl);
  },
  'solo-play-orig': () => {
    const s = state.solo;
    if (s && s.clip) playUrl(s.clip.origUrl);
  },
  'solo-mimic-again': () => {
    const s = state.solo;
    if (!s) return;
    stopPlayback();
    releaseClip(s.mimic);
    s.mimic = null;
    s.phase = 'mimic';
    renderSolo();
  },
  'solo-share': () => {
    const s = state.solo;
    if (s && s.mimic) shareClip(s.mimic);
  },
  'solo-restart': () => {
    stopPlayback();
    resetSolo();
    renderSolo();
  },

  /* setup */
  'setup-add': () => {
    if (state.setup.names.length >= 8) return;
    state.setup.names.push('');
    renderSetup();
    const inputs = $$('#setup-body .nameinput');
    if (inputs.length) inputs[inputs.length - 1].focus();
  },
  'setup-remove': (t) => {
    const idx = Number(t.dataset.idx);
    if (state.setup.names.length <= 2 || Number.isNaN(idx)) return;
    state.setup.names.splice(idx, 1);
    renderSetup();
  },
  'setup-rounds': (t) => {
    state.setup.rounds = Number(t.dataset.n) || 4;
    renderSetup();
  },
  'setup-start': () => {
    const names = state.setup.names.map((n, i) => (n || '').trim() || `Player ${i + 1}`);
    startGame(names, state.setup.rounds);
  },

  /* round */
  'round-ready-rec': () => {
    const g = state.game;
    if (!g) return;
    if (!g.prompt) {
      const p = drawPrompt(g.lastPrompt || '');
      g.prompt = p.text;
      g.promptPack = p.pack;
      g.lastPrompt = p.text;
    }
    g.phase = 'record';
    renderRound();
  },
  'round-new-prompt': () => {
    const g = state.game;
    if (!g) return;
    const p = drawPrompt(g.prompt || g.lastPrompt || '');
    g.prompt = p.text;
    g.promptPack = p.pack;
    g.lastPrompt = p.text;
    renderRound();
  },
  'round-check-rec': () => {
    const g = state.game;
    if (g && g.clip) playUrl(g.clip.origUrl);
  },
  'round-use-rec': () => {
    const g = state.game;
    if (!g || !g.clip) return;
    stopPlayback();
    g.phase = 'pass-guesser';
    renderRound();
  },
  'round-redo-rec': () => {
    const g = state.game;
    if (!g) return;
    stopPlayback();
    releaseClip(g.clip);
    g.clip = null;
    renderRound();
  },
  'round-ready-gue': () => {
    const g = state.game;
    if (!g || !g.clip) return;
    g.phase = 'listen';
    g.slow = false;
    renderRound();
    playUrl(g.clip.revUrl);
  },
  'round-play-rev': () => {
    const g = state.game;
    if (g && g.clip) playUrl(g.clip.revUrl, { rate: g.slow ? 0.75 : 1 });
  },
  'round-slow': () => {
    const g = state.game;
    if (!g) return;
    g.slow = !g.slow;
    renderRound();
  },
  'round-to-mimic': () => {
    const g = state.game;
    if (!g) return;
    stopPlayback();
    releaseClip(g.mimic);
    g.mimic = null;
    g.phase = 'mimic';
    renderRound();
  },
  'round-play-flip': () => {
    const g = state.game;
    if (g && g.mimic) playUrl(g.mimic.revUrl);
  },
  'round-to-reveal': () => {
    const g = state.game;
    if (!g) return;
    g.phase = 'reveal';
    renderRound();
    playUrl(g.clip.origUrl);
  },
  'round-play-orig': () => {
    const g = state.game;
    if (g && g.clip) playUrl(g.clip.origUrl);
  },
  'round-yes': () => finishTurn(true),
  'round-no': () => finishTurn(false),

  /* results */
  'results-again': () => {
    const g = state.game;
    if (!g) return;
    stopPlayback();
    clearTurnClips();
    g.players.forEach((p) => {
      p.score = 0;
    });
    g.round = 0;
    g.turn = 0;
    g.phase = 'pass-recorder';
    g.prompt = '';
    g.promptPack = '';
    g.slow = false;
    showScreen('round');
  },

  /* install */
  'install-prompt': async () => {
    closeMenu();
    if (!deferredPrompt) {
      renderNudge();
      return;
    }
    const ev = deferredPrompt;
    deferredPrompt = null;
    try {
      ev.prompt();
      const choice = await ev.userChoice;
      if (choice && choice.outcome === 'accepted') toast('Installing… look for Reverse It on your home screen 🎉');
    } catch {
      /* ignore */
    }
    renderNudge();
  },
  'nudge-dismiss': () => {
    try {
      localStorage.setItem(NUDGE_KEY, String(Date.now()));
    } catch {
      /* ignore */
    }
    renderNudge();
  },
};

/* ======================================================================
   Wiring
   ====================================================================== */

document.addEventListener('click', (e) => {
  const t = e.target.closest ? e.target.closest('[data-act]') : null;
  if (!t) return;
  const act = t.dataset.act;
  const fn = actions[act];
  if (!fn) return;
  e.preventDefault();
  Promise.resolve()
    .then(() => fn(t, e))
    .catch((err) => {
      console.warn('action failed', act, err);
      toast('Something went wrong — try again.');
    });
});

document.addEventListener('input', (e) => {
  const inp = e.target.closest ? e.target.closest('.nameinput') : null;
  if (inp && state.setup) {
    const idx = Number(inp.dataset.idx);
    if (!Number.isNaN(idx)) state.setup.names[idx] = inp.value;
  }
});

function init() {
  state.solo = freshSolo();
  state.setup = { names: ['', ''], rounds: 4 };

  const back = $('#btn-back');
  if (back) {
    back.addEventListener('click', () => {
      stopPlayback();
      if (state.screen === 'round') {
        if (!window.confirm('Quit this game?')) return;
        clearTurnClips();
        state.game = null;
      } else if (state.screen === 'results') {
        state.game = null;
      } else if (state.screen === 'solo') {
        resetSolo();
      }
      showScreen('home');
    });
  }

  const menuBtn = $('#btn-menu');
  if (menuBtn) menuBtn.addEventListener('click', openMenu);
  const sheet = $('#sheet-menu');
  if (sheet) {
    sheet.addEventListener('click', (e) => {
      if (e.target === sheet) closeMenu();
    });
  }

  const modal = $('#mic-modal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal || (e.target.closest && e.target.closest('[data-act="mic-modal-close"]'))) modal.hidden = true;
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    renderNudge();
  });
  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    try {
      localStorage.removeItem(NUDGE_KEY);
    } catch {
      /* ignore */
    }
    toast('Installed! Open Reverse It from your home screen 🎉', 3200);
    renderNudge();
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  showScreen('home');
  renderNudge();

  // Test hook: lets the automated browser drive a fake recording without a mic.
  window.__rvDebug = {
    version: '1',
    state,
    useSyntheticClip(phase) {
      // Build a short synthetic "recording" and run it through flipClip, exactly
      // like a real recording would be. Used only by automated checks.
      const sr = 16000;
      const n = sr / 2;
      const pcm = new Int16Array(n);
      for (let i = 0; i < n; i++) pcm[i] = Math.round(Math.sin((2 * Math.PI * 440 * i) / sr) * 12000);
      const bytes = new Uint8Array(44 + n * 2);
      const v = new DataView(bytes.buffer);
      const wr = (o, s) => {
        for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
      };
      wr(0, 'RIFF');
      v.setUint32(4, 36 + n * 2, true);
      wr(8, 'WAVE');
      wr(12, 'fmt ');
      v.setUint32(16, 16, true);
      v.setUint16(20, 1, true);
      v.setUint16(22, 1, true);
      v.setUint32(24, sr, true);
      v.setUint32(28, sr * 2, true);
      v.setUint16(32, 2, true);
      v.setUint16(34, 16, true);
      wr(36, 'data');
      v.setUint32(40, n * 2, true);
      for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, pcm[i], true);
      const blob = new Blob([bytes], { type: 'audio/wav' });
      return flipClip(blob).then((result) => {
        if (state.screen === 'solo' && state.solo) {
          const clip = makeClip(result);
          if (phase === 'mimic' || state.solo.phase === 'mimic') {
            releaseClip(state.solo.mimic);
            state.solo.mimic = clip;
            state.solo.phase = 'reveal';
          } else {
            releaseClip(state.solo.clip);
            state.solo.clip = clip;
            state.solo.phase = 'backwards';
          }
          renderSolo();
        } else if (state.screen === 'round' && state.game) {
          const clip = makeClip(result);
          if (state.game.phase === 'mimic') {
            releaseClip(state.game.mimic);
            state.game.mimic = clip;
            state.game.phase = 'flip';
          } else {
            releaseClip(state.game.clip);
            state.game.clip = clip;
          }
          renderRound();
        }
        return result.duration;
      });
    },
  };
}

init();
