// Loudness after ITU-R BS.1770 of audio at 48 kHz, for tests and measurements.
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
const weigh = (x: Float32Array) => filter(filter(x, [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585]), [1, -2, 1, -1.99004745483398, 0.99007225036621]);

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
