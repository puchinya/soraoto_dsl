// The operator's command for registration codes. The screen (`src/admin/`) does the same.
//   npm run codes -- <dev|production> <command>      See the README.
// It works on the database directly, with the login of wrangler on this computer.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { unstable_readConfig as readConfig } from "wrangler";
import * as manage from "../src/manage.ts";
import { KEPT, periodStart } from "../src/period.ts";

const OVER = "A relay in use goes on for up to about an hour after the cap is reached, so a little more than the cap may be used.";
const { GB } = manage;
const { values, positionals: [place, command, ...rest] } = parseArgs({
  allowPositionals: true,
  options: { name: { type: "string" }, memo: { type: "string", default: "" }, field: { type: "string", multiple: true, default: [] }, cap: { type: "string", default: String(manage.DEFAULT_CAP / manage.GB) }, local: { type: "string" } },
});

function stop(why: string): never { console.error(why); process.exit(1); }
if (place !== "dev" && place !== "production") stop("Name the place: dev or production.");

/** wrangler takes no parameters, so a value has to be written as SQL. */
const sql = (v: string | number) => {
  if (typeof v === "number") return String(v);
  if (v.includes("\0")) stop("A value may not contain a zero character.");
  return `'${v.replaceAll("'", "''")}'`;
};
const number = (s: string | undefined, what: string) => s !== undefined && s.trim() && Number(s) >= 0 && Number.isFinite(Number(s)) ? Number(s) : stop(`${what} has to be a number.`);

function run<T>(query: string): { results: T[]; changes: number } {
  const where = values.local ? ["--local", "--persist-to", values.local] : ["--remote"];
  let out: string;
  try {
    out = execFileSync("npx", ["wrangler", "d1", "execute", "DB", "--env", place, ...where, "--json", "--command", query], { cwd: fileURLToPath(new URL("..", import.meta.url)), encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    // The message of the error itself would repeat the query.
    const { stdout, stderr } = e as { stdout: string; stderr: string };
    stop(`wrangler failed.\n${stderr || stdout}`);
  }
  // Of several statements, the last one tells.
  const r = (JSON.parse(out) as { results: T[]; meta: { changes: number } }[]).at(-1)!;
  return { results: r.results, changes: r.meta.changes };
}
const fill = ({ sql: s, values: v }: manage.Query) => { let i = 0; return s.replace(/\?/g, () => sql(v[i++])); };
/** One change to one code. */
const change = (query: manage.Query | readonly manage.Query[], done: string, none: string) => run<unknown>([query].flat().map(q => fill(q as manage.Query)).join("; ")).results.length ? console.log(done) : stop(none);
const id = () => { const n = number(rest[0], "The number of the code"); return Number.isInteger(n) ? n : stop("The number of the code has to be whole."); };
const from = Number(readConfig({ config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)), env: place }).vars.PERIOD_DAY);
const now = Date.now(), date = (t: number | null) => t === null ? "-" : new Date(t).toLocaleString("sv-SE").slice(0, 16);

switch (command) {
  case "issue": {
    if (!values.name) stop("Give it a --name.");
    const fields = Object.fromEntries(values.field.map(f => { const at = f.indexOf("="); return at > 0 ? [f.slice(0, at), f.slice(at + 1)] : stop(`"${f}" has to be name=value.`); }));
    const made = await manage.issue({ name: values.name, memo: values.memo, fields }, number(values.cap, "--cap") * GB, now), { results } = run<{ id: number }>(fill(made.query));
    console.log(`${made.code}\n\nCode ${results[0].id}. It is shown only now, and has to be used by ${date(made.expires)}.`);
    break;
  }
  case "list": {
    const { results } = run<manage.Row>(fill(manage.list(now, from))), words = { deleted: "deleted", revoked: "revoked", stopped: "stopped", used: "in use", expired: "expired" };
    console.table(results.map(r => ({
      code: r.id, name: r.name,
      state: { ...words, unused: `unused until ${date(r.expires)}` }[manage.stateOf(r, now)],
      registered: date(r.used), "last relay": date(r.issued), "GB this month": +(r.month / GB).toFixed(3), "cap in GB": r.cap / GB,
      memo: r.memo, fields: Object.entries(JSON.parse(r.fields)).map(([k, v]) => `${k}=${v}`).join(", "),
    })));
    const [s] = run<{ stopped: number | null; total: number; period: string | null; checked: number | null }>(fill(manage.all())).results;
    console.log(`All of TURN: ${s.stopped ? "stopped" : "allowed"}, ${(s.total / GB).toFixed(3)} GB since ${s.period ?? "-"}, checked ${date(s.checked)}. The amounts are estimates. ${OVER}`);
    break;
  }
  case "usage": {
    // A period is named after the month it begins in.
    const only = rest[0] === undefined ? "" : ` AND code = ${id()}`, first = periodStart(now, from, KEPT - 1);
    const { results } = run<{ month: string; code: number; name: string | null; bytes: number }>(`SELECT strftime('%Y-%m', day, '-${from - 1} days') AS month, code, name, SUM(bytes) AS bytes FROM usage LEFT JOIN codes ON codes.id = code WHERE day >= ${sql(first)}${only} GROUP BY month, code ORDER BY month DESC, bytes DESC`);
    console.table(results.map(r => ({ month: r.month, code: r.code || "all of TURN", name: r.name ?? "", GB: +(r.bytes / GB).toFixed(3) })));
    console.log(`The last ${KEPT} months, each from day ${from}. The amounts are estimates.`);
    break;
  }
  case "revoke": change(manage.revoke(id(), now), "Revoked.", "There is no such unused code. A code that is in use is stopped with `stop`, or deleted with `remove`."); break;
  case "stop": change(manage.stop(id(), now), "Stopped. The credentials it has are revoked within minutes.", "No sound server is registered with that code."); break;
  case "start": change(manage.start(id()), "Allowed again.", "No sound server is registered with that code."); break;
  case "remove": change(manage.remove(id(), now), "Deleted. The code cannot be used again.", "No sound server is registered with that code."); break;
  case "cap": change(manage.setCap(id(), number(rest[1], "The cap in GB") * GB), `Changed. ${OVER}`, "There is no such code."); break;
  case "stop-all": change(manage.stopAll(now), "All of TURN is stopped.", "The database is not set up."); break;
  case "start-all": change(manage.startAll(), "TURN is allowed again.", "The database is not set up."); break;
  default: stop("Commands: issue, list, usage, revoke, stop, start, remove, cap, stop-all, start-all.");
}
