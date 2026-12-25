// What the page does with a song, without a screen, a browser or a sound.
import assert from "node:assert";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { compileSong } from "../scripts/songs.ts";
import { FIRST_SONG } from "../src/core/first-song.ts";
import type { Playing } from "../src/core/player.ts";
import { type Services, SOURCE_KEY, Session } from "../src/core/session.ts";
import type { Made } from "../src/core/song.ts";

/** A session on stand-ins that note what happens in `calls`. */
function setUp({ state = "suspended", source = null as string | null, unsupported = null as string | null } = {}) {
  const calls: string[] = [], kept = new Map(source === null ? [] : [[SOURCE_KEY, source]]), loaded: Made[] = [], saved: { name: string; bytes: Uint8Array }[] = [], pictures: ((now: number) => void)[] = [];
  const status = { position: 0, beat: 0, tail: false, finished: false, underruns: 0, faults: 0, faulty: null as string | null, broken: false };
  const answers = { load: null as Error | null, stop: null as Error | null, update: null as Error | null, slow: 0 };
  const node = (name: string) => ({ connect() {}, disconnect() {}, start: () => calls.push(`${name} starts`), stop: () => calls.push(`${name} stops`), frequency: { value: 0 }, gain: { value: 0 } });
  class Context {
    state = state;
    sampleRate = 48000;
    currentTime = 0;
    destination = {};
    constructor() { calls.push("context"); }
    createOscillator() { return node("oscillator"); }
    createGain() { return node("gain"); }
    async resume() { calls.push("resume"); await null; this.state = "running"; }
    async close() { calls.push("close"); this.state = "closed"; }
  }
  const song: Playing = {
    async play(beat = 0) { calls.push(`play ${beat}`); },
    async update(next) { calls.push("update"); await wait(answers.slow); if (answers.update) throw answers.update; loaded.push(next); },
    async stop() { calls.push("stop"); if (answers.stop) throw answers.stop; },
    mix() { calls.push("mix"); },
    status: () => ({ ...status }),
    meters: () => ({ Bass: 0.5 }),
    async dispose() { calls.push("dispose"); return []; },
  };
  const contexts: Context[] = [];
  const services: Services = {
    compile: (text) => { calls.push("compile"); return compileSong(text); },
    player: {
      unsupported: () => unsupported,
      async load(made) { calls.push("load"); if (answers.load) throw answers.load; loaded.push(made); return song; },
      async render(_made, sampleRate, audible, progress) {
        calls.push(`render ${sampleRate} ${["Bass", "Piano", "Drums"].filter(audible)}`); progress(0.5);
        return { sampleRate, length: 4, numberOfChannels: 2, getChannelData: () => new Float32Array(4) };
      },
    },
    encodeWav: (_sound, bits) => new Uint8Array(bits), encodeOpus: async () => new Uint8Array(1),
    createContext: () => { contexts.push(new Context()); return contexts.at(-1) as unknown as AudioContext; },
    async read(file) {
      if (file === "index.json") return JSON.stringify({ songs: [{ id: "a", title: "A", category: "X", file: "a.soraoto" }, { id: "page", title: "P", category: "Y", file: "p.soraoto" }] });
      return file === "a.soraoto" ? FIRST_SONG.replace("First Song", "A") : "<!doctype html><html></html>";
    },
    save: (bytes, name) => { saved.push({ name, bytes }); },
    storage: { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } },
    painted: async () => {},
    frame: (f) => pictures.push(f), cancelFrame: () => { pictures.length = 0; },
  };
  const session = new Session(services);
  return { session, calls, kept, loaded, saved, status, answers, contexts, picture: (now: number) => pictures.splice(0).forEach((f) => f(now)) };
}
const keyOf = (session: Session) => session.state.status.key;

test("the first visit compiles a song and lists the published ones", async () => {
  const { session, kept } = setUp(), modes: string[] = [];
  session.listen((s) => { if (modes.at(-1) !== s.mode) modes.push(s.mode); });
  await session.start();
  assert.strictEqual(session.state.source, FIRST_SONG);
  assert.strictEqual(session.state.view!.title, "First Song");
  assert.deepStrictEqual(session.state.songs!.map((s) => s.id), ["a", "page"]);
  assert.deepStrictEqual(modes.slice(-2), ["compiling", "idle"]);
  assert.deepStrictEqual([...kept.keys()], ["soraotoDSL.source"], "the browser keeps only the text");
});

