// Words under the notes of a part (spec §39.8). They follow their notes when the notes change.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Syllable, syllables } from "../../../engine/compiler/lyrics.ts";
import { type Ratio, ZERO } from "../../../engine/compiler/ratio.ts";
import { type Cell, type NoteBar, type Slot, cellsOf, fragment, headOf, partSlots } from "./bars.ts";
import { type Change, Refused, append, refuse } from "./text.ts";
import { type Song, barLength, chain, letOf, sectionOf, sectionsOf, writtenPart } from "./tree.ts";

type Item = Extract<A.SectionItem, { kind: "words" }>;
export interface Sung { section: string; track: string; voice?: string; verse?: number }
/** What the words need to know about the song beside its text. */
export interface Around { bars(section: string): number; /** Of the track, or else of the page. */ language: string }
/** A note that takes a word. A bar that repeats has the same `id` more than once. */
interface Row { cell: Pick<Cell, "id" | "like" | "held" | "born">; /** Which note of a fragment. */ part: number; bar: number; /** It stands in the pickup. */ early?: true }

// The notes ----------------------------------------------------------------------------------------------------------

/** How many notes a cell sounds one after another, or undefined when the text does not say. */
function many(source: string, file: Song, sections: readonly A.Section[], cell: Cell, depth = 0): number | undefined {
  if (cell.closed || depth > 8) return;
  const ref = cell.fragment === undefined ? undefined : (cell.node as A.Note).sound, inner = ref?.kind === "ref" ? fragment(file, sections, ref) : undefined;
  if (!inner) return 1;
  const tail = inner.items.find((i) => i.kind === "tail");
  if (!tail) return 0;
  let sum = 0;
  for (const c of cellsOf(source, file, { bar: tail as unknown as NoteBar, frame: headOf(inner, { sections: [...sections] }), start: true, plain: false }, ZERO)) {
    if (c.kind !== "note") continue;
    const n = many(source, file, sections, c, depth + 1);
    if (n === undefined) return;
    sum += n;
  }
  return sum;
}
type Reader = (slot: Slot, size: Ratio) => Cell[];
/** The notes of a part, or of one voice in it, that take words, in time. Undefined when the text alone does not say which ones there are. */
const rowsOf = (...a: Parameters<typeof rowsIn>) => { try { return rowsIn(...a); } catch (e) { if (e instanceof Refused) return; throw e; } };
function rowsIn(source: string, file: Song, { section, track, voice }: Sung, bars: number, read: Reader): Row[] | undefined {
  const slots = partSlots(file, section, track, bars, voice), size = barLength(file, section);
  const { pattern, section: home } = writtenPart(file, section, track)!, sections = [sectionOf(file, section), home], outer = headOf(pattern, { sections });
  const own = voice ? pattern.items.find((i): i is Extract<A.Common, { kind: "voice" }> => i.kind === "voice" && i.name.text === voice)!.pattern : pattern;
  if (own.items.some((i) => i.kind === "free")) return;
  const out: Row[] = [];
  const add = (cells: Cell[], bar: number, early?: true) => {
    for (const cell of cells) {
      if (cell.kind !== "note") continue;
      const n = many(source, file, sections, cell);
      if (n === undefined) return false;
      for (let part = 0; part < n; part++) out.push({ cell, part, bar, ...(early && { early }) });
    }
    return true;
  };
  for (const i of own.items) if (i.kind === "pickup") {
    // A pickup has bars, and notes after the last bar line.
    const frame = headOf(i.pattern, headOf(own, outer));
    for (const b of i.pattern.items) {
      if (b.kind === "bar" && !b.again || b.kind === "tail") { if (!add(cellsOf(source, file, { bar: b as unknown as NoteBar, frame, start: true, plain: false }, size), 0, true)) return; } else if (b.kind !== "unit" && b.kind !== "strength") return;
    }
  }
  for (const [bar, slot] of slots.entries()) if (slot.bar && !add(read(slot, size), bar)) return;
  return out;
}

