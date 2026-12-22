import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fft, soundingNotes, chromaWindow, NoteCollector } from '../www/js/chroma.js';
import { findKeyFromWeights } from '../www/js/keyfinder.js';
import { keyId } from '../www/js/theory.js';
import { midiToFreq } from '../www/js/notes.js';

const SR = 48000, WINDOW = chromaWindow(SR);
const OPEN = [40, 45, 50, 55, 59, 64];   // E A D G B E
const SHAPES = {                         // frets from the 6th string to the 1st
  C: 'x32010', D: 'xx0232', E: '022100', G: '320003', A: 'x02220', F: '133211',
  Am: 'x02210', Em: '022000', Dm: 'xx0231', Bm: 'x24432', 'F#m': '244222', 'C#m': 'x46654',
};
const midis = (shape) => [...shape].flatMap((fret, s) => (fret === 'x' ? [] : [OPEN[s] + Number(fret)]));

/** Repeatable "random" numbers from 0 to 1, so the tests never flicker. */
function random(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }

/**
 * Strum the notes: strings a few cents out of tune, overtones that fade faster than the note and
 * run slightly sharp, and the weak low end of a laptop mic.
 */
function strum(notes, seconds, rnd) {
  const x = new Float32Array(Math.round(seconds * SR));
  notes.forEach((midi, s) => {
    const f = midiToFreq(midi) * 2 ** (((rnd() - 0.5) * 10) / 1200), loud = 0.4 + rnd() * 0.8, start = s * 400;
    for (let h = 1; h <= 8; h++) {
      const w = (2 * Math.PI * h * f * Math.sqrt(1 + 6e-5 * h * h)) / SR, phase = rnd() * 6.28;
      const a = (0.05 * loud * (0.4 + rnd()) * (h === 1 ? Math.min(1, (f / 150) ** 2) : 1)) / h ** 1.1;
      const fade = Math.exp(-(1 + 0.4 * h) / SR);
      for (let i = start, env = a; i < x.length; i++, env *= fade) x[i] += env * Math.sin(w * (i - start) + phase);
    }
  });
  for (let i = 0; i < x.length; i++) x[i] += (rnd() - 0.5) * 0.003;
  return x;
}

/** Listen to a sound the way the app will: ten slices a second. */
function listen(x, collector = new NoteCollector()) {
  for (let end = WINDOW; end <= x.length; end += SR / 10) {
    collector.update(soundingNotes(x.subarray(end - WINDOW, end), SR), (end / SR) * 1000);
  }
  return collector;
}

function keyOf(chords) {
  const rnd = random(7), collector = new NoteCollector();
  const parts = chords.split(' ').map((c) => strum(midis(SHAPES[c]), 1.4, rnd));
  const song = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  parts.reduce((at, p) => (song.set(p, at), at + p.length), 0);
  listen(song, collector);
  return findKeyFromWeights(collector.weights, collector.playedMs);
}

test('fft finds a tone in the right bin', () => {
  const n = 256, re = Float64Array.from({ length: n }, (_, i) => Math.cos((2 * Math.PI * 10 * i) / n)), im = new Float64Array(n);
  fft(re, im);
  const mag = re.map((v, i) => Math.hypot(v, im[i]));
  assert.ok(Math.abs(mag[10] - n / 2) < 1e-6);
  assert.ok(mag[11] < 1e-6);
});

test('hears the notes of open and barre chords, and hardly anything else', () => {
  const rnd = random(1);
  let right = 0, extra = 0, missed = 0;
  for (const shape of Object.values(SHAPES)) {
    const want = new Set(midis(shape).map((m) => m % 12));
    for (let i = 0; i < 5; i++) {
      const { notes, clarity } = soundingNotes(strum(midis(shape), WINDOW / SR + 0.05, rnd).subarray(-WINDOW), SR);
      const got = new Set(notes.map((n) => n.pc));
      for (const pc of got) want.has(pc) ? right++ : extra++;
      for (const pc of want) if (!got.has(pc)) missed++;
      assert.ok(clarity > 0.8, `clarity ${clarity.toFixed(2)}`);
    }
  }
  assert.ok(extra <= 0.03 * right, `${extra} extra notes against ${right} right ones`);
  assert.ok(missed <= 0.08 * right, `${missed} missed against ${right} right ones`);
});

