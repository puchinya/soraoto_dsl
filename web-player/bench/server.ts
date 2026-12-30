// The tools of the app for any AI that speaks MCP over standard input and output. Writes down each call, and the song after it.
//   node bench/server.ts --out <folder> [--app <web-player>] [--task <id>]
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { appOf } from "./app.ts";
import { TASKS } from "./tasks.ts";

const HERE = path.join(import.meta.dirname, "..");
const { values } = parseArgs({ options: { out: { type: "string" }, app: { type: "string", default: HERE }, task: { type: "string" } } });
if (!values.out) throw new Error("--out is needed");
const out = values.out, task = values.task === undefined ? undefined : TASKS.find((t) => t.id === values.task);
if (values.task && !task) throw new Error(`No such task. Tasks: ${TASKS.map((t) => t.id).join(", ")}`);
mkdirSync(out, { recursive: true });
// What the app says is no answer to the AI.
console.log = console.error;
const text = task?.text ?? (task?.sample ? readFileSync(path.join(HERE, `public/songs/${task.sample}.soraoto`), "utf8") : ""), app = await appOf(path.resolve(values.app), text);
const file = (name: string) => path.join(out, name), began = performance.now();
let last = app.text();
if (last) writeFileSync(file("before.soraoto"), last);

const say = (message: object) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
async function call(name: string, input: Record<string, unknown>) {
  const tool = app.tools.find((t) => t.name === name), from = performance.now();
  let answer: any;
  try { answer = tool ? await tool.run(input) : { error: `No tool ${name}` }; } catch (e) { answer = { error: e instanceof Error ? e.message : String(e), threw: true }; }
  // A sound would only be a long text for most of them.
  const said: string = answer?.content ? answer.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join("\n") : typeof answer === "string" ? answer : JSON.stringify(answer), now = app.text(), changed = now !== last;
  if (changed) { last = now; writeFileSync(file("song.soraoto"), now); }
  const wrong = answer?.error !== undefined || answer?.ok === false;
  appendFileSync(file("calls.jsonl"), `${JSON.stringify({ at: Math.round(from - began), ms: Math.round(performance.now() - from), tool: name, input, ...(wrong && { wrong: answer.code ?? (answer.ok === false ? "song_has_mistakes" : "error"), says: String(answer.error ?? "").slice(0, 300) }), ...(changed && { changed }), chars_in: JSON.stringify(input).length, chars_out: said.length })}\n`);
  return { content: [{ type: "text", text: said }], ...(answer?.error !== undefined && { isError: true }) };
}
createInterface({ input: process.stdin }).on("line", async (line) => {
  let m: { id?: number | string; method?: string; params?: any };
  try { m = JSON.parse(line); } catch { return say({ id: null, error: { code: -32700, message: "This is no JSON" } }); }
  if (m.id === undefined) return;
  if (m.method === "initialize") say({ id: m.id, result: { protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "soraoto", version: "0.1.0" } } });
  else if (m.method === "tools/list") say({ id: m.id, result: { tools: app.tools.map((t) => ({ name: t.name, description: t.description, inputSchema: t.input })) } });
  else if (m.method === "tools/call") say({ id: m.id, result: await call(String(m.params?.name), m.params?.arguments ?? {}) });
  else if (m.method === "ping") say({ id: m.id, result: {} });
  else say({ id: m.id, error: { code: -32601, message: `No method ${m.method}` } });
}).on("close", () => process.exit(0));
