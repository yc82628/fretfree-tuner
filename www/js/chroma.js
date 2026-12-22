// Hears every note that's sounding at once, so the songwriting helper works with strummed chords
// as well as single notes. (The tuner's pitch.js finds one pitch; given a chord, it can report a
// low note nobody played.)
//
// How: take a longer slice of sound (~1/3 s), split it into frequencies with an FFT, keep the
// clear peaks, then explain them one note at a time. A string sounds at its pitch and at 2x, 3x,
// 4x... that pitch. Those overtones fall on other note names (3x E is a B), so once a note is
// found, its overtones are taken away before looking for the next one.

import { freqToMidi } from './notes.js';

const FFT_SIZE = 4096;
const TARGET_RATE = 12000;     // plenty for notes up to ~1400 Hz, and gives ~3 Hz detail
const MIN_HZ = 72;             // just under D2, a guitar's 6th string in drop D
const MAX_NOTE_HZ = 1000;
const MAX_PEAK_HZ = 2500;
const HARMONICS = 8;

const HANN = Float64Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE));

/** In-place radix-2 FFT. Length must be a power of two. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, step = (-2 * Math.PI) / len;
    for (let k = 0; k < half; k++) {
      const wr = Math.cos(step * k), wi = Math.sin(step * k);
      for (let i = k; i < n; i += len) {
        const j = i + half;
        const xr = re[j] * wr - im[j] * wi, xi = re[j] * wi + im[j] * wr;
        re[j] = re[i] - xr; im[j] = im[i] - xi;
        re[i] += xr; im[i] += xi;
      }
    }
  }
}

/** How many samples soundingNotes() needs at this sample rate (about a third of a second). */
export const chromaWindow = (sampleRate) => FFT_SIZE * decimationFor(sampleRate);
// At most 8, because the browser's analyser hands over 32768 samples at a time
const decimationFor = (sampleRate) => Math.min(8, Math.max(1, Math.round(sampleRate / TARGET_RATE)));

const lastBin = (binHz) => Math.min(FFT_SIZE / 2 - 2, Math.ceil(MAX_PEAK_HZ / binHz));
const binWidth = (sampleRate) => sampleRate / decimationFor(sampleRate) / FFT_SIZE;

/** How loud each frequency bin is, up to MAX_PEAK_HZ. */
function spectrum(buf, sampleRate) {
  const dec = decimationFor(sampleRate);
  const re = new Float64Array(FFT_SIZE), im = new Float64Array(FFT_SIZE);
  for (let i = 0; i < FFT_SIZE; i++) {
    let s = 0;
    for (let k = 0; k < dec; k++) s += buf[i * dec + k];
    re[i] = (s / dec) * HANN[i];
  }
  fft(re, im);
  const mag = new Float64Array(lastBin(binWidth(sampleRate)) + 2);
  for (let i = 0; i < mag.length; i++) mag[i] = Math.hypot(re[i], im[i]);
  return mag;
}

/** Clear peaks in a spectrum: [{ hz, mag }], lowest first. */
function peaks(mag, binHz) {
  const last = lastBin(binHz);

  const first = Math.floor(MIN_HZ / binHz);
  let top = 0;
  for (let i = first; i <= last; i++) top = Math.max(top, mag[i]);
  if (!top) return [];
  const found = [];
  const REACH = 40;            // compare with the ~±120 Hz around it, so noise doesn't make peaks
  for (let i = first; i <= last; i++) {
    if (mag[i] < 0.04 * top || mag[i] <= mag[i - 1] || mag[i] < mag[i + 1]) continue;
    const around = mag.slice(Math.max(first, i - REACH), Math.min(last, i + REACH) + 1).sort();
    if (mag[i] < 5 * around[around.length >> 1]) continue;
    // Fit a curve through the three bins at the top to get between-bin accuracy
    const [a, b, c] = [mag[i - 1], mag[i], mag[i + 1]].map((v) => Math.log(v + 1e-12));
    const shift = (a - c) / (2 * (a - 2 * b + c));
    found.push({ hz: (i + shift) * binHz, mag: mag[i] });
  }
  return found;
}

