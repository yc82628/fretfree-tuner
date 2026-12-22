# Songwriting helper: blueprint

A second mode in FretFree that helps players find what they're looking for when writing a song,
such as the key they're in or which chords fit, without writing the song for them.

## 1. Principles (the rules every feature must follow)

1. **Suggest, never write.** The helper shows options. Nothing goes into the player's song unless they tap it.
2. **Always explain why.** Every suggestion has a one-line reason ("G pulls you back home to C"), so players
   learn the idea and can choose to break it.
3. **The player can always overrule it.** A detected key can be changed by hand, and every list can be ignored.
4. **No "wrong" notes.** Notes outside the key are called *outside the key* or *surprising*, never mistakes.
5. **Stays on the phone.** No AI service, no account, no network. Nothing is recorded or sent anywhere,
   the same promise the tuner makes.
6. **Instant and offline.** Plain music theory, so it costs nothing to run and works without internet.

## 2. Scope

**Version 1** (first release, about 0.7.0):

- **Key finder:** play a riff or melody, and the app shows the likely key and its scale notes.
- **Chords that fit:** the chords that belong to that key, with guitar shapes.
  Tap one to see 3–4 common next chords, each with a reason.

**Later** (each one a separate release):

- Scale map: a fretboard showing where the key's notes are.
- Capo helper: play a song in an easier shape, or move it to the singer's range.
- Progression notepad: the player enters chords; the app labels them (I–V–vi–IV) and explains, without changing anything.
- Strummed-chord recognition (hard; would be labelled "best guess").
- Optional "Ask about theory" using the player's *own* AI key: off by default, clearly marked as going online.

## 3. How it looks and works (version 1)

```
┌──────────────────────────────┐
│  [ Tuner ]  [ Songwriting ]  │  ← mode switch at the top
├──────────────────────────────┤
│  ● Listening… play a riff    │
│  E  G  A  B  D  E  G  …      │  ← notes appear as you play
│                              │
│  Sounds like  E minor        │  ← result, plus how sure it is
│  or G major (same notes)     │
│  [ Change key ▾ ]  [ Reset ] │  ← the player stays in control
├──────────────────────────────┤
│  Chords in E minor           │
│  Em   F♯dim  G   Am  Bm  C  D │
│  i    ii°   III  iv  v  VI VII│
│                              │
│  Tapped: C                   │
│  [chord shape]               │
│  Often goes to:  D  G  Am    │
│  "D lifts toward G, the      │
│   brighter relative major"   │
└──────────────────────────────┘
```

Flow:

1. The player switches to **Songwriting** and taps **Listen** (the same microphone start as the tuner).
2. Each note they play appears as a chip. Notes are counted by how long they ring, not just how often.
3. After enough notes (at least 5 different notes, or about 8 seconds of playing), the key appears.
   It updates as they keep playing. **Reset** clears it; **Change key** lets them pick any key by hand.
4. Major and its relative minor share the same notes, so the app shows both ("E minor, or G major")
   and lets the player decide which feels like home.
5. The chord row is for the chosen key. Tapping a chord shows its shape and the common next chords.

## 4. Code plan

What already exists and gets reused:

| Existing | Used for |
|---|---|
| Mic start and the `tick()` loop in `app.js` | Same microphone pipeline |
| `detectPitch`, `PitchTracker`, `NoiseGate` (`pitch.js`) | Hearing single notes |
| `notes.js` | Note name ↔ MIDI ↔ frequency |
| `store` in `app.js` (localStorage) | Remembering the last mode and settings, on the phone only |

New files. Each piece of music logic is a pure module with no screen code, so it can be unit-tested:

