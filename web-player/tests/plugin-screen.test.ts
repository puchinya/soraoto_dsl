// What stands behind the screen of a plugin: its values, its files, its presets and what its user keeps.
import assert from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { type CatalogEntry, catalogEntry } from "../../engine/compiler/catalog.ts";
import { compile } from "../../engine/compiler/index.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { stateOf } from "../../engine/compiler/state.ts";
import { Encoded, Float, decode } from "../../engine/host/cbor.ts";
import { descriptorOf } from "../../engine/host/descriptor.ts";
import { EditorInstance } from "../../engine/host/editor.ts";
import { bytesAsset } from "../../engine/host/services.ts";
import { crcOf, filesIn, pack } from "../../engine/ui/archive.ts";
import { catalog } from "../scripts/songs.ts";
import { memoryDatabase } from "../src/core/database.ts";
import { Bodies } from "../src/core/plugin/bodies.ts";
import { wrongIn } from "../src/core/plugin/drawing.ts";
import type { Thread } from "../src/core/plugin/editor.ts";
import { packageOf } from "../src/core/plugin/packages.ts";
import { type Edit, type Now, Panel } from "../src/core/plugin/panel.ts";
import { readPreset, writePreset } from "../src/core/plugin/presets.ts";
import { Sha256 } from "../src/core/plugin/sha256.ts";
import { Users } from "../src/core/plugin/users.ts";
import { type DeviceEdit, editDevice, nodeOf } from "../src/edit/device.ts";
import { SLOTS, putKept } from "../src/edit/state.ts";
import { patch } from "../src/edit/text.ts";
import { threads } from "./editor-thread.ts";
import { exactText } from "../src/edit/settings.ts";
import { type Song, channelOf } from "../src/edit/tree.ts";
import { soundOf } from "../src/edit/mix.ts";

const module = new WebAssembly.Module(readFileSync(new URL("../../build/engine/sketch.wasm", import.meta.url))), entry = catalogEntry(descriptorOf(module), "sketch.wasm");
const f = (v: number) => new Float(v), until = async (what: () => unknown) => { for (let i = 0; i < 400; i++) { if (what()) return; await wait(5); } assert.fail(`waited for ${what}`); };

async function setUp(now: Partial<Now> = {}, silent: string[] = [], adds: Record<string, object[]> = {}) {
  const db = memoryDatabase(), bodies = new Bodies(db), users = new Users(db), t = threads(silent, adds), edits: Edit[] = [], notes: string[] = [], said: string[] = [], logged: unknown[] = [];
  let song: Now = { params: { level: 0.8, release: 0.3 }, ...now }, taken = true, name: string | null = "Mine";
  const panel: Panel = new Panel(entry, await packageOf(entry, async () => ({ module })), song, {
    async edit(e) { edits.push(e); if (!taken) return false; song = { ...song, params: { ...song.params, ...e.values as object }, ...(e.kept && { state: e.kept.state ?? undefined, files: e.kept.files ?? undefined, slots: e.kept.slots ?? undefined }) }; panel.update(song); return true; },
    preview() {}, calm: () => notes.push("calm"), copy: async (x) => { notes.push(`copy ${x}`); }, note: (p, _, holds) => notes.push(`on ${p}${holds ? " held" : ""}`), hush: () => notes.push("off"), menu() {}, pick: async () => [], name: async () => name, say: (p) => said.push(p), log: (_, v) => logged.push(v),
  }, { bodies, module: async () => module, thread: t.make, user: { read: () => users.at("s", "A.sound", "Sketch"), write: (c) => users.put("s", { place: "A.sound", plugin: "Sketch", ...c }) } });
  const open = () => panel.canvas("wave", { width: f(320), height: f(160), scale: f(1), language: "en", theme: {}, knob_mode: "linear" });
  const pointer = (kind: string, x: number, y: number) => panel.send({ canvas: "wave", kind, id: 1, x: f(x), y: f(y), button: 0, modifiers: 0, clicks: 1, pressure: f(1) });
  return { db, bodies, users, panel, edits, notes, said, logged, threads: t.made, open, pointer, get song() { return song; }, set song(v) { song = v; }, refuse() { taken = false; }, unnamed() { name = null; } };
}

