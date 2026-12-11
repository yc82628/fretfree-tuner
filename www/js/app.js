import { detectPitch, downsample, PitchTracker } from './pitch.js';
import { TUNINGS, STANDARD } from './tunings.js';
import { noteToMidi, midiToFreq, freqToMidi, midiToName, centsOff, splitNote, pretty } from './notes.js';

const IN_TUNE_CENTS = 5;        // within ±5 cents counts as in tune
const IN_TUNE_HOLD_MS = 700;    // hold it there this long to earn the ✓
const SILENCE_FRAMES = 45;      // ~0.75 s without a pitch -> go idle
const METER_SPAN = 50;          // the meter shows ±50 cents
const WINDOW = 4096;            // analysis window in samples at the ~48 kHz working rate
const DETECT_INTERVAL_MS = 15;  // cap at ~60 readings a second

const $ = (id) => document.getElementById(id);

const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('fretfree.' + key); return v === null ? fallback : JSON.parse(v); }
    catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem('fretfree.' + key, JSON.stringify(value)); } catch { /* private mode */ } },
};

const state = {
  tuningId: store.get('tuning', 'standard'),
  a4: store.get('a4', 440),
  auto: true,             // auto-detect the string; tapping a peg locks onto one
  locked: null,           // string index the tuner is locked to (when auto is off)
  listening: false,
  tuned: new Set(),       // string indexes that reached "in tune"
};

let ctx = null, analyser = null, buf = null, work = null, source = null, micStream = null, rafId = 0, wakeLock = null;
let decimation = 1, lastDetect = 0;
const tracker = new PitchTracker();
let silent = 0, inTuneSince = 0, lastTarget = -1;
const rmsOf = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i]; return Math.sqrt(s / b.length); };

// ---------- helpers ----------

const tuning = () => TUNINGS.find((t) => t.id === state.tuningId) || STANDARD;
const stringFreqs = () => tuning().notes.map((n) => midiToFreq(noteToMidi(n), state.a4));
const usesFlats = () => tuning().notes.some((n) => n.includes('b'));
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n] || 'th');
const stringNumber = (i) => tuning().notes.length - i; // index 0 = 6th string
const shortName = (t) => t.name.replace(/\s*\(.*\)$/, '');
const letters = (t) => t.notes.map((n) => pretty(splitNote(n).letter)).join(' ');

function stepWords(delta) {
  const a = Math.abs(delta);
  const size = a === 1 ? 'a half step' : a === 2 ? 'a whole step' : `${a} semitones`;
  return `${size} ${delta < 0 ? 'down' : 'up'}`;
}

/** Plain-English list of what differs from standard tuning. */
function changesText(t) {
  if (t.chromatic) return '';
  const changes = t.notes
    .map((n, i) => ({ n, i, delta: noteToMidi(n) - noteToMidi(STANDARD.notes[i]) }))
    .filter((c) => c.delta !== 0);
  if (!changes.length) return '';
  if (changes.length === t.notes.length && changes.every((c) => c.delta === changes[0].delta)) {
    return `All strings ${stepWords(changes[0].delta)} from standard`;
  }
  if (changes.length > 2) return `${changes.length} strings retuned from standard`;
  return changes.map((c) =>
    `${ordinal(t.notes.length - c.i)} string ${pretty(splitNote(STANDARD.notes[c.i]).letter)} → ${pretty(splitNote(c.n).letter)} (${stepWords(c.delta)})`,
  ).join(' · ');
}

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// ---------- headstock ----------
// A 3+3 headstock seen from the front: 6th string goes to the bottom-left post, 1st to the bottom-right.

const HS = { w: 360, h: 350, nutY: 298, rows: [90, 165, 240], postX: [128, 232], pegX: [50, 310] };
const THICKNESS = [3.2, 2.6, 2.1, 1.6, 1.25, 1.0];

function stringGeometry(i) {
  const left = i < 3;
  const row = left ? 2 - i : i - 3;               // 6th, 5th, 4th: bottom→top on the left; 3rd, 2nd, 1st: top→bottom on the right
  return {
    nutX: 152.5 + i * 11,
    postX: HS.postX[left ? 0 : 1],
    pegX: HS.pegX[left ? 0 : 1],
    y: HS.rows[left ? row : row],
    wound: i < 3,
  };
}

