// Loudness after ITU-R BS.1770.
const RATE = 48000;
export const db = (power: number) => (power > 0 ? 10 * Math.log10(power) : -Infinity);
const mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / list.length;

export function filter(x: Float32Array, [b0, b1, b2, a1, a2]: number[]) {
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
/** The two filters that weigh a sound like the ear does, as b0, b1, b2, a1 and a2. */
export function weights(rate = RATE): [number[], number[]] {
  const shelf = Math.tan((Math.PI * 1681.974450955533) / rate), Q = 0.7071752369554196, high = 10 ** (3.999843853973347 / 20), mid = high ** 0.4996667741545416, a = 1 + shelf / Q + shelf * shelf;
  const pass = Math.tan((Math.PI * 38.13547087602444) / rate), P = 0.5003270373238773, b = 1 + pass / P + pass * pass;
  return [
    [(high + (mid * shelf) / Q + shelf * shelf) / a, (2 * (shelf * shelf - high)) / a, (high - (mid * shelf) / Q + shelf * shelf) / a, (2 * (shelf * shelf - 1)) / a, (1 - shelf / Q + shelf * shelf) / a],
    [1, -2, 1, (2 * (pass * pass - 1)) / b, (1 - pass / P + pass * pass) / b],
  ];
}
const [SHELF, PASS] = weights();
const weigh = (x: Float32Array) => filter(filter(x, SHELF), PASS);

/** Weighted power of 400 ms blocks, one every 100 ms. */
export function blocks(channels: Float32Array[]) {
  const out: number[] = [], step = RATE / 10, sums = channels.map(weigh).map((x) => Array.from({ length: Math.floor(x.length / step) }, (_, i) => x.subarray(i * step, (i + 1) * step).reduce((s, v) => s + v * v, 0)));
  for (let i = 0; i + 4 <= sums[0].length; i++) out.push(sums.reduce((t, s) => t + s[i] + s[i + 1] + s[i + 2] + s[i + 3], 0) / (4 * step));
  return out;
}
/** Loudness of one block in LUFS. */
export const momentary = (power: number) => db(power) - 0.691;
/** Integrated loudness of blocks in LUFS. */
export function loudness(list: number[]) {
  const loud = list.filter((p) => momentary(p) > -70);
  if (!loud.length) return -Infinity;
  const gate = db(mean(loud)) - 10;
  return momentary(mean(loud.filter((p) => db(p) > gate)));
}