test("the hash of parts is the hash of the whole", () => {
  for (const size of [0, 1, 55, 56, 63, 64, 65, 119, 120, 1000, 100_003]) {
    const bytes = Uint8Array.from({ length: size }, (_, i) => (i * 31 + (i >> 7)) & 255), hash = new Sha256();
    for (let at = 0; at < size; at += 37) hash.add(bytes.subarray(at, at + 37));
    assert.equal(hash.hex(), createHash("sha256").update(bytes).digest("hex"), `${size} bytes`);
  }
});

test("a plugin can only link to https", () => {
  const d = descriptorOf(module), slot = (terms_url: string) => catalogEntry({ ...d, file_slots: [{ ...d.file_slots![0], terms_url }] }, "x").slots![0].terms_url;
  assert.equal(slot("https://example.com/terms"), "https://example.com/terms");
  for (const bad of ["javascript:alert(1)", "http://example.com", " javascript:alert(1)//https:", "data:text/html,x", "https:"]) assert.equal(slot(bad), undefined, bad);
});

test("one gesture on a canvas is one edit of the song, and it does not come back as a change", async () => {
  const s = await setUp();
  s.open(); await until(() => s.panel.view.drawings.wave);
  s.pointer("pointer_down", 1, 0); s.pointer("pointer_move", 40, 10); s.pointer("pointer_move", 80, 20);
  await until(() => s.notes.length === 1); assert.equal(s.edits.length, 0, "nothing is written while it goes on");
  s.pointer("pointer_up", 80, 20); await until(() => s.edits.length);
  await wait(50);
  assert.equal(s.edits.length, 1); assert.ok(s.edits[0].kept?.state?.wave); assert.equal(s.edits[0].kept?.files, null);
  assert.ok(!s.threads[0].asked.includes("setState"), "the instance has it already"); assert.match(s.notes.join(), /^on [\d.]+ held,off$/);
});

test("a button plays at once, and does not touch the song or wait for the plugin", async () => {
  const s = await setUp(), page = Object.keys(s.panel.package.screen!.states)[0], value = s.panel.package.screen!.states[page].at(-1)!;
  const run = s.panel.run([{ kind: "show", state: page, value }, { kind: "play", pitch: 36 }]);
  assert.deepEqual([s.notes, s.panel.view.states[page]], [["on 36"], value], "before anything else could happen"); await run;
  assert.deepEqual([s.edits.length, s.threads.length], [0, 0]);
  await s.panel.run([{ kind: "set", parameter: "level", value: 0.1 }, { kind: "play", pitch: 38 }]); assert.deepEqual([s.notes.at(-1), s.edits.length], ["on 38", 1]);
});

test("nobody holds the note of a command, so that it has to end by itself", async () => {
  const s = await setUp({}, [], { record: [{ kind: "note_on", id: 1, pitch: 60, velocity: 0.85 }] });
  await s.panel.run([{ kind: "run", command: "record", args: [] }]);
  assert.deepEqual([s.notes, s.said], [["on 60"], []]);
});

test("a step back in the song reaches the instance, with its files first", async () => {
  const s = await setUp();
  s.open(); await until(() => s.panel.view.drawings.wave);
  await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "square" }] }]);
  const square = s.song;
  await s.panel.run([{ kind: "run", command: "record", args: [] }]);
  const recorded = s.song, asked = s.threads[0].asked;
  assert.deepEqual(Object.keys(recorded.files!), ["take.bin"]); assert.equal((await s.bodies.get(recorded.files!["take.bin"]))!.size, 192_000); assert.equal(recorded.state!.take, "take.bin");
  asked.length = 0;
  s.panel.update(square); await until(() => asked.includes("setState")); assert.ok(!asked.includes("file"));
  asked.length = 0;
  s.panel.update(recorded); await until(() => asked.includes("setState")); assert.ok(asked.indexOf("file") >= 0 && asked.indexOf("file") < asked.indexOf("setState"));
  const writes = s.bodies.writes;
  await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "saw" }] }]);
  assert.ok(!asked.includes("body"), "a file that did not change is not read again"); assert.equal(s.bodies.writes, writes);
});

