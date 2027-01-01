import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shapesFor, barres, firstFret, describeShape } from '../www/js/chordshapes.js';
import { ALL_KEYS, chordsInKey, keyName } from '../www/js/theory.js';

const OPEN = [40, 45, 50, 55, 59, 64];
const TRIAD = { major: [0, 4, 7], minor: [0, 3, 7], dim: [0, 3, 6] };
const everyShape = Object.keys(TRIAD).flatMap((quality) => Array.from({ length: 12 }, (_, root) => root)
  .flatMap((root) => shapesFor(root, quality).map((shape, i) => ({ quality, root, shape, easier: i > 0, label: `${root} ${quality}${i ? ' (easier)' : ''}` }))));

test('every shape has exactly the notes of its chord', () => {
  for (const { quality, root, shape, easier, label } of everyShape) {
    const played = shape.frets.flatMap((f, i) => (f === null ? [] : [OPEN[i] + f]));
    const want = TRIAD[quality].map((n) => (root + n) % 12).sort((a, b) => a - b);
    assert.deepEqual([...new Set(played.map((m) => m % 12))].sort((a, b) => a - b), want, label);
    if (!easier) assert.equal(played[0] % 12, root, `${label}: the lowest note is the root`);
  }
});

test('every shape can be fingered by one hand', () => {
  for (const { shape, label } of everyShape) {
    const { frets, fingers } = shape;
    assert.equal(frets.length, 6, label);
    assert.equal(fingers.length, 6, label);
    frets.forEach((f, i) => assert.equal(fingers[i] > 0, f > 0, `${label}: string ${i} needs a finger only when fretted`));
    const used = frets.filter((f) => f > 0);
    assert.ok(Math.max(...used) - Math.min(...used) <= 3, `${label}: stretch`);
    for (let a = 0; a < 6; a++) for (let b = 0; b < 6; b++) {
      if (!fingers[a] || !fingers[b]) continue;
      if (fingers[a] === fingers[b]) assert.equal(frets[a], frets[b], `${label}: one finger, one fret`);
      if (fingers[a] < fingers[b]) assert.ok(frets[a] <= frets[b], `${label}: fingers don't cross`);
    }
    for (const bar of barres(shape)) {
      for (let s = bar.from; s <= bar.to; s++) assert.ok(frets[s] >= bar.fret, `${label}: the barre would cover string ${s}`);
    }
    const first = firstFret(shape);
    assert.ok(used.every((f) => f >= first && f < first + 4), `${label}: fits a four-fret diagram`);
  }
});

test('every chord the helper offers, in every key, has a shape', () => {
  for (const key of ALL_KEYS) {
    for (const c of chordsInKey(key)) assert.ok(shapesFor(c.pcs[0], c.quality).length, `${keyName(key)}: ${c.name}`);
  }
});

test('barres and words', () => {
  const [f, easyF] = shapesFor(5, 'major');
  assert.deepEqual(barres(f), [{ fret: 1, finger: 1, from: 0, to: 5 }]);
  assert.deepEqual(barres(easyF), [{ fret: 1, finger: 1, from: 4, to: 5 }]);
  assert.deepEqual(barres(shapesFor(0, 'major')[0]), []);
  assert.match(describeShape(shapesFor(0, 'major')[0]), /^6th string not played; 5th string fret 3, finger 3;.*1st string open$/);
});
