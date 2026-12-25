// Changes the cells of drum lanes.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Slot, fragment, headOf, lay, unitLength } from "./bars.ts";
import { type Change, append, insert, refuse, replace, textOf } from "./text.ts";
import { type Song, barLength, sectionOf, writtenPart } from "./tree.ts";

export interface LaneBar { /** One letter for each step. */ cells: string; /** Bars of the section that this bar sounds in. */ shared: number; plain: boolean; fragment?: string }
export interface Lane { name: string; bars: (LaneBar | null)[] }
type CellBar = A.Bar<A.Cells>;

export class Drums {
  readonly steps: number;
  readonly lanes: Lane[];
  readonly #slots = new Map<string, Slot<CellBar>[]>();
  #source: string;
  #pattern: A.Pattern;

  constructor(source: string, file: Song, where: { section: string; track: string; bars: number }) {
    const w = writtenPart(file, where.section, where.track) ?? refuse("copied");
    if (!w.pattern.lanes) refuse("cannot");
    this.#source = source;
    this.#pattern = w.pattern;
    const frame = headOf(w.pattern, { sections: [sectionOf(file, where.section), w.section] }), size = barLength(file, where.section);
    this.steps = Math.max(1, size.over(unitLength(frame.unit ?? "@16")).floor());
    const read = (p: A.Pattern, f: typeof frame, depth = 0) => {
      const base = p.items.find((i): i is A.Ref => i.kind === "ref"), inner = base && depth < 8 ? fragment(file, f.sections, base) : undefined;
      if (inner) read(inner, headOf(inner, { sections: f.sections, fragment: base!.name }), depth + 1);
      for (const i of p.items) if (i.kind === "lane") this.#slots.set(i.name.text, lay<CellBar>(file, i.bars, f, where.bars));
    };
    read(w.pattern, frame);
    for (const o of w.over) for (const i of o.pattern.items) if (i.kind === "at") {
      const f = headOf(i.pattern, headOf(o.pattern, frame));
      for (const l of i.pattern.items) if (l.kind === "lane") {
        const slots = this.#slots.get(l.name.text) ?? [];
        lay<CellBar>(file, l.bars, f, i.last - i.first + 1).forEach((s, n) => { while (slots.length < i.first + n) slots.push({ frame, start: false, plain: false }); slots[i.first - 1 + n] = s; });
        this.#slots.set(l.name.text, slots);
      }
    }
    this.lanes = [...this.#slots].map(([name, slots]) => ({
      name, bars: Array.from({ length: where.bars }, (_, n) => {
        const s = slots[n];
        return s?.bar ? { cells: this.#read(s.bar), shared: slots.filter((x) => x.bar === s.bar).length, plain: s.plain, ...(s.frame.fragment !== undefined && { fragment: s.frame.fragment }) } : null;
      }),
    }));
  }
  #read(bar: CellBar) { return bar.items.map((i) => (i.kind === "cells" ? i.text : "")).join("").padEnd(this.steps, ".").slice(0, this.steps); }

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
