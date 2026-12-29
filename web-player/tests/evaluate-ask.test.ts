// What an agent asks the user: waiting, answers that are never lost, and the sounds to compare. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { compileSong } from "../scripts/songs.ts";
import { agentTools } from "../src/core/agent.ts";
import { LIMIT } from "../src/core/answers.ts";
import { memoryDatabase } from "../src/core/database.ts";
import { trimmed } from "../src/core/evaluate/ask.ts";
import { blocks, loudness } from "../../engine/host/loudness.ts";
import { Library } from "../src/core/library.ts";
import { type Services as SessionServices, Session } from "../src/core/session.ts";
import { Studio } from "../src/core/studio.ts";
import { rendersFor } from "./renders.ts";

const SONG = `title: "Four"
tempo: 120
track Lead { sound: SuperSynth.mono_lead  gain: -8db }
track Bass { sound: SuperSynth.pluck_bass  gain: -8db }
section A 2 { Lead { @4 c5 d e:2 | f5:4 | }  Bass { @2 c2 g2 | f2 c2 | } }
section B 2 { Lead { @4 g5:2 e | c5:4 | }  Bass { @2 g2 d2 | c2 _ | } }
`;
async function setUp(source = SONG, patience = 30) {
  const session: Session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} } as unknown as SessionServices);
  const library = new Library(memoryDatabase()), studio: Studio = new Studio(session, library, { read: async () => JSON.stringify({ songs: [] }) });
  await studio.start();
  const { hands, writers, renders, asks, ...rest } = rendersFor({ studio, compile: compileSong }, { patience });
  const tools = agentTools({ studio, renders, asks, hands, writers, plugins: { known: async () => [], check: async () => ({ errors: [], unchecked: [] }) } as never, compile: compileSong, skill: async () => "", maySound: () => true, shown() {} });
  const use = async (name: string, input: object = {}, signal?: AbortSignal): Promise<any> => { const out = await tools.find((t) => t.name === name)!.run(input as never, signal); assert(JSON.stringify(out).length <= LIMIT, `${name}: ${JSON.stringify(out).length}`); return out; };
  const done = async (name: string, input: object = {}) => { for (;;) { const out = await use(name, input); if (!out.rendering) return out; } };
  if (source) await studio.addSong(source);
  return { use, done, session, studio, renders, asks, ...rest };
}
type Set = Awaited<ReturnType<typeof setUp>>;
/** The question once it is on the screen. */
const shown = async ({ asks }: Pick<Set, "asks">, text = asks.now?.text) => { for (let i = 0; (!asks.now || (text && asks.now.text !== text)) && i < 400; i++) await new Promise((r) => setTimeout(r, 5)); assert(asks.now); return asks.now; };
const two = async (set: Set) => { await set.done("render_song"); await set.use("edit_song", { edits: [{ old_text: "mono_lead  gain: -8db", new_text: "mono_lead  gain: -14db" }] }); assert.equal((await set.done("render_song")).render, "r2"); };

test("a question without a sound: waiting, going on, and an answer that is given once", async () => {
  const set = await setUp(), { use, asks } = set, ask = { question: " Bright or calm? ", choices: ["Bright", "Calm"] };
  const first = await use("ask_user", ask); assert.equal(first.waiting, true); const q = await shown(set);
  assert.deepEqual([q.text, q.sides, q.choices, q.of], ["Bright or calm?", [], ["Bright", "Calm"], {}]);
  assert.equal((await use("ask_user", ask)).waiting, true); assert.equal(asks.now, q);
  // Nobody waits: it is kept for the next call, and only for that one.
  assert.equal(asks.answer({ chose: "Calm", comment: "  like rain ", listened: [] }), false); assert.equal(asks.now, null);
  assert.deepEqual(await use("ask_user", ask), { answered: true, chose: "Calm", comment: "like rain" });
  assert.equal((await use("ask_user", ask)).waiting, true); assert(asks.now);
  const waits = use("ask_user", ask); await new Promise((r) => setTimeout(r, 2)); assert.equal(asks.answer({ comment: "x".repeat(900), listened: [] }), true);
  assert.deepEqual(await waits, { answered: true, comment: "x".repeat(500) }); assert.equal((await use("ask_user", ask)).waiting, true);
});

test("a question that ends without an answer says why", async () => {
  const set = await setUp(), { use, asks, studio } = set, ask = { question: "One?" };
  await use("ask_user", ask); await shown(set); asks.withdraw("The user closed the question without an answer."); assert.deepEqual(await use("ask_user", ask), { answered: false, reason: "The user closed the question without an answer." });
  await use("ask_user", ask); await use("ask_user", { question: "Two?" }); assert.equal((await shown(set)).text, "Two?"); assert.match((await use("ask_user", ask)).reason, /Another question/);
  const stop = new AbortController(), waits = use("ask_user", { question: "Three?" }, stop.signal); await shown(set, "Three?"); stop.abort(); assert.match((await waits).reason, /agent stopped/); assert.equal(asks.now, null);
  await use("ask_user", ask); await shown(set); await studio.addSong(SONG.replace("Four", "Other")); assert.equal(asks.now, null); assert.match((await use("ask_user", ask)).reason, /Another song/);
});

