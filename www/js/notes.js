// Music math: note names <-> MIDI numbers <-> frequencies.

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const BASE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "E2" -> 40, "Eb2" -> 39, "F#3" -> 54 */
export function noteToMidi(name) {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return (Number(m[3]) + 1) * 12 + BASE[m[1]] + acc;
}

export const midiToFreq = (midi, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);
export const freqToMidi = (freq, a4 = 440) => 69 + 12 * Math.log2(freq / a4);

/** Distance in cents (100 cents = 1 semitone). Negative = flat. */
export const centsOff = (freq, target) => 1200 * Math.log2(freq / target);

/** 40 -> { letter: "E", octave: 2 } */
export function midiToName(midi, useFlats = false) {
  const m = Math.round(midi);
  return { letter: (useFlats ? FLATS : SHARPS)[((m % 12) + 12) % 12], octave: Math.floor(m / 12) - 1 };
}

/** "Eb2" -> { letter: "Eb", octave: 2 } */
export function splitNote(name) {
  const m = /^([A-G][#b]?)(-?\d)$/.exec(name);
  return { letter: m[1], octave: Number(m[2]) };
}

/** Pretty accidentals for display: "Eb" -> "E♭", "F#" -> "F♯" */
export const pretty = (s) => s.replace(/([A-G])b/g, '$1♭').replace(/#/g, '♯');
