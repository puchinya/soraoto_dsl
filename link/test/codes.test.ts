// The operator's command, on a database of its own.
import { unstable_readConfig as readConfig } from "wrangler";
import { day as asDay, periodStart } from "../src/period.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { hashCode } from "../src/code.ts";

const cwd = fileURLToPath(new URL("..", import.meta.url)), dir = mkdtempSync(join(tmpdir(), "soraoto-codes-"));
const wrangler = (...a: string[]) => execFileSync("npx", ["wrangler", "d1", ...a, "--env", "dev", "--local", "--persist-to", dir], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } });
const sql = (q: string) => JSON.parse(wrangler("execute", "DB", "--json", "--command", q))[0].results;
const run = (...a: string[]) => { const r = spawnSync("node", ["scripts/codes.ts", "dev", ...a, "--local", dir], { cwd, encoding: "utf8" }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
before(() => { wrangler("migrations", "apply", "DB"); });
after(() => rmSync(dir, { recursive: true, force: true }));

test("a code from its making to its end", async () => {
  const name = `Mac'); DROP TABLE codes; --"日本語`, made = run("issue", "--name", name, "--memo", "it's", "--field", "利用者=a=b", "--cap", "1.5");
  assert.ok(made.ok, made.out);
  const code = made.out.split("\n")[0], [row] = sql("SELECT * FROM codes");
  assert.equal(row.name, name); assert.equal(row.memo, "it's"); assert.deepEqual(JSON.parse(row.fields), { 利用者: "a=b" }); assert.equal(row.cap, 1.5e9);
  assert.equal(row.hash, await hashCode(code)); assert.ok(Math.abs(row.expires - Date.now() - 30 * 86_400_000) < 60_000);
  assert.ok(!JSON.stringify(row).includes(code.replaceAll("-", "")) && !JSON.stringify(row).includes(code));
  const list = run("list"); assert.ok(list.ok && list.out.includes("日本語") && list.out.includes("unused") && !list.out.includes(code), list.out);
  assert.ok(run("issue", "--name", "plain").ok); assert.equal(sql("SELECT cap FROM codes WHERE id = 2")[0].cap, 10e9);
  assert.ok(!run("stop", "1").ok); assert.ok(!run("cap", "9", "1").ok); assert.ok(!run("cap", "1", "x").ok); assert.ok(!run("issue").ok);
  assert.ok(run("cap", "1", "20").ok); assert.equal(sql("SELECT cap FROM codes WHERE id = 1")[0].cap, 20e9);
  assert.ok(run("revoke", "1").ok); assert.ok(sql("SELECT revoked FROM codes WHERE id = 1")[0].revoked); assert.ok(!run("revoke", "1").ok);
});

test("the usage by month and code", () => {
  // Day `d` of a period, which begins on the day that the configuration says.
  const from = Number(readConfig({ config: fileURLToPath(new URL("../wrangler.jsonc", import.meta.url)), env: "dev" }).vars.PERIOD_DAY), now = Date.now();
  const day = (back: number, d: number) => asDay(Date.parse(periodStart(now, from, back)) + (d - 1) * 86_400_000);
  sql("INSERT INTO codes (id, hash, tag, name, created, expires, cap) VALUES (8, 'h8', 't8', 'eight', 1, 1, 1)");
  sql(`INSERT INTO usage (code, day, bytes) VALUES (8, '${day(0, 1)}', 1000000000), (8, '${day(1, 1)}', 2000000000), (8, '${day(1, 28)}', 250000000), (8, '${day(11, 1)}', 7000000000), (8, '${day(12, 28)}', 9000000000), (0, '${day(1, 1)}', 6000000000)`);
  const rows = (o: string) => o.split("\n").filter(l => /\d{4}-\d\d/.test(l)).map(l => l.split("│").slice(2, -1).map(c => c.trim().replaceAll("'", "")));
  const m = (back: number) => day(back, 1).slice(0, 7);
  assert.deepEqual(rows(run("usage").out), [[m(0), "8", "eight", "1"], [m(1), "all of TURN", "", "6"], [m(1), "8", "eight", "2.25"], [m(11), "8", "eight", "7"]]);
  assert.deepEqual(rows(run("usage", "8").out).map(r => r[3]), ["1", "2.25", "7"]);
});

test("stopping a sound server, and all of TURN", () => {
  sql("INSERT INTO codes (id, hash, tag, name, created, expires, cap, room, used) VALUES (7, 'h', 't', 'n', 1, 1, 1, 'r', 1)");
  assert.ok(!run("revoke", "7").ok);
  assert.ok(run("stop", "7").ok); assert.ok(sql("SELECT stopped FROM codes WHERE id = 7")[0].stopped);
  assert.ok(run("start", "7").ok); assert.equal(sql("SELECT stopped FROM codes WHERE id = 7")[0].stopped, null);
  sql("INSERT INTO credentials (username, code, until) VALUES ('u', 7, 1)");
  assert.ok(run("remove", "7").ok); assert.ok(sql("SELECT ended FROM credentials WHERE code = 7")[0].ended); assert.equal(sql("SELECT room FROM codes WHERE id = 7")[0].room, null); assert.ok(run("list").out.includes("deleted"));
  assert.ok(!run("remove", "7").ok); assert.ok(!run("start", "7").ok);
  assert.ok(run("stop-all").ok); assert.ok(sql("SELECT stopped FROM state")[0].stopped); assert.ok(run("list").out.includes("All of TURN: stopped"));
  assert.ok(run("start-all").ok); assert.equal(sql("SELECT stopped FROM state")[0].stopped, null);
});
