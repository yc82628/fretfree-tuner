// Turns the tuner's frame-by-frame pitch into played notes ("E2, held 0.4 s") for the
// songwriting helper. Feed it PitchTracker's smoothed output, about 60 readings a second.
//
// A note counts once the same pitch holds steady for a few frames, so pick noise, slides and
// passing blips are ignored. A note ends when another note takes over or the sound stops.

import { freqToMidi, midiToName } from './notes.js';

export class NoteTracker {
  /**
   * @param {object} [o]
   * @param {number} [o.minFrames=6]   steady frames before a note counts (~90 ms at 60/s)
   * @param {number} [o.maxCents=40]   further than this from a semitone (a bend or slide) isn't steady
   * @param {number} [o.gapMs=150]     silence longer than this ends the note
   * @param {number} [o.a4=440]        reference pitch, as set in the tuner
   * @param {number} [o.fixOctaveMs=600]  how soon after a note starts an octave drop counts as a fix
   */
  constructor({ minFrames = 6, maxCents = 40, gapMs = 150, a4 = 440, fixOctaveMs = 600 } = {}) {
    Object.assign(this, { minFrames, maxCents, gapMs, a4, fixOctaveMs });
    this.reset();
  }

  reset() {
    this.notes = [];          // every note heard, oldest first; the last may still be ringing
    this.current = null;      // the ringing note, if any
    this.candidate = null;    // { midi, start, count }: a pitch that may become a note
  }

  /**
   * @param {number|null} freq   smoothed frequency for this frame, or null for no pitch
   * @param {number}      t      time in ms
   * @param {boolean}     [onset=false]  a new pluck was heard this frame (PitchTracker's `onset`).
   *   It ends the ringing note, so the same note played twice counts twice.
   * @returns {{ type: 'start'|'end'|'fix', note: object } | null}  what changed this frame, if anything
   *   (a new note starting also ends the previous one; 'fix' means the ringing note was renamed;
   *   read `notes` for the full list)
   */
  update(freq, t, onset = false) {
    const ended = onset && this.current ? this.#finish() : null;
    if (onset) this.candidate = null;

    const exact = freq ? freqToMidi(freq, this.a4) : null;
    const midi = exact === null ? null : Math.round(exact);
    const steady = midi !== null && Math.abs(exact - midi) * 100 <= this.maxCents;

    if (!steady) {
      this.candidate = null;
      if (this.current && t - this.current.end > this.gapMs) return this.#finish();
      return ended;
    }

    if (this.current && midi === this.current.midi) {
      this.current.end = t;
      this.candidate = null;
      return null;
    }

    if (this.candidate && this.candidate.midi === midi) this.candidate.count++;
    else this.candidate = { midi, start: t, count: 1 };

    if (this.candidate.count >= this.minFrames) {
      // A hard pluck can read an octave high for the first moment, before the real pitch comes
      // through. A string can't drop an octave without a new pluck (which would have ended the
      // note), so early on that's the same note, read correctly at last: rename it.
      const c = this.current;
      if (c && midi === c.midi - 12 && this.candidate.start - c.start < this.fixOctaveMs) {
        const { pc, name } = makeNote(midi, c.start, t);
        Object.assign(c, { midi, pc, name, end: t });
        this.candidate = null;
        return { type: 'fix', note: c };
      }
      if (this.current) this.current.end = Math.min(this.current.end, this.candidate.start);
      const note = makeNote(midi, this.candidate.start, t);
      this.current = note;
      this.candidate = null;
      this.notes.push(note);
      return { type: 'start', note };
    }
    // Still deciding: the ringing note (if any) carries on until the new one is confirmed,
    // unless the sound has really stopped
    if (this.current && t - this.current.end > this.gapMs) return this.#finish();
    return ended;
  }

  #finish() {
    const note = this.current;
    this.current = null;
    return { type: 'end', note };
  }
}

function makeNote(midi, start, end) {
  const { letter, octave } = midiToName(midi);
  return {
    midi,
    pc: ((midi % 12) + 12) % 12,   // pitch class: 0 = C ... 11 = B
    name: letter + octave,         // "F#3" (spelled with sharps; the helper respells it for the key)
    start,
    end,
    get duration() { return this.end - this.start; },
  };
}
