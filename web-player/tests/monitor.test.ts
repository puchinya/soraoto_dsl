// The sound of the window of an instrument (spec §71.8): what a message has, what is heard of it, and when. Plays nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { decode, encode } from "../../engine/host/cbor.ts";
import { type Plan, engineHere } from "../../engine/host/engine.ts";
import { Line, type WindowSound, moduleFor, windowSound } from "../../engine/host/remote.ts";
import type { LiveSong } from "../src/core/live.ts";
import { Monitor, type MonitorPorts } from "../src/core/monitor.ts";
import { Editor, type Thread } from "../src/core/plugin/editor.ts";
import type { Made } from "../src/core/song.ts";

function bodyOf(at: number, rate: number, audio: number[][]) {
  const n = audio[0].length, body = new Uint8Array(24 + audio.length * n * 4), v = new DataView(body.buffer);
  v.setBigUint64(0, BigInt(at), true); v.setFloat64(8, rate, true); v.setUint32(16, audio.length, true); v.setUint32(20, n, true);
  audio.flat().forEach((x, i) => v.setFloat32(24 + i * 4, x, true));
  return body;
}

test("a message has its place, its rate and its channels, and one of another form is left out", () => {
  const good = bodyOf(960, 44100, [[0.5, -0.5], [0.25, 0]]);
  assert.deepEqual(windowSound(good), { at: 960, rate: 44100, audio: [Float32Array.of(0.5, -0.5), Float32Array.of(0.25, 0)] });
  assert.equal(windowSound(good.subarray(0, 39)), null); assert.equal(windowSound(good.subarray(0, 10)), null); assert.equal(windowSound(new Uint8Array([...good, 0])), null);
  for (const bad of [bodyOf(0, 0, [[1]]), bodyOf(0, NaN, [[1]]), bodyOf(0, 48000, [[NaN]]), bodyOf(0, 48000, [[Infinity]]), bodyOf(0, 48000, [[1], [1], [1]]), bodyOf(0, 48000, [[]]), bodyOf(0, 48000, [Array(4096).fill(0)])]) assert.equal(windowSound(bad), null);
});

/** A server that says what the test wants. */
class Fake {
  static last: Fake; readyState = 1; binaryType = ""; onopen?: () => void; onmessage?: (e: { data: ArrayBuffer }) => void; onclose?: () => void;
  constructor() { Fake.last = this; setTimeout(() => this.onopen?.(), 0); }
  say(kind: number, fn: number, instance: number, call: number, body: Uint8Array) { const m = new Uint8Array(16 + body.length), v = new DataView(m.buffer); m[0] = kind; m[1] = 1; v.setUint16(2, fn, true); v.setUint32(4, instance, true); v.setUint32(8, call, true); m.set(body, 16); this.onmessage?.({ data: m.buffer }); }
  send(m: Uint8Array) { const v = new DataView(m.buffer, m.byteOffset); if (m[0] === 1) setTimeout(() => this.say(2, 0, v.getUint32(4, true), v.getUint32(8, true), v.getUint16(2, true) === 1 ? encode({ name: "x", version: 1 }) : new Uint8Array(0)), 0); }
  close() {}
}
test("the line gives the sound to its instance, and goes on after a broken one", async () => {
  const was = globalThis.WebSocket;
  (globalThis as any).WebSocket = Fake;
  try {
    const line = await Line.open("ws://127.0.0.1:1/v1", {}), heard: number[] = [], say = (instance: number, body: Uint8Array) => Fake.last.say(6, 5, instance, 0, body);
    line.window(7, (s) => heard.push(s.at));
    say(7, bodyOf(1, 48000, [[1]])); say(8, bodyOf(2, 48000, [[1]])); say(7, new Uint8Array(3)); say(7, bodyOf(3, 48000, [[1]]));
    assert.deepEqual([heard, line.over], [[1, 3], null]);
    await line.call(7, 32);
    line.forget(7); say(7, bodyOf(4, 48000, [[1]]));
    assert.deepEqual(heard, [1, 3]);
    line.end();
  } finally { globalThis.WebSocket = was; }
});
test("a line to another computer brings no such sound", async () => {
  const channel = new Fake() as any; channel.readyState = "open"; channel.bufferedAmount = 0; channel.bufferedAmountLowThreshold = 0;
  const line = await Line.open(channel, {}), heard: number[] = [];
  line.window(7, (s) => heard.push(s.at)); channel.say(6, 5, 7, 0, bodyOf(1, 48000, [[1]]));
  assert.deepEqual(heard, []); line.end();
});
test("the instance of a screen passes it on until it is closed", () => {
  const thread: Thread = { onmessage: null, onerror: null, postMessage() {}, terminate() {} }, editor = new Editor({} as any, {} as any, thread), heard: number[] = [], say = (at: number) => thread.onmessage!({ data: { sound: { at, rate: 48000, audio: [new Float32Array(1)] } } } as MessageEvent);
  editor.heard = (s) => heard.push(s.at); say(1); editor.close(); say(2);
  assert.deepEqual(heard, [1]);
});

