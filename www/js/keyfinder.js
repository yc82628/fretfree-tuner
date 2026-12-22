// Works out the likely key from the notes a player has played, for the songwriting helper.
//
// Method: Krumhansl–Schmuckler key finding. Add up how long each of the 12 note names rang,
// then compare that with how strongly each note belongs in each of the 24 keys (the
// Krumhansl–Kessler "key profiles", from listening experiments). The closest match wins.

import { ALL_KEYS, relativeKey, keyId } from './theory.js';

// How well each note (0 = tonic ... 11) fits a key, as rated by listeners.
const PROFILE = {
  major: [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
  minor: [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
};

const MAX_NOTE_MS = 1500;    // one long ringing note shouldn't outweigh a whole riff
const SURE_AFTER_MS = 4000;  // never claim to be sure after less playing than this
const MIN_PC_MS = 100;       // a note name needs this much ringing time to count as "played"

/**
 * Ringing time per note name: 12 numbers in milliseconds, index 0 = C.
 * @param {Array<{pc: number, duration: number}>} notes  from NoteTracker
 */
export function pitchClassWeights(notes) {
  const w = new Array(12).fill(0);
  for (const n of notes) w[n.pc] += Math.min(MAX_NOTE_MS, Math.max(0, n.duration));
  return w;
}

function correlation(a, b) {
  const n = a.length;
  const ma = a.reduce((s, v) => s + v, 0) / n;
  const mb = b.reduce((s, v) => s + v, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da && db ? num / Math.sqrt(da * db) : 0;
}

/** All 24 keys, best match first: [{ key, score }], score from -1 to 1. */
export function rankKeys(weights) {
  return ALL_KEYS
    .map((key) => {
      const profile = PROFILE[key.mode];
      const rotated = weights.map((_, pc) => weights[(pc + key.tonic) % 12]);  // index 0 = this key's tonic
      return { key, score: correlation(rotated, profile) };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * The helper's answer for what's been played so far.
 * @param {number[]} weights   sounding time per note name (12 numbers, index 0 = C)
 * @param {number}   playedMs  total playing time
 * @returns {{
 *   ready: boolean,          // enough notes to say anything
 *   best: {key, score}|null,
 *   relative: {key, score}|null,   // same notes, other home (E minor <-> G major)
 *   confidence: 'clear'|'maybe'|'unsure'|null,
 *   distinct: number,        // how many different note names were played
 *   playedMs: number,
 *   ranked: Array<{key, score}>,
 * }}
 */
export function findKeyFromWeights(weights, playedMs) {
  const distinct = weights.filter((w) => w >= MIN_PC_MS).length;
  // Five different notes is enough for most riffs (a pentatonic lick has exactly five).
  // Four will do once the player has been at it for a while.
  const ready = distinct >= 5 || (distinct >= 4 && playedMs >= 8000);
  if (!ready) return { ready, best: null, relative: null, confidence: null, distinct, playedMs, ranked: [] };

  const ranked = rankKeys(weights);
  const best = ranked[0];
  const relId = keyId(relativeKey(best.key));
  const relative = ranked.find((r) => keyId(r.key) === relId);
  // Major and its relative minor share every note, so they're always close: judge confidence
  // by the gap to the best key that is neither of them.
  const rival = ranked.find((r) => r !== best && r !== relative);
  const gap = best.score - rival.score;
  const confidence = gap >= 0.1 && playedMs >= SURE_AFTER_MS ? 'clear' : gap >= 0.04 ? 'maybe' : 'unsure';
  return { ready, best, relative, confidence, distinct, playedMs, ranked };
}

/** The same, from a list of single notes (NoteTracker). For chords, use NoteCollector's weights. */
export const findKey = (notes) =>
  findKeyFromWeights(pitchClassWeights(notes), notes.reduce((s, n) => s + Math.max(0, n.duration), 0));