test("two renders: the same bars, both as soft as the softer one", async () => {
  const set = await setUp(), { use, asks, renders } = set; await two(set);
  const ask = { question: "Which lead?", renders: ["r1", "r2"], section: "B", channel: "Lead" };
  await use("ask_user", ask); const q = await shown(set), [a, b] = q.sides;
  assert.deepEqual([a.label, a.render, b.label, b.render, q.matched, q.of], ["A", "r1", "B", "r2", true, { bars: "3-4", sections: "B", channel: "Lead" }]);
  assert.deepEqual([a.sound![0].length, b.sound![0].length], [4 * 48000, 4 * 48000]); assert(Math.abs(a.cut + 6) < 0.1, `${a.cut}`); assert.equal(b.cut, 0);
  const lufs = (s: typeof a) => loudness(blocks([...s.sound!]));
  assert(Math.abs(lufs(a) - lufs(b)) < 0.1, `${lufs(a)} ${lufs(b)}`);
  // A sound that is dropped meanwhile is still there for the user.
  await renders.free(); assert.equal((await use("ask_user", ask)).waiting, true); assert.equal(asks.now, q);
  asks.answer({ chose: "B", comment: "", listened: ["A", "B"] });
  const out = await use("ask_user", ask); assert.deepEqual(out, { answered: true, chose: "B", render: "r2", listened: ["A", "B"], softer_by_db: { A: out.softer_by_db.A, B: 0 }, outdated: true }); assert(Math.abs(out.softer_by_db.A - 6) < 0.1);
});

test("loudness as it is, one sound alone, the same answer, and sounds that were tried", async () => {
  const set = await setUp(), { use, asks, done } = set; await two(set);
  const loud = { question: "Which level?", renders: ["r1", "r2"], from_bar: 1, match_loudness: false }; await use("ask_user", loud);
  let q = await shown(set); assert.deepEqual([q.matched, q.sides.map((s) => s.cut), q.of], [false, [0, 0], { bars: "1", sections: "A", channel: "master" }]); asks.answer({ chose: "same", comment: "", listened: [] });
  assert.deepEqual(await use("ask_user", loud), { answered: true, chose: "same", listened: [], outdated: true });
  const one = { question: "Good?", renders: ["r2"], from_bar: 1, to_bar: 2, choices: ["Yes", "A"] }; await use("ask_user", one); q = await shown(set); assert.equal(q.sides.length, 1); asks.answer({ chose: "A", comment: "", listened: ["A"] });
  assert.deepEqual(await use("ask_user", one), { answered: true, chose: "A", listened: ["A"] });
  const tried = await done("audition_sound", { sounds: ["SuperSynth.warm_pad", "SuperSynth.pluck_bass"] }); assert.deepEqual(tried.sounds.map((s: unknown[]) => s[0]), ["t1", "t2"]);
  await use("ask_user", { question: "Which sound?", renders: ["t1", "t2"] }); q = await shown(set); assert.deepEqual([q.of, q.sides.length, q.matched], [{}, 2, true]); assert.equal(q.sides[0].sound![0].length, q.sides[1].sound![0].length);
});

test("what cannot be asked is refused, and the open question stays", async () => {
  const set = await setUp(), { use, asks, done } = set; await two(set); await done("audition_sound", { sounds: ["SuperSynth.warm_pad"] }); await use("ask_user", { question: "Open?" }); const open = await shown(set);
  const bars = { question: "Q", renders: ["r1", "r2"], from_bar: 1 };
  for (const [input, why] of [
    [{}, /1 to 200/], [{ question: "x".repeat(201) }, /1 to 200/], [{ ...bars, renders: ["r1", "r1"] }, /different/], [{ ...bars, renders: ["r1", "r9"] }, /Kept: r1, r2/], [{ ...bars, from_bar: undefined }, /from_bar or section/], [{ ...bars, from_bar: 9 }, /1 to 4/],
    [{ ...bars, channel: "X" }, /Channels: /], [{ ...bars, choices: ["a", "b"] }, /Leave out/], [{ question: "Q", choices: ["a"] }, /2 to 4/], [{ question: "Q", choices: ["a", "a"] }, /different/], [{ question: "Q", choices: ["a", "x".repeat(41)] }, /40/], [{ ...bars, renders: ["r1", "t1"] }, /audition_sound/],
  ] as const) assert.match((await use("ask_user", input)).error, why, JSON.stringify(input));
  await use("edit_song", { edits: [{ old_text: "tempo: 120", new_text: "tempo: 100" }] }); await done("render_song"); assert.match((await use("ask_user", { ...bars, renders: ["r2", "r3"] })).error, /not equally long/); assert.equal(asks.now, open);
  await set.renders.free(); assert.match((await use("ask_user", bars)).error, /Render it again/); assert.equal(asks.now, open);
  const none = await setUp(""); assert.match((await none.use("ask_user", { question: "Q" })).error, /No song is open/);
  const long = await setUp(SONG.replace("tempo: 120", "tempo: 15")); await long.done("render_song"); assert.match((await long.use("ask_user", { question: "Q", renders: ["r1"], from_bar: 1, to_bar: 4 })).error, /60 is the most/);
});

test("the ends of a sound fade, and it only gets softer", () => {
  const sound = (): [Float32Array<ArrayBuffer>, Float32Array<ArrayBuffer>] => [new Float32Array(4800).fill(1), new Float32Array(4800).fill(-1)];
  const [l, r] = trimmed(sound(), 48000, -6); assert.deepEqual([l[0] + 0, l[4799] + 0, r[0] + 0], [0, 0, 0]); assert(Math.abs(l[2400] - 0.5012) < 0.0001 && Math.abs(r[2400] + 0.5012) < 0.0001);
  let step = 0; for (let i = 1; i < l.length; i++) step = Math.max(step, Math.abs(l[i] - l[i - 1])); assert(step < 0.005);
  assert.equal(trimmed(sound(), 48000, 6)[0][2400], 1);
});
