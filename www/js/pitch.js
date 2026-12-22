// Pitch detection using the YIN algorithm
// (de Cheveigné & Kawahara, "YIN, a fundamental frequency estimator for speech and music", 2002).
//
// YIN works in the time domain: it asks "how much does the signal differ from a copy of
// itself shifted by `tau` samples?" The shift where the difference dips first is the period.
// Guitars are rich in overtones, and YIN's "first dip" rule avoids the octave errors that
// plain FFT-peak methods make on low strings.

/**
 * @param {Float32Array} buf        mono audio samples
 * @param {number}       sampleRate e.g. 44100 or 48000
 * @param {object}       [opts]
 * @returns {{freq:number, clarity:number, rms:number} | null}  null when no clear pitch
 */
export function detectPitch(buf, sampleRate, opts = {}) {
  const {
    minFreq = 50,      // a bit below B1 (61.7 Hz) so drop-B tunings still work
    maxFreq = 1400,
    threshold = 0.15,  // lower = stricter about what counts as a pitch
    rmsGate = 0.008,   // ignore near-silence
    maxWindow = 2048,
  } = opts;

  // 1. Loudness gate
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  const rms = Math.sqrt(sum / buf.length);
  if (rms < rmsGate) return null;

  const tauMin = Math.max(2, Math.floor(sampleRate / maxFreq));
  const tauMax = Math.min(Math.ceil(sampleRate / minFreq), Math.floor(buf.length / 2) - 1);
  const W = Math.min(maxWindow, buf.length - tauMax - 2);
  if (W <= tauMin) return null;

  // 2-3. Difference function d(tau) and its cumulative mean normalized form d'(tau).
  // Filled in only as far as step 4 needs: once the dip is found, longer shifts can't change
  // the answer. High notes stop early, which keeps the wide bass range affordable on phones.
  const dn = new Float32Array(tauMax + 2);
  dn[0] = 1;
  let running = 0, filled = 0;
  const fill = (upTo) => {
    while (filled < upTo) {
      const t = ++filled;
      let s = 0;
      for (let j = 0; j < W; j++) {
        const diff = buf[j] - buf[j + t];
        s += diff * diff;
      }
      running += s;
      dn[t] = running === 0 ? 1 : (s * t) / running;
    }
  };

  // 4. Absolute threshold: first dip below threshold, then walk down to its local minimum
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    fill(t + 1);
    if (dn[t] < threshold) {
      while (t + 1 <= tauMax && dn[t + 1] < dn[t]) { t++; fill(t + 1); }
      tau = t;
      break;
    }
  }
  if (tau === -1) return null; // no periodic signal (noise, or chord too messy)

  // 5. Parabolic interpolation for sub-sample accuracy (sub-cent precision)
  const x0 = dn[tau - 1], x1 = dn[tau], x2 = dn[tau + 1];
  const denom = x0 + x2 - 2 * x1;
  const shift = denom !== 0 ? (0.5 * (x0 - x2)) / denom : 0;
  const period = tau + Math.max(-1, Math.min(1, shift));

  return { freq: sampleRate / period, clarity: 1 - x1, rms };
}

/**
 * Loudness gate that follows the room's background noise. A fixed gate cut quiet notes off early
 * (a gently plucked high E on a laptop mic is well under 0.008 RMS within a second), so the gate
 * sits a few times above the quietest recent level instead: low in a quiet room, never stricter
 * than `max` (the old fixed gate) in a noisy one.
 */
export class NoiseGate {
  constructor({ min = 0.002, max = 0.008, factor = 3, risePerSec = 0.03 } = {}) {
    Object.assign(this, { min, max, factor, risePerSec });
    this.floor = null;
    this.lastT = 0;
  }

  /** Feed one frame's loudness (ms timestamps); returns the gate to use for it. */
  update(rms, t) {
    const dt = this.lastT ? Math.max(0, t - this.lastT) : 0;
    this.lastT = t;
    if (rms >= 1e-4) {                         // skip digital silence while the mic starts up
      if (this.floor === null || rms < this.floor) this.floor = rms;   // follows quiet moments at once
      else this.floor *= Math.pow(1 + this.risePerSec, dt / 1000);      // creeps up slowly, so strings ringing on don't raise it
    }
    return this.level;
  }

