// Finds where sounds begin in an audio file. It looks at how much the spectrum grows, so that a hi-hat over a held bass counts, and a vibrato does not.

/** Where sounds begin, in seconds of the file and in order, and how strong each beginning is, from 0 to 1. */
export interface Onsets { at: Float32Array<ArrayBuffer>; strength: Float32Array<ArrayBuffer> }

/** Seconds of a look at the spectrum. The next look is a quarter of it later. */
const LOOK = 0.021;
const BANDS = 40, LOWEST = 40, HIGHEST = 16_000;
/** Seconds between two beginnings. A flam is one. */
const APART = 0.04;
/** Seconds of a step of the fine levels, which tell the place. */
const STEP = 0.0005;
/** Seconds before the sound: the fade at a cut (spec §64.9) is over when it begins. */
const EARLY = 0.003;
/** How much the bands must grow, in all, to count at all, and to count without a jump of the level. */
const LEAST = 1.5, CLEAR = 6;

/** Takes the samples of a file block by block, as a decoder gives them. */
export class OnsetFinder {
  #rate: number; #channels: number; #size: number; #hop: number;
  #left: Float64Array; #right: Float64Array; #filled = 0;
  #window: Float64Array; #cos: Float64Array; #sin: Float64Array; #turned: Uint32Array; #bandOf: Int16Array; #re: Float64Array; #im: Float64Array;
  /** The bands of the look two before, of the last one, and room for the next. */
  #looks = [new Float64Array(BANDS), new Float64Array(BANDS), new Float64Array(BANDS)];
  #growth: number[] = [];
  #step: number; #sum = 0; #all = 0; #count = 0; #last = [0, 0];
  /** The power of each step: without most of the bass, for the place, and all of it, for the strength. */
  #fine: number[] = []; #whole: number[] = [];
  constructor(sampleRate: number, channels: number) {
    [this.#rate, this.#channels] = [sampleRate, channels];
    const n = this.#size = 2 ** Math.round(Math.log2(LOOK * sampleRate)), bits = Math.log2(n);
    this.#hop = n / 4; this.#step = Math.max(1, Math.round(STEP * sampleRate));
    [this.#left, this.#right, this.#re, this.#im] = Array.from({ length: 4 }, () => new Float64Array(n));
    this.#window = Float64Array.from({ length: n }, (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)) * (4 / n));
    this.#cos = Float64Array.from({ length: n / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / n)); this.#sin = Float64Array.from({ length: n / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / n));
    this.#turned = Uint32Array.from({ length: n }, (_, i) => { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); return r; });
    const top = Math.min(HIGHEST, sampleRate / 2);
    this.#bandOf = Int16Array.from({ length: n / 2 }, (_, i) => { const hz = (i * sampleRate) / n; return hz < LOWEST || hz >= top ? -1 : Math.floor((BANDS * Math.log(hz / LOWEST)) / Math.log(top / LOWEST)); });
    // The file begins with silence before it, so that a sound at its start is found.
    this.#filled = n - this.#hop;
  }
  /** `value` is a sample from −1 to 1 of a frame of the block. */
  add(frames: number, value: (frame: number, channel: number) => number) {
    const two = this.#channels > 1, last = this.#last;
    for (let i = 0; i < frames; i++) {
      const a = value(i, 0) || 0, b = two ? value(i, 1) || 0 : 0;
      // Without most of the bass, as a hi-hat is small beside a kick.
      const x = a - 0.95 * last[0], y = b - 0.95 * last[1];
      last[0] = a; last[1] = b; this.#sum += x * x + y * y; this.#all += a * a + b * b;
      if (++this.#count === this.#step) { this.#fine.push(this.#sum / this.#step); this.#whole.push(this.#all / this.#step); this.#sum = this.#all = this.#count = 0; }
      this.#left[this.#filled] = a; this.#right[this.#filled] = b;
      if (++this.#filled === this.#size) { this.#look(); this.#left.copyWithin(0, this.#hop); this.#right.copyWithin(0, this.#hop); this.#filled -= this.#hop; }
    }
  }
  #look() {
    const n = this.#size, re = this.#re, im = this.#im, cos = this.#cos, sin = this.#sin;
    // Both channels go through one transform, and come out of it by symmetry.
    for (let i = 0; i < n; i++) { const w = this.#window[i], k = this.#turned[i]; re[k] = this.#left[i] * w; im[k] = this.#right[i] * w; }
    for (let half = 1, turn = n / 2; half < n; half *= 2, turn /= 2) for (let i = 0; i < n; i += 2 * half) for (let j = 0; j < half; j++) {
      const a = i + j, b = a + half, c = cos[j * turn], s = sin[j * turn], x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
    const [older, old, now] = this.#looks;
    now.fill(0);
    for (let i = 1; i < n / 2; i++) { const band = this.#bandOf[i]; if (band >= 0) { const j = n - i; now[band] += (re[i] ** 2 + im[i] ** 2 + re[j] ** 2 + im[j] ** 2) / 2; } }
    let growth = 0;
    for (let b = 0; b < BANDS; b++) now[b] = Math.log10(1 + 1000 * Math.sqrt(now[b]));
    // The look two before this one, with its neighbours: a tone that moves a little does not begin.
    for (let b = 0; b < BANDS; b++) growth += Math.max(0, now[b] - Math.max(older[b], older[b - 1] ?? 0, older[b + 1] ?? 0));
    this.#looks = [old, now, older]; this.#growth.push(growth);
  }

  end(): Onsets {
    const g = this.#growth, seconds = this.#hop / this.#rate, near = Math.round(0.03 / seconds), wide = Math.round(0.1 / seconds), found: { at: number; growth: number; level: number; jump?: number }[] = [];
    for (let i = 0; i < g.length; i++) {
      let top = true, sum = 0, count = 0;
      for (let k = Math.max(0, i - near); top && k <= Math.min(g.length - 1, i + near); k++) top = k === i || (k < i ? g[k] < g[i] : g[k] <= g[i]);
      if (!top) continue;
      for (let k = Math.max(0, i - wide); k <= Math.min(g.length - 1, i + wide); k++) { sum += g[k]; count++; }
      if (g[i] < LEAST + (sum / count) * 1.3) continue;
      // The look `i` ends after hop `i + 1`.
      const spot = this.#place(((i + 1) * this.#hop - this.#size) / this.#rate, ((i + 1) * this.#hop) / this.#rate), last = found.at(-1);
      // A steady noise goes up and down a little, too.
      if (!spot || (spot.jump < 0.6 && g[i] < CLEAR)) continue;
      if (last && spot.at - last.at < APART) { if (g[i] > last.growth) last.growth = g[i]; last.level = Math.max(last.level, spot.level); } else found.push({ ...spot, growth: g[i] });
    }
    const high = (list: number[]) => { const s = [...list].sort((a, b) => a - b); return s[Math.floor((s.length - 1) * 0.9)] || 1; };
    const growths = high(found.map((f) => f.growth)), loudest = high(found.map((f) => f.level));
    // How loud it is beside the loud ones of the file, over 36 dB, and how much is new in it.
    const strength = found.map((f) => { const loud = Math.max(0.05, Math.min(1, 1 + (10 * Math.log10(f.level / loudest)) / 36)); return Math.min(1, loud * Math.sqrt(Math.min(1, f.growth / growths))); });
    return { at: Float32Array.from(found, (f) => Math.max(0, f.at - EARLY)), strength: Float32Array.from(strength) };
  }
  /** The place between two times where the level jumps most, and the level after it. */
  #place(from: number, to: number): { at: number; level: number; jump: number } | null {
    const e = this.#fine, one = this.#step / this.#rate, w = Math.round(0.004 / one), mean = (a: number, of = e) => { let s = 0; for (let i = Math.max(0, a); i < Math.min(of.length, a + w); i++) s += of[i]; return s / w; };
    let best = -1, most = 0;
    for (let i = Math.max(0, Math.floor(from / one)); i <= Math.min(e.length - 1, Math.ceil(to / one)); i++) { const jump = Math.log((mean(i) + 1e-9) / (mean(i - w) + 1e-9)); if (jump > most) { most = jump; best = i; } }
    if (best < 0) return null;
    // The first step that is well over what was there before.
    const low = mean(best - w), high = mean(best), over = low + (high - low) * 0.05;
    let at = Math.max(0, best - w);
    while (at < best + w && (e[at] ?? 0) <= over) at++;
    // What the new sound adds to the one that goes on.
    const old = mean(at - w, this.#whole);
    let level = 0;
    for (let i = at; i < Math.min(e.length, at + Math.round(0.03 / one)); i += w) level = Math.max(level, mean(i, this.#whole) - old);
    return { at: at * one, level: Math.max(level, 1e-12), jump: most };
  }
}
