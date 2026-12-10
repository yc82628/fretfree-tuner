import { detectPitch, downsample, PitchTracker } from './pitch.js';
import { karplusStrong } from './synth.js';
import { TUNINGS, STANDARD } from './tunings.js';
import { noteToMidi, midiToFreq, freqToMidi, midiToName, centsOff, splitNote, pretty } from './notes.js';

const IN_TUNE_CENTS = 5;      // within ±5 cents counts as in tune
const IN_TUNE_HOLD_MS = 700;  // hold it there this long to earn the ✓
const SILENCE_FRAMES = 45;    // ~0.75 s without a pitch -> go idle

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
  auto: store.get('auto', true),
  locked: null,           // string index the tuner is locked to (when auto is off)
  listening: false,
  tuned: new Set(),       // string indexes that reached "in tune"
};

const WINDOW = 4096;            // analysis window in samples at the ~48 kHz working rate
const DETECT_INTERVAL_MS = 15;  // cap at ~60 readings a second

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

function stepWords(delta) {
  const a = Math.abs(delta);
  const size = a === 1 ? 'a half step' : a === 2 ? 'a whole step' : `${a} semitones`;
  return `${size} ${delta < 0 ? 'down' : 'up'}`;
}

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// ---------- gauge ----------

const CX = 150, CY = 160, R = 128, SPAN = 50; // ±50 cents across ±60°
const DEG_PER_CENT = 60 / SPAN;
const polar = (deg, r) => [CX + r * Math.sin((deg * Math.PI) / 180), CY - r * Math.cos((deg * Math.PI) / 180)];

function buildGauge() {
  const ticks = $('ticks');
  for (let c = -SPAN; c <= SPAN; c += 5) {
    const major = c % 25 === 0;
    const [x1, y1] = polar(c * DEG_PER_CENT, R);
    const [x2, y2] = polar(c * DEG_PER_CENT, R - (major ? 18 : c % 10 === 0 ? 12 : 7));
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    Object.entries({ x1, y1, x2, y2 }).forEach(([k, v]) => line.setAttribute(k, v.toFixed(1)));
    line.setAttribute('class', major ? 'tick major' : 'tick');
    ticks.append(line);
  }
  const a = IN_TUNE_CENTS * DEG_PER_CENT;
  const [sx, sy] = polar(-a, R + 10), [ex, ey] = polar(a, R + 10);
  $('zone').setAttribute('d', `M${sx.toFixed(1)} ${sy.toFixed(1)} A${R + 10} ${R + 10} 0 0 1 ${ex.toFixed(1)} ${ey.toFixed(1)}`);
}

function setNeedle(cents) {
  const c = Math.max(-SPAN, Math.min(SPAN, cents));
  $('needle').style.transform = `rotate(${(c * DEG_PER_CENT).toFixed(2)}deg)`;
}

function setMeterClass(cls) {
  $('meter').className = 'card meter' + (cls ? ' ' + cls : '');
}

function setNote(name) {
  if (!name) { $('noteName').textContent = '–'; $('noteOctave').textContent = ''; return; }
  const { letter, octave } = splitNote(name);
  $('noteName').textContent = pretty(letter);
  $('noteOctave').textContent = octave;
}

// ---------- tuning UI ----------

function renderTuningSelect() {
  const sel = $('tuningSelect');
  sel.innerHTML = TUNINGS.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
  sel.value = tuning().id;
}

function describeTuning(t) {
  if (t.chromatic) return t.about;
  const std = STANDARD.notes;
  const changes = t.notes
    .map((n, i) => ({ n, i, delta: noteToMidi(n) - noteToMidi(std[i]) }))
    .filter((c) => c.delta !== 0);
  let html = t.about;
  if (!changes.length) return html;
  const allSame = changes.length === t.notes.length && changes.every((c) => c.delta === changes[0].delta);
  if (allSame) {
    html += ` <b>All strings ${stepWords(changes[0].delta)}</b> from standard.`;
  } else {
    html += ' From standard: ' + changes.map((c) =>
      `<b>${ordinal(t.notes.length - c.i)} string ${pretty(std[c.i])} → ${pretty(c.n)}</b> (${stepWords(c.delta)})`).join(', ') + '.';
  }
  return html;
}

