import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { network } from "../src/network.ts";
import { periodStart } from "../src/period.ts";
import { newCode, readCode } from "../src/code.ts";
import { newRoom, own, SECRETS, start, TURN_PASSWORD, type Broker, type Line } from "./broker.ts";

const HOUR = 3_600_000, GB = 1e9;
/** A time at which the usage is looked up, not only the revoking done. */
const fifth = (t = Date.now()) => Math.floor(t / 300_000) * 300_000;
let b: Broker;
before(async () => { b = await start({ DEVICE_SECONDS: "3" }); await b.tend(fifth()); });
after(() => b?.stop());

const bytes = (...x: number[]) => new Uint8Array(x);
async function registered(set?: Parameters<Broker["code"]>[0]) {
  const code = await b.code(set), o = await own(b);
  assert.deepEqual(await o.line.ask({ code: code.code }), { code: true, reason: null });
  return { ...o, code: code.code, tag: code.tag, number: code.id };
}
/** The limiters count by the minutes of the clock, so what they are to refuse has to be in one of them. */
async function oneMinute() { const left = 60_000 - Date.now() % 60_000; if (left < 5000) await new Promise((r) => setTimeout(r, left + 50)); }
let asked = 0;
const relay = async (l: Line) => { const n = ++asked, r = await l.ask({ relay: n }); assert.equal(r.relay, n); return r.value; };
const all = async (sql: string) => (await b.db.prepare(sql).all()).results;

test("the room of the specification", () => {
  assert.equal(Buffer.from(newRoom(Uint8Array.from({ length: 32 }, (_, i) => i)).id, "base64url").toString("hex"), "c7c394c093f898fcfba975f604cf5b54f6bc997bd36add8303975415171c790c");
});

test("codes, networks and periods", () => {
  const code = newCode();
  assert.match(code, /^([0-9A-HJKMNP-TV-Z]{5}-){3}[0-9A-HJKMNP-TV-Z]{5}$/);
  assert.equal(readCode(` ${code.toLowerCase().replaceAll("0", "o").replaceAll("1", "l")} `), code.replaceAll("-", ""));
  assert.equal(readCode("ABC"), null);
  assert.equal(network("192.0.2.7"), "192.0.2.7");
  assert.equal(network("2001:db8:1:2:3:4:5:6"), "2001:db8:1:2");
  assert.equal(network("2001:db8:1:2::9"), "2001:db8:1:2");
  assert.equal(network("2001:0db8::9"), "2001:db8:0:0");
  assert.equal(periodStart(Date.UTC(2026, 11, 28), 1), "2026-12-01");
  assert.equal(periodStart(Date.UTC(2027, 0, 14), 15), "2026-12-15");
  assert.equal(periodStart(Date.UTC(2027, 0, 15), 15), "2027-01-15");
  assert.equal(periodStart(Date.UTC(2027, 0, 14), 15, 11), "2026-01-15");
});

test("only its own address answers", async () => {
  const http = b.url.replace("ws", "http");
  assert.equal((await fetch(http)).status, 404);
  assert.equal((await fetch(`${http}v1/rooms/short`)).status, 404);
  assert.equal((await fetch(`${http}v1/rooms/${newRoom().id}`)).status, 426);
});

test("a device and the owner exchange what they say", async () => {
  const o = await own(b);
  assert.equal(o.ready.relay, "none");
  const one = await b.device(o.id), two = await b.device(o.id);
  assert.deepEqual([await o.line.next(), await o.line.next()], [{ joined: 1 }, { joined: 2 }]);
  one.ws.send(bytes(1, 2)); assert.deepEqual(await o.line.next(), { peer: 1, data: bytes(1, 2) });
  two.ws.send(bytes(3)); assert.deepEqual(await o.line.next(), { peer: 2, data: bytes(3) });
  o.line.send({ peer: 2, data: bytes(9) }); assert.deepEqual(await two.raw(), bytes(9));
  assert.deepEqual(one.got, []);
  for (const l of [one, o.line]) { l.ws.send("ping"); assert.equal(await l.raw(), "pong"); }
  one.ws.close(); assert.deepEqual(await o.line.next(), { left: 1 });
  o.line.send({ left: 2 }); assert.equal(await two.end(), 4403);
  o.line.send({ peer: 2, data: bytes(1) });
  // What the owner refused is not told to it again, and a device that left is not an error.
  assert.equal((await o.line.ask({ relay: 5 })).relay, 5);
});

