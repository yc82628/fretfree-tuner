import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PitchTracker } from '../www/js/pitch.js';
import { NoteTracker } from '../www/js/notetracker.js';
import { findKey, rankKeys, pitchClassWeights } from '../www/js/keyfinder.js';
import { keyName } from '../www/js/theory.js';
import { noteToMidi, midiToFreq } from '../www/js/notes.js';

const BEAT = 400; // ms

/** [["C4", 1], ["G4", 2]] -> notes like NoteTracker makes, `beats` long each */
function melody(spec, shift = 0) {
  let t = 0;
  return spec.map(([name, beats]) => {
    const midi = noteToMidi(name) + shift;
    const note = { midi, pc: ((midi % 12) + 12) % 12, start: t, end: t + beats * BEAT, get duration() { return this.end - this.start; } };
    t += beats * BEAT;
    return note;
  });
}

/**
 * Turn a melody into 60-per-second pitch frames, with a little wobble and a gap after each note.
 * The first frame of each note is marked as a pluck (onset), as PitchTracker would.
 */
function frames(spec, { gapMs = 60, wobbleCents = 8, a4 = 440, onsets = true } = {}) {
  const out = [];
  let t = 0;
  for (const [name, beats] of spec) {
    const f = midiToFreq(noteToMidi(name), a4);
    const end = t + beats * BEAT - gapMs;
    out.push([t, null, onsets]);
    for (t += 1000 / 60; t < end; t += 1000 / 60) out.push([t, f * 2 ** ((wobbleCents * Math.sin(t / 40)) / 1200)]);
    for (; t < end + gapMs; t += 1000 / 60) out.push([t, null]);
  }
  for (let i = 0; i < 30; i++, t += 1000 / 60) out.push([t, null]);   // let the last note end
  return out;
}

function track(frameList, opts) {
  const nt = new NoteTracker(opts);
  const events = [];
  for (const [t, f, onset] of frameList) { const e = nt.update(f, t, onset); if (e) events.push(e); }
  return { nt, events };
}

const TWINKLE = [['C4', 1], ['C4', 1], ['G4', 1], ['G4', 1], ['A4', 1], ['A4', 1], ['G4', 2],
  ['F4', 1], ['F4', 1], ['E4', 1], ['E4', 1], ['D4', 1], ['D4', 1], ['C4', 2]];
// A minor-pentatonic riff that keeps coming back to its low E
const E_MINOR_RIFF = [['E2', 2], ['G2', 1], ['A2', 1], ['E2', 1], ['B2', 1], ['D3', 1], ['E3', 2],
  ['D3', 1], ['B2', 1], ['A2', 1], ['G2', 1], ['E2', 3]];
// A natural-minor tune that leans on A and finishes there
const A_MINOR_TUNE = [['A3', 2], ['C4', 1], ['D4', 1], ['E4', 2], ['F4', 1], ['E4', 1], ['D4', 1], ['B3', 1],
  ['G3', 1], ['A3', 1], ['B3', 1], ['C4', 1], ['A3', 1], ['G#3', 1], ['A3', 3]];
const D_MAJOR_SCALE = ['D4', 'E4', 'F#4', 'G4', 'A4', 'B4', 'C#5', 'D5', 'C#5', 'B4', 'A4', 'G4', 'F#4', 'E4', 'D4']
  .map((n, i, a) => [n, i === 0 || i === a.length - 1 ? 2 : 1]);

test('note tracker: turns steady pitch into notes with the right names and lengths', () => {
  const { nt, events } = track(frames(TWINKLE));
  assert.deepEqual(nt.notes.map((n) => n.name), TWINKLE.map(([n]) => n));
  assert.equal(events.filter((e) => e.type === 'start').length, TWINKLE.length);
  // About as long as played: each note is a beat minus the gap, less the ~90 ms it takes to confirm
  const first = nt.notes[0];
  assert.ok(first.duration > 220 && first.duration < 340, `first note lasted ${first.duration} ms`);
  assert.equal(nt.current, null, 'the last note ended after the silence');

  // Without pluck information, a repeated note with only a short gap counts once
  const { nt: noOnsets } = track(frames(TWINKLE, { onsets: false }));
  assert.deepEqual(noOnsets.notes.map((n) => n.name).slice(0, 3), ['C4', 'G4', 'A4']);
});

test('note tracker: ignores pick-noise blips and bends, and follows the tuner\'s A4 setting', () => {
  // E3 with a 3-frame blip of F3 in the middle, then a quick bend up to F#3, held
  const E3 = midiToFreq(52), F3 = midiToFreq(53);
  const list = [];
  let t = 0;
  for (let i = 0; i < 20; i++, t += 16.7) list.push([t, E3]);
  for (let i = 0; i < 3; i++, t += 16.7) list.push([t, F3]);
  for (let i = 0; i < 20; i++, t += 16.7) list.push([t, E3]);
  for (let c = 0; c <= 200; c += 20, t += 16.7) list.push([t, E3 * 2 ** (c / 1200)]); // bend
  for (let i = 0; i < 10; i++, t += 16.7) list.push([t, E3 * 2 ** (200 / 1200)]);
  const { nt } = track(list);
  assert.deepEqual(nt.notes.map((n) => n.name), ['E3', 'F#3']);

  // With A4 = 432, the same frequencies a little low still read as the right notes
  const { nt: nt432 } = track(frames([['A3', 1], ['C4', 1]], { a4: 432 }), { a4: 432 });
  assert.deepEqual(nt432.notes.map((n) => n.name), ['A3', 'C4']);
});

