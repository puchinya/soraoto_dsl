// Measures a stereo sound while it comes, into tables that can be added up later for any bars. Knows no browser.
import { weights } from "../../../../engine/host/loudness.ts";

export const RATE = 48000;
/** Samples of one step of the fine tables: 10 ms. */
export const STEP = 480;
/** Third octaves from 20 Hz to 20 kHz. */
export const THIRDS = Array.from({ length: 31 }, (_, i) => 1000 * 10 ** ((i - 17) / 10));
/** The wide bands of the answers, by their upper edge. */
export const BANDS = [["sub", 60], ["low", 250], ["low_mid", 500], ["mid", 2000], ["high_mid", 6000], ["air", Infinity]] as const;
export type Band = (typeof BANDS)[number][0];
/** Above this, the two sides of the lowest sounds need not be the same. */
const DEEP = 120;

/** All values are sums, so that bars can be added. A bar is `at[i]` to `at[i + 1]`, and the last one is what sounds after the song. */
export interface Table {
  frames: number;
  /** Power behind the filter of the ear, both channels together, for each step. */
  ear: Float32Array;
  /** Plain power, both channels together, and the highest sample, for each step. */
  power: Float32Array; top: Float32Array;
  /** The largest jump from one sample to the next, for each step. */
  jump: Float32Array;
  /** For each bar: 31 third octaves, then the 6 wide bands. Power of left, right, and of what they have in common. */
  left: Float64Array; right: Float64Array; both: Float64Array;
  /** The same below 120 Hz, one value for each bar. */
  deepLeft: Float64Array; deepRight: Float64Array; deepBoth: Float64Array;
  /** For each bar: sums of the squares and of the product, samples above full scale, sums of the samples. */
  ll: Float64Array; rr: Float64Array; lr: Float64Array; over: Uint32Array; sumLeft: Float64Array; sumRight: Float64Array;
  /** The highest value between the samples for each bar, or none where nobody asks for it. */
  peak?: Float32Array;
}
export const WIDTH = THIRDS.length + BANDS.length;

const SIZE = 4096, HOP = SIZE / 2, HALF = SIZE / 2;
/** One transform of two real signals, as the two parts of a complex one. */
export function transform(size: number) {
  const bits = Math.log2(size), turn = new Uint32Array(size), cos = new Float64Array(size / 2), sin = new Float64Array(size / 2), hann = new Float64Array(size);
  for (let i = 0; i < size; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i >> b & 1) r |= 1 << (bits - 1 - b); turn[i] = r; hann[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size); }
  for (let i = 0; i < size / 2; i++) { cos[i] = Math.cos(2 * Math.PI * i / size); sin[i] = -Math.sin(2 * Math.PI * i / size); }
  const re = new Float64Array(size), im = new Float64Array(size);
  /** `each` gets the power of left and right and their product for each frequency, so that a sine of level 1 has the power 0.5 all in all. */
  return (left: Float32Array, right: Float32Array, from: number, each: (bin: number, l: number, r: number, both: number) => void) => {
    for (let i = 0; i < size; i++) { const w = hann[i]; re[turn[i]] = left[from + i] * w; im[turn[i]] = right[from + i] * w; }
    for (let s = 2; s <= size; s *= 2) {
      const h = s / 2, k = size / s;
      for (let i = 0; i < size; i += s) for (let j = 0; j < h; j++) {
        const c = cos[j * k], d = sin[j * k], a = i + j, b = a + h, x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
      }
    }
    // The window keeps 3/8 of the power, and half of the frequencies are the mirror of the others.
    const scale = 2 / (size * size * 0.375);
    for (let k = 1; k < size / 2; k++) {
      const a = re[k], b = im[k], c = re[size - k], d = im[size - k], lr = (a + c) / 2, li = (b - d) / 2, rr = (b + d) / 2, ri = (c - a) / 2;
      each(k, (lr * lr + li * li) * scale, (rr * rr + ri * ri) * scale, (lr * rr + li * ri) * scale);
    }
  };
}
const spectrum = transform(SIZE), thirdOf = new Uint8Array(HALF), wideOf = new Uint8Array(HALF);
for (let k = 1; k < HALF; k++) { const hz = k * RATE / SIZE; thirdOf[k] = Math.max(0, Math.min(30, Math.round(10 * Math.log10(hz / 1000)) + 17)); wideOf[k] = THIRDS.length + BANDS.findIndex(([, edge]) => hz < edge); }

