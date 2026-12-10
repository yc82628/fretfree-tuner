// Plucked-string synthesis (Karplus-Strong), so "tap to hear" sounds like a guitar string
// instead of a beep.
//
// A burst of noise circulates in a delay line one period long; each pass it is averaged
// (which dulls the high overtones, like a real string) and slightly damped. A first-order
// allpass filter adds the fractional part of the delay, so the pitch is exact rather than
// rounded to a whole sample. That matters for a tuner: the reference must be in tune.

/**
 * @param {number} freq        Hz
 * @param {number} sampleRate  Hz
 * @returns {Float32Array}     mono samples, peak about 0.6
 */
export function karplusStrong(freq, sampleRate, { duration = 4, t60 = 3.5, brightness = 0.55, seed = 7 } = {}) {
  const len = Math.floor(duration * sampleRate);
  const out = new Float32Array(len);

  // Loop delay = N (delay line) + 0.5 (two-point average) + d (allpass) = one period
  const period = sampleRate / freq;
  let N = Math.floor(period - 0.5);
  let d = period - 0.5 - N;
  if (d < 0.1) { N -= 1; d += 1; } // keep the allpass in its well-behaved range
  const C = (1 - d) / (1 + d);

  // Loss per trip round the loop so the note fades by 60 dB after t60 seconds
  const g = Math.pow(10, -3 / (t60 * freq));

  // Excitation: low-passed noise (lower brightness = softer pick attack)
  let s = seed >>> 0 || 1;
  const rand = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const line = new Float32Array(N);
  let lp = 0, mean = 0;
  for (let i = 0; i < N; i++) {
    lp += brightness * (rand() * 2 - 1 - lp);
    line[i] = lp;
    mean += lp;
  }
  mean /= N;
  let peak = 0;
  for (let i = 0; i < N; i++) { line[i] -= mean; peak = Math.max(peak, Math.abs(line[i])); }
  const scale = peak > 0 ? 0.6 / peak : 0;
  for (let i = 0; i < N; i++) line[i] *= scale;

  let idx = 0, prev = 0, apIn = 0, apOut = 0;
  for (let n = 0; n < len; n++) {
    const x = line[idx];
    const avg = g * 0.5 * (x + prev);
    prev = x;
    const ap = C * avg + apIn - C * apOut; // first-order allpass = fractional delay
    apIn = avg;
    apOut = ap;
    line[idx] = ap;
    out[n] = x;
    if (++idx === N) idx = 0;
  }

  // Short fade at the end to avoid a click
  const fade = Math.min(len, Math.floor(0.05 * sampleRate));
  for (let i = 0; i < fade; i++) out[len - 1 - i] *= i / fade;
  return out;
}
