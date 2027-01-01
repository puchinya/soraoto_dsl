// The tools that render, measure, compare and restore, with the real engine and files in memory. Plays nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { catalog, compileSong } from "../scripts/songs.ts";
import { agentTools } from "../src/core/agent.ts";
import { LIMIT } from "../src/core/answers.ts";
import { memoryDatabase } from "../src/core/database.ts";
import type { SungPhrase } from "../../engine/host/types.ts";
import type { Services } from "../src/core/evaluate/renders.ts";
import { Library } from "../src/core/library.ts";
import { type Services as SessionServices, Session } from "../src/core/session.ts";
import { Studio } from "../src/core/studio.ts";
import { fitted } from "../src/core/evaluate/short.ts";
import { followed, listening, macros, rendersFor } from "./renders.ts";

const SONG = `title: "Four"
tempo: 120
key: C.major
track Lead { sound: SoraotoSynth.mono_lead  gain: -8db  effects { Reverb.room { mix: 0.2 } } }
track Bass { sound: SoraotoSynth.pluck_bass  gain: -8db }
section A 2 { chords { C | F | }  Lead { @4 c5 d e:2 | f5:4 | }  Bass { @2 c2 g2 | f2 c2 | } }
section B 2 { chords { G | C | }  Lead { @4 g5:2 e | c5:4 | }  Bass { @2 g2 d2 | c2 _ | } }
`;
async function setUp(more: Partial<Services> = {}, source = SONG) {
  const session: Session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} } as unknown as SessionServices);
  const library = new Library(memoryDatabase()), studio: Studio = new Studio(session, library, { read: async () => JSON.stringify({ songs: [] }) });
  await studio.start();
  const { hands, writers, renders, asks, ...rest } = rendersFor({ studio, compile: compileSong }, more);
  const tools = agentTools({ studio, renders, asks, hands, writers, plugins: { known: async () => Object.entries(catalog).map(([name, entry]) => ({ name, entry, external: false })), check: async () => ({ errors: [], unchecked: [] }) } as never, compile: compileSong, skill: async () => "", macros, maySound: () => true, shown() {} });
  const once = async (name: string, input: object = {}, signal?: AbortSignal): Promise<any> => { const out = await tools.find((t) => t.name === name)!.run(input as never, signal) as any; const said = out.content ? out.content[0].text : JSON.stringify(out); assert(said.length <= LIMIT, `${name}: ${said.length} ${said}`); return out; };
  /** Waits for what only begins. */
  const use = (name: string, input: object = {}) => followed(once, name, input);
  if (source) await studio.addSong(source);
  return { use, once, session, studio, renders, hands, ...rest };
}
const soon = () => new Promise((r) => setTimeout(r, 5));
/** The samples of a WAV with 16 bits. */
const wav = (out: any) => { const b = Buffer.from(out.content[1].data, "base64"); assert.equal(b.toString("latin1", 0, 4), "RIFF"); return { channels: b.readUInt16LE(22), x: new Int16Array(b.buffer.slice(b.byteOffset + 44, b.byteOffset + b.length)) }; };

test("one render answers everything about the sound", async () => {
  const { use, counted, renders } = await setUp(), r = await use("render_song");
  assert.deepEqual([r.render, r.bars, r.sections, r.length_seconds, r.draft, r.outdated, r.channels_without_sound], ["r1", "1-4", "A, B", 10, undefined, undefined, undefined]);
  assert(r.lufs < -5 && r.lufs > -40 && r.true_peak_dbtp > r.lufs, JSON.stringify(r));
  assert.equal((await use("render_song")).render, "r1"); assert.equal((await use("render_song", { from_bar: 1, to_bar: 4 })).render, "r1");
  for (const about of ["loudness", "dynamics", "balance", "spectrum", "stereo", "effects", "masking", "faults"]) for (const by of ["whole", "section", "bar", "channel"]) { const m = await use("measure_song", { about, by }); assert.equal(m.render, "r1", JSON.stringify(m)); assert(Array.isArray(m.rows)); }
  const balance = await use("measure_song", { about: "balance" }), effects = await use("measure_song", { about: "effects" }), spectrum = await use("measure_song", { about: "spectrum", section: "B", channel: "Bass" });
  assert.deepEqual(balance.rows.map((x: any) => x.channel), ["Lead", "Bass", "master"]); assert.deepEqual(effects.rows.map((x: any) => x.channel), ["Lead"]);
  assert.equal(spectrum.bars, "3-4"); assert(spectrum.stands_out.length > 0 && spectrum.stands_out[0].hz < 400, JSON.stringify(spectrum));
  assert.equal((await use("measure_song", { about: "loudness", by: "bar", worst: 2 })).rows.length, 2);
  assert.equal((await use("measure_song", { about: "loudness", section: "B", compare_to: "A" })).comparison.reference, "1-2 A"); assert.equal((await use("measure_song", { about: "loudness", section: "B", compare_to: "1-1" })).comparison.reference, "1 A");
  assert.equal(counted.renders, 1); assert.equal(renders.all.length, 1);
});

test("the notes need no render, and a wrong question is explained", async () => {
  const { use, counted } = await setUp();
  for (const about of ["notes", "harmony", "melody", "rhythm", "structure"]) assert.equal((await use("measure_song", { about })).error, undefined, about);
  assert.equal((await use("read_notes", { section: "A" })).rows[1].notes.startsWith("1 c5:1 v"), true); assert.equal((await use("read_notes", { from_bar: 3 })).bars, "3");
  for (const [name, input, why] of [
    ["measure_song", { about: "loudness" }, /render_song first/], ["measure_song", { about: "beauty" }, /Topics/], ["measure_song", { about: "notes", channel: "X" }, /Tracks: Lead/], ["measure_song", { about: "notes", from_bar: 9 }, /1 to 4/],
    ["listen_to_song", { from_bar: 1, to_bar: 1 }, /render_song first/], ["read_notes", {}, /Sections: A, B/], ["read_notes", { section: "A", tracks: ["X"] }, /No track X/], ["compare_renders", { before: "r1" }, /render_song first/], ["restore_render", { render: "r1" }, /render_song first/],
    ["render_song", { from_bar: 3, to_bar: 9 }, /1 to 4/], ["render_song", { before_effects: "X" }, /Channels: /], ["audition_sound", { sounds: [] }, /1 to 8/], ["audition_sound", { sounds: ["SoraotoSynth"], track: "Lead" }, /from_bar/],
  ] as const) assert.match((await use(name, input)).error, why, name);
  assert.equal(counted.renders, 0);
  const none = await setUp({}, ""); for (const name of ["render_song", "measure_song", "listen_to_song", "compare_renders", "restore_render", "read_notes", "audition_sound"]) assert.match((await none.use(name, { about: "notes", sounds: ["SoraotoSynth"], render: "r1", before: "r1" })).error, /No song is open/);
  const wrong = await setUp({}, `${SONG}x`); assert.match((await wrong.use("render_song")).error, /mistakes/);
});

test("some bars: a draft that has nearly the numbers of the whole song", async () => {
  const { use } = await setUp(); await use("render_song");
  const r = await use("render_song", { from_bar: 3, to_bar: 3 }), whole = (await use("measure_song", { render: "r1", about: "loudness", from_bar: 3, to_bar: 3 })).rows[0], part = await use("measure_song", { about: "loudness" });
  assert.deepEqual([r.render, r.draft, r.bars, r.length_seconds, part.render], ["r2", true, "3", 2, "r2"]); assert(Math.abs(part.rows[0].lufs - whole.lufs) < 0.7, `${part.rows[0].lufs} ${whole.lufs}`);
  assert.match((await use("measure_song", { about: "loudness", from_bar: 1 })).error, /3 to 3/);
});