test('note tracker: a gap shorter than the limit keeps one note; a real pause ends it', () => {
  const A = midiToFreq(57);
  const list = [];
  let t = 0;
  for (let i = 0; i < 20; i++, t += 16.7) list.push([t, A]);
  for (let i = 0; i < 4; i++, t += 16.7) list.push([t, null]);   // ~70 ms dropout
  for (let i = 0; i < 20; i++, t += 16.7) list.push([t, A]);
  for (let i = 0; i < 15; i++, t += 16.7) list.push([t, null]);  // ~250 ms pause
  const { nt, events } = track(list);
  assert.equal(nt.notes.length, 1);
  assert.deepEqual(events.map((e) => e.type), ['start', 'end']);
});

test('key finder: known melodies give the expected key', () => {
  assert.equal(keyName(findKey(melody(TWINKLE)).best.key), 'C major');
  assert.equal(keyName(findKey(melody(E_MINOR_RIFF)).best.key), 'E minor');
  assert.equal(keyName(findKey(melody(A_MINOR_TUNE)).best.key), 'A minor');
  assert.equal(keyName(findKey(melody(D_MAJOR_SCALE)).best.key), 'D major');
});

test('key finder: works in every key (each melody moved through all 12)', () => {
  for (let shift = 0; shift < 12; shift++) {
    const twinkle = findKey(melody(TWINKLE, shift));
    assert.equal(twinkle.best.key.tonic, shift, `Twinkle moved up ${shift}`);
    assert.equal(twinkle.best.key.mode, 'major');
    const riff = findKey(melody(E_MINOR_RIFF, shift));
    assert.equal(riff.best.key.tonic, (4 + shift) % 12, `E minor riff moved up ${shift}`);
    assert.equal(riff.best.key.mode, 'minor');
  }
});

test('key finder: offers the relative key, and is sure of a clear melody', () => {
  const r = findKey(melody(E_MINOR_RIFF));
  assert.equal(keyName(r.relative.key), 'G major');
  assert.equal(findKey(melody(TWINKLE)).confidence, 'clear');
  assert.equal(r.ranked.length, 24);
});

test('key finder: waits for enough notes', () => {
  const three = findKey(melody([['C4', 2], ['E4', 2], ['G4', 2]]));
  assert.equal(three.ready, false);
  assert.equal(three.best, null);
  assert.equal(three.distinct, 3);
  // A blip too short to count doesn't make it ready
  const blip = findKey(melody([['C4', 2], ['E4', 2], ['G4', 2], ['A4', 2], ['F#4', 0.1]]));
  assert.equal(blip.ready, false);
  // Four notes are enough after 8 seconds of playing
  const long = findKey(melody([['C4', 6], ['E4', 6], ['G4', 6], ['D4', 4]]));
  assert.equal(long.ready, true);
  assert.equal(keyName(long.best.key), 'C major');
});

test('key finder: one very long note can\'t drown out the rest', () => {
  const w = pitchClassWeights(melody([['F#4', 40], ['C4', 1]]));
  assert.equal(w[6], 1500);
  assert.equal(w[0], BEAT);
  // Twinkle with a 20-second held G is still C major
  assert.equal(keyName(findKey(melody([...TWINKLE, ['G4', 50]])).best.key), 'C major');
});

test('key finder: from frames to key, end to end', () => {
  const { nt } = track(frames(E_MINOR_RIFF));
  const r = findKey(nt.notes);
  assert.equal(keyName(r.best.key), 'E minor');
  assert.equal(rankKeys(pitchClassWeights(nt.notes))[0].key.tonic, 4);
});

test('note tracker on a real guitar: held strings read as the right notes, without strays', () => {
  const { passages, hardPluck } = JSON.parse(readFileSync(new URL('./fixtures/real-guitar-frames.json', import.meta.url)));
  const runs = [...passages.map((p) => ({ frames: p.frames, want: p.note })),
    ...hardPluck.passages.map((frames) => ({ frames, want: 'A2' }))];
  for (const { frames: list, want } of runs) {
    const pt = new PitchTracker(), nt = new NoteTracker();
    for (const [t, rms, raw, clarity] of list) nt.update(pt.update(raw, rms, t, clarity ?? 0), t, pt.onset);
    const names = [...new Set(nt.notes.map((n) => n.name))];
    assert.deepEqual(names, [want], `${want}: heard ${nt.notes.map((n) => `${n.name} ${Math.round(n.duration)} ms`).join(', ')}`);
  }
});

test('note tracker: an octave-high start that drops is one note; a real new pluck is two', () => {
  const A2 = midiToFreq(45);
  const run = (pluckAgain) => {
    const nt = new NoteTracker();
    const events = [];
    let t = 0;
    for (let i = 0; i < 18; i++, t += 16.7) { const e = nt.update(A2 * 2, t, i === 0); if (e) events.push(e.type); } // reads A3 at first
    for (let i = 0; i < 30; i++, t += 16.7) { const e = nt.update(A2, t, pluckAgain && i === 0); if (e) events.push(e.type); }
    return { names: nt.notes.map((n) => n.name), events };
  };
  assert.deepEqual(run(false), { names: ['A2'], events: ['start', 'fix'] });
  assert.deepEqual(run(true).names, ['A3', 'A2']);
});
