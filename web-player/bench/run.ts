// Lets an AI do the tasks, grades what comes out, and keeps the conditions beside it. It uses the plan or the credit of whoever starts it.
//   node bench/run.ts --label <name> [--app <web-player>] [--model <model>] [--tasks a,b] [--times 1] [--budget <USD for a task>] [--minutes 30]
//   node bench/run.ts --label <name> --grade        only grades a run again
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { usable } from "./app.ts";
import { type Grade, grade } from "./grade.ts";
import { RULES, TASKS, type Task } from "./tasks.ts";

export interface Agent { ended: "done" | "timeout" | "failed"; seconds: number; turns?: number; tokens_in?: number; tokens_out?: number; tokens_cached?: number; cost_usd?: number; says?: string }
export interface Conditions { label: string; date: string; /** The checkout whose tools were used. */ app: string; app_changed: boolean; /** The checkout that graded. */ grader: string; agent: string; model: string; times: number; budget_usd: number; minutes: number; rules: string }
export interface Result { task: string; kind: Task["kind"]; run: number; agent: Agent; grade: Grade }
export const RUNS = path.join(import.meta.dirname, "../../build/bench");

const git = (folder: string, ...args: string[]) => execFileSync("git", ["-C", folder, ...args], { encoding: "utf8" }).trim();
/** One task with Claude Code, which sees nothing but the tools of the app. */
function ask(task: Task, folder: string, { app, model, budget, minutes }: { app: string; model: string; budget: number; minutes: number }): Promise<Agent> {
  const empty = mkdtempSync(path.join(tmpdir(), "soraoto-bench-")), began = performance.now(), servers = path.join(folder, "servers.json");
  writeFileSync(servers, JSON.stringify({ mcpServers: { soraoto: { command: process.execPath, args: [path.join(import.meta.dirname, "server.ts"), "--out", folder, "--app", app, "--task", task.id] } } }));
  return new Promise((resolve) => {
    const child = spawn("claude", ["-p", "--model", model, "--output-format", "json", "--mcp-config", servers, "--strict-mcp-config", "--tools", "", "--allowedTools", "mcp__soraoto", "--setting-sources", "", "--no-session-persistence", "--max-budget-usd", String(budget)], { cwd: empty, stdio: ["pipe", "pipe", "pipe"] });
    let said = "", wrong = "", late = false;
    const timer = setTimeout(() => { late = true; child.kill(); }, minutes * 60_000), end = (more: Partial<Agent>) => { clearTimeout(timer); resolve({ ended: "failed", seconds: Math.round((performance.now() - began) / 1000), ...more }); };
    child.stdout.on("data", (d) => { said += d; }); child.stderr.on("data", (d) => { wrong += d; });
    child.on("error", (e) => end({ says: e.message }));
    child.on("close", () => {
      if (late) return end({ ended: "timeout" });
      try {
        const r = JSON.parse(said), u = r.usage ?? {};
        end({ ended: r.is_error ? "failed" : "done", turns: r.num_turns, tokens_in: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tokens_cached: u.cache_read_input_tokens, tokens_out: u.output_tokens, cost_usd: r.total_cost_usd, says: String(r.result ?? r.subtype ?? "").slice(0, 2000) });
      } catch { end({ says: (wrong || said).slice(0, 2000) }); }
    });
    child.stdin.end(`${task.prompt}\n\n${RULES}`);
  });
}

async function main() {
  const here = path.join(import.meta.dirname, ".."), { values } = parseArgs({ options: { label: { type: "string" }, app: { type: "string", default: here }, model: { type: "string", default: "sonnet" }, tasks: { type: "string" }, times: { type: "string", default: "1" }, budget: { type: "string", default: "3" }, minutes: { type: "string", default: "30" }, grade: { type: "boolean", default: false } } });
  if (!values.label || !/^[\w.-]+$/.test(values.label)) throw new Error("--label is needed: letters, digits, dots and hyphens");
  const app = path.resolve(values.app), run = path.join(RUNS, values.label), wanted = values.tasks?.split(","), tasks = TASKS.filter((t) => !wanted || wanted.includes(t.id)), times = Number(values.times), file = path.join(run, "results.json");
  if (wanted?.some((id) => !TASKS.some((t) => t.id === id))) throw new Error(`Tasks: ${TASKS.map((t) => t.id).join(", ")}`);
  if (!values.grade) {
    const why = usable(app);
    if (why) throw new Error(why);
    if (existsSync(run) && readdirSync(run).length) throw new Error(`${run} is there already. Take another label.`);
  }
  mkdirSync(run, { recursive: true });
  const old: { conditions: Conditions; results: Result[] } | undefined = values.grade ? JSON.parse(readFileSync(file, "utf8")) : undefined, results: Result[] = [];
  const conditions: Conditions = old?.conditions ?? { label: values.label, date: new Date().toISOString(), app: git(app, "rev-parse", "HEAD"), app_changed: git(app, "status", "--porcelain", "--", "src", "public/skills", "tests/renders.ts", "../engine").length > 0, grader: "", agent: `Claude Code ${execFileSync("claude", ["--version"], { encoding: "utf8" }).trim()}`, model: values.model, times, budget_usd: Number(values.budget), minutes: Number(values.minutes), rules: RULES };
  conditions.grader = git(here, "rev-parse", "HEAD");
  const save = () => writeFileSync(file, `${JSON.stringify({ conditions, results }, null, 1)}\n`);
  const todo = old ? old.results.map((r) => ({ task: TASKS.find((t) => t.id === r.task)!, n: r.run, agent: r.agent })) : Array.from({ length: times }, (_, i) => tasks.map((task) => ({ task, n: i + 1, agent: undefined }))).flat();
  // One after the other, as the time that it takes counts, too.
  for (const { task, n, agent } of todo) {
    const folder = path.join(run, `${task.id}-${n}`);
    mkdirSync(folder, { recursive: true });
    const did = agent ?? await ask(task, folder, { app, model: values.model, budget: conditions.budget_usd, minutes: conditions.minutes }), marks = await grade(task, folder);
    results.push({ task: task.id, kind: task.kind, run: n, agent: did, grade: marks }); save();
    console.log(`${task.id} ${n}: ${did.ended}, ${marks.done ? "all that was asked for" : marks.unmet.join(", ")}, ${marks.calls} calls (${marks.wrong_calls} wrong), ${did.seconds} s`);
  }
  console.log(file);
}
if (import.meta.main) await main().then(() => process.exit(0), (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
