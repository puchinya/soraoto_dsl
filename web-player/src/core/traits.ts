// Finds presets by what they are good for. Everything here comes from the plugins: nothing is guessed for those that say nothing (spec §30.9).
import { type PresetTraits, midiOf } from "../../../engine/compiler/catalog.ts";
import { cut, text } from "./answers.ts";
import type { Known } from "./plugin/agent.ts";

export const KINDS = ["instrument", "effect", "preset", "parameter"] as const;
export type Kind = (typeof KINDS)[number];
/** What can be asked for, and the list of a preset in which it must be. */
const LISTS = { family: "family", role: "roles", technique: "techniques", tone: "tone", genre: "genres" } as const;
type Ask = keyof typeof LISTS;
const ASKS = Object.keys(LISTS) as Ask[], PLAYS = ["lines", "chords"];
/** JSON Schema of the input. */
export const TRAITS = {
  type: "object", additionalProperties: false, description: "Only presets that the author made for this, such as family: guitar, role: rhythm, genre: rock. A wrong value lists the right ones.",
  properties: {
    family: text("guitar, bass, keys, strings, synth, drums …"), role: text("lead, bass, chords, rhythm, pad …"), technique: text("strumming, legato …"), tone: text("bright, warm …"), genre: text("rock, jazz …"),
    plays: { type: "string", enum: PLAYS }, notes: text("The notes that it has to play, such as e1-g2."),
  },
};
export type Wanted = Partial<Record<Ask, string>> & { plays?: string; notes?: [number, number] };

const listed = (t: PresetTraits | undefined, ask: Ask): string[] => { const v = t?.[LISTS[ask]]; return v === undefined ? [] : Array.isArray(v) ? v : [v]; };
const fits = (value: string, want: string) => { const v = value.toLowerCase(); return v === want || v.split(" ").includes(want); };
/** Traits as an agent asks for them, or what is wrong. */
export function wantedOf(given: unknown, known: readonly Known[]): Wanted | { error: string } {
  if (typeof given !== "object" || given === null || Array.isArray(given)) return { error: `traits is an object with ${[...ASKS, "plays", "notes"].join(", ")}` };
  const out: Wanted = {};
  for (const [key, v] of Object.entries(given)) {
    if (v === undefined || v === "") continue;
    const want = String(v).trim().toLowerCase();
    if (key === "notes") {
      const [from, to = from, ...rest] = want.split(/\s*(?:-(?!\d)|\.\.)\s*/).map(midiOf);
      if (from === undefined || to === undefined || rest.length || from > to) return { error: "notes is a range such as e1-g2" };
      out.notes = [from, to];
    } else if (key === "plays") {
      if (!PLAYS.includes(want)) return { error: `plays is one of ${PLAYS.join(", ")}` };
      out.plays = want;
    } else if (ASKS.includes(key as Ask)) {
      const all = known.flatMap((k) => Object.values(k.entry.presets_traits ?? {}).flatMap((t) => listed(t, key as Ask)));
      if (!all.some((x) => fits(x, want))) return { error: `No preset has the ${key} ${cut(want, 40)}. There are: ${cut([...new Set(all.map((x) => x.toLowerCase()))].sort().join(", "), 800)}` };
      out[key as Ask] = want;
    } else return { error: `traits has ${[...ASKS, "plays", "notes"].join(", ")}` };
  }
  return out;
}
/** 0 when it does not have them all, or when its author does not say. More when the role comes first in its list. */
export function match(t: PresetTraits | undefined, want: Wanted): number {
  if (!t || !ASKS.every((a) => want[a] === undefined || listed(t, a).some((v) => fits(v, want[a]!)))) return 0;
  if (want.plays && t.plays !== want.plays && t.plays !== "both") return 0;
  if (want.notes && !(t.range && midiOf(t.range[0])! <= want.notes[0] && midiOf(t.range[1])! >= want.notes[1])) return 0;
  return want.role && !fits(t.roles?.[0] ?? "", want.role) ? 1 : 2;
}
/** What a search tells about a preset beside its description. */
export const briefly = (t: PresetTraits | undefined) => { const all = t ? [t.family, t.roles?.join(", "), t.plays === "both" ? "lines and chords" : t.plays, t.range?.join("-")].filter(Boolean) : []; return all.length ? ` [${cut(all.join("; "), 200)}]` : ""; };
/** Words that a search also looks into. */
export const wordsOf = (t: PresetTraits | undefined) => (t ? [t.family, t.roles, t.techniques, t.tone, t.genres].flat().filter(Boolean).join(" ") : "");
/** Everything about one: what its author advises, what the program does, and what nobody says. */
export function traitsTold(t: PresetTraits = {}, drums = false) {
  const { voices, playable, range, plays, ...rest } = t, short = (v: string | string[]) => cut(Array.isArray(v) ? v.join(", ") : v, 100);
  const suggested = { ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, short(v)])), ...(plays && { plays: plays === "both" ? "lines and chords" : plays }), ...(range && { range: range.join("-") }) };
  const facts = { ...(voices && { voices_at_once: voices }), ...(playable && { playable_range: playable.join("-") }) };
  // Drums have names in place of a range.
  const unknown = [...["family", "roles", "techniques", "tone", "genres", "plays", "range"].filter((k) => !(k in suggested) && !(drums && ["techniques", "plays", "range"].includes(k))), ...["voices_at_once", "playable_range"].filter((k) => !(k in facts) && !(drums && k === "playable_range"))];
  return { ...(Object.keys(suggested).length && { suggested }), ...(Object.keys(facts).length && { facts }), ...(unknown.length && { unknown: unknown.join(", ") }) };
}