/**
 * The notes sounding in a slice of audio: { notes: [{ midi, pc, level, hz }], clarity }.
 * Strongest note first; `level` is relative to it. `clarity` (0-1) is how much of the sound those
 * notes account for: near 1 for ringing strings, around 0.2 for a knock or typing.
 * @param {Float32Array} buf         at least chromaWindow(sampleRate) samples
 * @param {number}       sampleRate
 * @param {object}       [o]
 * @param {number}       [o.a4=440]       reference pitch, as set in the tuner
 * @param {number}       [o.maxNotes=6]   a guitar has six strings
 * @param {number}       [o.minLevel=0.2] quieter than this next to the strongest note is ignored
 */
export function soundingNotes(buf, sampleRate, { a4 = 440, maxNotes = 6, minLevel = 0.2 } = {}) {
  const binHz = binWidth(sampleRate), mag = spectrum(buf, sampleRate);
  const pk = peaks(mag, binHz).map((p) => ({ ...p, left: p.mag }));
  if (!pk.length) return { notes: [], clarity: 0 };

  /** The peak at `hz`, allowing for strings running slightly sharp in their overtones. */
  const at = (hz, h) => {
    let best = null, bestOff = 0.012 + 0.001 * h;
    for (const p of pk) {
      const off = Math.abs(p.hz / hz - 1);
      if (off < bestOff) { best = p; bestOff = off; }
    }
    return best;
  };

  // Candidate pitches: each peak, plus half of each peak. Small mics barely pick up the lowest
  // strings' own pitch, only their overtones.
  const candidates = [];
  for (const p of pk) {
    if (p.hz <= MAX_NOTE_HZ) candidates.push({ hz: p.hz, own: true });
    if (p.hz / 2 >= MIN_HZ && p.hz / 2 < 130 && !at(p.hz / 2, 1)) candidates.push({ hz: p.hz / 2, own: false });
  }

  const series = (hz) => Array.from({ length: HARMONICS }, (_, i) => at(hz * (i + 1), i + 1));
  const notes = [];
  for (let round = 0; round < maxNotes; round++) {
    let best = null;
    for (const c of candidates) {
      const s = series(c.hz);
      // Without its own pitch, a note needs a convincing run of overtones
      if (!c.own && !(s[1] && s[2] && (s[3] || s[4]) && s[2].left > 0.15 * s[1].left)) continue;
      if (c.own && s[0].left < 0.3 * s[0].mag) continue;    // already explained by another note
      let score = 0;
      s.forEach((p, i) => { if (p) score += p.left * 0.75 ** i; });
      if (!best || score > best.score) best = { ...c, s, score };
    }
    if (!best) break;
    const exact = freqToMidi(best.hz, a4), midi = Math.round(exact);
    const level = notes.length ? best.score / notes[0].score : 1;
    if (level < minLevel) break;

    // Take the note's overtones away. An overtone much louder than its neighbours is probably
    // also another string, so only the expected amount goes.
    best.s.forEach((p, i) => {
      if (!p) return;
      if (i === 0) { p.left = 0; return; }
      // The mic missed the note's own pitch, so its first overtones are all there is of it
      if (!best.own && i <= 2) { p.left = 0; return; }
      const before = best.s[i - 1]?.mag ?? 0, after = best.s[i + 1]?.mag ?? 0;
      p.left = Math.max(0, p.left - Math.max(0.5 * (before + after), 0.3 * best.score * 0.75 ** i));
    });
    if (Math.abs(exact - midi) <= 0.4) {
      if (!notes.some((n) => n.midi === midi)) notes.push({ midi, pc: midi % 12, level, hz: best.hz, score: best.score });
    } else if (!notes.length) notes.push({ midi: null, score: best.score, level: 1 }); // mid-bend: sets the scale only
    candidates.splice(candidates.findIndex((c) => c.hz === best.hz), 1);
  }
  const found = notes.filter((n) => n.midi !== null);
  return {
    notes: found.map(({ midi, pc, level, hz }) => ({ midi, pc, level, hz })),
    clarity: explained(mag, binHz, found.map((n) => n.hz)),
  };
}

