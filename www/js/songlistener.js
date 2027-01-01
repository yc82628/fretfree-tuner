// What the Songwriting screen knows about the music so far: the notes and chords played, in
// order, and the likely key. No screen code, so recordings can be run through it in tests.
//
// It listens in two ways at once:
//   - chroma.js hears everything that's sounding, so it handles chords, but it needs a note to
//     hold for about 0.3 s;
//   - the tuner's pitch detector hears one note at a time, but quickly, so it catches fast riffs.
//     Given a chord it can report a note nobody played, so it only counts if chroma.js hears it too.

import { NoteTracker } from './notetracker.js';
import { NoteCollector } from './chroma.js';
import { findKeyFromWeights, pitchClassWeights } from './keyfinder.js';
import { keyId, relativeKey } from './theory.js';

const SETTLE_MS = 450;         // by now the previous chord is out of the ~1/3 s slice of sound
const GROW_MS = 1000;          // a chord's box fills in for this long: strumming it again only adds missed strings
const CHECK_MS = 600;          // how long a quick note waits for chroma.js to agree
const STRUM_RISE = 1.4;        // this much louder than a moment ago means a new strum
const STRUM_LOOKBACK_MS = 150;
const SWITCH_LEAD = 0.03;      // how clearly the relative key must win before the answer swaps to it

export class SongListener {
  constructor({ a4 = 440 } = {}) {
    this.a4 = a4;
    this.reset();
  }

  reset() {
    this.played = [];          // [{ id, pcs: [pitch classes, lowest note first] }], oldest first
    this.quick = new NoteTracker({ a4: this.a4 });
    this.collector = new NoteCollector();
    this.unchecked = [];       // quick notes chroma.js hasn't confirmed yet
    this.pluck = 0;            // counts plucks and strums, to tell which note belongs to which
    this.pluckAt = -Infinity;
    this.plucked = false;      // since the last slice of sound
    this.loudness = [];        // recent [time, rms] readings
    this.entry = null;         // the note or chord being played now
    this.nextId = 1;
    this.shownKey = null;
  }

  /**
   * Call for every pitch reading (~60 a second).
   * @param {number|null} freq   PitchTracker's output
   * @param {number}      t      time in ms
   * @param {boolean}     onset  PitchTracker's `onset`
   * @param {number}      rms    loudness, or 0 when it's too quiet to be playing
   */
  pitch(freq, t, onset = false, rms = 0) {
    onset = this.#strummed(t, rms) || onset;
    if (onset) { this.pluck++; this.pluckAt = t; this.plucked = true; }
    const change = this.quick.update(freq, t, onset);
    if (change?.type === 'start') this.unchecked.push(Object.assign(change.note, { pluck: this.pluck }));
  }

  /**
   * A strum over strings that are still ringing raises the loudness too gently for PitchTracker,
   * which is tuned for single strings. So compare with the quietest moment just before.
   */
  #strummed(t, rms) {
    this.loudness = this.loudness.filter(([at]) => t - at <= STRUM_LOOKBACK_MS);
    const quietest = Math.min(...this.loudness.map(([, r]) => r));
    this.loudness.push([t, rms]);
    if (!(rms > quietest * STRUM_RISE) || t - this.pluckAt < STRUM_LOOKBACK_MS) return false;
    this.loudness = [[t, rms]];
    return true;
  }

  /**
   * Call about ten times a second.
   * @param {{notes: Array, clarity: number}|null} sound  soundingNotes(), or null when it's too quiet
   * @returns {boolean} true if `played` changed
   */
  sound(sound, t) {
    this.collector.update(sound, t, this.plucked);
    this.plucked = false;
    const before = this.nextId, size = this.entry?.notes.size;

    const heard = new Set((sound?.notes || []).map((n) => n.pc));
    this.unchecked = this.unchecked.filter((note) => {
      if (heard.has(note.pc)) { note.confirmed = true; this.#single(note); return false; }
      return t - note.start < CHECK_MS;
    });
    this.#chord(this.collector.sounding, t);
    return before !== this.nextId || size !== this.entry?.notes.size;
  }

  #begin(start, pluck, notes) {
    this.entry = { id: this.nextId++, start, pluck, notes: new Map(notes.map((n) => [n.pc, n.midi])) };
    this.played.push(this.entry);
    Object.defineProperty(this.entry, 'pcs', {
      get() { return [...this.notes].sort((a, b) => a[1] - b[1]).map(([pc]) => pc); },
    });
  }

  #single(note) {
    const e = this.entry;
    // A new pluck is always a new entry; without one, a different note is a hammer-on or slide,
    // unless a chord is ringing (then it's just one of its strings)
    // The same chord strummed again, or one of its strings picked: not a new note
    const ringing = this.collector.sounding.length > 1 && this.collector.sounding.some((n) => n.pc === note.pc);
    if (e && e.notes.has(note.pc) && (e.notes.size > 1 || ringing)) return;
    if (!e || note.pluck > e.pluck || (note.pluck === e.pluck && e.notes.size === 1 && !e.notes.has(note.pc))) {
      this.#begin(note.start, note.pluck, [note]);
    }
  }

  #chord(sounding, t) {
    const e = this.entry;
    if (!sounding.length) return;
    if (!e) { if (t - this.pluckAt >= SETTLE_MS) this.#begin(t, this.pluck, sounding); return; }
    if (t - e.start < SETTLE_MS) return;
    const settled = t - this.pluckAt >= SETTLE_MS, young = t - e.start < GROW_MS;
    const extra = sounding.filter((n) => !e.notes.has(n.pc));
    if (e.pluck !== this.pluck && settled && !young) {
      // Strummed again. The same notes mean the same chord, so it isn't listed twice.
      if (extra.length) this.#begin(t, this.pluck, sounding); else e.pluck = this.pluck;
    } else if (extra.length >= 2 && extra.length > sounding.length / 2 && (e.notes.size > 1 || t - e.start >= GROW_MS)) {
      this.#begin(t, this.pluck, sounding);          // changed chord mid-strumming, or very softly
    } else if (young) {
      // Quiet strings are often heard a moment after the rest, even when strumming fast: fill in
      for (const n of extra) e.notes.set(n.pc, n.midi);
    }
  }

  /** Sounding time per note name, from chords and quick notes together. */
  get weights() {
    const riff = pitchClassWeights(this.quick.notes.filter((n) => n.confirmed));
    return this.collector.weights.map((w, pc) => Math.max(w, riff[pc]));
  }

  /** The likely key so far; see findKeyFromWeights(). */
  key() {
    const riffMs = this.quick.notes.reduce((s, n) => s + (n.confirmed ? n.duration : 0), 0);
    const found = findKeyFromWeights(this.weights, Math.max(this.collector.playedMs, riffMs));
    if (!found.ready) return found;
    // A key and its relative often run neck and neck. Don't flip between them on every strum.
    if (this.shownKey && keyId(relativeKey(found.best.key)) === this.shownKey
      && found.best.score - found.relative.score < SWITCH_LEAD) {
      [found.best, found.relative] = [found.relative, found.best];
    }
    this.shownKey = keyId(found.best.key);
    return found;
  }
}
