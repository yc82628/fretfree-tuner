import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectPitch, downsample, NoiseGate, PitchTracker } from '../www/js/pitch.js';
import { centsOff } from '../www/js/notes.js';

// Overtone-heavy, weak fundamental: like a low string through a laptop mic
function guitarish(freq, sr, n) {
  const amps = [0.3, 1, 0.8, 0.6, 0.4, 0.3, 0.2];
  return Float32Array.from({ length: n }, (_, i) =>
    0.15 * amps.reduce((s, a, h) => s + a * Math.sin((2 * Math.PI * freq * (h + 1) * i) / sr + h), 0));
}

test('96 kHz input, downsampled to 48 kHz, reads low strings correctly', () => {
  for (const f of [61.74, 73.42, 82.41, 110]) {
    const frame = downsample(guitarish(f, 96000, 8192), 2);
    assert.equal(frame.length, 4096);
    const r = detectPitch(frame, 48000);
    assert.ok(r, `no pitch for ${f}`);
    assert.ok(Math.abs(centsOff(r.freq, f)) < 2, `${f} Hz read as ${r.freq.toFixed(2)}`);
  }
});

test('tracker folds octave-up errors as a note fades', () => {
  const tr = new PitchTracker();
  let t = 0, rms = 0.1;
  const out = [];
  for (let i = 0; i < 20; i++) out.push(tr.update(82.4, (rms *= 0.98), (t += 16), 0.99)); // clean attack
  for (let i = 0; i < 60; i++) out.push(tr.update(164.8, (rms *= 0.98), (t += 16), 0.9)); // decay reads octave up
  for (const f of out.filter(Boolean)) assert.ok(Math.abs(centsOff(f, 82.4)) < 10, `showed ${f}`);
});

test('tracker ignores unclear pick noise at the attack', () => {
  const tr = new PitchTracker();
  let t = 0;
  const out = [220, 218, 220].map((f) => tr.update(f, 0.06, (t += 16), 0.88));
  assert.deepEqual(out, [null, null, null]);
  for (let i = 0; i < 10; i++) out.push(tr.update(110, 0.09, (t += 16), 0.99));
  for (const f of out.filter(Boolean)) assert.ok(Math.abs(centsOff(f, 110)) < 10, `showed ${f}`);
});

test('tracker follows a real octave change after a new pluck (drop D: 6th string D2, then 4th string D3)', () => {
  const tr = new PitchTracker();
  let t = 0, rms = 0.1, last;
  for (let i = 0; i < 40; i++) tr.update(73.4, (rms *= 0.97), (t += 16), 0.99);
  for (let i = 0; i < 20; i++) last = tr.update(146.8, i === 0 ? 0.12 : 0.1, (t += 16), 0.99); // re-pluck, louder
  assert.ok(Math.abs(centsOff(last, 146.8)) < 10, `showed ${last}`);
});

test('real guitar recording: no wrong-octave readings on held single notes', () => {
  const { passages } = JSON.parse(readFileSync(new URL('./fixtures/real-guitar-frames.json', import.meta.url)));
  for (const p of passages) {
    const tr = new PitchTracker();
    let shown = 0, wrong = 0;
    for (const [t, rms, raw, clarity] of p.frames) {
      const f = tr.update(raw, rms, t, clarity ?? 0);
      if (f === null) continue;
      shown++;
      if (Math.abs(centsOff(f, p.hz)) > 300) wrong++;
    }
    assert.ok(shown > p.frames.length * 0.5, `${p.note}: only ${shown} of ${p.frames.length} frames shown`);
    assert.equal(wrong, 0, `${p.note}: ${wrong} of ${shown} shown readings were off by more than 3 semitones`);
  }
});

test('real guitar, hard plucks: once the true low note is heard, the display drops to it', () => {
  const { hardPluck } = JSON.parse(readFileSync(new URL('./fixtures/real-guitar-frames.json', import.meta.url)));
  for (const frames of hardPluck.passages) {
    const tr = new PitchTracker();
    // From the 4th clean reading of the real pitch onwards, nothing may show an octave high
    let cleanSeen = 0, checked = 0;
    for (const [t, rms, raw, clarity] of frames) {
      const f = tr.update(raw, rms, t, clarity ?? 0);
      if (raw && clarity >= 0.99 && Math.abs(centsOff(raw, hardPluck.hz)) < 100) cleanSeen++;
      if (cleanSeen >= 4 && f !== null) {
        checked++;
        assert.ok(Math.abs(centsOff(f, hardPluck.hz)) < 300, `showed ${f.toFixed(1)} Hz at ${t} ms, want about ${hardPluck.hz}`);
      }
    }
    assert.ok(checked > 10, `only ${checked} frames checked`);
  }
});

test('noise gate: low in a quiet room, so a quiet ring-out still reads', () => {
  const gate = new NoiseGate();
  let t = 0;
  for (let i = 0; i < 60; i++) gate.update(0.001, (t += 15));     // quiet room
  assert.ok(gate.level > 0.0029 && gate.level < 0.0032, `gate ${gate.level}`);
  const sr = 48000, quiet = guitarish(329.63, sr, 4096).map((v) => v * 0.02); // a faint high E
  const r = detectPitch(quiet, sr, { rmsGate: gate.level });
  assert.ok(r && Math.abs(centsOff(r.freq, 329.63)) < 5, 'faint note detected');
  assert.equal(detectPitch(quiet, sr), null, 'the old fixed gate missed it');
});

test('noise gate: never stricter than the old fixed gate, and ignores start-up silence', () => {
  const gate = new NoiseGate();
  assert.equal(gate.level, 0.008);                                   // nothing heard yet
  gate.update(0, 15);                                                // digital silence at mic start
  assert.equal(gate.level, 0.008);
  let t = 15;
  for (let i = 0; i < 600; i++) gate.update(0.02, (t += 15));       // loud room for 9 s
  assert.equal(gate.level, 0.008);
  gate.update(0.0001, (t += 15));                                    // a very quiet moment
  assert.equal(gate.level, 0.002);                                   // floor of the gate
});

test('noise gate: strings ringing on for a few seconds barely raise it', () => {
  const gate = new NoiseGate();
  let t = 0;
  for (let i = 0; i < 60; i++) gate.update(0.0015, (t += 15));     // a quiet moment between plucks
  for (let i = 0; i < 333; i++) gate.update(0.005, (t += 15));     // 5 s of another string ringing
  assert.ok(gate.level < 0.0055, `gate ${gate.level}`);            // still well under the old 0.008
});
