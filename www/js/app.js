import { detectPitch, downsample, NoiseGate, PitchTracker } from './pitch.js';
import { INSTRUMENTS, findInstrument, findTuning } from './tunings.js';
import { noteToMidi, midiToFreq, freqToMidi, midiToName, centsOff, splitNote, pretty } from './notes.js';
import { SongwritingScreen } from './songwriting.js';

const IN_TUNE_CENTS = 5;        // within ±5 cents counts as in tune
const IN_TUNE_HOLD_MS = 900;    // hold it there this long and the circle closes (string done)
const HOLD_CENTS = 8;           // once the circle has started, wobbles this small don't reset it
const SILENCE_FRAMES = 45;      // ~0.75 s without a pitch -> go idle
const CHIME_MUTE_MS = 700;      // the tuner stops listening while its own chime plays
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

// Guitar keeps the original 'tuning' key so saved choices from earlier versions survive
const tuningKey = (instId) => (instId === 'guitar' ? 'tuning' : `tuning.${instId}`);
const savedInstrument = findInstrument(store.get('instrument', 'guitar')).id;

const state = {
  instrumentId: savedInstrument,
  tuningId: store.get(tuningKey(savedInstrument), 'standard'),
  a4: store.get('a4', 440),
  auto: true,             // auto-detect the string; tapping a peg locks onto one
  locked: null,           // string index the tuner is locked to (when auto is off)
  listening: false,
  tuned: new Set(),       // string indexes that reached "in tune"
  chime: store.get('chime', true),
  mode: store.get('mode', 'tuner') === 'song' ? 'song' : 'tuner',   // which screen is showing
};

let song = null;          // the Songwriting screen
let ctx = null, analyser = null, buf = null, work = null, source = null, micStream = null, rafId = 0, wakeLock = null;
let decimation = 1, lastDetect = 0;
const tracker = new PitchTracker();
let noiseGate = new NoiseGate();   // loudness gate that follows the room's background noise
let silent = 0, inTuneSince = 0, lastTarget = -1;
let holdKey = null, holdDone = false, muteUntil = 0;
const rmsOf = (b) => { let s = 0; for (let i = 0; i < b.length; i++) s += b[i] * b[i]; return Math.sqrt(s / b.length); };

// ---------- helpers ----------

const instrument = () => findInstrument(state.instrumentId);
const tuning = () => findTuning(instrument(), state.tuningId);
const standardOf = (inst) => inst.tunings[0];
/** Detector search range: the instrument's own, or everything for chromatic mode. */
const detectRange = () => (tuning().chromatic ? { minFreq: 28, maxFreq: 1400 } : { minFreq: instrument().minFreq, maxFreq: instrument().maxFreq });
/** Semitones each string differs from the instrument's standard, or null if the string counts differ. */
function deltasFromStandard(t, inst = instrument()) {
  const std = standardOf(inst);
  if (t.chromatic || t.notes.length !== std.notes.length) return null;
  return t.notes.map((n, i) => noteToMidi(n) - noteToMidi(std.notes[i]));
}
const stringFreqs = () => tuning().notes.map((n) => midiToFreq(noteToMidi(n), state.a4));
const usesFlats = () => tuning().notes.some((n) => n.includes('b'));
const ordinal = (n) => n + (['th', 'st', 'nd', 'rd'][n] || 'th');
const stringNumber = (i) => tuning().notes.length - i; // index 0 = the highest-numbered string (guitar 6th, bass 4th)
const shortName = (t) => t.name.replace(/\s*\(.*\)$/, '');
const letters = (t) => t.notes.map((n) => pretty(splitNote(n).letter)).join(' ');

function stepWords(delta) {
  const a = Math.abs(delta);
  const size = a === 1 ? 'a half step' : a === 2 ? 'a whole step' : a === 12 ? 'an octave' : `${a} semitones`;
  return `${size} ${delta < 0 ? 'down' : 'up'}`;
}