const RATE = 48000, N = 960, block = (n: number, more: Partial<WindowSound> = {}): WindowSound => ({ at: n * N, rate: RATE, audio: [new Float32Array(N).fill(0.5), new Float32Array(N).fill(0.5)], ...more });
function setUp({ slow = 0, rate = RATE, broken = false } = {}) {
  const calls: string[] = [], poured: [at: number, n: number][] = [], state = { free: true, edge: 1000, broken };
  let context = { sampleRate: rate, state: "running" };
  const song: LiveSong = { get edge() { return state.edge; }, voice: {} as LiveSong["voice"], tail: 0.01, pour: (at, audio) => { poured.push([at, audio[0].length]); }, steady() {}, async connect() { calls.push("connect"); }, async play() { calls.push("play"); }, async stop() {}, async update() { calls.push("update"); }, async dispose() { calls.push("dispose"); } };
  const ports: MonitorPorts = { compile: async (s) => { calls.push(`compile ${s}`); await wait(slow); return { diagnostics: [], plan: { tracks: state.broken ? [] : [{ instrument: 0 }] }, sources: [{}] } as unknown as Made; }, load: async () => { calls.push("load"); return song; }, unlock: async () => context as AudioContext, rest: () => calls.push("rest"), free: () => state.free, log: (what) => calls.push(what) };
  return { calls, poured, state, monitor: new Monitor(ports), another() { context.state = "closed"; context = { ...context, state: "running" }; } };
}

test("the first sound waits for the song, and the next ones follow without a gap", async () => {
  const { monitor, calls, poured, state } = setUp({ slow: 10 });
  monitor.hear(() => "a", block(3)); monitor.hear(() => "a", block(4)); assert.equal(poured.length, 0);
  await wait(30); monitor.hear(() => "a", block(5));
  assert.deepEqual(calls, ["compile a", "load", "connect", "play"]);
  const from = state.edge + 0.02 * RATE; assert.deepEqual(poured, [[from, N], [from + N, N], [from + 2 * N, N]]); monitor.end();
});
test("a song that was made ready is there for the first sound", async () => {
  const { monitor, calls, poured } = setUp(); monitor.attend("a"); await wait(5); monitor.hear(() => "a", block(0));
  assert.equal(poured.length, 1); assert.equal(calls.filter((c) => c === "load").length, 1); monitor.end(); assert.equal(calls.at(-1), "dispose");
});
test("a short pause keeps its length, and after a long one the sound comes as soon as it can", async () => {
  const { monitor, poured, state } = setUp(); monitor.attend("a"); await wait(5);
  monitor.hear(() => "a", block(0)); state.edge += 5 * N; monitor.hear(() => "a", block(5)); assert.equal(poured[1][0] - poured[0][0], 5 * N);
  state.edge += 100 * N; monitor.hear(() => "a", block(100)); assert.equal(poured[2][0], state.edge + 0.02 * RATE); monitor.end();
});
test("sound that is late goes on with more in reserve, and what piles up is left out", async () => {
  const { monitor, poured, state } = setUp(); monitor.attend("a"); await wait(5);
  monitor.hear(() => "a", block(0)); state.edge += 10 * N; monitor.hear(() => "a", block(1)); assert.equal(poured[1][0], state.edge + 0.04 * RATE);
  for (let n = 2; n < 60; n++) monitor.hear(() => "a", block(n));
  const last = poured.at(-1)!; assert.ok(last[0] <= state.edge + 0.2 * RATE, "it does not get later and later"); assert.ok(poured.length < 20);
  state.edge += 10 * N; monitor.hear(() => "a", block(60)); assert.equal(poured.at(-1)![0], last[0] + N); monitor.end();
});
test("nothing is heard while something else plays, also not afterwards", async () => {
  const { monitor, calls, poured, state } = setUp({ slow: 10 });
  monitor.hear(() => "a", block(0)); state.free = false; monitor.end(); monitor.hear(() => "a", block(1)); await wait(30);
  assert.deepEqual([poured, calls], [[], ["compile a"]]);
  state.free = true; monitor.hear(() => "a", block(50)); await wait(30); assert.equal(poured.length, 1); monitor.end();
});
test("an edit of the track counts while it sounds", async () => {
  const { monitor, calls } = setUp(); monitor.attend("a"); await wait(5); monitor.hear(() => "b", block(0)); await wait(5);
  assert.deepEqual(calls.slice(-2), ["compile b", "update"]); monitor.end();
});
test("a failure is noted once, not for each piece, and another output begins anew", async () => {
  const bad = setUp({ broken: true }); for (let n = 0; n < 5; n++) { bad.monitor.hear(() => "a", block(n)); await wait(3); }
  assert.deepEqual(bad.calls, ["compile a", "monitor.failed"]); bad.monitor.end();
  const { monitor, calls, another } = setUp(); monitor.attend("a"); await wait(5); another(); monitor.hear(() => "a", block(0)); await wait(5);
  assert.deepEqual(calls.slice(4), ["dispose", "compile a", "load", "connect", "play"]); monitor.end();
});
test("another rate is changed to that of the output", async () => {
  const { monitor, poured } = setUp({ rate: 44100 }); monitor.attend("a"); await wait(5);
  for (let n = 0; n < 5; n++) monitor.hear(() => "a", block(n));
  const sum = poured.reduce((n, p) => n + p[1], 0); assert.ok(Math.abs(sum - 5 * 882) < 60, `${sum}`); poured.slice(1).forEach(([at], i) => assert.equal(at, poured[i][0] + poured[i][1])); monitor.end();
});

