// The folder `Plugins`: what may go in, how it is kept, and what a song gets of it. No code of a plugin runs here.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import type { Catalog } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { decode, encode } from "../../engine/host/cbor.ts";
import { checkedDescriptor } from "../../engine/host/engine.ts";
import { crcOf, openPackage, pack } from "../../engine/ui/archive.ts";
import { catalog } from "../scripts/songs.ts";
import { type Database, memoryDatabase } from "../src/core/database.ts";
import { Bodies, addToSlot, hashOf } from "../src/core/plugin/bodies.ts";
import { type OfferedPlugin, fetchOffered, parseMarketplace } from "../src/core/plugin/offered.ts";
import { type PluginRow, Plugins, homeOf, importPath, installedId } from "../src/core/plugin/plugins.ts";
import { songCompiler } from "../src/core/song.ts";
import { importPlugin } from "../src/edit/definitions.ts";
import { patch } from "../src/edit/text.ts";

const wasm = (name: string) => readFileSync(new URL(`../../build/engine/${name}.wasm`, import.meta.url)), SKETCH = wasm("sketch"), blob = (b: Uint8Array) => new Blob([new Uint8Array(b)]);
/** The module with another descriptor. */
function variant(change: Record<string, unknown>, from: Uint8Array = SKETCH) {
  const read = (at: number): [number, number] => { let v = 0, s = 0; for (;;) { const b = from[at++]; v |= (b & 127) << s; s += 7; if (b < 128) return [v >>> 0, at]; } }, size = (n: number) => { const out: number[] = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; }, out: Uint8Array[] = [from.subarray(0, 8)];
  for (let at = 8; at < from.length;) {
    const start = at, kind = from[at], [length, body] = read(at + 1), end = body + length, [n, name] = read(body);
    if (!kind && new TextDecoder().decode(from.subarray(name, name + n)) === "soraoto.plugin.v1") { const next = encode({ ...decode(from.slice(name + n, end), true) as object, ...change }), head = from.subarray(body, name + n); out.push(Uint8Array.from([0, ...size(head.length + next.length)]), head, next); } else out.push(from.subarray(start, end));
    at = end;
  }
  return new Blob(out as Uint8Array<ArrayBuffer>[]);
}
const zip = async (files: Record<string, Blob>) => pack(await Promise.all(Object.entries(files).map(async ([path, body]) => ({ path, body, crc: await crcOf(body) }))));
const plugged = (more: Record<string, Blob> = {}, code = blob(SKETCH)) => zip({ "plugin.wasm": code, ...more });
function setUp({ db = memoryDatabase(), files = {} as Record<string, Uint8Array>, list = {} as Catalog, offered = [] as OfferedPlugin[], fetched = {} as Record<string, Uint8Array>, room = Infinity } = {}) {
  const bodies = new Bodies(db, { room: async () => room }), downloads: string[] = [], told: string[] = [];
  bodies.listen((w) => told.push(w));
  return {
    db, bodies, downloads, told,
    plugins: new Plugins(db, bodies, {
      catalog: async () => list,
      download: async (m) => { downloads.push(m); if (!files[m]) throw new Error("HTTP 404"); return blob(files[m]); },
      offered: async () => offered,
      fetchOffered: async (entry, opts) => {
        downloads.push(`offered:${entry.sha256}`);
        const bytes = fetched[entry.sha256];
        if (!bytes) throw new Error("HTTP 404");
        return fetchOffered(entry, {
          ...opts,
          fetcher: async (_url, init) => {
            if (init?.signal?.aborted) throw new DOMException("Aborted", "AbortError");
            const half = Math.floor(bytes.length / 2);
            const stream = new ReadableStream<Uint8Array>({
              start(controller) {
                controller.enqueue(bytes.subarray(0, half));
                if (init?.signal?.aborted) { controller.error(new DOMException("Aborted", "AbortError")); return; }
                controller.enqueue(bytes.subarray(half));
                controller.close();
              },
            });
            return new Response(stream, { status: 200, headers: { "Content-Length": String(bytes.length) } });
          },
        });
      },
    }),
  };
}
const ID = checkedDescriptor(new WebAssembly.Module(SKETCH)).id;

