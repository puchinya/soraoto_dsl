// The tools that render, measure, compare and restore, with the real engine and files in memory. Plays nothing.
import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog, compileSong } from "../scripts/songs.ts";
import { agentTools } from "../src/core/agent.ts";
import { LIMIT } from "../src/core/answers.ts";
import { memoryDatabase } from "../src/core/database.ts";
import type { Services } from "../src/core/evaluate/renders.ts";
import { Library } from "../src/core/library.ts";
import { type Services as SessionServices, Session } from "../src/core/session.ts";
import { Studio } from "../src/core/studio.ts";
import { listening, rendersFor } from "./renders.ts";

const SONG = `title: "Four"
tempo: 120
key: C.major
track Lead { sound: SuperSynth.mono_lead  gain: -8db  effects { Reverb.room { mix: 0.2 } } }
track Bass { sound: SuperSynth.pluck_bass  gain: -8db }
section A 2 { chords { C | F | }  Lead { @4 c5 d e:2 | f5:4 | }  Bass { @2 c2 g2 | f2 c2 | } }
section B 2 { chords { G | C | }  Lead { @4 g5:2 e | c5:4 | }  Bass { @2 g2 d2 | c2 _ | } }
`;
async function setUp(more: Partial<Services> = {}, source = SONG) {
  const session: Session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} } as unknown as SessionServices);
  const library = new Library(memoryDatabase()), studio: Studio = new Studio(session, library, { read: async () => JSON.stringify({ songs: [] }) });
  await studio.start();
  const { hands, writers, renders, asks, ...rest } = rendersFor({ studio, compile: compileSong }, more);
  const tools = agentTools({ studio, renders, asks, hands, writers, plugins: { known: async () => Object.entries(catalog).map(([name, entry]) => ({ name, entry, external: false })), check: async () => ({ errors: [], unchecked: [] }) } as never, compile: compileSong, skill: async () => "", maySound: () => true, shown() {} });
  const use = async (name: string, input: object = {}, signal?: AbortSignal): Promise<any> => { const out = await tools.find((t) => t.name === name)!.run(input as never, signal) as any; const said = out.content ? out.content[0].text : JSON.stringify(out); assert(said.length <= LIMIT, `${name}: ${said.length} ${said}`); return out; };
  if (source) await studio.addSong(source);
  return { use, session, studio, renders, ...rest };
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
  assert.equal((await use("measure_song", { about: "loudness", section: "B", compare_to: "A" })).minus, "1-2"); assert.equal((await use("measure_song", { about: "loudness", section: "B", compare_to: "1-1" })).minus, "1");
  assert.equal(counted.renders, 1); assert.equal(renders.all.length, 1);
});