/** The share of the sound's energy that sits on these notes and their overtones. */
function explained(mag, binHz, pitches) {
  const onNote = new Set();
  for (const hz of pitches) {
    for (let h = 1; h <= HARMONICS; h++) {
      const bin = Math.round((h * hz) / binHz);
      for (let d = -3; d <= 3; d++) onNote.add(bin + d);
    }
  }
  let total = 0, on = 0;
  for (let i = Math.floor(MIN_HZ / binHz); i < mag.length; i++) {
    const energy = mag[i] ** 2;
    total += energy;
    if (onNote.has(i)) on += energy;
  }
  return total ? on / total : 0;
}

/**
 * Adds up how long each note name has been sounding, for the key finder. Feed it a slice of
 * sound about ten times a second.
 *
 * A guitar's body has pitches of its own (around B2 and G#3 in the recordings this was tuned on),
 * and a knock or a hard strum sets them off. Three rules keep most of that out: the sound must be
 * mostly notes, a note must hold for a moment, and a note whose pitch wanders must hold for longer.
 * A string's pitch stays put; the body's boom wanders and is gone in half a second.
 */
export class NoteCollector {
  /**
   * @param {object} [o]
   * @param {number} [o.minClarity=0.6]  how much of the sound must be notes
   * @param {number} [o.minHoldMs=300]   how long a note must hold before it counts
   * @param {number} [o.wobbleCents=8]   a pitch that moves more than this between slices is wandering
   * @param {number} [o.wobblyHoldMs=600] how long a wandering note must hold
   * @param {number} [o.gapMs=150]       a faint note may drop out this long without starting over
   * @param {number} [o.maxRingMs=1500]  one chord left ringing stops counting after this long
   * @param {number} [o.maxStepMs=250]   longest time one slice can stand for (after a pause, say)
   */
  constructor({ minClarity = 0.6, minHoldMs = 300, wobbleCents = 8, wobblyHoldMs = 600, gapMs = 150, maxRingMs = 1500, maxStepMs = 250 } = {}) {
    Object.assign(this, { minClarity, minHoldMs, wobbleCents, wobblyHoldMs, gapMs, maxRingMs, maxStepMs });
    this.reset();
  }

  reset() {
    this.weights = new Array(12).fill(0);   // ms per note name, index 0 = C; quieter notes count less
    this.playedMs = 0;                      // time with at least one steady note
    this.sounding = [];                     // the steady notes right now, strongest first
    this.held = new Map();                  // midi -> how long it has held, and how much of that counted
    this.lastT = null;
  }

  /**
   * @param {{notes: Array, clarity: number}|null} sound  from soundingNotes(); null when too quiet
   * @param {number}  t               time in ms
   * @param {boolean} [onset=false]   something was plucked or strummed since the last call
   */
  update(sound, t, onset = false) {
    const dt = this.lastT === null ? 0 : Math.min(this.maxStepMs, Math.max(0, t - this.lastT));
    this.lastT = t;
    const notes = sound && sound.clarity >= this.minClarity ? sound.notes : [];

    const before = this.held;
    this.held = new Map();
    this.sounding = [];
    const add = new Array(12).fill(0);      // octaves of one note count once
    for (const n of notes) {
      const was = before.get(n.midi);
      const moved = was && n.hz && was.hz ? Math.abs(1200 * Math.log2(n.hz / was.hz)) : 0;
      const now = { hz: n.hz, slices: was ? was.slices + 1 : 0, moved: was ? was.moved + moved : 0, ms: was ? was.ms + dt : 0, waiting: was ? was.waiting : 0, counted: was && !onset ? was.counted : 0 };
      now.seen = t;
      this.held.set(n.midi, now);
      if (was && now.counted < this.maxRingMs) now.waiting += dt * Math.sqrt(n.level);
      const wobbly = now.moved > this.wobbleCents * now.slices;
      if (now.ms < (wobbly ? this.wobblyHoldMs : this.minHoldMs)) continue;
      this.sounding.push(n);
      add[n.pc] = Math.max(add[n.pc], now.waiting);   // includes the time spent proving itself
      now.counted += now.waiting;
      now.waiting = 0;
    }
    for (const [midi, was] of before) if (!this.held.has(midi) && t - was.seen <= this.gapMs) this.held.set(midi, was);
    for (let pc = 0; pc < 12; pc++) this.weights[pc] += add[pc];
    if (this.sounding.length) this.playedMs += dt;
  }
}
