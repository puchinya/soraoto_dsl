// Sums up a run, or puts two of them side by side. Says how much the runs of one task differ, as an AI does not do the same twice.
//   node bench/report.ts <results.json> [<newer results.json>]
import { readFileSync } from "node:fs";
import type { Conditions, Result } from "./run.ts";

export interface Run { conditions: Conditions; results: Result[] }
/** The values of a result, and whether they are numbers of the work or of the song. */
export function valuesOf({ agent, grade }: Result): Record<string, number | undefined> {
  return {
    "done %": grade.done ? 100 : 0, "compiles %": grade.compiles ? 100 : 0, "timeouts or failures %": agent.ended === "done" ? 0 : 100, calls: grade.calls, "wrong calls": grade.wrong_calls, "answers with mistakes": grade.checks_with_mistakes, edits: grade.edits, seconds: agent.seconds, "seconds in tools": grade.tool_seconds,
    "tokens in": agent.tokens_in, "tokens cached": agent.tokens_cached, "tokens out": agent.tokens_out, "cost USD": agent.cost_usd, ...Object.fromEntries(Object.entries(grade.song).map(([k, v]) => [`song: ${k}`, v])),
  };
}
export interface Spread { n: number; mean: number; sd: number }
export function spreadOf(list: readonly (number | undefined)[]): Spread | null {
  const x = list.filter((v) => v !== undefined), mean = x.reduce((a, b) => a + b, 0) / x.length;
  return x.length ? { n: x.length, mean, sd: x.length > 1 ? Math.sqrt(x.reduce((s, v) => s + (v - mean) ** 2, 0) / (x.length - 1)) : NaN } : null;
}
const said = (x: number) => (Number.isNaN(x) ? "?" : Math.abs(x) >= 1000 ? Math.round(x).toLocaleString("en-US") : `${+x.toFixed(2)}`), cell = (s: Spread | null | undefined) => (s ? `${said(s.mean)} ± ${said(s.sd)} (${s.n})` : "–");
const table = (rows: string[][]) => rows.map((r, i) => `| ${r.join(" | ")} |${i ? "" : `\n|${r.map(() => "---").join("|")}|`}`).join("\n");

export function report(a: Run, b?: Run): string {
  const runs = b ? [a, b] : [a], out: string[] = [], about: (keyof Conditions)[] = ["label", "date", "app", "app_changed", "grader", "agent", "model", "times", "budget_usd", "minutes"];
  out.push(table([["", ...runs.map((r) => r.conditions.label)], ...about.slice(1).map((k) => [k, ...runs.map((r) => String(r.conditions[k]))])]));
  if (b) {
    const other = (["grader", "agent", "model", "budget_usd", "minutes", "rules"] as const).filter((k) => a.conditions[k] !== b.conditions[k]);
    if (other.length) out.push(`**Not under the same conditions: ${other.join(", ")}.** What differs may come from that.`);
  }
  // Only tasks that both did can be compared.
  const tasks = [...new Set(a.results.map((r) => r.task))].filter((t) => runs.every((r) => r.results.some((x) => x.task === t))), of = (r: Run, task?: string) => r.results.filter((x) => (task ? x.task === task : tasks.includes(x.task))).map(valuesOf);
  for (const task of [undefined, ...tasks]) {
    const sides = runs.map((r) => of(r, task)), keys = [...new Set(sides.flat().flatMap((v) => Object.keys(v)))].filter((k) => task || !k.startsWith("song: "));
    out.push(`## ${task ?? "All tasks"}`, table([["", ...runs.map((r) => r.conditions.label), ...(b ? ["difference"] : [])], ...keys.map((k) => {
      const s = sides.map((side) => spreadOf(side.map((v) => v[k]))), [x, y] = s, sure = x && y && x.n > 1 && y.n > 1 && Math.abs(y.mean - x.mean) > 2 * Math.sqrt(x.sd ** 2 / x.n + y.sd ** 2 / y.n);
      return [k, ...s.map(cell), ...(b ? [x && y ? `${y.mean > x.mean ? "+" : ""}${said(y.mean - x.mean)}${sure ? "" : " (within what differs by itself, or too few runs)"}` : "–"] : [])];
    })]));
    if (task) { const why = runs.flatMap((r) => r.results.filter((x) => x.task === task && x.grade.unmet.length).map((x) => `- ${r.conditions.label} ${x.run}: ${x.grade.unmet.join(", ")}`)); if (why.length) out.push(why.join("\n")); }
  }
  return out.join("\n\n");
}
if (import.meta.main) {
  const [a, b] = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, "utf8")) as Run);
  if (!a) { console.error("node bench/report.ts <results.json> [<newer results.json>]"); process.exit(1); }
  console.log(report(a, b));
}
