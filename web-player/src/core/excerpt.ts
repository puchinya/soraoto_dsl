// Parts of the text of a song by what they are: a track, a section, or a track in a section. Works on a text with mistakes, too.
import type * as A from "../../../engine/compiler/ast.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { chain, channelsOf, harmonyIn, letOf, nameOf, partIn, sectionsOf, walk } from "../edit/tree.ts";

export const PARTS = ["sound", "effects", "notes", "chords", "lyrics", "automation"] as const;
export type PartName = (typeof PARTS)[number];
export interface Asked { section?: string; track?: string; part?: PartName }
/** One line of a piece. `of` says what the piece is. */
export interface ExcerptLine { of: string; line: number; text: string }

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** `Chorus 2` is the second time that Chorus plays, and is written once. */
const named = <T>(list: readonly T[], name: string, of: (x: T) => string) => list.find((x) => of(x) === name) ?? list.find((x) => same(of(x), name)) ?? list.find((x) => same(of(x), name.replace(/ \d+$/, "")));
const EFFECTS = ["effects", "sends", "outputs", "ducks", "modulations"];

/** What was asked for, in the order of the song. Or the names that are there. */
export function excerpt(source: string, { section, track, part }: Asked): { lines: ExcerptLine[]; plays_in?: string[] } | { error: string; names: string[] } {
  const { file } = parse(source), sections = sectionsOf(file), channels = channelsOf(file), nodes = new Map<A.Span, string>(), add = (of: string, node: A.Span | undefined) => { if (node && !nodes.has(node)) nodes.set(node, of); };
  const at = section === undefined ? undefined : named(sections, section, (s) => s.name.text), channel = track === undefined ? undefined : named(channels, track, nameOf);
  if (section !== undefined && !at) return { error: "section", names: sections.map((s) => s.name.text) };
  if (track !== undefined && !channel) return { error: "track", names: channels.map(nameOf) };
  const name = channel && nameOf(channel), wants = (p: PartName) => part === undefined || part === p;

  /** The `let` behind each `$name` in a piece, and behind those in it. */
  const lets = (node: A.Span, near: readonly A.Section[]) => walk(node, (n) => {
    const l = n.kind === "ref" && typeof n.name === "string" ? letOf(file, near, n.name) : undefined;
    if (l && !nodes.has(l)) { add(`$${l.name.text}`, l); lets(l, near); }
  });
  /** What a section says of a track, also what it only takes over from the section that it begins with. */
  const inSection = (s: A.Section) => {
    const own = chain(file, s.name.text), from = (x: A.Section) => (x === s ? "" : `, taken from ${x.name.text}`), take = (of: string, node: A.Span, x: A.Section) => { add(`${of} in ${s.name.text}${from(x)}`, node); lets(node, own); };
    if (name !== undefined && wants("notes")) for (const x of own) {
      const p = partIn(x, name);
      if (!p) continue;
      take(`${name} notes`, p, x);
      // The same notes as another part.
      if (p.value.kind === "path") { const [a, b] = p.value.text.split("."), o = named(sections, b ? a : s.name.text, (y) => y.name.text), there = o && partIn(o, b ?? a); if (there) { add(`${b ?? a} notes in ${o.name.text}`, there); lets(there, chain(file, o.name.text)); } }
      // A part that only replaces some bars needs the one below it.
      if (p.value.kind !== "pattern" || !p.value.items.some((i) => i.kind === "at" || i.kind === "voice")) break;
    }
    if (part === "chords" || (part === undefined && name === undefined)) { const x = own.find((y) => harmonyIn(y)); if (x) take("chords", harmonyIn(x)!, x); }
    for (const x of own) for (const i of x.items) {
      const mine = (target: string) => name === undefined || target === name || target.startsWith(`${name}.`);
      if (i.kind === "words" && wants("lyrics") && mine(i.target.text) && (x === s || !s.items.some((o) => o.kind === "words" && o.target.text === i.target.text && o.verse === i.verse))) take(`${i.target.text} lyrics`, i, x);
      if (i.kind === "automation" && wants("automation") && mine(i.target.text) && (x === s || !s.items.some((o) => o.kind === "automation" && o.target.text === i.target.text))) take(`${i.target.text} automation`, i, x);
      if (i.kind === "part" && name === undefined && part === "notes") take(`${i.name.text} notes`, i, x);
    }
  };
  /** What a track is made of. */
  const settings = (c: (typeof channels)[number]) => {
    const own = nameOf(c), base = c.kind === "track" && c.base ? channels.find((x) => nameOf(x) === (c as A.Track).base!.text) : undefined;
    if (part === undefined) { add(c.kind === "master" ? "master" : `${c.kind} ${own}`, c); lets(c, []); }
    else for (const i of c.items) if (part === "effects" ? EFFECTS.includes(i.kind) : i.kind === "setting" && ["sound", "performance"].includes(i.name.text)) { add(`${own} ${part}`, i); lets(i, []); }
    if (base && base !== c && !nodes.has(base)) settings(base);
  };

  if (at && name === undefined && part === undefined) { for (const s of chain(file, at.name.text)) add(s === at ? `section ${s.name.text}` : `section ${s.name.text}, which ${at.name.text} begins with`, s); }
  else if (part === "sound" || part === "effects") for (const c of channel ? [channel] : at ? channels.filter((c) => chain(file, at.name.text).some((s) => partIn(s, nameOf(c)))) : channels) settings(c);
  else if (at) inSection(at);
  else if (part !== undefined) { for (const s of sections) inSection(s); }
  else if (channel) settings(channel);

  const starts = [0]; for (let i = source.indexOf("\n"); i >= 0; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  const lines = [...nodes].sort(([a], [b]) => a.from - b.from).flatMap(([{ from, to }, of]) => {
    let line = starts.findLastIndex((s) => s <= from);
    // The space before the first word belongs to the line.
    const begin = source.slice(starts[line], from).trim() ? from : starts[line];
    return source.slice(begin, to).split("\n").map((text): ExcerptLine => ({ of, line: ++line, text }));
  });
  const plays = channel && part === undefined && !at ? sections.flatMap((s) => { const p = chain(file, s.name.text).map((x) => partIn(x, name!)).find((x) => x); return p ? [`${s.name.text} (line ${starts.findLastIndex((x) => x <= p.from) + 1})`] : []; }) : undefined;
  return { lines, ...(plays?.length && { plays_in: plays }) };
}
/** Lines that follow each other become one piece again. Each piece is a part of the song as it is. */
export function inBlocks(lines: readonly ExcerptLine[]) {
  const out: { of: string; line: number; text: string }[] = [];
  let last: ExcerptLine | undefined;
  for (const l of lines) { if (last && last.of === l.of && last.line + 1 === l.line) out.at(-1)!.text += `\n${l.text}`; else out.push({ ...l }); last = l; }
  return out;
}

/** Names a text. The same text always has the same one, so going back to an old text gives back its name. */
export function revisionOf(source: string) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < source.length; i++) { const c = source.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909); b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `v${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