test("a step back to no state at all begins again", async () => {
  const s = await setUp(), before = s.song;
  s.open(); await until(() => s.panel.view.drawings.wave);
  const line = () => Buffer.from((s.panel.view.drawings.wave?.commands.find((c) => c[0] === "line")?.[1] ?? []) as Uint8Array).toString("hex"), first = line();
  s.pointer("pointer_down", 1, 0); s.pointer("pointer_move", 300, 150); s.pointer("pointer_up", 300, 150); await until(() => s.edits.length); await until(() => line() !== first);
  s.panel.update(before); await until(() => line() === first); assert.ok(s.threads[0].ended);
});

test("a command waits for its files, fails with a reason, and can be cancelled", async () => {
  const s = await setUp();
  assert.ok(s.panel.holds({ kind: "empty", name: "models" }, 0, 0));
  assert.equal(await s.panel.import("models", [new File([new Uint8Array(40)], "a.txt")]), false); assert.match(s.said[0], /only \.bin/);
  assert.equal(await s.panel.import("models", [new File([new Uint8Array(40).fill(200)], "a.bin")]), true);
  await s.panel.run([{ kind: "run", command: "read_model", args: [{ kind: "slot", name: "models" }] }]); assert.ok(s.edits.at(-1)?.kept?.state);
  const n = s.edits.length;
  await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "moon" }] }, { kind: "set", parameter: "level", value: 0.1 }]);
  assert.ok(s.panel.holds({ kind: "failed", name: "shape" }, 0, 0)); assert.equal(s.edits.length, n, "the steps after it are not done");
  let ran = false;
  s.panel.listen(() => { if (s.panel.view.running?.id === "wait") { ran = true; s.panel.cancel(); } });
  await s.panel.run([{ kind: "run", command: "wait", args: [] }]); assert.ok(ran);
  assert.equal(s.panel.view.running, null); assert.ok(!s.panel.holds({ kind: "failed", name: "wait" }, 0, 0)); assert.equal(s.panel.view.broken, null);
  assert.equal(s.panel.choices("shapes", []), undefined); await until(() => s.panel.choices("shapes", [])); s.panel.choices("shapes", []);
  assert.equal(s.threads[0].asked.filter((a) => a === "run shapes").length, 1);
});

test("without shared memory a cancelled command ends its instance, and the next one is another", async () => {
  Object.defineProperty(globalThis, "crossOriginIsolated", { value: false, configurable: true });
  try {
    const s = await setUp({}, ["wait"]);
    s.open(); await until(() => s.panel.view.drawings.wave);
    const run = s.panel.run([{ kind: "run", command: "wait", args: [] }, { kind: "set", parameter: "level", value: 0.1 }]);
    await until(() => s.threads[0].asked.includes("run wait")); s.panel.cancel(); await run;
    assert.deepEqual([s.threads[0].ended, s.panel.view.running, s.panel.view.broken, s.said, s.edits.length], [true, null, null, [], 0]); assert.ok(!s.panel.holds({ kind: "failed", name: "wait" }, 0, 0));
    await until(() => s.panel.view.drawings.wave);
    await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "sine" }] }]);
    assert.deepEqual([s.edits.length, s.threads.length, s.threads[1].ended], [1, 2, false]);
  } finally { delete (globalThis as any).crossOriginIsolated; }
});

