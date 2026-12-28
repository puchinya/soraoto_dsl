// Several devices that share one place in Google Drive.
import assert from "node:assert";
import { test } from "node:test";
import { memoryDatabase } from "../src/core/database.ts";
import { type Channel, Library, titleOf } from "../src/core/library.ts";
import { Bodies } from "../src/core/plugin/bodies.ts";
import { Computers } from "../src/core/plugin/computers.ts";
import { Plugins } from "../src/core/plugin/plugins.ts";
import { writePreset } from "../src/core/plugin/presets.ts";
import { Drive } from "../src/core/sync/drive.ts";
import { Key } from "../src/core/sync/key.ts";
import { Sync } from "../src/core/sync/sync.ts";
import { catalog } from "../scripts/songs.ts";
import { FakeDrive } from "./drive-fake.ts";

const song = (title: string, more = "") => `title: "${title}"\ntempo: 120\n${more}`;
async function device(drive: FakeDrive, { key = "key" as string | null, on = true, plugs = false } = {}) {
  const db = memoryDatabase(), bodies = new Bodies(db), plugins = new Plugins(db, bodies, { catalog: async () => ({}), download: async () => assert.fail() }), library = new Library(db), both: string[] = [], logs: string[] = [], net = { online: true, key };
  await library.open();
  const computers = new Computers(db);
  const sync = new Sync(library, bodies, plugins, new Drive(() => net.key, drive.fetch as typeof fetch), { flush: async () => {}, renamed: (a, b) => library.renameImports(a, b), both: (t) => { both.push(t); }, alone: async (f) => { await f(); return true; }, online: () => net.online, log: (e, v) => { logs.push(`${e} ${JSON.stringify(v)}`); } }, computers);
  if (on) await library.setDevice({ sync: true, syncPlugins: plugs });
  const live = () => library.shelf.songs.filter((s) => !s.gone);
  const run = async () => { if (key && !started) { started = true; sync.key = true; } await sync.run(); await sync.look(); };
  let started = false;
  return { db, computers, library, bodies, plugins, sync, both, logs, net, run, live, titles: () => live().map(titleOf).sort(), one: (title: string) => live().find((s) => titleOf(s) === title)!, mode: () => sync.state.mode, edit: async (title: string, text: string) => { const row = live().find((s) => titleOf(s) === title)!; await library.write("songs", row, text); } };
}
type Device = Awaited<ReturnType<typeof device>>;
/** Until nobody has anything to say. */
async function settle(drive: FakeDrive, ...devices: Device[]) {
  for (let i = 0; i < 8; i++) { const was = JSON.stringify([...drive.files.values()]); for (const d of devices) await d.run(); if (was === JSON.stringify([...drive.files.values()]) && i) { for (const d of devices) assert.deepStrictEqual([d.mode(), d.logs], ["synced", []]); return; } }
  assert.fail("the devices never come to rest");
}
const same = (...devices: Device[]) => { const all = devices.map((d) => { const { songs, modules, settings } = d.library.shelf; return { songs: songs.map((s) => [s.id, s.text, !!s.gone]).sort(), modules: modules.map((m) => [m.id, m.name, m.text, !!m.gone]).sort(), settings }; }); for (const other of all.slice(1)) assert.deepStrictEqual(other, all[0]); };

test("songs, modules and settings come to another device", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
  await a.library.addSong(song("One")); await a.library.addSong(song("青い空")); await a.library.addModule(`${"長い名前🎹".repeat(20)}.soraoto`, "let x = !p\n");
  await a.library.set({ size: "15" });
  await a.sync.look();
  assert.deepStrictEqual([a.mode(), a.sync.state.pending.size], ["again", 4]);
  await settle(drive, a, b);
  same(a, b);
  assert.deepStrictEqual(b.titles(), ["One", "青い空"]);
  assert.strictEqual(b.library.shelf.settings.size, "15");
  // People see songs in a folder of their own. The rest is out of sight.
  const folder = drive.of("folder"); assert.strictEqual(folder.length, 1);
  assert.deepStrictEqual(drive.of("song").map((f) => [f.name, f.mimeType, f.parents[0] === folder[0].id]).sort(), [["One.soraoto", "text/plain", true], ["青い空.soraoto", "text/plain", true]]);
  assert.deepStrictEqual(drive.of("settings").map((f) => f.parents), [["appDataFolder"]]);
  // With nothing new, only lists are read.
  drive.asked = []; await a.run();
  assert(drive.asked.every((r) => r === "GET /drive/v3/files"), drive.asked.join());
});

