// Follows one line of sound: how high it is, how surely, how loud, and how its colour changes. Knows no notes and no browser.
import { RATE, transform } from "./meter.ts";

/** Steps of 10 ms for the pitch, and of 5 ms for all else. */
export const PITCH_STEP = 480, FINE_STEP = 240;
const SIZE = 1024, FIRST = 150, WIDER = 1.26;
/** Bands of the colour: a third octave each, from 150 Hz to about 15 kHz. */
export const COLOURS = 20;
/** The first band that counts as high: from about 4.8 kHz. */
export const HIGH = 15;
/** What must be there around a stretch to follow it. */
export const MARGIN = 4096;
/** The lowest and the highest pitch that are looked for. */
const LOWEST = 60, HIGHEST = 1200;
/** How far a wave may differ from itself one period later, and be a tone all the same. */
export const TONE = 0.2;

export interface Voice {
  /** Hertz. `differs`: 0 for a pure repetition, about 1 for noise or silence. */
  hz: Float32Array<ArrayBuffer>; differs: Float32Array<ArrayBuffer>;
  /** Decibels of a sine of level 1 is -3. */
  level: Float32Array<ArrayBuffer>;
  /** Natural logarithms of the power, `COLOURS` for each step. */
  colour: Float32Array<ArrayBuffer>;
}

const LESS = 4, TAPS = 63, low = Float64Array.from({ length: TAPS }, (_, i) => { const t = i - (TAPS - 1) / 2; return (t ? Math.sin(Math.PI * t / LESS * 0.5) / (Math.PI * t) : 0.5 / LESS) * (0.54 + 0.46 * Math.cos(2 * Math.PI * t / TAPS)); });
/** A quarter of the samples. Overtones above 3 kHz tell nothing about the pitch. */
function thin(x: Float32Array) {
  const y = new Float32Array(Math.floor(x.length / LESS));
  for (let i = 0; i < y.length; i++) { let sum = 0; for (let k = 0, at = i * LESS - (TAPS - 1) / 2; k < TAPS; k++, at++) if (at >= 0 && at < x.length) sum += x[at] * low[k]; y[i] = sum; }
  return y;
}
const SLOW = RATE / LESS, LONG = Math.ceil(SLOW / LOWEST), SHORT = Math.floor(SLOW / HIGHEST), WINDOW = 360, dips = new Float64Array(LONG + 2);
const top = (a: number, b: number, c: number) => { const bend = a - 2 * b + c; return bend > 0 ? Math.max(-1, Math.min(1, (a - c) / (2 * bend))) : 0; };
/** The way of YIN: the shortest shift by which the wave is nearly itself. The full sound then tells the exact one. */
function pitchAt(x: Float32Array, slow: Float32Array, at: number): [hz: number, differs: number] {
  const from = Math.round(at / LESS) - ((WINDOW + LONG) >> 1);
  if (from < 0 || from + WINDOW + LONG + 1 >= slow.length) return [0, 1];
  let sum = 0, best = 0;
  for (let t = 1; t <= LONG + 1; t++) { let d = 0; for (let i = from; i < from + WINDOW; i++) { const v = slow[i] - slow[i + t]; d += v * v; } sum += d; dips[t] = sum > 1e-9 ? d * t / sum : 1; }
  let least = 1;
  // Between two shifts the wave of a high note fits better than at either.
  const depth = (t: number) => { const [a, b, c] = [dips[t - 1], dips[t], dips[t + 1]], u = top(a, b, c); return Math.max(0, b - (a - c) * u / 4); };
  for (let t = SHORT; t <= LONG; t++) if (dips[t] <= dips[t - 1] && dips[t] <= dips[t + 1]) least = Math.min(least, depth(t));
  // A longer shift by whole periods fits as well, or slightly better by chance. Two voices that beat hide the shortest one a little.
  for (let t = SHORT; t <= LONG; t++) if (dips[t] <= dips[t - 1] && dips[t] <= dips[t + 1] && depth(t) < Math.min(least + 0.1, 0.5)) { best = t; break; }
  if (!best) return [0, 1];
  const about = (best + top(dips[best - 1], dips[best], dips[best + 1])) * LESS, a = Math.round(about) - LESS, start = from * LESS, long = WINDOW * LESS, near = new Float64Array(2 * LESS + 1);
  for (let k = 0; k < near.length; k++) { let d = 0; for (let i = start; i < start + long; i++) { const v = x[i] - x[i + a + k]; d += v * v; } near[k] = d; }
  let k = 1;
  for (let i = 2; i < near.length - 1; i++) if (near[i] < near[k]) k = i;
  return [RATE / (a + k + top(near[k - 1], near[k], near[k + 1])), Math.min(1, depth(best))];
}

let spectrum: ReturnType<typeof transform> | undefined;
const bandOf = Int8Array.from({ length: SIZE / 2 }, (_, k) => { const b = Math.floor(Math.log(Math.max(1, k * RATE / SIZE) / FIRST) / Math.log(WIDER)); return b < 0 || b >= COLOURS ? -1 : b; });
/** `x` has `MARGIN` samples before and after the stretch of `long` samples. */
export function follow(x: Float32Array, long: number): Voice {
  spectrum ??= transform(SIZE);
  const slow = thin(x), n = Math.ceil(long / PITCH_STEP), m = Math.ceil(long / FINE_STEP), out: Voice = { hz: new Float32Array(n), differs: new Float32Array(n), level: new Float32Array(m), colour: new Float32Array(m * COLOURS) }, bands = new Float64Array(COLOURS);
  for (let i = 0; i < m; i++) {
    let all = 0;
    bands.fill(0);
    spectrum(x, x, MARGIN + i * FINE_STEP - SIZE / 2, (k, p) => { all += p; if (bandOf[k] >= 0) bands[bandOf[k]] += p; });
    out.level[i] = 10 * Math.log10(all + 1e-12);
    // What is below -80 dB is all the same silence.
    for (let b = 0; b < COLOURS; b++) out.colour[i * COLOURS + b] = Math.log(bands[b] + 1e-8);
  }
  for (let i = 0; i < n; i++) [out.hz[i], out.differs[i]] = out.level[2 * i] < -70 ? [0, 1] : pitchAt(x, slow, MARGIN + i * PITCH_STEP);
  return out;
}
