// Musical time: exact fractions of quarter notes (spec §62.16).

const big = (a: bigint): bigint => (a < 0n ? -a : a);
function reduce(n: bigint, d: bigint): Ratio {
  let [a, b] = [big(n), d];
  while (b) [a, b] = [b, a % b];
  if (a > 1n) { n /= a; d /= a; }
  const ratio = new Ratio(Number(n), Number(d));
  if (!Number.isSafeInteger(ratio.n) || ratio.d > 0xffffffff) throw new RangeError("this time is too long or too fine to be exact");
  return ratio;
}
function small(n: number, d: number): Ratio {
  let [a, b] = [Math.abs(n), d];
  while (b) [a, b] = [b, a % b];
  return a > 1 ? new Ratio(n / a, d / a) : new Ratio(n, d);
}

/** Reduced, with a positive denominator. Operations throw a RangeError when the result has no exact form. */
export class Ratio {
  readonly n: number;
  readonly d: number;
  /** For values that are reduced already. `ratio()` makes the others. */
  constructor(n: number, d: number) { this.n = n; this.d = d; }
  get value() { return this.n / this.d; }
  plus(o: Ratio) {
    if (this.d === o.d && this.d === 1) return new Ratio(this.n + o.n, 1);
    const n = this.n * o.d + o.n * this.d, d = this.d * o.d;
    return Number.isSafeInteger(n) && Number.isSafeInteger(d) && Math.abs(this.n * o.d) <= Number.MAX_SAFE_INTEGER && d <= 0xffffffff ? small(n, d) : reduce(BigInt(this.n) * BigInt(o.d) + BigInt(o.n) * BigInt(this.d), BigInt(this.d) * BigInt(o.d));
  }
  minus(o: Ratio) { return this.plus(new Ratio(-o.n, o.d)); }
  times(o: Ratio) {
    const n = this.n * o.n, d = this.d * o.d;
    return Number.isSafeInteger(n) && d <= 0xffffffff ? small(n, d) : reduce(BigInt(this.n) * BigInt(o.n), BigInt(this.d) * BigInt(o.d));
  }
  over(o: Ratio) { return this.times(o.n < 0 ? new Ratio(-o.d, -o.n) : new Ratio(o.d, o.n)); }
  compare(o: Ratio) {
    const a = this.n * o.d, b = o.n * this.d;
    return Number.isSafeInteger(a) && Number.isSafeInteger(b) ? a - b : Number(BigInt(this.n) * BigInt(o.d) - BigInt(o.n) * BigInt(this.d));
  }
  floor() { return Math.floor(this.n / this.d); }
  toString() { return this.d === 1 ? `${this.n}` : `${this.n}/${this.d}`; }
}

export const ZERO = new Ratio(0, 1), ONE = new Ratio(1, 1);
export function ratio(n: number, d = 1) { return d < 0 ? small(-n, -d) : small(n, d); }
export const least = (a: Ratio, b: Ratio) => (a.compare(b) <= 0 ? a : b), greatest = (a: Ratio, b: Ratio) => (a.compare(b) >= 0 ? a : b);

/** The fraction that a decimal number stands for: 0.1 is 1/10. */
export function decimal(x: number): Ratio {
  if (Number.isInteger(x)) return new Ratio(x, 1);
  const m = String(x).match(/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/);
  if (!m) throw new RangeError("not a finite number");
  const digits = (m[3] ?? ""), shift = Number(m[4] ?? 0) - digits.length, n = BigInt(m[1] + m[2] + digits);
  return shift >= 0 ? reduce(n * 10n ** BigInt(shift), 1n) : reduce(n, 10n ** BigInt(-shift));
}
/** Beats of a length like `1/8`, `1/8d` or `1/8t`. */
export function noteLength(text: string): Ratio {
  const [, a, b, dot] = text.match(/^(\d+)\/(\d+)([dt]?)$/)!;
  if (!Number(b)) throw new RangeError("a length cannot be divided by 0");
  const base = ratio(4 * Number(a), Number(b));
  return dot === "d" ? base.times(ratio(3, 2)) : dot === "t" ? base.times(ratio(2, 3)) : base;
}
/** `3`, `1.5` or `1/3` after a colon, exactly as written. */
export function multiple(text: string): Ratio {
  const [a, b] = text.split("/"), value = b === undefined ? decimal(Number(a)) : Number(b) ? ratio(Number(a), Number(b)) : ZERO;
  if (value.n <= 0) throw new RangeError("a length must be more than 0");
  return value;
}

const STEPS = 2 ** 24, STEP = 2n ** 24n;
/** Part of a whole as a fraction of 2^24. Exact ties go to the even number. */
export function weight(x: number): Ratio {
  const v = Math.min(1, Math.max(0, x)) * STEPS, low = Math.floor(v), rest = v - low;
  return ratio(rest > 0.5 || (rest === 0.5 && low % 2) ? low + 1 : low, STEPS);
}
/** Steps of 2^-24 beats that fit in `most`. */
export const ticks = (most: Ratio) => Number((BigInt(most.n) * STEP) / BigInt(most.d));
/** A random offset of at most `most` ticks, from a random number `u` in 0..1. */
export const offset = (most: number, u: number) => ratio(Math.floor(u * (2 * most + 1)) - most, STEPS);