test("a change, a title, the trash and back", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
  await a.library.addSong(song("One")); await settle(drive, a, b);
  await a.edit("One", song("Uno", "key: C.major\n")); await settle(drive, a, b); same(a, b);
  assert.deepStrictEqual([b.titles(), drive.of("song")[0].name], [["Uno"], "Uno.soraoto"]);
  await b.library.trash("songs", b.one("Uno")); await settle(drive, b, a); same(a, b);
  assert.deepStrictEqual([a.live().length, drive.of("song")[0].trashed], [0, true]);
  await a.library.restore("songs", a.library.shelf.songs[0]); await settle(drive, a, b); same(a, b);
  assert.deepStrictEqual([b.titles(), drive.of("song")[0].trashed], [["Uno"], false]);
  await b.library.erase("songs", b.one("Uno")); await settle(drive, b, a);
  assert.deepStrictEqual([a.live().length, drive.of("song")[0].trashed], [0, true]);
});

test("both devices changed a song: both texts stay", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
  await a.library.addSong(song("One")); await settle(drive, a, b);
  const id = a.one("One").id;
  await a.edit("One", song("One", "// from a\n")); await b.edit("One", song("One", "// from b\n"));
  await a.run(); await b.run();
  // The device that comes second keeps its own under the old name.
  assert.match(b.library.song(id)!.text, /from b/); assert.match(b.one("One 2").text, /from a/); assert.deepStrictEqual(b.both, ["One 2"]);
  await settle(drive, a, b); same(a, b);
  assert.deepStrictEqual(a.titles(), ["One", "One 2"]);
  // The same change twice is one change.
  await a.edit("One", song("One", "// same\n")); await b.edit("One", song("One", "// same\n")); await settle(drive, a, b);
  assert.deepStrictEqual(a.titles(), ["One", "One 2"]);
});

test("an edit wins over the trash, on both sides", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
  await a.library.addSong(song("One")); await a.library.addSong(song("Two")); await settle(drive, a, b);
  await a.library.trash("songs", a.one("One")); await b.edit("One", song("One", "// alive\n"));
  await b.library.erase("songs", b.one("Two")); await a.edit("Two", song("Two", "// alive\n"));
  await settle(drive, a, b); same(a, b);
  assert.deepStrictEqual(a.live().map((s) => /alive/.test(s.text)), [true, true]);
});

test("settings, plugins and files: the newer one", async () => {
  const drive = new FakeDrive(), a = await device(drive, { plugs: true }), b = await device(drive, { plugs: true }), later = () => new Promise((r) => setTimeout(r, 5)), at = async (d: Device) => (await d.bodies.all()).map((r) => [r.path, r.sha256]);
  await a.bodies.keep("standard:x", "models/m.bin", new Blob(["0"])); await a.library.set({ size: "12" }); await settle(drive, a, b); assert.deepStrictEqual(await at(b), await at(a));
  await a.library.set({ size: "14" }); await a.bodies.keep("standard:x", "models/m.bin", new Blob(["a"])); await later();
  await b.library.set({ size: "17" }); const { sha256 } = await b.bodies.keep("standard:x", "models/m.bin", new Blob(["b"]));
  await settle(drive, b, a); same(a, b);
  assert.deepStrictEqual([a.library.shelf.settings.size, await at(a)], ["17", [["models/m.bin", sha256]]]);
  await a.bodies.drop((await a.bodies.all())[0]); await settle(drive, a, b);
  assert.deepStrictEqual([await at(b), drive.of("resource")], [[], []]);
  // Both devices begin at the same time, with files of their own.
  const other = new FakeDrive(), c = await device(other), d = await device(other); await c.library.set({ size: "12" }); await d.library.set({ size: "13" });
  await Promise.all([c.run(), d.run()]); await settle(other, c, d); same(c, d); assert.strictEqual(other.of("settings").length, 1);
});