// The words ----------------------------------------------------------------------------------------------------------

interface Piece extends Syllable { text: string; /** Blanks before it. */ gap: string }
interface Line { node: A.Text; pieces: Piece[]; /** Blanks at the end. */ end: string }
/** A unit with the marks after it, up to the next one. */
interface Unit { line: number; piece: number; kind: Syllable["kind"]; text: string; marks: string }
interface Block { sung: Sung; node: Item; lines: Line[]; units: Unit[]; prefix: boolean; language?: string }
const sings = (p: Syllable) => p.kind === "unit" || p.kind === "hold" || p.kind === "skip", bad = () => refuse("word");

/** The words of all sections. A section has the words of the one it is made from, too. */
function blocksOf(file: Song): { sung: Sung; node: Item }[] {
  return sectionsOf(file).flatMap((s) => {
    const all = new Map<string, { sung: Sung; node: Item }>();
    for (const c of chain(file, s.name.text)) for (const node of c.items) if (node.kind === "words") {
      const voice = node.lyrics.items.flatMap((i) => (i.kind === "setting" && i.name.text === "voice" && i.value.kind === "path" ? [i.value.text] : []))[0], sung = { section: s.name.text, track: node.target.text, verse: node.verse ?? 1, ...(voice && { voice }) }, key = `${sung.track} ${sung.verse} ${voice}`;
      if (!all.has(key)) all.set(key, { sung, node });
    }
    return [...all.values()];
  });
}
/** Reads the words of a block and of the fragments in it. Undefined when they cannot be read. */
function readBlock(file: Song, { sung, node }: { sung: Sung; node: Item }): Block | undefined {
  const out: Block = { sung, node, lines: [], units: [], prefix: false }, sections = chain(file, sung.section);
  const read = (lyrics: A.Lyrics, depth: number): boolean => lyrics.items.every((i) => {
    if (i.kind === "bad" || depth > 8) return false;
    if (i.kind === "ref") { const found = i.args ? undefined : letOf(file, sections, i.name)?.value; return found?.kind === "lyrics" && read(found, depth + 1); }
    if (i.kind === "setting") { if (i.name.text === "alignment") out.prefix = i.value.kind === "path" && i.value.text === "prefix"; if (i.name.text === "language" && i.value.kind === "string") out.language = i.value.value; return true; }
    const text = i.value.normalize("NFC"), pieces: Piece[] = [];
    let at = 0;
    for (const s of syllables(text, bad)) { pieces.push({ ...s, text: text.slice(s.from, s.to), gap: text.slice(at, s.from) }); at = s.to; }
    out.lines.push({ node: i, pieces, end: text.slice(at) });
    return true;
  });
  try { if (!read(node.lyrics, 0)) return; } catch (e) { if (e instanceof Refused) return; throw e; }
  out.lines.forEach(({ pieces }, line) => pieces.forEach((p, piece) => {
    if (sings(p)) out.units.push({ line, piece, kind: p.kind, text: p.text, marks: "" }); else if (out.units.length) out.units.at(-1)!.marks += p.text;
  }));
  return out;
}
/** What a new note sings, in the language of the words. */
export function firstWord(language: string, near = ""): string { return /^ja\b/i.test(language) || (!/^[a-z]{2}\b/i.test(language) && /[\p{sc=Hiragana}\p{sc=Katakana}]/u.test(near)) ? "ら" : "la"; }

