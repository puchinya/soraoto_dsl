// Changes the chords of a section, bar by bar.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Slot, lay } from "./bars.ts";
import { type Change, append, indent, insert, refuse, replace, textOf } from "./text.ts";
import { type Song, chain, harmonyIn, sectionOf } from "./tree.ts";

type ChordBar = A.Bar<A.ChordItem>;
export interface ChordsOfBar { /** `Em7`, `A7:2`, `~`. */ items: string[]; shared: number; fragment?: string }

export class Chords {
  readonly bars: (ChordsOfBar | null)[];
  /** The section that the chords are written in. */
  readonly home?: A.Section;
  #slots: Slot<ChordBar>[] = [];
  #source: string;
  #section: A.Section;
  #node?: A.Chords;

  constructor(source: string, file: Song, section: string, bars: number) {
    this.#source = source;
    this.#section = sectionOf(file, section);
    const home = chain(file, section).find(harmonyIn), value = home && harmonyIn(home)!.value;
    if (home) this.home = home;
    if (value?.kind === "chords") {
      this.#node = value;
      // Chords may leave out the last `|`.
      const items = value.items.map((i) => (i.kind === "tail" ? { ...i, kind: "bar" as const } : i));
      this.#slots = lay<ChordBar>(file, items, { sections: [this.#section, home!] }, bars);
    } else if (value) refuse("copied");
    this.bars = Array.from({ length: bars }, (_, n) => { const s = this.#slots[n]; return s?.bar ? { items: s.bar.items.map((i) => textOf(source, i)), shared: this.#slots.filter((x) => x.bar === s.bar).length, ...(s.frame.fragment !== undefined && { fragment: s.frame.fragment }) } : null; });
  }
  /** Writes the chords of one bar: `Em7 A7`, or `N.C.` for none. */
  set(bar: number, text: string): Change[] {
    const slot = this.#slots[bar], words = text.trim().replace(/\s*\|\s*$/, "").replace(/\s+/g, " ") || "N.C.";
    if (/[|{}]/.test(words)) refuse("mistake");
    if (bar < 0 || bar >= this.bars.length) refuse("outside");
    if (slot?.bar) { const { items } = slot.bar; return replace({ from: items[0].from, to: items.at(-1)!.to }, words); }
    if (this.#node && this.home !== this.#section) refuse("copied");
    const more = [...Array(bar - this.#slots.length).fill("N.C. |"), `${words} |`].join(" ");
    if (!this.#node) {
      const at = this.#source.indexOf("{", this.#section.name.to) + 1, pad = `${indent(this.#source, this.#section.from)}  `;
      return insert(at, `\n${pad}chords {\n${pad}  ${more}\n${pad}}`);
    }
    const last = this.#node.items.at(-1);
    return last ? insert(last.to, `${last.kind === "tail" ? " |" : ""} ${more}`) : append(this.#source, this.#node, more);
  }
}