test("a song names the files of the user that a plugin uses, and has their sound without them again", async () => {
  const s = await setUp(), bin = (n: number) => new File([new Uint8Array(64).fill(n)], "a.bin"), hash = (n: number) => createHash("sha256").update(new Uint8Array(64).fill(n)).digest("hex"), play = () => s.panel.run([{ kind: "run", command: "play_model", args: [{ kind: "slot", name: "models" }] }]);
  await s.panel.import("models", [bin(200)]); await play();
  assert.deepEqual(s.song.slots, { models: { "a.bin": hash(200) } }); assert.ok(!s.song.files); assert.ok(!s.threads[0].asked.includes("body"), "its content is known");
  // The same name with another content does not change the song.
  await s.panel.import("models", [bin(90)]); assert.equal(s.edits.length, 1); assert.deepEqual(s.song.slots, { models: { "a.bin": hash(200) } });
  await play(); assert.deepEqual(s.song.slots, { models: { "a.bin": hash(90) } });
  await s.panel.savePreset(); await until(() => s.panel.view.presets.length); await s.panel.usePreset(s.panel.view.presets[0]); assert.deepEqual(s.edits.at(-1)!.kept!.slots, { models: { "a.bin": hash(90) } });
  const other = await setUp({ state: s.song.state, slots: s.song.slots }); await other.panel.import("models", [bin(1)]); other.open(); await until(() => other.panel.view.missing.length);
  assert.deepEqual(other.panel.view.missing, [{ slot: "models", name: "a.bin", sha256: hash(90), other: true }]); assert.equal(other.edits.length, 0);
});

test("a plugin writes into its own folder, where every song finds it", async () => {
  const s = await setUp({ state: { wave: Array.from({ length: 32 }, () => f(0.5)) } as any }), run = (command: string, args: any[] = [], p = s.panel) => p.run([{ kind: "run", command, args }]), rows = () => s.bodies.all(), at = [{ kind: "slot", name: "waves" }], asked = (p = 0) => s.threads[p].asked;
  await run("store"); const [row] = await rows(); assert.deepEqual([row.path, row.size, row.home], ["waves/last.wave", 128, s.panel.home]); assert.equal(new Float32Array(await (await s.bodies.get(row.sha256))!.arrayBuffer())[7], 0.5); assert.equal(s.edits.length, 0, "the song stays");
  // The same content again is no change, and its own file is no news to it.
  await wait(5); await run("store"); assert.deepEqual(await rows(), [row]); await s.panel.run([]); assert.deepEqual(asked().filter((a) => a === "shelf"), []);
  await until(() => s.panel.view.slots.waves?.length); await run("shape", [{ kind: "value", value: "saw" }]); await run("recall", at); assert.deepEqual((s.song.state as any).wave[0], f(0.5));
  // Where it may not write, nothing is written.
  await run("overstep"); assert.equal((await rows()).length, 1); assert.match(JSON.stringify(s.logged.at(-1)), /write_file is not possible in models/);
  // Another change of the folder reaches it once, and it can delete.
  await s.bodies.keep(s.panel.home, "waves/b.wave", new Blob([new Uint8Array(128)])); await until(() => asked().includes("shelf")); assert.equal(asked().filter((a) => a === "shelf").length, 1);
  await run("forget"); assert.deepEqual((await rows()).map((r) => r.path), ["waves/b.wave"]);
  // Too much is refused, with a word to the user.
  await s.bodies.take({ home: s.panel.home, path: "waves/c.wave", size: 512 << 20, sha256: "0".repeat(64), changed: 1 }); await run("store"); assert.match(s.said.at(-1)!, /last\.wave: its own files would have more than 512 MB/); assert.equal((await rows()).length, 2);
  await s.bodies.keep(s.panel.home, "waves/c.wave", new Blob(["c"])); for (const n of ["d", "e"]) await s.bodies.keep(s.panel.home, `waves/${n}.wave`, new Blob([n])); await run("store"); assert.match(s.said.at(-1)!, /at most 4/);
});

test("all steps of a button are one edit", async () => {
  const s = await setUp();
  await s.panel.run([{ kind: "set", parameter: "level", value: 0.1 }, { kind: "reset", parameter: "release" }, { kind: "run", command: "shape", args: [{ kind: "value", value: "saw" }] }]);
  assert.equal(s.edits.length, 1); assert.equal(s.edits[0].values.level, 0.1); assert.ok("release" in s.edits[0].values && s.edits[0].kept);
});

