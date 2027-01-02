// How chords are played: the macros that make the notes of a clip, and how the chords are laid out in them.
import type * as A from "../../../engine/compiler/ast.ts";
import { STANDARD } from "../../../engine/compiler/library.ts";
import { putArguments } from "./definitions.ts";
import { type Change, insert, replace, textOf } from "./text.ts";
import type { Song } from "./tree.ts";

/** Arguments of a voicing that go together under one name. */
interface Place { key: string; style?: string; tones?: string }
export const PLACES = {
  ChordVoicing: [{ key: "close" }, { key: "open", style: "open" }, { key: "drop2", style: "drop2" }, { key: "rootless", tones: "rootless" }, { key: "shell", tones: "shell" }],
  GuitarVoicing: [{ key: "open" }, { key: "compact", style: "compact" }],
} satisfies Record<string, Place[]>;
type Voicing = keyof typeof PLACES;
const isVoicing = (name: string): name is Voicing => name in PLACES;
const places = (v: Voicing): readonly Place[] => PLACES[v];

/** A text of `unit`, again and again, as long as a bar. `bar` is its length in quarter notes. */
function rhythm(unit: string, bar: number): string {
  let cell = 8;
  while (!Number.isInteger((bar * cell) / 4) && cell < 128) cell *= 2;
  const n = Math.max(1, Math.round((bar * cell) / 4));
  return `"${unit.repeat(Math.ceil(n / unit.length)).slice(0, n)}"${cell === 8 ? "" : `, cell: 1/${cell}`}`;
}
/** Ways to play chords. `after` is the macro that plays what a voicing has laid out. */
interface Kind { key: string; voicing?: Voicing; after?: (bar: number) => string; alone?: (bar: number) => string }
const KINDS: readonly Kind[] = [
  { key: "held", voicing: "ChordVoicing" }, { key: "pulse", voicing: "ChordVoicing", after: (bar) => `Rhythm(${rhythm("a~", bar)})` }, { key: "strum", voicing: "GuitarVoicing", after: () => "GuitarStrum()" },
  { key: "arpeggio", alone: () => "Arpeggio()" }, { key: "bass", alone: () => "BassLine()" }, { key: "eighths", alone: (bar) => `BassLine(${rhythm("1", bar)})` }, { key: "walking", alone: () => "WalkingBass()" },
];
export const KIND_KEYS = KINDS.map((k) => k.key);
/** The names of the places of a kind. A macro of the user has none. */
export const placesOf = (kind: string): string[] => { const v = KINDS.find((k) => k.key === kind)?.voicing; return v ? places(v).map((p) => p.key) : []; };
const voicingText = (v: Voicing, place?: string) => { const p = places(v).find((x) => x.key === place); return `${v}(${[p?.style && `style: ${p.style}`, p?.tones && `tones: ${p.tones}`].filter(Boolean).join(", ")})`; };
/** What stands behind `chords |>`. A name that is no kind is a macro of the user. */
export function textFor(kind: string, place: string | undefined, bar: number, voicing?: string): string {
  const k = KINDS.find((x) => x.key === kind);
  return !k ? `${kind}()` : k.voicing ? [voicing ?? voicingText(k.voicing, place), k.after?.(bar)].filter(Boolean).join(" |> ") : k.alone!(bar);
}

