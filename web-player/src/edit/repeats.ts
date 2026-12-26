// Bars that play several times, and bars that a variable holds. A place is a bar of the section, from 0.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Block, type Frame, type Items, type Slot, barText, fragment, guarded, headOf, isDrums, lay, soleRef, wholeBars } from "./bars.ts";
import { inTurn } from "./check.ts";
import { addDefinition } from "./definitions.ts";
import { Drums } from "./drums.ts";
import { checkName, emptyClip, setClip, writeOut } from "./structure.ts";
import { type Change, append, refuse, replace, strike } from "./text.ts";
import { type Song, partIn, sectionOf, writtenPart } from "./tree.ts";

export interface Where { section: string; track: string; bars: number; voice?: string }
type Any = Slot<{ items: unknown[] }>;

/** Bars of the section that one block makes. `depth` counts the blocks around it. */
export interface Mark extends Block { from: number; to: number; depth: number; /** Only these lanes have it. */ lanes?: string[] }
export function marksOf(slots: readonly Slot<unknown>[]): Mark[] {
  const out: Mark[] = [];
  let open: Mark[] = [], made: readonly Block[] = [];
  slots.forEach((s, n) => {
    const next = s.frame.made ?? [];
    let same = 0;
    while (same < next.length && next[same] === made[same]) { open[same].to = n + 1; same++; }
    open = [...open.slice(0, same), ...next.slice(same).map((b, k) => ({ ...b, from: n, to: n + 1, depth: same + k }))];
    out.push(...open.slice(same));
    made = next;
  });
  return out;
}
/** The blocks of all lanes. What lanes have in common is there once. */
export function drumMarks(drums: Drums): Mark[] {
  const all = new Map<string, Mark>(), names = drums.lanes.map((l) => l.name).filter((n) => drums.slots(n).some((s) => s.bar));
  for (const name of names) for (const m of marksOf(drums.slots(name))) {
    const key = [m.from, m.to, m.depth, m.kind, m.times, m.name].join(), known = all.get(key);
    if (known) known.lanes!.push(name); else all.set(key, { ...m, lanes: [name] });
  }
  return [...all.values()].map(({ lanes, ...m }) => (lanes!.length === names.length ? m : { ...m, lanes: lanes! }));
}

