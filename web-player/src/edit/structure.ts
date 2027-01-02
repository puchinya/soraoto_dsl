// Changes tracks, sections, clips and the order of a song.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Slot, barText, guarded, isDrums, partSlots } from "./bars.ts";
import { Drums } from "./drums.ts";
import { type Change, append, indent, insert, patch, refuse, replace, strike, textOf } from "./text.ts";
import { type Automation, type Song, channelOf, channelsOf, harmonyIn, nameOf, partIn, sectionOf, sectionsOf, walk, writtenPart } from "./tree.ts";

const NAME = /^[\p{XID_Start}_]\p{XID_Continue}*$/u;
export type NameKind = "channel" | "section" | "definition";
/** Refuses a name that a song cannot use or has already. The parser knows the reserved words. */
export function checkName(file: Song, name: string, kind: NameKind) {
  if (!NAME.test(name) || /^[a-g](?:##?|bb?)?-?\d+$/.test(name)) refuse("name", name);
  const taken = kind === "channel" ? channelsOf(file).map(nameOf) : kind === "section" ? sectionsOf(file).map((s) => s.name.text) : file.items.flatMap((i) => (i.kind === "let" || i.kind === "macro" ? [i.name.text] : []));
  if (taken.includes(name)) refuse("taken", name);
}
export function freshName(file: Song, name: string, kind: NameKind): string {
  const base = name.replace(/\d+$/, "") || name;
  for (let n = 2; ; n++) { try { checkName(file, `${base}${n}`, kind); return `${base}${n}`; } catch { /* taken */ } }
}

/** Without a sound it is a track for audio files. With `linear` they stand at places of the song. */
/** An empty track. It comes right after the track `after`, in the same group, or after all tracks. */
export function addTrack(source: string, file: Song, name: string, sound?: string, linear = false, after?: string): Change[] {
  checkName(file, name, "channel");
  const beside = after === undefined ? undefined : channelOf(file, after), last = beside ?? file.items.findLast((i) => i.kind === "track" || i.kind === "group" || i.kind === "instrument") ?? file.items.findLast((i) => i.kind === "song_setting" || i.kind === "import"), text = `track ${name} {\n${sound ? `  sound: ${sound}\n` : linear ? "  audio {\n  }\n" : ""}}`;
  return last ? insert(last.to, `\n\n${text}`.replaceAll("\n", beside ? `\n${indent(source, beside.from)}` : "\n").replace(/^\n\s*\n/, "\n\n")) : insert(0, `${text}\n\n`);
}
export function addBus(source: string, file: Song, name: string, effect?: string): Change[] {
  checkName(file, name, "channel");
  const last = file.items.findLast((i) => i.kind === "bus") ?? file.items.findLast((i) => i.kind === "track" || i.kind === "group" || i.kind === "instrument"), text = `bus ${name} {\n${effect ? `  effects {\n    ${effect}\n  }\n` : ""}}`;
  return insert(last?.to ?? source.length, `\n\n${text}`);
}
export function addMaster(source: string, file: Song): Change[] {
  if (file.items.some((i) => i.kind === "master")) return [];
  const last = file.items.findLast((i) => i.kind === "bus" || i.kind === "track" || i.kind === "group" || i.kind === "instrument");
  return insert(last?.to ?? source.length, "\n\nmaster {\n}");
}
const order = (file: Song) => file.items.find((i): i is A.Arrangement => i.kind === "arrangement");
/** An empty section. It plays after `after`, or at the end. */
export function addSection(source: string, file: Song, name: string, bars: number, after?: string): Change[] {
  checkName(file, name, "section");
  const last = after ? sectionOf(file, after) : sectionsOf(file).at(-1), o = order(file), play = after ? o?.items.findLast((i) => i.kind !== "bad" && i.name.text === after) : o?.items.at(-1);
  return [...insert(last?.to ?? source.length, `\n\nsection ${name} ${bars} {\n}`), ...(o ? (play ? insert(play.to, ` ${name}`) : replace(o, `arrangement { ${name} }`)) : [])];
}
export function copySection(source: string, file: Song, name: string, fresh: string): Change[] {
  checkName(file, fresh, "section");
  const s = sectionOf(file, name), play = order(file)?.items.findLast((i) => i.kind !== "bad" && i.name.text === name);
  return [...insert(s.to, `\n\n${source.slice(s.from, s.name.from)}${fresh}${source.slice(s.name.to, s.to)}`), ...(play ? insert(play.to, ` ${fresh}`) : [])];
}
export function removeSection(source: string, file: Song, name: string): Change[] {
  const s = sectionOf(file, name), o = order(file), gone = o?.items.filter((i) => i.kind !== "bad" && i.name.text === name) ?? [];
  if (sectionsOf(file).length === 1) refuse("cannot");
  if (sectionsOf(file).some((x) => x.base?.text === name)) refuse("taken", name);
  return [...strike(source, s), ...(gone.length && gone.length === o!.items.length ? strike(source, o!) : gone.flatMap((g) => strike(source, g)))];
}
/** Trades places with the next or the last thing of the same kind. */
export function moveBy(source: string, file: Song, kind: "section" | "track", name: string, by: 1 | -1): Change[] {
  const all = kind === "section" ? sectionsOf(file) : (() => { const node = channelOf(file, name), g = channelsOf(file).find((c): c is A.Group => c.kind === "group" && c.items.includes(node as A.Track)); return (g?.items ?? file.items).filter((i): i is A.Track | A.Group => i.kind === "track" || i.kind === "group"); })();
  const i = all.findIndex((x) => x.name.text === name), other = all[i + by];
  return other ? [...replace(all[i], textOf(source, other)), ...replace(other, textOf(source, all[i]))] : [];
}

/** One step of the order: `Verse`, or `Chorus(key: +2)`. */
export interface Step { name: string; args?: string; /** Which one it is in the order that is played now. A new one has none. */ from?: number }
export function steps(source: string, file: Song): Step[] {
  const o = order(file);
  const list: Step[] = !o ? sectionsOf(file).map((s) => ({ name: s.name.text })) : o.items.flatMap((p) => (p.kind === "bad" ? [] : Array.from({ length: p.times }, () => ({ name: p.name.text, ...(p.args?.length && { args: source.slice(p.args[0].from, p.args.at(-1)!.to) }) }))));
  return list.map((s, from) => ({ ...s, from }));
}
export function setSteps(source: string, file: Song, list: readonly Step[]): Change[] {
  if (!list.length) refuse("cannot");
  const words: { text: string; n: number }[] = [];
  for (const s of list) { const text = s.name + (s.args ? `(${s.args})` : ""), last = words.at(-1); if (last?.text === text) last.n++; else words.push({ text, n: 1 }); }
  const text = `arrangement { ${words.map((w) => w.text + (w.n > 1 ? `*${w.n}` : "")).join(" ")} }`, o = order(file);
  return o ? replace(o, text) : insert(source.trimEnd().length, `\n\n${text}`);
}

export function setBars(source: string, section: A.Section, bars: number | null): Change[] {
  if (section.base) return refuse("cannot");
  const m = /^\s+\d+(?=\s*\{)/.exec(source.slice(section.name.to));
  if (bars !== null && (bars < 1 || bars > 1000)) refuse("outside");
  return [{ from: section.name.to, to: section.name.to + (m?.[0].length ?? 0), text: bars === null ? "" : ` ${bars}` }];
}
/** Lets a track or a section begin with another one. */
export function setBase(source: string, node: A.Track | A.Section, base: string | null): Change[] {
  const m = node.kind === "section" && !node.base ? /^\s+\d+(?=\s*\{)/.exec(source.slice(node.name.to)) : null;
  if (!node.base && base === null) return [];
  return [{ from: node.name.to, to: node.base?.to ?? node.name.to + (m?.[0].length ?? 0), text: base === null ? "" : ` = ${base}` }];
}

const CHANNELS = new Set(["track", "bus", "group", "instrument"]);
/** Every place that has the name of a channel or a section. */
function uses(file: Song, name: string, section: boolean): Change[] {
  const out = new Map<number, Change>(), add = (from: number) => out.set(from, { from, to: from + name.length, text: "" });
  const parts = (w: A.Word, want: (n: number, all: string[]) => boolean) => { let at = w.from; w.text.split(".").forEach((x, n, all) => { if (x === name && want(n, all)) add(at); at += x.length + 1; }); };
  walk(file.items, (node, up, key) => {
    const n = node as unknown as { kind?: string; name?: A.Word; base?: A.Word; target: A.Word; source: A.Word; text: string };
    if (section) {
      if ((n.kind === "section" || n.kind === "play") && n.name?.text === name) add(n.name.from);
      if (n.kind === "section" && n.base?.text === name) add(n.base.from);
      if (n.kind === "path" && key === "value" && ["part", "harmony"].includes((up.at(-1) as { kind: string }).kind)) parts(n as unknown as A.Word, (i, all) => !i && all.length > 1);
      return;
    }
    if ((CHANNELS.has(n.kind!) || n.kind === "part") && n.name?.text === name) add(n.name.from);
    if (n.kind === "track" && n.base?.text === name) add(n.base.from);
    if (n.kind === "automation") parts(n.target, (i, all) => !i || all[i - 1] === "send");
    if (n.kind === "words") parts(n.target, (i) => !i);
    if (n.kind === "duck") parts(n.source, (i) => !i);
    if ((n.kind === "send" || n.kind === "output") && n.target.text === name) add(n.target.from);
    if (n.kind === "path") {
      const parent = up.at(-1) as { kind?: string; name?: A.Word };
      if (key === "value" && parent.kind === "part") parts(n as unknown as A.Word, (i, all) => i === all.length - 1);
      else if (key === "value" && parent.name?.text === "sound") { if (n.text === name) add(node.from); } else if (up.some((u) => ["render", "export"].includes((u as { kind?: string }).kind!))) parts(n as unknown as A.Word, (i) => !i);
    }
  });
  return [...out.values()];
}
export function rename(file: Song, kind: "channel" | "section", name: string, fresh: string): Change[] {
  if (name === fresh) return [];
  checkName(file, fresh, kind);
  return uses(file, name, kind === "section").map((c) => ({ ...c, text: fresh }));
}
const belongs = (name: string) => (i: A.SectionItem) => (i.kind === "part" && i.name.text === name) || (i.kind === "words" && i.target.text.split(".")[0] === name) || (i.kind === "automation" && (i.target.text.split(".")[0] === name || i.target.text.split(".").some((x, n, all) => x === name && all[n - 1] === "send")));
/** Takes a channel out with everything that is only there for it. */
export function removeChannel(source: string, file: Song, name: string): Change[] {
  const node = channelOf(file, name), out = [...strike(source, node)], inside = (n: A.Span) => n.from >= node.from && n.to <= node.to, names = [name, ...(node.kind === "group" ? channelsOf({ items: node.items as A.Top[] }).map(nameOf) : [])];
  for (const c of channelsOf(file)) {
    if (inside(c)) continue;
    if (c.kind === "track" && (names.includes(c.base?.text ?? "") || c.items.some((i) => i.kind === "setting" && i.name.text === "sound" && i.value.kind === "path" && names.includes(i.value.text)))) refuse("taken", c.name.text);
    for (const b of c.items) if (b.kind === "sends" || b.kind === "ducks" || b.kind === "outputs") {
      const gone = (b.items as (A.Send | A.Duck | A.Output | A.Bad)[]).filter((e) => e.kind !== "bad" && names.includes(e.kind === "duck" ? e.source.text.split(".")[0] : e.target.text));
      out.push(...(gone.length && gone.length === b.items.length ? strike(source, b) : gone.flatMap((g) => strike(source, g))));
    }
  }
  for (const s of sectionsOf(file)) for (const i of s.items) if (names.some((n) => belongs(n)(i))) out.push(...strike(source, i));
  return out;
}
/** Another track with the same sound and notes. */
export function copyTrack(source: string, file: Song, name: string, fresh: string): Change[] {
  checkName(file, fresh, "channel");
  const node = channelOf(file, name), all = uses(file, name, false), own = (n: A.Span, head: A.Span) => patch(textOf(source, n), [{ from: head.from - n.from, to: head.from - n.from + name.length, text: fresh }, ...all.filter((u) => n !== node && u.from >= n.from && u.to <= n.to && u.from !== head.from && (n as A.SectionItem).kind !== "part").map((u) => ({ from: u.from - n.from, to: u.to - n.from, text: fresh }))]);
  if (node.kind !== "track") return refuse("cannot");
  const pad = indent(source, node.from);
  return [...insert(node.to, `\n\n${pad}${own(node, node.name)}`), ...sectionsOf(file).flatMap((s) => s.items.filter((i) => belongs(name)(i) && (i as { target?: A.Word; name?: A.Word }).name?.text === name || (i.kind === "automation" || i.kind === "words") && i.target.text.split(".")[0] === name).flatMap((i) => insert(i.to, `\n${indent(source, i.from)}${own(i, i.kind === "part" ? i.name : (i as Automation).target)}`)))];
}

// Clips: what one track plays in one section. `null` stands for the chords.
const clip = (s: A.Section, track: string | null) => (track === null ? harmonyIn(s) : partIn(s, track));
/** The text of a clip without its name, or undefined when there is none. */
export function clipText(source: string, file: Song, section: string, track: string | null): string | undefined {
  const s = sectionOf(file, section), n = clip(s, track), raw = n && source.slice(track === null ? n.from + "chords".length : (n as { name: A.Word }).name.to, n.to), pad = n && indent(source, n.from);
  return raw?.split("\n").map((l) => (l.startsWith(pad!) ? l.slice(pad!.length) : l)).join("\n");
}
export function setClip(source: string, file: Song, section: string, track: string | null, text: string | null): Change[] {
  const s = sectionOf(file, section), n = clip(s, track), pad = `${indent(source, s.from)}  `, body = text?.replaceAll("\n", `\n${pad}`);
  if (n) return body === undefined ? strike(source, n) : [{ from: track === null ? n.from + "chords".length : (n as { name: A.Word }).name.to, to: n.to, text: body }];
  if (body === undefined) return [];
  if (track !== null) return append(source, s, `${track}${text}`);
  const at = source.indexOf("{", (s.base ?? s.name).to) + 1;
  return source.slice(at, s.to - 1).trim() ? insert(at, `\n${pad}chords${body}`) : append(source, s, `chords${text}`);
}
/** A clip of silence. */
export function emptyClip(bars: number, drums: boolean): string {
  // Every bar stands for itself, as a note in one bar must not play in the others.
  const rests = Array.from({ length: bars }, (_, i) => `_ |${i === bars - 1 ? "" : !drums && i % 4 === 3 ? "\n  " : " "}`).join("");
  return drums ? ` {\n  @16\n  Kick: ${rests}\n  Snare: ${rests}\n  Hat: ${rests}\n}` : ` {\n  @16\n  ${rests}\n}`;
}

interface Where { section: string; track: string; bars: number; voice?: string }
/** The lanes of a clip with drums, or nothing for one with notes. */
function drumsIn(source: string, file: Song, where: Where) { const w = writtenPart(file, where.section, where.track); return w && isDrums(file, [w.section], w.pattern) ? new Drums(source, file, where) : undefined; }
/** Gives one bar of a clip notes of its own, so that the bars it came from stay as they are when it changes. */
export function ownBar(source: string, file: Song, where: Where, bar: number): Change[] {
  const s = sectionOf(file, where.section), own = partIn(s, where.track), drums = drumsIn(source, file, where);
  let body: string;
  if (drums) {
    const all = drums.lanes.map((l) => ({ name: l.name, slot: drums.slots(l.name)[bar] })).filter((l) => l.slot?.bar), { frame } = all[0]?.slot ?? refuse("outside");
    body = [frame.unit, frame.strength, ...all.map((l) => `${l.name}: ${barText(source, l.slot, frame.unit, frame.strength)}`)].filter(Boolean).join(" ");
  } else {
    const slot = partSlots(file, where.section, where.track, where.bars, where.voice)[bar];
    if (!slot?.bar) return refuse("outside");
    const { unit, strength } = slot.frame;
    body = [slot.bar.items[0].kind === "unit" ? "" : unit, strength, barText(source, slot, unit, strength)].filter(Boolean).join(" ");
  }
  const line = `bar ${bar + 1} { ${body} }`, text = where.voice ? `voice ${where.voice} { ${line} }` : line;
  if (!own) return append(source, s, `${where.track} {\n  ${text}\n}`);
  if (own.value.kind !== "pattern") return refuse("copied");
  const voice = where.voice ? own.value.items.find((i) => i.kind === "voice" && i.name.text === where.voice) as Extract<A.Common, { kind: "voice" }> | undefined : undefined;
  return voice ? append(source, voice.pattern, line) : append(source, own.value, where.voice ? text : line);
}
/** Writes a clip with all its bars, one after another, instead of loops, repeats and fragments. */
export function writeOut(source: string, file: Song, where: Where): Change[] {
  const s = sectionOf(file, where.section), own = partIn(s, where.track), drums = drumsIn(source, file, where);
  if (own && own.value.kind !== "pattern") return refuse("copied");
  const line = own && (where.voice ? (own.value as A.Pattern).items.find((i) => i.kind === "voice" && i.name.text === where.voice) as Extract<A.Common, { kind: "voice" }> | undefined : undefined)?.pattern, pattern = (line ?? own?.value) as A.Pattern | undefined;
  const rows = drums ? drums.lanes.map((l) => ({ name: `${l.name}: `, slots: drums.slots(l.name) as readonly Slot<{ items: unknown[] }>[] })) : [{ name: "", slots: partSlots(file, where.section, where.track, where.bars, where.voice) as readonly Slot<{ items: unknown[] }>[] }];
  const { unit, strength } = rows.flatMap((r) => r.slots).find((x) => x.bar)?.frame ?? {}, texts = rows.map((r) => r.slots.map((x) => barText(source, x, unit, strength)));
  // The bars of a lane share one unit.
  if (drums && texts.some((r) => r.some((b) => b.startsWith("@")))) return refuse("cannot");
  const bars = drums ? texts.map((r, i) => rows[i].name + r.join(" ")) : texts[0].map((b, i) => (i ? b : guarded(b)));
  const head = [unit, strength].filter(Boolean).join(" "), from = where.voice ? undefined : writtenPart(file, where.section, where.track)?.pattern;
  // What stands beside the bars comes along, also from the section that has them.
  const kept = [...(from && from !== pattern ? from.items : []), ...(pattern?.items ?? [])].filter((i) => i.kind === "voicing" || i.kind === "pickup" || i.kind === "free" || i.kind === "audio" || i.kind === "takes").map((i) => textOf(source, i)), pad = `${indent(source, (own ?? s).from)}${own ? "  " : "    "}`;
  const body = `{\n${[...(head ? [head] : []), ...kept, ...bars].map((l) => `${pad}${l}`).join("\n")}\n${pad.slice(2)}}`;
  if (pattern) return replace(pattern, body);
  return where.voice ? refuse("copied") : append(source, s, `${where.track} ${body.split("\n").map((l, n) => (n ? l.slice(pad.length - 2) : l)).join("\n")}`);
}

export const curvesOf = (s: A.Section) => s.items.filter((i): i is Automation => i.kind === "automation");
/** A line for a value over a whole section: `-6db -> 0db`. */
export function addCurve(source: string, section: A.Section, target: string, from: string, to = from): Change[] {
  const now = curvesOf(section).find((c) => c.target.text === target);
  return now ? replace(now.value, `{ ${from} -> ${to} }`) : append(source, section, `${target} { ${from} -> ${to} }`);
}
export const removeCurve = (source: string, node: Automation) => strike(source, node);
/** Writes the whole curve again: one point for each bar, or several with lengths. */
export function setCurve(node: Automation, bars: readonly string[]): Change[] { return replace(node.value, bars.length === 1 ? `{ ${bars[0]} }` : `{ ${bars.join(" | ")} | }`); }
export function setPoint(point: A.Point, what: { level?: string; goal?: string | null; ease?: string | null }): Change[] {
  const out: Change[] = [];
  if (what.level !== undefined) out.push(...replace(point.level, what.level));
  if (what.goal !== undefined) { if (point.goal && what.goal !== null) out.push(...replace(point.goal, what.goal)); else if (point.goal) out.push({ from: point.level.to, to: point.goal.to, text: "" }); else if (what.goal !== null) out.push(...insert(point.level.to, ` -> ${what.goal}`)); }
  if (what.ease !== undefined) { if (point.ease) out.push({ from: what.ease === null ? point.ease.from - 1 : point.ease.from, to: point.ease.to, text: what.ease ?? "" }); else if (what.ease !== null) out.push(...insert(point.to, ` ${what.ease}`)); }
  return out;
}
