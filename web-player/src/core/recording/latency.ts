// How late a sound of the speaker comes in at the microphone: finds a short sound that rises in what was heard.
export const COUNT = 8, /** Seconds between two of them, and the latest that one may come. */ GAP = 0.7, FARTHEST = 0.6;
/** The middle may not tell anything when the sounds are further apart than this, in milliseconds. */
const SPREAD = 5;
/** 20 ms from 1 to 6 kHz. */
export function chirp(rate: number) {
  const n = Math.round(rate * 0.02), long = n / rate;
  return Float32Array.from({ length: n }, (_, i) => { const t = i / rate; return Math.sin(2 * Math.PI * (1000 * t + (5000 / (2 * long)) * t * t)) * Math.sin((Math.PI * i) / n) ** 2; });
}
/** For each frame of `heard` where one was played: how late it is heard, in milliseconds, and how clearly. */
export function find(heard: Float32Array, sent: readonly number[], rate: number) {
  const c = chirp(rate), far = Math.round(FARTHEST * rate);
  return sent.map((at) => {
    const out = new Float32Array(far);
    let best = 0, power = 0;
    for (let lag = 0; lag < far; lag++) { let sum = 0; for (let i = 0; i < c.length; i++) sum += (heard[at + lag + i] ?? 0) * c[i]; out[lag] = Math.abs(sum); power += sum * sum; if (out[lag] > out[best]) best = lag; }
    // An echo of the room may be louder than the sound itself, so the first high peak counts.
    let first = best;
    for (let i = Math.max(1, best - Math.round(rate * 0.03)); i < best; i++) if (out[i] > out[best] * 0.5 && out[i] >= out[i - 1] && out[i] >= out[i + 1]) { first = i; for (let k = i; k < Math.min(best, i + Math.round(rate * 0.0005)); k++) if (out[k] > out[first]) first = k; break; }
    const usual = Math.sqrt(power / far);
    return { ms: (first / rate) * 1000, clear: usual ? out[best] / usual : 0 };
  });
}
/** Whole milliseconds, or why nothing can be told. */
export function lateFrom(found: readonly { ms: number; clear: number }[]): { ms: number } | { failed: "quiet" | "apart" } {
  const good = found.filter((f) => f.clear > 8).map((f) => f.ms).sort((a, b) => a - b), n = good.length;
  if (n <= found.length / 2) return { failed: "quiet" };
  const middle = n % 2 ? good[(n - 1) / 2] : (good[n / 2 - 1] + good[n / 2]) / 2;
  return good.filter((x) => Math.abs(x - middle) > SPREAD).length > n / 4 ? { failed: "apart" } : { ms: Math.round(middle) };
}