test("a .wasm and a .soraotoplug go in, and a song finds either by its ID", async () => {
  const s = setUp(), one = await s.plugins.check(blob(SKETCH)); assert.equal(one.row.plugin, ID); assert.equal((await s.plugins.all()).length, 0, "looking keeps nothing");
  await s.plugins.install(one);
  const compile = () => songCompiler({ catalog, describe: async (uri) => checkedDescriptor((await s.plugins.installed(installedId(uri)!)).module) }), text = (form: string) => `import plugin Mine from ${form ? `"./Plugins/${ID}.${form}"` : ID}\ntrack A { sound: Mine }\nsection S 1 { A { @1 c4 | } }\n`, wrong = async (form = "wasm") => (await compile()(text(form))).diagnostics.map((d) => d.message);
  for (const form of ["wasm", "soraotoplug", ""]) assert.deepEqual(await wrong(form), []);
  const packed = await s.plugins.check(await plugged({ "resources/a.txt": blob(new Uint8Array(9)) }, variant({ version: "9.0.0" }))); assert.deepEqual([packed.same?.version, packed.row.version, packed.row.form], [one.row.version, "9.0.0", "soraotoplug"]);
  const row = await s.plugins.install(packed); assert.equal((await s.plugins.all()).length, 1); assert.deepEqual([...(await s.plugins.installed(ID)).resources.keys()], ["a.txt"]); assert.equal((await s.plugins.installed(ID)).shared, false); assert.deepEqual(await wrong(), []); assert.deepEqual(await wrong(""), []);
  await s.plugins.switch(row, true); assert.match((await wrong())[0], /switched off/); assert.match((await wrong(""))[0], /switched off/); await s.plugins.switch({ ...row, off: true }, false); assert.deepEqual(await wrong(), []);
  await s.plugins.remove(row, false); assert.match((await wrong())[0], /not installed/); assert.match((await wrong(""))[0], /not installed/); assert.deepEqual(await s.plugins.all(), []);
});

test("only a plugin of the player may have a renderer", async () => {
  const body = readFileSync(new URL("../../build/engine/singer.soraotoplug", import.meta.url)), sha256 = await hashOf(blob(body)), about = { name: "Example Singer", vendor: "s", version: "1" };
  const list = { Singer: { id: "soraoto.example.singer", module: "singer", kind: "instrument", parameters: [], presets: {}, about, file: { sha256, size: body.length, form: "soraotoplug" } } } as Catalog, s = setUp({ list, files: { singer: body } });
  const opened = await s.plugins.standard("singer"); assert.deepEqual([opened.renderer?.id, opened.shared, opened.renderer && "files" in opened.renderer && opened.renderer.files.has("renderer/main.js")], [sha256, true, true]); assert.equal((await s.plugins.all())[0].form, "soraotoplug");
  await assert.rejects(s.plugins.check(blob(body)), /only plugins of the player/); await assert.rejects(s.plugins.check(blob(wasm("singer"))), /only plugins of the player/); await assert.rejects(async () => s.plugins.check(await plugged({ "renderer/main.js": new Blob(["a"]) })), /only plugins of the player/);
  // A row may come from another device with an older look at it.
  const row: PluginRow = { id: "user/soraoto.example.singer", plugin: "soraoto.example.singer", origin: "user", ...about, kind: "instrument", form: "soraotoplug", sha256, size: body.length, changed: 1 };
  await s.plugins.take(row); await assert.rejects(s.plugins.installed(row.plugin), /only plugins of the player/);
  const other = setUp({ list, files: { singer: Uint8Array.from([...body, 0]) } }); await assert.rejects(other.plugins.standard("singer"), /not the file/);
});

