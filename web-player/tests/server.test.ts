// The connection to the sound server (spec §71) without a server: when the page tries, and what it can do meanwhile.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { encode } from "../../engine/host/cbor.ts";
import { resolve } from "../../engine/compiler/names.ts";
import { Bodies, PRESETS } from "../src/core/plugin/bodies.ts";
import { homeOf, importPath } from "../src/core/plugin/plugins.ts";
import { SoundServer, servedId } from "../src/core/plugin/server.ts";
import { importPlugin } from "../src/edit/definitions.ts";
import { parse } from "../../engine/compiler/parser.ts";
import { memoryDatabase } from "../src/core/database.ts";

const remote = new Uint8Array(readFileSync(new URL("../../build/engine/remote.wasm", import.meta.url)));
const descriptor = encode({
  id: "tone", name: "Test Tone", vendor: "s", version: "0.1.0", kinds: ["instrument"], process_modes: ["realtime", "offline"], parameters: [], commands: [], audio_buses: [{ id: "main", direction: "output", role: "main" }, { id: "rendered", direction: "input", role: "rendered" }],
  file_slots: [{ id: "voices", name: "Voices", extensions: ["bin"], max_count: 4, max_bytes: 100, required: false }],
});
/** A socket that nobody answers. */
let opened: string[] = [];
class Nobody { onclose?: () => void; onerror?: () => void; readyState = 0; binaryType = ""; constructor(url: string) { opened.push(url); setTimeout(() => { this.onerror?.(); this.onclose?.(); }, 1); } close() {} send() {} addEventListener(what: string, f: () => void) { if (what === "close") this.onclose = f; if (what === "error") this.onerror = f; } }
(globalThis as any).WebSocket = Nobody;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setUp({ keys = {}, auto = true, seen = false, why = undefined as any } = {}) {
  opened = [];
  const db = memoryDatabase(), bodies = new Bodies(db);
  await db.put("settings", { id: "server", port: 47810, auto, keys } as any);
  if (seen) await db.put("settings", { id: "served", plugins: [{ id: "tone", name: "Test Tone", descriptor, archive: new Uint8Array(), archive_sha256: "a" }], files: [{ id: "server:tone/voices/a.bin", home: "server:tone", path: "voices/a.bin", size: 7, sha256: "f".repeat(64), changed: 0, consent: null }] } as any);
  const told: string[] = [], server = new SoundServer(db, bodies, { remote: async () => remote, changed: () => told.push("changed"), back: () => told.push("back"), log() {}, ...(why && { why: async () => why }) });
  await server.ready;
  return { db, bodies, server, told };
}

test("only a server that the user allowed is looked for by itself", async () => {
  const never = await setUp(); await never.server.start(); await wait(20); assert.deepEqual([opened, never.server.state.mode], [[], "off"]);
  const off = await setUp({ keys: { 47810: "k" }, auto: false }); await off.server.start(); await wait(20); assert.deepEqual([opened, off.server.state.allowed], [[], true]);
  const other = await setUp({ keys: { 1234: "k" } }); await other.server.start(); await wait(20); assert.deepEqual(opened, []);
  const { server } = await setUp({ keys: { 47810: "k" } }); await server.start(); await wait(20);
  assert.deepEqual([opened, server.state.mode, server.state.trouble], [["ws://127.0.0.1:47810/v1"], "lost", "absent"]);
  await server.disconnect();
});

test("it tries again until the user disconnects", async () => {
  const { server } = await setUp({ keys: { 47810: "k" } });
  await server.start(); await wait(1200); assert.equal(opened.length, 2);
  server.look(); await wait(20); assert.equal(opened.length, 3);
  await server.disconnect(); await wait(2300); assert.deepEqual([opened.length, server.state.mode], [3, "off"]);
  server.look(); await wait(20); assert.equal(opened.length, 3);
});

test("a browser that forbids it is not asked again", async () => {
  const { server } = await setUp({ why: "blocked" }); await server.connect(5000); await wait(1200);
  assert.deepEqual([opened, server.state.mode, server.state.trouble, server.state.port], [["ws://127.0.0.1:5000/v1"], "off", "blocked", 5000]);
});

test("while the browser asks the user, the page waits and says so", async () => {
  class Asking { onopen?: () => void; onclose?: () => void; onerror?: () => void; readyState = 0; binaryType = ""; constructor(url: string) { opened.push(url); } close() {} send() {} }
  (globalThis as any).WebSocket = Asking;
  try {
    const { server } = await setUp(); void server.connect(5000); await wait(1700);
    assert.deepEqual([opened.length, server.state.mode, server.state.asking], [1, "connecting", true]);
    await server.disconnect(); assert.deepEqual([server.state.mode, server.state.asking], ["off", false]);
  } finally { (globalThis as any).WebSocket = Nobody; }
});

test("Safari only says that something is wrong, and never closes", async () => {
  class Blocked { onclose?: () => void; onerror?: () => void; readyState = 0; binaryType = ""; constructor() { setTimeout(() => this.onerror?.(), 1); } close() {} send() {} }
  (globalThis as any).WebSocket = Blocked;
  try { const { server } = await setUp({ why: "blocked" }); await server.connect(5000); assert.deepEqual([server.state.mode, server.state.trouble], ["off", "blocked"]); }
  finally { (globalThis as any).WebSocket = Nobody; }
});

test("without the server a song still opens, and says what is missing", async () => {
  const { server } = await setUp({ seen: true }), shelf = server.shelf, home = "server:tone";
  assert.deepEqual([(await shelf.resources(home, "voices")).map((r) => r.path), await shelf.resources(home, PRESETS)], [["voices/a.bin"], []]);
  assert.equal((await shelf.get("f".repeat(64)))!.size, 7);
  assert.deepEqual(await shelf.missing(home, {}, { voices: { "a.bin": "f".repeat(64) } }), []);
  assert.deepEqual((await shelf.missing(home, {}, { voices: { "a.bin": "0".repeat(64), "b.bin": "1".repeat(64) } })).map((m) => [m.name, !!m.other]), [["a.bin", true], ["b.bin", false]]);
  await assert.rejects(shelf.keep(home, "voices/c.bin", new Blob(["c"])), /not connected/);
  await assert.rejects(server.open("other"), /not connected/);
});

test("how a song names an instrument of the server", () => {
  assert.deepEqual([servedId("server:voicevox"), servedId("server:../x"), servedId("songs/a.wasm")], ["voicevox", undefined, undefined]);
  assert.deepEqual([resolve("server:voicevox", "songs/a.soraoto"), importPath({ plugin: "voicevox", form: "server" }), homeOf({ id: "voicevox", module: "server:voicevox" })], ["server:voicevox", '"server:voicevox"', "server:voicevox"]);
  const text = `title: "A"\ntrack A { sound: SoraotoSynth }\n`, p = { plugin: "voicevox", name: "VOICEVOX", path: '"server:voicevox"' }, one = importPlugin(text, parse(text).file!, p, []);
  assert.equal(one.name, "VOICEVOX"); assert.match(one.changes[0].text, /import plugin VOICEVOX from "server:voicevox"/);
  const has = `import plugin V from "server:voicevox"\n${text}`; assert.deepEqual(importPlugin(has, parse(has).file!, p, []), { changes: [], name: "V" });
});
