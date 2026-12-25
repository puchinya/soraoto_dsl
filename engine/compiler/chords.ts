// Chord symbols, keys and scales (spec §13, §62.18, §62.21).
import type { Chord, KeyContext, Tone } from "./events.ts";
import { letter } from "./values.ts";

const SCALES: Record<string, number[]> = {
  major: [0, 2, 4, 5, 7, 9, 11], minor: [0, 2, 3, 5, 7, 8, 10], natural_minor: [0, 2, 3, 5, 7, 8, 10], harmonic_minor: [0, 2, 3, 5, 7, 8, 11], melodic_minor: [0, 2, 3, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10], lydian: [0, 2, 4, 6, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], locrian: [0, 1, 3, 5, 6, 8, 10],
  major_pentatonic: [0, 2, 4, 7, 9], minor_pentatonic: [0, 3, 5, 7, 10], chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};
export const SCALE_NAMES = Object.keys(SCALES);
const wrap = (n: number) => ((n % 12) + 12) % 12;

/** `F#.minor`, or undefined for an unknown scale. */
export function keyOf(text: string): KeyContext | undefined {
  const [tonic, scale] = text.split("."), steps = Object.hasOwn(SCALES, scale) ? SCALES[scale] : undefined;
  return steps && { tonic: wrap(letter(tonic)), mask: steps.reduce((m, s) => m | 1 << s, 0), name: scale };
}
const NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
export const moved = (key: KeyContext, by: number): KeyContext => ({ ...key, tonic: wrap(key.tonic + by) });
/** The chord `by` semitones higher. */
export const movedChord = (c: Chord, by: number): Chord => by ? chord(wrap(c.root + by), wrap(c.bass + by), c.tones, `${NAMES[wrap(c.root + by)]} (${c.symbol} ${by > 0 ? "+" : ""}${by})`) : c;

const STEPS = [0, 0, 2, 4, 5, 7, 9, 11, 12, 14, 16, 17, 19, 21];
function chord(root: number, bass: number, tones: Tone[], symbol: string): Chord {
  return { root, bass, tones, mask: tones.reduce((m, t) => m | 1 << (root + t.semitones) % 12, 0), symbol };
}

const PARTS = new RegExp(String.raw`^(?:(?<name>[A-G][#b]?)|(?<sign>[#b]?)(?<degree>VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i|[1-7]))(?<extended>.*?)(?:/(?<under>[A-G][#b]?|[#b]?[IiVv]+))?$`);
const BODY = /^(min|m(?!aj)|dim|aug|maj(?!7|9|11|13))?((?:maj|M)(?:7|9|11|13)|6\/9|13|11|9|7|6)?(sus[24])?((?:add(?:11|13|2|4|6|9)|[b#](?:5|9|11|13))*)$/;
const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii"];

/** A chord symbol, `null` for `N.C.`, or a text that says what is wrong. */
export function parseChord(symbol: string, key: KeyContext | undefined): Chord | null | string {
  if (symbol === "N.C.") return null;
  const parts = symbol.match(PARTS)?.groups;
  if (!parts) return `${symbol} is not a chord`;
  const { name, sign, degree, extended, under } = parts;
  const body = extended.match(BODY);
  if (!body) return `${symbol} is not a chord`;
  const [, quality, extension = "", sus, more = ""] = body, nashville = /\d/.test(degree ?? "");
  if (sus && quality) return `${symbol} cannot be ${quality} and ${sus}`;

  let root: number, bass: number, minor = quality === "m" || quality === "min", diatonic: [number, number] | undefined;
  const steps = key && [...Array(12).keys()].filter((i) => key.mask >> i & 1);
  if (name) {
    root = wrap(letter(name));
    bass = under ? wrap(letter(under)) : root;
  } else {
    if (!steps) return `${symbol} needs a key. Write key: C.major at the top of the song`;
    if (steps.length !== 7) return `${symbol} needs a scale with 7 notes, and ${key!.name} has ${steps.length}`;
    let tonic = key!.tonic, scale = steps;
    if (under) {
      const [, alter, target] = under.match(/^([#b]?)(.*)$/)!, at = ROMAN.indexOf(target.toLowerCase());
      if (at < 0) return `${symbol} is not a chord`;
      tonic = wrap(tonic + steps[at] + (alter === "#" ? 1 : alter === "b" ? -1 : 0));
      scale = SCALES.major;
    }
    const n = nashville ? Number(degree) - 1 : ROMAN.indexOf(degree.toLowerCase()), up = (k: number) => scale[(n + k) % 7] + (n + k >= 7 ? 12 : 0) - scale[n];
    root = bass = wrap(tonic + scale[n] + (sign === "#" ? 1 : sign === "b" ? -1 : 0));
    if (!quality) { if (nashville) diatonic = [up(2) - 4, up(4) - 7]; else minor = degree === degree.toLowerCase(); }
  }

  const tones = new Map<string, Tone>(), add = (degree: number, alteration: number) => tones.set(`${degree} ${alteration}`, { degree, alteration, semitones: STEPS[degree] + alteration });
  const [third, fifth] = diatonic ?? [minor || quality === "dim" ? -1 : 0, quality === "dim" ? -1 : quality === "aug" ? 1 : 0];
  add(1, 0); add(3, third); add(5, fifth);
  if (extension === "6" || extension === "6/9") add(6, 0);
  if (extension === "6/9") add(9, 0);
  const high = Number(extension.match(/^(?:maj|M)?(7|9|11|13)$/)?.[1] ?? 0), major = /^[mM]/.test(extension);
  if (high) add(7, major ? 0 : quality === "dim" ? -2 : -1);
  for (const n of [9, 11, 13]) if (high >= n) add(n, 0);
  if (sus) { for (const [k, t] of tones) if (t.degree === 3) tones.delete(k); add(Number(sus[3]), 0); }
  for (const [, kind, n] of more.matchAll(/(add|[b#])(\d+)/g)) {
    if (kind === "add") { add(Number(n), 0); continue; }
    tones.delete(`${n} 0`);
    add(Number(n), kind === "#" ? 1 : -1);
  }
  return chord(root, bass, [...tones.values()].sort((a, b) => a.degree - b.degree || a.alteration - b.alteration), symbol);
}

/** Pitches of `chord` in a part (spec §14.1). */
export function voiced(c: Chord, open: boolean, from: number): number[] {
  const low = Math.ceil(from), pitches = [...Array(12).keys()].map((i) => low + i).filter((p) => c.mask >> wrap(p) & 1);
  if (open && pitches.length > 2) pitches[1] += 12;
  return pitches.sort((a, b) => a - b);
}