test("a plugin without its licenses does not go in", async () => {
  const s = setUp(), mit = { license: "MIT", text: "x" }, refuse = async (change: Record<string, unknown>, why: RegExp) => assert.rejects(async () => s.plugins.check(variant(change)), why);
  await refuse({ license: undefined }, /no license/); await refuse({ license: null }, /no license/); await refuse({ third_party: null }, /what of others/); await refuse({ license: "MIT" }, /broken|SPDX/);
  for (const license of ["", "MIT or so", "MIT/Apache-2.0", "(MIT", "MIT WITH"]) await refuse({ license: { ...mit, license } }, /SPDX/);
  await refuse({ license: { license: "MIT" } }, /no text/); await refuse({ license: { ...mit, file: "docs/licenses/a" } }, /two texts/); await refuse({ license: { ...mit, text: "x".repeat(4097) } }, /too long/); await refuse({ license: { ...mit, url: "javascript:alert(1)" } }, /https/);
  await refuse({ third_party: [mit] }, /no name/); await refuse({ third_party: [{ ...mit, name: 1 }] }, /no name/);
  for (const file of ["docs/licenses/none.txt", "docs/guide.md", "ui/main.soraotoui"]) await refuse({ third_party: [{ name: "A", license: "MIT", file }] }, /not in its archive/);
  assert.deepEqual(await s.plugins.all(), []);
  await s.plugins.check(variant({ license: { ...mit, license: "(MIT OR Apache-2.0 WITH LLVM-exception) AND LicenseRef-own" }, third_party: [] }));
  await s.plugins.check(variant({ third_party: [{ name: "A", license: "CC-BY-3.0", file: "docs/licenses/CC-BY-3.0.txt" }] }, wasm("soraoto-synth")));
});

test("only a good plugin goes in, and nothing is kept of another", async () => {
  const s = setUp(), refuse = async (file: Blob | Promise<Blob>, why: RegExp) => assert.rejects(async () => s.plugins.check(await file), why);
  await refuse(blob(new Uint8Array(100)), /neither/); await refuse(new Blob([]), /neither/); await refuse(blob(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), /not a plugin/); await refuse(blob(SKETCH.subarray(0, 5000)), /./);
  await refuse(blob(readFileSync(new URL("../../build/engine/engine-wasm.wasm", import.meta.url))), /not a plugin/);
  await refuse(variant({ id: "../up" }), /good id/); await refuse(variant({ id: "a/b" }), /good id/); await refuse(variant({ vendor: "" }), /vendor/); await refuse(variant({ kinds: ["analyzer"] }), /no instrument/);
  await refuse(zip({ "resources/a": new Blob(["a"]) }), /no plugin\.wasm/); await refuse(plugged({ "renderer/worker.js": new Blob(["a"]) }), /no renderer\/main\.js/); await refuse(zip({ "bundle.cbor": new Blob(["a"]) }), /bundle/);
  for (const path of ["resources/../../x", "/plugin.wasm", "resources\\x", "resources//x", "c:/x", "resources/./x"]) await refuse(plugged({ [path]: new Blob(["a"]) }), /not a good path/);
  await refuse(plugged({ "ui/main.soraotoui": new Blob(["a"]) }), /does not belong/);
  const body = new Blob(["same"]), crc = await crcOf(body), code = { path: "plugin.wasm", body: blob(SKETCH), crc: await crcOf(blob(SKETCH)) };
  await refuse(pack([code, { path: "resources/が", body, crc }, { path: "resources/が".normalize("NFD"), body, crc }]), /twice/); await refuse(pack([code, { path: "resources/x", body, crc: crc ^ 1 }]), /broken/);
  // The list of the ZIP says something else about its first file.
  const patched = async (at: number, value: number, bytes = 2) => { const all = Buffer.from(await (await plugged()).arrayBuffer()), list = all.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])); all.writeUIntLE(value, list + at, bytes); return blob(all); };
  await refuse(patched(8, 1), /another way/); await refuse(patched(10, 12), /another way/); await refuse(patched(40, 0xa1ff), /link/); await refuse(patched(24, 0x7fffffff, 4), /wrong size/); await refuse(patched(42, 0x7fffff00, 4), /cut off/);
  await refuse((await plugged()).slice(0, 5000), /cannot be read/);
  assert.deepEqual([await s.db.all("plugins"), await s.db.all("bodies"), s.told], [[], [], []]);
});

