// Where the phonemes of a phrase are, as a renderer says it (spec §31.16).
import type { Phoneme } from "./types.ts";

/** Checks what came with the sound of `notes` notes, and gives only what the specification names. No place lies after `most`. */
export function phonemesOf(value: unknown, notes: number, most: number, lead: number): Phoneme[] {
  const wrong = (): never => { throw new TypeError("the renderer gave places of phonemes that are not right"); }, last = new Map<number, Phoneme>();
  if (!Array.isArray(value)) return wrong();
  return value.map((p): Phoneme => {
    const { note, index, phoneme, start, end, base_start, base_end, unread } = p ?? {}, times = [start, end, base_start, base_end], before = last.get(note);
    if (!Number.isInteger(note) || note < 0 || note >= notes || index !== (before ? before.index + 1 : 0) || typeof phoneme !== "string" || !phoneme) return wrong();
    if (!times.every((t) => Number.isInteger(t) && t <= most) || start < -lead || start > end || base_start > base_end || (before && (start < before.end || base_start < before.base_end))) return wrong();
    // Words that were not read stand alone in their note.
    if ((unread !== undefined && typeof unread !== "boolean") || (unread && index) || before?.unread) return wrong();
    const one: Phoneme = { note, index, phoneme, start, end, base_start, base_end, ...(unread && { unread }) };
    last.set(note, one);
    return one;
  });
}