test("what comes between the look and the write is kept", async () => {
  for (const moment of ["before the look", "after the look"]) {
    const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
    await a.library.addSong(song("One")); await settle(drive, a, b);
    await a.edit("One", song("One", "// from a\n"));
    let looks = 0;
    drive.before = (method, url) => { const now = moment === "before the look" ? method === "GET" && /\/files\/\w+$/.test(url.pathname) : method === "PATCH" && url.pathname.startsWith("/upload"); if (now && !looks++) drive.write(drive.of("song")[0], song("One", "// from elsewhere\n")); };
    await a.run(); drive.before = () => {};
    assert.strictEqual(looks > 0, true);
    await settle(drive, a, b); same(a, b);
    assert.deepStrictEqual(a.live().map((s) => /from \w+/.exec(s.text)?.[0]).sort(), ["from a", "from elsewhere"], moment);
  }
});

test("a lost answer, an ended key, no space and no network", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive);
  await a.library.addSong(song("One")); await settle(drive, a, b);
  // The write arrives, and its answer does not.
  await a.edit("One", song("One", "// more\n"));
  const real = drive.fetch; let lost = 0;
  const fragile = new Drive(() => "key", (async (u: string, i?: RequestInit) => { const r = await real(u, i); if (i?.method === "PATCH" && !lost++) throw new TypeError("network"); return r; }) as typeof fetch);
  const c = new Sync(a.library, a.bodies, a.plugins, fragile, { flush: async () => {}, renamed: async () => {}, both: () => assert.fail("no conflict"), alone: async (f) => { await f(); return true; }, online: () => true, log: () => {} });
  c.key = true; await c.run(); assert.strictEqual(c.state.mode, "offline"); await c.run(); assert.strictEqual(c.state.mode, "synced"); await settle(drive, a, b); same(a, b);
  for (const [status, reason, mode, trouble] of [[401, "authError", "again", "key"], [403, "storageQuotaExceeded", "failed", "full"], [403, "userRateLimitExceeded", "failed", "busy"], [503, "backendError", "failed", "busy"]] as const) {
    const d = await device(drive); await d.library.addSong(song(reason));
    drive.before = () => Response.json({ error: { errors: [{ reason }] } }, { status });
    await d.run(); drive.before = () => {};
    assert.deepStrictEqual([d.sync.state.mode, d.sync.state.trouble], [mode, trouble], reason); assert(!JSON.stringify(d.logs).includes('"key"') || trouble === "key");
    assert(d.sync.state.pending.size >= 1);
    d.sync.key = false; d.sync.key = true; await d.sync.run(); await d.sync.look(); assert.strictEqual(d.mode(), "synced", reason);
  }
  a.net.online = false; await a.edit("One", song("One", "// offline\n")); await a.sync.look();
  assert.deepStrictEqual([a.mode(), a.sync.state.pending.size], ["offline", 1]);
});

test("shared modules: another name, and one name twice", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive), use = (n: string) => song("Song", `import "${n}"\n`);
  await a.library.addModule("riffs.soraoto", "let a = !p\n"); await a.library.addSong(use("riffs.soraoto").replace("Song", "A"));
  await b.library.addModule("riffs.soraoto", "let b = !f\n"); await b.library.addSong(use("riffs.soraoto").replace("Song", "B"));
  await settle(drive, a, b); same(a, b);
  const reads = (d: Device, title: string) => { const name = /import "(.*)"/.exec(d.one(title).text)![1]; return d.library.module(name)!.text; };
  for (const d of [a, b]) assert.deepStrictEqual([reads(d, "A"), reads(d, "B")], ["let a = !p\n", "let b = !f\n"]);
  await a.library.renameModule(a.library.module("riffs.soraoto")!, "licks.soraoto"); await settle(drive, a, b); same(a, b);
  for (const d of [a, b]) assert.deepStrictEqual([reads(d, "A"), reads(d, "B")], ["let a = !p\n", "let b = !f\n"]);
});

