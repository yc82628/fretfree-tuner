import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SongListener } from '../www/js/songlistener.js';
import { keyId } from '../www/js/theory.js';
import { midiToFreq, noteToMidi } from '../www/js/notes.js';

/**
 * Play [names, seconds] pairs into a listener as the app would: ~60 pitch readings and 10 slices
 * of sound a second. A slice covers ~1/3 s, so for that long it still hears the notes before.
 * `heard` is what the single-pitch detector makes of it (default: the lowest note).
 */
function play(song, listener = new SongListener(), from = 0) {
  const events = [];
  let at = from;
  for (const [names, seconds, { heard = names[0], pluck = true } = {}] of song) {
    events.push({ start: at, end: at + seconds * 1000, midis: names.map(noteToMidi), heard, pluck });
    at += seconds * 1000;
  }
  let next = from, last = null;
  for (let t = from; t < at; t += 1000 / 60) {
    const e = events.find((ev) => t >= ev.start && t < ev.end);
    const onset = e !== last && e.pluck && e.midis.length > 0;
    last = e;
    listener.pitch(e.heard ? midiToFreq(noteToMidi(e.heard)) : null, t, onset);
    if (t >= next) {
      next = t + 100;
      const midis = new Set(events.filter((ev) => ev.start < t && ev.end > t - 340).flatMap((ev) => ev.midis));
      listener.sound({ notes: [...midis].map((midi) => ({ midi, pc: midi % 12, level: 1 })), clarity: 0.95 }, t);
    }
  }
  return listener;
}
const pcs = (l) => l.played.map((p) => p.pcs);
const G = ['G2', 'B2', 'D3'], D = ['D3', 'A3', 'F#4'], Em = ['E2', 'B2', 'G3'], C = ['C3', 'E3', 'G3'], Am = ['A2', 'E3', 'C4'];

test('chords are listed one by one, with their notes from low to high', () => {
  const l = play([[G, 1.5], [D, 1.5], [Em, 1.5], [C, 1.5]]);
  assert.deepEqual(pcs(l), [[7, 11, 2], [2, 9, 6], [4, 11, 7], [0, 4, 7]]);
  const key = l.key();
  assert.ok([key.best.key, key.relative.key].map(keyId).includes('G'));
});

test('strumming the same chord again doesn\'t list it twice, but a chord sharing notes is new', () => {
  assert.equal(play([[C, 1], [C, 1], [C, 1]]).played.length, 1);
  assert.deepEqual(pcs(play([[C, 1.2], [Am, 1.2]])), [[0, 4, 7], [9, 4, 0]]);
});

test('a chord change without a noticed strum still shows up', () => {
  assert.equal(play([[G, 1.5], [C, 1.5, { pluck: false }], [D, 1.5, { pluck: false }]]).played.length >= 3, true);
});

test('a quick riff is listed note by note, repeats and hammer-ons included', () => {
  const riff = [['E2'], ['G2'], ['A2'], ['A2'], ['B2'], ['D3'], ['E3']].map((n) => [n, 0.25]);
  const l = play(riff);
  assert.deepEqual(pcs(l), [[4], [7], [9], [9], [11], [2], [4]]);
  assert.equal(l.key().ready, true, 'quick notes count toward the key');
  assert.deepEqual(pcs(play([[['A2'], 0.3], [['B2'], 0.3, { pluck: false }]])), [[9], [11]]);
});

test('a note only the single-pitch detector hears is ignored', () => {
  // C3 + G3 can read as a low C2; A3 + E4 with a phantom F2 must not list or count an F
  const l = play([[['A2', 'E3'], 2, { heard: 'F2' }]]);
  assert.deepEqual(pcs(l), [[9, 4]]);
  assert.equal(l.weights[5], 0);
});

test('reset forgets everything', () => {
  const l = play([[G, 1.5], [D, 1.5]]);
  l.reset();
  assert.equal(l.played.length, 0);
  assert.equal(l.key().ready, false);
  assert.equal(l.weights.every((w) => w === 0), true);
});

test('the answer doesn\'t flip between a key and its relative on tiny differences', () => {
  const l = new SongListener();
  const scale = [0, 2, 4, 5, 7, 9, 11];
  const set = (c, a) => { l.collector.weights = Array.from({ length: 12 }, (_, pc) => (pc === 0 ? c : pc === 9 ? a : scale.includes(pc) ? 1000 : 0)); l.collector.playedMs = 9000; };
  set(2000, 1500);
  const first = keyId(l.key().best.key);
  assert.equal(first, 'C');
  let flips = 0, was = first;
  for (let i = 0; i < 40; i++) { set(1800 + 40 * (i % 2), 1850 - 40 * (i % 2)); const k = keyId(l.key().best.key); if (k !== was) flips++; was = k; }
  assert.ok(flips <= 1, `${flips} flips`);
  set(500, 4000);
  assert.equal(keyId(l.key().best.key), 'Am', 'but it does change when the music clearly does');
});

test('strumming one chord fast (about three times a second) fills one box, without extra single notes', () => {
  const strums = Array.from({ length: 6 }, () => [D, 0.35]);
  assert.deepEqual(pcs(play(strums)), [[2, 9, 6]]);
  // ...and the next chord still gets its own box
  assert.deepEqual(pcs(play([...strums, ...Array.from({ length: 6 }, () => [G, 0.35])])), [[2, 9, 6], [7, 11, 2]]);
});