test("a compressed package is kept so that its files can be read in parts, and one that grows without end is refused", async () => {
  const packed = async (body: Uint8Array, says = body.length) => { const raw = deflateRawSync(body), z = Buffer.from(await (await zip({ "plugin.wasm": blob(SKETCH), "resources/m.bin": blob(raw) })).arrayBuffer()), last = z.lastIndexOf(Buffer.from([0x50, 0x4b, 1, 2])), head = z.readUInt32LE(last + 42), crc = await crcOf(blob(body)); for (const [at, m, c, s] of [[last, 10, 16, 24], [head, 8, 14, 22]]) { z.writeUInt16LE(8, at + m); z.writeUInt32LE(crc, at + c); z.writeUInt32LE(says, at + s); } return blob(z); };
  const s = setUp(), text = new TextEncoder().encode("model ".repeat(500) + Math.random()), found = await s.plugins.check(await packed(text));
  await s.plugins.install(found); assert.deepEqual(new Uint8Array(await (await s.plugins.installed(ID)).resources.get("m.bin")!.arrayBuffer()), text);
  await assert.rejects(s.plugins.check(await packed(new Uint8Array(1 << 20))), /wrong size/); await assert.rejects(s.plugins.check(await packed(text, 100)), /cannot be unpacked .*larger than it says/);
});

test("a package that the browser cannot unpack tells why, and the version before stays", async () => {
  const s = setUp(), code = blob(SKETCH), text = new Uint8Array(9 << 20).map((_, i) => i * 7 + (i >> 9)), body = new Blob([deflateRawSync(text)]);
  const packed = pack([{ path: "plugin.wasm", body: code, crc: await crcOf(code) }, { path: "resources/large.bin", body, crc: await crcOf(blob(text)), size: text.length }]);
  // A large file goes through several blobs, and is the same.
  const { resources } = await openPackage(packed); assert.deepEqual(Buffer.compare(await resources.get("resources/large.bin".slice(10))!.bytes(), text), 0);
  const was = await s.plugins.install(await s.plugins.check(await plugged())), Real = globalThis.DecompressionStream;
  globalThis.DecompressionStream = class { readable = new ReadableStream({ start(c) { c.error(new RangeError("Out of memory")); } }); writable = new WritableStream(); } as unknown as typeof Real;
  try { await assert.rejects(s.plugins.check(packed), /resources\/large\.bin cannot be unpacked \(RangeError: Out of memory\)/); } finally { globalThis.DecompressionStream = Real; }
  assert.deepEqual(await s.plugins.all(), [was]); assert.ok(await s.bodies.get(was.sha256));
  await s.plugins.check(packed);
});

test("an update keeps the files, and another vendor does not get them", async () => {
  const s = setUp(), home = `user:${ID}`; await s.plugins.install(await s.plugins.check(blob(SKETCH))); await s.bodies.keep(home, "models/a.bin", new Blob(["a"]));
  await s.plugins.install(await s.plugins.check(variant({ version: "2.0.0" }))); assert.equal((await s.bodies.resources(home, "models")).length, 1);
  // Its files stay when it goes, and so does the memory of whose they are.
  await s.plugins.remove((await s.plugins.all())[0], false); assert.equal((await s.plugins.all())[0].gone, true);
  const other = await s.plugins.check(variant({ vendor: "Somebody" })); assert.notEqual(other.same!.vendor, other.row.vendor); await s.plugins.install(other, false);
  assert.equal((await s.bodies.resources(home, "models")).length, 0); const [left] = await s.bodies.all(); assert.match(left.home, /^former:/); assert.equal(await (await s.bodies.get(left.sha256))!.text(), "a"); assert.ok(!(await s.plugins.all())[0].gone);
  await s.bodies.keep(home, "models/b.bin", new Blob(["b"])); await s.plugins.remove((await s.plugins.all())[0], true); assert.deepEqual([(await s.bodies.all()).map((r) => r.path), await s.plugins.all()], [["models/a.bin"], []]);
  // The same ID from another place is another folder.
  assert.equal(new Set(["soraoto-synth", `songs/Plugins/${ID}.wasm`, `plugin:${ID}`, "songs/x.wasm"].map((module) => homeOf({ id: ID, module }))).size, 3);
});