test("listening: the samples of the render, their place, both modes and the loudness of another", async () => {
  const { use, renders } = await setUp(); await use("render_song", { before_effects: "Lead" });
  const out = await use("listen_to_song", { from_bar: 2, to_bar: 2, mode: "stereo" }), about = JSON.parse(out.content[0].text), { channels, x } = wav(out), k = renders.get("r1")!;
  assert.deepEqual([channels, x.length / 2 / 48000, about.length_seconds, about.bar_starts_at_second["2"], about.seconds, out.content[1].mimeType], [2, 3.5, 3.5, 0.5, "2-4", "audio/wav"]);
  // The second bar begins at second 2, and half a second comes before it.
  const t = k.heard.channels.at(-1)!.tables.post; let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v)); let top = 0; for (let i = 150; i < 500; i++) top = Math.max(top, t.top[i]); assert(Math.abs(peak / 32768 - top) < 0.0001, `${peak / 32768} ${top}`);
  assert.equal(wav(await use("listen_to_song", { from_bar: 1, to_bar: 1 })).x.length / 48000, 3);
  assert.match((await use("listen_to_song", { from_bar: 1, to_bar: 3, mode: "stereo" })).error, /5 is the most/); assert.match((await use("listen_to_song", { from_bar: 1, to_bar: 1, channel: "Bass", before_effects: true })).error, /before_effects: "Bass"/);
  const dry = wav(await use("listen_to_song", { from_bar: 1, to_bar: 1, channel: "Lead", before_effects: true, mode: "side" })), wet = wav(await use("listen_to_song", { from_bar: 1, to_bar: 1, channel: "Lead", mode: "side" })), sum = (v: Int16Array) => v.reduce((a, b) => a + b * b, 0);
  assert(sum(dry.x) !== sum(wet.x));
  await use("edit_song", { edits: [{ old_text: "Lead { sound: SoraotoSynth.mono_lead  gain: -8db", new_text: "Lead { sound: SoraotoSynth.mono_lead  gain: -14db" }] }); await use("render_song");
  const soft = JSON.parse((await use("listen_to_song", { from_bar: 1, to_bar: 1, channel: "Lead", match_loudness_to: "r1" })).content[0].text);
  assert(Math.abs(soft.gain_db - 6) < 0.1 && soft.matched_to === "r1" && soft.render === "r2", JSON.stringify(soft));
});

test("comparing: only what the change did, and the line of it", async () => {
  const { use } = await setUp(); await use("render_song");
  assert.equal((await use("edit_song", { edits: [{ old_text: "pluck_bass  gain: -8db", new_text: "pluck_bass  gain: -14db" }] })).changed, true);
  assert.equal((await use("measure_song", { about: "loudness" })).outdated, true); assert.equal((await use("measure_song", { about: "faults" })).outdated, true);
  await use("render_song");
  const c = await use("compare_renders", { before: "r1" }), bass = c.rows.find((r: any) => r.channel === "Bass");
  assert.deepEqual([c.before, c.after, c.different_start, c.different_lines.length, c.different_lines[0].line], ["r1", "r2", undefined, 1, 5]); assert(Math.abs(bass.loudness_db + 6) < 0.1, JSON.stringify(c)); assert(!c.rows.some((r: any) => r.channel === "Lead"), JSON.stringify(c.rows));
  await use("render_song", { from_bar: 3, to_bar: 4 }); const d = await use("compare_renders", { before: "r2", after: "r3" }); assert.deepEqual([d.different_start, d.bars, d.different_lines], [undefined, "3-4", []]);
  await use("render_song", { from_bar: 4, to_bar: 4 }); const e = await use("compare_renders", { before: "r1", after: "r4", channel: "Bass" }); assert.equal(e.different_start, true); assert(e.rows.every((r: any) => r.masking || r.channel === "Bass"));
});

test("a voice: what stands out, every note, a change, and the answer after it", async () => {
  const song = (curve = "") => `title: "Sung"\ntempo: 120\ntrack Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" }  effects { Reverb.room { mix: 0.2 } } }\ntrack Keys { sound: SoraotoSynth.ep_keys }\nsection A 2 {\n  Vocal { @2 c4 e${curve} | g4 _ | }\n  Vocal.lyrics { "ら り る" }\n  Keys { [c3 e g]:4 | [c3 e g]:4 | }\n}\n`;
  const { use, counted } = await setUp({}, song()); await use("render_song", { before_effects: "Vocal" });
  const whole = await use("measure_song", { about: "vocal", channel: "vocal" }), notes = await use("measure_song", { about: "vocal", channel: "Vocal", by: "note" }), cents = notes.columns.indexOf("cents");
  assert.deepEqual([whole.channel, whole.sound, whole.notes, whole.pitch_measured, whole.smallest_reported.cents, notes.rows.length], ["Vocal", "before its effects", 3, 3, 40, 3], JSON.stringify(whole));
  assert.deepEqual(notes.rows.map((r: unknown[]) => r.slice(0, 5)), [[1, 1, "c4", "ら", 6], [1, 3, "e4", "り", 6], [2, 1, "g4", "る", 6]]); for (const r of notes.rows) assert(Math.abs(r[cents]) < 20, JSON.stringify(r));
  assert.equal((await use("measure_song", { about: "vocal", channel: "Vocal", by: "note", from_bar: 2 })).rows.length, 1); assert.equal((await use("measure_song", { about: "vocal", channel: "Vocal", by: "note", worst: 1 })).rows.length, 1);
  const chords = await use("measure_song", { about: "vocal", channel: "Keys" }); assert.deepEqual([chords.pitch_measured, chords.no_pitch], [0, { "notes overlap": 6 }]);
  for (const [input, why] of [[{}, /Channels: Vocal, Keys/], [{ channel: "master" }, /one voice/], [{ channel: "Vocal", by: "bar" }, /whole, note/], [{ channel: "Vocal", compare_to: "1" }, /compare_renders/]] as const) assert.match((await use("measure_song", { about: "vocal", ...input })).error, why);
  assert.match((await use("measure_song", { about: "loudness", by: "note" })).error, /by is one of/);
  await use("edit_song", { edits: [{ old_text: "c4 e |", new_text: "c4 e{ pitch_curve: curve { 1st 1st } } |" }] }); assert.equal((await use("measure_song", { about: "vocal", channel: "Vocal", by: "note" })).rows[0][4], "");
  await use("render_song", { before_effects: "Vocal" }); const now = await use("measure_song", { about: "vocal", channel: "Vocal", by: "note" }); assert(Math.abs(now.rows[1][cents]) < 20, JSON.stringify(now));
  const both = await use("compare_renders", { before: "r1", about: "vocal", channel: "Vocal" }); assert.deepEqual([both.before, both.after, both.notes, both.sound], ["r1", "r2", 3, "before its effects"]); assert.match((await use("compare_renders", { before: "r1", about: "x" })).error, /sound, vocal/);
  assert.equal(counted.renders, 2);
});

test("going back: at once after the agent, and never over what the user did", async () => {
  const { use, session } = await setUp(), text = () => session.document!.text, first = text(); await use("render_song");
  assert.equal((await use("restore_render", { render: "r1" })).restored, false);
  await use("edit_song", { edits: [{ old_text: "-8db }", new_text: "-14db }" }] }); assert.equal((await use("restore_render", { render: "r1" })).restored, true); assert.equal(text(), first); assert.equal(session.state.status.key, "said.agentRestored");
  session.undo(); await session.settle(); assert.match(text(), /-14db/); assert.equal((await use("restore_render", { render: "r1" })).restored, true);
  // The user writes, then the agent does. The text of the agent has the one of the user in it.
  session.document!.replace(first.replace("tempo: 120", "tempo: 121")); await use("edit_song", { edits: [{ old_text: "-8db }", new_text: "-13db }" }] });
  const no = await use("restore_render", { render: "r1" }); assert.equal(no.restored, false); assert.match(no.error, /user changed/); assert.deepEqual(no.different_lines.map((l: any) => l.line), [2, 5]); assert.match(text(), /121/);
  assert.equal((await use("restore_render", { render: "r1", overwrite: true })).restored, true); assert.equal(text(), first);
});