test("the notes need no render, and a wrong question is explained", async () => {
  const { use, counted } = await setUp();
  for (const about of ["notes", "harmony", "melody", "rhythm", "structure"]) assert.equal((await use("measure_song", { about })).error, undefined, about);
  assert.equal((await use("read_notes", { section: "A" })).rows[1].notes.startsWith("1 c5:1 v"), true); assert.equal((await use("read_notes", { from_bar: 3 })).bars, "3");
  for (const [name, input, why] of [
    ["measure_song", { about: "loudness" }, /render_song first/], ["measure_song", { about: "beauty" }, /Topics/], ["measure_song", { about: "notes", channel: "X" }, /Tracks: Lead/], ["measure_song", { about: "notes", from_bar: 9 }, /1 to 4/],
    ["listen_to_song", { from_bar: 1, to_bar: 1 }, /render_song first/], ["read_notes", {}, /Sections: A, B/], ["read_notes", { section: "A", tracks: ["X"] }, /No track X/], ["compare_renders", { before: "r1" }, /render_song first/], ["restore_render", { render: "r1" }, /render_song first/],
    ["render_song", { from_bar: 3, to_bar: 9 }, /1 to 4/], ["render_song", { before_effects: "X" }, /Channels: /], ["audition_sound", { sounds: [] }, /1 to 8/], ["audition_sound", { sounds: ["SuperSynth"], track: "Lead" }, /from_bar/],
  ] as const) assert.match((await use(name, input)).error, why, name);
  assert.equal(counted.renders, 0);
  const none = await setUp({}, ""); for (const name of ["render_song", "measure_song", "listen_to_song", "compare_renders", "restore_render", "read_notes", "audition_sound"]) assert.match((await none.use(name, { about: "notes", sounds: ["SuperSynth"], render: "r1", before: "r1" })).error, /No song is open/);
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
  await use("edit_song", { edits: [{ old_text: "Lead { sound: SuperSynth.mono_lead  gain: -8db", new_text: "Lead { sound: SuperSynth.mono_lead  gain: -14db" }] }); await use("render_song");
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
  const song = (curve = "") => `title: "Sung"\ntempo: 120\ntrack Vocal { sound: SuperSynth.vocal_ah  performance: vocal { language: "ja-JP" }  effects { Reverb.room { mix: 0.2 } } }\ntrack Keys { sound: SuperSynth.ep_keys }\nsection A 2 {\n  Vocal { @2 c4 e${curve} | g4 _ | }\n  Vocal.lyrics { "ら り る" }\n  Keys { [c3 e g]:4 | [c3 e g]:4 | }\n}\n`;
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

test("a slow render: waiting, joining, another one instead, and three ways to stop it", async () => {
  /** Renders wait here until they may go on. */
  let go: (() => void)[] = [], at = 0;
  const { use, renders, session, counted, files } = await setUp({ patience: 30, listening: async (made, what, hearer, signal) => { hearer.progress(0.42); at++; await new Promise<void>((r) => { go.push(r); signal.addEventListener("abort", () => r()); }); await listening(made, what, hearer, signal); } });
  assert.deepEqual([(await use("render_song")).percent, (await use("render_song")).percent, at], [42, 42, 1]);
  /** Waits until so many renders have begun. */
  const begun = async (n: number) => { for (let i = 0; at < n && i < 1000; i++) await soon(); assert.equal(at, n); };
  const ended = async (input = {}) => { for (let i = 0; i < 300; i++) { const out = await use("render_song", input); if (!out.rendering) return out; } assert.fail("it never ends"); };
  const shares: (number | null)[] = [], off = renders.listen((s) => shares.push(s)); go[0]();
  let out = await ended(); assert.equal(out.render, "r1"); assert.equal(at, 1); assert.equal(shares.at(-1), null); off();
  // Other bars take the place of what goes on.
  await use("render_song", { from_bar: 1, to_bar: 1 }); const other = use("render_song", { from_bar: 2, to_bar: 2 }); assert.equal((await other).rendering, true); await begun(3); go.at(-1)!();
  out = await ended({ from_bar: 2, to_bar: 2 }); assert.equal(out.bars, "2"); assert.deepEqual(renders.all.map((k) => k.heard.range.from), [1, 2]);
  const start = () => use("render_song", { from_bar: 3, to_bar: 3 });
  await start(); assert.deepEqual(await use("render_song", { cancel: true }), { stopped: true }); assert.match((await ended({ from_bar: 3, to_bar: 3 })).reason, /agent stopped/); assert.deepEqual(await use("render_song", { cancel: true }), { stopped: false });
  const signal = new AbortController(), waits = use("render_song", { from_bar: 3, to_bar: 3 }, signal.signal); await soon(); signal.abort(); let last = await waits; if (last.rendering) last = await ended({ from_bar: 3, to_bar: 3 }); assert.match(last.reason, /agent stopped/);
  await start(); renders.stop("The user stopped it."); assert.match((await ended({ from_bar: 3, to_bar: 3 })).reason, /user stopped/);
  // The song is edited meanwhile: the old text is rendered to its end.
  await start(); session.document!.replace(SONG.replace("tempo: 120", "tempo: 100")); await session.settle(); assert.equal(renders.running!.source, SONG);
  assert.equal((await start()).rendering, true); assert.equal(renders.running!.source, SONG); const n = at; go.at(-1)!(); out = await ended({ from_bar: 3, to_bar: 3 }); assert.deepEqual([out.outdated, at], [true, n]);
  // What the agent changed itself is rendered anew.
  await start(); await begun(n + 1); await use("edit_song", { edits: [{ old_text: "tempo: 100", new_text: "tempo: 101" }] }); await start(); assert.match(renders.running!.source, /tempo: 101/);
  // Another song ends it, and nothing of the last one stays.
  assert(files.size > 0); await session.open(null); await soon(); assert.deepEqual([renders.all.length, renders.running, files.size], [0, null, 0]); assert.equal(counted.renders, 0);
});

test("a render does not touch what the user plays", async () => {
  const { use, session } = await setUp(), state = session.state as { mode: string };
  state.mode = "playing"; assert.match((await use("render_song")).error, /playing/); assert.match((await use("audition_sound", { sounds: ["SuperSynth"] })).error, /playing/);
  state.mode = "exporting"; assert.match((await use("render_song")).error, /busy/); state.mode = "idle"; assert.equal((await use("render_song")).render, "r1");
});

test("a plugin that fails gives no number", async () => {
  const { use, renders, files } = await setUp({ listening: async () => { throw new Error("SuperSynth failed while rendering"); } }), out = await use("render_song");
  assert.deepEqual([out, renders.all.length, files.size], [{ error: "SuperSynth failed while rendering" }, 0, 0]);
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

test("trying sounds: in a phrase and in a track, side by side, without a change", async () => {
  const { use, session, renders } = await setUp(), before = session.document!.text;
  const out = await use("audition_sound", { sounds: ["SuperSynth.warm_pad", "SuperSynth.pluck_bass", "SuperSynth.nothing", "SuperSynth.mono_lead { portamento: 25ms }"] });
  assert.deepEqual([out.phrase, out.sounds.map((s: any) => s[0]), out.not_tried.map((s: any) => s.sound)], ["middle", ["t1", "t2", "t3"], ["SuperSynth.nothing"]], JSON.stringify(out));
  const at = (name: string) => out.sounds.map((s: any) => s[out.columns.indexOf(name)]); assert(at("attack_ms")[0] > at("attack_ms")[1], JSON.stringify(out)); assert(at("lufs").every((x: number) => x < 0 && x > -60));
  const heard = JSON.parse((await use("listen_to_song", { render: "t2" })).content[0].text); assert.equal(heard.sound, "SuperSynth.pluck_bass");
  const eight = await use("audition_sound", { sounds: ["warm_pad", "pluck_bass", "mono_lead", "concert_grand", "bright_pluck", "ep_keys", "picked_bass", "warm_pad"].map((p) => `SuperSynth.${p}`), track: "Bass", from_bar: 1, to_bar: 2 });
  assert.deepEqual([eight.track, eight.bars, eight.sounds.length, eight.not_tried], ["Bass", "1-2", 8, undefined]);
  const drums = await use("audition_sound", { sounds: ["DrumMachine.pop"], phrase: "drums" }); assert.equal(drums.sounds.length, 1);
  assert.equal(session.document!.text, before); assert.equal((await use("measure_song", { about: "loudness" })).error, `There is no such render. Kept: ${renders.all.map((k) => k.id).join(", ")}`);
  assert.equal((await use("measure_song", { render: "t1", about: "spectrum" })).rows.length, 1);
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