test("it goes on after sleep", async () => {
  const o = await registered(), d = await b.line(o.id);
  assert.deepEqual(await o.line.next(), { joined: 1 });
  await b.sleep(o.id);
  d.ws.send(bytes(7)); assert.deepEqual(await o.line.next(), { peer: 1, data: bytes(7) });
  await b.sleep(o.id);
  o.line.send({ peer: 1, data: bytes(8) }); assert.deepEqual(await d.raw(), bytes(8));
  assert.equal((await relay(o.line)).reason, null);
  await b.sleep(o.id);
  assert.equal(await d.end(), 4429);
  assert.deepEqual(await o.line.next(), { left: 1 });
  await b.line(o.id); assert.deepEqual(await o.line.next(), { joined: 2 });
});

test("without the secret nobody owns a room", async () => {
  const o = await own(b), wrong = await b.line(`${o.id}/owner`);
  wrong.send({ own: newRoom().secret }); assert.equal(await wrong.end(), 4401);
  for (const v of [{ relay: 1 }, { code: "x" }, { own: bytes(1) }]) { const l = await b.line(`${o.id}/owner`); l.send(v); assert.equal(await l.end(), 4401); assert.deepEqual(l.got, []); }
  const early = await b.line(`${o.id}/owner`);
  early.send({ own: newRoom().secret }); early.send({ relay: 1 }); assert.equal(await early.end(), 4401); assert.deepEqual(early.got, []);
  const strangers: Line[] = [];
  for (let i = 0; i < 9; i++) { const l = await b.line(`${o.id}/owner`); l.ws.send("ping"); await l.raw(); strangers.push(l); }
  assert.equal(await strangers[0].end(), 4429); assert.equal(strangers[8].closed, null);
  // A device cannot ask for anything: it is all passed on.
  const d = await b.line(o.id); await o.line.next();
  d.send({ relay: 1 }); assert.equal((await o.line.next()).peer, 1); assert.deepEqual(d.got, []);
  assert.equal(o.line.closed, null);
});

test("a newer owner takes the place of the last", async () => {
  const o = await own(b), d = await b.device(o.id), next = await own(b, o);
  assert.equal(await o.line.end(), 4409); assert.equal(await d.end(), 4404);
  await b.line(o.id); assert.deepEqual(await next.line.next(), { joined: 1 });
  const waiting = await b.device(o.id); await next.line.next();
  next.line.ws.close(); assert.equal(await waiting.end(), 4404);
  assert.equal(await (await b.line(o.id)).end(), 4404);
});

test("the limits of a room", async () => {
  const o = await own(b), many = [];
  for (let i = 0; i < 8; i++) many.push(await b.device(o.id));
  assert.equal(await (await b.line(o.id)).end(), 4429);
  many[0].ws.send(new Uint8Array(64 * 1024 + 1)); assert.equal(await many[0].end(), 4429);
  for (let i = 0; i < 201; i++) many[1].ws.send(bytes(1));
  assert.equal(await many[1].end(), 4429);
  for (let i = 0; i < 17; i++) many[2].ws.send(new Uint8Array(64 * 1024));
  assert.equal(await many[2].end(), 4429);
  many[3].ws.send("text"); assert.equal(await many[3].end(), 1008);
  // Those who only wait have their time, too.
  assert.equal(await many[4].end(), 4429);
  for (let i = 0; i < 601; i++) o.line.send({ left: 999 });
  assert.equal(await o.line.end(), 4429);
});

test("one address may not connect without end", async () => {
  await oneMinute();
  const id = newRoom().id, ends = [];
  for (let i = 0; i < 31; i++) ends.push(await (await b.line(id, `2001:db8::${i.toString(16)}`)).end());
  assert.deepEqual([ends[0], ends[30]], [4404, 4429]);
  assert.equal(await (await b.line(id, "2001:db8:0:1::1")).end(), 4404);
});