/** Renders wait here until they may go on. */
async function slow(more: Partial<Services> = {}) {
  const go: (() => void)[] = [], set = await setUp({ listening: async (made, what, hearer, signal) => { hearer.progress(0.42); await new Promise<void>((r) => { go.push(r); signal.addEventListener("abort", () => r()); }); await listening(made, what, hearer, signal); }, ...more });
  /** Waits until so many renders have begun. */
  const begun = async (n: number) => { for (let i = 0; go.length < n && i < 1000; i++) await soon(); assert.equal(go.length, n); };
  return { ...set, go, begun, status: (job?: string, wait_seconds?: number) => set.once("get_render_status", { job, wait_seconds }) };
}

test("a render is begun in one call and asked for in others, which begin nothing", async () => {
  const { once, status, renders, counted, go, begun } = await slow(), first = await once("render_song"); await begun(1);
  assert.deepEqual([first.state, first.percent, first.seconds], ["running", 0, 0]); assert.match(first.next, /get_render_status/);
  for (let i = 0; i < 5; i++) { const s = await status(first.job); assert.deepEqual([s.job, s.state, s.percent], [first.job, "running", 42]); }
  // The same again joins it, also from an agent that lost the answer. Who lost the number, too, leaves it out.
  assert.equal((await once("render_song")).job, first.job); assert.equal((await status()).job, first.job); assert.equal(go.length, 1);
  const waits = Date.now(); assert.equal((await status(first.job, 0.05)).state, "running"); assert(Date.now() - waits >= 45);
  const shares: (number | null)[] = [], off = renders.jobs.listen((s) => shares.push(s)), last = status(first.job, 8); go[0]();
  const out = await last; assert.deepEqual([out.job, out.state, out.render, out.bars], [first.job, "done", "r1", "1-4"]); assert.equal(shares.at(-1), null); off();
  // The answer stays, and the number of the render works everywhere.
  assert.deepEqual(await status(first.job), out); assert.equal((await once("measure_song", { about: "loudness" })).render, "r1");
  const again = await once("render_song"); assert.deepEqual([again.state, again.render, go.length, counted.renders], ["done", "r1", 1, 0]);
  assert.match((await status("j0000-1")).error, /no such job.*loaded anew/);
  const other = await setUp(); assert.match((await other.once("get_render_status")).error, /No render was begun/); assert.match((await other.once("cancel_render")).error, /No render was begun/);
});

test("a caller that gives up stops nothing", async () => {
  // This song is rendered each time, as nobody can know whether its plugins changed.
  const { once, status, renders, go, begun } = await slow({ world: () => null }), gone = new AbortController(), call = once("render_song", {}, gone.signal); gone.abort();
  const { job } = await call; await begun(1); gone.abort(); assert.equal((await status(job)).state, "running"); go[0]();
  for (let i = 0; !renders.jobs.get(job)!.end && i < 1000; i++) await soon();
  // Nobody has heard of the end, so the same call gives it. Once told, it renders anew.
  const out = await once("render_song"); assert.deepEqual([out.job, out.state, out.render, go.length], [job, "done", "r1", 1]);
  const next = await once("render_song"); assert.notEqual(next.job, job); await begun(2); go[1](); assert.equal((await status(next.job, 8)).render, "r2");
});

test("another render instead, and all ways to stop one", async () => {
  const { once, status, use, renders, session, files, go, begun } = await slow(), bar = (n: number) => ({ from_bar: n, to_bar: n });
  const one = await once("render_song", bar(1)); await begun(1); const two = await once("render_song", bar(2)); await begun(2);
  assert.deepEqual([(await status(one.job)).state, (await status(one.job)).reason], ["cancelled", "Another render was asked for."]); go[1](); assert.equal((await status(two.job, 8)).bars, "2"); assert.deepEqual(renders.all.map((k) => k.heard.range.from), [2]);
  const three = await once("render_song", bar(3)); await begun(3); const stopped = { job: three.job, state: "cancelled", reason: "The agent stopped it." };
  assert.deepEqual([await once("cancel_render", { job: three.job }), await status(three.job)], [stopped, stopped]); assert.equal(renders.jobs.now, null);
  assert.deepEqual([await once("cancel_render", { job: three.job }), await once("cancel_render", { job: two.job })], [{ job: three.job, state: "cancelled", note: "It was over before." }, { job: two.job, state: "done", note: "It was over before." }]);
  // What the user stops is told first, even to an agent that only calls again.
  const four = await once("render_song", bar(3)); assert.notEqual(four.job, three.job); await begun(4); renders.jobs.cancel("The user stopped it."); const told = await once("render_song", bar(3)); assert.deepEqual([told.job, told.reason], [four.job, "The user stopped it."]);
  // The song is edited meanwhile: the old text is rendered to its end.
  const five = await once("render_song", bar(3)); await begun(5); session.document!.replace(SONG.replace("tempo: 120", "tempo: 100")); await session.settle(); go[4](); assert.deepEqual([(await status(five.job, 8)).state, (await status(five.job)).outdated], ["done", true]);
  // A changed song is another render.
  const six = await once("render_song", bar(3)); await begun(6); await use("edit_song", { edits: [{ old_text: "tempo: 100", new_text: "tempo: 101" }] }); const seven = await once("render_song", bar(3)); assert.notEqual(seven.job, six.job); assert.equal((await status(six.job)).state, "cancelled"); await begun(7);
  // Sounds that are tried are jobs, too.
  const tries = await once("audition_sound", { sounds: ["SoraotoSynth.warm_pad", "SoraotoSynth.pluck_bass"] }); await begun(8); assert.equal((await status(seven.job)).state, "cancelled"); assert.deepEqual([(await status(tries.job)).state, (await status()).percent], ["running", 21]);
  go[7](); await begun(9); go[8](); assert.deepEqual((await status(tries.job, 8)).sounds.map((s: unknown[]) => s[0]), ["t1", "t2"]);
  // Another song ends it, and nothing of the last one stays.
  const last = await once("render_song"); await begun(10); assert(files.size > 0); await session.open(null); await soon();
  assert.deepEqual([renders.all.length, renders.jobs.now, files.size, (await status(last.job)).reason], [0, null, 0, "Another song was opened."]); assert.match((await status(two.job)).error, /another song opened/);
});

const SUNG = `title: "Sung"
tempo: 120
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" }  gain: -20db }
track Pad { sound: SoraotoSynth.warm_pad }
section A 2 {
  Vocal { @4 c4 e g a | f4:4 | }
  Vocal.lyrics { "さ い た ま ね" }
  Pad { @1 [c3 e3 g3 c4 e4] | [f3 a3 c4] | }
}
`;
test("the words of a voice under a loud track, and after the track is softer", async () => {
  const { use, session } = await setUp({}, SUNG); await use("render_song");
  const found = await use("measure_song", { about: "words", channel: "Vocal" }), notes = await use("measure_song", { about: "words", channel: "Vocal", by: "note" });
  assert.deepEqual([found.notes, found.revision, found.found["covered by the other tracks"], found.audible_percent.measured], [5, (await use("read_song")).revision, 5, 5]);
  assert.deepEqual([found.rows[0].found, found.rows[0].covered_by, found.rows[0].line], ["covered by the other tracks", "Pad", 6]); assert.equal(notes.rows.length, 5); assert(notes.rows.every((r: unknown[]) => r.length === notes.columns.length));
  assert.match((await use("measure_song", { about: "words" })).error, /Channels: Vocal/); assert.match((await use("measure_song", { about: "words", channel: "Vocal", compare_to: "1" })).error, /compare_renders/); assert.match((await use("measure_song", { about: "words", channel: "Vocal", by: "bar" })).error, /whole, note/);
  await use("edit_song", { edits: [{ old_text: "SoraotoSynth.warm_pad", new_text: "SoraotoSynth.warm_pad  gain: -30db" }] });
  const old = await use("measure_song", { about: "words", channel: "Vocal" }); assert.deepEqual([old.outdated, old.song_is_now, old.rows[0].line], [true, (await use("read_song")).revision, undefined]);
  await use("render_song"); const change = await use("compare_renders", { about: "words", before: "r1", channel: "Vocal" });
  assert.deepEqual([change.clearer, change.less_clear], [5, 0], JSON.stringify(change)); assert(change.audible_percent[1] > change.audible_percent[0] + 20); assert.equal(session.state.mode, "idle");
});

