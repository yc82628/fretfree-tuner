// Music theory for the songwriting helper: keys, scales, chords and common chord moves.
// Pure functions with no screen code, so everything here can be unit-tested.
//
// Pitch classes are numbers 0-11 (0 = C, 1 = C#/Db, ... 11 = B); octave doesn't matter here.
// Note names are spelled by letter, so every scale uses each letter A-G exactly once:
// F major has B♭ (not A♯), G major has F♯ (not G♭).

const LETTERS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const LETTER_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ACCIDENTAL = { '-2': 'bb', '-1': 'b', 0: '', 1: '#', 2: '##' };

/** Semitones above the tonic for each scale step. */
export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],   // natural minor
};

// How each key's tonic is usually written. Relative major/minor pairs use the same spelling
// (E♭ major and C minor both use flats), so "E minor, or G major" always shows matching notes.
const MAJOR_TONICS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_TONICS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'Bb', 'B'];

export const mod12 = (n) => ((n % 12) + 12) % 12;

/** "F#" -> 6, "Bb" -> 10, "E" -> 4. No octave number. */
export function pitchClass(name) {
  const m = /^([A-G])(##|#|bb|b)?$/.exec(name);
  if (!m) throw new Error(`Bad note name: ${name}`);
  const acc = { '##': 2, '#': 1, b: -1, bb: -2 }[m[2]] ?? 0;
  return mod12(LETTER_PC[m[1]] + acc);
}

/** Write pitch class `pc` using `letter`, adding sharps or flats: ("F", 6) -> "F#". */
function spell(letter, pc) {
  const offset = mod12(pc - LETTER_PC[letter] + 6) - 6;
  if (Math.abs(offset) > 2) throw new Error(`Can't spell pitch class ${pc} with ${letter}`);
  return letter + ACCIDENTAL[offset];
}

/**
 * A key: { tonic (pitch class), mode ('major' | 'minor'), tonicName }.
 * The tonic is always named the common way: makeKey('Gb') gives F♯ major.
 */
export function makeKey(tonic, mode = 'major') {
  if (!SCALES[mode]) throw new Error(`Unknown mode: ${mode}`);
  const pc = typeof tonic === 'number' ? mod12(tonic) : pitchClass(tonic);
  return { tonic: pc, mode, tonicName: (mode === 'major' ? MAJOR_TONICS : MINOR_TONICS)[pc] };
}

/** "E minor" */
export const keyName = (key) => `${key.tonicName} ${key.mode}`;

/** Short id: "C", "Em", "F#", "Bbm" */
export const keyId = (key) => key.tonicName + (key.mode === 'minor' ? 'm' : '');

/** Same notes, different home: C major <-> A minor. */
export const relativeKey = (key) =>
  key.mode === 'major' ? makeKey(key.tonic + 9, 'minor') : makeKey(key.tonic + 3, 'major');

/** All 24 keys around the circle of fifths: C, G, D ... F, then Am, Em, Bm ... Dm. */
export const ALL_KEYS = [
  ...Array.from({ length: 12 }, (_, i) => makeKey(7 * i, 'major')),
  ...Array.from({ length: 12 }, (_, i) => makeKey(7 * i + 9, 'minor')),
];

/** The seven scale steps as { letter, pc, name }. */
function scaleSteps(key) {
  const start = LETTERS.indexOf(key.tonicName[0]);
  return SCALES[key.mode].map((interval, i) => {
    const letter = LETTERS[(start + i) % 7];
    const pc = mod12(key.tonic + interval);
    return { letter, pc, name: spell(letter, pc) };
  });
}

/** E minor -> ["E", "F#", "G", "A", "B", "C", "D"] */
export const scaleNotes = (key) => scaleSteps(key).map((s) => s.name);

/** Is this pitch class one of the key's seven notes? */
export const isInKey = (key, pc) => SCALES[key.mode].some((iv) => mod12(key.tonic + iv) === mod12(pc));

const QUALITY = { '4,3': 'major', '3,4': 'minor', '3,3': 'dim', '4,4': 'aug' };
const SUFFIX = { major: '', minor: 'm', dim: 'dim', aug: 'aug' };
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/**
 * The three-note chord built on scale step `degree` (0-6) by stacking every other scale note.
 * `raise` lists scale steps to sharpen by a semitone (the raised 7th of harmonic minor).
 */
function triad(key, degree, { raise = [], borrowed = false } = {}) {
  const steps = scaleSteps(key);
  const tones = [0, 2, 4].map((k) => {
    const i = (degree + k) % 7;
    const { letter, pc } = steps[i];
    const raised = raise.includes(i) ? mod12(pc + 1) : pc;
    return { pc: raised, name: spell(letter, raised) };
  });
  const quality = QUALITY[`${mod12(tones[1].pc - tones[0].pc)},${mod12(tones[2].pc - tones[1].pc)}`];
  const base = ROMAN[degree];
  const numeral = quality === 'major' || quality === 'aug'
    ? base + (quality === 'aug' ? '+' : '')
    : base.toLowerCase() + (quality === 'dim' ? '°' : '');
  return {
    numeral,                     // "IV", "ii", "vii°"
    degree: degree + 1,          // 1-7
    root: tones[0].name,         // "F#"
    quality,                     // "major" | "minor" | "dim" | "aug"
    name: tones[0].name + SUFFIX[quality],   // "F#m"
    notes: tones.map((t) => t.name),
    pcs: tones.map((t) => t.pc),
    borrowed,                    // true for chords from outside the plain scale
  };
}

/** The seven chords that belong to the key, in scale order. */
export const diatonicChords = (key) => Array.from({ length: 7 }, (_, d) => triad(key, d));

/**
 * Common chords from just outside the scale. Minor keys get the major V (from harmonic minor),
 * which pulls home harder than the plain minor v.
 */
export const extraChords = (key) => (key.mode === 'minor' ? [triad(key, 4, { raise: [6], borrowed: true })] : []);

/** Every chord the helper offers for the key: the seven, then the extras. */
export const chordsInKey = (key) => [...diatonicChords(key), ...extraChords(key)];

/** Look a chord up by Roman numeral: findChord(Am, "V") -> E major. */
export const findChord = (key, numeral) => chordsInKey(key).find((c) => c.numeral === numeral) || null;

// Common next moves from each chord, most common first, each with a plain-language reason.
// These are habits of a lot of popular, folk and rock music, not rules: the helper shows them
// as options, and breaking them is how many great songs get their sound.
const NEXT = {
  major: {
    I: [['IV', 'opens up and moves away from home'], ['V', 'builds tension that wants to come back'],
      ['vi', 'turns bittersweet'], ['ii', 'a gentle step away']],
    ii: [['V', 'sets up the strongest pull back home'], ['IV', 'a similar feel, a bit brighter'],
      ['vi', 'stays soft and wistful']],
    iii: [['vi', 'falls smoothly to a close relative'], ['IV', 'lifts out of the shadow'],
      ['ii', 'keeps drifting toward V']],
    IV: [['V', 'builds tension'], ['I', 'the soft "amen" return home'],
      ['ii', 'a darker shade of the same move'], ['vi', 'sinks into a sadder colour']],
    V: [['I', 'resolves home'], ['vi', 'a surprise: almost home, but sadder'],
      ['IV', 'steps back down, a relaxed rock feel']],
    vi: [['IV', 'the bittersweet pop move'], ['ii', 'keeps falling toward V'],
      ['V', 'climbs toward home'], ['iii', 'stays in the shadows']],
    'vii°': [['I', 'resolves upward, straight home'], ['iii', 'slides down to a softer place'],
      ['vi', 'drops into the sad side']],
  },
  minor: {
    i: [['iv', 'sinks deeper'], ['VI', 'warms the mood'],
      ['VII', 'steps down, a rock or folk feel'], ['V', 'builds tension that wants to come back']],
    'ii°': [['V', 'a tense setup for home'], ['v', 'a softer setup for home'],
      ['i', 'falls straight home']],
    III: [['VI', 'falls smoothly to a warm place'], ['VII', 'brightens on the way'],
      ['iv', 'turns darker again']],
    iv: [['V', 'pulls hard toward home'], ['i', 'a soft, sad return home'],
      ['VII', 'a folk or rock step']],
    v: [['i', 'a gentle return home'], ['VI', 'lifts by a step'],
      ['iv', 'drifts back down']],
    VI: [['VII', 'climbs, an epic rise'], ['III', 'brightens toward the relative major'],
      ['iv', 'darkens again'], ['i', 'settles back home']],
    VII: [['i', 'the rock cadence, stepping up home'], ['III', 'lands on the bright relative major'],
      ['VI', 'falls back to a warm place']],
    V: [['i', 'resolves home strongly'], ['VI', 'a surprise: avoids home, warm instead']],
  },
};

/**
 * Common next chords after `numeral` in `key`: [{ chord, reason }], most common first.
 * Returns [] for a numeral the key doesn't have.
 */
export function nextChords(key, numeral) {
  return (NEXT[key.mode][numeral] || []).map(([n, reason]) => ({ chord: findChord(key, n), reason }));
}

/** Display form: "F#m" -> "F♯m", "Bbb" -> "B𝄫", "C##" -> "C𝄪". */
export const prettyName = (s) =>
  s.replace(/([A-G])##/g, '$1𝄪').replace(/([A-G])bb/g, '$1𝄫').replace(/([A-G])b/g, '$1♭').replace(/#/g, '♯');
