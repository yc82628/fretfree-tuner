# FretFree Tuner

A free, open-source guitar tuner. No ads, no accounts, no subscriptions.

**[▶ Try it in your browser](https://yc82628.github.io/fretfree-tuner/)** · **[⬇ Download the Android app](https://github.com/yc82628/fretfree-tuner/releases/latest)**

- **Live tuning** from your microphone, with a needle, cents readout, and plain-English hints ("Too low — tighten ↑")
- **12 tunings**: Standard, Drop D, Half step down, D Standard, Drop C♯, Drop C, Drop B, Open G, Open D, Open E, DADGAD, and Chromatic
- **Hear any string**: tap a string to hear what it *should* sound like (a synthesized plucked string, accurate to within 2 cents)
- **Hear the whole tuning**: plays every string low to high, then strums them
- Shows exactly what changed from standard (e.g. *Drop D: 6th string E2 → D2, a whole step down*)
- Auto-detects which string you're playing, or lock it to one string
- Adjustable reference pitch (A4 = 420–460 Hz)
- Works offline once loaded, and can be installed to the home screen

## Download (Android)

Grab the latest `FretFree-x.y.z.apk` from the [Releases page](https://github.com/yc82628/fretfree-tuner/releases/latest), open it on your phone, and allow
"install from unknown sources" when Android asks. Needs Android 8.0 or newer. The app asks for
microphone access the first time you tap **Start tuner**. Audio is analysed on the phone and is
never recorded or sent anywhere.

## Run it on your computer

Needs [Node.js](https://nodejs.org) 24+.

```sh
npm install
npm start      # http://localhost:5173
npm test       # pitch-detection and reference-tone accuracy tests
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
| `www/js/pitch.js` | **YIN pitch detection.** Compares the signal with time-shifted copies of itself. The first shift where they match is the period. Avoids the octave errors that plain FFT peak-picking makes on low guitar strings. |
| `www/js/synth.js` | **Karplus-Strong plucked-string synthesis** with an allpass filter for fractional-sample delay, so reference tones are in tune rather than rounded to the nearest sample. |
| `www/js/tunings.js` | Tuning definitions, 6th string (thickest) to 1st (thinnest). Add your own here. |
| `www/js/notes.js` | Note name ↔ MIDI number ↔ frequency math. |
| `www/js/app.js` | UI, microphone, and the detection loop. |

For developers: open `http://localhost:5173/?debug` and run `tunerDebug.tone(82.41)` in the console to feed in a test tone instead of the mic.

## Roadmap

- [x] Android APK, built by GitHub Actions
- [x] Web version on GitHub Pages (try it without installing)
- [ ] Bass, ukulele, and custom tunings

## License

MIT
