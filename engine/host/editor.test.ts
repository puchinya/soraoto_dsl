// The instance behind the screen of a plugin, its archive, and what its user keeps. Plays nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { deflateRawSync } from "node:zlib";
import { catalogEntry } from "../compiler/catalog.ts";
import { stateBytes, stateOf } from "../compiler/state.ts";
import { crc32, filesOf, pack, unpack } from "../ui/archive.ts";
import { profileOf } from "../ui/profile.ts";
import { readScreen } from "../ui/screen.ts";
import { readUser, renamePlace, writeUser } from "../ui/user.ts";
import { Float } from "./cbor.ts";
import { descriptorOf } from "./descriptor.ts";
import { EditorInstance } from "./editor.ts";
import { bytesAsset } from "./services.ts";

let failed = 0;
const test = async (name: string, f: () => unknown) => { try { await f(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}`, e); } };
const module = new WebAssembly.Module(readFileSync(new URL("../../build/engine/sketch.wasm", import.meta.url))), d = descriptorOf(module);
const wave = Array.from({ length: 32 }, (_, i) => new Float(i / 32)), drawn = stateBytes({ wave }), assets = new Map([["asset://m", bytesAsset(new Uint8Array(32).fill(192))], ["asset://t", bytesAsset(new Uint8Array(new Float32Array(32).fill(0.5).buffer))]]);
let shares: number[] = [], stopAt = 2;
const make = (state = {}, files: { name: string; size: number; uri: string; slot?: string }[] = []) => new EditorInstance(module, { sampleRate: 48000, params: { level: 0.5 }, state, files }, { asset: (uri) => assets.get(uri), progress: (share) => { shares.push(share); return share < stopAt; } });
const status = (n: number) => (e: any) => e.status === n;

await test("states go in and come back", () => {
  const e = make({ song: drawn, user: stateBytes({ zoom: new Float(2) }) });
  assert.deepEqual(stateOf(e.state("song")), stateOf(drawn)); assert.deepEqual(stateOf(e.state("user")), { zoom: new Float(2) });
  e.setState("song", drawn); assert.deepEqual(stateOf(e.state("user")), { zoom: new Float(2) });
  assert.match(e.check("song", stateBytes({ wave, colour: 1 }))[0].message, /not known/); assert.equal(e.check("song", stateBytes({ wave, colour: 1 }))[0].path, "colour");
  assert.throws(() => e.setState("song", stateBytes({ wave, colour: 1 })), status(-1)); assert.deepEqual(stateOf(e.state("song")), stateOf(drawn));
});
await test("commands answer, take files and make files", () => {
  const e = make();
  assert.deepEqual(e.run("shapes", []).result, [{ label: "Sine", value: "sine" }, { label: "Saw", value: "saw" }, { label: "Square", value: "square" }]);
  const read = e.run("read_model", [[{ name: "m.bin", size: 32, slot: "models", uri: "asset://m" }]]);
  assert.equal(read.result, 1); assert.deepEqual(read.actions, [{ kind: "state_changed", target: "song" }]); assert.deepEqual((stateOf(e.state("song")).wave as Float[])[0], new Float(0.5));
  assert.throws(() => e.run("read_model", [[{ name: "x", size: 1, slot: "models", uri: "asset://x" }]]), status(-8)); assert.throws(() => e.run("shape", ["moon"]), status(-1));
  assert.equal(e.run("record", []).result, "take.bin");
  const [file] = e.files(), parts = [...e.body(file)];
  assert.deepEqual([file.name, file.size, file.revision], ["take.bin", 192_000, 1]); assert.equal(parts.reduce((n, p) => n + p.length, 0), 192_000); assert.equal(new Float32Array(parts[0].slice(0, 4).buffer)[0], 0.5);
});
await test("a file comes before the state that names it", () => {
  const state = stateBytes({ wave, take: "take.bin" }), e = make({ song: state }, [{ name: "take.bin", size: 128, uri: "asset://t" }]);
  assert.deepEqual(stateOf(e.state("song")), stateOf(state)); assert.throws(() => make({ song: state }), status(-8));
  e.setState("song", drawn); assert.deepEqual(e.files(), []);
});
await test("the song names a file of the user, and it outlives an instance", () => {
  const e = make(), arg = [[{ name: "m.bin", size: 32, slot: "models", uri: "asset://m" }]], kept = { wave: stateOf(drawn).wave };
  e.setState("song", drawn); e.run("play_model", arg);
  assert.deepEqual(e.files(), [{ name: "m.bin", size: 32, revision: 0, slot: "models" }]); assert.deepEqual(stateOf(e.state("song")), { ...kept, model: "m.bin" });
  const before = e.state("song");
  assert.equal(e.run("grow", [1 << 20]).result, 1 << 20); assert.deepEqual(e.state("song"), before); assert.equal(e.files().length, 1);
  assert.throws(() => make({ song: before }), status(-8)); assert.deepEqual(make({ song: before }, [{ name: "m.bin", size: 32, slot: "models", uri: "asset://m" }]).state("song"), before);
  assert.throws(() => make({ song: before }, [{ name: "m.bin", size: 32, slot: "other", uri: "asset://m" }]), status(-1));
});
await test("a long command tells how far it is, and a cancelled one changes nothing", () => {
  const e = make({ song: drawn });
  shares = []; stopAt = 0.05;
  assert.throws(() => e.run("wait", []), status(-10)); stopAt = 2;
  assert.ok(shares.length > 5 && shares.length < 40); assert.deepEqual(stateOf(e.state("song")), stateOf(drawn));
});
await test("a command that needs more memory gets it once, with everything kept", () => {
  const e = make({ song: drawn, user: stateBytes({ zoom: new Float(3) }) });
  e.run("record", []);
  const before = stateOf(e.state("song"));
  assert.equal(e.run("grow", [1 << 20]).result, 1 << 20);
  assert.deepEqual(stateOf(e.state("song")), before); assert.deepEqual(stateOf(e.state("user")), { zoom: new Float(3) }); assert.equal(e.files().length, 1);
  assert.throws(() => e.run("grow", [1 << 30]), status(-6));
});
await test("a drawing answers the pointer", () => {
  const e = make(), at = { canvas: "wave", time_ms: new Float(0) }, down = { ...at, kind: "pointer_down", id: 1, x: new Float(1), y: new Float(0), button: 0, modifiers: 0, clicks: 1, pressure: new Float(1) };
  const open = e.events([{ ...at, kind: "open", width: new Float(320), height: new Float(160), scale: new Float(2), language: "en", theme: {}, knob_mode: "linear" }]);
  assert.equal(open.drawings[0].canvas, "wave"); assert.equal(open.drawings[0].regions[1].parameter_id, 1);
  assert.deepEqual(e.events([down]).actions.map((a) => a.kind), ["begin_edit", "note_on", "state_changed"]); assert.deepEqual((stateOf(e.state("song")).wave as Float[])[0], new Float(1));
  assert.deepEqual(e.events([{ ...down, kind: "pointer_up" }]).actions.map((a) => a.kind), ["note_off", "end_edit"]);
  assert.deepEqual(e.events([{ ...at, kind: "region_set", region: "level", value: new Float(0.25) }]).actions, [{ kind: "set_parameters", values: [{ parameter_id: 1, value: { kind: "numeric", normalized: 0.25 } }], paths: { level: 0.25 } }]);
});
await test("a plugin writes its own files, and tells nothing of others", () => {
  const e = make({ song: drawn }); assert.deepEqual(e.run("store", []).actions, [{ kind: "write_file", name: "last.wave", size: 128, slot: "waves" }]);
  const file = { name: "last.wave", size: 128, slot: "waves" }, [bytes] = [...e.body(file)]; assert.equal(new Float32Array(bytes.buffer)[1], 1 / 32);
  assert.throws(() => [...e.body({ ...file, name: "other" })], status(-1)); assert.throws(() => [...e.body({ ...file, slot: "models" })], status(-1)); assert.throws(() => [...e.body({ name: "last.wave", size: 128 })], status(-1));
  assert.equal(e.run("stored", []).result, 0); assert.throws(() => [...e.body(file)], status(-1), "only until the next command");
  assets.set("asset://w", bytesAsset(bytes)); assert.deepEqual(e.shelf([{ ...file, uri: "asset://w" }]).actions, []); assert.equal(e.run("stored", []).result, 1);
  e.run("shape", ["saw"]); e.run("recall", [[{ ...file, uri: "asset://w" }]]); assert.deepEqual(stateOf(e.state("song")), stateOf(drawn));
  assert.deepEqual(e.run("forget", []).actions, [{ kind: "delete_file", name: "last.wave", slot: "waves" }]);
});
await test("a trap comes out as an error", () => { assert.throws(() => make().run("crash", []), WebAssembly.RuntimeError); });

await test("the archive has a screen that fits the plugin", async () => {
  const files = await filesOf(module), text = new TextDecoder().decode(files.get("ui/main.soraotoui")), { screen, diagnostics } = readScreen(text, profileOf(catalogEntry(d, "sketch"), files));
  assert.deepEqual(diagnostics, []); assert.equal(screen?.name, "Sketch"); assert.ok(files.has("docs/guide.md") && files.has("resources/hello.txt"));
});
await test("archives with mistakes are refused", async () => {
  const zip = async (...files: [string, string][]) => new Uint8Array(await pack(files.map(([path, text]) => { const b = new TextEncoder().encode(text); return { path, body: new Blob([b]), crc: crc32(b) }; })).arrayBuffer());
  assert.equal(new TextDecoder().decode((await unpack(await zip(["ui/a", "hello"]))).get("ui/a")), "hello");
  for (const path of ["ui/../a", "/ui/a", "ui//a", "a", "other/a", "ui\\a"]) await assert.rejects(zip([path, ""]).then((z) => unpack(z)), /belong/, path);
  await assert.rejects(zip(["ui/a", ""], ["ui/a", ""]).then((z) => unpack(z)), /twice/);
  const broken = await zip(["ui/a", "hello"]); broken[34] ^= 1; await assert.rejects(unpack(broken), /broken/);
  await assert.rejects(unpack(broken.slice(0, -5)), /not a ZIP/); await assert.rejects(unpack(new Uint8Array(3)), /not a ZIP/);
  // A packed file that says how large it is, and one that lies about it.
  const packed = async (size: number, says: number) => { const body = deflateRawSync(Buffer.alloc(size)), z = await zip(["ui/a", ""]), v = new DataView(z.buffer), list = v.getUint32(z.length - 6, true), out = Buffer.concat([z.subarray(0, 34), body, z.subarray(34)]), w = new DataView(out.buffer, out.byteOffset); w.setUint16(list + body.length + 10, 8, true); w.setUint32(list + body.length + 16, crc32(new Uint8Array(size)), true); w.setUint32(list + body.length + 20, body.length, true); w.setUint32(list + body.length + 24, says, true); w.setUint32(out.length - 6, list + body.length, true); return new Uint8Array(out); };
  assert.equal((await unpack(await packed(1000, 1000))).get("ui/a")!.length, 1000);
  await assert.rejects(unpack(await packed(1 << 20, 1 << 20)), /too large/); await assert.rejects(unpack(await packed(1 << 20, 100)), /larger than it says/);
});
await test("what the user keeps goes to a text and back", () => {
  const list = [{ place: "Vocal.sound", plugin: "Singer", view: { page: "detail" }, state: { zoom: new Float(1.5) } }, { place: "Vocal.effects.Delay", plugin: "Delay", view: { page: "basic" } }];
  assert.deepEqual(readUser(writeUser(list)), list); assert.deepEqual(renamePlace(list, "Vocal", "Lead").map((k) => k.place), ["Lead.sound", "Lead.effects.Delay"]);
  assert.deepEqual(readUser("Vocal.sound: Singer { view { page: } }\nBass.sound: Synth { state { a: 1 } }").at(-1), { place: "Bass.sound", plugin: "Synth", state: { a: 1 } });
});
process.exitCode = failed ? 1 : 0;