test("a code is for one room at a time", async () => {
  const o = await registered(), other = await own(b);
  assert.deepEqual(await o.line.ask({ code: o.code }), { code: true, reason: null });
  const spare = await b.code();
  assert.equal((await o.line.ask({ code: spare.code })).code, true);
  assert.equal((await b.db.prepare("SELECT room FROM codes WHERE id = ?").bind(spare.id).first())!.room, null);
  for (const set of [{ expires: Date.now() - 1 }, { revoked: 1 }] as Record<string, number>[]) assert.deepEqual(await other.line.ask({ code: (await b.code(set)).code }), { code: false, reason: "expired" });
  assert.equal((await own(b, o)).ready.relay, null);
  // Two rooms at the same moment.
  const one = await b.code(), rooms = await Promise.all([own(b), own(b), own(b)]);
  // Whoever loses the code again at once may be closed before the answer.
  const got = await Promise.allSettled(rooms.map(r => r.line.ask({ code: one.code })));
  assert.ok(got.some(g => g.status === "fulfilled") && got.every(g => g.status === "rejected" || g.value.code), JSON.stringify(got));
  const last = (await b.db.prepare("SELECT room FROM codes WHERE id = ?").bind(one.id).first())!.room, at = rooms.findIndex(r => r.id === last);
  await Promise.all(rooms.map((r, i) => i === at ? null : r.line.end())); assert.deepEqual(rooms.map(r => r.line.closed), rooms.map((_, i) => i === at ? null : 4410));
});

test("a code moves to the newest sound server", async () => {
  const o = await registered(), d = await b.device(o.id), next = await own(b); await o.line.next();
  await relay(o.line); const before = b.cloud.issued.at(-1)!.username;
  // Only an unused code expires.
  await b.db.prepare("UPDATE codes SET expires = 1 WHERE id = ?").bind(o.number).run();
  assert.equal((await next.line.ask({ code: o.code })).code, true);
  assert.equal(await o.line.end(), 4410); assert.equal(await d.end(), 4404);
  assert.equal((await relay(next.line)).reason, null); const after = b.cloud.issued.at(-1)!;
  assert.equal(after.tag, o.tag);
  await b.tend(fifth() + 60_000); assert.ok(b.cloud.revoked.includes(before)); assert.ok(!b.cloud.revoked.includes(after.username));
  // The last one may still be reached, but not through the relay, until it uses the code again.
  const back = await own(b, o); assert.equal(back.ready.relay, "none"); assert.equal((await relay(back.line)).reason, "none"); assert.equal(next.line.closed, null);
  assert.equal((await back.line.ask({ code: o.code })).code, true); assert.equal(await next.line.end(), 4410);
  // Moving does not undo a stop.
  await b.db.prepare("UPDATE codes SET stopped = 1 WHERE id = ?").bind(o.number).run();
  const third = await own(b); await third.line.ask({ code: o.code }); assert.equal((await relay(third.line)).reason, "stopped");
});

test("wrong codes are not heard for long", async () => {
  const o = await own(b);
  for (let i = 0; i < 5; i++) assert.equal((await o.line.ask({ code: i % 2 ? newCode() : "nonsense" })).reason, "wrong");
  const right = await b.code();
  assert.equal((await o.line.ask({ code: right.code })).reason, "many");
  await b.sleep(o.id);
  assert.equal((await o.line.ask({ code: right.code })).reason, "many");
  // The same address with new rooms.
  await oneMinute();
  const reasons = [];
  for (let i = 0; i < 4; i++) { const r = await own(b, newRoom(), "10.9.9.9"); for (let k = 0; k < 3; k++) reasons.push((await r.line.ask({ code: newCode() })).reason); }
  assert.deepEqual([reasons[9], reasons[10], reasons[11]], ["wrong", "many", "many"]);
});

test("the credentials", async () => {
  const o = await registered(), v = await relay(o.line), now = Date.now();
  const mine = b.cloud.issued.at(-1)!;
  assert.deepEqual(v.servers, [{ urls: ["stun:stun.example:3478"], username: null, credential: null }, { urls: ["turn:turn.example:3478?transport=udp"], username: mine.username, credential: TURN_PASSWORD }]);
  assert.equal(v.reason, null); assert.equal(mine.ttl, 3600); assert.equal(mine.tag, o.tag);
  assert.ok(Math.abs(v.until - now - HOUR) < 5000);
  const none = await own(b), before = b.cloud.issued.length, w = await relay(none.line);
  assert.equal(w.reason, "none"); assert.equal(w.until, null); assert.ok(w.servers.every((s: any) => s.urls.every((u: string) => u.startsWith("stun:")) && !s.credential));
  assert.equal(b.cloud.issued.length, before);
  b.cloud.down.add("turn"); assert.equal((await relay(o.line)).reason, "unreachable"); b.cloud.down.clear();
  await oneMinute();
  const greedy = await registered();
  for (let i = 0; i < 10; i++) assert.equal((await relay(greedy.line)).reason, null);
  assert.equal((await relay(greedy.line)).reason, "many");
});