test("an instance that traps or hangs ends, and nothing of it stays", async () => {
  for (const [command, silent] of [["crash", []], ["hang", ["hang"]]] as [string, string[]][]) {
    const s = await setUp({}, silent);
    s.open(); await until(() => s.panel.view.drawings.wave);
    s.pointer("pointer_down", 1, 0); await until(() => s.notes.length === 1);
    await s.panel.run([{ kind: "run", command, args: [] }]); await until(() => s.panel.view.broken);
    assert.ok(s.threads[0].ended); assert.deepEqual(s.notes.slice(1), ["off", "calm"]); assert.equal(s.edits.length, 0);
    s.panel.retry(); assert.equal(s.panel.view.broken, null); s.open(); await until(() => s.panel.view.drawings.wave); assert.equal(s.threads.length, 2);
    s.panel.close(); assert.ok(s.threads[1].ended);
  }
});

test("an edit that the song refuses leaves the instance with what the song says", async () => {
  const s = await setUp();
  await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "saw" }] }]);
  s.refuse(); s.threads[0].asked.length = 0;
  await s.panel.run([{ kind: "run", command: "shape", args: [{ kind: "value", value: "square" }] }]);
  await until(() => s.threads[0].asked.includes("setState"));
});

test("without the content of a file the state is not used, and the song stays", async () => {
  const s = await setUp({ state: { wave: Array.from({ length: 32 }, () => f(0)), take: "take.bin" }, files: { "take.bin": createHash("sha256").update(new Uint8Array(192_000)).digest("hex") } });
  s.open(); await until(() => s.panel.view.drawings.wave); assert.deepEqual(s.panel.view.missing.map((m) => m.name), ["take.bin"]); assert.equal(s.edits.length, 0); assert.equal(s.panel.view.broken, null);
  // It comes from another device.
  await s.bodies.put(new Blob([new Uint8Array(192_000)])); s.bodies.came(); await until(() => !s.panel.view.missing.length && s.panel.view.drawings.wave && s.threads.length === 2);
});

