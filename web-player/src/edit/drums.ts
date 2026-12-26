// Changes the cells of drum lanes.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Block, type Frame, type Slot, fragment, headOf, isDrums, lay, soleRef, unitLength, within } from "./bars.ts";
import { type Change, append, insert, refuse, replace, textOf } from "./text.ts";
import { type Song, barLength, sectionOf, writtenPart } from "./tree.ts";

export interface LaneBar { /** One letter for each step. */ cells: string; /** Bars of the section that this bar sounds in. */ shared: number; /** An earlier bar has it already, and this one repeats it. */ again: boolean; plain: boolean; fragment?: string }
export interface Lane { name: string; bars: (LaneBar | null)[] }
export type CellBar = A.Bar<A.Cells>;

export class Drums {
  readonly steps: number;
  readonly lanes: Lane[];
  readonly #slots: Map<string, Slot<CellBar>[]>;
  readonly frame: Frame;
  #source: string;
  #pattern: A.Pattern;

  constructor(source: string, file: Song, where: { section: string; track: string; bars: number }) {
    const w = writtenPart(file, where.section, where.track) ?? refuse("copied");
    if (!isDrums(file, [w.section], w.pattern)) refuse("cannot");
    this.#source = source;
    this.#pattern = w.pattern;
    const frame = this.frame = headOf(w.pattern, { sections: [sectionOf(file, where.section), w.section] }), size = barLength(file, where.section);
    this.steps = Math.max(1, size.over(unitLength(frame.unit ?? "@16")).floor());
    type Lanes = Map<string, Slot<CellBar>[]>;
    const longest = (all: Lanes) => Math.max(0, ...[...all.values()].map((l) => l.length));
    /** Lets lanes go on with others from a bar on. */
    const join = (to: Lanes, at: number, more: Lanes, f: Frame) => { for (const [name, slots] of more) { const all = to.get(name) ?? []; while (all.length < at) all.push({ frame: f, start: false, plain: false }); all.push(...slots); to.set(name, all); } };
    const inside = (ref: A.Ref, f: Frame, limit: number, depth: number, block: Block): Lanes => {
      const inner = depth < 8 ? fragment(file, f.sections, ref) : undefined, { made } = within(f, block);
      return inner ? read(inner, headOf(inner, { sections: f.sections, fragment: ref.name, ...(made && { made }) }), limit, depth + 1) : new Map();
    };
    /** The lanes of a pattern: those of the variable before them, its own, and what a loop goes on with. */
    const read = (p: A.Pattern, f: Frame, limit: number, depth = 0): Lanes => {
      const base = p.items.find((i): i is A.Ref => i.kind === "ref"), out: Lanes = new Map();
      if (base) { const block: Block = { kind: "fragment", node: base, times: 1, size: 0, name: base.name }; join(out, 0, inside(base, f, limit, depth, block), f); block.size = longest(out); }
      for (const i of p.items) if (i.kind === "lane") out.set(i.name.text, lay<CellBar>(file, i.bars, f, limit));
      run(p.items, f, limit, depth, out, longest(out));
      return out;
    };
    /** Loops, and the bars of a part that only plays variables. */
    const run = (items: readonly unknown[], f: Frame, limit: number, depth: number, out: Lanes, at: number): number => {
      const often = (block: Block, times: number, one: (left: number) => Lanes) => { for (let n = 0; n < times && at < limit; n++) { const once = one(limit - at), size = longest(once); if (!size) break; block.size ||= size; join(out, at, once, f); at += size; } };
      for (const i of items as (A.PatternItem | A.Bar<A.NoteItem>)[]) {
        const ref = i.kind === "bar" || i.kind === "tail" ? soleRef(i.items) : undefined;
        if (i.kind === "loop") { const block: Block = { kind: "loop", node: i, times: 0, size: 0 }, own = headOf(i.pattern, within(f, block)); often(block, Infinity, (left) => read(i.pattern, own, left, depth + 1)); }
        else if (i.kind === "repeat") { const block: Block = { kind: "repeat", node: i, times: i.times, size: 0 }; often(block, i.times, (left) => { const once: Lanes = new Map(); run(i.bars, i.times > 1 ? within(f, block) : f, left, depth, once, 0); return once; }); }
        else if (ref) { const node = (i as A.Bar<A.NoteItem>).items[0], times = node.kind === "note" ? node.times : 1, block: Block = { kind: "fragment", node: ref, times, size: 0, name: ref.name }; often(block, times, (left) => inside(ref, f, left, depth, block)); }
        else if (i.kind === "bar" && i.again && at) { const last = at - 1; often({ kind: "again", node: i, times: i.again + 1, size: 1 }, i.again, () => new Map([...out].flatMap(([name, s]) => (s[last] ? [[name, [{ ...s[last], start: false, plain: false }]]] : [])))); }
        else if (i.kind === "bar") at++;
      }
      return at;
    };
    this.#slots = read(w.pattern, frame, where.bars);
    for (const o of [w, ...w.over]) for (const i of o.pattern.items) if (i.kind === "at") for (const [name, own] of read(i.pattern, headOf(i.pattern, o === w ? frame : headOf(o.pattern, frame)), i.last - i.first + 1)) {
      const slots = this.#slots.get(name) ?? [];
      own.forEach((s, n) => { while (slots.length < i.first + n) slots.push({ frame, start: false, plain: false }); slots[i.first - 1 + n] = s; });
      this.#slots.set(name, slots);
    }
    this.lanes = [...this.#slots].map(([name, slots]) => ({
      name, bars: Array.from({ length: where.bars }, (_, n) => {
        const s = slots[n];
        return s?.bar ? { cells: this.#read(s.bar), shared: slots.filter((x) => x.bar === s.bar).length, again: slots.findIndex((x) => x.bar === s.bar) < n, plain: s.plain, ...(s.frame.fragment !== undefined && { fragment: s.frame.fragment }) } : null;
      }),
    }));
  }
  #read(bar: CellBar) { return bar.items.map((i) => (i.kind === "cells" ? i.text : "")).join("").padEnd(this.steps, ".").slice(0, this.steps); }

  /** The bars of a lane, as they play. */
  slots(lane: string): readonly Slot<CellBar>[] { return this.#slots.get(lane) ?? []; }
  /** Where a step stands in the text. A bar of silence has no steps. */
  where(lane: string, bar: number, step: number): A.Span | undefined {
    const words = this.#slots.get(lane)?.[bar]?.bar?.items.filter((i) => i.kind === "cells") ?? [];
    for (const w of words) { if (step < w.text.length) return { from: w.from + step, to: w.from + step + 1 }; step -= w.text.length; }
  }
  /** Sets one step of a lane: `x`, `X`, `g`, `o`, `c`, `r`, `f`, or `.` for silence. */
  set(lane: string, bar: number, step: number, cell: string): Change[] { return this.write(lane, bar, new Map([[step, cell]])); }
  write(lane: string, bar: number, steps: ReadonlyMap<number, string>): Change[] {
    const slot = this.#slots.get(lane)?.[bar], b = slot?.bar ?? refuse("outside"), was = this.#read(b), next = [...was];
    for (const [n, c] of steps) { if (n < 0 || n >= this.steps) refuse("outside"); next[n] = c; }
    const cells = next.join(""), words = b.items.filter((i) => i.kind === "cells");
    if (cells === was) return [];
    if (!/[^.]/.test(cells)) return replace({ from: b.items[0].from, to: b.items.at(-1)!.to }, "_");
    // Groups like `x... x...` stay groups.
    if (!words.length || words.reduce((n, w) => n + w.text.length, 0) !== this.steps) return replace({ from: b.items[0].from, to: b.items.at(-1)!.to }, cells);
    let at = 0;
    return words.flatMap((w) => { const text = cells.slice(at, at += w.text.length); return text === w.text ? [] : replace(w, text); });
  }
  addLane(name: string): Change[] {
    if (!/^[\p{XID_Start}_]\p{XID_Continue}*$/u.test(name)) refuse("name", name);
    if (this.#slots.has(name)) refuse("taken", name);
    const bars = Math.max(1, ...this.lanes.map((l) => l.bars.filter(Boolean).length)), rests = Array(bars).fill("_ |").join(" "), last = this.#pattern.items.findLast((i) => i.kind === "lane");
    if (!last) return append(this.#source, this.#pattern, `${name}: ${rests}`);
    const line = this.#source.lastIndexOf("\n", last.from), pad = /^[ \t]*/.exec(this.#source.slice(line + 1))![0];
    return insert(last.to, `\n${pad}${name}: ${rests}`);
  }
  removeLane(name: string): Change[] {
    const lane = this.#pattern.items.find((i): i is A.Lane => i.kind === "lane" && i.name.text === name) ?? refuse("gone", name);
    const line = this.#source.lastIndexOf("\n", lane.from);
    return this.#source.slice(line + 1, lane.from).trim() || line < 0 ? replace(lane, "") : [{ from: line, to: lane.to, text: "" }];
  }
  /** Where a lane ends. */
  end(name: string) { return this.#pattern.items.find((i) => i.kind === "lane" && i.name.text === name)?.to; }
  /** The text of a lane. */
  text(name: string) { const lane = this.#pattern.items.find((i) => i.kind === "lane" && i.name.text === name); return lane && textOf(this.#source, lane); }
}
