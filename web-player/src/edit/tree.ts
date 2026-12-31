// Finds things in the syntax tree of a song.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Ratio, ratio } from "../../../engine/compiler/ratio.ts";
import { refuse } from "./text.ts";

export type Part = Extract<A.SectionItem, { kind: "part" }>;
export type Harmony = Extract<A.SectionItem, { kind: "harmony" }>;
export type Automation = Extract<A.SectionItem, { kind: "automation" }>;
export type Channel = A.Track | A.Group | A.Strip;
export type Song = Pick<A.File, "items">;

export const sectionsOf = (file: Song) => file.items.filter((i) => i.kind === "section");
export const sectionOf = (file: Song, name: string): A.Section => sectionsOf(file).find((s) => s.name.text === name) ?? refuse("gone", name);
/** A section and what it begins with, the nearest first. */
export function chain(file: Song, name: string): A.Section[] {
  const out: A.Section[] = [];
  for (let s = sectionsOf(file).find((x) => x.name.text === name); s && !out.includes(s); s = s.base && sectionsOf(file).find((x) => x.name.text === s!.base!.text)) out.push(s);
  return out;
}
export function channelsOf(file: Song): Channel[] {
  const out: Channel[] = [];
  const walk = (items: readonly (A.Top | A.Group["items"][number])[]) => { for (const i of items) if (i.kind === "track" || i.kind === "bus" || i.kind === "instrument" || i.kind === "master") out.push(i); else if (i.kind === "group") { out.push(i); walk(i.items); } };
  walk(file.items);
  return out;
}
export const nameOf = (c: Channel) => (c.kind === "master" ? "master" : c.name.text);
export const channelOf = (file: Song, name: string): Channel => channelsOf(file).find((c) => nameOf(c) === name) ?? refuse("gone", name);
/** Whether a track has no sound, also none from the track that it copies. Only such a track plays audio (spec §34.1). */
export function isAudioTrack(file: Song, name: string, seen: readonly string[] = []): boolean {
  const c = channelsOf(file).find((x) => x.kind === "track" && x.name.text === name);
  return c?.kind === "track" && !c.items.some((i) => i.kind === "setting" && i.name.text === "sound") && (!c.base || seen.includes(name) || isAudioTrack(file, c.base.text, [...seen, name]));
}
export const partIn = (section: A.Section, track: string) => section.items.find((i): i is Part => i.kind === "part" && i.name.text === track);
/** The audio that a track has itself, at places of the song (spec §41.1), as if it were a part. An empty block counts, too. */
export function songPart(file: Song, track: string): Part | undefined {
  const c = channelsOf(file).find((x) => x.kind === "track" && x.name.text === track);
  if (c?.kind !== "track") return;
  const items = c.items.filter((i): i is Extract<A.MixItem, { kind: "audio" | "takes" }> => i.kind === "audio" || i.kind === "takes");
  return items.length ? { kind: "part", name: c.name, value: { kind: "pattern", items, lanes: false, from: c.from, to: c.to }, stages: [], from: c.from, to: c.to } : undefined;
}
export const harmonyIn = (section: A.Section) => section.items.find((i): i is Harmony => i.kind === "harmony");

/** Whether a part only replaces bars of the part that it is written over, as in the compiler. */
const onlyBars = (p: A.Pattern): boolean => p.items.some((i) => i.kind === "at" || i.kind === "voice") && p.items.every((i) => i.kind === "at" || i.kind === "unit" || i.kind === "strength" || (i.kind === "voice" && onlyBars(i.pattern)));
/** Where a part of a section is written: its pattern, the patterns that replace bars of it, and the sections that hold them. */
export interface Written { part: Part; pattern: A.Pattern; section: A.Section; over: { part: Part; pattern: A.Pattern; section: A.Section }[] }
export function writtenPart(file: Song, section: string, track: string, seen: Part[] = []): Written | undefined {
  const over: Written["over"] = [];
  for (const s of chain(file, section)) {
    const part = partIn(s, track);
    if (!part) continue;
    if (part.value.kind === "pattern") {
      if (onlyBars(part.value) && s.base) { over.unshift({ part, pattern: part.value, section: s }); continue; }
      return { part, pattern: part.value, section: s, over };
    }
    if (part.value.kind !== "path" || part.stages.length || seen.includes(part)) return;
    // The same notes as another part.
    const [a, b] = part.value.text.split("."), from = writtenPart(file, b ? a : section, b ?? a, [...seen, part]);
    return from && { ...from, over: [...from.over, ...over] };
  }
}
/** The `let` behind `$name` in a section. */
export function letOf(file: Song, sections: readonly A.Section[], name: string): A.Let | undefined {
  for (const s of sections) { const l = s.items.find((i): i is A.Let => i.kind === "let" && i.name.text === name); if (l) return l; }
  return file.items.find((i): i is A.Let => i.kind === "let" && i.name.text === name);
}
/** What a node says, or nothing without one. */
export const textIn = (source: string, node: A.Span | undefined) => (node ? source.slice(node.from, node.to) : "");
export type SongSetting = Extract<A.Top, { kind: "song_setting" }>;
export const songSetting = (file: Song, name: string) => file.items.find((i): i is SongSetting => i.kind === "song_setting" && i.name.text === name);
/** Quarter notes in a bar of a section. */
export const barLength = (file: Song, section: string): Ratio => { const [n, d] = meterOf(file, section); return ratio(4 * n, d); };
/** Quarter notes in a beat, as `bar.beat` counts them. */
export const beatLength = (file: Song, section: string): Ratio => ratio(4, meterOf(file, section)[1]);
function meterOf(file: Song, section: string): [number, number] {
  const own = chain(file, section).flatMap((s) => s.items).find((i): i is Automation => i.kind === "automation" && i.target.text === "meter")?.value;
  const value = own ?? songSetting(file, "meter")?.value;
  if (!value) return [4, 4];
  if (value.kind !== "fraction") return refuse("meter");
  const [n, d] = value.text.split("/").map(Number);
  return [n, d];
}
/** Every node of a tree, from the outside to the inside. `up` has the nodes around it, the nearest last. */
export function walk(node: unknown, visit: (node: A.Span & { kind?: string } & Record<string, unknown>, up: readonly unknown[], key: string) => void, up: unknown[] = [], key = ""): void {
  if (Array.isArray(node)) { for (const x of node) walk(x, visit, up, key); return; }
  if (typeof node !== "object" || !node) return;
  visit(node as never, up, key);
  up.push(node);
  for (const k in node) walk((node as Record<string, unknown>)[k], visit, up, k);
  up.pop();
}
