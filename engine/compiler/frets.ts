// Chords on the neck of a guitar (spec §19.6.1, §19.8.11). A shape has the fret of each string from the thinnest one on, and -1 for a string that does not sound.
import type { Chord } from "./events.ts";
import { type Context, MOST, mod } from "./values.ts";

export interface Limits { frets: number; span: number; open: boolean; gaps: boolean; bass: boolean }
/** What a shape can be chosen by. Less is better. */
export const COSTS = ["move", "changes", "shift", "high", "width", "muted", "sum", "lost"];

const classesOf = (c: Chord, degrees?: number[]) => c.tones.reduce((set, t) => (!degrees || degrees.includes(t.degree) ? set | 1 << mod(c.root + t.semitones) : set), 0);
const bits = (x: number) => { let n = 0; for (; x; x &= x - 1) n++; return n; };
/** Whether nothing may sound under this class: a bass note that is no tone of the chord, as in Am/G, is only at the bottom. */
const under = (c: Chord, pc: number) => pc >= 0 && !(c.mask >> pc & 1);
/** The frets that may sound on each string. */
const rowsOf = (c: Chord, tuning: number[], { frets, open, bass }: Limits) => tuning.map((p) => { const row: number[] = []; for (let f = open ? 0 : 1; f <= Math.min(frets, 127); f++) if (c.mask >> mod(p + f) & 1 || (bass && mod(p + f) === mod(c.bass))) row.push(f); return row; });

/** Every shape of a chord, in the order of the frets. Undefined if there is no end of them. */
export function shapes(c: Chord, tuning: number[], limits: Limits): number[][] | undefined {
  const { span, gaps, bass } = limits, strings = tuning.length, out: number[][] = [], pick: number[] = [], rows = rowsOf(c, tuning, limits), need = classesOf(c, [1, 3, 7]);
  let looked = 0;
  // `has` are the pitch classes so far, `sounding` the strings with one, `end` the last of them and `lowest` its class.
  const search = (low: number, high: number, has: number, sounding: number, end: number, lowest: number) => {
    const s = pick.length;
    if (++looked > MOST) return;
    if (s === strings) { if (sounding >= 3 && !(need & ~has) && (!bass || lowest === mod(c.bass))) out.push([...pick]); return; }
    if (sounding + strings - s < 3) return;
    pick.push(-1); search(low, high, has, sounding, end, lowest); pick.pop();
    if (sounding === 6 || under(c, lowest) || (!gaps && sounding && end !== s - 1)) return;
    for (const f of rows[s]) {
      const a = f ? Math.min(low, f) : low, b = Math.max(high, f);
      if (b && b - a > span) { if (f > high) break; continue; }
      const pc = mod(tuning[s] + f);
      pick.push(f); search(a, b, has | 1 << pc, sounding + 1, s, pc); pick.pop();
    }
  };
  search(Infinity, 0, 0, 0, 0, -1);
  return looked > MOST ? undefined : out;
}

