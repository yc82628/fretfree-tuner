// Guitar finger shapes for the songwriting helper, in standard tuning (E A D G B E).
//
// Each shape is two strings, one character per guitar string from the low E to the high E:
//   frets    'x' = don't play it, '0' = open, otherwise the fret number
//   fingers  1 = index ... 4 = little finger, '0'/'x' = no finger
// The same finger on several strings at one fret is a barre (laid flat across them).
// test/chordshapes.test.mjs checks that every shape has exactly the notes of its chord.

const MAJOR = {
  0: ['x32010', 'x32010'], 1: ['x46664', 'x12341'], 2: ['xx0232', 'xx0132'], 3: ['x68886', 'x12341'],
  4: ['022100', '023100'], 5: ['133211', '134211'], 6: ['244322', '134211'], 7: ['320003', '210003'],
  8: ['466544', '134211'], 9: ['x02220', 'x01230'], 10: ['x13331', 'x12341'], 11: ['x24442', 'x12341'],
};
const MINOR = {
  0: ['x35543', 'x13421'], 1: ['x46654', 'x13421'], 2: ['xx0231', 'xx0231'], 3: ['x68876', 'x13421'],
  4: ['022000', '023000'], 5: ['133111', '134111'], 6: ['244222', '134111'], 7: ['355333', '134111'],
  8: ['466444', '134111'], 9: ['x02210', 'x02310'], 10: ['x13321', 'x13421'], 11: ['x24432', 'x13421'],
};
const DIM = {
  0: ['x3454x', 'x1243x'], 1: ['x4565x', 'x1243x'], 2: ['xx0131', 'xx0132'], 3: ['xx1242', 'xx1243'],
  4: ['xx2353', 'xx1243'], 5: ['xx3464', 'xx1243'], 6: ['xx4575', 'xx1243'], 7: ['xx5686', 'xx1243'],
  8: ['xx6797', 'xx1243'], 9: ['x0121x', 'x0132x'], 10: ['x1232x', 'x1243x'], 11: ['x2343x', 'x1243x'],
};

// Barre chords are hard at first. These use only the four thinnest strings.
const EASIER = {
  major: { 5: ['xx3211', 'xx3211'], 6: ['xx4322', 'xx3211'], 10: ['xx3331', 'xx2341'], 11: ['xx4442', 'xx2341'] },
  minor: {
    0: ['xx5543', 'xx3421'], 1: ['xx2120', 'xx2130'], 5: ['xx3111', 'xx3111'], 6: ['xx4222', 'xx3111'],
    7: ['xx0333', 'xx0111'], 8: ['xx6444', 'xx3111'], 10: ['xx3321', 'xx3421'], 11: ['xx4432', 'xx3421'],
  },
  dim: {},
};

const parse = ([frets, fingers]) => ({
  frets: [...frets].map((c) => (c === 'x' ? null : Number(c))),
  fingers: [...fingers].map((c) => (c === 'x' ? 0 : Number(c))),
});

/**
 * The shapes for a chord, the usual one first, then an easier one if there is one.
 * @param {number} root      pitch class of the root (0 = C)
 * @param {'major'|'minor'|'dim'} quality
 * @returns {Array<{ frets: Array<number|null>, fingers: number[] }>}
 */
export function shapesFor(root, quality) {
  const usual = { major: MAJOR, minor: MINOR, dim: DIM }[quality]?.[root];
  return [usual, EASIER[quality]?.[root]].filter(Boolean).map(parse);
}

/** Barres in a shape: [{ fret, finger, from, to }], strings counted 0 (low E) to 5 (high E). */
export function barres({ frets, fingers }) {
  const found = [];
  for (let finger = 1; finger <= 4; finger++) {
    const on = fingers.flatMap((f, i) => (f === finger ? [i] : []));
    if (on.length > 1) found.push({ fret: frets[on[0]], finger, from: on[0], to: on.at(-1) });
  }
  return found;
}

/** The first fret a diagram should show: 1 unless the shape sits further up the neck. */
export function firstFret({ frets }) {
  const used = frets.filter((f) => f > 0);
  return Math.max(...used) <= 4 ? 1 : Math.min(...used);
}

/** The shape in words, for screen readers. */
export function describeShape({ frets, fingers }) {
  return frets.map((f, i) => {
    const string = ['6th', '5th', '4th', '3rd', '2nd', '1st'][i];
    return f === null ? `${string} string not played` : f === 0 ? `${string} string open` : `${string} string fret ${f}, finger ${fingers[i]}`;
  }).join('; ');
}