type Item = A.Span & { kind: string; again?: number; times?: number; bars?: A.Span[]; items?: unknown[]; pattern?: A.Pattern };
interface Top { item: Item; from: number; to: number }
/** The bars that stand one after another in a pattern or in a lane. */
class Line {
  readonly name: string | undefined;
  readonly slots: Any[] = [];
  readonly tops: Top[] = [];
  readonly frame: Frame;
  #source: string;
  #file: Song;
  #block: A.Span;
  #bars: number;
  constructor(source: string, file: Song, block: A.Span, items: Items, frame: Frame, bars: number, name?: string) {
    this.#source = source; this.#file = file; this.#block = block; this.#bars = bars; this.frame = frame; this.name = name;
    for (const i of items) if (["bar", "repeat", "loop", "tail"].includes(i.kind)) { const from = this.slots.length; lay(file, [i], frame, bars, this.slots as Slot<never>[], true, !from); this.tops.push({ item: i as Item, from, to: this.slots.length }); }
  }
  /** How often an item plays its own bars, and its text for fewer times. */
  #passes({ item, from, to }: Top): { size: number; text(times: number): string } | undefined {
    const inside = (all: readonly A.Span[] | undefined) => (all?.length ? this.#source.slice(all[0].from, all.at(-1)!.to) : "");
    if (item.kind === "repeat") { const size = lay(this.#file, item.bars as unknown as Items, { ...this.frame, made: [] }, this.#bars).length, text = inside(item.bars); return size ? { size, text: (n) => times(text, n) } : undefined; }
    if (item.kind === "loop") { const own = item.pattern!.items, size = lay(this.#file, own, headOf(item.pattern!, this.frame), this.#bars).length; return size && !own.some((i) => i.kind === "unit" || i.kind === "strength" || i.kind === "loop") ? { size, text: (n) => times(ended(inside(own)), n) } : undefined; }
    const only = item.items?.length === 1 ? item.items[0] as A.NoteItem : undefined;
    if (only?.kind === "note" && only.sound.kind === "ref" && to > from && this.slots[from].frame.fragment !== undefined) { const name = `$${only.sound.name}`; return { size: Math.max(1, Math.ceil((to - from) / only.times)), text: (n) => `${name}${n > 1 ? `*${n}` : ""} |` }; }
  }
  /** The bars from `a` to `b` as text that can stand alone. What is there as a whole stays as it is written. */
  take(a: number, b: number, plain = false): string {
    let out = "", last = -1;
    const put = (text: string, at?: A.Span) => { out += (out ? (at && last >= 0 ? this.#source.slice(last, at.from) : " ") : "") + text; last = at ? at.to : -1; };
    for (const top of this.tops) {
      const from = Math.max(a, top.from), to = Math.min(b, top.to), { item } = top;
      if (from >= to) continue;
      if (!plain && from === top.from && to === top.to && item.kind !== "loop" && !(item.again && from === a)) { if (item.kind === "tail") put(ended(this.#source.slice(item.from, item.to))); else put(this.#source.slice(item.from, item.to), item); continue; }
      // Fewer times of `%*4`. The first bar has nothing before it that it could repeat.
      if (item.again && !plain) {
        if (from === a) put(barText(this.#source, this.slots[from], this.frame.unit, this.frame.strength));
        const n = to - from - (from === a ? 1 : 0);
        if (n) put(n > 1 ? `%*${n} |` : "% |");
        continue;
      }
      const p = plain ? undefined : this.#passes(top);
      for (let n = from; n < to;) {
        const whole = p && (n - top.from) % p.size === 0 ? Math.floor((to - n) / p.size) : 0;
        if (whole) { put(p!.text(whole)); n += whole * p!.size; } else put(barText(this.#source, this.slots[n++], this.frame.unit, this.frame.strength));
      }
    }
    for (let n = Math.max(a, this.slots.length); n < b; n++) put("_ |");
    return out;
  }
  /** Writes `text` for the bars from `a` to `b`. The other bars play what they did, where they did. */
  put(a: number, b: number, text: string): Change[] {
    const first = this.tops.findIndex((t) => t.to > a && t.from < b);
    if (first < 0) {
      const at = this.tops.findLast((t) => t.to > t.from), all = [...Array.from({ length: a - this.slots.length }, () => "_ |"), text].join(" ");
      return at ? [{ from: at.item.to, to: at.item.to, text: ` ${all}` }] : this.tops.length ? refuse("cannot") : append(this.#source, this.#block, all);
    }
    let last = this.tops.findLastIndex((t) => t.to > a && t.from < b);
    const end = this.tops[last], loop = end.item.kind === "loop" ? this.#passes(end) : undefined;
    // A loop goes on when one of its times begins after the new bars.
    let rest = end.to > b && end.item.kind === "loop" && (b - end.from) % (loop?.size ?? this.#bars) === 0 ? this.#source.slice(end.item.from, end.item.to) : "";
    while (this.tops[last + 1]?.item.again) last++;
    if (!rest && this.tops[last].to > b) rest = this.take(b, this.tops[last].to);
    const head = this.tops[first].from < a ? this.take(this.tops[first].from, a) : "", from = this.tops[first].item.from, { to } = this.tops[last].item;
    return [{ from, to, text: first ? [head, text, rest].filter(Boolean).join(" ") : guarded([head, text, rest].filter(Boolean).join(" ")) }];
  }
}
const ended = (text: string) => (text.trimEnd().endsWith("|") ? text : `${text} |`);
const times = (text: string, n: number) => (n === 1 ? text : /^\$[\p{XID_Continue}]+ \|$/u.test(text) ? `${text.slice(0, -2)}*${n} |` : `( ${text} )*${n}`);
const silent = (text: string) => !/[^_|\s]/.test(text);

/** The lines of a clip that can be changed where they stand, or nothing when it takes some of the bars from elsewhere. */
function linesOf(source: string, file: Song, where: Where, a: number, b: number): Line[] | undefined {
  const part = partIn(sectionOf(file, where.section), where.track), w = writtenPart(file, where.section, where.track);
  if (!w) return refuse("copied");
  if (!part || w.part !== part || w.over.length) return;
  const outer = headOf(w.pattern, { sections: [w.section] }), voice = where.voice === undefined ? undefined : w.pattern.items.find((i) => i.kind === "voice" && i.name.text === where.voice) as Extract<A.Common, { kind: "voice" }> | undefined;
  const p = voice?.pattern ?? w.pattern, frame = voice ? headOf(p, outer) : outer;
  if (p.items.some((i) => i.kind === "at" && i.first - 1 < b && i.last > a)) return;
  if (!p.lanes && isDrums(file, [w.section], p)) return;
  if (!p.lanes) return [new Line(source, file, p, p.items, frame, where.bars)];
  if (p.items.some((i) => i.kind === "ref" || i.kind === "loop")) return;
  return p.items.flatMap((i) => (i.kind === "lane" ? [new Line(source, file, i, i.bars as unknown as Items, frame, where.bars, i.name.text)] : []));
}
/** Changes the lines. A clip that takes bars from elsewhere is written out first. */
function change(source: string, file: Song, where: Where, a: number, b: number, edit: (lines: Line[], source: string, file: Song) => Change[]): Change[] {
  const lines = linesOf(source, file, where, a, b);
  return lines ? edit(lines, source, file) : inTurn(source, [(s, f) => writeOut(s, f, where), (s, f) => edit(linesOf(s, f, where, a, b) ?? refuse("cannot"), s, f)]);
}
const inside = (where: Where, a: number, count: number) => { if (a < 0 || count < 1 || a + count > where.bars) refuse("outside"); };
const mine = (lines: Line[], lanes: readonly string[] | undefined) => (lanes ? lines.filter((l) => lanes.includes(l.name!)) : lines);

/** Plays bars several times, or up to the end of the section. What stood in the bars after them goes. */
export function repeatBars(source: string, file: Song, where: Where, a: number, count: number, often: number | "end", lanes?: readonly string[]): Change[] {
  inside(where, a, count * (often === "end" ? 1 : often));
  const b = often === "end" ? where.bars : a + count * often;
  return change(source, file, where, a, b, (lines) => mine(lines, lanes).flatMap((l) => {
    if (l.name !== undefined && l.slots.length <= a) return [];
    const body = l.take(a, a + count);
    if (often === "end" && l.name === undefined) return l.put(a, b, `loop { ${guarded(body)} }`);
    const n = Math.floor((b - a) / count), rest = (b - a) % count;
    return l.put(a, b, `${times(body, n)}${rest ? ` ${l.take(a, a + rest)}` : ""}`);
  }));
}
/** Another number of times for bars that repeat. Bars that no longer do are silent, and the ones after them stay where they are. */
export function setTimes(source: string, file: Song, where: Where, mark: Mark, often: number | "end"): Change[] {
  const { from, size, lanes } = mark, to = often === "end" ? where.bars : from + size * often;
  if (to >= mark.to) return repeatBars(source, file, where, from, size, often, lanes);
  return change(source, file, where, from, mark.to, (lines) => mine(lines, lanes).flatMap((l) => l.put(from, mark.to, [times(l.take(from, from + size), (to - from) / size), ...Array.from({ length: mark.to - to }, () => "_ |")].join(" "))));
}
/** The `bar 3..4 { $fill }` that puts a variable over drums. */
function overOf(file: Song, where: Where, mark: Mark) {
  const part = partIn(sectionOf(file, where.section), where.track), p = part?.value.kind === "pattern" ? part.value : undefined;
  return p?.items.find((i): i is Extract<A.Common, { kind: "at" }> => i.kind === "at" && soleRef(i.pattern.items.flatMap((x) => (x.kind === "tail" || x.kind === "bar" ? x.items as unknown[] : [x])))?.from === mark.node.from);
}
/** Writes bars one after another instead of a repeat or a variable. */
export function unfold(source: string, file: Song, where: Where, mark: Mark): Change[] {
  const { from, to, size, lanes } = mark, at = overOf(file, where, mark);
  if (at) {
    const drums = new Drums(source, file, where), names = drums.lanes.map((l) => l.name).filter((n) => drums.slots(n)[from]?.frame.made?.some((b) => b.node === mark.node || b.node.from === mark.node.from)), { unit, strength } = drums.slots(names[0])[from].frame;
    return replace(at.pattern, `{ ${[unit, strength, ...names.map((n) => `${n}: ${drums.slots(n).slice(from, to).map((x) => barText(source, x, unit, strength)).join(" ")}`)].filter(Boolean).join(" ")} }`);
  }
  return change(source, file, where, from, to, (lines) => mine(lines, lanes).flatMap((l) => {
    if (mark.kind === "fragment" || mark.kind === "again") return l.put(from, to, l.take(from, to, true));
    const all: string[] = [];
    for (let n = from; n < to; n += size) all.push(l.take(n, Math.min(to, n + size)));
    return l.put(from, to, all.join(" "));
  }));
}

/** What holds whole bars, for a clip with notes or with drums. */
export const phrases = (file: Song, lanes: boolean) => file.items.flatMap((i) => { const p = i.kind === "let" ? fragment(file, [], { kind: "ref", name: i.name.text, from: 0, to: 0 } as A.Ref) : undefined; return p && wholeBars(p) && isDrums(file, [], p) === lanes ? [(i as A.Let).name.text] : []; });
/** Puts drums of a variable over bars. The lanes that it has are silent there. */
const over = (source: string, file: Song, where: Where, lines: Line[], a: number, b: number, name: string, lanes: readonly string[]): Change[] => [
  ...lines.filter((l) => lanes.includes(l.name!) && l.slots.length > a).flatMap((l) => l.put(a, Math.min(b, l.slots.length), Array.from({ length: Math.min(b, l.slots.length) - a }, () => "_ |").join(" "))),
  ...append(source, writtenPart(file, where.section, where.track)!.pattern, `bar ${a + 1}${b > a + 1 ? `..${b}` : ""} { $${name} }`),
];
/** Gives bars a name. The clip plays them by it, and other clips can, too. */
export function makeVariable(source: string, file: Song, where: Where, a: number, count: number, name: string): Change[] {
  inside(where, a, count);
  checkName(file, name, "definition");
  const b = a + count;
  return change(source, file, where, a, b, (lines, s, f) => {
    const { unit, strength } = lines[0]?.frame ?? refuse("cannot"), head = [unit, strength].filter(Boolean).join(" ");
    if (lines[0].name === undefined) {
      const body = lines[0].take(a, b);
      if (silent(body)) return refuse("silent");
      return [...addDefinition(s, f, `let ${name} = {\n  ${head && `${head} `}${guarded(body).replace(/\n\s*/g, "\n  ")}\n}`), ...lines[0].put(a, b, `$${name} |`)];
    }
    const all = lines.filter((l) => l.slots.length > a).map((l) => ({ l, body: l.take(a, b) })), sounding = all.filter((x) => !silent(x.body));
    if (!sounding.length) return refuse("silent");
    return [...addDefinition(s, f, `let ${name} = drums {\n${[...(head ? [head] : []), ...sounding.map((x) => `${x.l.name}: ${x.body.replace(/\n\s*/g, " ")}`)].map((l) => `  ${l}`).join("\n")}\n}`), ...over(s, f, where, lines, a, b, name, sounding.map((x) => x.l.name!))];
  });
}
/** Plays a variable from a bar on. */
export function putVariable(source: string, file: Song, where: Where, a: number, name: string): Change[] {
  const section = sectionOf(file, where.section), p = fragment(file, [section], { kind: "ref", name, from: 0, to: 0 } as A.Ref) ?? refuse("gone", name), room = where.bars - a, frame = headOf(p, { sections: [section] });
  const size = Math.max(...p.lanes ? p.items.map((i) => (i.kind === "lane" ? lay(file, i.bars as unknown as Items, frame, room + 1).length : 0)) : [lay(file, p.items, frame, room + 1).length]), endless = p.items.some((i) => i.kind === "loop"), b = a + (endless ? Math.min(room, size) : size);
  inside(where, a, b - a);
  if (!writtenPart(file, where.section, where.track)) return partIn(section, where.track) ? refuse("copied") : inTurn(source, [(s, f) => setClip(s, f, where.section, where.track, emptyClip(where.bars, p.lanes)), (s, f) => putVariable(s, f, where, a, name)]);
  return change(source, file, where, a, b, (lines, s, f) => {
    if (p.lanes !== (writtenPart(f, where.section, where.track)!.pattern.lanes)) return refuse("cannot");
    return p.lanes ? over(s, f, where, lines, a, b, name, p.items.flatMap((i) => (i.kind === "lane" ? [i.name.text] : []))) : lines[0].put(a, b, `$${name} |`);
  });
}
/** Takes a variable out of the bars where it plays. They are silent then. */
export function dropBars(source: string, file: Song, where: Where, mark: Mark): Change[] {
  const at = overOf(file, where, mark);
  if (at) return strike(source, at);
  return change(source, file, where, mark.from, mark.to, (lines) => mine(lines, mark.lanes).flatMap((l) => l.put(mark.from, mark.to, Array.from({ length: mark.to - mark.from }, () => "_ |").join(" "))));
}
