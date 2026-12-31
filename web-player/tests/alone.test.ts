// Some clips of an audio track are heard without the rest of the song.
import assert from "node:assert/strict";
import test from "node:test";
import { compile } from "../../engine/compiler/index.ts";
import { buildPlan } from "../../engine/compiler/plan.ts";
import { ratio } from "../../engine/compiler/ratio.ts";
import type { AudioInfo, Clip } from "../../engine/compiler/song.ts";
import { catalog } from "../scripts/songs.ts";
import { Alone, type AlonePorts, type Part, onlyClips } from "../src/core/alone.ts";
import type { Playing } from "../src/core/player.ts";
import type { Made } from "../src/core/song.ts";

const info: AudioInfo = { sha256: "0".repeat(64), sampleRate: 48000, channels: 1, frames: 192_000 }, entries = Object.values(catalog);
function made(clips: string): Made {
  const { song, diagnostics } = compile(`tempo: 120
bus Room { effects { Reverb } }
group Group {
  effects { Compressor }
  track V { mute: true  effects { Delay }  send { Room: -6db }  duck { Keys: -9db } }
}
track Keys { sound: SoraotoSynth.concert_grand  send { Room: -6db } }
section A 4 { Keys { @1 ( c4 | )*4 }  V { audio { ${clips} } } }`, { catalog, audio: () => info });
  assert.deepEqual(diagnostics.filter((d) => d.severity === "error"), []);
  const { problems: _, ...plan } = buildPlan(song, entries);
  return { song, diagnostics, ...plan } as unknown as Made;
}
const clipsOf = (m: Made) => m.song.tracks.find((t) => t.name === "V")!.clips;

test("only the clips are left, with what their sound goes through", () => {
  const m = made('1.1 "a.wv" 3.1 "a.wv"'), only = onlyClips(m, { track: "V", clips: new Set([clipsOf(m)[0]]), to: ratio(4) }, entries), channel = (name: string) => only.song.channels.find((c) => c.name === name)!;
  assert.deepEqual(only.song.tracks.map((t) => [t.name, t.events.length, t.clips.map((c) => c.length?.value)]), [["V", 0, [4]]]);
  assert.deepEqual([channel("V").mute, channel("V").effects.length, channel("V").ducks.length, channel("Group").effects.length, channel("Room").effects.length], [false, 1, 0, 1, 1]);
  assert.deepEqual([channel("Keys").sound, channel("Keys").sends.length], [undefined, 0]);
  assert.equal(m.song.tracks.length, 2, "the song itself stays");
  assert.equal(JSON.stringify(only.plan).includes("concert_grand"), false);
});

function fake() {
  const said: string[] = [], why: string[] = [], state = { beat: 0, finished: false }; let ended = () => {};
  const song = { play: async (beat: number, loop: unknown) => { said.push(`play ${beat} ${JSON.stringify(loop)}`); }, status: () => state, update: async () => { said.push("update"); }, stop: async () => { said.push("stop"); }, dispose: async () => { said.push("dispose"); return []; } } as unknown as Playing;
  const ports: AlonePorts = { beside: async (f) => { ended = f; return { context: {} as AudioContext, end: () => said.push("end") }; }, load: async () => song, entries: async () => entries, failed: (e) => { throw e; }, log: (event, values) => { if (event === "listen.stop") why.push(String(values.why)); } };
  return { said, why, state, song, take: () => ended(), alone: new Alone(ports) };
}
const partOf = (m: Made, clips: Clip[], more: Partial<Part> = {}): Part => ({ track: "V", clips: new Set(clips), from: ratio(2), to: ratio(4), again: false, ...more }), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("it ends by itself, or goes round", async () => {
  const m = made('1.1 "a.wv"'), { said, why, state, alone } = fake(), places: (number | null)[] = [];
  alone.listen((b) => places.push(b));
  await alone.play(m, partOf(m, clipsOf(m))); assert.ok(alone.on); assert.deepEqual(said, ["play 2 null"]);
  state.beat = 3; await wait(50); state.beat = 4.01; await wait(50);
  assert.ok(!alone.on); assert.deepEqual(said.slice(1), ["stop", "end", "dispose"]); assert.deepEqual([places[0], places.includes(3), places.at(-1)], [2, true, null]);
  said.length = 0; state.beat = 2;
  await alone.play(m, partOf(m, clipsOf(m), { again: true })); assert.deepEqual(said, ['play 2 {"from":2,"to":4}']);
  await alone.change(m, partOf(m, clipsOf(m), { again: true })); assert.equal(said.at(-1), "update");
  await alone.change(m, partOf(m, clipsOf(m), { again: true, from: ratio(3) })); assert.equal(said.at(-1), 'play 3 {"from":3,"to":4}');
  alone.stop(); assert.ok(!alone.on); assert.deepEqual(why, ["finished", "asked"]);
});
test("a start that takes long is not taken for the end", async () => {
  // The state of the engine means nothing before it plays, here that it is finished.
  const m = made('1.1 "a.wv"'), { state, alone, song } = fake(); let begin = () => {};
  state.finished = true; song.play = () => new Promise<void>((r) => { begin = () => { state.finished = false; state.beat = 2; r(); }; });
  const begun = alone.play(m, partOf(m, clipsOf(m), { again: true }));
  await wait(120); assert.ok(alone.on); begin(); await begun; await wait(50); assert.ok(alone.on);
  state.finished = true; await wait(50); assert.ok(!alone.on);
});
test("it is over when something else takes the output, also before it began", async () => {
  const m = made('1.1 "a.wv"'), { said, why, take, alone } = fake();
  await alone.play(m, partOf(m, clipsOf(m))); take(); assert.ok(!alone.on); await wait(5); assert.deepEqual(said.slice(1), ["stop", "dispose"]);
  said.length = 0;
  const begun = alone.play(m, partOf(m, clipsOf(m))); alone.stop(); await begun; assert.deepEqual(said, ["end"]); assert.ok(!alone.on); assert.deepEqual(why, ["taken", "asked"]);
});
