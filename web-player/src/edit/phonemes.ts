// How far the phonemes of a note are moved (spec §39.7), as it is written after the note.
import { MOST_OFFSET, MOST_PHONEMES } from "../../../engine/compiler/performance.ts";
import { withAttribute } from "./bend.ts";

export const OFFSETS = "phoneme_offsets";
/** Whole milliseconds, within what the language allows. */
export const even = (seconds: number) => Math.max(-MOST_OFFSET, Math.min(MOST_OFFSET, Math.round(seconds * 1000) / 1000)) || 0;
/** The list with one value changed. What stays in place at the end needs no value. */
export function moved(offsets: readonly number[], index: number, seconds: number): number[] {
  if (index >= MOST_PHONEMES) return [...offsets];
  const out = Array.from({ length: Math.max(offsets.length, index + 1) }, (_, i) => (i === index ? even(seconds) : offsets[i] ?? 0));
  while (out.length && !out.at(-1)) out.pop();
  return out;
}
/** The places of values that no phoneme of the note takes. `last`: the end of its last phoneme can move. */
export const unused = (offsets: readonly number[], count: number, last: boolean) => offsets.flatMap((v, i) => (v && (i > count || (i === count && !last)) ? [i] : []));
/** The attributes of a note with these offsets in place of its own. */
export const withOffsets = (attributes: string, offsets: readonly number[]) => withAttribute(attributes, OFFSETS, offsets.some((v) => v) ? `[${offsets.map((v) => `${+(v * 1000).toFixed(3)}ms`).join(", ")}]` : null);