/** A card of the dialog. `role` is what the sound of a track should be good for, as its author says (spec §30.9), and a new track gets `sound`. */
export interface Card { key: string; kind: string; place?: string; role: string; sound: string; track: string; /** What it is in a band. A section needs one of each. */ part: string; /** The shared module that has the macro, or nothing for one of the song. */ module?: string; own?: true }
export const CARDS: readonly Card[] = [
  { key: "piano", kind: "held", role: "chords", sound: "SoraotoSynth.concert_grand", track: "Piano", part: "keys" },
  { key: "pulse", kind: "pulse", role: "chords", sound: "SoraotoSynth.concert_grand", track: "Piano", part: "keys" },
  { key: "pad", kind: "held", place: "open", role: "pad", sound: "SoraotoSynth.warm_pad", track: "Pad", part: "keys" },
  { key: "strum", kind: "strum", role: "rhythm", sound: "SoraotoSynth.acoustic_guitar", track: "Guitar", part: "guitar" },
  { key: "arpeggio", kind: "arpeggio", role: "chords", sound: "SoraotoSynth.concert_grand", track: "Arp", part: "arpeggio" },
  { key: "bass", kind: "bass", role: "bass", sound: "SoraotoSynth.round_bass", track: "Bass", part: "bass" },
  { key: "eighths", kind: "eighths", role: "bass", sound: "SoraotoSynth.round_bass", track: "Bass", part: "bass" },
  { key: "walking", kind: "walking", role: "bass", sound: "SoraotoSynth.round_bass", track: "Bass", part: "bass" },
];
/** The macros of a song, or of a shared module, that make notes from chords and need nothing else. */
export const ownMakers = (file: Song): string[] => file.items.flatMap((i) => (i.kind === "macro" && i.parameters[0]?.type?.name.text === "Chords" && i.type.name.text === "Notes" && i.parameters.slice(1).every((p) => p.default) ? [i.name.text] : []));
export const ownCard = (name: string, module?: string): Card => ({ key: `own:${name}`, kind: name, role: "chords", sound: "SoraotoSynth.concert_grand", track: "Piano", part: "keys", own: true, ...(module && { module }) });

/** The stages that make the notes of a clip, and what they are. `other` is a mixture that no kind has. */
export interface Maker extends A.Span { kind: string; place?: string; voicing?: A.Call }
export function makerOf(source: string, stages: readonly A.Call[], own: readonly string[]): Maker | undefined {
  const at = stages.findIndex((s) => STANDARD[s.name.text]?.from === "chords" || own.includes(s.name.text)), first = stages[at], second = stages[at + 1];
  if (!first) return undefined;
  const name = first.name.text, played = second && ["Rhythm", "GuitarStrum"].includes(second.name.text) ? second.name.text : undefined, span = { from: first.from, to: (played ? second : first).to };
  if (!isVoicing(name)) return { ...span, kind: played ? "other" : own.includes(name) ? name : name === "BassLine" ? (/^null$|^$/.test(argument(source, first, "pattern")) ? "bass" : "eighths") : { Arpeggio: "arpeggio", WalkingBass: "walking" }[name] ?? "other" };
  const kind = name === "GuitarVoicing" ? (played === "GuitarStrum" ? "strum" : "other") : played === "Rhythm" ? "pulse" : played ? "other" : "held";
  const style = argument(source, first, "style"), tones = argument(source, first, "tones"), usual = places(name)[0], base = { style: name === "GuitarVoicing" ? "open" : "close", tones: "full" };
  const place = places(name).find((p) => (style || base.style) === (p.style ?? base.style) && (tones || base.tones) === (p.tones ?? base.tones));
  return { ...span, kind, place: place?.key ?? (usual && "other"), voicing: first };
}
const namesOf = (c: A.Call) => STANDARD[c.name.text].parameters.map((p) => p.name);
function argument(source: string, c: A.Call, name: string): string { const names = namesOf(c), a = c.args.find((x, i) => (x.name?.text ?? names[i]) === name); return a ? textOf(source, a.value) : ""; }

/** Another kind in the place of the one that is there. What the notes go through after that stays, and so does a voicing that both have. */
export function setKind(source: string, part: A.Span, now: Maker | undefined, kind: string, bar: number): Change[] {
  const k = KINDS.find((x) => x.key === kind), kept = now?.voicing && k?.voicing === now.voicing.name.text ? textOf(source, now.voicing) : undefined, text = textFor(kind, undefined, bar, kept);
  return now ? replace(now, text) : insert(part.to, ` |> ${text}`);
}
export function setPlace(source: string, { voicing }: Maker, place: string): Change[] {
  const p = voicing && isVoicing(voicing.name.text) ? places(voicing.name.text).find((x) => x.key === place) : undefined;
  return voicing && p ? putArguments(source, voicing, namesOf(voicing), { style: p.style ?? null, ...(voicing.name.text === "ChordVoicing" && { tones: p.tones ?? null }) }) : [];
}
