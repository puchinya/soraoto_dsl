// What the page does with notes that the user plays by hand on an instrument that sounds at once (spec §71.7), on stand-ins that note what happens.
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { parse } from "../../engine/compiler/parser.ts";
import type { LiveNotes, Voicing } from "../../engine/host/live.ts";
import { liveTrial } from "../src/core/audition.ts";
import { type LiveEars, LivePlayer, type LivePorts } from "../src/core/live.ts";
import type { Made } from "../src/core/song.ts";

function setUp({ other = false, load = null as Error | null } = {}) {
  const calls: string[] = [], state = { free: true, slow: 0 }, ears: LiveEars[] = [], voicings: Voicing[] = [];
  const context = { sampleRate: 48000 } as AudioContext;
  // The text of the song is `instrument params`.
  const compile = async (source: string) => { calls.push(`compile ${source}`); await wait(state.slow); const [module, level] = source.split(" "); return { diagnostics: [], plan: { tracks: [{ instrument: 0 }] }, sources: [{ module, params: { level } }] } as unknown as Made; };
  const ports: LivePorts = {
    compile, unlock: async () => context, rest: () => calls.push("rest"), sampleRate: () => 48000, free: () => state.free, log: (what, v) => calls.push(`${what} ${v?.reason ?? ""}`),
    async load(made) {
      if (load) throw load;
      calls.push("load");
      let params = made.sources[0].params;
      return { get voice() { return { params, files: [] }; }, tail: 0.01, edge: 0, pour() {}, steady() {}, async connect() { calls.push("connect"); }, async play() { calls.push("play"); }, async stop() { calls.push("stop"); }, async update(next) { calls.push("update"); params = next.sources[0].params; }, async dispose() { calls.push("dispose"); } };
    },
    async notes(_, voicing, __, own) {
      if (other) return null;
      ears.push(own); voicings.push(voicing);
      let n = 0;
      return { busy: false, prepare: async () => { calls.push("prepare"); }, press: (_: unknown, pitch: number) => { calls.push(`on ${pitch}`); return ++n; }, release: (id: number) => calls.push(`off ${id}`), releaseAll: () => calls.push("off all"), end: () => calls.push("end"), set voicing(v: Voicing) { voicings.push(v); } } as unknown as LiveNotes;
    },
  };
  return { calls, state, ears, voicings, live: new LivePlayer(ports), others: () => calls.push("other") };
}

test("the first note waits for the song, and the next one does not", async () => {
  const { live, calls, others } = setUp(), up = live.press("a 1", 60, 0.5, others);
  await wait(5); up();
  live.press("a 1", 62, 0.5, others)();
  await wait(5);
  assert.deepEqual(calls, ["compile a 1", "load", "connect", "play", "on 60", "off 1", "on 62", "off 2"]);
  live.end();
});

test("a note that nobody holds ends by itself, and its time begins when the instrument is there", async () => {
  const { live, calls, state, others } = setUp();
  state.slow = 40; live.press("a 1", 60, 0.5, others, 0.03);
  await wait(55); assert.deepEqual(calls.slice(-4), ["prepare", "connect", "play", "on 60"]);
  await wait(40); assert.equal(calls.at(-1), "off 1");
  // It can still be ended earlier.
  const up = live.press("a 1", 62, 0.5, others, 0.03); await wait(5); up(); assert.deepEqual(calls.slice(-2), ["on 62", "off 2"]); live.end();
});

test("a note that was let go of before it could begin still sounds shortly", async () => {
  const { live, calls, state, others } = setUp();
  state.slow = 20; live.press("a 1", 60, 0.5, others)();
  await wait(40); assert.deepEqual(calls.slice(-2), ["on 60", "off 1"]); live.end();
});

test("what is prepared is there for the first note, and an edit changes it", async () => {
  const { live, calls, voicings, others } = setUp();
  await live.prepare("a 1"); assert.deepEqual(calls, ["compile a 1", "load", "prepare"]);
  live.press("a 2", 60, 0.5, others); await wait(5);
  assert.deepEqual(calls.slice(3), ["compile a 2", "update", "connect", "play", "on 60"]);
  assert.deepEqual(voicings.map((v) => v.params), [{ level: "1" }, { level: "2" }]); assert.equal(voicings[0].id, voicings[1].id);
  live.press("b 1", 60, 0.5, others); await wait(5);
  assert.deepEqual(calls.slice(8), ["compile b 1", "load", "end", "dispose", "connect", "play", "on 60"]); live.end();
});

test("an instrument that works in another way is heard in that way, and asked only once", async () => {
  const { live, calls, others } = setUp({ other: true });
  live.press("a 1", 60, 0.5, others); await wait(5); live.press("a 1", 60, 0.5, others); await wait(5);
  assert.deepEqual(calls, ["compile a 1", "load", "dispose", "other", "other"]); live.end();
});

test("the song goes on for its effects, and then stops", async () => {
  const { live, calls, ears, others } = setUp();
  live.press("a 1", 60, 0.5, others); await wait(5); ears[0].idle(); await wait(30);
  assert.deepEqual(calls.slice(-2), ["stop", "rest"]);
  live.press("a 1", 60, 0.5, others); await wait(5); assert.deepEqual(calls.slice(-2), ["play", "on 60"]); live.end();
});

test("when the song plays, nothing of it is left, also not what was on its way", async () => {
  const { live, calls, state, others } = setUp();
  state.slow = 20; live.press("a 1", 60, 0.5, others); await wait(5); live.end(); await wait(30);
  assert.deepEqual(calls, ["compile a 1"]);
  state.slow = 0; live.press("a 1", 60, 0.5, others); await wait(5); live.end();
  assert.deepEqual(calls.slice(-2), ["end", "dispose"]);
  state.free = false; await live.prepare("a 1"); const n = calls.filter((c) => c === "on 60").length; live.press("a 1", 60, 0.5, others); await wait(5); assert.equal(calls.filter((c) => c === "on 60").length, n); live.end();
});

test("a page that nobody sees lets the keys go", async () => {
  const { live, calls, others } = setUp(); live.press("a 1", 60, 0.5, others); await wait(5); live.release(); assert.equal(calls.at(-1), "off all"); live.end();
  const late = setUp(); late.state.slow = 20; late.live.press("a 1", 60, 0.5, late.others); late.live.release(); await wait(40); assert.deepEqual(late.calls.slice(-2), ["on 60", "off 1"]); late.live.end();
});

test("a failure is noted, and the next note tries again", async () => {
  const { live, calls, others } = setUp({ load: new Error("broken") });
  live.press("a 1", 60, 0.5, others); await wait(5); live.press("a 1", 60, 0.5, others); await wait(5);
  assert.deepEqual(calls, ["compile a 1", "live.failed broken", "compile a 1", "live.failed broken"]); live.end();
});

test("the song for it has the sound, the level and the effects of the track, and no notes", () => {
  const text = `title: "A"\nimport plugin Tone from "server:tone"\ntrack A { sound: Tone  gain: -6db  pan: 0.3  effects { EQ {} } }\nsection A 1 { A { c4 | } }\n`, trial = liveTrial(text, parse(text).file!, "A")!;
  assert.match(trial, /server:tone/); assert.match(trial, /gain: -6db/); assert.match(trial, /pan: 0.3/); assert.match(trial, /EQ/); assert.doesNotMatch(trial, /c4/);
  assert.deepEqual(parse(trial).diagnostics ?? [], []);
});