test("the user works in Google Drive, too", async () => {
  const drive = new FakeDrive(), a = await device(drive);
  await a.library.addSong(song("One")); await settle(drive, a);
  const file = drive.of("song")[0];
  drive.touch(file, { name: "My name.soraoto", parents: ["elsewhere"] }); await settle(drive, a); await a.edit("One", song("Two")); await settle(drive, a);
  assert.deepStrictEqual([file.name, a.titles(), drive.of("song").length], ["My name.soraoto", ["Two"], 1]);
  drive.write(file, song("Three")); await settle(drive, a); assert.deepStrictEqual(a.titles(), ["Three"]);
  drive.files.delete(file.id); await settle(drive, a); assert.deepStrictEqual([a.titles(), a.library.shelf.songs.length], [[], 1]);
});

test("nothing is asked without sync, and only the chosen kinds go", async () => {
  const drive = new FakeDrive(), off = await device(drive, { on: false }); await off.library.addSong(song("One")); await off.run();
  assert.deepStrictEqual([drive.asked, off.mode()], [[], "off"]);
  const a = await device(drive); await a.library.setDevice({ syncSongs: false }); await a.library.addSong(song("One")); await a.library.set({ size: "17" }); await settle(drive, a);
  assert.deepStrictEqual([...drive.files.values()].map((f) => f.appProperties.kind), ["settings"]);
});

test("a kind that is chosen during a round comes right after it", async () => {
  const drive = new FakeDrive(), a = await device(drive); await a.library.addSong(song("One")); await settle(drive, a);
  // The answers wait until the kind is chosen.
  const answer = drive.fetch; let waits: Promise<void> | undefined, go = () => {}, asked = () => {};
  drive.fetch = async (...of) => { const got = await answer(...of); asked(); await waits; return got; };
  const b = await device(drive); await b.library.setDevice({ syncSongs: false }); await b.run();
  waits = new Promise((r) => { go = r; }); const first = new Promise<void>((r) => { asked = r; }), round = b.sync.run(); await first;
  await b.library.setDevice({ syncSongs: true }); b.sync.soon(); go(); await round;
  for (let i = 0; i < 100 && !b.titles().length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(b.titles(), ["One"]);
});

test("another account begins from nothing, and loses nothing", async () => {
  const drive = new FakeDrive(), a = await device(drive); await a.library.addSong(song("One")); await settle(drive, a);
  drive.files.clear(); drive.account = "person-2"; a.sync.key = false; a.sync.key = true; await settle(drive, a);
  assert.deepStrictEqual([a.titles(), drive.of("song").length], [["One"], 1]);
});

test("many edits by three devices in any order", async () => {
  for (let seed = 1; seed <= 12; seed++) {
    let n = seed * 7919; const pick = (k: number) => (n = (n * 48271) % 2147483647) % k, drive = new FakeDrive(), all = [await device(drive), await device(drive), await device(drive)], lines = new Set<string>();
    for (let i = 0; i < 25; i++) {
      const d = all[pick(3)], live = d.live(), what = pick(6), line = `// ${seed}-${i}\n`;
      if (what === 0 || !live.length) { await d.library.addSong(song(`S${i}`, line)); lines.add(line); }
      else if (what < 4) { const row = live[pick(live.length)]; await d.library.write("songs", row, row.text + line); lines.add(line); }
      else await d.run();
    }
    await settle(drive, ...all); same(...all);
    // Every line that anybody wrote is still in some song.
    const text = all[0].live().map((s) => s.text).join("\n"); for (const line of lines) assert(text.includes(line), `seed ${seed}: ${line}`);
  }
});

test("the key passes between tabs and ends", async () => {
  const tabs: Channel[] = [], tab = () => { const c: Channel = { onmessage: null, postMessage(data) { for (const t of tabs) if (t !== c) t.onmessage?.({ data: structuredClone(data) }); } }; tabs.push(c); return c; };
  const window = tab(), a = new Key(tab()), said: string[] = []; a.changed = (w) => said.push(w);
  window.postMessage({ key: { token: "secret", until: Date.now() + 60 } }); assert.strictEqual(a.token, "secret");
  const b = new Key(tab()); b.ask(); assert.strictEqual(b.token, "secret");
  b.leave(); assert.deepStrictEqual([a.token, b.token, said], [null, null, ["came", "left"]]);
  window.postMessage({ key: { token: "secret", until: Date.now() + 30 } }); await new Promise((r) => setTimeout(r, 60)); assert.deepStrictEqual([a.token, said.at(-1)], [null, "ended"]);
});

test("the files of a song go with it, each content once", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive), blob = new Blob([new Uint8Array(6 << 20).fill(9)]), { sha256 } = await a.bodies.put(blob);
  const files = (title: string, name: string) => song(title, `track T { sound: SuperSynth { files { "${name}": "sha256:${sha256}" } } }\n`);
  await a.library.addSong(files("One", "x.bin")); await a.library.addSong(files("Two", "y.bin"));
  let came = 0; b.bodies.listen(() => { came++; });
  await settle(drive, a, b); same(a, b);
  assert.deepStrictEqual(drive.of("body").map((f) => [f.parents, f.body!.size]), [[["appDataFolder"], blob.size]]);
  assert.deepStrictEqual(await (await b.bodies.get(sha256))!.arrayBuffer(), await blob.arrayBuffer()); assert.strictEqual(came, 1);
  // Nothing new, another title: no content moves.
  drive.asked = []; await a.run(); assert(drive.asked.every((r) => r === "GET /drive/v3/files"), drive.asked.join());
  drive.asked = []; await a.edit("One", files("Uno", "x.bin")); await settle(drive, a, b); assert(!drive.asked.some((r) => /^(PUT|DELETE)/.test(r) || r === "POST /upload/drive/v3/files"), drive.asked.join());
  // It goes when it is old and no song names it.
  await a.edit("Uno", song("Uno")); await a.edit("Two", song("Two")); await settle(drive, a, b); assert.strictEqual(drive.of("body").length, 1);
  drive.touch(drive.of("body")[0], { createdTime: new Date(Date.now() - 31 * 86_400_000).toISOString() }); await settle(drive, a, b); assert.strictEqual(drive.of("body").length, 0);
  // A device that names it again has it, and sends it again.
  await b.edit("Two", files("Two", "y.bin")); await settle(drive, a, b); assert.strictEqual(drive.of("body").length, 1);
});