function buildHeadstock() {
  const strings = [0, 1, 2, 3, 4, 5].map(stringGeometry);
  const shafts = strings.map((s) =>
    `<rect x="${Math.min(s.pegX, s.postX)}" y="${s.y - 3}" width="${Math.abs(s.postX - s.pegX)}" height="6" rx="3" fill="url(#shaft)"/>`).join('');
  const posts = strings.map((s) =>
    `<circle cx="${s.postX}" cy="${s.y}" r="9" fill="url(#metal)" stroke="#2b2f36"/><circle cx="${s.postX}" cy="${s.y}" r="3.2" fill="#2a2d33"/>`).join('');
  const lines = strings.map((s, i) => {
    const color = s.wound ? '#c9a56b' : '#d9dee5';
    const attrs = `class="hs-string" data-i="${i}" stroke="${color}" stroke-width="${THICKNESS[i]}"`;
    return `<line ${attrs} x1="${s.nutX}" y1="${HS.nutY}" x2="${s.postX}" y2="${s.y}"/>` +
           `<line ${attrs} x1="${s.nutX}" y1="${HS.nutY}" x2="${s.nutX}" y2="${HS.h}"/>`;
  }).join('');

  $('headstockArt').setAttribute('viewBox', `0 0 ${HS.w} ${HS.h}`);
  $('headstockArt').innerHTML = `
    <defs>
      <linearGradient id="wood" x1="0" x2="1">
        <stop offset="0" stop-color="#3a2416"/><stop offset=".45" stop-color="#6a4327"/>
        <stop offset=".7" stop-color="#57361f"/><stop offset="1" stop-color="#33200f"/>
      </linearGradient>
      <linearGradient id="board" x1="0" x2="1">
        <stop offset="0" stop-color="#1a120c"/><stop offset=".5" stop-color="#2b1d12"/><stop offset="1" stop-color="#1a120c"/>
      </linearGradient>
      <radialGradient id="metal" cx=".35" cy=".35" r=".75">
        <stop offset="0" stop-color="#f4f6f9"/><stop offset=".7" stop-color="#9aa1ab"/><stop offset="1" stop-color="#5f656e"/>
      </radialGradient>
      <linearGradient id="shaft" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#e3e7ec"/><stop offset="1" stop-color="#737a84"/>
      </linearGradient>
    </defs>
    ${shafts}
    <path d="M100,44 Q180,4 260,44 L252,262 Q246,286 216,298 L144,298 Q114,286 108,262 Z" fill="url(#wood)" stroke="#20140b" stroke-width="2"/>
    <g fill="none" stroke="#000" stroke-opacity=".13" stroke-width="1.5">
      <path d="M122,52 Q140,160 128,288"/><path d="M168,30 Q160,150 170,296"/>
      <path d="M205,28 Q214,170 198,296"/><path d="M240,48 Q226,160 236,282"/>
    </g>
    <text x="180" y="50" text-anchor="middle" fill="#e6c98f" fill-opacity=".55" font-size="12" font-weight="800" letter-spacing="3">FRETFREE</text>
    <rect x="146" y="${HS.nutY}" width="68" height="${HS.h - HS.nutY}" fill="url(#board)"/>
    <rect x="146" y="336" width="68" height="3" fill="#b9bec6"/>
    <rect x="144" y="${HS.nutY - 4}" width="72" height="7" rx="2" fill="#ece3cc"/>
    ${posts}
    ${lines}`;
}

function renderPegs() {
  const t = tuning();
  $('headstock').hidden = !!t.chromatic;
  $('chromaticHint').hidden = !t.chromatic;
  const wrap = $('pegButtons');
  wrap.innerHTML = '';
  t.notes.forEach((n, i) => {
    const g = stringGeometry(i);
    const { letter, octave } = splitNote(n);
    const delta = noteToMidi(n) - noteToMidi(STANDARD.notes[i]);
    const b = document.createElement('button');
    b.className = 'peg';
    b.dataset.index = i;
    b.style.left = `${(g.pegX / HS.w) * 100}%`;
    b.style.top = `${(g.y / HS.h) * 100}%`;
    b.setAttribute('aria-label', `${ordinal(stringNumber(i))} string, ${pretty(n)}. Tap to lock the tuner to this string.`);
    b.innerHTML = `<span>${pretty(letter)}<sub>${octave}</sub></span>` +
      (delta ? `<span class="delta ${delta > 0 ? 'up' : ''}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span>` : '');
    b.addEventListener('click', () => onPegTap(i));
    wrap.append(b);
  });
  refreshStrings(-1);
}