test("the text comes back at the next visit", () => assert.strictEqual(setUp({ source: "title: \"Mine\"" }).session.state.source, "title: \"Mine\""));

for (const state of ["suspended", "interrupted"]) test(`Play makes and resumes the ${state} output before it returns`, async () => {
  const { session, calls } = setUp({ state });
  const playing = session.play();
  assert.deepStrictEqual(calls, ["context", "oscillator starts", "resume"], "all of it within the gesture");
  assert.strictEqual(session.state.mode, "compiling", "a second press finds the page busy");
  void session.play();
  await playing;
  assert.strictEqual(session.state.mode, "playing");
  assert.deepStrictEqual(calls.slice(3), ["compile", "load", "play 0"]);
  await session.stop();
});

test("the output is used again, and replaced when it was closed", async () => {
  const { session, contexts, calls } = setUp();
  await session.play(); await session.stop(); await session.play(); await session.stop();
  assert.strictEqual(contexts.length, 1);
  assert.strictEqual(calls.filter((c) => c === "load").length, 1, "an unchanged song keeps its engine");
  contexts[0].state = "closed";
  await session.play();
  assert.strictEqual(contexts.length, 2);
  assert.strictEqual(calls.filter((c) => c === "oscillator starts").length, 3);
  assert(calls.includes("dispose"), "the engine of the closed output ends");
  await session.stop();
});

test("a mistake or a failure brings the page back to idle", async () => {
  const { session, answers, calls } = setUp();
  session.edit("track A { sound: Nothing }\nsection X 1 { A { c4:4 | } }");
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), calls.includes("load")], ["idle", "status.mistakes", false]);
  assert.strictEqual(session.state.diagnostics[0].line, 1);
  session.edit(FIRST_SONG);
  answers.load = new Error("no memory");
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.status.values], ["idle", "status.playFailed", { message: "no memory" }]);
  assert.strictEqual(calls.at(-1), "oscillator stops");
});

test("a page without shared memory compiles and writes MIDI, but does not play or render", async () => {
  const { session, calls, saved } = setUp({ unsupported: "the page needs HTTPS" });
  await session.start();
  await session.play(); await session.render("wav");
  assert(!calls.includes("context") && !calls.some((c) => c.startsWith("render")));
  await session.exportMidi();
  assert.strictEqual(Buffer.from(saved[0].bytes.slice(0, 4)).toString(), "MThd");
});

test("while playing, the place and the meters come beside the state", async () => {
  const { session, status, picture } = setUp(), places: (number | null)[] = [], meters: unknown[] = [];
  let changes = 0;
  session.listenPlace((beat) => places.push(beat)); session.listenMeters((peaks) => meters.push(peaks));
  await session.play();
  session.listen(() => { changes++; });
  const start = performance.now() + 1000;
  [places, meters].forEach((x) => { x.length = 0; });
  for (let i = 0; i < 60; i++) { status.beat = i; picture(start + i * 1000 / 60); }
  assert.strictEqual(changes, 0, "a moving place does not change the state");
  assert(places.length >= 12 && places.length <= 16 && meters.length >= 8 && meters.length <= 11, `${places.length} places, ${meters.length} meters in a second`);
  status.tail = true; picture(start + 2000);
  assert(session.state.tail);
  status.finished = true; picture(start + 3000);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, session.state.tail, keyOf(session), places.at(-1), meters.at(-1)], ["idle", false, "status.finished", null, null]);
});

test("a broken engine ends the song, and one that does not stop is replaced", async () => {
  const { session, status, answers, calls, picture } = setUp();
  await session.play();
  Object.assign(status, { broken: true, faults: 1, faulty: "Reverb" }); picture(performance.now() + 1000);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, keyOf(session)], ["idle", "status.engineStopped"]);
  Object.assign(status, { broken: false, faults: 0 });
  answers.stop = new Error("timeout");
  await session.play(); calls.length = 0; await session.stop();
  assert.deepStrictEqual([session.state.mode, calls.includes("dispose")], ["idle", true]);
});

