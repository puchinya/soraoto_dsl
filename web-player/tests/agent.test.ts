// What an AI agent can do with the songs, and how the tools reach the browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { catalogEntry, midiOf, traitsOf } from "../../engine/compiler/catalog.ts";
import { STANDARD } from "../../engine/compiler/library.ts";
import { OPERATORS } from "../../engine/compiler/macros.ts";
import { descriptorOf } from "../../engine/host/descriptor.ts";
import { catalog } from "../scripts/songs.ts";
import { LIMIT } from "../src/core/answers.ts";
import { type AgentTool, agentTools, announce, offer } from "../src/core/agent.ts";
import { memoryDatabase } from "../src/core/database.ts";
import { Library } from "../src/core/library.ts";
import { revisionOf } from "../src/core/excerpt.ts";
import { AgentPlugins, type Offer } from "../src/core/plugin/agent.ts";
import { Bodies, addToSlot } from "../src/core/plugin/bodies.ts";
import { type Services, Session } from "../src/core/session.ts";
import { Studio } from "../src/core/studio.ts";
import { songCompiler } from "../src/core/song.ts";
import { threads } from "./editor-thread.ts";
import { FIRST_SONG } from "./first-song.ts";
import { macros, rendersFor } from "./renders.ts";

const sketch = new WebAssembly.Module(readFileSync(new URL("../../build/engine/sketch.wasm", import.meta.url)));
const compileSong = songCompiler({ catalog, describe: async (uri) => { if (!["songs/sketch.wasm", "server:sketch"].includes(uri)) throw new Error(`no ${uri}`); return descriptorOf(sketch); } });

async function setUp({ maySound = true, silent = [] as string[], offers = [] as Offer[], evaluate = {} as Parameters<typeof rendersFor>[1] } = {}) {
  const asked: string[] = [];
  let shown = 0;
  const database = memoryDatabase(), library = new Library(database), bodies = new Bodies(database), t = threads(silent);
  const session: Session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} } as unknown as Services);
  const studio: Studio = new Studio(session, library, { read: async (file) => (file === "index.json" ? JSON.stringify({ songs: [{ id: "first", title: "First Song", category: "x", file: "first.soraoto" }] }) : FIRST_SONG) });
  await studio.start();
  await studio.loadSamples();
  const { renders, asks, hands, writers, ...rest } = rendersFor({ studio, compile: compileSong }, evaluate);
  const tools = agentTools({ studio, renders, asks, hands, writers, plugins: new AgentPlugins({ session, shelf: () => bodies, catalog: async () => catalog, offers: async () => offers, open: async () => ({ module: sketch, resources: new Map(), shared: false }), thread: t.make }), compile: compileSong, skill: async (file) => { asked.push(file); return "text"; }, macros, maySound: () => maySound, shown: () => { shown++; } });
  const use = async (name: string, input: Record<string, unknown> = {}, signal?: AbortSignal): Promise<any> => { const out = await tools.find((t) => t.name === name)!.run(input, signal); const said = JSON.stringify((out as { content?: object[] }).content?.[0] ?? out); assert(said.length <= LIMIT, `${name}: ${said.length}`); return out; };
  return { ...rest, renders, tools, use, studio, session, library, bodies, threads: t.made, asked, shown: () => shown };
}

test("each tool says what it does, in the length that agents take", async () => {
  const { tools } = await setUp();
  for (const { name, description, input } of tools) {
    assert.match(name, /^[a-z_]{1,30}$/);
    assert(description.length <= 500);
    for (const [key, p] of Object.entries(input.properties)) assert(key.length <= 30 && (p as { description: string }).description.length <= 150, `${name}.${key}`);
  }
  assert.deepEqual(tools.filter((t) => t.reads).map((t) => t.name), ["read_soraoto_skill", "list_sounds", "read_plugin_guide", "list_songs", "read_sample", "read_song", "check_song", "render_song", "get_render_status", "cancel_render", "measure_song", "listen_to_song", "compare_renders", "read_notes", "audition_sound", "ask_user"]);
});

test("the skill, the sounds and the songs", async () => {
  const { use, asked } = await setUp();
  await use("read_soraoto_skill"); await use("read_soraoto_skill", { topic: "drums" });
  assert.deepEqual(asked, ["SKILL.md", "references/drums.md"]);
  assert.match((await use("read_soraoto_skill", { topic: "../../x" })).error, /Topics:/);
  assert.deepEqual(asked.length, 2);
  // The songs of the user and the samples never stand in one answer.
  assert.deepEqual(await use("list_songs"), { songs: [] }); assert.deepEqual(await use("read_sample"), { samples: [{ id: "first", title: "First Song", kind: "x" }] });
});

test("reading: an outline, then every line", async () => {
  const { use, studio, shown } = await setUp();
  assert.match((await use("read_song")).error, /No song is open/);
  assert.match((await use("edit_song", { edits: [{ old_text: "a", new_text: "b" }] })).error, /No song is open/);
  assert.match((await use("open_song", { id: "no" })).error, /No song/);
  assert.deepEqual([await use("open_song", { id: "first" }), shown()], [{ opened: "First Song", revision: revisionOf(FIRST_SONG) }, 1]);
  const { outline, lines, audio_files } = await use("read_song");
  assert.equal(audio_files, undefined);
  await studio.library.putAsset({ song: studio.desk.song!.id, path: "audio/声.wv", sha256: "0".repeat(64), size: 9, sampleRate: 48000, channels: 1, frames: 72000, changed: 1 });
  assert.deepEqual((await use("read_song")).audio_files, ["audio/声.wv 1.50s"]);
  assert(outline.includes("6 track Bass") && outline.includes("16 section Chorus"), outline);
  let from: number | undefined = 1, text = "";
  while (from) { const part = await use("read_song", { from_line: from }); text += `${text && "\n"}${part.text}`; from = part.next_line; }
  assert.equal(text, studio.session.document!.text);
  assert.match((await use("read_song", { from_line: lines + 1 })).error, /lines 1 to/);
});