function refreshStrings(activeIdx) {
  document.querySelectorAll('.peg').forEach((el) => {
    const i = Number(el.dataset.index);
    el.classList.toggle('active', i === activeIdx);
    el.classList.toggle('locked', !state.auto && i === state.locked);
    el.classList.toggle('tuned', state.tuned.has(i));
  });
  document.querySelectorAll('.hs-string').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.i) === activeIdx);
  });
}

function setAuto(on) {
  state.auto = on;
  if (on) state.locked = null;
  else if (state.locked === null) state.locked = lastTarget >= 0 ? lastTarget : 0;
  $('autoBtn').setAttribute('aria-pressed', String(on));
  refreshStrings(state.listening ? lastTarget : -1);
  if (!state.listening || silent >= SILENCE_FRAMES) goIdle();
}

function onPegTap(i) {
  if (!state.auto && state.locked === i) { setAuto(true); return; } // tap the locked string again to unlock
  state.locked = i;
  setAuto(false);
}

// ---------- tuning picker ----------

function renderTuningBar() {
  const t = tuning();
  $('tuningName').textContent = shortName(t);
  $('tuningNotes').textContent = t.chromatic ? 'Any note' : letters(t);
  $('tuningChanges').textContent = changesText(t);
}

function renderTuningList() {
  $('tuningList').innerHTML = TUNINGS.map((t) => {
    const notes = t.chromatic ? '' : t.notes.map((n, i) =>
      `<span class="${noteToMidi(n) !== noteToMidi(STANDARD.notes[i]) ? 'changed' : ''}">${pretty(splitNote(n).letter)}</span>`).join('');
    return `<button class="tuning-item" role="option" data-id="${t.id}" aria-selected="${t.id === state.tuningId}">
      <span class="ti-head"><span class="ti-name">${shortName(t)}</span><span class="ti-notes">${notes}</span></span>
      <span class="ti-about">${t.about}${changesText(t) ? ' ' + changesText(t) + '.' : ''}</span>
    </button>`;
  }).join('');
}

function selectTuning(id) {
  state.tuningId = id;
  store.set('tuning', id);
  state.tuned.clear();
  state.locked = null;
  state.auto = true;
  $('autoBtn').setAttribute('aria-pressed', 'true');
  tracker.reset();
  renderTuningBar();
  renderPegs();
  goIdle();
}

// ---------- meter ----------

function setMeterState(cls) {
  document.querySelector('.app').className = 'app' + (cls ? ' ' + cls : '');
}

function setNeedle(cents) {
  const c = Math.max(-METER_SPAN, Math.min(METER_SPAN, cents));
  $('indicator').style.left = `${50 + (c / METER_SPAN) * 50}%`;
  const rc = Math.round(cents);
  $('centsLabel').textContent = rc > 0 ? `+${rc}` : rc < 0 ? `−${-rc}` : '0';
}

function setNote(name) {
  if (!name) { $('noteName').textContent = '–'; $('noteOctave').textContent = ''; return; }
  const { letter, octave } = splitNote(name);
  $('noteName').textContent = pretty(letter);
  $('noteOctave').textContent = octave;
}

function buildTicks() {
  const ticks = $('ticks');
  for (let c = -METER_SPAN; c <= METER_SPAN; c += 5) {
    const el = document.createElement('div');
    el.className = 'tick' + (c % 25 === 0 ? ' major' : c % 10 === 0 ? ' mid' : '');
    el.style.left = `${50 + (c / METER_SPAN) * 50}%`;
    ticks.append(el);
  }
}