test("several topics at once: each has its own answer or its own failure", async () => {
  const { use, counted } = await setUp({}, SUNG);
  // The notes need no render.
  const early = await use("measure_song", { about: ["harmony", "loudness"] }); assert(Array.isArray(early.results.harmony.rows)); assert.deepEqual([early.failed, early.results.loudness.code], [["loudness"], "not_rendered"]);
  assert.equal((await use("measure_song", { about: ["balance", "loudness"] })).code, "not_rendered");
  await use("render_song"); const all = await use("measure_song", { about: ["vocal", "words", "balance", "masking", "faults", "harmony"], channel: "Vocal" });
  assert.deepEqual([all.state, all.render, all.bars, all.failed, Object.keys(all.results)], ["done", "r1", "1-2", undefined, ["vocal", "words", "balance", "masking", "faults", "harmony"]]); assert(all.results.words.rows.length > 0 && all.results.words.shortened);
  const alone = await use("measure_song", { about: "balance", channel: "Vocal" }); assert.deepEqual(all.results.balance.rows, alone.rows);
  const none = await use("measure_song", { about: ["vocal", "loudness"] }); assert.deepEqual([none.failed, none.results.vocal.code, none.results.loudness.rows.length], [["vocal"], "not_measurable", 1]);
  assert.deepEqual((await use("measure_song", { about: ["loudness"] })).rows, (await use("measure_song", { about: "loudness" })).rows);
  for (const about of [[], ["beauty"], ["loudness", "beauty"], ["loudness", "dynamics", "balance", "spectrum", "stereo", "effects", "masking"]]) assert.equal((await use("measure_song", { about })).code, "invalid_input"); assert.match((await use("measure_song", { about: ["vocal", "words"], from: 2 })).error, /one topic/);
  assert.equal(counted.renders, 1);
});

test("in a list, what was found is told of every topic, and nothing found is told apart from no room", async () => {
  const source = readFileSync(new URL("../public/songs/anime-starforge-opening.soraoto", import.meta.url), "utf8"), { use } = await setUp({}, source), about = ["phrases", "motifs", "tension", "arrangement", "melody", "structure"];
  const all = await use("measure_song", { about, section: "Hook" }); assert.equal(all.failed, undefined); assert.match(all.hint, /most remarkable/);
  for (const topic of about) {
    const short = all.results[topic], alone = await use("measure_song", { about: topic, section: "Hook", worst: 1000 }), [row] = short.rows;
    assert.equal(short.rows_in_all ?? short.rows.length, alone.rows.length + (alone.more ?? 0), topic); assert.equal(short.omitted, undefined, topic); assert(row, `${topic}: ${JSON.stringify(short)}`);
    // The first row is the most remarkable one, and what is left of it is what it says alone.
    if (short.shortened) for (const [k, v] of Object.entries(row)) typeof v === "string" && v.endsWith("…") ? assert((alone.rows[0][k] as string).startsWith(v.slice(0, -1))) : assert.deepEqual(v, alone.rows[0][k], `${topic}.${k}`);
  }
  assert(all.results.phrases.rows[0].from && all.results.phrases.rows[0].track && all.results.melody.rows[0].range);
  assert.deepEqual(await use("measure_song", { about, section: "Hook" }).then((x) => x.results), all.results);
  // Page by page, every row still comes once.
  const seen: string[] = []; for (let from: number | undefined = 1; from;) { const page: any = await use("measure_song", { about: "phrases", section: "Hook", from }); seen.push(...page.rows.map((x: any) => `${x.track} ${x.phrase}`)); from = page.next_from; } assert.equal(new Set(seen).size, seen.length); assert.equal(seen.length, all.results.phrases.rows_in_all);
  const compared = await use("measure_song", { about, section: "Hook", compare_to: "A" }); assert.match(compared.comparison.reference, / A/); assert(compared.results.melody.rows[0].current && compared.results.melody.rows[0].delta, JSON.stringify(compared.results.melody));
  for (const topic of about) if (topic !== "melody") assert.equal(compared.results[topic].compared, false, topic);
  const few = await setUp(); const none = await few.use("measure_song", { about: ["tension", "motifs", "harmony", "melody", "phrases", "structure"], channel: "Bass", section: "B" });
  for (const x of Object.values<any>(none.results)) assert(x.rows.length > 0 || (x.rows_in_all === 0 && (x.note || x.not_measured)), JSON.stringify(x)); assert.equal(none.results.motifs.rows_in_all, 0);
});

test("an answer is never longer than its room, and a row that finds none is still named", () => {
  const long = "x".repeat(300), rows = [{ track: "Lead", phrase: 1, from: "33:1", beats: 8, highest: "c6 at 45:3.5", ends_on: long, like: { phrase: 1, how: "same", percent: 100 }, line: 4 }, { track: long }, { track: "Bass" }];
  for (let room = 120; room < 900; room += 7) for (const out of [{ how: long, rows, more: 9 }, { rows: [{ track: "Lead", current: { range: "b4..c6", rest_percent: 1, highest: { note: "c6", bar: 45 }, lengths_in_beats: long }, delta: { rest_percentage_points: -4 } }] }, { channel: "Vocal", columns: ["bar", "beat", "cents"], rows: [[1, 2, ""], [3, 4, 5]], more: 80 }, { how: long, rows: [], not_measured: [long, long] }]) {
    const short = fitted(out, room, "phrases"); assert(JSON.stringify(short).length <= room, `${room} ${JSON.stringify(short)}`);
    assert.equal(short.rows_in_all ?? out.rows.length, out.rows.length + ((out as { more?: number }).more ?? 0)); assert((short.rows as unknown[]).length || short.omitted || (short.rows_in_all === 0 && short.not_measured), JSON.stringify(short));
  }
  assert.deepEqual(fitted({ rows, more: 9 }, 120, "phrases").rows, [{ track: "Lead", phrase: 1, from: "33:1", beats: 8 }]);
  assert.deepEqual(fitted({ rows: [{ track: long }, {}] }, 110, "phrases"), { rows: [], rows_in_all: 2, shortened: true, omitted: `${"x".repeat(39)}…` });
  assert.deepEqual(fitted({ rows: [], note: "Nothing found." }, 120, "motifs"), { rows: [], note: "Nothing found.", rows_in_all: 0 });
});

