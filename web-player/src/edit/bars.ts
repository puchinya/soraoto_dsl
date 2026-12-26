// The written bars of a part in the order in which they play, and the notes in a bar.
import type * as A from "../../../engine/compiler/ast.ts";
import { ONE, type Ratio, ZERO, multiple, noteLength, ratio } from "../../../engine/compiler/ratio.ts";
import { type Change, refuse, textOf } from "./text.ts";
import { type Song, letOf, sectionOf, writtenPart } from "./tree.ts";

export type NoteBar = A.Bar<A.NoteItem> | A.Tail<A.NoteItem>;
/** What brings bars more than once, or from a definition. `size` is the number of bars of one time. */
export interface Block { kind: "repeat" | "loop" | "again" | "fragment"; node: A.Span; times: number; size: number; name?: string }
export interface Frame { unit?: string; strength?: string; sections: A.Section[]; fragment?: string; /** From the outside to the inside, but not what a fragment has inside. */ made?: readonly Block[] }
/** One bar of a section. A bar that repeats has the same `bar` each time. */
export interface Slot<B = NoteBar> { bar?: B; frame: Frame; /** Nothing can be tied into it. */ start: boolean; /** It stands in the part itself, and not in a fragment or a loop. */ plain: boolean }

export function unitLength(text: string): Ratio {
  const [, n, kind, a, b] = /^@(\d+)([dt]?)(?:\((\d+):(\d+)\))?$/.exec(text)!, base = noteLength(`1/${n}${kind}`);
  return a ? base.times(ratio(Number(b), Number(a))) : base;
}
function headOf(p: A.Pattern, frame: Frame): Frame {
  const last = (kind: "unit" | "strength") => p.items.findLast((i) => i.kind === kind) as A.Word | undefined;
  return { ...frame, unit: last("unit")?.text ?? frame.unit, strength: last("strength")?.text ?? frame.strength };
}
export const wholeBars = (p: A.Pattern) => p.lanes || p.items.some((i) => i.kind === "bar" || i.kind === "repeat" || i.kind === "loop");
/** The pattern behind `$name`, when this file has it as it is. */
export function fragment(file: Song, sections: readonly A.Section[], ref: A.Ref): A.Pattern | undefined {
  const found = ref.args ? undefined : letOf(file, sections, ref.name);
  return found && !found.parameters && found.value.kind === "piped" && found.value.of.kind === "pattern" ? found.value.of : undefined;
}
export type Items = readonly (A.PatternItem | A.Bar<unknown> | A.Repeat<unknown> | A.Tail<unknown> | { kind: "loop"; chords: A.Chords } & A.Span)[];

/** The frame of what a block has inside. */
export const within = (frame: Frame, block: Block): Frame => (frame.fragment === undefined ? { ...frame, made: [...frame.made ?? [], block] } : frame);