function goIdle() {
  setMeterState('idle');
  setNeedle(0);
  inTuneSince = 0;
  const t = tuning();
  if (!state.auto && state.locked !== null && !t.chromatic) {
    setNote(t.notes[state.locked]);
    $('status').textContent = state.listening
      ? `Pluck the ${ordinal(stringNumber(state.locked))} string`
      : `Locked to the ${ordinal(stringNumber(state.locked))} string`;
  } else {
    if (!state.listening) setNote(null);
    $('status').textContent = state.listening ? 'Pluck a string…' : 'Tap the mic, then pluck a string';
  }
  $('detail').innerHTML = '&nbsp;';
  refreshStrings(-1);
}

function showError(msg) {
  setMeterState('err');
  $('status').textContent = msg;
}

// ---------- listening ----------

// ---------- microphone permission ----------

const isNative = () => !!window.Capacitor?.isNativePlatform?.();
const nativeMic = (method) => window.Capacitor.nativePromise('MicPermission', method, {});
let micHelpMode = null;

/** On Android, ask for the mic up front. Returns 'granted', 'prompt' (said no once), 'denied' (blocked) or 'unknown'. */
async function nativeMicPermission() {
  try {
    let { microphone } = await nativeMic('checkPermissions');
    if (microphone !== 'granted' && microphone !== 'denied') ({ microphone } = await nativeMic('requestPermissions'));
    return microphone === 'prompt-with-rationale' ? 'prompt' : microphone;
  } catch {
    return 'unknown'; // older app build without the plugin: let getUserMedia try
  }
}

function showMicHelp(mode) {
  micHelpMode = mode;
  const help = {
    'native-denied': {
      title: 'Turn on the microphone',
      text: 'Android has blocked FretFree from using the microphone, so it can’t hear your guitar. You can turn it back on in a few taps:',
      steps: ['Tap <b>Open settings</b> below', 'Tap <b>Permissions</b>', 'Tap <b>Microphone</b> and choose <b>Allow only while using the app</b>', 'Come back here — the tuner starts by itself'],
      action: 'Open settings',
    },
    'native-prompt': {
      title: 'FretFree needs the microphone',
      text: 'The tuner listens to your guitar to tell you if each string is in tune. Tap below, then choose <b>Allow</b>.',
      steps: [],
      action: 'Allow microphone',
    },
    'web-denied': {
      title: 'Allow the microphone',
      text: 'Your browser blocked the microphone for this page, so the tuner can’t hear your guitar.',
      steps: [
        'Click the <b>🔒 or site-settings icon</b> at the left of the address bar',
        'Set <b>Microphone</b> to <b>Allow</b>',
        'Click <b>Try again</b> below',
      ],
      action: 'Try again',
    },
  }[mode];
  $('micHelpTitle').textContent = help.title;
  $('micHelpText').innerHTML = help.text;
  $('micHelpSteps').innerHTML = help.steps.map((s) => `<li>${s}</li>`).join('');
  $('micHelpAction').textContent = help.action;
  if (!$('micHelp').open) $('micHelp').showModal();
  showError('Microphone is off — tap the mic button to fix it');

  // Start by itself as soon as the browser permission flips to "allow"
  if (mode === 'web-denied') {
    navigator.permissions?.query({ name: 'microphone' }).then((p) => {
      p.onchange = () => { if (p.state === 'granted' && micHelpMode) retryFromHelp(); };
    }).catch(() => {});
  }
}

function retryFromHelp() {
  micHelpMode = null;
  if ($('micHelp').open) $('micHelp').close();
  start();
}

async function onMicHelpAction() {
  if (micHelpMode === 'native-denied') await nativeMic('openSettings').catch(() => {});
  else retryFromHelp();
}

async function start() {
  if (isNative()) {
    const perm = await nativeMicPermission();
    if (perm === 'denied') { showMicHelp('native-denied'); return; }
    if (perm === 'prompt') { showMicHelp('native-prompt'); return; }
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    showError('Microphone not available here. Open the app over HTTPS (or localhost).');
    return;
  }
  const ac = audio();
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      // Phone-call processing (echo cancel, noise suppression, auto gain) mangles musical notes
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
      showMicHelp(isNative() ? 'native-denied' : 'web-denied');
    } else if (err.name === 'NotFoundError') {
      showError('No microphone found. Plug one in, or check your sound settings.');
    } else if (err.name === 'NotReadableError') {
      showError('The microphone is busy in another app (a call or recorder?). Close it and try again.');
    } else {
      showError(`Couldn’t open the microphone (${err.name}).`);
    }
    return;
  }
  if ($('micHelp').open) $('micHelp').close();
  micHelpMode = null;
  attach(ac.createMediaStreamSource(micStream));
}