test("a difference is apart from what is there, has its own unit, and is not 0 where nothing was measured", async () => {
  const { use } = await setUp({}, `${SONG}section C 2 { chords { C | C | }  Lead { @4 c4 d e f | g4 c5 _ _ | } }\nsection D 1 { chords { C | }  Bass { @1 c2 | } }\n`), ask = (about: string, section: string, compare_to: string, more = {}) => use("measure_song", { about, section, compare_to, ...more });
  const m = await ask("melody", "C", "A", { channel: "Lead" }), [row] = m.rows, now = (await use("measure_song", { about: "melody", section: "C", channel: "Lead" })), then = (await use("measure_song", { about: "melody", section: "A", channel: "Lead" })).rows[0];
  assert.deepEqual([m.comparison, m.minus, now.comparison], [{ current: "5-6 C", reference: "1-2 A", delta: "current - reference" }, undefined, undefined]);
  const { track, ...values } = now.rows[0]; assert.deepEqual([track, row.current], ["Lead", values]); assert.equal(row.delta.semitones, values.semitones - then.semitones); assert.equal(row.delta.rest_percentage_points, values.rest_percent - then.rest_percent); assert(Object.values(row.delta).every((v) => typeof v === "number" || v === null)); assert.equal("rest_percent" in row.delta, false);
  // One of them has no notes: neither a difference nor 0.
  const gone = (await ask("melody", "C", "A", { channel: "Bass" })).rows[0], come = (await ask("melody", "A", "C", { channel: "Bass" })).rows[0];
  assert.deepEqual([gone.current, gone.delta, gone.reason, typeof gone.reference.range], [null, null, "no notes in the current bars", "string"]); assert.deepEqual([come.reference, come.delta, come.reason], [null, null, "no notes in the reference bars"]);
  // A line of one note has no steps, so there is nothing to subtract from.
  assert.equal((await ask("melody", "A", "D", { channel: "Bass" })).rows[0].delta.steps_percentage_points, null);
  assert.deepEqual([(await ask("phrases", "C", "A")).compared, (await ask("phrases", "C", "A")).comparison], [false, undefined]);
  await use("render_song"); const loud = await ask("loudness", "C", "A"), own = (await use("measure_song", { about: "loudness", section: "C" })).rows[0]; assert.deepEqual(loud.rows[0].current, own); assert.deepEqual(Object.keys(loud.rows[0].delta), ["lu", "loudest_3s_lu", "range_lu", "true_peak_db"]);
  assert("share_percentage_points" in (await ask("balance", "C", "A")).rows[0].delta); assert.equal((await ask("masking", "C", "A")).compared, false);
  assert.match((await ask("loudness", "C", "X")).error, /No such section/);
});

test("what a render did is told, and is what happened", async () => {
  const { use, once, counted, renders, session } = await setUp(), first = await use("render_song"), fresh = { kind: "new_render", why: "none_kept", instrument_cache: "unknown" };
  assert.deepEqual([first.processing, (await once("get_render_status", { job: first.job })).processing, counted.renders], [fresh, fresh, 1]);
  const kept = await use("render_song"); assert.notEqual(kept.job, first.job); assert.deepEqual([kept.render, kept.processing, counted.renders], ["r1", { kind: "kept_render", made_by_job: first.job }, 1]); assert.deepEqual((await once("get_render_status", { job: kept.job })).processing, kept.processing);
  const again = await use("render_song", { again: true }); assert.deepEqual([again.render, again.processing, counted.renders], ["r2", { kind: "new_render", why: "asked_again", same_request_as: "r1", instrument_cache: "unknown" }, 2]);
  assert.equal((await use("render_song")).processing.made_by_job, again.job);
  // Another range, another effect or another text is another request.
  for (const input of [{ from_bar: 1, to_bar: 2 }, { each_effect: "Lead" }, { before_effects: "Lead" }, { edits: [{ old_text: "tempo: 120", new_text: "tempo: 121" }] }]) assert.deepEqual((await use("render_song", input)).processing, fresh, JSON.stringify(input));
  await renders.free(); const back = await use("render_song"); assert.deepEqual([back.processing.why, back.processing.same_request_as], ["sound_dropped", "r2"]);
  session.document!.replace(SONG.replace("tempo: 120", "tempo: 119")); await session.settle(); assert.deepEqual((await use("render_song")).processing, fresh);
  // Nobody can know whether the plugins of a sound server changed.
  const served = await setUp({ world: () => null, unsteady: async (made) => [made.sources[0].module] }), one = await served.use("render_song"), two = await served.use("render_song");
  assert.deepEqual([one.processing.why, one.processing.same_request_as, two.render, two.processing.why, two.processing.same_request_as, served.counted.renders], ["sound_server", undefined, "r2", "sound_server", "r1", 2]); assert.match(two.may_vary, /Lead/);
  assert.equal((await use("audition_sound", { sounds: ["SoraotoSynth.warm_pad"] })).processing, undefined);
});

test("a call that joins a job says so", async () => {
  const { once, status, go, begun, renders } = await slow({ world: () => null }), first = await once("render_song"); await begun(1); assert.equal(first.processing.kind, "new_render");
  const same = await once("render_song"); assert.deepEqual([same.job, same.state, same.processing, go.length], [first.job, "running", { kind: "running_job" }, 1]); assert.equal((await status(first.job)).processing.kind, "new_render");
  go[0](); for (let i = 0; !renders.jobs.get(first.job)!.end && i < 1000; i++) await soon();
  // Nobody has heard of its end.
  const over = await once("render_song"); assert.deepEqual([over.job, over.render, over.processing, go.length], [first.job, "r1", { kind: "finished_job" }, 1]);
  assert.deepEqual((await once("render_song")).processing.same_request_as, "r1");
});

test("a long analysis is a job that goes on beside a render, and can be stopped", async (t) => {
  const { use, once, hands, studio } = await setUp({}, SUNG); await use("render_song");
  const voice = hands.voice; let free!: () => void; const wait = new Promise<void>((r) => { free = r; }); hands.voice = async (...a) => { await wait; return voice(...a); };
  const input = { about: ["vocal", "balance"], channel: "Vocal" };
  /** The answer that comes when the first call has waited as long as it may. */
  const begun = async () => { t.mock.timers.enable({ apis: ["setTimeout"] }); const asked = once("measure_song", input); for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); t.mock.timers.tick(8000); const out = await asked; t.mock.timers.reset(); return out; };
  const first = await begun(); assert.deepEqual([first.state, first.percent, first.results], ["running", 0, undefined]); assert.equal((await once("get_render_status", { job: first.job })).state, "running");
  const stopped = await once("cancel_render", { job: first.job }); assert.deepEqual([stopped.state, stopped.reason], ["cancelled", "The agent stopped it."]);
  const second = await begun(); assert.notEqual(second.job, first.job); assert.equal((await begun()).job, second.job, "the same question is the same job");
  free(); const over = await followed(once, "get_render_status", { job: second.job }); assert.deepEqual([over.state, over.render, over.results.vocal.notes], ["done", "r1", 5]);
  assert.equal((await once("cancel_render", { job: second.job })).note, "It was over before.");
  assert.equal((await use("get_render_status")).render, "r1"); await studio.addSong(SONG); assert.equal((await once("get_render_status", { job: second.job })).code, "job_lost");
});

test("from what a sound is good for to a song that has it", async () => {
  const { use } = await setUp({}, `title: "Rock"
tempo: 120
track Rhythm { sound: SoraotoSynth.warm_pad }
section A 1 { Rhythm { @4 [e2 b e3] [e2 b e3] [g2 d3 g] [a2 e3 a] | } }
`);
  const { found } = await use("list_sounds", { traits: { family: "guitar", role: "rhythm", genre: "rock", notes: "e2-a3" } }), sounds = found.map((l: string) => /^preset (\S+):/.exec(l)![1]); assert.equal(sounds.length, 3);
  const tried = await use("audition_sound", { sounds, track: "Rhythm", from_bar: 1, to_bar: 1 }); assert.equal(tried.sounds.length, 3, JSON.stringify(tried)); assert(tried.columns.includes("lufs"));
  await use("render_song"); assert.equal((await use("edit_song", { edits: [{ old_text: "SoraotoSynth.warm_pad", new_text: sounds[0] }] })).ok, true);
  await use("render_song"); const change = await use("compare_renders", { before: "r1", channel: "Rhythm" }); assert.equal(change.after, "r2"); assert((await use("read_song", { track: "Rhythm", part: "sound" })).pieces[0].text.includes(sounds[0]));
});