  get level() {
    return this.floor === null ? this.max : Math.min(this.max, Math.max(this.min, this.factor * this.floor));
  }
}

/** Median of a small array (used to steady the reading). */
export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Average every `factor` samples (a simple low-pass + downsample), e.g. 96 kHz -> 48 kHz.
 * Keeps the analysis window the same length in time on every device.
 */
export function downsample(input, factor, out = new Float32Array(Math.floor(input.length / factor))) {
  if (factor === 1) { out.set(input.subarray(0, out.length)); return out; }
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    const base = i * factor;
    for (let k = 0; k < factor; k++) s += input[base + k];
    out[i] = s / factor;
  }
  return out;
}

/**
 * Turns frame-by-frame detections into a steady reading.
 *
 * Real-guitar testing showed that as a low string fades, laptop and phone mics lose the
 * fundamental before the 2nd harmonic, so raw detection flips an octave up mid-note.
 * A string can't jump an octave without being plucked again, so the tracker remembers the
 * octave heard at the pluck and folds later octave jumps back, until it hears a new pluck.
 */
export class PitchTracker {
  constructor({ historySize = 7, octaveTolerance = 80, onsetRatio = 1.6, envHalfLifeMs = 250, minOnsetRms = 0.01, anchorClarity = 0.95, lowerFrames = 3 } = {}) {
    Object.assign(this, { historySize, octaveTolerance, onsetRatio, envHalfLifeMs, minOnsetRms, anchorClarity, lowerFrames });
    this.env = 0;
    this.lastT = 0;
    this.onset = false;          // true on the frame a new pluck was heard (for the note tracker)
    this.reset();
  }

  reset() {
    this.history = [];
    this.anchor = null;
    this.anchorClarityHeard = 0; // best clarity among the readings that set the anchor
    this.lowerRun = 0;           // consecutive clean readings an octave below the anchor
  }

  /**
   * @param {number|null} freq  raw detection for this frame (null = no pitch)
   * @param {number}      rms   frame loudness
   * @param {number}      t     time in ms
   * @param {number}      [clarity=1]  detectPitch's clarity (1 = perfectly periodic)
   * @returns {number|null}     smoothed frequency, or null if nothing to show this frame
   */
  update(freq, rms, t, clarity = 1) {
    // Peak-following loudness envelope: a new pluck rises well above the decaying envelope
    const dt = this.lastT ? Math.max(0, t - this.lastT) : 0;
    this.lastT = t;
    const decayed = this.env * Math.pow(0.5, dt / this.envHalfLifeMs);
    this.onset = rms > this.minOnsetRms && rms > decayed * this.onsetRatio;     // new pluck?
    if (this.onset) this.reset();
    this.env = Math.max(rms, decayed);

    if (!freq) return null;

    // Pick noise right at the attack gives a few low-clarity, wrong-octave readings.
    // Only a clean reading may set the octave; until then, show nothing.
    const confident = clarity >= this.anchorClarity;
    let folded = false;
    if (this.anchor) {
      const c = 1200 * Math.log2(freq / this.anchor);
      const below = Math.abs(c + 1200) < this.octaveTolerance;
      // A hard pluck can make the 2nd harmonic dominate the attack, so the anchor lands an
      // octave too high (seen on a real A string: 220 Hz for 0.3 s, then a very clean 110 Hz).
      // YIN errs upward, not downward, so readings an octave below that are cleaner than
      // whatever set the anchor are the true pitch: move the anchor down to them.
      this.lowerRun = below && clarity > this.anchorClarityHeard && clarity >= 0.97 ? this.lowerRun + 1 : 0;
      if (this.lowerRun >= this.lowerFrames) {
        this.anchor /= 2;
        this.history = this.history.map((h) => h / 2);
        this.anchorClarityHeard = clarity;
        this.lowerRun = 0;
      } else if (Math.abs(c - 1200) < this.octaveTolerance) { freq /= 2; folded = true; } // jumped an octave up
      else if (below) { freq *= 2; folded = true; }                                       // jumped an octave down
    } else if (!confident) {
      return null;
    }
    this.history.push(freq);
    if (this.history.length > this.historySize) this.history.shift();
    const m = median(this.history);
    if (confident && this.history.length >= 3) {
      this.anchor = m;
      if (!folded) this.anchorClarityHeard = Math.max(this.anchorClarityHeard, clarity);
    }
    return m;
  }
}