test("reading by what it is: the same text at the same lines, also what a section takes over", async () => {
  const { use, session } = await setUp();
  const text = `title: "Parts"
tempo: 120
let riff = notes { @4 c4 e }
track Lead {
  sound: SoraotoSynth.mono_lead
  effects { Reverb.room { mix: 0.2 } }
}
track Bass { sound: SoraotoSynth.pluck_bass }
section Verse 2 {
  chords { C | F | }
  Lead {
    $riff g4 a |
    f4:4 |
  }
  Lead.lyrics { "a _ _ b c" }
  Bass { @1 c2 | f2 | }  Lead.gain: -2db
}
section Chorus = Verse {
  Bass { @2 c2 g2 | f2 c2 | }
}
arrangement { Verse Chorus }
`;
  const made = await use("create_song", { text }); assert.equal(made.created, true, JSON.stringify(made));
  const read = async (input: object) => { const out = await use("read_song", input as never); for (const p of out.pieces) { assert(text.includes(p.text), p.of); assert.equal(text.split("\n")[p.line - 1].endsWith(p.text.split("\n")[0]) || text.split("\n")[p.line - 1].includes(p.text), true, p.of); } return out.pieces.map((p: { of: string; line: number }) => `${p.line} ${p.of}`); };
  assert.deepEqual(await read({ section: "Verse", track: "Lead" }), ["3 $riff", "11 Lead notes in Verse", "15 Lead lyrics in Verse", "16 Lead.gain automation in Verse"]);
  assert.deepEqual(await read({ section: "chorus 2", track: "lead", part: "notes" }), ["3 $riff", "11 Lead notes in Chorus, taken from Verse"]);
  assert.deepEqual(await read({ section: "Chorus", track: "Bass" }), ["19 Bass notes in Chorus"]);
  assert.deepEqual(await read({ section: "Chorus" }), ["9 section Verse, which Chorus begins with", "18 section Chorus"]);
  assert.deepEqual(await read({ track: "Lead", part: "sound" }), ["5 Lead sound"]); assert.deepEqual(await read({ track: "Lead", part: "effects" }), ["6 Lead effects"]);
  assert.deepEqual(await read({ part: "chords" }), ["10 chords in Verse"]); assert.deepEqual(await read({ part: "automation" }), ["16 Lead.gain automation in Verse"]);
  assert.deepEqual((await use("read_song", { track: "Lead" })).plays_in, ["Verse (line 11)", "Chorus (line 11)"]);
  assert.match((await use("read_song", { section: "Bridge" })).error, /Verse, Chorus/); assert.match((await use("read_song", { track: "x" })).error, /Lead, Bass/); assert.match((await use("read_song", { part: "x" })).error, /sound, effects/); assert.match((await use("read_song", { track: "Lead", from_line: 2 })).error, /from_line/);
  assert.equal((await use("read_song", { track: "Bass", part: "lyrics" })).note, "Nothing of this is written there.");
  // A text with a mistake can be read, too, and a long part goes on where it stopped.
  const long = text.replace("$riff", Array.from({ length: 80 }, () => "c4 d e f | // the same again").join("\n    "));
  session.document!.change([{ from: 0, to: text.length, text: `${long}x` }], []); await session.settle();
  if (session.document!.text !== `${long}x`) return assert.fail("the text was not changed");
  let from: number | undefined, whole = "";
  do { const out = await use("read_song", { section: "Verse", track: "Lead", part: "notes", ...(from && { from }) }); whole += `${whole && "\n"}${out.pieces.map((p: { text: string }) => p.text).join("\n")}`; from = out.next_from; } while (from);
  assert(long.includes(whole) && whole.includes("f4:4 |"), whole.slice(0, 200));
});

test("a change to a song that is another one now is refused, and an old text has its old revision again", async () => {
  const { use, session } = await setUp(); await use("open_song", { id: "first" });
  const { revision } = await use("read_song"), edit = (old_text: string, new_text: string, of?: string) => use("edit_song", { ...(of && { revision: of }), edits: [{ old_text, new_text }] });
  const first = await edit("tempo: 124", "tempo: 90", revision); assert.equal(first.changed, true); assert.notEqual(first.revision, revision);
  const text = session.document!.text, refused = await edit("tempo: 90", "tempo: 100", revision);
  assert.deepEqual([refused.changed, refused.code, refused.retry, refused.revision, session.document!.text], [false, "conflict", false, first.revision, text]);
  assert.equal((await edit("tempo: 124", "x", first.revision)).code, "conflict"); assert.equal((await edit("o", "x")).code, "invalid_input"); assert.equal((await edit("tempo: 90", "tempo: 100")).changed, true);
  assert.equal((await edit("tempo: 100", "tempo: 124")).revision, revision);
});

test("mistakes and what may not be meant are two things, and only a mistake stops a change", async () => {
  const { use } = await setUp();
  const text = `title: "Checks"
track Lead { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" } }
track Pad { sound: SoraotoSynth.warm_pad }
section A 3 {
  Lead { @4 c4 d e f | g4:1/8 a:7/8 _ _ g | c4:4 | }
  Lead.lyrics { "さ い た ま ね の か ぜ" }
  Pad { @2 c4 _ | c4 | }
}
`;
  const out = await use("check_song", { text }), of = (found: string) => out.music?.find((m: { found: string }) => m.found === found);
  assert.equal(out.ok, true, JSON.stringify(out)); assert.equal(out.warnings, undefined);
  const short = of("too short to sing"); assert.deepEqual([short.track, short.section, short.bar, short.beat, short.line, short.note], ["Lead", "A", 2, 1, 5, "g4"]);
  assert.deepEqual(out.music.filter((m: { found: string }) => m.found === "bars are not full").map((m: { track: string; bar?: number; line: number }) => [m.track, m.bar, m.line]), [["Pad", undefined, 7], ["Pad", 2, 7]]);
  assert.equal((await use("create_song", { text })).created, true); assert.deepEqual((await use("check_song")).music, out.music);
  // Too few words are a mistake of the language.
  const few = await use("check_song", { text: text.replace(" か ぜ", "") }); assert.equal(few.ok, false); assert.match(few.errors[0].message, /8 notes for 6 parts/);
  const wrong = await use("create_song", { text: text.replace(" か ぜ", "") }); assert.deepEqual([wrong.created, wrong.code, wrong.retry], [false, "song_has_mistakes", false]);
  assert.equal((await use("check_song", { text: FIRST_SONG })).music, undefined);
});

