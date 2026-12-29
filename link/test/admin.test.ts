// The operator's screen as it is published, next to the broker and on the same database.
import { unstable_readConfig as readConfig } from "wrangler";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { hashCode } from "../src/code.ts";
import { day } from "../src/period.ts";
import { own, start, type Broker } from "./broker.ts";

const AUD = "a".repeat(64), GB = 1e9;
let b: Broker, team = "", sign: (set?: { aud?: string; iss?: string; exp?: string; email?: string | null; key?: CryptoKey; alg?: string }) => Promise<string>, good = "";
const pair = await generateKeyPair("RS256"), other = await generateKeyPair("RS256");
const keys = createServer(async (q, s) => { s.writeHead(q.url === "/cdn-cgi/access/certs" ? 200 : 404, { "content-type": "application/json" }); s.end(JSON.stringify({ keys: [{ ...await exportJWK(pair.publicKey), kid: "k", alg: "RS256", use: "sig" }] })); });
before(async () => {
  await new Promise<void>(r => keys.listen(0, "127.0.0.1", r));
  team = `http://127.0.0.1:${(keys.address() as AddressInfo).port}`;
  sign = ({ aud = AUD, iss = team, exp = "1h", email = "operator@example.com", key = pair.privateKey } = {}) => new SignJWT(email === null ? {} : { email }).setProtectedHeader({ alg: "RS256", kid: "k" }).setAudience(aud).setIssuer(iss).setIssuedAt().setExpirationTime(exp).sign(key);
  good = await sign();
  b = await start({}, { ACCESS_TEAM: team, ACCESS_AUD: AUD });
});
after(async () => { await b?.stop(); keys.close(); });

const get = (path: string, token: string | null = good) => b.screen(path, { headers: token ? { "cf-access-jwt-assertion": token } : {} });
const post = (path: string, body: unknown, headers: Record<string, string> = {}) => b.screen(path, { method: "POST", body: JSON.stringify(body), headers: { "cf-access-jwt-assertion": good, origin: "http://localhost", "content-type": "application/json", ...headers } });
const codes = async () => (await (await get("/api/codes")).json() as any).codes as any[];
const make = async (set = {}) => { const r = await post("/api/codes", { name: "Mac", memo: "", fields: [], cap: 10 * GB, ...set }); assert.equal(r.status, 200); return await r.json() as { id: number; code: string }; };
const PATHS = ["/", "/page.js", "/page.css", "/api/codes", "/api/codes/1/usage"], CHANGES = ["/api/codes", "/api/all", ...["edit", "cap", "revoke", "stop", "start", "remove"].map(d => `/api/codes/1/${d}`)];

test("only who came through Access gets anything", async () => {
  const [h, p] = good.split("."), none = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
  const bad = { none: null, rubbish: "x.y.z", unsigned: `${none}.${p}.`, cut: `${h}.${p}.`, stranger: await sign({ key: other.privateKey }), late: await sign({ exp: "-1h" }), application: await sign({ aud: "b".repeat(64) }), team: await sign({ iss: "https://other.cloudflareaccess.com" }), machine: await sign({ email: null }),
    // Signed with what everybody can read.
    shared: await new SignJWT({ email: "x@example.com" }).setProtectedHeader({ alg: "HS256", kid: "k" }).setAudience(AUD).setIssuer(team).setExpirationTime("1h").sign(new TextEncoder().encode(JSON.stringify(await exportJWK(pair.publicKey)))) };
  for (const [what, token] of Object.entries(bad)) {
    for (const path of PATHS) { const r = await get(path, token); assert.equal(r.status, 403, `${what} ${path}`); assert.equal(await r.text(), "Forbidden"); }
    for (const path of CHANGES) { const r = await post(path, { stopped: true }, { "cf-access-jwt-assertion": token ?? "" }); assert.equal(r.status, 403, `${what} ${path}`); assert.equal(await r.text(), "Forbidden"); }
  }
  assert.deepEqual(await codes(), []);
  for (const path of PATHS) {
    const r = await get(path); assert.equal(r.status, 200, path); await r.body?.cancel();
    assert.match(r.headers.get("content-security-policy")!, /default-src 'none'.*frame-ancestors 'none'/); assert.equal(r.headers.get("cache-control"), "no-store");
  }
});

