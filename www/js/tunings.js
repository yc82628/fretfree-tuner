// Instruments and their tunings.
// Notes are listed in string order: from the string nearest your chin when you hold the
// instrument (guitar 6th, bass 4th/5th, ukulele 4th) to the one nearest the floor (1st).
// That is usually lowest to highest pitch, except re-entrant ukulele, whose 4th string is high.
//
// minFreq/maxFreq set the range the pitch detector searches for that instrument.
// Each instrument's first tuning is its "standard"; the others are described relative to it.

export const CHROMATIC = {
  id: 'chromatic', name: 'Chromatic (any note)', notes: [], chromatic: true,
  about: 'Shows whatever note you play. Use for other instruments or custom tunings.',
};

export const INSTRUMENTS = [
  {
    id: 'guitar', name: 'Guitar', minFreq: 50, maxFreq: 1400, strings: 'steel',
    tunings: [
      { id: 'standard', name: 'Standard (E A D G B E)', notes: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
        about: 'The default for almost every song.' },
      { id: 'dropd', name: 'Drop D (D A D G B E)', notes: ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'],
        about: 'Heavier riffs and one-finger power chords on the low strings.' },
      { id: 'halfdown', name: 'Half step down (E♭ A♭ D♭ G♭ B♭ E♭)', notes: ['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4'],
        about: 'Every string one semitone lower. Hendrix, SRV, Guns N’ Roses, Nirvana.' },
      { id: 'dstandard', name: 'D Standard / whole step down (D G C F A D)', notes: ['D2', 'G2', 'C3', 'F3', 'A3', 'D4'],
        about: 'Every string two semitones lower. Darker sound, easier bends.' },
      { id: 'dropcs', name: 'Drop C♯ (C♯ G♯ C♯ F♯ A♯ D♯)', notes: ['C#2', 'G#2', 'C#3', 'F#3', 'A#3', 'D#4'],
        about: 'Half step down, then drop the 6th string another whole step.' },
      { id: 'dropc', name: 'Drop C (C G C F A D)', notes: ['C2', 'G2', 'C3', 'F3', 'A3', 'D4'],
        about: 'D Standard with the 6th string dropped to C. Common in rock and metal.' },
      { id: 'dropb', name: 'Drop B (B F♯ B E G♯ C♯)', notes: ['B1', 'F#2', 'B2', 'E3', 'G#3', 'C#4'],
        about: 'Very low. Works best with heavier strings.' },
      { id: 'openg', name: 'Open G (D G D G B D)', notes: ['D2', 'G2', 'D3', 'G3', 'B3', 'D4'],
        about: 'Strumming open strings plays a G chord. Slide guitar, Keith Richards.' },
      { id: 'opend', name: 'Open D (D A D F♯ A D)', notes: ['D2', 'A2', 'D3', 'F#3', 'A3', 'D4'],
        about: 'Strumming open strings plays a D chord. Folk and slide.' },
      { id: 'opene', name: 'Open E (E B E G♯ B E)', notes: ['E2', 'B2', 'E3', 'G#3', 'B3', 'E4'],
        about: 'Strumming open strings plays an E chord. Raises tension, so go gently.' },
      { id: 'dadgad', name: 'DADGAD', notes: ['D2', 'A2', 'D3', 'G3', 'A3', 'D4'],
        about: 'Celtic and fingerstyle favourite. Open, droning sound.' },
      CHROMATIC,
    ],
  },
  {
    id: 'bass', name: 'Bass', minFreq: 28, maxFreq: 700, strings: 'bass',
    tunings: [
      { id: 'standard', name: 'Standard (E A D G)', notes: ['E1', 'A1', 'D2', 'G2'],
        about: 'The default 4-string bass tuning, an octave below the guitar’s four lowest strings.' },
      { id: 'dropd', name: 'Drop D (D A D G)', notes: ['D1', 'A1', 'D2', 'G2'],
        about: 'Low D for heavier songs, and to match guitars in Drop D.' },
      { id: 'halfdown', name: 'Half step down (E♭ A♭ D♭ G♭)', notes: ['Eb1', 'Ab1', 'Db2', 'Gb2'],
        about: 'Matches guitars tuned a half step down.' },
      { id: 'dstandard', name: 'D Standard (D G C F)', notes: ['D1', 'G1', 'C2', 'F2'],
        about: 'Every string a whole step lower. Matches D Standard guitars.' },
      { id: 'bead', name: 'BEAD (B E A D)', notes: ['B0', 'E1', 'A1', 'D2'],
        about: 'A 4-string set up like the lowest four strings of a 5-string bass.' },
      { id: 'five', name: '5-string (B E A D G)', notes: ['B0', 'E1', 'A1', 'D2', 'G2'],
        about: 'Standard 5-string bass, with a low B below the E.' },
      CHROMATIC,
    ],
  },
  {
    id: 'ukulele', name: 'Ukulele', minFreq: 80, maxFreq: 1400, strings: 'nylon',
    tunings: [
      { id: 'standard', name: 'Standard (G C E A)', notes: ['G4', 'C4', 'E4', 'A4'],
        about: 'Soprano, concert and tenor ukes. The 4th string (G) is tuned high, so it’s higher than the 3rd.' },
      { id: 'lowg', name: 'Low G (G C E A)', notes: ['G3', 'C4', 'E4', 'A4'],
        about: 'The G string an octave lower, for a fuller, deeper sound. Needs a low-G string.' },
      { id: 'dtuning', name: 'D tuning (A D F♯ B)', notes: ['A4', 'D4', 'F#4', 'B4'],
        about: 'Every string a whole step up. The classic older “sweet” ukulele sound.' },
      { id: 'baritone', name: 'Baritone (D G B E)', notes: ['D3', 'G3', 'B3', 'E4'],
        about: 'Baritone ukes. Same as the four highest guitar strings.' },
      CHROMATIC,
    ],
  },
];

export const findInstrument = (id) => INSTRUMENTS.find((i) => i.id === id) || INSTRUMENTS[0];
export const findTuning = (inst, id) => inst.tunings.find((t) => t.id === id) || inst.tunings[0];

/** Guitar tunings, kept for older code and tests. */
export const TUNINGS = INSTRUMENTS[0].tunings;
export const STANDARD = TUNINGS[0];
