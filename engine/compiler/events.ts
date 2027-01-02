// Events on their way through a part: written notes, macros, and then a performance.
import type { EventId } from "./ids.ts";
import type { Ratio } from "./ratio.ts";
import type { Value } from "./values.ts";

/** Part of a text. Offsets are in UTF-16 units. */
export interface Source { file: string; from: number; to: number }
/** How an event came about, from the outside to the inside (spec §63.17). */
export interface Step { kind: "fragment" | "repeat" | "derived_section" | "macro"; definition: string }
interface Base {
  id: EventId;
  /** In beats from the start of the section. */
  at: Ratio;
  duration: Ratio;
  sources: Source[];
  made: readonly Step[];
  /** It belongs to the section after this one, and only `hits` may use it. */
  ahead?: true;
}
/** A value over the length of a note, `at` from 0 to 1. Pitches are in semitones from the note. */
export type NoteCurve = { at: number; value: number; ease: Ease }[];
export type Ease = "step" | "linear" | "ease_in" | "ease_out" | "ease_in_out";
export interface NoteItem extends Base {
  kind: "note";
  /** Missing for drums. */
  pitch?: number;
  velocity: number;
  articulation?: string;
  voice: string;
  attributes: Record<string, unknown>;
  /** Pitches of the notes right before this one. */
  grace?: number[];
  lane?: string;
  /** Letter of a drum cell. */
  cell?: string;
  /** Notes that belong together: one chord is one lyric slot. */
  chord: number;
  /** The chord that a macro made it from. */
  harmony?: Chord;
  /** May go on after the end of the section. */
  free?: boolean;
}
export interface ChordItem extends Base { kind: "chord"; chord: Chord; previous?: Chord; next?: Chord; index: number }
/** What `scan`, `enumerate` and `window` give. */
export interface ValueItem extends Base { kind: "value"; value: Value }
export type Item = NoteItem | ChordItem | ValueItem;

export interface Tone { degree: number; alteration: number; semitones: number }
export interface Chord { root: number; bass: number; tones: Tone[]; mask: number; symbol: string }
/** `mask` has a bit for each step from the tonic. */
export interface KeyContext { tonic: number; mask: number; name: string }

/** Stable order by time. */
export function inOrder<T extends Item>(items: T[]): T[] {
  for (let i = 1; i < items.length; i++) if (items[i].at.compare(items[i - 1].at) < 0) return [...items].sort((a, b) => a.at.compare(b.at));
  return items;
}

/** Steps of the tone with this degree, or why there is not exactly one. */
export function toneOf(chord: Chord, degree: number): number | string {
  const found = chord.tones.filter((t) => t.degree === degree);
  return found.length === 1 ? found[0].semitones : `${chord.symbol} has ${found.length ? "more than one" : "no"} ${{ 3: "third", 5: "fifth", 7: "seventh", 9: "ninth" }[degree] ?? degree}`;
}