/** What a note gets: the word that stands there, new text in its place, or new text of its own. */
type Next = { old: number; text?: string } | { text: string };
const kindOf = (n: Next | null, units: readonly Unit[]) => { if (!n) return; if (n.text === undefined) return units[(n as { old: number }).old].kind; return n.text.startsWith("_") ? "hold" : n.text.startsWith(".") && n.text.length === 1 ? "skip" : "unit"; };
/** Makes a list whole: nothing holds a word that is not there, and a note without words in the middle says so. */
function whole(list: (Next | null)[], units: readonly Unit[], first: string): Next[] {
  let end = list.length;
  while (end && !list[end - 1]) end--;
  const out: Next[] = [];
  for (const n of list.slice(0, end)) {
    const last = kindOf(out.at(-1) ?? null, units);
    out.push(!n ? { text: "." } : kindOf(n, units) === "hold" && (!last || last === "skip") ? { text: first } : n);
  }
  return out;
}
/** Gives each note its word again after the notes have changed. */
function follow(block: Block, before: readonly Row[], after: readonly Row[], first: string): Next[] {
  const { units } = block, known = new Map<string, number[]>(), short = units.length < before.length, seen = new Map<string, number>(), key = (id: string, part: number) => `${id} ${part}`;
  before.forEach((r, n) => { const k = key(r.cell.id!, r.part), all = known.get(k); if (all) all.push(n); else known.set(k, [n]); });
  const word = (n: number | undefined): Next | null => (n !== undefined && n < units.length ? { old: n } : null), copy = (n: number | undefined): Next | null => (n !== undefined && n < units.length ? { text: units[n].text } : null);
  let last = -1;
  const list = after.map(({ cell, part }, at): Next | null => {
    const id = cell.id ?? cell.like;
    let next: Next | null;
    if (cell.held) next = { text: "_" };
    else if (id !== undefined && known.has(key(id, part))) {
      const all = known.get(key(id, part))!, k = `${cell.id === undefined ? "copy" : ""}${key(id, part)}`, n = seen.get(k) ?? 0;
      seen.set(k, n + 1);
      next = cell.id !== undefined && n < all.length ? word(all[n]) : copy(all[Math.min(n, all.length - 1)]);
    } else next = { text: cell.born || first };
    if (next && ("old" in next || cell.born)) last = at;
    return next;
  });
  // Where the words had ended before, new notes have none either. A held note goes with the one before it.
  const out = list.map((n, at) => (short && at > last && n && !("old" in n) ? null : n));
  out.forEach((n, at) => { if (after[at].cell.held && kindOf(out[at - 1] ?? null, units) !== "unit" && kindOf(out[at - 1] ?? null, units) !== "hold") out[at] = out[at - 1] ? { text: "." } : null; });
  return [...whole(out, units, first), ...units.slice(before.length).map((_, n) => ({ old: before.length + n }))];
}