test("every failure has a kind, whether to try again, and what to do", async () => {
  const { use, session, tools } = await setUp();
  for (const [name, input, code, retry] of [["read_song", {}, "no_song", false], ["render_song", {}, "no_song", false], ["get_render_status", {}, "job_lost", false], ["list_sounds", { name: "X" }, "not_found", false], ["read_soraoto_skill", { topic: "x" }, "invalid_input", false]] as const) { const out = await use(name, input); assert.deepEqual([out.code, out.retry, typeof out.next], [code, retry, "string"], name); }
  await use("open_song", { id: "first" }); assert.equal((await use("measure_song", { about: "loudness" })).code, "not_rendered");
  (session.state as { mode: string }).mode = "playing"; const plays = await use("render_song"); assert.deepEqual([plays.code, plays.retry], ["user_plays", true]); (session.state as { mode: string }).mode = "idle";
  // What breaks inside is an answer, too.
  const settle = session.settle; session.settle = async () => { throw new Error("broken"); }; const out = await use("read_song"); session.settle = settle; assert.deepEqual([out.error, out.code, out.retry], ["broken", "failed", true]); assert(tools.length);
});

test("changing: only what was named, one undo, and no new mistake", async () => {
  const { use, studio, session } = await setUp();
  await use("open_song", { id: "first" });
  const edits = (...pairs: [string, string][]) => ({ edits: pairs.map(([old_text, new_text]) => ({ old_text, new_text })) });
  assert.deepEqual(await use("edit_song", edits(["arrangement { Verse Chorus }", "arrangement { Verse Chorus*2 }"], ["tempo: 124", "tempo: 90"])), { changed: true, revision: revisionOf(session.document!.text), ok: true });
  assert.equal(session.document!.text, FIRST_SONG.replace("tempo: 124", "tempo: 90").replace("Verse Chorus }", "Verse Chorus*2 }"));
  assert.equal(session.state.status.key, "said.agentEdited");
  const now = session.document!.text;
  const bad = await use("edit_song", edits(["SoraotoSynth.pluck_bass", "SoraotoSynth.no_such"]));
  assert.deepEqual([bad.changed, bad.ok, bad.errors[0].line], [false, false, 6]);
  assert.match((await use("edit_song", edits(["Verse.Bass", "x"], ["Verse.", "y"]))).error, /edits\[1\].*more than once/);
  assert.match((await use("edit_song", edits(["nothing", "x"]))).error, /not in the song/);
  assert.match((await use("edit_song", edits(["", "x"]))).error, /not in the song/);
  assert.match((await use("edit_song", edits(["Bass = Verse.Bass", "x"], ["Verse.Bass", "y"]))).error, /same text/);
  assert.equal(session.document!.text, now);
  session.undo();
  assert.equal(session.document!.text, FIRST_SONG);
  await studio.flush();
});

test("a new song leaves the others alone, and a wrong one is not made", async () => {
  const { use, library, studio } = await setUp();
  const wrong = await use("create_song", { text: "track A { sound: SoraotoSynth }\nsection X 1 { A { c4:9 | } }" });
  assert.deepEqual([wrong.created, wrong.errors[0].line, library.shelf.songs.length], [false, 2, 0]);
  assert.equal((await use("create_song", { text: FIRST_SONG })).created, true);
  const first = studio.desk.song!.id;
  assert.equal((await use("create_song", { text: FIRST_SONG })).created, true);
  assert.notEqual(studio.desk.song!.id, first);
  assert.deepEqual(library.shelf.songs.map((s) => s.gone ?? false), [false, false]);
  assert.equal((await use("check_song", { text: "section X 1 { A { c4 | } }" })).ok, false);
  assert.equal(library.shelf.songs.length, 2);
});

test("many mistakes and long names fit in an answer", async () => {
  const { use } = await setUp(), name = "n".repeat(3000);
  const out = await use("check_song", { text: `title: "${name}"\n${Array.from({ length: 60 }, (_, i) => `track ${name}${i} { sound: ${name} }`).join("\n")}\nsection X 1 { }` });
  assert(out.errors.length && out.more_errors > 0);
});

test("no sound before the user did something, and no unknown section", async () => {
  const quiet = await setUp({ maySound: false });
  await quiet.use("open_song", { id: "first" });
  assert.match((await quiet.use("play_song")).error, /press Play/);
  const { use } = await setUp();
  await use("open_song", { id: "first" });
  assert.match((await use("play_song", { section: "Bridge" })).error, /Verse, Chorus/);
  assert.deepEqual(await use("stop_song"), { playing: false });
});

test("the browser gets the tools in the shape that it has", async () => {
  const tool = (name: string, reads: boolean, foreign: boolean): AgentTool => ({ name, title: "T", description: "D", input: { type: "object", properties: {}, additionalProperties: false }, reads, foreign, run: async (input) => ({ got: input }) });
  const tools = [tool("a", true, true), tool("b", false, false)], got: any[] = [], place = { registerTool: async (t: object) => { got.push(t); } };
  assert.equal(await offer(tools, { document: {}, window: {} }), false);
  assert.equal(await offer(tools, { document: { modelContext: place }, window: {} }), true);
  assert.deepEqual(got.map((t) => [t.name, t.annotations]), [["a", { readOnlyHint: true, untrustedContentHint: true }], ["b", { readOnlyHint: false, untrustedContentHint: false }]]);
  assert.deepEqual(await got[0].execute({ x: 1 }), { got: { x: 1 } });
  got.length = 0;
  await offer(tools, { document: { modelContext: { registerTool: async () => assert.fail() } }, window: { toolManager: place } });
  assert.deepEqual(got.map((t) => t.naturalLanguageProperties.annotations), [{ effectHint: "none", outputTrustHint: "untrusted" }, { effectHint: "modifies", outputTrustHint: "trusted" }]);
  assert.deepEqual(await got[0].execute(), { got: {} });
});