| New file | What it does |
|---|---|
| `www/js/theory.js` | Scales, chords in a key, Roman numerals, correct ♯/♭ spelling per key, next-chord table with reasons |
| `www/js/keyfinder.js` | Turns played notes into a ranked list of keys with a confidence score |
| `www/js/notetracker.js` | Turns the tracker's frame-by-frame pitch into note events ("E, held 0.4 s") |
| `www/js/chordshapes.js` | Guitar chord fingerings (open and barre shapes) as data |
| `www/js/helper.js` | The Songwriting screen: note chips, key result, key picker, chord row, shape diagram |
| `test/theory.test.mjs`, `test/keyfinder.test.mjs` | Unit tests |

Changes to existing files:

- `app.js`: a `mode` setting ('tuner' or 'helper'). In helper mode, `tick()` passes each pitch reading to
  `notetracker` instead of the tuner display. The tuner code itself stays as it is.
- `index.html` / `style.css`: the mode switch and the helper section, matching the current look.
- `sw.js`: add the new files to the offline cache and bump the cache name.

## 5. How the music logic works

**Turning pitch into notes (`notetracker.js`)**

- Round each reading to the nearest note. Accept a note once it holds steady for about 6 frames (~90 ms),
  so slides and pick noise don't count.
- Record how long each note rings. Long notes say more about the key than quick passing notes.

**Finding the key (`keyfinder.js`)**

- Add up ringing time for each of the 12 note names (octave doesn't matter).
- Compare that against a standard "fingerprint" of how often each note is used in each of the 24 keys
  (12 major, 12 minor), using the Krumhansl–Schmuckler key-finding method.
- The best match is the answer. The gap to the second best is the confidence:
  show "Sounds like…" when clear and "Maybe…" when close.

**Chords that fit (`theory.js`)**

- Build the seven chords of the key from its scale (major: I ii iii IV V vi vii°; minor: i ii° III iv v VI VII,
  plus the common major V in minor).
- Next-chord suggestions come from a small table of common moves with plain-language reasons, for example:
  - V → I: "resolves home"
  - IV → V: "builds tension"
  - vi → IV: "the bittersweet pop move"
- Spell notes correctly for the key: F♯ in G major, B♭ in F major.

**Chord shapes (`chordshapes.js`)**

- Version 1 covers guitar in standard tuning, shown as small SVG chord diagrams.
- In other tunings, the shapes are hidden with a note. Working out shapes for any tuning can come later.
- Bass shows root notes; ukulele gets shapes later. Neither can be tested on a real instrument yet.

## 6. Testing

- **Unit tests (`npm test`):**
  - Known melodies must give the expected key, for example "Twinkle Twinkle" in C → C major,
    and an E minor pentatonic riff → E minor.
  - Every key must spell its chords correctly.
- **Real guitar:** record riffs with `?debug&record` as for the tuner, replay them through the key finder,
  and keep the results as test fixtures.
- **In the browser:** try it in Edge on the PC, then on the phone APK.

## 7. Milestones

| # | Milestone | Visible to players? |
|---|---|---|
| 1 | `theory.js` + tests | No |
| 2 | `notetracker.js` + `keyfinder.js` + tests, including replays of real guitar recordings | No |
| 3 | Mode switch, Listen screen, note chips, key result, Change key / Reset | Yes |
| 4 | Chord row, chord shapes, next-chord suggestions | Yes |
| 5 | Polish, test in Edge, release 0.7.0 | Release |

## 8. Risks

- **Major vs relative minor** use the same notes, so the app can't always know which one is home.
  It shows both and lets the player decide, which also fits principle 3.
- **Short riffs** don't contain enough notes, so the app waits before showing a key and gives a confidence level.
- **Open strings ringing on** can add notes the player didn't mean to play. Weighting by how long each
  note rings, plus the noise gate, should reduce this; real recordings will show how much.
- **`app.js` is already ~880 lines,** so the helper lives in its own modules instead of growing it.

## 9. Decisions for the project owner

- The mode's name: "Songwriting", "Write" or "Helper"?
- Where the switch sits: a top toggle (as sketched) or a tab bar at the bottom?
- Default note names: ♯ or ♭ (the app can choose per key automatically, which is what most theory books do).
