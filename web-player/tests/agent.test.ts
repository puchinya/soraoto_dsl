// What an AI agent can do with the songs, and how the tools reach the browser.
import assert from "node:assert/strict";
import { test } from "node:test";
import { catalog, compileSong } from "../scripts/songs.ts";
import { LIMIT, type AgentTool, agentTools, offer } from "../src/core/agent.ts";
import { memoryDatabase } from "../src/core/database.ts";
import { Library } from "../src/core/library.ts";
import { type Services, Session } from "../src/core/session.ts";
import { Studio } from "../src/core/studio.ts";
import { FIRST_SONG } from "./first-song.ts";

async function setUp({ maySound = true } = {}) {
  const asked: string[] = [];
  let shown = 0;
  const library = new Library(memoryDatabase());
  const session: Session = new Session({ compile: compileSong, module: (name: string) => studio.textOfModule(name), painted: async () => {}, frame: () => 0, cancelFrame() {} } as unknown as Services);
  const studio: Studio = new Studio(session, library, { read: async (file) => (file === "index.json" ? JSON.stringify({ songs: [{ id: "first", title: "First Song", category: "x", file: "first.soraoto" }] }) : FIRST_SONG) });
  await studio.start();
  await studio.loadSamples();
  const tools = agentTools({ studio, catalog: async () => catalog, compile: compileSong, skill: async (file) => { asked.push(file); return "text"; }, maySound: () => maySound, shown: () => { shown++; } });
  const use = async (name: string, input: Record<string, unknown> = {}): Promise<any> => { const out = await tools.find((t) => t.name === name)!.run(input); assert(JSON.stringify(out).length <= LIMIT, `${name}: ${JSON.stringify(out).length}`); return out; };
  return { tools, use, studio, session, library, asked, shown: () => shown };
}

test("each tool says what it does, in the length that agents take", async () => {
  const { tools } = await setUp();
  for (const { name, description, input } of tools) {
    assert.match(name, /^[a-z_]{1,30}$/);
    assert(description.length <= 500);
    for (const [key, p] of Object.entries(input.properties)) assert(key.length <= 30 && (p as { description: string }).description.length <= 150, `${name}.${key}`);
  }
  assert.deepEqual(tools.filter((t) => t.reads).map((t) => t.name), ["read_soraoto_skill", "list_sounds", "list_songs", "read_song", "check_song"]);
});

test("the skill, the sounds and the songs", async () => {
  const { use, asked } = await setUp();
  await use("read_soraoto_skill"); await use("read_soraoto_skill", { topic: "drums" });
  assert.deepEqual(asked, ["SKILL.md", "references/drums.md"]);
  assert.match((await use("read_soraoto_skill", { topic: "../../x" })).error, /Topics:/);
  assert.deepEqual(asked.length, 2);
  const all = await use("list_sounds");
  assert.match(all.instruments.SuperSynth, /concert_grand/);
  assert.match(all.effects.Reverb, /hall/);
  assert((await use("list_sounds", { name: "SuperSynth" })).more > 0);
  assert.deepEqual((await use("list_sounds", { name: "Limiter", find: "ceiling" })).parameters, ["ceiling: -60..0 db = -1"]);
  assert.match((await use("list_sounds", { name: "Piano" })).error, /SuperSynth/);
  assert.deepEqual((await use("list_songs")).songs, [{ id: "first", title: "First Song", kind: "sample" }]);
});

test("reading: an outline, then every line", async () => {
  const { use, studio, shown } = await setUp();
  assert.match((await use("read_song")).error, /No song is open/);
  assert.match((await use("edit_song", { edits: [{ old_text: "a", new_text: "b" }] })).error, /No song is open/);
  assert.match((await use("open_song", { id: "no" })).error, /No song/);
  assert.deepEqual([await use("open_song", { id: "first" }), shown()], [{ opened: "First Song" }, 1]);
  const { outline, lines } = await use("read_song");
  assert(outline.includes("6 track Bass") && outline.includes("16 section Chorus"), outline);
  let from: number | undefined = 1, text = "";
  while (from) { const part = await use("read_song", { from_line: from }); text += `${text && "\n"}${part.text}`; from = part.next_line; }
  assert.equal(text, studio.session.document!.text);
  assert.match((await use("read_song", { from_line: lines + 1 })).error, /lines 1 to/);
});

test("changing: only what was named, one undo, and no new mistake", async () => {
  const { use, studio, session } = await setUp();
  await use("open_song", { id: "first" });
  const edits = (...pairs: [string, string][]) => ({ edits: pairs.map(([old_text, new_text]) => ({ old_text, new_text })) });
  assert.deepEqual(await use("edit_song", edits(["arrangement { Verse Chorus }", "arrangement { Verse Chorus*2 }"], ["tempo: 124", "tempo: 90"])), { changed: true, ok: true });
  assert.equal(session.document!.text, FIRST_SONG.replace("tempo: 124", "tempo: 90").replace("Verse Chorus }", "Verse Chorus*2 }"));
  assert.equal(session.state.status.key, "said.agentEdited");
  const now = session.document!.text;
  const bad = await use("edit_song", edits(["SuperSynth.pluck_bass", "SuperSynth.no_such"]));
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
  const wrong = await use("create_song", { text: "track A { sound: SuperSynth }\nsection X 1 { A { c4:9 | } }" });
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