test("a file that cannot be sent holds nothing else up", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive), { sha256 } = await a.bodies.put(new Blob(["large"])), named = song("One", `track T { sound: SuperSynth { files { "x": "sha256:${sha256}" } } }\n`);
  await a.library.addSong(named);
  drive.before = (_, url) => (url.searchParams.get("uploadType") === "resumable" ? Response.json({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }) : undefined);
  await a.run(); assert.deepStrictEqual([a.mode(), a.sync.state.trouble, a.sync.state.pending.size], ["failed", "full", 0]);
  await b.run(); assert.deepStrictEqual([b.titles(), b.mode()], [["One"], "synced"]); assert.strictEqual(await b.bodies.get(sha256), undefined);
  drive.before = () => {}; await a.run(); a.logs.length = 0; await settle(drive, a, b); assert.strictEqual((await b.bodies.get(sha256))!.size, 5);
  // A content that is not what its name says is not used, and the right one takes its place.
  const c = await device(drive); drive.of("body")[0].body = new Blob(["wrong"]); await c.run(); assert.strictEqual(await c.bodies.get(sha256), undefined); assert.strictEqual(drive.of("body").length, 0);
  await a.run(); c.logs.length = 0; await c.run(); assert.strictEqual((await c.bodies.get(sha256))!.size, 5);
});