test("another site cannot change anything", async () => {
  for (const headers of [{ origin: "http://localhost:1" }, { origin: "https://localhost" }, { origin: "http://127.0.0.1" }, { "content-type": "text/plain" }] as Record<string, string>[]) for (const path of CHANGES) {
    // The words show that it was the screen that refused.
    const r = await post(path, { stopped: true }, headers); assert.equal(r.status, 403); assert.equal(await r.text(), "Forbidden", JSON.stringify(headers));
  }
  assert.equal((await b.screen("/api/all", { method: "POST", body: `{"stopped":true}`, headers: { "cf-access-jwt-assertion": good, "content-type": "application/json" } })).status, 403, "no origin");
  assert.equal((await get("/api/all")).status, 404); assert.equal((await b.screen("/api/all", { method: "PUT", headers: { "cf-access-jwt-assertion": good } })).status, 405);
  assert.equal((await b.db.prepare("SELECT stopped FROM state").first<any>()).stopped, null);
});

test("a code is seen once, and known by what the operator writes", async () => {
  const name = `<img src=x onerror=alert(1)> '); DROP TABLE codes; --`, { id, code } = await make({ name, memo: "居間", fields: [["利用者", "太郎"], ["__proto__", "x"]], cap: 1.5 * GB });
  assert.equal((await b.db.prepare("SELECT hash FROM codes WHERE id = ?").bind(id).first<any>()).hash, await hashCode(code));
  const everything = JSON.stringify((await b.db.prepare("SELECT * FROM codes").all()).results) + JSON.stringify(await codes());
  assert.ok(!everything.includes(code) && !everything.includes(code.replaceAll("-", "")));
  let [c] = await codes(); assert.deepEqual([c.name, c.memo, c.fields, c.cap, c.state], [name, "居間", [["利用者", "太郎"], ["__proto__", "x"]], 1.5 * GB, "unused"]);
  assert.equal((await post(`/api/codes/${id}/edit`, { name: " 新しい名前 ", memo: "", fields: [["用途", "a: b"]] })).status, 200);
  [c] = await codes(); assert.deepEqual([c.name, c.memo, c.fields], ["新しい名前", "", [["用途", "a: b"]]]);
  for (const v of [{ name: "" }, { name: "x".repeat(101) }, { cap: -1 }, { cap: "1" }, { cap: 801 * GB }, { cap: null }, { fields: [["", "x"]] }, { fields: [["a", "1"], ["a", "2"]] }, { fields: {} }, { memo: "x".repeat(40_000) }]) assert.equal((await post("/api/codes", { name: "a", memo: "", fields: [], cap: 1, ...v })).status, 400, JSON.stringify(v).slice(0, 60));
  assert.equal((await b.screen("/api/codes", { method: "POST", body: "{", headers: { "cf-access-jwt-assertion": good, origin: "http://localhost", "content-type": "application/json" } })).status, 400);
  for (const d of ["stop", "start", "remove"]) assert.equal((await post(`/api/codes/${id}/${d}`, {})).status, 409, d);
  assert.equal((await post(`/api/codes/${id}/revoke`, {})).status, 200); assert.equal((await post(`/api/codes/${id}/revoke`, {})).status, 409);
  assert.equal((await codes())[0].state, "revoked"); assert.equal((await post(`/api/codes/${id}/cap`, { cap: 1 })).status, 409);
  const o = await own(b); assert.deepEqual(await o.line.ask({ code }), { code: false, reason: "expired" }); o.line.ws.close();
});