test("a room that was stopped, and all of them", async () => {
  const o = await registered(), other = await registered();
  await relay(o.line); const name = b.cloud.issued.at(-1)!.username;
  await relay(other.line); const others = b.cloud.issued.at(-1)!.username;
  await b.db.prepare("UPDATE codes SET stopped = 1 WHERE id = ?").bind(o.number).run();
  assert.equal((await relay(o.line)).reason, "stopped"); assert.equal((await relay(other.line)).reason, null);
  assert.equal((await o.line.ask({ code: (await b.code()).code })).code, true); assert.equal((await relay(o.line)).reason, "stopped");
  b.cloud.down.add("revoke"); await b.tend(fifth() + 60_000); assert.ok(!b.cloud.revoked.includes(name)); b.cloud.down.clear();
  await b.tend(fifth() + 60_000); await b.tend(fifth() + 60_000);
  assert.equal(b.cloud.revoked.filter(n => n === name).length, 1); assert.ok(!b.cloud.revoked.includes(others));
  await b.db.prepare("UPDATE state SET stopped = 1").run();
  assert.equal((await relay(other.line)).reason, "stopped");
  await b.tend(fifth() + 60_000); assert.ok(b.cloud.revoked.includes(others));
  await b.db.prepare("UPDATE state SET stopped = NULL").run();
  assert.equal((await relay(other.line)).reason, null);
});

test("the usage and its limits", async () => {
  const o = await registered({ cap: 2 * GB }), other = await registered();
  await relay(o.line); await relay(other.line);
  b.cloud.usage.set(o.tag, 2 * GB).set(other.tag, 1).set("total", 3 * GB);
  await b.tend(fifth());
  assert.equal((await relay(o.line)).reason, "code"); assert.equal((await relay(other.line)).reason, null);
  assert.ok(!b.cloud.revoked.includes(b.cloud.issued.find(i => i.tag === o.tag)!.username));
  const today = new Date(fifth()).toISOString().slice(0, 10);
  assert.deepEqual(await all(`SELECT day, bytes FROM usage JOIN codes ON codes.id = usage.code WHERE tag = '${o.tag}'`), [{ day: today, bytes: 2 * GB }]);
  assert.ok(b.cloud.queries.some(q => q.includes(o.tag) && q.includes(`keyId: "${SECRETS.TURN_KEY_ID}"`)));
  assert.ok(b.cloud.queries.some(q => !q.includes("keyId") && q.includes(`date_geq: "${today.slice(0, 8)}01"`)));
  b.cloud.usage.set("total", 800 * GB); await b.tend(fifth());
  assert.equal((await relay(other.line)).reason, "total");
  // The next period begins at zero.
  await b.db.prepare("UPDATE state SET period = '2020-01-01'").run(); assert.equal((await relay(other.line)).reason, null);
  b.cloud.usage.set("total", 0); b.cloud.down.add("usage"); await b.tend(fifth());
  assert.equal((await relay(other.line)).reason, null);
  await b.db.prepare("UPDATE state SET checked = checked - ?").bind(HOUR).run();
  assert.equal((await relay(other.line)).reason, "unknown"); assert.equal((await own(b, other)).ready.relay, "unknown");
  b.cloud.down.clear(); await b.tend(fifth());
  // Only this code could not be looked up for an hour.
  const late = await own(b, other); assert.equal(late.ready.relay, null);
  await b.db.prepare("UPDATE codes SET checked = ?, since = ?, issued = ? WHERE tag = ?").bind(Date.now() - 2 * HOUR, Date.now() - 3 * HOUR, Date.now() - HOUR / 2, other.tag).run();
  assert.equal((await relay(late.line)).reason, "unknown");
  // One that was away for a week is not unknown when it comes back.
  await b.db.prepare("UPDATE codes SET checked = ?, since = ?, issued = ? WHERE tag = ?").bind(Date.now() - 100 * HOUR, Date.now() - 110 * HOUR, Date.now() - 103 * HOUR, other.tag).run();
  assert.equal((await relay(late.line)).reason, null); assert.equal((await relay(late.line)).reason, null);
});