test("one tool that the browser refuses does not hold back the others", async () => {
  const tool = (name: string): AgentTool => ({ name, title: "T", description: "D", input: { type: "object", properties: {}, additionalProperties: false }, reads: true, foreign: false, run: async () => ({}) }), got: string[] = [];
  const place = { registerTool: async (t: object) => { const { name } = t as { name: string }; if (name === "b") throw new Error("no"); got.push(name); } };
  for (const browser of [{ document: { modelContext: place }, window: {} }, { document: {}, window: { toolManager: place } }]) {
    got.length = 0;
    await assert.rejects(offer([tool("a"), tool("b"), tool("c")], browser), /^Error: b: no$/);
    assert.deepEqual(got, ["a", "c"]);
  }
});

test("agents are told to wait until the tools are there, also when they fail", async () => {
  const waits: Promise<unknown>[] = [], place = { registerTool: async () => {}, waitForToolsUntil: (p: Promise<unknown>) => { waits.push(p); } };
  announce(Promise.resolve(), { document: { modelContext: place }, window: {} });
  const failed = Promise.reject(new Error("no")); failed.catch(() => {});
  announce(failed, { document: { modelContext: { registerTool: async () => {}, waitForToolsUntil: () => assert.fail() } }, window: { toolManager: place } });
  assert.equal(waits.length, 2); await Promise.all(waits);
  // It runs before the app starts, so nothing may come out of it.
  announce(Promise.resolve(), { document: { modelContext: { registerTool: async () => {}, waitForToolsUntil: () => { throw new Error("no"); } } }, window: {} });
  // Browsers without this, or without WebMCP.
  announce(Promise.resolve(), { document: { modelContext: { registerTool: async () => {} } }, window: {} }); announce(Promise.resolve(), { document: {}, window: {} });
});

test("many long names of sections fit in an answer, which is marked as foreign", async () => {
  const { use, tools } = await setUp(), names = Array.from({ length: 60 }, (_, i) => `A_long_section_name_number_${i}`);
  assert.equal((await use("create_song", { text: `title: "Long"\ntrack Lead { sound: SoraotoSynth.ep_keys }\n${names.map((n) => `section ${n} 1 { Lead { c4:4 | } }`).join("\n")}\n` })).created, true);
  const { error, more_sections } = await use("play_song", { section: "Bridge" }), shown = error.split("Sections: ")[1].split(", ");
  assert.deepEqual(shown, names.slice(0, shown.length)); assert.equal(shown.length + more_sections, 60);
  assert.equal(tools.find((t) => t.name === "play_song")!.foreign, true);
});