const row = (plugin: string, sha256: string, size: number) => ({ id: `user/${plugin}`, plugin, origin: "user" as const, name: plugin, vendor: "V", version: "1.0.0", kind: "instrument" as const, form: "wasm" as const, sha256, size, changed: Date.now() });
test("only what the user added to Plugins goes, and its content waits until somebody uses it", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive, { plugs: true }), body = new Blob([new Uint8Array(3000).fill(5)]), { sha256, size } = await a.bodies.put(body), long = `models/${"長い名前".repeat(20)}.bin`;
  await a.plugins.take(row("net.one", sha256, size)); await a.db.put("plugins", { ...row("net.standard", sha256, size), id: "standard/net.standard", origin: "standard" } as never);
  const file = await a.bodies.keep("user:net.one", long, new Blob(["model"])), inside = await a.bodies.put(new Blob(["take"]));
  await a.bodies.keep("standard:net.puchinya.soraoto.eq", "presets/Mine.soraotopreset", new Blob([writePreset(catalog.EQ, "Mine", {}, { files: { "take.bin": inside.sha256 }, slots: {} })]));
  await a.library.addSong(song("One", `track T { sound: X { slots { models { "m.bin": "sha256:${file.sha256}" } } } }\n`));
  // It is off at first: a song goes without the files of the user.
  await settle(drive, a, b); assert.deepStrictEqual([drive.of("plugin"), drive.of("resource"), drive.of("body")], [[], [], []]);
  await a.library.setDevice({ syncPlugins: true }); await settle(drive, a, b);
  assert.deepStrictEqual((await b.plugins.all()).map((p) => [p.id, p.sha256]), [["user/net.one", sha256]]); assert.deepStrictEqual((await b.bodies.all()).map((r) => r.id), (await a.bodies.all()).map((r) => r.id));
  assert.deepStrictEqual(drive.of("body").map((f) => [f.parents[0], f.appProperties.plugins]), Array(4).fill(["appDataFolder", "1"]));
  // Presets are small and come at once, with what they need.
  assert.ok(await b.bodies.get(inside.sha256)); assert.strictEqual(await b.bodies.get(sha256), undefined); assert.strictEqual(await b.bodies.get(file.sha256), undefined);
  await assert.rejects(b.plugins.installed("net.one"), /another device/); assert.deepStrictEqual([...b.sync.state.coming], [sha256]);
  await settle(drive, a, b); assert.strictEqual((await b.bodies.get(sha256))!.size, size); assert.strictEqual(b.sync.state.coming.size, 0); assert.strictEqual(await b.bodies.get(file.sha256), undefined);
  // Without a change nothing is read or sent, and another name sends the list alone.
  const writes = a.bodies.writes; drive.asked = []; await a.run(); await b.run(); assert(drive.asked.every((r) => r === "GET /drive/v3/files"), drive.asked.join()); assert.strictEqual(a.bodies.writes, writes);
  drive.asked = []; await a.bodies.rename((await a.bodies.all()).find((r) => r.path === long)!, "models/short.bin"); await settle(drive, a, b);
  assert(!drive.asked.some((r) => r.startsWith("PUT")), drive.asked.join()); assert.deepStrictEqual((await b.bodies.all()).map((r) => r.path).sort(), ["models/short.bin", "presets/Mine.soraotopreset"]); assert.strictEqual(drive.of("body").length, 4);
  // A device without these files knows nothing of them, so it lets them be.
  const c = await device(drive); for (const f of drive.of("body")) f.createdTime = new Date(Date.now() - 31 * 86_400_000).toISOString(); await settle(drive, c); assert.strictEqual(drive.of("body").length, 4);
  await b.plugins.remove((await b.plugins.all())[0], true); await settle(drive, b, a); assert.deepStrictEqual([(await a.plugins.all()).map((p) => p.origin), (await a.bodies.all()).length], [["standard"], 1]);
});

