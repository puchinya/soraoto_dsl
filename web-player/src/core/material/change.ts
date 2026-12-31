// Changes the length, the pitch and the formants of the part of a file that a clip plays (spec §64.3). The engine gets what
// is made here as a sound of its own.
import { Stretcher } from "soraoto-wasm-external-libs";
import { Pieces } from "../../../../engine/host/pcm.ts";
import type { AudioChange } from "../../../../engine/compiler/plan.ts";

/** Samples that are worked on at once. */
const BLOCK = 65536;
/** Samples of what is made at a rate. */
export const framesOf = (change: AudioChange, rate: number) => Math.max(1, Math.round(change.seconds * rate));

/** The samples of a file that are heard: all of the part, or of a part without a loop as many as the clip gets to. */
export function partOf({ from, to, reverse, loop, map }: AudioChange, rate: number): [from: number, to: number] {
  const [a, b] = [Math.round(from * rate), Math.round(to * rate)], most = loop ? Infinity : Math.ceil(map.at(-1)![1] * rate);
  return reverse ? [Math.max(a, b - most), b] : [a, Math.min(b, a + most)];
}

/**
 * `part` has the samples that `partOf` names. The direction, the loop and its crossfade are those of the engine
 * (`clips.rs`), so that a clip sounds the same with and without a change.
 */
export function changed(part: Float32Array[], change: AudioChange, rate: number, module: WebAssembly.Module): { body: Blob; frames: number } {
  const { from, to, reverse, loop, map, transpose, formant } = change, frames = framesOf(change, rate), region = part[0].length;
  // A comp that begins inside of a loop only needs the loop done. Its samples stay as they are.
  const plain = !transpose && !formant && map.every(([made, taken]) => Math.abs(made - taken) < 1e-6);
  const stretcher = plain ? null : new Stretcher(module, { sampleRate: rate, channels: part.length as 1 | 2, frames, map: map.map(([made, taken]) => [made * rate, taken * rate]), transpose: 2 ** (transpose / 12), formant: 2 ** (formant / 12) });
  const [first, last] = [Math.round(from * rate), Math.round(to * rate)], place = (s: number) => Math.min(last, Math.max(first, Math.round(s * rate)));
  const [a, b] = !loop ? [0, 0] : reverse ? [last - place(loop[1]), last - place(loop[0])] : [place(loop[0]) - first, place(loop[1]) - first], size = b - a, count = size > 0 ? loop![2] : 1, fade = Math.min(Math.round((loop?.[3] ?? 0) * rate), size >> 1);
  const pieces = new Pieces(part.length), all = plain ? frames : Math.ceil(map.at(-1)![1] * rate);
  for (let at = 0; at < all; at += BLOCK) {
    const done = part.map((x) => {
      const out = new Float32Array(Math.min(BLOCK, all - at)), read = (s: number) => (s < region ? x[reverse ? region - 1 - s : s] : 0);
      for (let i = 0; i < out.length; i++) {
        const t = at + i;
        if (count === 1 || t < b) { out[i] = read(t); continue; }
        const turn = Math.floor((t - a) / size), phase = (t - a) % size;
        if (turn >= count) out[i] = read(t - (count - 1) * size);
        else if (phase < fade) { const u = (Math.PI / 2) * (phase / fade); out[i] = read(a + phase) * Math.sin(u) + read(b + phase) * Math.cos(u); }
        else out[i] = read(a + phase);
      }
      return out;
    });
    pieces.add(stretcher ? stretcher.add(done) : done);
  }
  if (stretcher) pieces.add(stretcher.end());
  return { body: pieces.end(), frames };
}