test("an edit sounds after a pause in typing, and the last one wins", async () => {
  const { session, calls, loaded, answers } = setUp();
  await session.play();
  const text = (bpm: number) => FIRST_SONG.replace("tempo: 124", `tempo: ${bpm}`);
  session.edit(text(90)); await wait(200); session.edit(text(91)); await wait(300);
  assert(!calls.includes("update"), "not while typing");
  answers.slow = 50;
  await wait(120);
  // This edit comes while the last one is being applied.
  session.edit(text(92)); void session.compile();
  await wait(300);
  assert.deepStrictEqual(loaded.map((m) => m.song.tempo[0].a), [124, 91, 92]);
  assert.strictEqual(keyOf(session), "status.applied");

  session.edit(`${text(92)}\nsection Bad 1 { Bass { c4 } }`); await session.compile();
  assert.deepStrictEqual([session.state.mode, keyOf(session)], ["playing", "status.restPlays"]);
  const count = loaded.length;
  session.edit("track ?"); await session.compile();
  assert.deepStrictEqual([loaded.length, keyOf(session), session.state.view!.title], [count, "status.keepsLast", "First Song"]);
  answers.update = new Error("refused");
  session.edit(text(93)); await session.compile();
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.failure], ["playing", "status.notApplied", "refused"]);
  await session.stop();
});

test("mute and solo", async () => {
  const { session, calls } = setUp();
  await session.start();
  session.toggleMute("Bass"); await session.render("wav");
  session.toggleSolo("Bass"); await session.render("opus");
  session.toggleSolo("Bass"); session.toggleMute("Bass"); await session.render("wav");
  assert.deepStrictEqual(calls.filter((c) => c.startsWith("render")), ["render 48000 Piano,Drums", "render 48000 Bass", "render 48000 Bass,Piano,Drums"]);
  await session.play(); session.toggleMute("Piano");
  assert.strictEqual(calls.at(-1), "mix");
  await session.stop();
});

test("exports", async () => {
  const { session, saved, calls } = setUp();
  await session.start();
  await session.play(); await session.stop(); calls.length = 0;
  session.edit(`${FIRST_SONG}\nrender Master { sample_rate: 44.1khz  bit_depth: 16bit }`);
  await session.render("wav"); await session.render("opus"); await session.exportMidi(true);
  assert.deepStrictEqual(calls.filter((c) => /^(dispose|render)/.test(c)), ["dispose", "render 44100 Bass,Piano,Drums", "render 48000 Bass,Piano,Drums"], "the loaded song ends first, and Opus has 48 kHz");
  assert.deepStrictEqual(saved.map((s) => s.name).slice(0, 2), ["First-Song-Master.wav", "First-Song-Master.opus"]);
  assert.strictEqual(saved[0].bytes.length, 16);
  assert.match(saved[2].name, /\.mid$/);
  session.edit("track ?"); await session.render("wav"); await session.exportMidi();
  assert.strictEqual(saved.length, 3, "nothing is exported from a song with a mistake");
});

test("a published song replaces the text", async () => {
  const { session, kept } = setUp();
  await session.start();
  await session.loadPublished("a");
  assert.deepStrictEqual([session.state.view!.title, keyOf(session), kept.get(SOURCE_KEY)], ["A", "status.loaded", session.state.source]);
  await session.loadPublished("page");
  assert.deepStrictEqual([session.state.view!.title, keyOf(session), session.state.mode], ["A", "status.loadFailed", "idle"]);
  await session.play();
  const { source } = session.state;
  await session.loadPublished("a"); await session.exportMidi(); await session.render("wav");
  assert.deepStrictEqual([session.state.mode, session.state.source], ["playing", source], "refused while playing");
  await session.stop();
});

test("the log keeps the last 1200 lines", () => {
  const { session: { log } } = setUp();
  for (let i = 0; i < 1300; i++) log.add("x", { i });
  assert.deepStrictEqual([log.lines.length, JSON.parse(log.lines[0]).i], [1200, 100]);
});