/** Bars in the order in which they play, as the compiler reads them. */
export function lay<B extends A.Span & { items: unknown[]; again?: number }>(file: Song, items: Items, frame: Frame, limit: number, out: Slot<B>[] = [], plain = true, first = true): Slot<B>[] {
  const begin = out.length;
  for (const i of items) {
    if (out.length >= limit) break;
    const start = first && out.length === begin, at = out.length;
    if (i.kind === "bad") out.push({ frame, start, plain });
    else if (i.kind === "bar" || i.kind === "tail") {
      const bar = i as unknown as B & { bad?: true };
      if (bar.bad) { out.push({ frame, start, plain }); continue; }
      if (bar.again) {
        const last = out.at(-1);
        if (!last) continue;
        const own = frame.made ?? [], known = last.frame.made?.at(-1), same = known?.kind === "again" && last.frame.made!.length === own.length + 1, block: Block = same ? known : { kind: "again", node: i, times: 1, size: 1 }, next = same ? last.frame : { ...last.frame, made: [...own, block] };
        block.times += bar.again;
        // The bar that it repeats belongs to it, unless that one has a block of its own.
        if (!same && (last.frame.made?.length ?? 0) === own.length) out[out.length - 1] = { ...last, frame: next };
        for (let n = 0; n < bar.again && out.length < limit; n++) out.push({ ...last, frame: next, start: false, plain: false });
        continue;
      }
      const only = bar.items.length === 1 ? bar.items[0] as A.NoteItem : undefined, ref = only?.kind === "note" && only.sound.kind === "ref" ? only.sound : undefined, inner = ref && fragment(file, frame.sections, ref);
      if (inner && wholeBars(inner) && only?.kind === "note") {
        const block: Block = { kind: "fragment", node: only, times: only.times, size: 0, name: ref.name }, { made } = within(frame, block);
        for (let n = 0; n < only.times; n++) { lay(file, inner.items, headOf(inner, { sections: frame.sections, fragment: ref.name, ...(made && { made }) }), limit, out, false); block.size ||= out.length - at; }
      } else if (i.kind === "bar") out.push({ bar, frame, start, plain });
    } else if (i.kind === "repeat") {
      const block: Block = { kind: "repeat", node: i, times: i.times, size: 0 }, inner = i.times > 1 ? within(frame, block) : frame;
      for (let n = 0; n < i.times; n++) { lay(file, i.bars as Items, inner, limit, out, plain && i.times === 1, start && !n); block.size ||= out.length - at; }
    } else if (i.kind === "loop") {
      const inner = "chords" in i ? i.chords.items as Items : i.pattern.items, block: Block = { kind: "loop", node: i, times: 0, size: 0 }, own = within(frame, block);
      while (out.length < limit) { const from = out.length; lay(file, inner, "chords" in i ? own : headOf(i.pattern, own), limit, out, false); if (out.length === from) break; block.size ||= out.length - from; }
    }
  }
  if (out.length > limit) out.length = limit;
  return out;
}

export interface Word { name: string; octave: number; /** As it stands in the text. */ text?: string }
/** A note, a rest or `~`, or a change of the unit. Times are quarter notes from the start of the bar. */
export interface Cell {
  kind: "note" | "rest" | "tie" | "unit";
  at: Ratio;
  length: Ratio;
  /** What the text has for it, and which one of `*4` it is. A new or changed cell has none. */
  node?: A.NoteItem;
  copy: number;
  words?: Word[];
  /** A sound that is not made of pitches, as written. */
  sound?: string;
  /** Mark, strength and attributes, as written. */
  mark: string;
  strength: string;
  attributes: string;
  /** For the unit. */
  text?: string;
  /** The notes that `~` goes on with. */
  of?: Set<Cell>;
  /** Neither its sound nor its length can be told from this file. */
  closed?: true;
  /** Name of a fragment without bars. */
  fragment?: string;
  /** Which note of the text it is. It keeps this wherever it goes, so that its word can follow it. */
  id?: string;
  /** For a new note: the one that it is a copy of, that it goes on with the word before it, or its word. */
  like?: string;
  held?: true;
  born?: string;
}
const letters: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
export const pitchOf = ({ name, octave }: Word) => 12 * (octave + 1) + letters[name[0]] + [...name.slice(1)].reduce((n, x) => n + (x === "#" ? 1 : -1), 0);
const SHARPS = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"], FLATS = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"];
export const wordOf = (pitch: number, flats = false): Word => ({ name: (flats ? FLATS : SHARPS)[((pitch % 12) + 12) % 12], octave: Math.floor(pitch / 12) - 1 });

/** How far a run of notes goes, or undefined when it cannot be told. */
function reach(file: Song, sections: readonly A.Section[], p: A.Pattern, depth = 0): Ratio | undefined {
  const tail = p.items.find((i) => i.kind === "tail") as A.Tail<A.NoteItem> | undefined;
  if (!tail) return ZERO;
  if (depth > 8) return;
  let sum = ZERO, unit = unitLength(headOf(p, { sections: [] }).unit ?? "@4");
  for (const i of tail.items) {
    if (i.kind === "unit") { unit = unitLength(i.text); continue; }
    const inner = i.kind === "note" && i.sound.kind === "ref" && !i.duration ? fragment(file, sections, i.sound) : undefined;
    if (i.kind === "note" && i.sound.kind === "ref" && !inner && !letOf(file, sections, i.sound.name)) return;
    const one = inner ? reach(file, sections, inner, depth + 1) : unit.times(i.duration ? multiple(i.duration.text.slice(1)) : ONE);
    if (!one) return;
    sum = sum.plus(one.times(ratio(i.kind === "note" ? i.times : 1)));
  }
  return sum;
}