test("what the operator does counts for the next credential", async () => {
  await b.db.prepare("UPDATE state SET checked = ?").bind(Date.now()).run();
  const first = await make({ name: "one", fields: [["利用者", "秘密の名前"]] }), second = await make({ name: "two" }), o = await own(b), p = await own(b);
  const heard: string[] = [], say = async (l: typeof o.line, v: unknown) => { const r = await l.ask(v); heard.push(JSON.stringify(r)); return r; };
  assert.equal((await say(o.line, { code: first.code })).code, true); assert.equal((await say(p.line, { code: second.code })).code, true);
  let call = 1; const why = async (l = o.line) => (await say(l, { relay: ++call })).value.reason;
  assert.equal(await why(), null); assert.equal(await why(p.line), null);
  const act = async (path: string, body: unknown = {}) => assert.equal((await post(path, body)).status, 200, path), at = `/api/codes/${first.id}`;
  await act(`${at}/stop`); assert.equal(await why(), "stopped"); assert.equal(await why(p.line), null);
  await act(`${at}/start`); assert.equal(await why(), null);
  await act("/api/all", { stopped: true }); assert.equal(await why(), "stopped"); assert.equal(await why(p.line), "stopped");
  await act("/api/all", { stopped: false }); assert.equal(await why(), null);

  // Two servers with different traffic.
  const today = day(Date.now()), used = (id: number, d: string, bytes: number) => b.db.prepare("INSERT INTO usage (code, day, bytes) VALUES (?, ?, ?)").bind(id, d, bytes).run();
  await used(first.id, today, 2 * GB); await used(second.id, today, 3 * GB); await used(first.id, "2020-01-01", 9 * GB);
  const list = await codes(), of = (id: number) => list.find(c => c.id === id);
  assert.deepEqual([of(first.id).today, of(first.id).month, of(second.id).month, of(first.id).state], [2 * GB, 2 * GB, 3 * GB, "used"]);
  const u = await (await get(`${at}/usage`)).json() as any; assert.deepEqual(u.days, [{ day: today, bytes: 2 * GB }]); assert.equal(u.periods.length, 12); assert.ok(u.periods[11] <= today);
  await act(`${at}/cap`, { cap: GB }); assert.equal(await why(), "code"); await act(`${at}/cap`, { cap: 20 * GB }); assert.equal(await why(), null);

  await act(`${at}/remove`); assert.equal(await why(), "none"); assert.equal(await why(p.line), null);
  assert.equal((await codes()).find(c => c.id === first.id).state, "deleted");
  assert.equal((await say(o.line, { code: first.code })).reason, "expired");
  const names = b.cloud.issued.filter(i => i.tag === b.cloud.issued[0].tag).map(i => i.username);
  await b.tend(Date.now()); assert.deepEqual(b.cloud.revoked.filter(n => names.includes(n)).sort(), [...new Set(names)].sort());
  assert.equal((await b.db.prepare("SELECT COUNT(*) AS n FROM usage WHERE code = ?").bind(first.id).first<any>()).n, 2, "what it used stays");
  // Nobody but the operator hears what a code is known by.
  const out = heard.join() + JSON.stringify([b.cloud.issued, b.cloud.queries]) + b.said.join(); assert.ok(!out.includes("秘密の名前"));
  o.line.ws.close(); p.line.ws.close();
});

test("a screen that was not told of its application lets nobody in", async () => {
  const c = await start({}, {});
  try { for (const path of PATHS) assert.equal((await c.screen(path, { headers: { "cf-access-jwt-assertion": good } })).status, 403); } finally { await c.stop(); }
});

test("the screen and the broker are of one place", () => {
  const at = (f: string, env: string) => readConfig({ config: fileURLToPath(new URL(`../${f}`, import.meta.url)), env });
  for (const env of ["dev", "production"]) {
    const a = at("wrangler.admin.jsonc", env), l = at("wrangler.jsonc", env);
    assert.equal(a.d1_databases[0].database_id, l.d1_databases[0].database_id); assert.equal(a.vars.PERIOD_DAY, l.vars.PERIOD_DAY); assert.equal(a.vars.PLACE, env);
    assert.ok(!a.workers_dev && !a.preview_urls && !a.observability?.enabled);
  }
});
