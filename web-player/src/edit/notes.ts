// Changes the notes of a part. Times are quarter notes from the start of the section.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Ratio, ZERO, least, ratio } from "../../../engine/compiler/ratio.ts";
import { type Cell, type NoteBar, type Slot, type Word, cellsOf, partSlots, pitchOf, wordOf, writeCells } from "./bars.ts";
import { type Change, refuse } from "./text.ts";
import { type Song, barLength } from "./tree.ts";
import { type Around, wordsFollow } from "./words.ts";

/** A note as it is written, before macros and the performance. */
export interface WrittenNote {
  at: Ratio;
  /** With every `~` after it. */
  length: Ratio;
  /** One for each pitch of a chord, or none for a sound without pitches of its own. */
  pitches: number[];
  /** `root`, `chord`, or the name of a fragment. */
  sound?: string;
  mark: string;
  strength: string;
  attributes: string;
  bar: number;
  /** Where it stands in the text. */
  from: number;
  to: number;
  /** Bars of the section that this bar sounds in. */
  shared: number;
  /** An earlier bar has it already, and this one repeats it. */
  again?: true;
  /** Name of the fragment that has the bar, or the notes themselves. */
  fragment?: string;
}
/** One note of a chord. */
export interface Pick { at: Ratio; pitch?: number }
interface Place { slot: number; cells: Cell[]; cell: Cell; at: Ratio }

export class Notes {
  readonly size: Ratio;
  readonly slots: Slot[];
  #source: string;
  #file: Song;
  #cells = new Map<NoteBar, Cell[]>();
  #flats: boolean;
  #around: Around | undefined;