/** Reads the notes of a bar. `size` is the length of a whole bar. */
export function cellsOf(source: string, file: Song, slot: Slot, size: Ratio): Cell[] {
  const { bar, frame } = slot, out: Cell[] = [], items = bar!.items;
  let at = ZERO, unit = unitLength(frame.unit ?? "@4"), octave: number | undefined;
  const word = (w: A.Word): Word => {
    const [, name, digits] = /^([a-z]+?[#b]*)(-?\d+)?$/.exec(w.text) ?? refuse("cannot", w.text);
    if (digits !== undefined) octave = Number(digits);
    return { name, octave: octave ?? refuse("mistake"), text: w.text };
  };
  for (const i of items) {
    const plain = { mark: "", strength: "", attributes: "", copy: 0 };
    if (i.kind === "unit") { unit = unitLength(i.text); out.push({ kind: "unit", at, length: ZERO, node: i, text: i.text, ...plain }); continue; }
    const length = i.kind !== "note" && !i.duration && items.length === 1 && bar!.kind === "bar" ? size : unit.times(i.duration ? multiple(i.duration.text.slice(1)) : ONE);
    if (i.kind !== "note") { out.push({ kind: i.kind, at, length, node: i, ...plain }); at = at.plus(length); continue; }
    const tail = { mark: i.mark?.text ?? "", strength: i.strength?.text ?? "", attributes: i.attributes ? textOf(source, i.attributes) : "" }, { sound } = i;
    let words: Word[] | undefined, one: Ratio | undefined = length, inside: string | undefined;
    if (sound.kind === "pitch" || sound.kind === "tone") words = [word(sound)];
    else if (sound.kind === "stack") { words = sound.pitches.map(word); octave = words[0].octave; }
    else if (sound.kind === "ref" && !i.duration) {
      const found = letOf(file, frame.sections, sound.name), inner = fragment(file, frame.sections, sound);
      if (inner) { one = reach(file, frame.sections, inner); inside = sound.name; } else if (!found || found.parameters) one = undefined;
    }
    for (let copy = 0; copy < i.times; copy++) {
      out.push({ kind: "note", id: `${i.from} ${copy}`, at, length: one ?? ZERO, node: i, copy, ...(words && sound.kind !== "tone" ? { words } : { ...(words && { words }), sound: textOf(source, sound) }), ...tail, ...(one ? {} : { closed: true }), ...(inside && { fragment: inside }) });
      if (one) at = at.plus(one);
    }
  }
  return out;
}

const lengthText = (length: Ratio, unit: Ratio) => {
  const { n, d } = length.over(unit);
  return d === 1 ? (n === 1 ? "" : `:${n}`) : d === 2 && n > 2 ? `:${n / 2}` : `:${n}/${d}`;
};
/** Writes the cells of a bar. What did not change comes out as it was written. */
function tokens(source: string, cells: readonly Cell[], frame: Frame, size: Ratio | undefined): string[] {
  const out: string[] = [];
  let unit = unitLength(frame.unit ?? "@4"), at = ZERO, octave: number | undefined;
  const list = cells.filter((c) => c.kind === "unit" || c.length.n > 0 || c.closed), events = list.filter((c) => c.kind !== "unit");
  const alone = (c: Cell) => list.length === 1 && !!size && c.length.compare(size) === 0;
  const hold = (sign: "_" | "~", c: Pick<Cell, "length">, whole: boolean) => { const l = lengthText(c.length, unit); return sign + (whole ? "" : l || (list.length === 1 ? ":1" : "")); };
  const spell = (w: Word) => {
    const digits = w.text !== undefined && /\d$/.test(w.text), text = w.name + (digits || w.octave !== octave ? w.octave : "");
    octave = w.octave;
    return text;
  };
  for (let n = 0; n < list.length; n++) {
    const c = list[n];
    if (c.kind === "unit") { unit = unitLength(c.text!); out.push(c.text!); continue; }
    if (c.at.compare(at) > 0) out.push(hold("_", { length: c.at.minus(at) }, false));
    at = c.at.plus(c.length);
    if (c.kind !== "note") {
      const was = (c.node as A.Hold | undefined)?.duration;
      out.push(was && unit.times(multiple(was.text.slice(1))).compare(c.length) === 0 ? textOf(source, c.node!) : hold(c.kind === "rest" ? "_" : "~", c, alone(c)));
      continue;
    }
    // Equal notes next to each other are one `*4`.
    const node = c.node as A.Note | undefined;
    let times = 1;
    const like = (x: Cell | undefined): x is Cell => !!x && !!node && x.kind === "note" && x.node === node && x.length.compare(c.length) === 0 && x.mark === c.mark && x.strength === c.strength && x.attributes === c.attributes && x.sound === c.sound && String(x.words?.map(pitchKey)) === String(c.words?.map(pitchKey)) && x.at.compare(at) === 0;
    while (like(list[n + 1])) { at = at.plus(c.length); times++; n++; }
    let sound = c.sound ?? "";
    if (c.words) {
      let first: number | undefined;
      const all = c.words.map((w) => { const t = spell(w); first ??= octave; return t; });
      octave = first;
      sound = c.words.length > 1 ? `[${all.join(" ")}]` : all[0];
    }
    const length = c.closed || c.fragment !== undefined ? "" : lengthText(c.length, unit), was = node?.duration;
    // `:4` and `:4.0` say the same thing.
    const written = was && unit.times(multiple(was.text.slice(1))).compare(c.length) === 0 ? was.text : length;
    out.push(sound + written + c.mark + c.strength + c.attributes + (times > 1 ? `*${times}` : ""));
  }
  if (!events.length) out.push("_");
  return out;
}
const pitchKey = (w: Word) => `${w.name}${w.octave}`;

/** What changes in the text so that a bar has these cells. Comments in the bar stay. */
export function writeCells(source: string, slot: Slot, cells: readonly Cell[], size: Ratio): Change[] {
  const bar = slot.bar!, old = bar.items.map((i) => ({ from: i.from, to: i.to, text: textOf(source, i) })), now = tokens(source, cells, slot.frame, bar.kind === "bar" ? size : undefined);
  // The longest list of words that both have.
  const table = Array.from({ length: old.length + 1 }, () => new Uint16Array(now.length + 1));
  for (let i = old.length - 1; i >= 0; i--) for (let k = now.length - 1; k >= 0; k--) table[i][k] = old[i].text === now[k] ? table[i + 1][k + 1] + 1 : Math.max(table[i + 1][k], table[i][k + 1]);
  const out: Change[] = [];
  let i = 0, k = 0;
  while (i < old.length || k < now.length) {
    if (i < old.length && k < now.length && old[i].text === now[k]) { i++; k++; continue; }
    const from = i, start = k;
    while ((i < old.length || k < now.length) && !(i < old.length && k < now.length && old[i].text === now[k] && table[i][k] === table[i + 1][k + 1] + 1)) {
      if (k >= now.length || (i < old.length && table[i + 1][k] >= table[i][k + 1])) i++; else k++;
    }
    const gone = old.slice(from, i), text = now.slice(start, k).join(" ");
    if (!gone.length) out.push(from ? { from: old[from - 1].to, to: old[from - 1].to, text: ` ${text}` } : { from: old[0].from, to: old[0].from, text: `${text} ` });
    else if (/\/[/*]/.test(source.slice(gone[0].from, gone.at(-1)!.to))) gone.forEach((g, n) => out.push({ from: g.from, to: g.to, text: n ? "" : text }));
    else if (text) out.push({ from: gone[0].from, to: gone.at(-1)!.to, text });
    else out.push(from ? { from: old[from - 1].to, to: gone.at(-1)!.to, text: "" } : { from: gone[0].from, to: old[i]?.from ?? gone.at(-1)!.to, text: "" });
  }
  return out;
}

/** Whether a pattern is drums: it has lanes, or it plays a variable that has them. */
export function isDrums(file: Song, sections: readonly A.Section[], p: A.Pattern, depth = 0): boolean {
  if (p.lanes) return true;
  const first = (items: readonly unknown[]): boolean => { for (const i of items as Any[]) { if (i.kind === "loop") return isDrums(file, sections, i.pattern!, depth + 1); if (i.kind === "repeat") return first(i.bars!); if (i.kind === "bar" || i.kind === "tail") { const inner = depth < 8 && soleRef(i.items!), found = inner && fragment(file, sections, inner); return !!found && isDrums(file, sections, found, depth + 1); } } return false; };
  return first(p.items);
}
type Any = { kind: string; pattern?: A.Pattern; bars?: unknown[]; items?: readonly unknown[] };
/** The variable that stands alone in a bar. */
export const soleRef = (items: readonly unknown[]): A.Ref | undefined => { const only = items.length === 1 ? items[0] as A.NoteItem | A.Ref : undefined; return only?.kind === "ref" ? only : only?.kind === "note" && only.sound.kind === "ref" ? only.sound : undefined; };
/** Text that can begin a block. A unit at the start would count for all bars, so its bar gets braces of its own. */
export const guarded = (text: string) => (text.startsWith("@") ? `( ${text.slice(0, text.indexOf("|") + 1)} )${text.slice(text.indexOf("|") + 1)}` : text);

/** A bar as text of its own, for a place with this unit and strength. */
export function barText(source: string, slot: Slot<{ items: unknown[] }> | undefined, unit: string | undefined, strength: string | undefined): string {
  if (!slot?.bar) return "_ |";
  if ((slot.frame.strength ?? "") !== (strength ?? "")) return refuse("cannot");
  const items = slot.bar.items as (A.Span & { kind?: string })[], own = slot.frame.unit;
  return `${own && own !== unit && items[0].kind !== "unit" ? `${own} ` : ""}${source.slice(items[0].from, items.at(-1)!.to)} |`;
}

/** The bars of a part, or of one voice in it, with the bars that replace others in their place. */
export function partSlots(file: Song, section: string, track: string, bars: number, voice = ""): Slot[] {
  const w = writtenPart(file, section, track) ?? refuse("copied"), out: Slot[] = [], own = { sections: [w.section] as A.Section[] };
  if (isDrums(file, [w.section], w.pattern)) return refuse("cannot");
  // Names mean what they mean in the section that plays.
  own.sections = [sectionOf(file, section), w.section];
  const voiceIn = (p: A.Pattern) => (voice ? p.items.find((i) => i.kind === "voice" && i.name.text === voice) as Extract<A.Common, { kind: "voice" }> | undefined : undefined);
  const outer = headOf(w.pattern, own), line = voice ? voiceIn(w.pattern)?.pattern ?? refuse("gone", voice) : w.pattern, frame = voice ? headOf(line, outer) : outer;
  lay(file, line.items, frame, bars, out);
  const over = (p: A.Pattern, f: Frame) => {
    for (const i of p.items) if (i.kind === "at") {
      const inner: Slot[] = lay(file, i.pattern.items, headOf(i.pattern, f), i.last - i.first + 1);
      while (out.length < Math.min(bars, i.last)) out.push({ frame, start: true, plain: false });
      inner.forEach((s, n) => { if (i.first - 1 + n < bars) out[i.first - 1 + n] = { ...s, start: n === 0 }; });
    }
  };
  over(line, frame);
  for (const o of w.over) { const f = headOf(o.pattern, { ...outer, sections: [o.section, ...own.sections] }); if (!voice) over(o.pattern, f); else { const v = voiceIn(o.pattern); if (v) over(v.pattern, headOf(v.pattern, f)); } }
  return out;
}
export { headOf };