function attach(node) {
  // Work at ~48 kHz whatever the device's rate (some PCs run mics at 96 kHz), so the
  // 4096-sample analysis window is always ~85 ms: several cycles of even the lowest string.
  decimation = Math.max(1, Math.round(ctx.sampleRate / 48000));
  analyser = ctx.createAnalyser();
  analyser.fftSize = Math.min(32768, WINDOW * decimation);
  buf = new Float32Array(analyser.fftSize);
  work = new Float32Array(WINDOW);
  node.connect(analyser);
  source = node;
  state.listening = true;
  tracker.reset();
  silent = SILENCE_FRAMES;
  $('startLabel').textContent = 'Listening… tap to stop';
  $('startBtn').classList.add('listening');
  $('startBtn').setAttribute('aria-label', 'Stop tuner');
  goIdle();
  requestWakeLock();
  tick();
}

function stop() {
  cancelAnimationFrame(rafId);
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  try { source?.stop?.(); } catch { /* not an oscillator */ }
  source?.disconnect();
  source = null;
  state.listening = false;
  $('startLabel').textContent = 'Start tuner';
  $('startBtn').classList.remove('listening');
  $('startBtn').setAttribute('aria-label', 'Start tuner');
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  goIdle();
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
}

function tick(now = performance.now()) {
  rafId = requestAnimationFrame(tick);
  // High-refresh screens call this up to 165x a second; ~60 readings a second is plenty
  if (now - lastDetect < DETECT_INTERVAL_MS) return;
  lastDetect = now;

  analyser.getFloatTimeDomainData(buf);
  downsample(buf, decimation, work);
  const r = detectPitch(work, ctx.sampleRate / decimation);
  const rms = r ? r.rms : rmsOf(work);
  const f = tracker.update(r ? r.freq : null, rms, now, r ? r.clarity : 0);
  const rec = debugLog && { t: Math.round(now), rms: +rms.toFixed(4) };

  if (!r) {
    if (++silent === SILENCE_FRAMES) { tracker.reset(); goIdle(); }
    if (rec) record(rec);
    return;
  }
  silent = 0;
  if (f === null) { if (rec) record({ ...rec, raw: +r.freq.toFixed(2), clarity: +r.clarity.toFixed(3) }); return; }
  const shown = show(f);
  if (rec) record({ ...rec, raw: +r.freq.toFixed(2), clarity: +r.clarity.toFixed(3), ...shown });
}

function show(freq) {
  const t = tuning();
  let target, label, idx = -1;

  if (t.chromatic) {
    const m = Math.round(freqToMidi(freq, state.a4));
    target = midiToFreq(m, state.a4);
    const { letter, octave } = midiToName(m);
    label = letter + octave;
  } else {
    const freqs = stringFreqs();
    if (!state.auto && state.locked !== null) {
      idx = state.locked;
    } else {
      idx = 0;
      freqs.forEach((f, i) => { if (Math.abs(centsOff(freq, f)) < Math.abs(centsOff(freq, freqs[idx]))) idx = i; });
    }
    target = freqs[idx];
    label = t.notes[idx];
  }

  const c = centsOff(freq, target);
  const a = Math.abs(c);
  const heard = midiToName(freqToMidi(freq, state.a4), usesFlats());
  setNote(label);
  setNeedle(c);

  if (a <= IN_TUNE_CENTS) {
    setMeterState('ok');
    $('status').textContent = 'In tune ✓';
  } else {
    setMeterState(a > 25 ? 'bad' : 'warn');
    const far = a > 100 ? (c < 0 ? 'Way too low' : 'Way too high') : (c < 0 ? 'Too low' : 'Too high');
    $('status').textContent = c < 0 ? `${far} — tighten ↑` : `${far} — loosen ↓`;
  }
  $('detail').textContent = `${freq.toFixed(1)} Hz · hearing ${pretty(heard.letter)}${heard.octave}`;

  // Earn a ✓ on the string after holding it in tune
  if (idx >= 0 && a <= IN_TUNE_CENTS) {
    if (lastTarget !== idx || !inTuneSince) inTuneSince = performance.now();
    else if (performance.now() - inTuneSince > IN_TUNE_HOLD_MS) state.tuned.add(idx);
  } else {
    inTuneSince = 0;
  }
  lastTarget = idx;
  refreshStrings(idx);
  return { shown: +freq.toFixed(2), target: label, cents: +c.toFixed(1) };
}

