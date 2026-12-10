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
