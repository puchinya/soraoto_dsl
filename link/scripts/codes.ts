// The operator's command for registration codes, until there is a screen for it.
//   npm run codes -- <dev|production> <command>      See the README.
// It works on the database directly, with the login of wrangler on this computer.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { unstable_readConfig as readConfig } from "wrangler";
import { hashCode, newCode } from "../src/code.ts";
import { KEPT, periodStart } from "../src/period.ts";

const OVER = "A relay in use goes on for up to about an hour after the cap is reached, so a little more than the cap may be used.";
const GB = 1e9, DAY = 86_400_000;
const { values, positionals: [place, command, ...rest] } = parseArgs({
  allowPositionals: true,
  options: { name: { type: "string" }, memo: { type: "string", default: "" }, field: { type: "string", multiple: true, default: [] }, cap: { type: "string", default: "10" }, local: { type: "string" } },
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
  const [r] = JSON.parse(out) as { results: T[]; meta: { changes: number } }[];
  return { results: r.results, changes: r.meta.changes };
}
/** One change to one code. */
const change = (query: string, done: string, none: string) => run<unknown>(`${query} RETURNING id`).results.length ? console.log(done) : stop(none);
const id = () => { const n = number(rest[0], "The number of the code"); return Number.isInteger(n) ? n : stop("The number of the code has to be whole."); };
const from = Number(readConfig({ config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)), env: place }).vars.PERIOD_DAY);
const now = Date.now(), date = (t: number | null) => t === null ? "-" : new Date(t).toLocaleString("sv-SE").slice(0, 16);

switch (command) {
  case "issue": {
    if (!values.name) stop("Give it a --name.");
    const fields = Object.fromEntries(values.field.map(f => { const at = f.indexOf("="); return at > 0 ? [f.slice(0, at), f.slice(at + 1)] : stop(`"${f}" has to be name=value.`); }));
    const code = newCode(), row = [await hashCode(code), `c${randomBytes(8).toString("hex")}`, values.name, values.memo, JSON.stringify(fields), now, now + 30 * DAY, number(values.cap, "--cap") * GB];
    const { results } = run<{ id: number }>(`INSERT INTO codes (hash, tag, name, memo, fields, created, expires, cap) VALUES (${row.map(sql).join(", ")}) RETURNING id`);
    console.log(`${code}\n\nCode ${results[0].id}. It is shown only now, and has to be used by ${date(now + 30 * DAY)}.`);
    break;
  }
  case "list": {
    type Row = { id: number; name: string; memo: string; fields: string; expires: number; revoked: number | null; used: number | null; cap: number; stopped: number | null; issued: number | null; bytes: number };
    const { results } = run<Row>(`SELECT id, name, memo, fields, expires, revoked, used, cap, stopped, issued, (SELECT COALESCE(SUM(bytes), 0) FROM usage WHERE code = codes.id AND day >= ${sql(periodStart(now, from))}) AS bytes FROM codes ORDER BY id`);
    console.table(results.map(r => ({
      code: r.id, name: r.name,
      state: r.stopped ? "stopped" : r.used ? "in use" : r.revoked ? "revoked" : r.expires < now ? "expired" : `unused until ${date(r.expires)}`,
      registered: date(r.used), "last relay": date(r.issued), "GB this month": +(r.bytes / GB).toFixed(3), "cap in GB": r.cap / GB,
      memo: r.memo, fields: Object.entries(JSON.parse(r.fields)).map(([k, v]) => `${k}=${v}`).join(", "),
    })));
    const [s] = run<{ stopped: number | null; total: number; period: string | null; checked: number | null }>("SELECT * FROM state").results;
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
  case "revoke": change(`UPDATE codes SET revoked = ${now} WHERE id = ${id()} AND room IS NULL AND revoked IS NULL`, "Revoked.", "There is no such unused code. A code that is in use is stopped with `stop`."); break;
  case "stop": change(`UPDATE codes SET stopped = ${now} WHERE id = ${id()} AND room IS NOT NULL`, "Stopped. The credentials it has are revoked within minutes.", "No sound server is registered with that code."); break;
  case "start": change(`UPDATE codes SET stopped = NULL WHERE id = ${id()} AND room IS NOT NULL`, "Allowed again.", "No sound server is registered with that code."); break;
  case "cap": change(`UPDATE codes SET cap = ${number(rest[1], "The cap in GB") * GB} WHERE id = ${id()}`, `Changed. ${OVER}`, "There is no such code."); break;
  case "stop-all": change(`UPDATE state SET stopped = ${now}`, "All of TURN is stopped.", "The database is not set up."); break;
  case "start-all": change("UPDATE state SET stopped = NULL", "TURN is allowed again.", "The database is not set up."); break;
  default: stop("Commands: issue, list, usage, revoke, stop, start, cap, stop-all, start-all.");
}