function renderStrings() {
  const t = tuning();
  $('tuningDesc').innerHTML = describeTuning(t);
  $('stringsCard').classList.toggle('hidden', !!t.chromatic);
  const row = $('stringRow');
  row.innerHTML = '';
  t.notes.forEach((n, i) => {
    const delta = noteToMidi(n) - noteToMidi(STANDARD.notes[i]);
    const num = t.notes.length - i;
    const b = document.createElement('button');
    b.className = 'string';
    b.dataset.index = i;
    b.title = `${ordinal(num)} string: ${pretty(n)}` + (delta ? ` (${stepWords(delta)} from standard)` : '');
    b.innerHTML =
      `<span class="s-num">${ordinal(num)}</span>` +
      `<span class="s-note">${pretty(splitNote(n).letter)}</span>` +
      `<span class="s-oct">${pretty(n)}</span>` +
      (delta ? `<span class="s-delta ${delta > 0 ? 'up' : ''}">${delta > 0 ? '+' : '−'}${Math.abs(delta)}</span>` : '');
    b.addEventListener('click', () => onStringTap(i));
    row.append(b);
  });
  refreshStringClasses(-1);
}

function refreshStringClasses(activeIdx) {
  document.querySelectorAll('.string').forEach((el) => {
    const i = Number(el.dataset.index);
    el.classList.toggle('active', i === activeIdx);
    el.classList.toggle('locked', !state.auto && i === state.locked);
    el.classList.toggle('tuned', state.tuned.has(i));
  });
}

function onStringTap(i) {
  const f = stringFreqs()[i];
  playPluck(f);
  flash(i);
  if (!state.auto) {
    state.locked = i;
    refreshStringClasses(lastTarget);
    if (!state.listening) setNote(tuning().notes[i]);
  }
}

function flash(i, ms = 500) {
  const el = document.querySelector(`.string[data-index="${i}"]`);
  if (!el) return;
  el.classList.add('playing');
  setTimeout(() => el.classList.remove('playing'), ms);
}

// ---------- reference tones ----------

const pluckCache = new Map();

function playPluck(freq, delay = 0) {
  const ac = audio();
  const key = `${freq.toFixed(3)}@${ac.sampleRate}`;
  let ab = pluckCache.get(key);
  if (!ab) {
    const data = karplusStrong(freq, ac.sampleRate, { duration: 4 });
    ab = ac.createBuffer(1, data.length, ac.sampleRate);
    ab.copyToChannel(data, 0);
    pluckCache.set(key, ab);
  }
  const src = ac.createBufferSource();
  src.buffer = ab;
  const gain = ac.createGain();
  gain.gain.value = 0.9;
  src.connect(gain).connect(ac.destination);
  src.start(ac.currentTime + delay);
}

/** Play each string low to high, then strum them together. */
function playWholeTuning() {
  const t = tuning();
  if (t.chromatic) return;
  const freqs = stringFreqs();
  const gap = 0.55;
  freqs.forEach((f, i) => {
    playPluck(f, i * gap);
    setTimeout(() => flash(i, 450), i * gap * 1000);
  });
  const strumAt = freqs.length * gap + 0.25;
  freqs.forEach((f, i) => playPluck(f, strumAt + i * 0.035));
}

// ---------- listening ----------