test('a single string is one note, with none of its overtones, even with a weak low end', () => {
  const rnd = random(3);
  for (const midi of [40, 45, 47, 50, 55, 59, 64, 69]) {
    const { notes } = soundingNotes(strum([midi], WINDOW / SR, rnd), SR);
    assert.deepEqual([...new Set(notes.map((n) => n.pc))], [midi % 12], `midi ${midi}`);
  }
});

test('C and G together are C and G, not a low C nobody played', () => {
  const { notes } = soundingNotes(strum([48, 55], WINDOW / SR, random(5)), SR);
  assert.deepEqual(notes.map((n) => n.midi).sort(), [48, 55]);
});

test('silence and noise give nothing', () => {
  assert.deepEqual(soundingNotes(new Float32Array(WINDOW), SR), { notes: [], clarity: 0 });
  const rnd = random(9), noise = Float32Array.from({ length: SR * 3 }, () => (rnd() - 0.5) * 0.1);
  assert.equal(listen(noise).playedMs, 0);
});

test('collector: a knock\'s short boom doesn\'t count; a ringing note does, from its start', () => {
  const B2 = { notes: [{ midi: 47, pc: 11, level: 1 }], clarity: 0.95 };
  const feed = (sound, slices) => { const c = new NoteCollector(); for (let i = 0; i < slices; i++) c.update(sound, i * 100); return c; };
  assert.equal(feed(B2, 3).weights[11], 0);
  assert.equal(feed(B2, 6).weights[11], 500);
  assert.equal(feed({ ...B2, clarity: 0.2 }, 20).weights[11], 0, 'mostly noise');
  assert.ok(feed(B2, 100).weights[11] <= 1600, 'one long ring stops counting');
  assert.equal(feed(null, 20).playedMs, 0);
});

test('collector: a wandering pitch must hold longer, and a short dropout is forgiven', () => {
  const at = (hz) => ({ notes: [{ midi: 56, pc: 8, level: 1, hz }], clarity: 0.9 });
  const feed = (sounds) => { const c = new NoteCollector(); sounds.forEach((s, i) => c.update(s, i * 100)); return c.weights[8]; };
  const steady = Array(6).fill(at(207.65)), boom = [205, 209, 206, 210, 205, 209].map(at);
  assert.equal(feed(steady), 500);
  assert.equal(feed(boom), 0, 'a guitar body\'s boom');
  assert.ok(feed([...boom, ...boom]) > 0, 'but it counts if it really goes on');
  const gone = { notes: [], clarity: 0.9 };
  assert.ok(feed([at(207.65), at(207.65), gone, at(207.65), at(207.65), at(207.65)]) > 0, 'one missed slice');
  assert.equal(feed([at(207.65), at(207.65), gone, gone, gone, at(207.65), at(207.65)]), 0, 'really stopped');
});

test('chord progressions give the expected key', () => {
  for (const [want, chords] of [['G', 'G C D G'], ['Am', 'Am Dm E Am'], ['F#m', 'F Bm F#m C#m']]) {
    assert.equal(keyId(keyOf(chords).best.key), want, chords);
  }
  // These chords belong equally to a major key and its relative minor. Which one is home is the
  // player's call, so the pair must be right, in either order.
  for (const [want, chords] of [['C Am', 'C G Am F'], ['D Bm', 'D A Bm G'], ['G Em', 'Em C G D']]) {
    const { best, relative } = keyOf(chords);
    assert.deepEqual([best.key, relative.key].map(keyId).sort(), want.split(' ').sort(), chords);
  }
});
