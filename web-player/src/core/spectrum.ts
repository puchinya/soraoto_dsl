// How strong each pitch of a sound is.

/** Samples that one picture is made of, 170 ms at 48 kHz: enough to tell low pitches apart. */
const SIZE = 8192;
/** Points of the picture, evenly from 20 Hz to 20 kHz on a scale of pitches. */
export const POINTS = 240;
/** What stands for silence, in dB. */
export const SILENT = -120;
/** The place of a frequency from 0 to 1. */
export const placeOf = (hz: number) => Math.log(hz / 20) / Math.log(1000);
const hzOf = (place: number) => 20 * 1000 ** place;

/** Hann, so that a loud tone does not cover the quiet ones far from it. The sum is 1/2 for each sample. */
const window = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / SIZE));
const turns = Float64Array.from({ length: SIZE / 2 }, (_, i) => Math.cos(2 * Math.PI * i / SIZE)), sines = Float64Array.from({ length: SIZE / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / SIZE));
const BITS = Math.log2(SIZE), mirrored = Uint16Array.from({ length: SIZE }, (_, i) => { let r = 0; for (let b = 0; b < BITS; b++) r |= ((i >> b) & 1) << (BITS - 1 - b); return r; });

function transform(re: Float64Array, im: Float64Array) {
  for (let half = 1; half < SIZE; half *= 2) {
    const step = SIZE / 2 / half;
    for (let from = 0; from < SIZE; from += 2 * half) for (let k = 0; k < half; k++) {
      const a = from + k, b = a + half, c = turns[k * step], s = sines[k * step], x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
}
const re = new Float64Array(SIZE), im = new Float64Array(SIZE), power = new Float64Array(SIZE / 2);

/**
 * The level at each point in dB. A sine of full scale on both sides is 0 dB at its frequency.
 * `sound` has blocks of 128 left and 128 right samples, as the engine keeps them. The sides count on their own, so what
 * is opposite on them does not vanish.
 */
export function spectrumOf(sound: Float32Array, sampleRate: number): Float32Array {
  // One transform for both sides: the left one is the real part, and the right one the imaginary part.
  for (let i = 0; i < SIZE; i++) { const at = (i >> 7) * 256 + (i & 127), to = mirrored[i]; re[to] = sound[at] * window[i]; im[to] = sound[at + 128] * window[i]; }
  transform(re, im);
  const scale = (4 / SIZE) ** 2 / 4;
  for (let k = 1; k < SIZE / 2; k++) power[k] = (re[k] ** 2 + im[k] ** 2 + re[SIZE - k] ** 2 + im[SIZE - k] ** 2) * scale;
  const db = (p: number) => Math.max(SILENT, 10 * Math.log10(p + 1e-30)), bin = SIZE / sampleRate, out = new Float32Array(POINTS);
  for (let i = 0; i < POINTS; i++) {
    const low = hzOf((i - 0.5) / (POINTS - 1)) * bin, high = hzOf((i + 0.5) / (POINTS - 1)) * bin, first = Math.ceil(low), last = Math.min(Math.floor(high), SIZE / 2 - 1);
    // Between the bins at the low end the line goes straight. Where a point has several, the strongest counts.
    const middle = Math.min((low + high) / 2, SIZE / 2 - 1), k = Math.min(Math.floor(middle), SIZE / 2 - 2), part = middle - k;
    let level = db(power[k]) * (1 - part) + db(power[k + 1]) * part;
    for (let b = first; b <= last; b++) level = Math.max(level, db(power[b]));
    out[i] = level;
  }
  // A tone between two bins is higher than both. A parabola through the bins around it finds its place and its level.
  for (let k = 2; k < SIZE / 2 - 1; k++) {
    if (power[k] < power[k - 1] || power[k] <= power[k + 1]) continue;
    const a = db(power[k - 1]), b = db(power[k]), c = db(power[k + 1]), off = b > SILENT ? (a - c) / (2 * (a - 2 * b + c)) : 0, i = Math.round(placeOf((k + off) / bin) * (POINTS - 1));
    if (i >= 0 && i < POINTS) out[i] = Math.max(out[i], b - (a - c) * off / 4);
  }
  return out;
}
