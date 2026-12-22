import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pitchClass, makeKey, keyName, keyId, relativeKey, ALL_KEYS, scaleNotes, isInKey,
  diatonicChords, extraChords, chordsInKey, findChord, nextChords, prettyName,
} from '../www/js/theory.js';

const names = (chords) => chords.map((c) => c.name);

test('pitch classes', () => {
  assert.equal(pitchClass('C'), 0);
  assert.equal(pitchClass('F#'), 6);
  assert.equal(pitchClass('Gb'), 6);
  assert.equal(pitchClass('B#'), 0);
  assert.equal(pitchClass('Cb'), 11);
  assert.equal(pitchClass('E##'), 6);
  assert.throws(() => pitchClass('H'));
});

test('keys are named the common way', () => {
  assert.equal(keyName(makeKey('E', 'minor')), 'E minor');
  assert.equal(keyName(makeKey('Gb')), 'F# major');
  assert.equal(keyName(makeKey('A#')), 'Bb major');
  assert.equal(keyName(makeKey('Db', 'minor')), 'C# minor');
  assert.equal(keyId(makeKey('Bb', 'minor')), 'Bbm');
  assert.throws(() => makeKey('C', 'lydian'));
});

test('scales are spelled with each letter once', () => {
  assert.deepEqual(scaleNotes(makeKey('C')), ['C', 'D', 'E', 'F', 'G', 'A', 'B']);
  assert.deepEqual(scaleNotes(makeKey('G')), ['G', 'A', 'B', 'C', 'D', 'E', 'F#']);
  assert.deepEqual(scaleNotes(makeKey('F')), ['F', 'G', 'A', 'Bb', 'C', 'D', 'E']);
  assert.deepEqual(scaleNotes(makeKey('E', 'minor')), ['E', 'F#', 'G', 'A', 'B', 'C', 'D']);
  assert.deepEqual(scaleNotes(makeKey('D#', 'minor')), ['D#', 'E#', 'F#', 'G#', 'A#', 'B', 'C#']);
  assert.deepEqual(scaleNotes(makeKey('Db')), ['Db', 'Eb', 'F', 'Gb', 'Ab', 'Bb', 'C']);
  for (const key of ALL_KEYS) {
    const letters = scaleNotes(key).map((n) => n[0]);
    assert.equal(new Set(letters).size, 7, keyName(key));
    assert.ok(scaleNotes(key).every((n) => !n.includes('bb') && !n.includes('##')), keyName(key));
  }
});

test('all 24 keys, each with a relative that leads back', () => {
  assert.equal(ALL_KEYS.length, 24);
  assert.equal(new Set(ALL_KEYS.map(keyId)).size, 24);
  assert.deepEqual(ALL_KEYS.slice(0, 4).map(keyId), ['C', 'G', 'D', 'A']);
  assert.deepEqual(ALL_KEYS.slice(12, 15).map(keyId), ['Am', 'Em', 'Bm']);
  for (const key of ALL_KEYS) {
    const rel = relativeKey(key);
    assert.notEqual(rel.mode, key.mode);
    assert.deepEqual(relativeKey(rel), key);
    // Same seven notes, spelled the same way
    assert.deepEqual([...scaleNotes(rel)].sort(), [...scaleNotes(key)].sort(), keyName(key));
  }
  assert.equal(keyName(relativeKey(makeKey('E', 'minor'))), 'G major');
});

test('in-key check', () => {
  const c = makeKey('C');
  assert.ok(isInKey(c, pitchClass('E')));
  assert.ok(!isInKey(c, pitchClass('F#')));
  assert.ok(isInKey(makeKey('E', 'minor'), pitchClass('F#')));
});

test('the chords of a key', () => {
  assert.deepEqual(names(diatonicChords(makeKey('C'))), ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']);
  assert.deepEqual(names(diatonicChords(makeKey('E', 'minor'))), ['Em', 'F#dim', 'G', 'Am', 'Bm', 'C', 'D']);
  assert.deepEqual(names(diatonicChords(makeKey('F'))), ['F', 'Gm', 'Am', 'Bb', 'C', 'Dm', 'Edim']);
  assert.deepEqual(diatonicChords(makeKey('C')).map((c) => c.numeral), ['I', 'ii', 'iii', 'IV', 'V', 'vi', 'vii°']);
  assert.deepEqual(diatonicChords(makeKey('A', 'minor')).map((c) => c.numeral), ['i', 'ii°', 'III', 'iv', 'v', 'VI', 'VII']);
  assert.deepEqual(findChord(makeKey('G'), 'V').notes, ['D', 'F#', 'A']);
  assert.equal(findChord(makeKey('G'), 'V').degree, 5);

  const majorPattern = ['major', 'minor', 'minor', 'major', 'major', 'minor', 'dim'];
  const minorPattern = ['minor', 'dim', 'major', 'minor', 'minor', 'major', 'major'];
  for (const key of ALL_KEYS) {
    const chords = diatonicChords(key);
    assert.deepEqual(chords.map((c) => c.quality), key.mode === 'major' ? majorPattern : minorPattern, keyName(key));
    assert.ok(chords.every((c) => c.pcs.every((pc) => isInKey(key, pc))), keyName(key));
    assert.ok(chords.every((c) => !c.borrowed));
  }
});

test('minor keys also offer the major V', () => {
  assert.deepEqual(extraChords(makeKey('C')), []);
  const [v] = extraChords(makeKey('A', 'minor'));
  assert.equal(v.numeral, 'V');
  assert.equal(v.name, 'E');
  assert.deepEqual(v.notes, ['E', 'G#', 'B']);
  assert.ok(v.borrowed);
  // The raised 7th is spelled on its own letter, even when that needs a double sharp
  assert.deepEqual(findChord(makeKey('D#', 'minor'), 'V').notes, ['A#', 'C##', 'E#']);
  assert.equal(chordsInKey(makeKey('E', 'minor')).length, 8);
});

test('next-chord suggestions', () => {
  const c = makeKey('C');
  assert.deepEqual(nextChords(c, 'V').map((s) => s.chord.name), ['C', 'Am', 'F']);
  assert.match(nextChords(c, 'V')[0].reason, /home/);
  // The blueprint's example: after C in E minor, D is on offer
  assert.ok(nextChords(makeKey('E', 'minor'), 'VI').some((s) => s.chord.name === 'D'));
  assert.deepEqual(nextChords(c, 'V+'), []);

  for (const key of ALL_KEYS) {
    for (const chord of chordsInKey(key)) {
      const next = nextChords(key, chord.numeral);
      assert.ok(next.length >= 2 && next.length <= 4, `${keyName(key)} ${chord.numeral}`);
      for (const { chord: to, reason } of next) {
        assert.ok(to, `${keyName(key)} ${chord.numeral} points at a missing chord`);
        assert.notEqual(to.numeral, chord.numeral);
        assert.ok(reason.length > 5);
      }
    }
  }
});

test('display names', () => {
  assert.equal(prettyName('F#m'), 'F♯m');
  assert.equal(prettyName('Bbdim'), 'B♭dim');
  assert.equal(prettyName('C##'), 'C𝄪');
  assert.equal(prettyName('Bbb'), 'B𝄫');
  assert.equal(prettyName('Bdim'), 'Bdim');
});