const same = (a: string, b: string) => { const cut = (t: string) => syllables(t, bad).map((s) => t.slice(s.from, s.to)); try { return cut(a + b).join("\n") === [...cut(a), ...cut(b)].join("\n"); } catch { return false; } };
/** The longest run of places that already stand in order. */
function steady(list: readonly Next[]): Set<number> {
  const at = list.flatMap((n, i) => ("old" in n ? [i] : [])), old = (i: number) => (list[i] as { old: number }).old, ends: number[] = [], back = new Map<number, number | undefined>();
  for (const i of at) { let lo = 0, hi = ends.length; while (lo < hi) { const m = (lo + hi) >> 1; if (old(ends[m]) < old(i)) lo = m + 1; else hi = m; } back.set(i, ends[lo - 1]); ends[lo] = i; }
  const out = new Set<number>();
  for (let i = ends.at(-1); i !== undefined; i = back.get(i)) out.add(i);
  return out;
}
/** The texts of a block with other words. Blanks and marks around what stays do not change. */
function lay(block: Block, list: readonly Next[]): string[] {
  const { lines, units } = block, stays = steady(list), kept = new Map<number, string | undefined>(), added = new Map<number, string[]>();
  let last = -1;
  list.forEach((n, i) => { if (stays.has(i)) { last = (n as { old: number }).old; kept.set(last, n.text); } else { const text = n.text ?? units[(n as { old: number }).old].text; added.set(last, [...added.get(last) ?? [], text]); } });
  let number = -1, sung = false, open = false, begun = false;
  return lines.map(({ pieces, end }) => {
    const out: { text: string; gap?: string }[] = [], pairs = pieces.filter((p, i) => i && sings(p) && sings(pieces[i - 1])), wide = pairs.filter((p) => p.gap).length * 2 > pairs.length;
    const put = (text: string, gap?: string) => { out.push({ text, ...(gap !== undefined && { gap }) }); sung = true; open = text.endsWith("/"); }, more = (from: number) => { for (const text of added.get(from) ?? []) put(text); added.delete(from); };
    // Blanks before a word that goes away stay for the next one.
    let over = false, blank = "";
    if (!begun && pieces.length) { more(-1); begun = true; }
    for (const p of pieces) {
      if (sings(p)) {
        number++;
        over = false;
        if (kept.has(number)) { const text = kept.get(number); over = text !== undefined; put(text ?? p.text, p.gap || blank); blank = ""; more(number); } else blank ||= p.gap;
      } else if (!over && !(p.kind === "word" && (!sung || open))) { out.push({ text: p.text, gap: p.gap }); blank = ""; if (p.kind === "word") open = true; }
    }
    let text = "";
    out.forEach((o, i) => {
      const before = out[i - 1]?.text ?? "", gap = i ? o.gap ?? (wide ? " " : "") : pieces[0]?.gap ?? "";
      text += (gap || !i || same(before, o.text) ? gap : " ") + o.text;
    });
    return text + end;
  }).map((text, i) => (i || !added.has(-1) ? text : added.get(-1)!.reduce((a, b) => a + (!a || same(a, b) ? "" : " ") + b, text)));
}
const quote = (text: string) => `"${text.replace(/["\\\n\r\t]/g, (c) => ({ "\n": "\\n", "\r": "\\r", "\t": "\\t" } as Record<string, string>)[c] ?? `\\${c}`).replace(/[\x00-\x1f]/g, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;
const count = (text: string) => syllables(text, bad).filter(sings).length;

/** Writes the words of some blocks. A fragment that others sing, too, keeps its number of notes. */
function written(source: string, blocks: readonly Block[], next: ReadonlyMap<Block, readonly Next[]>): Change[] {
  const texts = new Map<number, { node: A.Text; text: string }>(), out: Change[] = [];
  for (const [block, list] of next) {
    if (list.every((n, i) => "old" in n && n.old === i && n.text === undefined) && list.length === block.units.length) continue;
    if (!block.lines.length) { if (list.length) out.push(...append(source, block.node.lyrics, quote(joined(list.map((n) => n.text!))))); continue; }
    lay(block, list).forEach((text, i) => {
      const { node } = block.lines[i], had = texts.get(node.from);
      if (had && had.text !== text) refuse("words", block.node.target.text);
      texts.set(node.from, { node, text });
    });
  }
  for (const { node, text } of texts.values()) {
    const old = node.value.normalize("NFC");
    if (text === old) continue;
    // Whoever sings the same text without an edit of its own must still fit.
    if (count(text) !== count(old)) for (const b of blocks) {
      const list = next.get(b);
      if (b.lines.some((l) => l.node.from === node.from) && (!list || (list.length === b.units.length && list.every((n) => "old" in n)))) refuse("words", b.node.target.text);
    }
    out.push({ from: node.from, to: node.to, text: quote(text) });
  }
  return out;
}
const joined = (list: readonly string[]) => list.reduce((a, b) => a + (!a || same(a, b) ? "" : " ") + b, "");
const languageOf = (b: Block, around: Around) => firstWord(b.language ?? around.language, b.units.map((u) => u.text).join(""));

/** What changes in the words when `edited` has the notes of some bars. */
export function wordsFollow(source: string, file: Song, edited: ReadonlyMap<NoteBar, Cell[]>, around: Around): Change[] {
  const blocks = blocksOf(file).flatMap((b) => readBlock(file, b) ?? []), next = new Map<Block, Next[]>();
  for (const block of blocks) {
    const bars = around.bars(block.sung.section), old: Reader = (slot, size) => cellsOf(source, file, slot, size), before = rowsOf(source, file, block.sung, bars, old), after = rowsOf(source, file, block.sung, bars, (slot, size) => edited.get(slot.bar!) ?? old(slot, size));
    if (!before || !after || (before.length === after.length && before.every((r, i) => r.cell.id === after[i].cell.id && r.part === after[i].part))) continue;
    next.set(block, follow(block, before, after, languageOf(block, around)));
  }
  return next.size ? written(source, blocks, next) : [];
}

// What the page does with words -------------------------------------------------------------------------------------

/** `-` holds the note before, as in other editors. A hyphen inside a word stays. */
const holds = (text: string) => { let last; do { last = text; text = text.replace(/(^|[\s_\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}ー}|/])-(?=$|[\s_\-\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Han}|/])/gu, "$1_"); } while (text !== last); return text; };
/** Cuts what was typed into what each note sings, with the marks after it. */
export function typed(input: string): string[] {
  const text = holds(input.normalize("NFC")), out: string[] = [];
  let marks = "";
  for (const s of syllables(text, bad)) { const one = text.slice(s.from, s.to); if (sings(s)) { out.push(marks + one); marks = ""; } else if (out.length) out[out.length - 1] += one; else if (s.kind === "phrase") marks = one; }
  return out;
}
export interface Word { /** As it is typed: `-` for a held note. */ text: string; kind: "unit" | "hold" | "skip"; /** What a reader sees. It is empty where only a reading is sung. */ surface: string; /** How it is sung, when that is written. */ reading: string | null; /** `/` and `|` after it. */ marks: string }
export interface Words {
  /** For each note of `Notes.list()`, or null where the words have ended. */
  notes: (Word | null)[];
  /** Whether the page can say which note sings what. */
  known: boolean;
  /** There are words already. */
  own: boolean;
  /** How many places sing the same text. */
  shared: number;
}
const found = (file: Song, { section, track, voice, verse = 1 }: Sung) => blocksOf(file).find(({ sung }) => sung.section === section && sung.track === track && sung.verse === verse && (!sung.voice || !voice || sung.voice === voice));
/** The verses that a track has in a section. */
export const versesOf = (file: Song, { section, track, voice }: Sung) => [...new Set(blocksOf(file).filter(({ sung }) => sung.section === section && sung.track === track && (!sung.voice || !voice || sung.voice === voice)).map(({ sung }) => sung.verse!))].sort((a, b) => a - b);

function open(source: string, file: Song, sung: Sung, around: Around) {
  const rows = rowsOf(source, file, sung, around.bars(sung.section), (slot, size) => cellsOf(source, file, slot, size)), at = found(file, sung), block = at && readBlock(file, at);
  return { rows, at, block, ready: rows && (!at || block) };
}
/** What one unit of the words shows and how it is read. */
export function facesOf(text: string): { surface: string; reading: string | null } { const s = syllables(text, bad)[0]; return { surface: s?.surface ?? "", reading: s && s.kind === "unit" && /(^|[^{])(\{\{)*\{[^{]/.test(text) ? s.reading : null }; }
/** One unit with its reading, as it is written. Undefined when one note cannot sing it. */
export function wordFrom(surface: string, reading: string): string | undefined {
  const letters = (text: string) => text.replace(/[{}]/g, "$&$&"), text = letters(surface) + (reading ? `{${letters(reading)}}` : "");
  try { const all = syllables(text, bad); return all.length === 1 && all[0].kind === "unit" && all[0].surface === surface ? text : undefined; } catch { return; }
}
export function wordsOf(source: string, file: Song, sung: Sung, around: Around): Words {
  const { rows, at, block, ready } = open(source, file, sung, around);
  if (!ready) return { notes: [], known: false, own: !!at, shared: 0 };
  const units = block?.units ?? [], word = (n: number): Word | null => { const u = units[n]; return u ? { kind: u.kind as Word["kind"], text: (u.kind === "hold" ? "-" : u.text) + u.marks, marks: u.marks, ...(u.kind === "unit" ? facesOf(u.text) : { surface: "", reading: null }) } : null; };
  const nodes = new Set(block?.lines.map((l) => l.node.from)), shared = nodes.size ? blocksOf(file).filter((b) => readBlock(file, b)?.lines.some((l) => nodes.has(l.node.from))).length : 0;
  return { notes: rows!.flatMap((r, n) => (r.part || r.early ? [] : [word(n)])), known: true, own: !!at, shared };
}
/** Puts new words in the place of what stands there, and makes the block when there is none. */
function change(source: string, file: Song, sung: Sung, around: Around, edit: (list: (Next | null)[], first: string, note: (n: number) => number, units: readonly Unit[]) => (Next | null)[]): Change[] {
  const { rows, at, block, ready } = open(source, file, sung, around);
  if (!ready) return refuse("cannot");
  const units = block?.units ?? [], first = block ? languageOf(block, around) : firstWord(around.language), starts = rows!.flatMap((r, n) => (r.part || r.early ? [] : [n])), note = (n: number) => starts[n] ?? refuse("gone");
  if (block) {
    const list = edit(rows!.map((_, n) => (n < units.length ? { old: n } : null)), first, note, units);
    return written(source, blocksOf(file).flatMap((b) => (b.node === block.node && b.sung.section === sung.section ? [block] : readBlock(file, b) ?? [])), new Map([[block, [...whole(list, units, first), ...units.slice(rows!.length).map((_, n) => ({ old: rows!.length + n }))]]]));
  }
  if (at) return refuse("cannot");
  const list = whole(edit(rows!.map(() => ({ text: first })), first, note, []), [], first).map((n) => n.text!), bars: string[][] = [];
  list.forEach((text, n) => { (bars[rows![n].early ? 0 : rows![n].bar] ??= []).push(text); });
  const section = sectionOf(file, sung.section), body = `${sung.voice ? `voice: ${sung.voice} ` : ""}${bars.filter(Boolean).map((b) => quote(joined(b))).join(" ")}`;
  return append(source, section, `${sung.track}.lyrics ${(sung.verse ?? 1) > 1 ? `${sung.verse} ` : ""}{ ${body} }`);
}
/** Gives a note its word. More than one go to the notes after it. An empty one is a note without words. */
export function sing(source: string, file: Song, sung: Sung, around: Around, at: number, input: string): Change[] {
  const words = typed(input);
  return change(source, file, sung, around, (list, _, note) => {
    const from = note(at), all = words.length ? words : ["."];
    if (from + all.length > list.length) refuse("long", String(from + all.length - list.length));
    if (all[0].startsWith("_") && !from) refuse("hold");
    return list.map((n, i) => (i < from || i >= from + all.length ? n : { ...(n && "old" in n && { old: n.old }), text: all[i - from] }));
  });
}
/** Moves the words from a note on by one note. The last one falls off, or gets a new one. */
export function shift(source: string, file: Song, sung: Sung, around: Around, at: number, later: boolean): Change[] {
  return change(source, file, sung, around, (list, first, note, units) => {
    const from = note(at), texts = list.map((n) => (n ? n.text ?? units[(n as { old: number }).old].text : null)), moved = later ? [...texts.slice(0, from), first, ...texts.slice(from, -1)] : [...texts.slice(0, from), ...texts.slice(from + 1), texts.at(-1) === null ? null : first];
    return list.map((n, i) => { const text = moved[i]; return text === null ? null : n && "old" in n ? (text === texts[i] ? n : { old: n.old, text: text + units[n.old].marks }) : { text }; });
  });
}