test("what the user keeps never touches the song", async () => {
  const s = await setUp();
  s.panel.show("page", "more"); s.panel.show("page", "nowhere"); await until(() => s.panel.view.states.page === "more"); await wait(10);
  assert.match(await s.users.text("s"), /^A\.sound: Sketch \{\n  view \{\s*page: "more"/); assert.equal(s.edits.length, 0);
  await s.users.rename("s", "A", "B"); assert.equal((await s.users.at("s", "B.sound", "Sketch"))?.view?.page, "more"); assert.equal(await s.users.at("s", "B.sound", "Other"), undefined);
  await s.users.clean(new Set()); assert.equal(await s.users.text("s"), "");
});

test("a preset takes the place of the values that the song writes, and of nothing else", () => {
  const at = { name: "SoraotoSynth", entry: catalog.SoraotoSynth, find: (file: Song) => nodeOf(file, "Lead", null) }, song = (sound: string) => `tempo: 120\ntrack Lead { sound: ${sound} }\nsection A 1 { Lead { c4 | } }\n`;
  const to = (sound: string, e: Partial<DeviceEdit>) => { const s = song(sound); return patch(s, editDevice(s, at, { values: {}, ...e })); };
  for (const written of ["SoraotoSynth", "SoraotoSynth.airy_pad", "SoraotoSynth { engine_model: pluck }", "SoraotoSynth.airy_pad {\n  engine_model: pluck\n  master_gain: 0.5\n}"]) {
    const now = to(written, { preset: "concert_grand" }), made = compile(now, { catalog });
    assert.equal(now, song("SoraotoSynth.concert_grand")); assert.deepEqual(made.diagnostics.filter((d) => d.severity === "error"), []);
    assert.equal(made.song.channels.find((c) => c.name === "Lead")!.sound!.values.engine_model, "concert_grand");
    assert.equal(to(written, { preset: null }), song("SoraotoSynth"));
  }
  assert.equal(to("SoraotoSynth.airy_pad { engine_model: pluck  master_gain: 0.5 }", { preset: "concert_grand", values: { master_gain: 0.7 } }), song("SoraotoSynth.concert_grand { master_gain: 0.7 }"));
  // What the plugin keeps is no parameter.
  assert.equal(to('SoraotoSynth.airy_pad { engine_model: pluck  state { a: 1 } }', { preset: "concert_grand" }), song("SoraotoSynth.concert_grand { state { a: 1 } }"));
});

test("a preset of the user has everything of the sound and nothing else", async () => {
  const s = await setUp({ state: { wave: Array.from({ length: 32 }, () => f(0.5)) } });
  await s.panel.savePreset(); await until(() => s.panel.view.presets.length); assert.equal(s.panel.view.presets[0].path, "presets/Mine.soraotopreset");
  await s.panel.renamePreset(s.panel.view.presets[0], "Yours"); await until(() => s.panel.view.presets[0]?.path.includes("Yours")); assert.equal(s.panel.view.presets.length, 1);
  await s.panel.usePreset(s.panel.view.presets[0]);
  const e = s.edits.at(-1)!; assert.equal(e.whole, true); assert.deepEqual(e.kept!.state, { wave: Array.from({ length: 32 }, () => f(0.5)) }); assert.equal(e.kept!.files, null);
  s.unnamed(); await s.panel.savePreset(); assert.equal(s.panel.view.presets.length, 1);
  assert.throws(() => readPreset(catalog.EQ, writePreset(catalog.Gain, "x", { gain: 1 }, {})), /is for/); assert.throws(() => readPreset(catalog.EQ, new Uint8Array(3)), /not a preset/);
  // A sound that began with a factory preset is that preset and its differences again.
  for (const [plugin, name] of [["SoraotoSynth", "ep_keys"], ["Reverb", "hall"], ["SoraotoDrums", "rock"]] as const) {
    const c = catalog[plugin], all = Object.fromEntries(c.parameters.map((p) => [p.path, c.presets[name][p.path] ?? p.default])), q = c.parameters.find((p) => p.type === "float")!, now = { ...all, [q.path]: (q.min + q.max) / 3 }, back = readPreset(c, writePreset(c, "x", now, {}));
    assert.equal(back.preset, name); assert.deepEqual(Object.keys(back.values), [q.path]); assert.ok(Math.abs(Number(back.values[q.path]) - Number(now[q.path])) < 1e-9);
  }
  for (const [v, unit, text] of [[1 / 3, "none", "0.3333333"], [0.00001234, "seconds", "0.00001234s"], [-6, "db", "-6db"], [12345.678, "hz", "12345.68hz"], [0, "none", "0"]] as const) assert.equal(exactText(v, unit, "float"), text);
});

test("the content of a file stays as long as something names it", async () => {
  const db = memoryDatabase(), bodies = new Bodies(db), late = Date.now() + 30 * 86_400_000, put = async (text: string) => (await bodies.put(new Blob([text]))).sha256;
  const [song, old, own, gone] = [await put("song"), await put("old"), await put("own"), await put("gone")];
  await db.put("songs", { id: "1", text: `files { "a": "sha256:${song}" }` } as never); await db.put("versions", { id: "2", text: `"sha256:${old}"` } as never); await bodies.keep("p", "models/x.bin", new Blob(["own"]));
  assert.equal(await bodies.clean(), 0, "it may belong to an open tab"); assert.equal(await bodies.clean(late), 1);
  for (const h of [song, old, own]) assert.ok(await bodies.get(h)); assert.equal(await bodies.get(gone), undefined);
  const n = bodies.writes; await put("song"); assert.equal(bodies.writes, n, "the same content is not written twice");
});

test("a state goes into the text of the song and out of it", () => {
  const H = "a".repeat(64), base = `track A { sound: Sketch.soft }\ntrack B {\n  sound: Sketch {\n    level: 0.5\n    // mine\n    release: 1s\n  }\n}\ntrack C { sound: Sketch { level: 0.5 } }\n`, state = { wave: [f(0.5), f(1)], name: "x" };
  for (const name of ["A", "B", "C"]) {
    const put = (s: string, state: any, files: any, slots: any = null) => { const next = patch(s, putKept(s, soundOf(channelOf(parse(s).file, name)) as any, { state, files, slots })); assert.deepEqual(parse(next).diagnostics, [], next); return next; };
    const one = put(base, state, { "a.bin": H }), kinds = (s: string) => ((soundOf(channelOf(parse(s).file, name)) as any).settings?.items ?? []).map((i: any) => i.kind).filter((k: string) => k !== "setting").join();
    assert.equal(kinds(one), "state,files"); assert.equal(put(one, state, { "a.bin": H }), one, "nothing changes");
    assert.equal(kinds(put(one, { ...state, name: "y" }, null)), "state"); assert.equal(kinds(put(one, null, null)), ""); if (name === "B") { assert.ok(one.includes("// mine")); const all = put(one, state, { "a.bin": H }, { models: { "m.bin": H } }); assert.equal(kinds(all), "state,files,slots"); assert.equal(all.replace(SLOTS, "").split(H).length, 2, "only the file of the plugin is left"); assert.equal(put(all, state, { "a.bin": H }), one); assert.equal(put(one, null, null), base); }
  }
  assert.deepEqual(stateOf(new Uint8Array([0xa0])), {});
});

test("a drawing with a mistake is not shown", () => {
  const good = { canvas: "c", commands: [["save"], ["fill", 0xff0000ff], ["rect", 0, 0, 1, 1, 0, "fill"], ["line", new Uint8Array(16), false, "stroke"], ["restore"]], regions: [], cursor: "default" };
  assert.equal(wrongIn(good, () => false), null);
  for (const [c, why] of [[["blur", 1], /blur/], [["fill", -1], /fill/], [["rect", 0, 0, NaN, 1, 0, "fill"], /rect/], [["restore"], /restores/], [["line", new Uint8Array(7), false, "fill"], /line/], [["image", "x.png", 0, 0, 1, 1], /picture/], [["ellipse", 0, 0, -1, 1, "fill"], /negative/], [["constructor"], /constructor/]] as [unknown[], RegExp][]) assert.match(wrongIn({ ...good, commands: [c] }, () => false)!, why);
  assert.match(wrongIn({ ...good, commands: Array(20_001).fill(["save"]) }, () => false)!, /too many/); assert.match(wrongIn({ ...good, commands: Array(33).fill(["save"]) }, () => false)!, /too often/);
  assert.match(wrongIn({ ...good, commands: [["line", new Uint8Array(200_001 * 8), false, "fill"]] }, () => false)!, /line/); assert.match(wrongIn({ ...good, regions: [{}] as never }, () => false)!, /region/);
});

test("a song with files goes into a ZIP and comes out again", async () => {
  const list = [{ path: "S.soraoto", body: new Blob(["song"]) }, { path: "S.soraoto.files/声.bin", body: new Blob([new Uint8Array(70_000).fill(7)]) }];
  const zip = pack(await Promise.all(list.map(async (l) => ({ ...l, crc: await crcOf(l.body) })))), out = await filesIn(zip);
  assert.deepEqual(out.map((o) => o.path), list.map((l) => l.path)); assert.deepEqual(await out[1].body.bytes(), await list[1].body.bytes()); await assert.rejects(filesIn(new Blob(["no"])), /cannot be read/);
});

test("a bundled plugin with pictures is opened again after it could not be fetched", async () => {
  const known: CatalogEntry = { ...entry, module: "sketch", texts: { "docs/guide.md": "x" }, pictures: ["ui/a.png"] };
  assert.match((await packageOf(known, async () => { throw new Error("offline"); })).problem!, /offline/);
  assert.equal((await packageOf(known, async () => ({ module }))).problem, undefined);
});

test("importing a file into a slot reports progress and clears uploading on success and failure", async () => {
  const s = await setUp();
  const seen: { name: string; share: number }[] = [];
  s.panel.listen(() => { const u = s.panel.view.uploading.models; if (u) seen.push(u); });
  const big = new File([new Uint8Array(5 << 20)], "voice.bin");
  assert.equal(await s.panel.import("models", [big]), true);
  assert.ok(seen.length >= 2 && seen[0].name === "voice.bin" && seen[0].share === 0 && seen.at(-1)!.share === 1);
  assert.equal(s.panel.view.uploading.models, undefined, "cleared after completion");
  assert.equal(await s.panel.import("models", [new File(["x"], "bad.txt")]), false);
  assert.equal(s.panel.view.uploading.models, undefined, "cleared after error");
});