  constructor(source: string, file: Song, where: { section: string; track: string; bars: number; voice?: string; flats?: boolean; /** With it, the words follow their notes. */ around?: Around }) {
    this.#source = source;
    this.#file = file;
    this.#flats = where.flats ?? false;
    this.#around = where.around;
    this.size = barLength(file, where.section);
    this.slots = partSlots(file, where.section, where.track, where.bars, where.voice);
    // What each `~` goes on with.
    let last: Cell | undefined;
    for (const slot of this.slots) {
      if (slot.start) last = undefined;
      if (!slot.bar) { last = undefined; continue; }
      for (const c of this.#read(slot)) {
        if (c.kind === "tie") { if (last) (c.of ??= new Set()).add(last); } else if (c.kind === "note") last = c.closed || c.fragment ? undefined : c; else if (c.kind === "rest") last = undefined;
      }
    }
  }
  #read(slot: Slot): Cell[] {
    let cells = this.#cells.get(slot.bar!);
    if (!cells) this.#cells.set(slot.bar!, (cells = cellsOf(this.#source, this.#file, slot, this.size)));
    return cells;
  }

  list(): WrittenNote[] {
    const out: WrittenNote[] = [], uses = new Map<NoteBar, number>(), met = new Set<NoteBar>();
    for (const { bar } of this.slots) if (bar) uses.set(bar, (uses.get(bar) ?? 0) + 1);
    let last: WrittenNote | undefined;
    this.slots.forEach((slot, bar) => {
      if (slot.start) last = undefined;
      if (!slot.bar) { last = undefined; return; }
      const start = this.size.times(ratio(bar)), again = met.has(slot.bar);
      met.add(slot.bar);
      for (const c of this.#read(slot)) {
        if (c.kind === "tie") { if (last) last.length = last.length.plus(c.length); } else if (c.kind === "rest") last = undefined;
        else if (c.kind === "note") {
          const pitched = c.words && c.sound === undefined;
          last = {
            at: start.plus(c.at), length: c.length, pitches: pitched ? c.words!.map(pitchOf) : [], ...(!pitched && { sound: c.sound }), mark: c.mark, strength: c.strength, attributes: c.attributes,
            bar, from: c.node?.from ?? 0, to: c.node?.to ?? 0, shared: uses.get(slot.bar!)!, ...(again && { again }), ...((c.fragment ?? slot.frame.fragment) !== undefined && { fragment: c.fragment ?? slot.frame.fragment }),
          };
          out.push(last);
          if (c.closed || c.fragment) last = undefined;
        }
      }
    });
    return out;
  }

  #bar(at: Ratio) { const n = at.over(this.size).floor(); return n >= 0 && n < this.slots.length && this.slots[n].bar ? n : refuse("outside"); }
  #open(slot: number) { const cells = this.#read(this.slots[slot]); return cells.some((c) => c.closed) ? refuse("fragment") : cells; }
  #find(at: Ratio): Place {
    const slot = this.#bar(at), cells = this.#open(slot), rest = at.minus(this.size.times(ratio(slot)));
    const cell = cells.find((c) => c.kind === "note" && c.at.compare(rest) === 0) ?? refuse("gone");
    return cell.fragment ? refuse("fragment", cell.fragment) : { slot, cells, cell, at: rest };
  }
  /** Of a sound, with every `~` after it. */
  #length({ slot, cell }: Place): Ratio {
    let length = cell.length;
    for (let n = slot, cells = this.#read(this.slots[n]), i = cells.indexOf(cell) + 1; ;) {
      if (i >= cells.length) { if (++n >= this.slots.length || !this.slots[n].bar || this.slots[n].start) break; cells = this.#read(this.slots[n]); i = 0; continue; }
      const c = cells[i++];
      if (c.kind === "unit") continue;
      if (c.kind !== "tie" || !c.of?.has(cell)) break;
      length = length.plus(c.length);
    }
    return length;
  }
  /** Makes room in a bar. What begins before the room ends where it begins. */
  #clear(slot: number, from: Ratio, to: Ratio) {
    const cells = this.#open(slot), out: Cell[] = [], rest = (at: Ratio, end: Ratio): Cell => ({ kind: "rest", at, length: end.minus(at), copy: 0, mark: "", strength: "", attributes: "" });
    for (const c of cells) {
      const end = c.at.plus(c.length);
      if (c.kind === "unit" || end.compare(from) <= 0 || c.at.compare(to) >= 0) { out.push(c); continue; }
      if (c.fragment) refuse("fragment", c.fragment);
      if (c.at.compare(from) < 0) { if (c.kind === "rest") out.push(rest(c.at, from)); else { c.length = from.minus(c.at); out.push(c); } }
      if (end.compare(to) > 0) out.push(rest(to, end));
    }
    cells.splice(0, cells.length, ...out);
    return cells;
  }
  #insert(cells: Cell[], cell: Cell) {
    let i = 0;
    while (i < cells.length && (cells[i].at.compare(cell.at) < 0 || (cells[i].at.compare(cell.at) === 0 && cells[i].kind === "unit"))) i++;
    cells.splice(i, 0, cell);
  }
  /** Writes a sound at a time. It goes on with `~` in the bars after the first one. */
  #put(at: Ratio, length: Ratio, sound: Sounding) {
    if (at.n < 0 || length.n <= 0) refuse("outside");
    const end = at.plus(length);
    let head: Cell | undefined;
    for (let from = at; from.compare(end) < 0;) {
      const slot = this.#bar(from), start = this.size.times(ratio(slot)), stop = least(end, start.plus(this.size)), a = from.minus(start), b = stop.minus(start);
      if (head && this.slots[slot].start) refuse("outside");
      const cells = this.#clear(slot, a, b), cell: Cell = head ? { kind: "tie", at: a, length: b.minus(a), copy: 0, mark: "", strength: "", attributes: "", of: new Set([head]) } : { kind: "note", at: a, length: b.minus(a), copy: 0, ...sound };
      head ??= cell;
      this.#insert(cells, cell);
      from = stop;
    }
    // A bar that repeats cannot hold both the start of a sound and what goes on over it.
    if (head && !this.#read(this.slots[this.#bar(at)]).includes(head)) refuse("repeat");
  }
  /** Takes a sound out, with every `~` that goes on with it. */
  #take(place: Place) {
    const { cell } = place, rest = (c: Cell) => { Object.assign(c, { kind: "rest", mark: "", strength: "", attributes: "" }); delete c.node; delete c.words; delete c.sound; delete c.of; delete c.id; delete c.like; delete c.held; delete c.born; };
    for (const cells of this.#cells.values()) for (const c of cells) if (c.kind === "tie" && c.of?.has(cell)) rest(c);
    rest(cell);
  }

  /** A new note. At the start of another one it joins it, and the two make a chord. */
  add(at: Ratio, length: Ratio, pitch: number, strength = "", born?: string) {
    if (pitch < 0 || pitch > 127) refuse("outside");
    const slot = this.#bar(at), rest = at.minus(this.size.times(ratio(slot))), there = this.#open(slot).find((c) => c.kind === "note" && c.at.compare(rest) === 0);
    if (there?.words && there.sound === undefined) {
      if (there.words.some((w) => pitchOf(w) === pitch)) refuse("taken");
      there.words = [...there.words, wordOf(pitch, this.#flats)].sort((a, b) => pitchOf(a) - pitchOf(b));
      return this;
    }
    if (there) refuse("tone");
    this.#put(at, length, { words: [wordOf(pitch, this.#flats)], mark: "", strength, attributes: "", ...(born && { born }) });
    return this;
  }
  /** Notes out of their chords, or whole sounds when the pick has no pitch. */
  remove(picks: readonly Pick[]) { for (const p of picks) this.#lift(p); return this; }
  #lift(pick: Pick): { at: Ratio; length: Ratio; sound: Sounding } {
    const place = this.#find(pick.at), { cell } = place, length = this.#length(place), { mark, strength, attributes } = cell, own = keepsake(cell);
    if (pick.pitch !== undefined && cell.sound === undefined) {
      const word = cell.words!.find((w) => pitchOf(w) === pick.pitch) ?? refuse("gone");
      if (cell.words!.length > 1) { cell.words = cell.words!.filter((w) => w !== word); return { at: pick.at, length, sound: { words: [word], mark, strength, attributes, ...copied(cell) } }; }
    }
    const sound = { ...(cell.words && { words: cell.words }), ...(cell.sound !== undefined && { sound: cell.sound }), mark, strength, attributes, ...own };
    this.#take(place);
    return { at: pick.at, length, sound };
  }
  /** Moves notes in time and pitch. `copy` leaves them where they are, too. */
  move(picks: readonly Pick[], by: Ratio, steps: number, copy = false) {
    if (!by.n && !copy) {
      for (const p of picks) {
        const { cell } = this.#find(p.at);
        if (!cell.words || cell.sound !== undefined) refuse("tone");
        const next = cell.words!.map((w) => (p.pitch === undefined || pitchOf(w) === p.pitch ? this.#word(pitchOf(w) + steps, w, steps) : w)).sort((a, b) => pitchOf(a) - pitchOf(b));
        if (new Set(next.map(pitchOf)).size < next.length) refuse("taken");
        cell.words = next;
      }
      return this;
    }
    // Everything leaves its place before anything arrives, so that a line can move by less than its length.
    const taken = copy ? picks.map((p) => { const place = this.#find(p.at), { cell } = place, words = cell.words?.filter((w) => p.pitch === undefined || cell.sound !== undefined || pitchOf(w) === p.pitch); return { at: p.at, length: this.#length(place), sound: { ...cell, id: undefined, ...copied(cell), ...(words && { words }) } as Sounding }; }) : picks.map((p) => this.#lift(p));
    const joined: typeof taken = [];
    for (const t of taken.sort((a, b) => a.at.compare(b.at))) {
      const one = joined.find((j) => j.at.compare(t.at) === 0);
      if (one?.sound.words && t.sound.words && one.sound.sound === undefined) one.sound = { ...one.sound, ...keepsake(t.sound), words: [...one.sound.words, ...t.sound.words].sort((a, b) => pitchOf(a) - pitchOf(b)) }; else joined.push(t);
    }
    for (const { at, length, sound } of joined) {
      if (steps && sound.sound !== undefined) refuse("tone");
      const { words, mark, strength, attributes } = sound, own = keepsake(sound), next = steps ? words!.map((w) => this.#word(pitchOf(w) + steps, w, steps)) : words, to = at.plus(by);
      if (to.n < 0) refuse("outside");
      // It joins what begins at the same time.
      const slot = this.#bar(to), rest = to.minus(this.size.times(ratio(slot))), there = this.#open(slot).find((c) => c.kind === "note" && c.at.compare(rest) === 0);
      if (there?.words && there.sound === undefined && next && sound.sound === undefined) {
        const all = [...there.words, ...next].sort((a, b) => pitchOf(a) - pitchOf(b));
        if (new Set(all.map(pitchOf)).size < all.length) refuse("taken");
        there.words = all;
      } else this.#put(to, length, { ...(next && { words: next }), ...(sound.sound !== undefined && { sound: sound.sound }), mark, strength, attributes, ...own });
    }
    return this;
  }
  #word(pitch: number, was: Word, steps: number): Word {
    if (pitch < 0 || pitch > 127) refuse("outside");
    // An octave keeps the way a note is written.
    if (steps % 12 === 0) return { ...was, octave: was.octave + steps / 12, ...(steps && { text: undefined }) };
    return wordOf(pitch, this.#flats || /.b/.test(was.name));
  }
  /** Makes whole sounds longer or shorter. */
  resize(times: readonly Ratio[], by: Ratio) {
    for (const at of times) {
      const { length } = this.lengthAt(at), next = length.plus(by);
      if (next.n <= 0) refuse("cannot");
      const { sound } = this.#lift({ at });
      this.#put(at, next, sound);
    }
    return this;
  }
  /** Cuts a sound in two. The second one holds the word of the first one. `attributes` are the ones of both. */
  split(at: Ratio, cut: Ratio, attributes: readonly [string, string]) {
    const { length } = this.lengthAt(at), rest = at.plus(length).minus(cut);
    if (cut.compare(at) <= 0 || rest.n <= 0) refuse("cannot");
    const { sound } = this.#lift({ at }), { id: _id, like: _like, born: _born, ...plain } = sound;
    this.#put(at, cut.minus(at), { ...sound, attributes: attributes[0] });
    this.#put(cut, rest, { ...plain, mark: "", attributes: attributes[1], held: true });
    return this;
  }
  lengthAt(at: Ratio) { const place = this.#find(at); return { length: this.#length(place) }; }
  /** Sets the mark, the strength or the attributes of whole sounds, as they are written: `>`, `!mf`, `{ gate: 0.8 }`. */
  mark(times: readonly Ratio[], what: Partial<Record<"mark" | "strength" | "attributes", string>>) { for (const at of times) Object.assign(this.#find(at).cell, what); return this; }

  /** Lets a note follow the chords, as `root`, `fifth` and so on, or gives it a pitch of its own again. */
  follow(at: Ratio, tone: string | null, value: number) {
    const { cell } = this.#find(at);
    if (cell.words?.length !== 1) refuse("tone");
    if (tone) { cell.words = [{ name: tone, octave: value }]; cell.sound = `${tone}${value}`; } else { cell.words = [wordOf(value, this.#flats)]; delete cell.sound; }
    return this;
  }

  changes(): Change[] {
    this.#mend();
    const out: Change[] = this.#around ? wordsFollow(this.#source, this.#file, this.#cells, this.#around) : [];
    for (const slot of this.slots) {
      const cells = slot.bar && this.#cells.get(slot.bar);
      if (!cells) continue;
      this.#cells.delete(slot.bar!);
      if (!cells.some((c) => c.closed)) out.push(...writeCells(this.#source, slot, cells, this.size));
    }
    return out;
  }
  /** A `~` whose note is gone becomes a rest. */
  #mend() {
    let last: Cell | undefined;
    for (const slot of this.slots) {
      if (slot.start) last = undefined;
      if (!slot.bar) { last = undefined; continue; }
      for (const c of this.#read(slot)) {
        if (c.kind === "tie") { if (c.of?.size && (!last || !c.of.has(last))) { c.kind = "rest"; delete c.node; last = undefined; } } else if (c.kind === "note") last = c; else if (c.kind === "rest") last = undefined;
      }
    }
  }
}
/** What tells which word a sound has. */
const keepsake = ({ id, like, held, born }: Partial<Cell>) => ({ ...(id !== undefined && { id }), ...(like !== undefined && { like }), ...(held && { held }), ...(born && { born }) });
const copied = ({ id, like, held, born }: Cell) => { const from = id ?? like; return from !== undefined ? { like: from } : { ...(held && { held }), ...(born && { born }) }; };
/** What a cell sounds like, without its place. */
type Sounding = Omit<Cell, "kind" | "at" | "length" | "copy" | "node" | "of">;
