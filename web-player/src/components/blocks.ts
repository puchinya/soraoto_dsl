// Repeats and variables of the open clip: what the bands over its bars say, and what can be done with bars.
import { type Mark, dropBars, makeVariable, phrases, putVariable, repeatBars, setTimes, unfold } from "../edit/repeats.ts";
import { checkName, freshName } from "../edit/structure.ts";
import { type Entry, type Field, useDesk } from "../stores/desk.ts";
import { useSession } from "../stores/session.ts";
import { said, t, useActions } from "./actions.ts";
import { useOrigin } from "./origin.ts";

/** One band. `from` and `to` are quarter notes from the start of the section. */
export interface Band { from: number; to: number; row: number; label: string; name: boolean; mark: Mark }
const ROWS = 4;

export function useBlocks() {
  const desk = useDesk(), store = useSession(), origin = useOrigin(), actions = useActions();
  const labelOf = (m: Mark) => { const often = m.times > 1 ? ` ×${m.times}` : "", text = m.kind === "fragment" ? `${m.name}${often}` : m.kind === "loop" ? t("blocks.toEnd") : `${t("blocks.repeat")}${often}`; return m.lanes ? `${text} · ${m.lanes.join(", ")}` : text; };
  /** Bands side by side where they fit. What is inside of another stands under it. */
  function bands(marks: readonly Mark[], size: number): Band[] {
    const ends: number[] = [], out: Band[] = [];
    for (const m of [...marks].sort((a, b) => a.depth - b.depth || a.from - b.from)) {
      let row = m.depth;
      while ((ends[row] ?? 0) > m.from + 1e-6) row++;
      if (row >= ROWS) continue;
      ends[row] = m.to;
      out.push({ from: m.from * size, to: m.to * size, row, label: labelOf(m), name: m.kind === "fragment", mark: m });
    }
    return out;
  }
  /** Bars that the ruler has marked, or else the one given. */
  function range(bar: number): { from: number; to: number } {
    const { loop } = store.state, p = desk.played(), size = desk.barSize(), bars = desk.barsOf(desk.section);
    if (loop && p && loop.from >= p.from - 1e-6 && loop.to <= p.from + bars * size + 1e-6 && loop.to - loop.from < bars * size - 1e-6) return { from: Math.floor((loop.from - p.from) / size + 1e-6), to: Math.ceil((loop.to - p.from) / size - 1e-6) };
    const at = Math.max(0, Math.min(bars - 1, bar));
    return { from: at, to: at + 1 };
  }
  const where = (voice?: string) => origin.where(voice);
  const fields = (r: { from: number; to: number }): Field[] => { const max = desk.barsOf(desk.section); return [{ name: "from", label: t("blocks.from"), value: String(r.from + 1), kind: "number", min: 1, max }, { name: "to", label: t("blocks.to"), value: String(r.to), kind: "number", min: 1, max }]; };
  const read = (v: Record<string, string>) => ({ a: Number(v.from) - 1, count: Number(v.to) - Number(v.from) + 1 });
  const wrong = (v: Record<string, string>) => { const { a, count } = read(v), bars = desk.barsOf(desk.section); return Number.isInteger(a) && Number.isInteger(count) && a >= 0 && count >= 1 && a + count <= bars ? null : t("blocks.outside", { n: bars }); };
  const often = (max: number) => [...Array.from({ length: Math.max(0, max - 1) }, (_, i) => ({ value: String(i + 2), label: t("blocks.times", { n: i + 2 }) })), { value: "end", label: t("blocks.toEnd") }];
  const count = (v: string) => (v === "end" ? "end" as const : Number(v));

  async function repeat(bar: number, voice?: string) {
    const bars = desk.barsOf(desk.section), r = range(bar);
    const v = await desk.ask({ title: t("blocks.repeatBars"), text: t("blocks.repeatNote"), ok: t("blocks.repeatDo"), fields: [...fields(r), { name: "times", label: t("blocks.often"), value: "end", options: often(bars) }], check: (v) => { const { a, count: n } = read(v), max = Math.floor((bars - a) / n); return wrong(v) ?? (v.times === "end" ? (bars - a > n ? null : t("blocks.noRoom")) : Number(v.times) <= max ? null : max > 1 ? t("blocks.most", { n: max }) : t("blocks.noRoom")); } });
    if (v) { const { a, count: n } = read(v); await desk.edit((s, f) => repeatBars(s, f, where(voice), a, n, count(v.times)), said("repeated")); }
  }
  async function name(bar: number, voice?: string) {
    const free = (() => { try { checkName(desk.file, "riff", "definition"); return "riff"; } catch { return freshName(desk.file, "riff", "definition"); } })();
    const v = await desk.ask({ title: t("blocks.name"), text: t("blocks.nameNote"), ok: t("blocks.nameDo"), fields: [{ name: "name", label: t("blocks.nameOf"), value: free }, ...fields(range(bar))], check: (v) => wrong(v) ?? actions.tried((n: string) => makeVariable(desk.source, desk.file, where(voice), read(v).a, read(v).count, n))(v.name) });
    if (v) await desk.edit((s, f) => makeVariable(s, f, where(voice), read(v).a, read(v).count, v.name), said("named", { name: v.name }));
  }
  const known = () => phrases(desk.file, desk.laned.get(desk.channel) ?? false);
  async function put(bar: number, voice?: string) {
    const all = known(), max = desk.barsOf(desk.section), v = await desk.ask({ title: t("blocks.put"), text: t("blocks.putNote"), ok: t("blocks.putDo"), fields: [{ name: "name", label: t("blocks.which"), value: all[0], options: all.map((n) => ({ value: n, label: n })) }, { name: "from", label: t("blocks.from"), value: String(range(bar).from + 1), kind: "number", min: 1, max }], check: (v) => actions.tried((n: string) => putVariable(desk.source, desk.file, where(voice), Number(v.from) - 1, n))(v.name) });
    if (v) await desk.edit((s, f) => putVariable(s, f, where(voice), Number(v.from) - 1, v.name), said("varPut", { name: v.name }));
  }
  /** What can be done with bars that stand for themselves. */
  const entries = (bar: number, voice?: string): Entry[] => [
    { label: `${t("blocks.repeatBars")}…`, icon: "loop", run: () => void repeat(bar, voice) },
    { label: `${t("blocks.name")}…`, icon: "definitions", run: () => void name(bar, voice) },
    { label: `${t("blocks.put")}…`, icon: "import", off: !known().length, run: () => void put(bar, voice) },
  ];
  async function timesOf(m: Mark, voice?: string) {
    const max = Math.floor((desk.barsOf(desk.section) - m.from) / m.size), v = await desk.ask({ title: t("blocks.change"), text: t("blocks.changeNote"), ok: t("blocks.changeDo"), fields: [{ name: "times", label: t("blocks.often"), value: m.kind === "loop" ? "end" : String(m.times), options: often(Math.max(max, m.times)) }] });
    if (v) await desk.edit((s, f) => setTimes(s, f, where(voice), m, count(v.times)), said("repeated"));
  }
  /** What can be done with a band. */
  function menu(m: Mark, voice?: string): (Entry | null)[] {
    const whole = Number.isInteger(m.from) && Number.isInteger(m.to), open = m.kind === "fragment" ? origin.entries(Math.floor(m.from), m.name, voice).slice(0, 1) : [];
    if (m.depth || !whole) return open.length ? open : origin.entries(Math.floor(m.from), undefined, voice);
    return [...open, { label: `${t(m.kind === "fragment" && m.times === 1 ? "blocks.repeatIt" : "blocks.change")}…`, icon: "loop", run: () => void timesOf(m, voice) }, { label: t(m.kind === "fragment" ? "blocks.unname" : "blocks.unfold"), icon: "notes", run: () => void desk.edit((s, f) => unfold(s, f, where(voice), m), said("writtenOut")) }, null, { label: t("blocks.drop"), icon: "trash", red: true, run: () => void desk.edit((s, f) => dropBars(s, f, where(voice), m)) }];
  }
  return { bands, entries, menu, repeat, range };
}