/** Plain-English list of what differs from standard tuning. */
function changesText(t, inst = instrument()) {
  const deltas = deltasFromStandard(t, inst);
  if (!deltas) return '';
  const std = standardOf(inst);
  const changes = t.notes
    .map((n, i) => ({ n, i, delta: deltas[i] }))
    .filter((c) => c.delta !== 0);
  if (!changes.length) return '';
  if (changes.length === t.notes.length && changes.every((c) => c.delta === changes[0].delta)) {
    return `All strings ${stepWords(changes[0].delta)} from standard`;
  }
  if (changes.length > 2) return `${changes.length} strings retuned from standard`;
  return changes.map((c) =>
    `${ordinal(t.notes.length - c.i)} string ${pretty(splitNote(std.notes[c.i]).letter)} → ${pretty(splitNote(c.n).letter)} (${stepWords(c.delta)})`,
  ).join(' · ');
}

function audio() {
  if (!ctx) ctx = new (window.AudioContext || window.webkitAudioContext)();
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

// ---------- headstock ----------
// Seen from the front, the lower half of the strings go to posts on the left (lowest string at
// the bottom), the rest to posts on the right (outermost string at the bottom), like a 3+3 guitar.
// The layout follows the string count: 3+3 guitar, 2+2 bass or ukulele, 3+2 five-string bass.

const HS = { w: 360, h: 350, nutY: 298, top: 90, bottom: 240, pegX: [50, 310] };
const STRING_LOOK = {
  // Thickness from the lowest string up, and which strings are wound (metal-wrapped, bronze colour)
  steel: { thick: [3.2, 2.6, 2.1, 1.6, 1.25, 1.0], wound: (i) => i < 3, spacing: 11 },
  bass:  { thick: [4.4, 3.8, 3.2, 2.7, 2.2], wound: () => true, spacing: 13 },
  nylon: { thick: [2.4, 2.4, 2.2, 2.0], wound: () => false, spacing: 14 },
};

// Each instrument has its own headstock, so it's obvious at a glance what you're tuning.
// All FretFree's own drawings: no maker's logos or trademark inlays.
const GOLD = '<stop offset="0" stop-color="#fff3c4"/><stop offset=".55" stop-color="#d4a843"/><stop offset="1" stop-color="#7a5716"/>';
const CHROME = '<stop offset="0" stop-color="#f4f6f9"/><stop offset=".7" stop-color="#9aa1ab"/><stop offset="1" stop-color="#5f656e"/>';
const HEADSTOCKS = {
  // Acoustic guitar: ebony face with cream binding, a pointed crown, gold tuners and a pearl inlay
  guitar: {
    postX: [128, 232], board: [146, 214], nut: '#ece3cc', metal: GOLD, shaftTop: '#f6e3a1', shaftBottom: '#8a6a22',
    outline: 'M98,50 Q98,36 112,36 Q150,38 170,22 L180,14 L190,22 Q210,38 248,36 Q262,36 262,50 L252,262 Q246,286 216,298 L144,298 Q114,286 108,262 Z',
    face: `<linearGradient id="face" x1="0" x2="1"><stop offset="0" stop-color="#0d0c0b"/><stop offset=".5" stop-color="#26221e"/><stop offset="1" stop-color="#0d0c0b"/></linearGradient>
      <linearGradient id="pearl" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f4fbff"/><stop offset=".35" stop-color="#c9e6e1"/><stop offset=".65" stop-color="#efd9f2"/><stop offset="1" stop-color="#d7e3ff"/></linearGradient>`,
    body(o) {
      return `<path d="${o}" fill="#000" stroke="#000" stroke-width="8" stroke-linejoin="round"/>
        <path d="${o}" fill="url(#face)" stroke="#efe5cb" stroke-width="3" stroke-linejoin="round"/>
        <text x="180" y="66" text-anchor="middle" fill="#efe5cb" font-family="Georgia, 'Times New Roman', serif" font-style="italic" font-weight="700" font-size="22">FretFree</text>
        <path d="M180,142 L192,165 L180,188 L168,165 Z" fill="url(#pearl)" opacity=".9"/>
        <path d="M180,150 L186,165 L180,180 L174,165 Z" fill="#26221e"/>
        <path d="M163,292 Q163,248 180,236 Q197,248 197,292 Z" fill="#0b0a09" stroke="#3b352e"/>
        <circle cx="180" cy="248" r="2.2" fill="url(#metal)"/><circle cx="180" cy="284" r="2.2" fill="url(#metal)"/>`;
    },
  },
  // Bass: an arrow-shaped headstock in red-orange cocobolo, gold tuners, teal silk at the string ends
  bass: {
    postX: [150, 210], board: [142, 218], nut: '#c9a55a', metal: GOLD, shaftTop: '#f6e3a1', shaftBottom: '#8a6a22', silk: '#2fb7ad',
    outline: 'M180,12 C195,12 204,22 210,34 L262,196 Q268,214 252,232 L224,286 Q218,298 206,298 L154,298 Q142,298 136,286 L108,232 Q92,214 98,196 L150,34 C156,22 165,12 180,12 Z',
    face: `<linearGradient id="face" x1="0" x2="1"><stop offset="0" stop-color="#6e2410"/><stop offset=".3" stop-color="#b54a1c"/><stop offset=".55" stop-color="#cf6a2a"/><stop offset=".8" stop-color="#a8411a"/><stop offset="1" stop-color="#5e1e0c"/></linearGradient>`,
    body(o) {
      return `<path d="${o}" fill="url(#face)" stroke="#3a1206" stroke-width="2"/>
        <g fill="none" stroke="#3d1104" stroke-opacity=".32" stroke-width="1.4">
          <path d="M150,50 Q170,120 140,200 T150,290"/><path d="M165,30 Q180,110 160,190 T172,296"/>
          <path d="M190,28 Q205,120 182,200 T196,296"/><path d="M210,50 Q225,130 214,210 T214,290"/>
          <path d="M232,110 Q238,170 236,240"/><path d="M128,120 Q120,180 126,240"/>
        </g>
        <circle cx="180" cy="58" r="15" fill="none" stroke="#e0b74f" stroke-width="2"/>
        <text x="180" y="64" text-anchor="middle" fill="#e0b74f" font-size="14" font-weight="800" letter-spacing="1">FF</text>`;
    },
  },
  // Ukulele: warm mahogany with a scalloped crown, chrome tuners and a rosewood fretboard
  ukulele: {
    postX: [138, 222], board: [148, 212], nut: '#ebe6da', metal: CHROME, shaftTop: '#e3e7ec', shaftBottom: '#737a84', frets: true,
    outline: 'M96,42 Q140,48 166,30 Q180,18 194,30 Q220,48 264,42 L256,250 Q252,282 222,298 L138,298 Q108,282 104,250 Z',
    face: `<linearGradient id="face" x1="0" x2="1"><stop offset="0" stop-color="#6b3119"/><stop offset=".4" stop-color="#a5552f"/><stop offset=".7" stop-color="#95492a"/><stop offset="1" stop-color="#5e2a15"/></linearGradient>`,
    body(o) {
      return `<path d="${o}" fill="url(#face)" stroke="#3a1a0c" stroke-width="2"/>
        <g fill="none" stroke="#3a1a0c" stroke-opacity=".16" stroke-width="1">
          <path d="M118,52 Q124,170 116,284"/><path d="M140,44 Q146,160 140,296"/><path d="M160,36 Q156,170 162,296"/>
          <path d="M200,36 Q206,170 198,296"/><path d="M220,44 Q214,160 220,296"/><path d="M242,52 Q236,170 244,284"/>
        </g>
        <text x="180" y="66" text-anchor="middle" fill="#f3d9b5" fill-opacity=".6" font-size="11" font-weight="800" letter-spacing="3">FRETFREE</text>`;
    },
  },
};
const headstockArt = () => HEADSTOCKS[instrument().id] || HEADSTOCKS.guitar;

function headstockLayout(n = tuning().notes.length) {
  const left = Math.ceil(n / 2), right = n - left, rows = Math.max(left, 1);
  const ys = rows === 1 ? [(HS.top + HS.bottom) / 2]
    : rows === 2 ? [115, 215]
    : Array.from({ length: rows }, (_, r) => HS.top + (r * (HS.bottom - HS.top)) / (rows - 1));
  return { n, left, right, rows, ys };
}

function stringGeometry(i, layout = headstockLayout()) {
  const { n, left, right, rows, ys } = layout;
  const look = STRING_LOOK[instrument().strings];
  const isLeft = i < left;
  // Left: lowest string at the bottom. Right: outermost string at the bottom, so nothing crosses.
  const row = isLeft ? (rows - 1) - i : (rows - right) + (i - left);
  return {
    nutX: 180 + (i - (n - 1) / 2) * look.spacing,
    postX: headstockArt().postX[isLeft ? 0 : 1],
    pegX: HS.pegX[isLeft ? 0 : 1],
    y: ys[row],
    wound: look.wound(i),
    thick: look.thick[Math.min(i, look.thick.length - 1)],
  };
}

function buildHeadstock() {
  const art = headstockArt();
  const layout = headstockLayout();
  const strings = tuning().notes.map((_, i) => stringGeometry(i, layout));
  const nylon = instrument().strings === 'nylon';
  const [bx0, bx1] = art.board;
  const shafts = strings.map((s) =>
    `<rect x="${Math.min(s.pegX, s.postX)}" y="${s.y - 3}" width="${Math.abs(s.postX - s.pegX)}" height="6" rx="3" fill="url(#shaft)"/>`).join('');
  const posts = strings.map((s) =>
    `<circle cx="${s.postX}" cy="${s.y}" r="10" fill="#000" fill-opacity=".35"/>` +
    `<circle cx="${s.postX}" cy="${s.y}" r="9" fill="url(#metal)" stroke="#2b2f36"/><circle cx="${s.postX}" cy="${s.y}" r="3.2" fill="#2a2d33"/>`).join('');
  const lines = strings.map((s, i) => {
    const color = s.wound ? '#c9a56b' : nylon ? '#ece6d6' : '#d9dee5';
    const attrs = `class="hs-string" data-i="${i}" stroke="${color}" stroke-width="${s.thick}"`;
    // Bass strings end in a short coloured silk wrap next to the post
    const k = 18 / Math.hypot(s.postX - s.nutX, s.y - HS.nutY);
    const silk = art.silk ? `<line stroke="${art.silk}" stroke-width="${s.thick + 0.8}" stroke-linecap="round" x1="${s.postX}" y1="${s.y}" x2="${s.postX + (s.nutX - s.postX) * k}" y2="${s.y + (HS.nutY - s.y) * k}"/>` : '';
    return `<line ${attrs} x1="${s.nutX}" y1="${HS.nutY}" x2="${s.postX}" y2="${s.y}"/>` + silk +
           `<line ${attrs} x1="${s.nutX}" y1="${HS.nutY}" x2="${s.nutX}" y2="${HS.h}"/>`;
  }).join('');
  const frets = art.frets
    ? [322, 346].map((y) => `<rect x="${bx0}" y="${y}" width="${bx1 - bx0}" height="2.5" fill="#c9ced6"/>`).join('')
    : `<rect x="${bx0}" y="336" width="${bx1 - bx0}" height="3" fill="#b9bec6"/>`;

  $('headstockArt').setAttribute('viewBox', `0 0 ${HS.w} ${HS.h}`);
  $('headstockArt').innerHTML = `
    <defs>
      ${art.face}
      <linearGradient id="board" x1="0" x2="1">
        <stop offset="0" stop-color="#1a120c"/><stop offset=".5" stop-color="#2b1d12"/><stop offset="1" stop-color="#1a120c"/>
      </linearGradient>
      <radialGradient id="metal" cx=".35" cy=".35" r=".75">${art.metal}</radialGradient>
      <linearGradient id="shaft" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${art.shaftTop}"/><stop offset="1" stop-color="${art.shaftBottom}"/>
      </linearGradient>
    </defs>
    ${shafts}
    ${art.body(art.outline)}
    <rect x="${bx0}" y="${HS.nutY}" width="${bx1 - bx0}" height="${HS.h - HS.nutY}" fill="url(#board)"/>
    ${frets}
    <rect x="${bx0 - 2}" y="${HS.nutY - 4}" width="${bx1 - bx0 + 4}" height="7" rx="2" fill="${art.nut}"/>
    ${posts}
    ${lines}`;
}

function renderPegs() {
  const t = tuning();
  $('headstock').hidden = !!t.chromatic;
  $('chromaticHint').hidden = !t.chromatic;
  const wrap = $('pegButtons');
  wrap.innerHTML = '';
  if (t.chromatic) return;
  buildHeadstock();
  const layout = headstockLayout();
  const deltas = deltasFromStandard(t) || [];
  t.notes.forEach((n, i) => {
    const g = stringGeometry(i, layout);
    const { letter, octave } = splitNote(n);
    const delta = deltas[i] || 0;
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
  $('tuningKicker').textContent = instrument().name;
  $('tuningName').textContent = shortName(t);
  $('tuningNotes').textContent = t.chromatic ? 'Any note' : letters(t);
  $('tuningChanges').textContent = changesText(t);
}

// The sheet shows one instrument's tunings at a time; the tabs switch which one.
let sheetInstrumentId = null;

function renderTuningList() {
  const inst = findInstrument(sheetInstrumentId || state.instrumentId);
  $('instrumentTabs').innerHTML = INSTRUMENTS.map((i) =>
    `<button type="button" role="tab" class="inst-tab" data-inst="${i.id}" aria-selected="${i.id === inst.id}">${i.name}</button>`).join('');
  $('tuningList').innerHTML = inst.tunings.map((t) => {
    const deltas = deltasFromStandard(t, inst) || [];
    const notes = t.chromatic ? '' : t.notes.map((n, i) =>
      `<span class="${deltas[i] ? 'changed' : ''}">${pretty(splitNote(n).letter)}</span>`).join('');
    const current = inst.id === state.instrumentId && t.id === state.tuningId;
    const changes = changesText(t, inst);
    return `<button class="tuning-item" role="option" data-id="${t.id}" aria-selected="${current}">
      <span class="ti-head"><span class="ti-name">${shortName(t)}</span><span class="ti-notes">${notes}</span></span>
      <span class="ti-about">${t.about}${changes ? ' ' + changes + '.' : ''}</span>
    </button>`;
  }).join('');
}

function openTuningSheet() {
  sheetInstrumentId = state.instrumentId;
  renderTuningList();
  $('tuningSheet').showModal();
}

function selectTuning(instId, id) {
  state.instrumentId = instId;
  state.tuningId = id;
  store.set('instrument', instId);
  store.set(tuningKey(instId), id);
  state.tuned.clear();
  state.locked = null;
  state.auto = true;
  lastTarget = -1;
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

/** Cents shown inside the circle, or nothing (null). */
function setCents(cents) {
  if (cents === null) { $('centsLabel').textContent = ''; return; }
  const rc = Math.round(cents);
  $('centsLabel').textContent = rc > 0 ? `+${rc}¢` : rc < 0 ? `−${-rc}¢` : '0¢';
}

/** How much of the green outline is drawn (0..1); `done` when the note was held long enough. */
function setRing(progress, done) {
  const ring = $('dialProgress');
  ring.style.strokeDashoffset = String(100 * (1 - progress));
  ring.style.opacity = progress > 0 ? '1' : '0';
  $('dial').classList.toggle('done', done);
}

const NEEDLE_SPAN = 50;          // the needle meter covers ±50 cents

/** Needle position for the cents off (pinned at the ends beyond ±50); null puts it back in the middle. */
function setNeedle(cents) {
  const c = cents === null ? 0 : Math.max(-NEEDLE_SPAN, Math.min(NEEDLE_SPAN, cents));
  $('nmNeedle').style.left = `${50 + (c / NEEDLE_SPAN) * 50}%`;
}

function buildNeedleScale() {
  const box = $('nmTicks');
  for (let c = -NEEDLE_SPAN; c <= NEEDLE_SPAN; c += 5) {
    const pos = `${50 + (c / NEEDLE_SPAN) * 50}%`;
    const tick = document.createElement('div');
    tick.className = 'nm-tick' + (c % 25 === 0 ? ' major' : c % 10 === 0 ? ' mid' : '');
    tick.style.left = pos;
    box.append(tick);
    if (c % 25 === 0) {
      const label = document.createElement('span');
      label.className = 'nm-label';
      label.style.left = pos;
      label.textContent = c > 0 ? `+${c}` : c < 0 ? `−${-c}` : '0';
      box.append(label);
    }
  }
}

function setNote(name) {
  if (!name) { $('noteName').textContent = '–'; $('noteOctave').textContent = ''; return; }
  const { letter, octave } = splitNote(name);
  $('noteName').textContent = pretty(letter);
  $('noteOctave').textContent = octave;
}

function goIdle() {
  setMeterState('idle');
  setCents(null);
  setNeedle(null);
  setRing(0, false);
  inTuneSince = 0;
  holdDone = false;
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
  song.fail(msg);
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
      text: 'Android has blocked FretFree from using the microphone, so it can’t hear your instrument. You can turn it back on in a few taps:',
      steps: ['Tap <b>Open settings</b> below', 'Tap <b>Permissions</b>', 'Tap <b>Microphone</b> and choose <b>Allow only while using the app</b>', 'Come back here — the tuner starts by itself'],
      action: 'Open settings',
    },
    'native-prompt': {
      title: 'FretFree needs the microphone',
      text: 'The tuner listens to your instrument to tell you if each string is in tune. Tap below, then choose <b>Allow</b>.',
      steps: [],
      action: 'Allow microphone',
    },
    'web-denied': {
      title: 'Allow the microphone',
      text: 'Your browser blocked the microphone for this page, so the tuner can’t hear your instrument.',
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

let starting = false;

/** Start listening. A second tap while the microphone is still opening is ignored. */
async function start() {
  // Without this, two quick taps opened the mic twice, and "stop" only closed one of them
  if (starting || state.listening) return;
  starting = true;
  try { await openMic(); } finally { starting = false; }
}

async function openMic() {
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
  // Unplugged, taken by another app, or permission withdrawn: stop instead of listening to silence
  const stream = micStream;
  stream.getAudioTracks().forEach((t) => t.addEventListener('ended', () => { if (micStream === stream) stop(); }));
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
  song.attach(node);
  state.listening = true;
  tracker.reset();
  noiseGate = new NoiseGate();
  silent = SILENCE_FRAMES;
  renderMicButton();
  goIdle();
  requestWakeLock();
  if (debugAudio) startCapture(node).catch((e) => recBadge(`sound NOT recorded: ${e.message || e}`));
  tick();
}

function stop() {
  cancelAnimationFrame(rafId);
  stopCapture();
  micStream?.getTracks().forEach((t) => t.stop());
  micStream = null;
  try { source?.stop?.(); } catch { /* not an oscillator */ }
  source?.disconnect();
  source = null;
  song.detach();
  state.listening = false;
  renderMicButton();
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  goIdle();
}

function renderMicButton() {
  const on = state.listening, tuner = state.mode === 'tuner';
  $('startLabel').textContent = on ? 'Listening… tap to stop' : tuner ? 'Start tuner' : 'Start listening';
  $('startBtn').classList.toggle('listening', on);
  $('startBtn').setAttribute('aria-label', on ? 'Stop listening' : tuner ? 'Start tuner' : 'Start listening');
}

/** Switch between the tuner and the Songwriting screen. The microphone stays as it was. */
function setMode(mode) {
  state.mode = mode;
  store.set('mode', mode);
  document.querySelector('.app').dataset.mode = mode;
  document.querySelectorAll('#modeSwitch [data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  tracker.reset();
  silent = SILENCE_FRAMES;
  goIdle();
  renderMicButton();
  song.render();   // the instrument may have changed since it was last on screen
}

async function requestWakeLock() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* optional */ }
}

function tick(now = performance.now()) {
  rafId = requestAnimationFrame(tick);
  // High-refresh screens call this up to 165x a second; ~60 readings a second is plenty
  if (now - lastDetect < DETECT_INTERVAL_MS) return;
  lastDetect = now;
  if (now < muteUntil) return; // our own chime is playing

  analyser.getFloatTimeDomainData(buf);
  downsample(buf, decimation, work);
  const rms = rmsOf(work);
  const gate = noiseGate.update(rms, now);
  const r = detectPitch(work, ctx.sampleRate / decimation, { ...detectRange(), rmsGate: gate });
  const f = tracker.update(r ? r.freq : null, rms, now, r ? r.clarity : 0);
  if (state.mode === 'song') {
    if (r) silent = 0; else if (++silent === SILENCE_FRAMES) tracker.reset();
    song.hear({ freq: f, onset: tracker.onset, rms, loud: rms >= gate, t: now });
    return;
  }
  const rec = debugLog && { t: Math.round(now), rms: +rms.toFixed(4), gate: +gate.toFixed(4) };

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

/** The circle just closed: mark the string done, outline its circle, and chime. */
function onNoteDone(idx) {
  if (idx >= 0) {
    state.tuned.add(idx);
    const peg = document.querySelector(`.peg[data-index="${idx}"]`);
    if (peg) {
      peg.classList.remove('just-tuned');
      void peg.offsetWidth; // restart the outline animation
      peg.classList.add('just-tuned');
      setTimeout(() => peg.classList.remove('just-tuned'), 700);
    }
  }
  playChime();
}

/**
 * A soft two-note "blip" made on the spot (no sound file). The tuner's own microphone would
 * hear it, so detection pauses until it has died away.
 */
let previewCtx = null;

/**
 * A short, bright two-note "ding" (C6 then G6). Each note is bell-like: the tone itself plus
 * overtones at 2x and 3x its pitch that fade faster, with a 3 ms attack, so it sounds crisp
 * even on small speakers. It's done in ~0.6 s, inside the time the tuner stops listening.
 */
function playChime({ preview = false } = {}) {
  if (!state.chime) return;
  const ac = ctx || (preview ? (previewCtx ||= new AudioContext()) : null);
  if (!ac) return;
  if (!preview) muteUntil = performance.now() + CHIME_MUTE_MS;
  const t0 = ac.currentTime + 0.01;
  const out = ac.createGain();
  out.gain.value = 0.2;
  out.connect(ac.destination);
  const PARTIALS = [[1, 1, 0.5], [2, 0.4, 0.22], [3, 0.18, 0.1]];   // [pitch ×, level, fade time s]
  [[1046.5, 0], [1568, 0.085]].forEach(([freq, delay]) => {
    const t = t0 + delay;
    for (const [mult, level, fade] of PARTIALS) {
      const osc = ac.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq * mult;
      const env = ac.createGain();
      env.gain.setValueAtTime(0, t);
      env.gain.linearRampToValueAtTime(level, t + 0.003);
      env.gain.exponentialRampToValueAtTime(0.0005, t + fade);
      osc.connect(env).connect(out);
      osc.start(t);
      osc.stop(t + fade + 0.02);
    }
  });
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
  setCents(c);
  setNeedle(c);

  // The circle: being in tune starts drawing the green outline; holding it there closes it.
  // Once started, small wobbles (up to HOLD_CENTS) don't reset it, so a steady note isn't
  // punished for the last cent or two of detector jitter.
  const now = performance.now();
  const key = idx >= 0 ? idx : label;
  if (inTuneSince && key === holdKey && a <= HOLD_CENTS) { /* still holding */ }
  else if (a <= IN_TUNE_CENTS) { inTuneSince = now; holdKey = key; holdDone = false; }
  else { inTuneSince = 0; holdDone = false; }
  const progress = inTuneSince ? Math.min(1, (now - inTuneSince) / IN_TUNE_HOLD_MS) : 0;
  if (progress >= 1 && !holdDone) { holdDone = true; onNoteDone(idx); }
  setRing(progress, holdDone);

  if (inTuneSince) {
    setMeterState('ok');
    $('status').textContent = holdDone && idx >= 0 ? `${ordinal(stringNumber(idx))} string in tune ✓` : 'In tune ✓';
  } else {
    setMeterState(a > 25 ? 'bad' : 'warn');
    const far = a > 100 ? (c < 0 ? 'Way too low' : 'Way too high') : (c < 0 ? 'Too low' : 'Too high');
    $('status').textContent = c < 0 ? `${far} — tighten ↑` : `${far} — loosen ↓`;
  }
  $('detail').textContent = `${freq.toFixed(1)} Hz · hearing ${pretty(heard.letter)}${heard.octave}`;

  lastTarget = idx;
  refreshStrings(idx);
  return { shown: +freq.toFixed(2), target: label, cents: +c.toFixed(1) };
}

// ---------- debug recorder (only with ?debug) ----------

let debugLog = null, debugAudio = false;
function record(entry) {
  debugLog.push(entry);
  if (debugLog.length > 30000) debugLog.shift();
}

// With ?debug&record on the local dev server, also save the raw microphone sound so the detector can be
// re-run offline on exactly what it heard (server.mjs writes debug-audio.raw).
let capture = null, captureLoaded = false, audioStartT = null;
const CAPTURE_WORKLET = `registerProcessor('fretfree-capture', class extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(4096); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) for (let i = 0; i < ch.length; i++) {
      this.buf[this.n++] = ch[i];
      if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; }
    }
    return true;
  }
});`;

async function startCapture(node) {
  const ac = node.context;
  if (!captureLoaded) {
    await ac.audioWorklet.addModule(URL.createObjectURL(new Blob([CAPTURE_WORKLET], { type: 'text/javascript' })));
    captureLoaded = true;
  }
  if (source !== node) return; // stopped while loading
  const session = Date.now().toString(36);
  const worklet = new AudioWorkletNode(ac, 'fretfree-capture', { numberOfInputs: 1, numberOfOutputs: 0 });
  const pending = [];
  let posting = Promise.resolve(), saved = 0;
  recBadge('● recording sound…');
  worklet.port.onmessage = ({ data }) => {
    const pcm = new Int16Array(data.length);
    for (let i = 0; i < data.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(data[i] * 32767)));
    pending.push(pcm);
  };
  const flush = () => {
    if (!pending.length) return;
    const body = new Blob(pending.splice(0));
    posting = posting
      .then(() => fetch(`/debug-audio?session=${session}&rate=${ac.sampleRate}`, { method: 'POST', body }))
      .then((res) => {
        if (!res.ok) throw new Error(`server said ${res.status}`);
        saved += body.size / 2 / ac.sampleRate;
        recBadge(`● recording sound · ${Math.round(saved)} s saved`);
      })
      .catch((e) => recBadge(`sound NOT saved: ${e.message}`));
  };
  node.connect(worklet);
  audioStartT = performance.now();
  capture = { worklet, flush, timer: setInterval(flush, 2000) };
}

/** Small on-page note in debug mode, so a tester can see the sound is really being saved. */
function recBadge(text) {
  let el = document.getElementById('debugRec');
  if (!el) {
    el = Object.assign(document.createElement('div'), { id: 'debugRec' });
    el.style.cssText = 'position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:999;padding:6px 14px;border-radius:14px;font:600 14px system-ui;background:#c62828;color:#fff;box-shadow:0 2px 8px #0006;pointer-events:none';
    document.body.append(el);
  }
  el.textContent = text;
}

function stopCapture() {
  if (!capture) return;
  clearInterval(capture.timer);
  capture.flush();
  capture.worklet.port.onmessage = null;
  capture.worklet.disconnect();
  capture = null;
  document.getElementById('debugRec')?.remove();
}

// ---------- settings ----------

function setA4(v) {
  state.a4 = Math.max(420, Math.min(460, Math.round(Number(v) || 440)));
  $('a4Input').value = state.a4;
  store.set('a4', state.a4);
}

// ---------- wire up ----------

function init() {
  buildNeedleScale();
  renderTuningBar();
  renderPegs();
  setA4(state.a4);
  song = new SongwritingScreen({
    a4: () => state.a4,
    guitarShapes: () => state.instrumentId === 'guitar' && tuning() === standardOf(instrument()),
  });
  setMode(state.mode);

  $('modeSwitch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b && b.dataset.mode !== state.mode) setMode(b.dataset.mode);
  });

  $('tuningBtn').addEventListener('click', openTuningSheet);
  $('instrumentTabs').addEventListener('click', (e) => {
    const tab = e.target.closest('.inst-tab');
    if (!tab) return;
    sheetInstrumentId = tab.dataset.inst;
    renderTuningList();
  });
  $('tuningList').addEventListener('click', (e) => {
    const item = e.target.closest('.tuning-item');
    if (!item) return;
    selectTuning(sheetInstrumentId, item.dataset.id);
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
  $('chimeInput').checked = state.chime;
  $('chimeInput').addEventListener('change', (e) => {
    state.chime = e.target.checked;
    store.set('chime', state.chime);
    if (state.chime) playChime({ preview: true });   // let people hear what they turned on
  });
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
    // Phones can pause the audio while the app is in the background; carry on where it left off
    if (state.listening && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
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
  //   tunerDebug.feed((ctx) => node)  the same with any Web Audio source, such as a recording
  //   tunerDebug.log          every frame the detector saw (time, loudness, pitch, target, cents)
  // Add &record to also save the raw microphone sound (local dev server only).
  const params = new URLSearchParams(location.search);
  if (params.has('debug')) {
    debugLog = [];
    // On the local dev server, save the readings every 2 s so they can be analysed afterwards
    if (['localhost', '127.0.0.1'].includes(location.hostname)) {
      debugAudio = params.has('record');
      let sent = 0;
      setInterval(() => {
        if (debugLog.length === sent) return;
        sent = debugLog.length;
        const body = JSON.stringify({ sampleRate: ctx?.sampleRate, audioStartT, userAgent: navigator.userAgent, log: debugLog });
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
      feed(makeNode) { if (state.listening) stop(); attach(makeNode(audio())); },
      stop,
    };
  }
}

init();