test("a render does not touch what the user plays", async () => {
  const { use, session } = await setUp(), state = session.state as { mode: string };
  state.mode = "playing"; assert.match((await use("render_song")).error, /playing/); assert.match((await use("audition_sound", { sounds: ["SoraotoSynth"] })).error, /playing/);
  state.mode = "exporting"; assert.match((await use("render_song")).error, /busy/); state.mode = "idle"; assert.equal((await use("render_song")).render, "r1");
});

test("a plugin that fails gives no number", async () => {
  const { use, renders, files } = await setUp({ listening: async () => { throw new Error("SoraotoSynth failed while rendering"); } }), out = await use("render_song");
  assert.deepEqual([out, renders.all.length, files.size], [{ job: out.job, state: "failed", error: "SoraotoSynth failed while rendering", code: "render_failed", retry: true, next: out.next }, 0, 0]);
  // Its end was told, so the next call tries again.
  assert.notEqual((await use("render_song")).job, out.job);
});

test("how many are kept, and how little room there is", async () => {
  const { use, renders, files, full } = await setUp(); let bars = 0;
  await use("render_song"); for (const [a, b] of [[1, 1], [2, 2], [3, 3], [4, 4], [1, 2], [2, 3], [3, 4], [1, 3]]) { assert.equal((await use("render_song", { from_bar: a, to_bar: b })).render, `r${++bars + 1}`); }
  assert.deepEqual(renders.all.map((k) => [k.id, !!k.sound]), [["r2", false], ["r3", false], ["r4", false], ["r5", false], ["r6", true], ["r7", true], ["r8", true], ["r9", true]]);
  assert(new Set([...files.keys()].map((f) => f.split("/")[2])).size === 4); assert.match((await use("listen_to_song", { render: "r2", from_bar: 1, to_bar: 1 })).error, /render_song again/); assert.equal((await use("measure_song", { render: "r2", about: "loudness" })).rows.length, 1);
  assert.equal(await renders.free(), true); assert.deepEqual([files.size, await renders.free()], [0, false]);
  // The same bars again: their sound is gone, so they are made again.
  assert.equal((await use("render_song", { from_bar: 1, to_bar: 3 })).render, "r10");
  full.now = true; const out = await use("render_song", { from_bar: 1, to_bar: 2 }); assert.match(out.sound_not_kept, /no room/); assert(out.lufs < 0); assert.equal(typeof (await use("measure_song", { about: "spectrum" })).stands_out, "string"); assert.equal((await use("render_song", { from_bar: 1, to_bar: 2 })).render, out.render);
  const small = await setUp({ room: async () => 1000 }), s = await small.use("render_song"); assert.match(s.sound_not_kept, /too little room/); assert.equal(small.files.size, 0);
});

test("a song that finds no room is saved once the sound of the renders is gone", async () => {
  const { use, studio, session, renders, files } = await setUp(), write = studio.library.write.bind(studio.library); await use("render_song"); assert(files.size > 0);
  studio.makeRoom = () => renders.free(); studio.library.write = (async (...a: Parameters<typeof write>) => { if (files.size) throw new Error("QuotaExceededError"); return write(...a); }) as typeof write;
  await use("edit_song", { edits: [{ old_text: "tempo: 120", new_text: "tempo: 121" }] }); await studio.flush();
  assert.deepEqual([studio.desk.saved, files.size, studio.library.song(studio.desk.song!.id)!.text === session.document!.text], ["kept", 0, true]);
  studio.library.write = async () => { throw new Error("full"); }; await use("edit_song", { edits: [{ old_text: "tempo: 121", new_text: "tempo: 122" }] }); await studio.flush(); assert.equal(studio.desk.saved, "failed");
});

test("a sound that may differ each time is never taken for the same", async () => {
  const { use, counted } = await setUp({ world: () => null, missing: async () => ["Lead.sound: voice.bin"] });
  const a = await use("render_song"), b = await use("render_song"); assert.deepEqual([a.render, b.render, counted.renders, a.missing_files], ["r1", "r2", 2, "Lead.sound: voice.bin"]);
});

const CHAIN = `tempo: 120
track Lead { sound: SoraotoSynth.mono_lead  gain: -8db  effects { Gain { gain: -6db } EQ { band1_enabled: true band1_type: high_shelf band1_frequency: 2khz band1_gain: 9db } Compressor { threshold: -40db ratio: 8 attack: 1ms release: 50ms } }  duck { Drums.Kick: -9db } }
track Drums { sound: SoraotoDrums.pop  effects { Gain { gain: 3db } } }
section A 2 { Lead { c5:1 d e:2 | f5:4 | } Drums { @4 Kick: x.x. | x.x. | } }`;
test("each effect of a channel by itself: heard, in its order, with its line, and together as much as the whole chain", async () => {
  const { use, renders, counted, files } = await setUp({}, CHAIN), plain = await use("render_song"), kept = files.size;
  assert.equal((await use("measure_song", { about: "effects", by: "effect" })).code, "not_rendered"); assert.match((await use("measure_song", { about: "loudness", by: "effect" })).error, /by is one of/);
  const r = await use("render_song", { each_effect: "Lead" }); assert.deepEqual([r.render, r.each_effect, r.lufs, counted.renders], ["r2", "Lead", plain.lufs, 2]);
  const m = await use("measure_song", { about: "effects", by: "effect" }); if (m.next_from) m.rows.push(...(await use("measure_song", { about: "effects", by: "effect", from: m.next_from })).rows);
  const whole = (await use("measure_song", { about: "effects", channel: "Lead" })).rows[0], [gain, eq, squeeze, duck] = m.rows;
  assert.deepEqual([m.channel, m.rows.map((x: any) => [x.effect, x.name, x.line])], ["Lead", [[1, "Gain", 3], [2, "EQ", 3], [3, "Compressor", 3], [4, "duck by Drums.Kick", 3]]]);
  assert.deepEqual([gain.loudness_db, gain.crest_db, gain.gain_db, Object.values(gain.bands)], [-6, 0, { usual: -6, least: -6, most: -6 }, [-6, -6, -6, -6]]);
  assert(Object.keys(eq.bands).every((hz) => parseInt(hz) > 2000) && Object.values(eq.bands).every((v) => Number(v) > 6 && Number(v) <= 9.1), JSON.stringify(eq));
  assert(squeeze.gain_db.least < squeeze.gain_db.most - 0.5, JSON.stringify(squeeze)); assert(duck.gain_db.least < -6 && duck.gain_db.most > -1, JSON.stringify(duck));
  assert(Math.abs(m.rows.reduce((s: number, x: any) => s + x.loudness_db, 0) - whole.loudness_db) <= 0.3, `${JSON.stringify(m.rows)} ${whole.loudness_db}`);
  // Only numbers are kept between the effects, and only of that channel.
  assert.equal(files.size, kept * 2); assert.match((await use("measure_song", { about: "effects", by: "effect", channel: "Drums" })).next, /each_effect: Drums/); assert.equal(renders.get("r2")!.heard.channels.filter((c) => c.tables.steps).length, 1);
  assert.equal((await use("render_song", { each_effect: "X" })).code, "not_found"); assert.equal((await use("render_song", { each_effect: "Lead" })).render, "r2");
  const bare = await setUp(); assert.equal((await bare.use("render_song", { each_effect: "Bass" })).code, "not_measurable");
});
test("the same song again: no difference where the sound is steady, and the difference by itself where it is not", async () => {
  const { use, counted } = await setUp(); await use("render_song"); const b = await use("render_song", { again: true });
  assert.deepEqual([b.render, b.may_vary, counted.renders], ["r2", undefined, 2]); assert.equal((await use("render_song")).render, "r2");
  const same = await use("compare_renders", { before: "r1" }); assert.deepEqual([same.same_song, same.rows, same.different_lines, same.plugins_or_files], [true, [], [], undefined]); assert.match(same.note, /Nothing differs/);
  await use("edit_song", { edits: [{ old_text: "c5 d e:2", new_text: "c5 d g:2" }] }); await use("render_song");
  const changed = await use("compare_renders", { before: "r2" }); assert.deepEqual([changed.same_song, changed.differs_by_itself], [undefined, "not by 0.1 dB"]); assert(changed.rows.length > 0);
  // An instrument that is louder at each render, as a singer of a sound server may be.
  let turn = 0;
  const moody = await setUp({ world: () => null, unsteady: async (made) => [made.sources[0].module], listening: (made, what, hearer, signal) => { const by = 10 ** (-turn++ / 20), at = what.taps.findIndex((t) => t.name === "Lead" && t.tap === "post_fader"); return listening(made, what, { ...hearer, block: (part, l, r) => hearer.block(part, ...(part === at ? [l.map((x) => x * by), r.map((x) => x * by)] : [l, r]) as [typeof l, typeof r]) }, signal); } });
  const one = await moody.use("render_song"); assert.match(one.may_vary, /^Lead: SoraotoSynth/); await moody.use("render_song"); const twice = await moody.use("compare_renders", { before: "r1" });
  assert.deepEqual([twice.same_song, twice.rows[0].channel, twice.rows[0].loudness_db], [true, "Lead", -1]); assert.match(twice.plugins_or_files, /sound server/); assert.match(twice.may_vary, /Lead/);
  await moody.use("edit_song", { edits: [{ old_text: "c2 g2", new_text: "c2 e2" }] }); await moody.use("render_song"); const after = await moody.use("compare_renders", { before: "r2" });
  assert.deepEqual([after.differs_by_itself[0].channel, after.differs_by_itself[0].loudness_db], ["Lead", -1]);
});

