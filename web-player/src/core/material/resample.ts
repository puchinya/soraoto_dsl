// Changes the sample rate of sound that comes in portions, with a windowed sinc. Sample 0 stays where it is.
/** Zero crossings on each side, and the shape of the window: about 90 dB below what is heard. */
const SIDE = 32, SHAPE = 9;
const bessel = (x: number) => { let sum = 1, part = 1; for (let k = 1; part > sum * 1e-17; k++) sum += part *= (x / (2 * k)) ** 2; return sum; };
const common = (a: number, b: number): number => (b ? common(b, a % b) : a);

export class Resampler {
  /** Frames that `frames` of the source become. */
  static length = (frames: number, from: number, to: number) => Math.round((frames * to) / from);
  #p: number; #q: number; #wide: number; #cut: number; #tables: (Float32Array | undefined)[];
  /** The last samples of each channel, and the number of the first one of them in the source. */
  #held: Float32Array[]; #first: number; #count = 0; #out = 0; #in = 0;
  constructor(channels: number, from: number, to: number) {
    const k = common(from, to);
    [this.#p, this.#q] = [from / k, to / k];
    this.#cut = Math.min(1, to / from) * 0.95;
    this.#wide = Math.ceil(SIDE / this.#cut);
    this.#tables = new Array(this.#q);
    // Before the start there is silence.
    this.#first = -this.#wide;
    this.#count = this.#wide;
    this.#held = Array.from({ length: channels }, () => new Float32Array(this.#wide));
  }
  #table(part: number) {
    const known = this.#tables[part];
    if (known) return known;
    const wide = this.#wide, taps = new Float32Array(2 * wide), top = bessel(SHAPE);
    let sum = 0;
    for (let n = 0; n < 2 * wide; n++) { const d = part / this.#q + wide - 1 - n, x = d / wide; taps[n] = Math.abs(x) >= 1 ? 0 : (d === 0 ? this.#cut : Math.sin(Math.PI * d * this.#cut) / (Math.PI * d)) * (bessel(SHAPE * Math.sqrt(1 - x * x)) / top); sum += taps[n]; }
    for (let n = 0; n < taps.length; n++) taps[n] /= sum;
    return (this.#tables[part] = taps);
  }
  /** What can be told after `block`, which has the next samples of each channel. */
  add(block: Float32Array[]): Float32Array<ArrayBuffer>[] {
    const more = block[0].length, wide = this.#wide, all = this.#held.map((h, c) => { const x = new Float32Array(this.#count + more); x.set(h.subarray(0, this.#count)); x.set(block[c], this.#count); return x; });
    this.#count += more;
    this.#in += more;
    const end = this.#first + this.#count, last = Math.max(this.#out, Math.floor(((end - wide - 1) * this.#q) / this.#p) + 1), n = last - this.#out, out = all.map(() => new Float32Array(n));
    for (let j = 0; j < n; j++) {
      const at = (this.#out + j) * this.#p, h = this.#table(at % this.#q), from = Math.floor(at / this.#q) - wide + 1 - this.#first;
      for (let c = 0; c < all.length; c++) { const x = all[c]; let sum = 0; for (let t = 0; t < h.length; t++) sum += x[from + t] * h[t]; out[c][j] = sum; }
    }
    this.#out = last;
    const keep = Math.max(0, Math.min(this.#count, Math.floor((last * this.#p) / this.#q) - wide + 1 - this.#first));
    this.#held = all.map((x) => x.slice(keep));
    this.#first += keep;
    this.#count -= keep;
    return out;
  }
  /** The rest, up to the length that belongs to what came in. */
  end(): Float32Array<ArrayBuffer>[] {
    const length = Resampler.length(this.#in, this.#p, this.#q), before = this.#out, rest = this.add(this.#held.map(() => new Float32Array(2 * this.#wide + Math.ceil(this.#p / this.#q))));
    return rest.map((c) => c.slice(0, length - before));
  }
}
