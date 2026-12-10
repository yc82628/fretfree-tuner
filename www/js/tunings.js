// Tunings are listed from the 6th string (thickest, lowest) to the 1st string (thinnest, highest).

export const TUNINGS = [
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
  { id: 'chromatic', name: 'Chromatic (any note)', notes: [], chromatic: true,
    about: 'Shows whatever note you play. Use for other instruments or custom tunings.' },
];

export const STANDARD = TUNINGS[0];