test("the plugins of the player come once for a version, and are what the catalog says", async () => {
  const files = { "soraoto-synth": readFileSync(new URL("../../build/engine/soraoto-synth.soraotoplug", import.meta.url)), "soraoto-drums": readFileSync(new URL("../../build/engine/soraoto-drums.soraotoplug", import.meta.url)) }, s = setUp({ files, list: catalog });
  await s.plugins.stock(); await s.plugins.stock(); assert.deepEqual(s.downloads.sort(), ["soraoto-drums", "soraoto-synth"]); assert.deepEqual((await s.plugins.all()).map((p) => p.origin), ["standard", "standard"]);
  const again = () => setUp({ db: s.db, files, list: catalog }), later = again(); assert.equal((await later.plugins.standard("soraoto-synth")).shared, true); assert.deepEqual(later.downloads, [], "the next page uses what is kept");
  // What is broken comes again.
  const hash = catalog.SoraotoSynth.file!.sha256; await s.db.put("bodies", { id: hash, body: blob(SKETCH), added: 0 } as never);
  const broken = again(); await broken.plugins.standard("soraoto-synth"); assert.deepEqual(broken.downloads, ["soraoto-synth"]); assert.equal(await hashOf((await broken.bodies.get(hash))!), hash);
  // Another version takes the place of the old one, and a wrong file is not used.
  const next = blob(await variant({ version: "2.0.0" }, wasm("soraoto-synth")).bytes()), list = { SoraotoSynth: { ...catalog.SoraotoSynth, file: { sha256: await hashOf(next), size: next.size } } }, newer = setUp({ db: s.db, files: { "soraoto-synth": await next.bytes() }, list });
  await newer.plugins.stock(); assert.deepEqual((await newer.plugins.all()).map((p) => [p.plugin, p.sha256]), [[catalog.SoraotoSynth.id, list.SoraotoSynth.file.sha256]]);
  await assert.rejects(setUp({ files, list }).plugins.standard("soraoto-synth"), /not the file/);
  // Without a place to keep it, it is used as it came.
  const closed: Database = { ...memoryDatabase(), put: async () => { throw new Error("no"); } }; assert.ok((await setUp({ db: closed, files, list: catalog }).plugins.standard("soraoto-synth")).module);
});