test("trying sounds: in a phrase and in a track, side by side, without a change", async () => {
  const { use, session, renders } = await setUp(), before = session.document!.text;
  const out = await use("audition_sound", { sounds: ["SoraotoSynth.warm_pad", "SoraotoSynth.pluck_bass", "SoraotoSynth.nothing", "SoraotoSynth.mono_lead { portamento: 25ms }"] });
  assert.deepEqual([out.phrase, out.sounds.map((s: any) => s[0]), out.not_tried.map((s: any) => s.sound)], ["middle", ["t1", "t2", "t3"], ["SoraotoSynth.nothing"]], JSON.stringify(out));
  const at = (name: string) => out.sounds.map((s: any) => s[out.columns.indexOf(name)]); assert(at("attack_ms")[0] > at("attack_ms")[1], JSON.stringify(out)); assert(at("lufs").every((x: number) => x < 0 && x > -60));
  const heard = JSON.parse((await use("listen_to_song", { render: "t2" })).content[0].text); assert.equal(heard.sound, "SoraotoSynth.pluck_bass");
  const eight = await use("audition_sound", { sounds: ["warm_pad", "pluck_bass", "mono_lead", "concert_grand", "bright_pluck", "ep_keys", "picked_bass", "warm_pad"].map((p) => `SoraotoSynth.${p}`), track: "Bass", from_bar: 1, to_bar: 2 });
  assert.deepEqual([eight.track, eight.bars, eight.sounds.length, eight.not_tried], ["Bass", "1-2", 8, undefined]);
  const drums = await use("audition_sound", { sounds: ["SoraotoDrums.pop"], phrase: "drums" }); assert.equal(drums.sounds.length, 1);
  assert.equal(session.document!.text, before); assert.equal((await use("measure_song", { about: "loudness" })).error, `There is no such render. Kept: ${renders.all.map((k) => k.id).join(", ")}`);
  assert.equal((await use("measure_song", { render: "t1", about: "spectrum" })).rows.length, 1);
});

test("trying a sound in a track leaves out the curves that only the old one can use", async () => {
  const { use, session } = await setUp({}, SONG.replace("section A 2 {", "section A 2 { Lead.sound.filter_cutoff { 1khz -> 2khz | }")), before = session.document!.text;
  assert.match(before, /Lead\.sound\.filter_cutoff/);
  const out = await use("audition_sound", { sounds: ["SoraotoDrums.pop"], track: "Lead", from_bar: 1, to_bar: 2 });
  assert.ok(!/filter_cutoff/.test(JSON.stringify(out)), JSON.stringify(out));
  assert.equal(session.document!.text, before);
});

test("the sound comes in long pieces, from any sample on, and waits for who is slow", async () => {
  const made = await compileSong(SONG), run = async (what: { begin: number; from: number; to?: number; after?: number; marks: number[] }, slow = false) => {
    const parts: Float32Array[][] = [[], []], sizes: number[] = []; let at = { marks: [] as number[], frames: 0 }, going = 0, most = 0;
    await listening(made, { ...what, taps: [{ name: "Lead", tap: "pre_effects" }] }, { begin(x) { at = x; }, progress() {}, block(part, l) { parts[part].push(l); if (part) sizes.push(l.length); if (slow) { most = Math.max(most, ++going); return new Promise((r) => setTimeout(() => { going--; r(); }, 5)); } } }, new AbortController().signal);
    const [lead, master] = parts.map((p) => { const x = new Float32Array(p.reduce((n, y) => n + y.length, 0)); let i = 0; for (const y of p) { x.set(y, i); i += y.length; } return x; });
    return { ...at, lead, master, sizes, most };
  };
  const all = await run({ begin: 0, from: 0, marks: [0, 4] }), slow = await run({ begin: 0, from: 0, marks: [] }, true), late = await run({ begin: 0, from: 1.0007, to: 9.0003, marks: [1.0007] });
  assert.deepEqual([all.marks, all.frames, all.master.length, all.sizes[0]], [[0, 96000], 10 * 48000, 10 * 48000, 65536]);
  // Both taps of one piece at once, and never the next piece before.
  assert.equal(slow.most, 2); assert.deepEqual(slow.master, all.master); assert.deepEqual(slow.lead, all.lead);
  const first = Math.round(1.0007 * 24000); assert.equal(late.master.length, late.frames); assert.deepEqual(late.master, all.master.slice(first, first + late.frames)); assert.deepEqual(late.lead, all.lead.slice(first, first + late.frames));
});