test("in the engine it has the level of the track, and nothing sounds again after it", async () => {
  const read = (n: string) => readFileSync(new URL(`../../build/engine/${n}.wasm`, import.meta.url)), descriptor = encode({ id: "tone", name: "T", vendor: "s", version: "0.1.0", license: { license: "MIT", text: "x", notices: [] }, third_party: [], kinds: ["instrument"], process_modes: ["realtime", "offline"], renderer: { bus_id: 3, parameters: [], control_hz: 100, timeout_ms: 60000, timeline: "none" }, parameters: [], commands: [], io_modes: ["simple"], event_buses: [{ id: 1, name: "Notes", unit_id: 0, direction: "input", channel_count: 1, channel_unit_overrides: [], dialects: ["soraoto-note-v1"] }], audio_buses: [[2, "main", "output"], [3, "rendered", "input"]].map(([id, role, direction]) => ({ id, direction, role, required: true, default_active: true, supported_layouts: [{ kind: "speakers", channels: ["L", "R"] }] })) });
  assert.ok(decode(descriptor));
  const plan = (gain: number) => ({ tempo: [[0, null, 120, 120, 0]], length: 8, master: 1, channels: [{ id: "voice", source: 0, gain }, { id: "master" }], edges: [{ id: "a", from: 0, to: 1 }], plugins: [{}], tracks: [{ id: "voice", instrument: 0, channel: 0, notes: [] }] }) as unknown as Plan;
  const peaks: number[] = [];
  for (const gain of [0, -20]) {
    const e = await engineHere({ alone: true, engine: read("engine-wasm"), relay: read("relay"), sampleRate: RATE }), s = await e.load(plan(gain), [{ id: "voice", module: new WebAssembly.Module(moduleFor(read("remote"), descriptor, new Uint8Array(0))), memory: "shared", params: {}, live: true, renderer: { id: "server:tone", port: async () => { throw new Error("nothing is rendered"); } } }]);
    const heard: number[] = [], song = { get edge() { return s.edge; }, pour: (at: number, a: Float32Array[]) => s.pour(at, a), tail: 0, async connect() {}, async play() {}, dispose: async () => {} } as unknown as LiveSong;
    const monitor = new Monitor({ compile: async () => ({ diagnostics: [], plan: { tracks: [{ instrument: 0 }] }, sources: [] }) as unknown as Made, load: async () => song, unlock: async () => ({ sampleRate: RATE, state: "running" }) as AudioContext, rest() {}, free: () => true, log() {} });
    monitor.attend("a"); await wait(5);
    const start = performance.now();
    let done = 0;
    const playing = s.render({ frames: Math.ceil(RATE * 3.5 / 128) * 128, async onBlock(l) { heard.push(...l); done += 128; const ahead = done / RATE * 1000 - (performance.now() - start); if (ahead > 5) await wait(ahead); } });
    await wait(100);
    for (let n = 0; n < 10; n++) { monitor.hear(() => "a", block(n)); await wait(20); }
    await playing; monitor.end(); await s.dispose();
    const top = (a: number[]) => a.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
    peaks.push(top(heard)); assert.equal(top(heard.slice(RATE)), 0, "the last 2.5 s are silent");
  }
  assert.ok(peaks[0] > 0.1, `${peaks}`); assert.ok(Math.abs(20 * Math.log10(peaks[1] / peaks[0]) + 20) < 0.5, `${peaks}`);
});
