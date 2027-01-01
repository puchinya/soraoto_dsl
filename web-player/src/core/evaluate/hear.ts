// Takes the sound of a loaded song apart into long pieces for whoever measures it.
import type { Song } from "../../../../engine/host/engine.ts";
import type { SungPhrase } from "../../../../engine/host/types.ts";
import { RATE } from "./meter.ts";

/** Samples that are given on at once. */
const PIECE = 1 << 16;
type Sound = Float32Array<ArrayBuffer>;
/** Beats: where the render begins, and from where on it is kept. Without `to` it goes on until the last sound has faded, else `after` seconds more. `marks`: places whose samples are wanted. */
export interface Hearing { begin: number; from: number; to?: number; after?: number; marks: number[] }
/** Gets the tapped channels in their order, then the master. `marks` and `frames` count from the first sample that is kept. */
export interface Hearer { begin(at: { marks: number[]; frames: number }): void | Promise<void>; block(part: number, left: Sound, right: Sound): void | Promise<void>; progress(share: number): void; /** What the voices said, at the end. */ sung?(phrases: SungPhrase[]): void }
const STOPPED = "the rendering was stopped";

/** `tail`: samples that may sound after the end of the song. An abort ends it at once with an error. */
export async function hear(song: Pick<Song, "sampleAt" | "length" | "render" | "status">, tail: number, taps: number, { begin, from, to, after = 0, marks }: Hearing, hearer: Hearer, signal: AbortSignal) {
  const stopped = new Promise<never>((_, no) => { const end = () => no(new Error(STOPPED)); if (signal.aborted) end(); else signal.addEventListener("abort", end, { once: true }); });
  stopped.catch(() => {});
  // The engine gives blocks of 128 samples. What comes before the first kept one is cut off here.
  const start = Math.floor(song.sampleAt(begin) / 128) * 128, first = Math.round(song.sampleAt(from)), end = to === undefined ? song.length + tail : Math.round(song.sampleAt(to) + after * RATE), frames = end - first;
  await hearer.begin({ marks: marks.map((b) => Math.round(song.sampleAt(b)) - first), frames });
  const parts = Array.from({ length: taps + 1 }, () => [new Float32Array(PIECE), new Float32Array(PIECE)] as [Sound, Sound]);
  let at = start - first, share = 0, spare: [number, Sound, Sound][] = [];
  const put = (part: number, l: Float32Array, r: Float32Array) => {
    const cut = Math.max(0, -at), long = Math.min(128, frames - at) - cut, place = (at + cut) % PIECE;
    if (long <= 0) return;
    // A piece may end within a block. The rest waits for the next one.
    const fits = Math.min(long, PIECE - place);
    parts[part][0].set(l.subarray(cut, cut + fits), place); parts[part][1].set(r.subarray(cut, cut + fits), place);
    if (fits < long) spare.push([part, l.slice(cut + fits, cut + long), r.slice(cut + fits, cut + long)]);
  };
  const give = (long: number) => parts.flatMap(([l, r], i) => hearer.block(i, l.slice(0, long), r.slice(0, long)) ?? []);
  await Promise.race([stopped, song.render({
    at: start, frames: end - start, onRendered: (s) => { share = 0.9; hearer.progress(s * share); }, onTap: put,
    onBlock(l, r) {
      if (signal.aborted) throw new Error(STOPPED);
      put(taps, l, r);
      const before = Math.max(0, at), now = Math.min(Math.max(0, at += 128), frames), full = Math.floor(now / PIECE) > Math.floor(before / PIECE), waits: Promise<void>[] = [];
      if (now === before) return;
      if (now % 24000 < 128) hearer.progress(share + (1 - share) * now / frames);
      if (full) {
        waits.push(...give(PIECE));
        for (const [part, l, r] of spare) { parts[part][0].set(l); parts[part][1].set(r); }
        spare = [];
      }
      if (now === frames && now % PIECE) waits.push(...give(now % PIECE));
      if (waits.length) return Promise.race([Promise.all(waits), stopped]).then(() => {});
    },
  })]);
  const { faults, faulty } = song.status();
  if (faults) throw new Error(`${faulty} failed while rendering`);
}