test("an offered plugin downloads on demand with progress, allows its trusted renderer, and refuses tampered or unlisted packages", async () => {
  const singer = readFileSync(new URL("../../build/engine/singer.soraotoplug", import.meta.url)), sha256 = await hashOf(blob(singer));
  const offer: OfferedPlugin = {
    id: "soraoto.example.singer", name: "example-singer", displayName: "Example Singer", descriptions: { en: "Test singer" },
    category: "vocal", kind: "instrument", format: "soraotoplug", author: "s", version: "0.1.0",
    license: "MIT", keywords: ["vocal"], size: singer.length, sha256,
    source: { source: "github-release", repo: "puchinya/example-singer", tag: "v0.1.0", asset: "singer.soraotoplug" },
  };
  const s = setUp({ offered: [offer], fetched: { [sha256]: singer } });
  // Opening an uninstalled offered plugin does not auto-download and tells the user where to get it.
  await assert.rejects(s.plugins.installed(offer.id), /Download it from the Plugins tab/);
  assert.deepEqual(s.downloads, []);

  // Aborting a download leaves nothing in IndexedDB.
  const ctrl = new AbortController();
  ctrl.abort();
  await assert.rejects(s.plugins.downloadOffered(offer, { signal: ctrl.signal }), /AbortError/);
  assert.deepEqual([await s.db.all("plugins"), await s.db.all("bodies")], [[], []]);

  // Downloading via relay verifies size and SHA-256, reports progress, and allows renderer.
  const marks: number[] = [];
  const row = await s.plugins.downloadOffered(offer, { progress: (p) => marks.push(p) });
  assert.equal(row.plugin, offer.id);
  assert.equal(row.sha256, sha256);
  assert.equal(marks.at(-1), 1);
  const opened = await s.plugins.installed(offer.id);
  assert.equal(opened.renderer?.id, sha256);
  assert.equal(opened.shared, false);
  assert.ok(opened.renderer && "files" in opened.renderer && opened.renderer.files.has("renderer/main.js"));

  // A manually added file whose SHA-256 matches marketplace.json is also trusted (§51.6).
  const manual = setUp({ offered: [offer] });
  const checked = await manual.plugins.check(blob(singer));
  assert.equal(checked.row.sha256, sha256);
  await manual.plugins.install(checked);
  assert.equal((await manual.plugins.installed(offer.id)).renderer?.id, sha256);

  // Tampering with the downloaded body or removing the hash from marketplace.json refuses the renderer.
  const tampered = setUp({ offered: [offer], fetched: { [sha256]: Uint8Array.from(singer.map((b, i) => (i === singer.length - 1 ? b ^ 1 : b))) } });
  await assert.rejects(tampered.plugins.downloadOffered(offer), /SHA-256/);
  assert.deepEqual(await tampered.db.all("plugins"), []);
  const revoked = setUp({ db: s.db, offered: [] });
  await assert.rejects(revoked.plugins.installed(offer.id), /only plugins of the player/);

  // parseMarketplace validates marketplace.json cleanly and drops malformed entries.
  const market = parseMarketplace(JSON.parse(readFileSync(new URL("../public/plugins/marketplace.json", import.meta.url), "utf8")));
  assert.equal(market?.name, "soraoto-official");
  assert.ok(market?.plugins.some((o) => o.id === "soraoto.dsp.diff-singer"));
  const badMarket = parseMarketplace({
    name: "test", owner: { name: "Owner" },
    plugins: [null, { id: "../bad" }, { ...offer, source: "../escape.wasm" }, { ...offer, sha256: "short" }],
  });
  assert.deepEqual(badMarket?.plugins, []);
});

test("a file that does not fit leaves nothing behind", async () => {
  const s = setUp({ room: 40 << 20 }), slot = { id: "models", name: "Models", extensions: ["bin"], max_bytes: 1 << 30, max_count: 1 };
  await assert.rejects(addToSlot(s.bodies, "user:x", slot, "a.bin", new Blob([new Uint8Array(9 << 20)])), /no space/); assert.deepEqual([await s.db.all("bodies"), await s.db.all("resources")], [[], []]);
  const marks: number[] = [];
  await addToSlot(s.bodies, "user:x", slot, "a.bin", new Blob([new Uint8Array(5 << 20)]), (p) => marks.push(p));
  assert.equal(marks[0], 0); assert.equal(marks.at(-1), 1); assert.ok(marks.some((p) => p > 0 && p < 1), "chunked progress reported between 0 and 1");
  await assert.rejects(addToSlot(s.bodies, "user:x", slot, "b.bin", new Blob(["b"])), /at most 1/); await assert.rejects(addToSlot(s.bodies, "user:x", slot, "a.txt", new Blob(["b"])), /only \.bin/);
});

test("the import of an installed plugin has a free name, and is written once", () => {
  const p = { plugin: "net.x.my-synth", name: "My synth 2!", path: importPath({ plugin: "net.x.my-synth", form: "wasm" } as PluginRow) }, base = `title: "A"\n\ntrack MySynth2 { sound: SoraotoSynth }\n`, one = importPlugin(base, parse(base).file, p, ["SoraotoSynth"]);
  assert.equal(one.name, "MySynth22"); const text = patch(base, one.changes); assert.match(text, /title: "A"\n\nimport plugin MySynth22 from net\.x\.my-synth\n/); assert.deepEqual(parse(text).diagnostics, []);
  assert.deepEqual(importPlugin(text, parse(text).file, p, []), { changes: [], name: "MySynth22" });
  const placed = `import plugin Old from "./Plugins/net.x.my-synth.soraotoplug"\n${base}`; assert.deepEqual(importPlugin(placed, parse(placed).file, p, []), { changes: [], name: "Old" }, "by its place it is the same plugin");
});