test("a large file goes on where it broke off, in both directions", async () => {
  const drive = new FakeDrive(), a = await device(drive, { plugs: true }), b = await device(drive, { plugs: true }), size = 20 << 20, bytes = new Uint8Array(size); for (let i = 0; i < size; i += 997) bytes[i] = i;
  const { sha256 } = await a.bodies.keep("user:x", "models/big.bin", new Blob([bytes])), real = drive.fetch, breaks = (from: number, method: string) => { let n = 0; drive.before = (m, url) => { if (m === method && (m === "PUT" || url.searchParams.get("alt") === "media") && ++n === from) throw new TypeError("network"); }; };
  assert.ok(real); breaks(3, "PUT"); await a.run(); assert.strictEqual(a.mode(), "offline"); assert.strictEqual(drive.of("body").length, 0);
  drive.before = () => {}; drive.asked = []; await a.run(); a.logs.length = 0;
  // One question where it was, and the last part.
  assert.strictEqual(drive.asked.filter((r) => r.startsWith("PUT")).length, 2); assert.strictEqual(drive.asked.filter((r) => r === "POST /upload/drive/v3/files").length, 1); assert.strictEqual(drive.of("body")[0].body!.size, size);
  await b.run(); await b.bodies.need(sha256); breaks(3, "GET"); await b.run(); assert.strictEqual(b.mode(), "offline"); assert.strictEqual(await b.bodies.get(sha256), undefined);
  drive.before = () => {}; drive.asked = []; await b.run(); b.logs.length = 0; assert.strictEqual(drive.asked.filter((r) => /files\/\w+$/.test(r)).length, 1); assert.deepStrictEqual(await (await b.bodies.get(sha256))!.bytes(), bytes);
  assert.deepStrictEqual((await b.db.all("bodies")).map((r) => r.id), [sha256], "no parts stay"); await settle(drive, a, b);
});

test("a file that Google Drive has no space for is left out, and the others go", async () => {
  const drive = new FakeDrive(), a = await device(drive, { plugs: true }); drive.limit = 5000;
  await a.bodies.keep("user:x", "models/a.bin", new Blob([new Uint8Array(9000)])); await a.bodies.keep("user:x", "models/b.bin", new Blob([new Uint8Array(100)]));
  await a.run(); assert.deepStrictEqual([a.sync.state.trouble, drive.of("body").map((f) => f.body!.size), drive.of("resource").length], ["full", [100], 2]);
  drive.limit = undefined; await a.run(); assert.deepStrictEqual([a.mode(), drive.of("body").length], ["synced", 2]);
});

test("the devices know the same computers, and no device tells its own key", async () => {
  const drive = new FakeDrive(), a = await device(drive), b = await device(drive), bytes = (n: number, k = 32) => new Uint8Array(k).fill(n);
  const said = (generation: number, name = "Studio") => ({ room: bytes(1), key: bytes(10 + generation), generation, name }), seen = async (d: Device) => (await d.computers.all()).map((c) => [c.name, c.generation, c.key[0], c.grant?.key[0] ?? null]);
  await a.computers.heard(said(1), { device: bytes(3, 16), key: bytes(99) });
  await settle(drive, a, b);
  assert.deepStrictEqual([await seen(a), await seen(b)], [[["Studio", 1, 11, 99]], [["Studio", 1, 11, null]]]);
  assert(!JSON.stringify([...drive.files.values()]).includes(Buffer.from(bytes(99)).toString("base64url")));
  // The server gave a new key after a device was revoked. An old one that comes later changes nothing.
  await b.computers.heard(said(2), { device: bytes(4, 16), key: bytes(98) });
  await a.computers.heard(said(1));
  await settle(drive, a, b);
  assert.deepStrictEqual([await seen(a), await seen(b)], [[["Studio", 2, 12, 99]], [["Studio", 2, 12, 98]]]);
  await a.computers.heard(said(1));
  await settle(drive, a, b);
  assert.deepStrictEqual((await seen(a))[0], ["Studio", 2, 12, 99]);
  // A device that uses the computer goes on when another one forgets it, and one that never did does not.
  const c = await device(drive);
  await settle(drive, a, b, c);
  assert.deepStrictEqual(await seen(c), [["Studio", 2, 12, null]]);
  await a.computers.forget((await a.computers.all())[0].room);
  await settle(drive, a, b, c);
  assert.deepStrictEqual([await seen(a), await seen(b), await seen(c)], [[], [["Studio", 2, 12, 98]], []]);
  assert.strictEqual(drive.of("server").length, 0);
  // Who does not want that keeps it here.
  await b.library.setDevice({ syncServers: false }); await b.computers.heard({ ...said(1), room: bytes(2) });
  await settle(drive, a, b);
  assert.deepStrictEqual(await seen(a), []);
});