test("a sample is read without opening it, and tells nothing of the user", async () => {
  const { use, studio, library, session } = await setUp();
  await use("create_song", { text: 'title: "Private"\ntrack Lead { sound: SoraotoSynth.mono_lead }\nsection A 1 { Lead { c4:4 | } }\n' });
  const open = session.document, all = library.shelf.songs.length, whole = await use("read_sample", { id: "first" }), part = await use("read_sample", { id: "first", section: "Chorus", track: "Bass" });
  assert.equal(whole.title, "First Song"); assert(whole.sections_and_bars.some((s: string) => /^Chorus \d+$/.test(s)), JSON.stringify(whole)); assert(whole.tracks.some((t: string) => t.startsWith("Bass: SoraotoSynth.")), JSON.stringify(whole));
  for (const p of part.pieces) assert(FIRST_SONG.includes(p.text), p.of);
  assert.equal(session.document, open); assert.equal(library.shelf.songs.length, all); assert.equal(studio.desk.sample, null);
  for (const input of [{}, { find: "private" }, { id: "first" }]) assert.doesNotMatch(JSON.stringify(await use("read_sample", input)), /Private/); assert.doesNotMatch(JSON.stringify(await use("list_songs")), /First Song/);
  // The song of the user has an id, too, but not for this tool.
  assert.equal((await use("read_sample", { id: library.shelf.songs[0].id })).code, "not_found"); assert.match((await use("read_sample", { section: "A" })).error, /id is needed/); assert.match((await use("read_sample", { id: "first", section: "X" })).error, /There are: /);
  assert.match((await use("read_sample", { find: "nothing" })).hint, /Kinds: x/);
});
test("macros: found by what they are for, and each one told of within one answer", async () => {
  const { use } = await setUp(), names = [...Object.keys(STANDARD), ...Object.keys(OPERATORS)];
  for (const name of names) { const out = await use("read_soraoto_skill", { topic: "macros", name }); assert.equal(out.macro ?? out.operator, name); assert(out.example && out.about, name); if (out.macro) assert.match(out.first_bar_of_example, /^[\d.]+ (\w+#?\d:|[A-Z])/, name); }
  assert.match((await use("read_soraoto_skill", { name: "bassroot" })).first_bar_of_example, /^1 c2:4 v/);
  const list = async (find: string) => (await use("read_soraoto_skill", { find })).macros.map((l: string) => l.split(/[(:]/)[0]);
  assert.deepEqual(await list("jazz bass"), ["WalkingBass"]); assert.deepEqual((await list("chords to notes")).filter((n: string) => /^[A-Z]/.test(n)).length, Object.values(STANDARD).filter((m) => m.from === "chords").length); assert.deepEqual(await list("zzz"), []);
  assert.match((await use("read_soraoto_skill", { name: "Arpegio" })).error, /Arpeggio.*flat_map/); assert.match((await use("read_soraoto_skill", { topic: "drums", name: "Swing" })).error, /topic macros/);
});
test("a text is checked as it would be after some edits, and the song stays", async () => {
  const { use, session } = await setUp(); await use("open_song", { id: "first" }); const before = session.document!.text, first = before.split("\n")[0], undo = session.state.canUndo;
  const edits = [{ old_text: first, new_text: `${first}\nx` }], wrong = await use("check_song", { edits }), right = await use("check_song", { edits: [{ old_text: first, new_text: `${first} // a` }], revision: revisionOf(before) });
  assert.deepEqual([wrong.ok, wrong.errors[0].line, right.ok], [false, 2, true]);
  assert.equal((await use("check_song", { edits, revision: "v0" })).code, "conflict"); assert.match((await use("check_song", { edits, text: "x" })).error, /either/); assert.match((await use("check_song", { edits: [{ old_text: "nowhere at all", new_text: "" }] })).error, /edits\[0\]/);
  assert.equal(session.document!.text, before); assert.equal(session.state.canUndo, undo);
});

test("samples that are still loading are waited for, but not for ever", async (t) => {
  const { use, studio, library } = await setUp(), sample = { id: "first", title: "First Song", kind: "x" };
  await use("create_song", { text: FIRST_SONG }); const own = library.shelf.songs[0].id, { samples } = studio.desk;
  const loading = () => { const came = Promise.withResolvers<void>(); Object.assign(studio.desk, { samples: undefined }); studio.samplesRead = came.promise; return () => { Object.assign(studio.desk, { samples }); came.resolve(); }; };
  let come = loading(); const list = use("read_sample", { find: "First" }); come();
  assert.deepEqual((await list).samples, [sample]);
  come = loading(); const opening = use("open_song", { id: "first" }); come();
  assert.ok((await opening).opened);
  loading(); t.mock.timers.enable({ apis: ["setTimeout"] });
  const late = async (name: string, input = {}) => { const out = use(name, input); await new Promise((r) => setImmediate(r)); t.mock.timers.tick(5000); return out; };
  const out = await late("read_sample"); assert.deepEqual([out.code, out.retry], ["busy", true]); assert.deepEqual((await use("list_songs")).songs.map((s: { id: string }) => s.id), [own]);
  assert.match((await late("open_song", { id: "first" })).error, /still loading/);
  t.mock.timers.reset();
  assert.ok((await use("open_song", { id: own })).opened);
});

const EXTERNAL = `import plugin Sketch from "./sketch.wasm"
title: "Drawn"
tempo: 120
track Lead { sound: Sketch { state { wave: [${Array.from({ length: 32 }, (_, i) => (i < 16 ? "0.5" : "-0.5")).join(", ")}] } } }
track Pad { sound: SoraotoSynth.warm_pad  effects { Delay { } Delay { } } }
section A 1 { Lead { c4:4 | } }
`;
/** Every page of a long answer. */
async function whole(use: (name: string, input?: Record<string, unknown>) => Promise<any>, tool: string, input: Record<string, unknown>, list: string) {
  const all: string[] = [];
  for (let from: number | undefined = 1; from;) { const out = await use(tool, { ...input, from }); assert(!out.error, out.error); all.push(...(list === "text" ? [out.text] : out[list])); from = out.next_from; }
  return all;
}

test("everything about each sound can be read to its end", async () => {
  const { use } = await setUp();
  assert.equal((await whole(use, "list_sounds", {}, "sounds")).length, Object.keys(catalog).length);
  for (const [name, entry] of Object.entries(catalog)) {
    const found = await whole(use, "list_sounds", { name }, "found");
    assert.equal(found.length, Object.keys(entry.presets).length + entry.parameters.length, name);
    for (const p of entry.parameters) assert(found.some((l) => l.startsWith(`${p.path}: `) && l.includes(p.description!)), `${name}.${p.path}`);
    for (const [preset, about] of Object.entries(entry.presets_about ?? {})) assert(found.includes(`preset ${preset}: ${about}`), `${name}.${preset}`);
    for (const p of entry.parameters) if (p.values_about) { const found = await whole(use, "list_sounds", { name, find: p.path }, "found"); for (const [i, v] of p.values_about.entries()) assert(found.includes(`${p.path} = ${p.values![i]}: ${v}`), `${p.path}: ${v}`); }
    for (const [preset, values] of Object.entries(entry.presets)) assert.equal((await whole(use, "list_sounds", { name: `${name}.${preset}` }, "values")).length, Object.keys(values).length);
    if (entry.texts?.["docs/guide.md"]) assert.equal((await whole(use, "read_plugin_guide", { name }, "text")).join("\n"), entry.texts["docs/guide.md"]); else assert.match((await use("read_plugin_guide", { name })).hint, /no guide/);
  }
  assert.deepEqual((await use("list_sounds", { name: "Limiter", find: "ceiling" })).found[0], "ceiling: -60db..0db = -1db. The highest level that comes out. -1 dB is safe for streaming.");
  assert.match((await use("list_sounds", { name: "Piano" })).error, /SoraotoSynth/);
  assert.match((await use("list_sounds", { name: "SoraotoSynth.nothing" })).error, /no preset/);
});

test("the topic about effects lists every effect of the app with its use", async () => {
  const { use } = await setUp(), rows = await whole(use, "read_soraoto_skill", { topic: "effects" }, "wanted_and_effect"), effects = Object.entries(catalog).filter(([, e]) => e.kind === "effect");
  assert.equal(rows.length, effects.length);
  for (const [name, e] of effects) assert(e.tags?.length && rows.some((r) => r.startsWith(`${e.tags!.join(", ")}: ${name}`) && Object.keys(e.presets).every((p) => r.includes(p))), name);
  assert((await use("read_soraoto_skill", { topic: "effects" })).text);
  assert((await use("list_sounds", { find: "small speakers" })).found.some((l: string) => l.startsWith("Distortion: ")));
});

const presetsOf = (found: string[]) => found.map((l) => /^preset (\S+):/.exec(l)?.[1] ?? l);
test("a sound is found by what it is good for", async () => {
  const { use } = await setUp(), ask = async (traits: object, more = {}) => presetsOf(await whole(use, "list_sounds", { traits, ...more }, "found"));
  // The three of the issue: a guitar behind a rock song, a low bass, a bright lead.
  assert.deepEqual(await ask({ family: "guitar", role: "rhythm", genre: "rock" }), ["SoraotoSynth.driven_guitar", "SoraotoSynth.clean_guitar", "SoraotoSynth.twelve_string_guitar"]);
  const low = await ask({ role: "bass", notes: "c1-c2" }), lead = await ask({ role: "lead", tone: "bright" });
  assert(low.includes("SoraotoSynth.sub_bass") && !low.includes("SoraotoSynth.finger_bass"), "an electric bass ends at e1"); assert(lead.includes("SoraotoSynth.supersaw_lead") && !lead.includes("SoraotoSynth.soft_lead"));
  // Each answer is what the author wrote, and nothing is left out.
  const all = Object.entries(catalog.SoraotoSynth.presets_traits!); assert.equal((await ask({ family: "Guitar" })).length, all.filter(([, t]) => t.family === "Guitar").length);
  assert((await ask({ plays: "chords" })).every((n) => ["chords", "both"].includes(catalog.SoraotoSynth.presets_traits![n.split(".")[1]]?.plays as string)));
  assert.deepEqual(new Set(await ask({ family: "drums" })), new Set(Object.keys(catalog.SoraotoDrums.presets).map((n) => `SoraotoDrums.${n}`)));
  // With words and a name as well.
  assert.deepEqual(await ask({ family: "bass" }, { find: "slapped" }), ["SoraotoSynth.slap_bass"]); assert.equal((await use("list_sounds", { name: "SoraotoDrums", traits: { genre: "jazz" } })).total, 1);
  const { found, total } = await use("list_sounds", { traits: { role: "rhythm", genre: "rock", family: "guitar" } });
  assert.equal(total, 3); assert.equal(found[0], "preset SoraotoSynth.driven_guitar: Driven electric guitar for rock rhythm and power chords. AmpSimulator after clean_guitar gives a real amplifier [Guitar; rhythm, chords, lead; lines and chords; e2-d6]");
  for (const [traits, says] of [[{ family: "kazoo" }, /There are: .*guitar/], [{ colour: "red" }, /traits has family/], [{ notes: "high" }, /range such as/], [{ notes: "c4-c2" }, /range such as/], [{ plays: "solos" }, /lines, chords/], ["rock", /is an object/]] as const) { const out = await use("list_sounds", { traits }); assert.match(out.error, says); assert.equal(out.code, "invalid_input"); }
  assert.match((await use("list_sounds", { traits: { role: "bass" }, kind: "effect" })).error, /Only presets/); assert.match((await use("list_sounds", { traits: { family: "bass", notes: "c1-c8" } })).hint, /Leave out one/);
});

test("sounds, effects, presets and parameters apart, with their number", async () => {
  const { use } = await setUp(), of = (kind: string, more = {}) => use("list_sounds", { kind, ...more }), entries = Object.values(catalog);
  assert.equal((await of("instrument")).total, 2); assert.equal((await of("effect")).total, entries.filter((e) => e.kind === "effect").length); assert.equal((await of("preset")).total, entries.reduce((n, e) => n + Object.keys(e.presets).length, 0));
  const all = (await use("list_sounds", { find: "guitar" })).total, parts = await Promise.all(["instrument", "effect", "preset", "parameter"].map(async (k) => (await of(k, { find: "guitar" })).total)); assert.equal(parts.reduce((a, b) => a + b), all); assert(parts[2] < all / 2);
  assert.equal((await whole(use, "list_sounds", { kind: "preset", find: "guitar" }, "found")).length, parts[2]); assert((await whole(use, "list_sounds", { name: "SoraotoSynth", kind: "parameter" }, "found")).every((l) => !l.startsWith("preset ")));
  assert.match((await of("sample")).error, /kind is one of/);
});

test("advice, facts and what nobody says are apart", async () => {
  const { use, studio } = await setUp(), lead = await use("list_sounds", { name: "SoraotoSynth.mono_lead" }), drums = await use("list_sounds", { name: "SoraotoDrums.rock" });
  assert.deepEqual(lead.suggested, { family: "Synth", roles: "lead, hook", techniques: "legato, glide", tone: "focused, bright", genres: "dance, pop", plays: "lines", range: "c3-c7" }); assert.deepEqual([lead.facts, lead.unknown], [{ voices_at_once: 1 }, "playable_range"]);
  assert.deepEqual([drums.suggested.family, drums.facts, drums.unknown], ["Drums", { voices_at_once: 48 }, undefined]);
  assert.equal((await use("list_sounds", { name: "Chorus.classic" })).unknown, undefined);
  // An external plugin tells the same in its descriptor. What is not in the right form counts as not told.
  const built = new WebAssembly.Module(readFileSync(new URL("../../build/engine/soraoto-drums.wasm", import.meta.url))); assert.deepEqual(catalogEntry(descriptorOf(built), "x").presets_traits, catalog.SoraotoDrums.presets_traits);
  assert.deepEqual(traitsOf({ instrument: "Bass", attributes: { "soraoto.recommended_range": "low", "soraoto.plays": "all", "soraoto.polyphony": "many" } }), { family: "Bass" }); assert.equal(traitsOf({}), undefined); assert.deepEqual([midiOf("c4"), midiOf("Bb2"), midiOf("c-1"), midiOf("h2")], [60, 46, 0, undefined]);
  // An external sound that says nothing is named, and is no answer.
  await studio.addSong(EXTERNAL); const out = await use("list_sounds", { traits: { role: "bass" } }); assert.match(out.not_told, /Sketch/); assert(out.found.every((l: string) => !l.includes("Sketch")));
});

test("words find sounds in the names and in the descriptions", async () => {
  const { use } = await setUp(), { found } = await use("list_sounds", { find: "bright pluck" });
  assert.equal(found[0], "preset SoraotoSynth.bright_pluck: Bright plucked string for pop riffs");
  assert((await whole(use, "list_sounds", { find: "whistles" }, "found")).some((l) => l.startsWith("SoraotoSynth filter_resonance: ")));
  assert((await use("list_sounds", { find: "guitars" })).found.some((l: string) => l.startsWith("SoraotoSynth engine_model = pluck: ")));
  for (const [find, name] of [["overdrive", "Distortion"], ["tape", "Distortion"], ["noise phrases", "NoiseGate"], ["electric pianos copies", "Chorus"]]) assert((await whole(use, "list_sounds", { find }, "found")).some((l) => l.includes(name)), find);
  assert.match((await use("read_plugin_guide", { name: "Chorus" })).hint, /topic effects/);
  assert.match((await use("list_sounds", { find: "zzzz" })).hint, /Nothing/);
});

test("an external plugin is found, explained and marked as the text of somebody else", async () => {
  const { use, studio } = await setUp();
  await studio.addSong(EXTERNAL);
  const all = await use("list_sounds"), about = await use("list_sounds", { name: "Sketch" }), found = await use("list_sounds", { find: "faded out" });
  assert.match((await whole(use, "list_sounds", {}, "sounds")).at(-1)!, /^Sketch: external instrument\. Plays one wave/);
  assert.match(found.found[0], /^Sketch release: /);
  const state = await use("read_plugin_guide", { name: "Sketch", topic: "state" }), commands = await whole(use, "read_plugin_guide", { name: "Sketch", topic: "commands" }, "commands");
  assert.match(state.state[0], /^wave: list, required\. 32 samples/); assert.match(state.state[1], /^wave\[\]: float, -1\.\.1, required\./);
  assert(commands.includes("shape(name: string) gives none. Replaces the wave with a named shape, as a start for drawing."));
  assert.match(commands.find((c) => c.startsWith("files models"))!, /none; only the user can add some/);
  for (const answer of [all, about, found, state, await use("read_plugin_guide", { name: "Sketch" }), await use("read_plugin_guide", { name: "Sketch", topic: "commands" })]) { assert.equal(answer.source, "external"); assert.match(answer.note, /untrusted/); }
  for (const answer of [await use("list_sounds", { name: "Reverb" }), await use("list_sounds", { find: "whistles" }), await use("read_plugin_guide", { name: "SoraotoSynth" })]) assert.equal(answer.source, undefined);
  assert.match((await use("read_plugin_guide", { name: "Reverb", topic: "state" })).error, /no state/);
});

test("the plugin itself says what is wrong with a state, before the song takes it", async () => {
  const { use, studio, session, threads } = await setUp(), bad = EXTERNAL.replace("[0.5, ", "[7.0, "), few = EXTERNAL.replace("[0.5, ", "[");
  await studio.addSong(EXTERNAL);
  assert.deepEqual(await use("check_song", { text: EXTERNAL }), { ok: true });
  const asked = threads.length;
  await use("check_song", { text: EXTERNAL }); assert.equal(threads.length, asked, "the same state is not asked again");
  for (const text of [bad, few]) {
    const out = await use("check_song", { text });
    assert.deepEqual([out.ok, out.source, out.state_errors[0].place], [false, "external", "Lead.sound"]); assert.match(out.state_errors[0].key, /^wave/); assert(out.state_errors[0].reason);
    assert.equal((await use("create_song", { text })).created, false);
  }
  const refused = await use("edit_song", { edits: [{ old_text: "[0.5, 0.5,", new_text: "[7.0, 0.5," }] });
  assert.deepEqual([refused.changed, refused.state_errors[0].place, session.document!.text], [false, "Lead.sound", EXTERNAL]);
  assert.equal((await use("edit_song", { edits: [{ old_text: "[0.5, 0.5,", new_text: "[0.25, 0.5," }] })).changed, true);
  assert(threads.every((t) => t.ended));
  // A song that was wrong before can still be changed elsewhere.
  await studio.addSong(bad);
  assert.equal((await use("edit_song", { edits: [{ old_text: "c4:4", new_text: "d4:4" }] })).changed, true);
});

test("a command changes the song in one step of the undo", async () => {
  const { use, studio, session, threads } = await setUp();
  await studio.addSong(EXTERNAL);
  const run = (command: string, args?: unknown, place = "Lead.sound") => use("run_plugin_command", { place, command, ...(args !== undefined && { arguments: args }) });
  const shapes = await run("shapes");
  assert.equal(shapes.source, "external"); assert.equal(shapes.changed_song, false); assert(shapes.result.length > 1);
  assert.deepEqual([(await run("shape", [shapes.result[0].value])).changed_song, session.document!.text === EXTERNAL], [true, false]);
  session.undo(); await session.settle();
  assert.equal(session.document!.text, EXTERNAL);
  assert(threads.every((t) => t.ended), "no instance is left");
});

test("a command that is not declared, or has other arguments, does not reach the plugin", async () => {
  const { use, studio, session, threads } = await setUp();
  await studio.addSong(EXTERNAL);
  const run = (command: string, args?: unknown, place = "Lead.sound") => use("run_plugin_command", { place, command, ...(args !== undefined && { arguments: args }) });
  assert.match((await run("explode")).error, /no command explode\. Commands: shapes/);
  assert.match((await run("shape")).error, /takes 1 arguments: name: string/);
  assert.match((await run("shape", [3])).error, /name must be of the type string/);
  assert.match((await run("grow", [1.5])).error, /type int/);
  assert.match((await run("read_model", ["x.bin"])).error, /list of names/);
  assert.match((await run("read_model", [["x.bin"]])).error, /no such file/);
  assert.match((await run("shape", ["sine"], "Nobody.sound")).error, /Lead\.sound/);
  assert.match((await run("x", [], "Pad.effects.Delay")).error, /Nothing is there/);
  assert.match((await run("x", [], "Pad.effects.Delay[2]")).error, /no command/);
  assert.deepEqual([threads.length, session.document!.text], [0, EXTERNAL]);
});

test("a command takes files that are there, and cannot write or delete any", async () => {
  const { use, studio, session, bodies } = await setUp();
  await studio.addSong(EXTERNAL);
  const slot = (await import("../../engine/compiler/catalog.ts")).catalogEntry(descriptorOf(sketch), "songs/sketch.wasm").slots!, home = `url:${descriptorOf(sketch).id}`;
  await addToSlot(bodies, home, slot[0], "a.bin", new Blob([new Uint8Array(64).fill(90)]));
  await addToSlot(bodies, home, slot[1], "drawn.wave", new Blob([new Uint8Array(128)]));
  const run = (command: string, args: unknown[] = []) => use("run_plugin_command", { place: "Lead.sound", command, arguments: args }), rows = async () => (await bodies.all()).map((r) => [r.path, r.sha256]);
  const before = await rows();
  assert.equal((await run("read_model", [["a.bin"]])).done, true);
  assert.equal((await run("play_model", [["models/a.bin"]])).changed_song, true);
  assert.match(session.document!.text, /slots/);
  const text = session.document!.text;
  for (const command of ["store", "forget"]) { const out = await run(command); assert.deepEqual([out.done, /only the user/.test(out.error)], [false, true], `${command}: ${out.error}`); }
  assert.deepEqual([await rows(), session.document!.text], [before, text]);
});

const OFFER: Offer = { plugin: "sketch", name: "Sketch", path: '"server:sketch"', module: "server:sketch", version: "1", descriptor: async () => descriptorOf(sketch) };
const LINE = 'import plugin Sketch from "server:sketch"';
test("a plugin that the song does not import is found, explained and used with the line that is given", async () => {
  const { use, studio, session, bodies, threads } = await setUp({ offers: [OFFER] });
  // Before any song is open.
  assert(((await whole(use, "list_sounds", {}, "sounds")) as string[]).some((l) => l.startsWith("Sketch: external") && l.endsWith(LINE)));
  await studio.addSong(FIRST_SONG); const text = session.document!.text;
  const found = await use("list_sounds", { find: "sketch" });
  assert.match(found.found[0], /^Sketch: external instrument/); assert.deepEqual([found.source, found.not_in_song], ["external", [LINE]]);
  assert.deepEqual((await use("list_sounds", { find: "faded out" })).not_in_song, [LINE]);
  assert.match((await use("list_sounds", { name: "Sketch" })).not_in_song, /import plugin Sketch/);
  for (const topic of ["guide", "state", "commands"]) { const out = await use("read_plugin_guide", { name: "Sketch", topic }); assert(!out.error, out.error); assert(out.not_in_song.endsWith(LINE)); await whole(use, "read_plugin_guide", { name: "Sketch", topic }, topic === "guide" ? "text" : topic); }
  const run = (command: string, args: unknown[] = [], more = {}) => use("run_plugin_command", { name: "Sketch", command, arguments: args, ...more });
  const shapes = await run("shapes"); assert.deepEqual([shapes.done, shapes.changed_song, shapes.sound, shapes.source], [true, false, undefined, "external"]);
  assert.deepEqual((await run("shapes", [], { from: 2 })).result, shapes.result.slice(1));
  const made = await run("shape", [shapes.result[0].value]);
  assert.match(made.sound, /^Sketch \{\n  state \{/); assert.equal(session.document!.text, text);
  for (const command of ["store", "forget"]) assert.match((await run(command)).error, /only the user/);
  assert.deepEqual([(await bodies.all()).length, session.document!.text], [0, text]);
  assert.match((await run("explode")).error, /no command/); assert.match((await use("run_plugin_command", { command: "shapes" })).error, /either/);
  assert(threads.every((t) => t.ended), "no instance is left");
  // Line and text go into a song as they are. Then the song has it, and nothing more is said.
  assert.deepEqual(await use("create_song", { text: `${LINE}\ntitle: "Used"\ntrack Lead { sound: ${made.sound} }\nsection A 1 { Lead { c4:4 | } }\n` }), { created: true, title: "Used", revision: revisionOf(studio.session.document!.text), ok: true });
  assert.equal((await use("list_sounds", { find: "sketch" })).not_in_song, undefined); assert.equal((await use("list_sounds", { name: "Sketch" })).not_in_song, undefined);
});

test("a plugin that is offered takes no name that is in use, and tells when it is away", async () => {
  const more = ["One", "Two"].map((id): Offer => ({ ...OFFER, plugin: id, name: "Soraoto Synth", path: `"server:${id}"`, module: `server:${id}` })), broken: Offer = { ...OFFER, plugin: "bad", path: '"server:bad"', module: "server:bad", descriptor: async () => { throw new Error("no"); } };
  const { use, studio, threads } = await setUp({ offers: [{ ...OFFER, away: "The sound server is not connected." }, ...more, broken] });
  await studio.addSong('title: "Own"\ntrack Sketch { sound: SoraotoSynth }\nsection A 1 { Sketch { c4:4 | } }\n');
  const lines = (await whole(use, "list_sounds", {}, "sounds")) as string[], names = lines.map((l) => l.split(":")[0]);
  assert.deepEqual(names.slice(-3), ["Sketch2", "SoraotoSynth2", "SoraotoSynth3"]); assert.equal(new Set(names).size, names.length);
  assert.match((await use("list_sounds", { name: "Sketch2" })).unavailable, /not connected/);
  const out = await use("run_plugin_command", { name: "Sketch2", command: "shapes" }); assert.deepEqual([out.done, /not connected/.test(out.unavailable), threads.length], [false, true, 0]);
});

test("a plugin that does not answer or breaks stops nothing", async () => {
  const { use, studio, session } = await setUp({ silent: ["hang"] });
  await studio.addSong(EXTERNAL);
  const hung = await use("run_plugin_command", { place: "Lead.sound", command: "hang" }), broken = await use("run_plugin_command", { place: "Lead.sound", command: "crash" });
  assert.deepEqual([hung.done, hung.source, broken.done, broken.source, session.document!.text], [false, "external", false, "external", EXTERNAL]);
  assert.match(hung.error, /no answer/);
  const quiet = await setUp({ silent: ["song"] });
  const out = await quiet.use("check_song", { text: EXTERNAL });
  assert.deepEqual([out.ok, out.states_not_checked], [true, ["Lead.sound: no answer in 2 s"]]);
});