// ---------- debug recorder (only with ?debug) ----------

let debugLog = null;
function record(entry) {
  debugLog.push(entry);
  if (debugLog.length > 30000) debugLog.shift();
}

// ---------- settings ----------

function setA4(v) {
  state.a4 = Math.max(420, Math.min(460, Math.round(Number(v) || 440)));
  $('a4Input').value = state.a4;
  store.set('a4', state.a4);
}

// ---------- wire up ----------

function init() {
  buildTicks();
  buildHeadstock();
  renderTuningBar();
  renderPegs();
  setA4(state.a4);
  goIdle();

  $('tuningBtn').addEventListener('click', () => { renderTuningList(); $('tuningSheet').showModal(); });
  $('tuningList').addEventListener('click', (e) => {
    const item = e.target.closest('.tuning-item');
    if (!item) return;
    selectTuning(item.dataset.id);
    $('tuningSheet').close();
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
  // Tap outside a sheet to close it
  document.querySelectorAll('dialog.sheet').forEach((d) =>
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));

  $('autoBtn').addEventListener('click', () => setAuto(!state.auto));
  $('startBtn').addEventListener('click', () => (state.listening ? stop() : start()));

  $('settingsBtn').addEventListener('click', () => $('settings').showModal());
  $('a4Input').addEventListener('change', (e) => setA4(e.target.value));
  $('resetA4').addEventListener('click', () => setA4(440));
  document.querySelectorAll('[data-step]').forEach((b) =>
    b.addEventListener('click', () => setA4(state.a4 + Number(b.dataset.step))));

  $('micHelpAction').addEventListener('click', onMicHelpAction);
  // "Not now" / tapping outside: stop watching for the permission to change.
  // (Opening Android settings keeps the sheet open, so the auto-start on return still works.)
  // The close event arrives a moment later, possibly after the sheet reopened with a new message.
  $('micHelp').addEventListener('close', () => { if (!$('micHelp').open) micHelpMode = null; });

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    if (state.listening) requestWakeLock();
    // Back from Android settings: if the mic is now allowed, start tuning straight away
    if (micHelpMode === 'native-denied') {
      const { microphone } = await nativeMic('checkPermissions').catch(() => ({}));
      if (microphone === 'granted') retryFromHelp();
    }
  });

  // Offline cache for the web version (the Android app already has its files on the phone)
  if ('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

  // Developer hook: open with ?debug, then in the console:
  //   tunerDebug.tone(82.41)  feed a test tone instead of the microphone
  //   tunerDebug.log          every frame the detector saw (time, loudness, pitch, target, cents)
  if (new URLSearchParams(location.search).has('debug')) {
    debugLog = [];
    // On the local dev server, save the readings every 2 s so they can be analysed afterwards
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      let sent = 0;
      setInterval(() => {
        if (debugLog.length === sent) return;
        sent = debugLog.length;
        const body = JSON.stringify({ sampleRate: ctx?.sampleRate, userAgent: navigator.userAgent, log: debugLog });
        fetch('/debug-log', { method: 'POST', body }).catch(() => {});
      }, 2000);
    }
    window.tunerDebug = {
      get log() { return debugLog; },
      clear() { debugLog.length = 0; },
      tone(freq, type = 'sawtooth') {
        if (state.listening) stop();
        const osc = audio().createOscillator();
        osc.type = type;
        osc.frequency.value = freq;
        osc.start();
        attach(osc);
      },
      stop,
    };
  }
}

init();