/** What is known of a start of a shape. Nothing here gets less with more strings. */
interface Sums { high: number; width: number; muted: number; sum: number; move: number; changes: number }
/** The best shape, or null if there is none. `by` has the costs in their order, where `a+b` is a sum, and the frets decide between equal ones. Undefined if the search has no end. */
export function best(c: Chord, tuning: number[], limits: Limits, by: string[], before: number[] | undefined, context: Context): number[] | null | undefined {
  const known = (context.shapes ??= new Map()), key = JSON.stringify([c.root, c.bass, c.tones.map((t) => [t.degree, t.semitones]), tuning, limits, by, before]);
  if (!known.has(key)) known.set(key, choose(c, tuning, limits, by, before));
  return known.get(key);
}
function choose(c: Chord, tuning: number[], limits: Limits, by: string[], before: number[] | undefined): number[] | null | undefined {
  const { span, gaps, bass } = limits, strings = tuning.length, rows = rowsOf(c, tuning, limits), need = classesOf(c, [1, 3, 7]), all = classesOf(c), terms = by.map((x) => x.split("+")), pick: number[] = [];
  const held = before?.filter((f) => f > 0), position = held?.length ? Math.min(...held) : 0;
  let found: number[] | null = null, least: number[] = [], looked = 0;
  const cost = (name: string, s: Sums, low: number, has: number, done: boolean) => (name === "shift" ? (done && before ? Math.abs((s.high && low) - position) : 0) : name === "lost" ? (done ? bits(all & ~has) : 0) : s[name as keyof Sums]);
  const search = (s: Sums, low: number, has: number, sounding: number, end: number, lowest: number) => {
    const at = pick.length, done = at === strings;
    if (++looked > MOST || sounding + strings - at < 3 || (done && (need & ~has || (bass && lowest !== mod(c.bass))))) return;
    const costs: number[] = [];
    // A start that is worse already ends here.
    for (let i = 0, better = !found; i < terms.length; i++) {
      let x = 0;
      for (const name of terms[i]) x += cost(name, s, low, has, done);
      if (!better) { if (x > least[i]) return; better = x < least[i]; }
      costs.push(x);
    }
    if (done) {
      if (found && costs.every((x, i) => x === least[i])) { const i = pick.findIndex((f, i) => f !== found![i]); if (pick[i] > found[i]) return; }
      found = [...pick]; least = costs;
      return;
    }
    const was = before?.[at] ?? -1;
    pick.push(-1); search({ ...s, muted: s.muted + 1, changes: s.changes + (was >= 0 ? 1 : 0) }, low, has, sounding, end, lowest); pick.pop();
    if (sounding === 6 || under(c, lowest) || (!gaps && sounding && end !== at - 1)) return;
    for (const f of rows[at]) {
      const a = f ? Math.min(low, f) : low, b = Math.max(s.high, f), pc = mod(tuning[at] + f);
      if (b && b - a > span) { if (f > s.high) break; continue; }
      pick.push(f);
      search({ high: b, width: b && b - a, muted: s.muted, sum: s.sum + f, move: s.move + (was >= 0 ? Math.abs(f - was) : 0), changes: s.changes + (before && was < 0 ? 1 : 0) }, a, has | 1 << pc, sounding + 1, at, pc);
      pick.pop();
    }
  };
  search({ high: 0, width: 0, muted: 0, sum: 0, move: 0, changes: 0 }, Infinity, 0, 0, 0, -1);
  return looked > MOST ? undefined : found;
}

/** The shapes that players learn first, from the thickest string on, by the steps of the chord and the string with the root. The ones of E, A and D also move up the neck. */
const FORMS: Record<string, Record<string, string>> = {
  "0,4,7": { E: "022100", A: "x02220", D: "xx0232", C: "x32010", G: "320003" }, "0,3,7": { E: "022000", A: "x02210", D: "xx0231" },
  "0,4,7,10": { E: "020100", A: "x02020", D: "xx0212", C: "x32310", G: "320001", B: "x21202" }, "0,4,7,11": { E: "021100", A: "x02120", D: "xx0222", C: "x32000", G: "320002" },
  "0,3,7,10": { E: "020000", A: "x02010", D: "xx0211" }, "0,5,7": { E: "022200", A: "x02230", D: "xx0233", C: "x33011", G: "330013" },
  "0,2,7": { A: "x02200", D: "xx0230" }, "0,2,4,7": { C: "x32030", G: "320203" },
};
const ROOTS: Record<string, number> = { E: 4, A: 9, D: 2, C: 0, G: 7, B: 11 }, STRINGS = [64, 59, 55, 50, 45, 40];
const SEARCH = { open: true, gaps: false, bass: true }, BY = ["lost", "muted+high", "muted", "sum"];
/** The usual shape of a chord, wherever it stands: one of the forms in its lowest place, else the best one of a search. */
export function usual(c: Chord, tuning: number[], frets: number, span: number, context: Context): number[] | null | undefined {
  const by = tuning[5] - STRINGS[5];
  if (c.bass === c.root && tuning.length === 6 && tuning.every((p, i) => p - STRINGS[i] === by)) {
    const forms = FORMS[[...new Set(c.tones.map((t) => mod(t.semitones)))].sort((a, b) => a - b).join()] ?? {};
    const places = Object.entries(forms).map(([root, form]) => ({ root, form, up: mod(c.root - by - ROOTS[root]) })).filter((x) => !x.up || "EAD".includes(x.root)).sort((a, b) => a.up - b.up);
    for (const { form, up } of places) { const shape = [...form].reverse().map((f) => (f === "x" ? -1 : +f + up)); if (Math.max(...shape) <= frets && span >= 3) return shape; }
  }
  const found = best(c, tuning, { ...SEARCH, frets, span }, BY, undefined, context);
  return found === null ? best(c, tuning, { open: true, gaps: true, bass: false, frets, span }, BY, undefined, context) : found;
}
/** A shape without open strings that can move along the neck, near the one before. */
export const closed = (c: Chord, tuning: number[], frets: number, span: number, before: number[] | undefined, context: Context) => best(c, tuning, { open: false, gaps: false, bass: true, frets, span }, before ? ["shift+width", "width", "muted", "high", "sum"] : ["high", "width", "muted", "sum"], before, context);