async function start() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showError('Microphone not available here. Open the app over HTTPS (or localhost).');
    return;
  }
  const ac = audio();
  try {
    micStream = await navigator.mediaDevices.getUserMedia({
      // Phone call processing (echo cancel, noise suppression, auto gain) mangles musical notes
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    showError(err.name === 'NotAllowedError'
      ? 'Microphone permission was denied. Allow it in your browser settings to tune.'
      : `Couldn’t open the microphone (${err.name}).`);
    return;
  }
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
  $('startBtn').textContent = 'Stop';
  $('startBtn').classList.add('listening');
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
  $('startBtn').textContent = 'Start tuner';
  $('startBtn').classList.remove('listening');
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  setMeterClass('idle');
  setNeedle(0);
  $('status').textContent = 'Tap “Start tuner”, then play a string';
  $('detail').innerHTML = '&nbsp;';
  refreshStringClasses(-1);
}

function showError(msg) {
  setMeterClass('err');
  $('status').textContent = msg;
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
}

function goIdle() {
  setMeterClass('idle');
  setNeedle(0);
  $('status').textContent = 'Play a string…';
  $('detail').innerHTML = '&nbsp;';
  inTuneSince = 0;
  refreshStringClasses(-1);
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

// ---------- debug recorder (only with ?debug) ----------

let debugLog = null;
function record(entry) {
  debugLog.push(entry);
  if (debugLog.length > 30000) debugLog.shift();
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
  const heard = midiToName(freqToMidi(freq, state.a4), usesFlats());
  setNote(label);
  setNeedle(c);

  const a = Math.abs(c);
  if (a <= IN_TUNE_CENTS) {
    setMeterClass('ok');
    $('status').textContent = 'In tune ✓';
  } else {
    setMeterClass(a > 25 ? 'bad' : 'warn');
    const far = a > 100 ? (c < 0 ? 'Way too low' : 'Way too high') : (c < 0 ? 'Too low' : 'Too high');
    $('status').textContent = c < 0 ? `${far} — tighten ↑` : `${far} — loosen ↓`;
  }
  const rc = Math.round(c);
  $('detail').textContent =
    `${freq.toFixed(1)} Hz · ${rc > 0 ? '+' : rc < 0 ? '−' : '±'}${Math.abs(rc)} cents · hearing ${pretty(heard.letter)}${heard.octave}`;

  // Earn a ✓ on the string after holding it in tune
  if (idx >= 0 && a <= IN_TUNE_CENTS) {
    if (lastTarget !== idx || !inTuneSince) inTuneSince = performance.now();
    else if (performance.now() - inTuneSince > IN_TUNE_HOLD_MS) state.tuned.add(idx);
  } else {
    inTuneSince = 0;
  }
  lastTarget = idx;
  refreshStringClasses(idx);
  return { shown: +freq.toFixed(2), target: label, cents: +c.toFixed(1) };
}

// ---------- settings ----------

function setA4(v) {
  state.a4 = Math.max(420, Math.min(460, Math.round(Number(v) || 440)));
  $('a4Input').value = state.a4;
  store.set('a4', state.a4);
}

// ---------- wire up ----------

function init() {
  buildGauge();
  renderTuningSelect();
  renderStrings();
  $('autoToggle').checked = state.auto;
  setA4(state.a4);

  $('tuningSelect').addEventListener('change', (e) => {
    state.tuningId = e.target.value;
    store.set('tuning', state.tuningId);
    state.tuned.clear();
    state.locked = null;
    tracker.reset();
    renderStrings();
    if (!state.listening) setNote(null);
  });

  $('autoToggle').addEventListener('change', (e) => {
    state.auto = e.target.checked;
    store.set('auto', state.auto);
    if (!state.auto && state.locked === null) state.locked = lastTarget >= 0 ? lastTarget : 0;
    refreshStringClasses(lastTarget);
  });

  $('startBtn').addEventListener('click', () => (state.listening ? stop() : start()));
  $('playAllBtn').addEventListener('click', playWholeTuning);

  $('settingsBtn').addEventListener('click', () => $('settings').showModal());
  $('a4Input').addEventListener('change', (e) => setA4(e.target.value));
  $('resetA4').addEventListener('click', () => setA4(440));
  document.querySelectorAll('[data-step]').forEach((b) =>
    b.addEventListener('click', () => setA4(state.a4 + Number(b.dataset.step))));

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.listening) requestWakeLock();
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
      sampleRate: () => ctx?.sampleRate,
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