const LOUD = [{ old_text: "SoraotoSynth.pluck_bass  gain: -8db", new_text: "SoraotoSynth.pluck_bass  gain: -2db" }];
test("a candidate is rendered, measured and compared while the song stays, then taken over in one step", async () => {
  const { use, once, session, studio, renders, counted } = await setUp(), text = () => session.document!.text, first = text();
  await use("render_song"); await studio.flush();
  const { revision } = await use("read_song"), kept = JSON.stringify(studio.library.shelf.songs), can = [session.state.canUndo, session.state.canRedo];
  const c = await use("render_song", { edits: LOUD, revision });
  assert.deepEqual([c.render, c.candidate, c.outdated, c.draft], ["r2", true, undefined, undefined]); assert.notEqual(c.revision, revision);
  const changed = await use("compare_renders", { before: "r1", after: "r2" }), measured = await use("measure_song", { about: ["balance", "harmony"], render: "r2" }), listened = await use("listen_to_song", { render: "r2", from_bar: 1, to_bar: 1 });
  assert.deepEqual([changed.candidate, changed.rows[0].channel, changed.different_lines.map((l: any) => l.line)], [true, "Bass", [5]]); assert.deepEqual([measured.candidate, measured.failed], [true, undefined]); assert.equal(listened.content[1].type, "audio");
  await studio.flush();
  assert.equal(text(), first); assert.equal(JSON.stringify(studio.library.shelf.songs), kept); assert.deepEqual([session.state.canUndo, session.state.canRedo], can); assert.equal((await use("measure_song", { about: "loudness", render: "r1" })).outdated, undefined);
  // Taken over: the render is that of the song now, so the song is not rendered again.
  assert.equal((await use("restore_render", { render: "r2" })).revision, c.revision); assert.match(text(), /-2db/); assert.equal(session.state.status.key, "said.agentEdited");
  assert.deepEqual([renders.get("r2")!.base, (await use("render_song")).render, counted.renders], [undefined, "r2", 2]); assert.equal((await use("measure_song", { about: "loudness" })).candidate, undefined);
  session.undo(); await session.settle(); assert.equal(text(), first); await once("render_song");
});
test("a candidate is refused when the song has changed since then, or when it has mistakes", async () => {
  const { use, session, counted } = await setUp(), text = () => session.document!.text;
  const some = await use("render_song", { edits: LOUD, from_bar: 3, to_bar: 3 }); assert.deepEqual([some.bars, some.candidate, some.draft], ["3", true, true]);
  await session.edit((s) => [{ from: s.indexOf("120"), to: s.indexOf("120") + 3, text: "121" }]); const mine = text();
  assert.equal((await use("measure_song", { about: "loudness" })).outdated, true);
  const no = await use("restore_render", { render: "r1" }); assert.deepEqual([no.restored, no.code], [false, "conflict"]); assert.equal(text(), mine);
  // A change of the agent counts as one, too: the candidate does not have it.
  const again = await use("render_song", { edits: LOUD }); await use("edit_song", { edits: [{ old_text: "121", new_text: "122" }] }); assert.equal((await use("restore_render", { render: again.render })).code, "conflict"); assert.match(text(), /122/);
  const { renders } = counted, wrong = await use("render_song", { edits: [{ old_text: "c5 d e:2", new_text: "c5 d e:9" }] }); assert.deepEqual([wrong.code, wrong.errors.length > 0], ["song_has_mistakes", true]); assert.equal((await use("render_song", { edits: LOUD, revision: "v0" })).code, "conflict"); assert.equal(counted.renders, renders);
});
test("from a first text to the whole song: check, judge a candidate, mend it, save it, change it and render all", async () => {
  const { use, session, studio, counted } = await setUp({}, "");
  assert.equal((await use("check_song", { text: SONG.replace("c5:4", "c5:5") })).ok, false); assert.equal((await use("check_song", { text: SONG })).ok, true);
  const a = await use("render_song", { text: SONG }); assert.deepEqual([a.render, a.candidate, a.bars], ["r1", true, "1-4"]); assert.equal(session.document, null); assert.equal(studio.library.shelf.songs.length, 0);
  const better = SONG.replace("sound: SoraotoSynth.pluck_bass  gain: -8db", "sound: SoraotoSynth.pluck_bass  gain: -5db"), b = await use("render_song", { text: better }), out = await use("compare_renders", { before: "r1", after: b.render }); assert(out.rows.length, JSON.stringify(out));
  assert.equal((await use("measure_song", { about: ["loudness", "melody"], render: b.render })).failed, undefined); assert.match((await use("restore_render", { render: b.render })).error, /No song is open/);
  assert.equal((await use("create_song", { text: better })).created, true); assert.equal((await use("measure_song", { about: "loudness" })).code, "not_rendered");
  await use("render_song"); const c = await use("render_song", { edits: [{ old_text: "SoraotoSynth.mono_lead", new_text: "SoraotoSynth.soft_lead" }] }); await use("compare_renders", { before: "r1", after: c.render, channel: "Lead" });
  assert.equal((await use("restore_render", { render: c.render })).restored, true); const all = await use("render_song"); assert.deepEqual([all.render, all.candidate, all.bars, counted.renders], [c.render, undefined, "1-4", 4]);
});

const WORDS = `title: "Words"
tempo: 120
track Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" } }
track Bass { sound: SoraotoSynth.pluck_bass }
section A 2 {
  Vocal { @4 c4 d e f | g4:4 | }
  Vocal.lyrics { "は{わ} 愛 さ _ | ら" }
  Bass { @4 c2 c c c | c2:4 | }
}
`;
/** What a renderer could tell of `WORDS`. A beat lasts 500 ms. */
const told = (late = 0, first = "w"): SungPhrase[] => {
  const p = (note: number, index: number, phoneme: string, start: number, end: number, baseStart = start, baseEnd = end) => ({ note, index, phoneme, start, end, baseStart, baseEnd, last: false });
  return [{ track: "Vocal", state: "ready", from: -0.1, to: 4, peaks: null, notes: [60, 62, 64, 65].map((pitch, beat) => ({ beat, pitch, offsets: [] })), phonemes: [p(0, 0, first, -0.1, 0), p(0, 1, "a", 0, 1), { ...p(1, 0, "愛", 1, 2), unread: true }, p(2, 0, "s", 1.8 + late, 2 + late, 1.8, 2), p(2, 1, "a", 2 + late, 3, 2), p(3, 0, "a", 3, 4)] }, { track: "Vocal", state: "failed", from: 4, to: 8, peaks: null, notes: [{ beat: 4, pitch: 67, offsets: [] }], phonemes: [] }];
};
test("phonemes: what the voice said at each note, what it could not read, and what changed", async () => {
  let phrases = told();
  const { use } = await setUp({ listening: async (made, what, hearer, signal) => { await listening(made, what, hearer, signal); hearer.sung!(phrases); } }, WORDS);
  assert.match((await use("measure_song", { about: "phonemes", channel: "Vocal" })).error ?? "", /./, "nothing is rendered yet");
  await use("render_song");
  const all = await use("measure_song", { about: "phonemes", channel: "Vocal", by: "note" }), short = await use("measure_song", { about: "phonemes", channel: "vocal" });
  assert.deepEqual(all.columns, ["bar", "beat", "note", "words", "reading", "line", "phonemes"]);
  assert.deepEqual(all.rows, [[1, 1, "c4", "は", "わ", 6, "w -50..0, a 0..500"], [1, 2, "d4", "愛", "愛", 6, "not read, silent"], [1, 3, "e4", "さ", "さ", 6, "s -100..0, a 0..500"], [1, 4, "f4", "", "", 6, "a 0..500"], [2, 1, "g4", "ら", "ら", 6, "not rendered"]]);
  assert.deepEqual([short.notes, short.with_phonemes, short.not_read, short.moved, short.rows], [5, 3, 1, 0, [{ found: "not read, silent", bar: 1, beat: 2, note: "d4", words: "愛", line: 6 }]]);
  assert.equal((await use("measure_song", { about: "phonemes", channel: "Vocal", by: "note", from_bar: 2 })).rows.length, 1);
  const many = await use("measure_song", { about: ["phonemes", "melody"], channel: "Vocal" });
  assert.equal(many.results.phonemes.not_read, 1, JSON.stringify(many));
  for (const channel of [undefined, "Bass", "master"]) assert.match(JSON.stringify(await use("measure_song", { about: "phonemes", channel })), /Channels: Vocal.*not_measurable/);
  phrases = told(0.1, "h");
  const r2 = await use("render_song", { again: true }), changed = await use("compare_renders", { about: "phonemes", before: "r1", after: r2.render, channel: "Vocal" });
  assert.equal(r2.render, "r2");
  assert.deepEqual([changed.other_phonemes, changed.other_places, changed.rows.map((x: any) => [x.changed, x.beat, x.phonemes])], [1, 1, [["phonemes", 1, ["w -50..0, a 0..500", "h -50..0, a 0..500"]], ["places", 3, ["s -100..0, a 0..500", "s -50..50 [-100..0], a 50..500 [0..500]"]]]], JSON.stringify(changed));
  await use("render_song", { again: true });
  assert.match((await use("compare_renders", { about: "phonemes", before: "r2", channel: "Vocal" })).note, /same/);
});
test("phonemes: a voice that tells none is refused with what helps instead", async () => {
  const { use } = await setUp({}, WORDS);
  await use("render_song");
  assert.match(JSON.stringify(await use("measure_song", { about: "phonemes", channel: "Vocal" })), /No instrument of this song tells its phonemes.*words/);
});