test("the usage is kept for twelve months", async () => {
  const { id } = await b.code(), midnight = Date.UTC(2027, 2, 9);
  const days = async () => (await all(`SELECT day FROM usage WHERE code = ${id} ORDER BY day`)).map(r => r.day);
  await b.db.batch(["2026-03-31", "2026-04-01", "2027-02-28"].map(d => b.db.prepare("INSERT INTO usage (code, day, bytes) VALUES (?, ?, 1)").bind(id, d)));
  await b.tend(midnight + 300_000); assert.equal((await days()).length, 3);
  await b.tend(midnight); assert.deepEqual(await days(), ["2026-04-01", "2027-02-28"]);
  await b.tend(fifth());
});

test("the owner sees how much of the month is gone", async () => {
  const none = await own(b); assert.deepEqual(none.ready, { relay: "none", usage: null });
  const o = await registered({ cap: 3 * GB }), status = async () => (await o.line.ask({ status: true })).status, at = fifth(), now = new Date();
  const until = Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);
  assert.deepEqual(await status(), { relay: null, usage: { used: 0, cap: 3 * GB, until, checked: at } });
  await relay(o.line); assert.equal((await status()).usage.checked, null);
  b.cloud.usage.set(o.tag, GB); await b.tend(at);
  assert.deepEqual(await status(), { relay: null, usage: { used: GB, cap: 3 * GB, until, checked: at } });
  // A device asks for itself, also when the owner is away. It gets no credential.
  const usage = async (id: string) => { const l = await b.line(`${id}/usage`), v = await l.next(); assert.equal(await l.end(), 1000); return v; }, issued = b.cloud.issued.length;
  assert.deepEqual(await usage(o.id), await status());
  assert.deepEqual(await usage(none.id), { relay: "none", usage: null }); assert.deepEqual(await usage(newRoom().id), { relay: "none", usage: null });
  assert.equal(b.cloud.issued.length, issued);
  // Another month does not count, and a cap that is changed later does at once.
  await b.db.prepare("INSERT INTO usage (code, day, bytes) VALUES (?, ?, ?)").bind(o.number, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)).toISOString().slice(0, 10), 9 * GB).run();
  assert.equal((await status()).usage.used, GB);
  await b.db.prepare("UPDATE codes SET cap = ? WHERE id = ?").bind(GB, o.number).run();
  assert.equal((await status()).relay, "code"); assert.equal((await own(b, o)).ready.usage!.cap, GB);
});

test("a hundred busy codes stay within the free plan", async () => {
  await b.db.prepare("UPDATE codes SET issued = NULL").run();
  const now = Date.now(), busy = [];
  for (let i = 0; i < 100; i++) busy.push(await b.code({ room: `busy ${i}`, used: 1, issued: now, since: now }));
  await b.db.batch(busy.map((c, i) => b.db.prepare("INSERT INTO credentials (username, code, until) VALUES (?, ?, ?)").bind(`busy ${i}`, c.id, now + HOUR)));
  await b.db.prepare("UPDATE codes SET stopped = 1 WHERE id IN (SELECT id FROM codes ORDER BY id DESC LIMIT 50)").run();
  const spent = [];
  for (let i = 0; i < 5; i++) { const was = b.cloud.requests; await b.tend(fifth(now) + i * 300_000); spent.push(b.cloud.requests - was); }
  assert.ok(Math.max(...spent) <= 48, String(spent));
  assert.equal((await b.db.prepare("SELECT COUNT(*) AS n FROM codes WHERE issued = ? AND checked IS NULL").bind(now).first())!.n, 0);
  assert.equal((await b.db.prepare("SELECT COUNT(*) AS n FROM credentials WHERE username LIKE 'busy%' AND revoked IS NOT NULL").first())!.n, 50);
  await b.tend(fifth(now + 2 * HOUR)); assert.equal((await b.db.prepare("SELECT COUNT(*) AS n FROM credentials").first())!.n, 0);
});

test("nothing secret is kept or said", async () => {
  const o = await registered(); await relay(o.line);
  const kept = JSON.stringify([await all("SELECT * FROM codes"), await all("SELECT * FROM credentials"), await all("SELECT * FROM state")]), said = b.said.join("");
  for (const s of [o.code, readCode(o.code)!, Buffer.from(o.secret).toString("hex"), Buffer.from(o.secret).toString("base64url"), TURN_PASSWORD, ...Object.values(SECRETS).slice(1).filter(s => s !== "account")]) { assert.ok(!kept.includes(s)); assert.ok(!said.includes(s)); }
  for (const s of [o.id, "a name nobody may see"]) assert.ok(!said.includes(s));
});