/** Four times the samples, after BS.1770: 12 taps for each of the 3 places between two samples. */
const TAPS = 12, BETWEEN = [1, 2, 3].map((p) => {
  const h = Array.from({ length: TAPS }, (_, i) => { const x = i - TAPS / 2 + 1 - p / 4, w = 0.5 + 0.5 * Math.cos(Math.PI * x / (TAPS / 2 + 0.5)); return (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; }), sum = h.reduce((a, b) => a + b, 0);
  return Float64Array.from(h, (v) => v / sum);
});

export class Meter {
  #at: number[]; #table: Table; #n = 0; #bar = 0;
  /** The filters of both channels: two stages with two past inputs and outputs. */
  #filter = new Float64Array(16);
  #coefs = weights(RATE).flat();
  #last = [0, 0];
  /** What the next transform needs, and what lies before the next sample for the true peak. */
  #held = [new Float32Array(SIZE + 65536), new Float32Array(SIZE + 65536)]; #have = 0; #first = 0;
  #windows: Float64Array;
  #past = [new Float32Array(TAPS), new Float32Array(TAPS)];
  /** `at`: where the bars begin, and the end of the last one. What comes later belongs to a last part of its own. */
  constructor(at: readonly number[], frames: number, between = false) {
    const bars = at.length, steps = Math.ceil(frames / STEP), f = () => new Float64Array(bars);
    this.#at = [...at, Infinity];
    this.#windows = f();
    this.#table = {
      frames, ear: new Float32Array(steps), power: new Float32Array(steps), top: new Float32Array(steps), jump: new Float32Array(steps),
      left: new Float64Array(bars * WIDTH), right: new Float64Array(bars * WIDTH), both: new Float64Array(bars * WIDTH), deepLeft: f(), deepRight: f(), deepBoth: f(),
      ll: f(), rr: f(), lr: f(), over: new Uint32Array(bars), sumLeft: f(), sumRight: f(), ...(between && { peak: new Float32Array(bars) }),
    };
  }
  #barAt(n: number, from: number) { while (n >= this.#at[from + 1]) from++; return from; }

  write(left: Float32Array, right: Float32Array) {
    const t = this.#table, count = Math.min(left.length, t.frames - this.#n), start = this.#n, x = [left, right], c = this.#coefs, f = this.#filter;
    if (count <= 0) return;
    for (let i = 0; i < count; i++) {
      const n = start + i, step = n / STEP | 0;
      if (n >= this.#at[this.#bar + 1]) this.#bar = this.#barAt(n, this.#bar);
      const b = this.#bar, l = left[i], r = right[i];
      t.ll[b] += l * l; t.rr[b] += r * r; t.lr[b] += l * r; t.sumLeft[b] += l; t.sumRight[b] += r;
      t.power[step] += l * l + r * r;
      let ear = 0;
      for (let k = 0; k < 2; k++) {
        const v = k ? r : l, size = Math.abs(v), o = k * 8;
        if (size > t.top[step]) t.top[step] = size;
        if (size > 1) t.over[b]++;
        const jump = Math.abs(v - this.#last[k]);
        if (jump > t.jump[step] && n) t.jump[step] = jump;
        this.#last[k] = v;
        const y = c[0] * v + c[1] * f[o] + c[2] * f[o + 1] - c[3] * f[o + 2] - c[4] * f[o + 3];
        f[o + 1] = f[o]; f[o] = v; f[o + 3] = f[o + 2]; f[o + 2] = y;
        const z = c[5] * y + c[6] * f[o + 4] + c[7] * f[o + 5] - c[8] * f[o + 6] - c[9] * f[o + 7];
        f[o + 5] = f[o + 4]; f[o + 4] = y; f[o + 7] = f[o + 6]; f[o + 6] = z;
        ear += z * z;
      }
      t.ear[step] += ear;
    }
    if (t.peak) this.#between(x, count, start);
    this.#n += count;
    this.#spectra(x, count);
  }
  #between(x: Float32Array[], count: number, start: number) {
    const peak = this.#table.peak!, before = TAPS / 2;
    x.forEach((data, k) => {
      const all = new Float32Array(TAPS + count);
      all.set(this.#past[k]); all.set(data.subarray(0, count), TAPS);
      this.#past[k] = all.slice(count);
      let bar = 0;
      for (let i = 0; i < count; i++) {
        // The value lies between the samples `i + before - 1` and the next one. It may be a little late for a bar line, which nobody can hear.
        let top = Math.abs(all[i + before]);
        for (const h of BETWEEN) { let v = 0; for (let j = 0; j < TAPS; j++) v += all[i + j + 1] * h[j]; v = Math.abs(v); if (v > top) top = v; }
        bar = this.#barAt(Math.max(0, start + i - before), bar);
        if (top > peak[bar]) peak[bar] = top;
      }
    });
  }
  #spectra(x: Float32Array[], count: number) {
    for (let taken = 0; taken < count;) {
      const n = Math.min(count - taken, this.#held[0].length - this.#have);
      x.forEach((d, k) => this.#held[k].set(d.subarray(taken, taken + n), this.#have));
      taken += n; this.#have += n;
      let from = 0;
      for (; from + SIZE <= this.#have; from += HOP) this.#window(from);
      if (from) { this.#held.forEach((h) => h.copyWithin(0, from, this.#have)); this.#have -= from; this.#first += from; }
    }
  }
  #window(from: number) {
    const t = this.#table, middle = this.#first + from + HALF, bar = this.#barAt(middle, 0), o = bar * WIDTH;
    this.#windows[bar]++;
    spectrum(this.#held[0], this.#held[1], from, (k, l, r, both) => {
      const third = o + thirdOf[k], wide = o + wideOf[k];
      t.left[third] += l; t.right[third] += r; t.both[third] += both; t.left[wide] += l; t.right[wide] += r; t.both[wide] += both;
      if (k * RATE / SIZE < DEEP) { t.deepLeft[bar] += l; t.deepRight[bar] += r; t.deepBoth[bar] += both; }
    });
  }
  /** The table. The bands become sums over samples, like all the rest. */
  end(): Table {
    // What is left is shorter than a window.
    if (this.#have > (this.#first ? HOP : 0)) { this.#held.forEach((h) => h.fill(0, this.#have, SIZE)); this.#window(0); }
    const t = this.#table;
    for (let b = 0; b < this.#windows.length; b++) {
      const samples = Math.max(0, Math.min(t.frames, this.#at[b + 1]) - this.#at[b]), by = this.#windows[b] ? samples / this.#windows[b] : 0;
      for (const list of [t.left, t.right, t.both]) for (let i = b * WIDTH; i < (b + 1) * WIDTH; i++) list[i] *= by;
      for (const list of [t.deepLeft, t.deepRight, t.deepBoth]) list[b] *= by;
    }
    if (t.peak) for (let b = 0; b < t.peak.length; b++) t.peak[b] = Math.max(t.peak[b], 0);
    return t;
  }
}
