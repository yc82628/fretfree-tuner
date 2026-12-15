import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPitch } from '../www/js/pitch.js';
import { noteToMidi, midiToFreq, centsOff } from '../www/js/notes.js';
import { TUNINGS } from '../www/js/tunings.js';

const SR = 48000;
const FRAME = 4096;

function sine(freq, amp = 0.5) {
  return Float32Array.from({ length: FRAME }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / SR));
}

// Guitar-like: strong overtones, weak fundamental (the case that fools naive tuners)
function guitarish(freq) {
  const amps = [0.3, 1, 0.8, 0.6, 0.4, 0.3, 0.2];
  return Float32Array.from({ length: FRAME }, (_, i) =>
    0.15 * amps.reduce((s, a, h) => s + a * Math.sin((2 * Math.PI * freq * (h + 1) * i) / SR + h), 0));
}

test('note math', () => {
  assert.equal(noteToMidi('A4'), 69);
  assert.equal(noteToMidi('E2'), 40);
  assert.equal(noteToMidi('Eb2'), 39);
  assert.equal(noteToMidi('B1'), 35);
  assert.ok(Math.abs(midiToFreq(40) - 82.4069) < 0.001);
});

test('detects pure tones within 1 cent (B1 to E5)', () => {
  for (const f of [61.74, 73.42, 82.41, 110, 146.83, 196, 246.94, 329.63, 440, 659.26]) {
    const r = detectPitch(sine(f), SR);
    assert.ok(r, `no pitch for ${f}`);
    assert.ok(Math.abs(centsOff(r.freq, f)) < 1, `${f} Hz read as ${r.freq.toFixed(2)}`);
  }
});

test('no octave errors on overtone-heavy low strings', () => {
  for (const f of [61.74, 73.42, 82.41, 110]) {
    const r = detectPitch(guitarish(f), SR);
    assert.ok(r, `no pitch for ${f}`);
    assert.ok(Math.abs(centsOff(r.freq, f)) < 2, `${f} Hz read as ${r.freq.toFixed(2)}`);
  }
});

test('silence and noise give no reading', () => {
  assert.equal(detectPitch(new Float32Array(FRAME), SR), null);
  let s = 1;
  const noise = Float32Array.from({ length: FRAME }, () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32 - 0.5));
  assert.equal(detectPitch(noise, SR), null);
});

// ---------- bass and ukulele ----------

import { INSTRUMENTS, findInstrument } from '../www/js/tunings.js';

// Bass through a phone or laptop mic: the fundamental is nearly gone (small mics barely pick up
// 30-60 Hz), and the 2nd and 3rd harmonics carry most of the sound.
function bassThroughSmallMic(freq) {
  const amps = [0.06, 1, 0.8, 0.5, 0.35, 0.2];
  return Float32Array.from({ length: FRAME }, (_, i) =>
    0.15 * amps.reduce((s, a, h) => s + a * Math.sin((2 * Math.PI * freq * (h + 1) * i) / SR + h), 0));
}

test('every tuning has valid notes, and each instrument a standard tuning first', () => {
  for (const inst of INSTRUMENTS) {
    assert.equal(inst.tunings[0].id, 'standard', `${inst.name} should start with standard`);
    for (const t of inst.tunings) {
      for (const n of t.notes) {
        const f = midiToFreq(noteToMidi(n));
        assert.ok(f > inst.minFreq && f < inst.maxFreq, `${inst.name} ${t.id} ${n} (${f.toFixed(1)} Hz) is outside the detector range`);
      }
    }
  }
});

test('bass: open strings down to low B are read in the right octave', () => {
  const bass = findInstrument('bass');
  const range = { minFreq: bass.minFreq, maxFreq: bass.maxFreq };
  for (const n of ['B0', 'D1', 'E1', 'A1', 'D2', 'G2']) {
    const f = midiToFreq(noteToMidi(n));
    for (const [kind, buf] of [['pure', sine(f)], ['small mic', bassThroughSmallMic(f)]]) {
      const r = detectPitch(buf, SR, range);
      assert.ok(r, `no pitch for bass ${n} (${kind})`);
      assert.ok(Math.abs(centsOff(r.freq, f)) < 2, `bass ${n} (${kind}) read as ${r.freq.toFixed(2)} Hz, want ${f.toFixed(2)}`);
    }
  }
});

test('ukulele: re-entrant high G and low G both read correctly', () => {
  const uke = findInstrument('ukulele');
  const range = { minFreq: uke.minFreq, maxFreq: uke.maxFreq };
  for (const n of ['G3', 'C4', 'E4', 'G4', 'A4', 'B4', 'D3']) {
    const f = midiToFreq(noteToMidi(n));
    const r = detectPitch(guitarish(f), SR, range);
    assert.ok(r, `no pitch for uke ${n}`);
    assert.ok(Math.abs(centsOff(r.freq, f)) < 2, `uke ${n} read as ${r.freq.toFixed(2)} Hz`);
  }
});
