# FretFree Tuner

A free, open-source tuner for guitar, bass and ukulele. No ads, no accounts, no subscriptions.

**[▶ Try it in your browser](https://yc82628.github.io/fretfree-tuner/)** · **[⬇ Download the Android app](https://github.com/yc82628/fretfree-tuner/releases/latest)** · **[📖 How it works](https://yuchuan.vercel.app/fretfree-tuner.html)**

> **Looking for the APK?** It isn't in the code files above. It's on the **[Releases](https://github.com/yc82628/fretfree-tuner/releases/latest)** page: on a computer, find *Releases* in the right-hand sidebar; on a phone, scroll down past the file list. Tap the newest version, then tap `FretFree-x.y.z.apk` under *Assets*. You don't need a GitHub account or any code. See [Download (Android)](#download-android) for the full install steps.

- **Tunes from your instrument's real sound**: it hears even quiet notes on a laptop mic. A headstock view (its own for guitar, bass and ukulele) lights up the string you're playing, a needle meter shows how far flat or sharp you are, and the circle around the note turns red, amber or green with plain-English hints ("Too low — tighten ↑")
- **Satisfying finish**: hold a string in tune and a green outline draws around the circle, a bright chime plays, and that string gets a green outline on the headstock (the chime can be turned off in Settings)
- **Songwriting helper** (new, beta): strum some chords or play a riff and see the notes, the likely key, and the chords that fit it, with finger shapes for guitar and ideas for where to go next. It suggests, you decide: change the key by hand any time. Hearing chords is new: some chords can come out with a missing note, so letting each one ring helps
- **Guitar**: Standard, Drop D, Half step down, D Standard, Drop C♯, Drop C, Drop B, Open G, Open D, Open E, DADGAD
- **Bass**: Standard (E A D G), Drop D, Half step down, D Standard, BEAD, and 5-string (low B)
- **Ukulele**: Standard re-entrant G C E A, Low G, D tuning, and Baritone (D G B E)
- **Chromatic** mode for any other instrument
- Shows exactly what changed from standard (e.g. *Drop D: 6th string E → D, a whole step down*)
- Auto-detects which string you're playing, or tap a peg to lock onto one string
- Holds the right octave on low strings, even through laptop and phone mics (tested on a real guitar)
- Adjustable reference pitch (A4 = 420–460 Hz)
- Works offline once loaded, and can be installed to the home screen

## Download (Android)

Free, no Play Store account needed. Works on Android 8.0 or newer.

The APK is published on GitHub's **Releases** page, not with the code files. It's a normal download:
you don't need a GitHub account, and you don't have to run or build anything.

1. **Download.** On your phone, open the [latest release](https://github.com/yc82628/fretfree-tuner/releases/latest)
   (or, on the main repository page, scroll down to **Releases** and tap the version marked *Latest*).
   Scroll to *Assets* and tap `FretFree-x.y.z.apk`. If your browser says the file might be harmful,
   tap **Download anyway**. Browsers say this about every app that doesn't come from the Play Store.
2. **Open it.** Tap the download when it finishes, or find it in your **Files** app under *Downloads*.
3. **Allow the install.** The first time, Android asks whether to allow installing apps from your browser
   or Files app. Tap **Settings**, turn on **Allow from this source**, then go back.
4. **Install.** Tap **Install**. If Google Play Protect warns that it doesn't recognise the app, tap
   **More details** → **Install anyway**. It warns about any app that isn't in the Play Store.
5. **Tune.** Open FretFree, tap **Start tuner**, and allow microphone access.

**Updating:** download the new APK and install it the same way. It installs over the old version
and keeps your settings.

**Privacy:** the sound is analysed on your phone. Nothing is recorded or sent anywhere, and the app
has no ads, accounts or tracking. All the code is in this repository, and the APK is built from it by
[GitHub Actions](.github/workflows/android.yml).

No Android? [Use the web version](https://yc82628.github.io/fretfree-tuner/) in any modern browser.
On iPhone, open it in Safari and choose **Share → Add to Home Screen**.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 24+.

```sh
npm install
npm start      # http://localhost:5173
npm test       # pitch-detection tests, including readings from a real guitar
```

The microphone only works over `https://` or on `localhost` (a browser security rule).

## How the APK gets built

The web app in `www/` is wrapped into a native Android app with [Capacitor](https://capacitorjs.com).
[GitHub Actions](.github/workflows/android.yml) builds it on every push, so no Android Studio is needed:

- **Push to `main`**: the APK is attached to the run (Actions tab → the run → *Artifacts*).
- **Push a version tag** (`git tag v0.2.0 && git push --tags`): also publishes a GitHub Release with the APK.

Release builds are signed with a key stored in three repository secrets: `ANDROID_KEYSTORE_BASE64`,
`ANDROID_KEYSTORE_PASSWORD` and `ANDROID_KEY_ALIAS`. A stable key lets new versions install over old
ones. Without the secrets (for example on a fork) the workflow builds a debug APK instead.

After changing anything in `www/`, run `npm run sync` to copy it into the Android project if you also
build locally in Android Studio.

## How it works

| File | What it does |
|---|---|
| `www/js/pitch.js` | **YIN pitch detection.** Compares the signal with time-shifted copies of itself. The first shift where they match is the period. Then `PitchTracker` keeps the octave heard at the pluck, so a fading low string never jumps an octave. |
| `www/js/tunings.js` | Instruments and their tunings, in string order, plus each instrument's pitch range. Add your own here. |
| `www/js/notes.js` | Note name ↔ MIDI number ↔ frequency math. |
| `www/js/chroma.js`, `keyfinder.js`, `theory.js`, `songlistener.js` | The songwriting helper: hears whole chords, works out the key. The plan is in [docs/songwriting-helper.md](docs/songwriting-helper.md). |
| `www/js/songwriting.js`, `chordpanel.js`, `chordshapes.js` | The Songwriting screen, its chord panel and the guitar finger shapes. |
| `www/js/app.js` | UI, microphone, and the detection loop. |

For developers: open `http://localhost:5173/?debug` and run `tunerDebug.tone(82.41)` in the console to feed in a test tone instead of the mic.

## Roadmap

- [x] Android APK, built by GitHub Actions
- [x] Web version on GitHub Pages (try it without installing)
- [x] Bass and ukulele
- [x] Songwriting helper: find the key, chords that fit, finger shapes
- [ ] Custom tunings

## License

MIT
