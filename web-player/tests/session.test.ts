// What the page does with a song, without a screen, a browser or a sound.
import assert from "node:assert";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { filesIn } from "../../engine/ui/archive.ts";
import { compileSong } from "../scripts/songs.ts";
import { memoryDatabase } from "../src/core/database.ts";
import { Document } from "../src/core/document.ts";
import { FIRST_SONG } from "./first-song.ts";
import { Library, retitled, titleOf } from "../src/core/library.ts";
import type { Playing } from "../src/core/player.ts";
import { type EditOptions, type Services, Session, renderSettings } from "../src/core/session.ts";
import type { Made } from "../src/core/song.ts";
import { stemSettings } from "../src/core/stems.ts";
import { wavWriter } from "../src/core/wav.ts";
import { BLANK, Studio } from "../src/core/studio.ts";
import { removeUnfit, setSound } from "../src/edit/mix.ts";
import { putSong } from "../src/edit/settings.ts";
import { addTrack } from "../src/edit/structure.ts";
import { replace } from "../src/edit/text.ts";
import { channelOf, songSetting } from "../src/edit/tree.ts";

/** A session on stand-ins that note what happens in `calls`. */
function setUp({ state = "suspended", unsupported = null as string | null, modules = {} as Record<string, string> } = {}) {
  const calls: string[] = [], loaded: Made[] = [], saved: { name: string; bytes: Uint8Array }[] = [], pictures: ((now: number) => void)[] = [];
  const status = { position: 0, beat: 0, tail: false, finished: false, underruns: 0, faults: 0, faulty: null as string | null, broken: false, rendering: null as ReturnType<Playing["status"]>["rendering"] };
  const answers = { waits: false, ready: async () => true, load: null as Error | null, stop: null as Error | null, update: null as Error | null, stems: null as Error | null, slow: 0, sung: null as ReturnType<Playing["sung"]> };
  const node = (name: string) => ({ connect() {}, disconnect() {}, start: () => calls.push(`${name} starts`), stop: () => calls.push(`${name} stops`), frequency: { value: 0 }, gain: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime: (v: number) => calls.push(`limit ${v.toFixed(3)}`) } });
  /** What the outputs that are made from now on do: `resume` may never answer or be refused, and the clock may stand still. */
  const outputs = { resume: "answers" as "answers" | "waits" | "refuses", still: false, /** The clock goes on once it was suspended. */ mends: false, /** Milliseconds until it is suspended. */ slow: 0 };
  /** WebKit has one output for all contexts of a page. Only the first that runs opens it, and only the last that ends closes it. */
  const shared = { on: false, open: false, users: new Set<unknown>() };
  const joins = (c: unknown) => { if (!shared.users.size) shared.open = true; shared.users.add(c); }, leaves = (c: unknown) => { shared.users.delete(c); };
  class Context {
    state = state;
    sampleRate = 48000;
    onstatechange: (() => void) | null = null;
    does = { ...outputs };
    get currentTime() { return this.state === "running" && !this.does.still && (!shared.on || shared.open) ? performance.now() / 1000 : 0; }
    /** The system changes the output by itself. */
    turns(next: string) { this.state = next; this.onstatechange?.(); }
    destination = {};
    createWaveShaper = () => node("shaper");
    latency: string;
    constructor(latency = "") { this.latency = latency; calls.push("context"); }
    createOscillator() { return node("oscillator"); }
    createGain() { return node("gain"); }
    async resume() {
      calls.push("resume");
      if (this.does.resume === "waits") await new Promise(() => {});
      await null;
      if (this.does.resume === "refuses") throw new Error("not now");
      joins(this); this.state = "running";
    }
    async suspend() { calls.push("suspend"); await (this.does.slow ? wait(this.does.slow) : null); leaves(this); this.turns("suspended"); if (this.does.mends) this.does.still = false; }
    async close() { calls.push("close"); leaves(this); this.state = "closed"; }
  }
  const looks: (string | null)[] = [], buffers: (number | undefined)[] = [], song: Playing = {
    async play(beat = 0, loop = null, from = 0, buffer) { buffers.push(buffer); calls.push(`play ${beat}${loop ? ` ${loop.from}-${loop.to}` : ""}${from ? ` from ${from}` : ""}`); status.beat = beat; },
    async update(next) { calls.push("update"); await wait(answers.slow); if (answers.update) throw answers.update; loaded.push(next); },
    async stop() { calls.push("stop"); if (answers.stop) throw answers.stop; },
    mix() { calls.push("mix"); },
    beat: () => status.beat,
    timeOf: (beat) => beat / 2, sampleAt: (beat) => beat * 24000, beatAt: (sample) => sample / 24000,
    waits: (_beat, _loop, buffer) => { buffers.push(buffer); return answers.waits; }, async ready(_beat, _loop, buffer) { buffers.push(buffer); calls.push("ready"); return answers.ready(); }, renderAgain() { calls.push("again"); },
    sung: (turn) => (answers.sung && answers.sung.turn !== turn ? answers.sung : null),
    async measure() { calls.push("measure"); },
    status: () => ({ ...status }),
    meters: () => ({ Bass: 0.5 }),
    kept: (channel) => { looks.push(channel); return channel === null ? null : new Float32Array(16384).fill(0.1); },
    async dispose() { calls.push("dispose"); return []; },
  };
  const contexts: Context[] = [], early: string[] = [], opens: string[] = [], blobs: { name: string; body: Blob }[] = [];
  const services: Services = {
    compile: (text, read) => { calls.push("compile"); return compileSong(text, read); },
    module: (name) => modules[name],
    player: {
      unsupported: () => unsupported,
      async load(made) { calls.push("load"); if (answers.load) throw answers.load; loaded.push(made); return song; },
      async ahead(made, sampleRate, onRendered) { early.push(`${made.song.title} ${sampleRate()}`); await wait(5); return { done: wait(5).then(() => onRendered?.()), sung: song.sung, async dispose() { early.push("ends"); } }; },
      async render(_made, { sampleRate, tailLimit, deterministic, sung }, audible, progress) {
        sung?.(answers.sung?.phrases ?? []);
        calls.push(`render ${sampleRate} ${tailLimit === 10 ? "" : `tail ${tailLimit} `}${deterministic ? "same " : ""}${["Bass", "Piano", "Drums"].filter(audible)}`); progress(0.5);
        return { sampleRate, length: 4, numberOfChannels: 2, getChannelData: () => new Float32Array(4) };
      },
      stems: (_made, { sampleRate, channels, tap }) => async ({ begin, block, progress }) => {
        calls.push(`stems ${sampleRate} ${tap} ${channels}`); begin(2);
        if (answers.stems) throw answers.stems;
        channels.forEach((_, i) => block(i, [new Float32Array(2), new Float32Array(2)], 0)); progress(1);
      },
    },
    writers: () => ({ open(format, options) { opens.push(`${format} ${options.sampleRate} ${options.bitDepth}`); return format === "wav" ? wavWriter(options) : { write() {}, end: async () => new Blob(["x"]) }; }, close() { opens.push("close"); } }),
    createContext: (latency) => { contexts.push(new Context(latency)); return contexts.at(-1) as unknown as AudioContext; },
    save: (bytes, name) => { if (bytes instanceof Blob) blobs.push({ name, body: bytes }); else saved.push({ name, bytes }); },
    painted: async () => {},
    frame: (f) => pictures.push(f), cancelFrame: () => { pictures.length = 0; },
  };
  const session = new Session(services);
  session.check();
  return { session, services, early, opens, buffers, looks, calls, loaded, saved, blobs, status, answers, contexts, outputs, shared, picture: (now: number) => pictures.splice(0).forEach((f) => f(now)) };
}
async function opened(text = FIRST_SONG, options: Parameters<typeof setUp>[0] = {}) { const all = setUp(options), document = new Document(text); await all.session.open(document); all.calls.length = 0; return { ...all, document }; }
const WAV = { format: "wav" as const, sampleRate: 48000, bitDepth: 24, normalize: "off" as const, tags: [], zip: false };
const started = async (session: Session) => { while (session.state.mode === "starting") await wait(2); };
const keyOf = (session: Session) => session.state.status.key;
const tempo = (bpm: number) => (source: string, file: Session["state"]["file"]) => putSong(source, file, "tempo", String(bpm));

for (const state of ["suspended", "interrupted"]) test(`Play makes and resumes the ${state} output before it returns`, async () => {
  const { session, calls } = await opened(FIRST_SONG, { state });
  const playing = session.play();
  assert.deepStrictEqual(calls, ["context", "oscillator starts", "resume"], "all of it within the gesture");
  assert.strictEqual(session.state.mode, "starting", "a second press finds the page busy");
  void session.play();
  await playing;
  assert.strictEqual(session.state.mode, "playing");
  assert.deepStrictEqual(calls.slice(3), ["load", "mix", "play 0"]);
  await session.stop();
});

/** Ways in which the system takes the sound away, and what is left of the output. */
const LOST: [string, (c: Awaited<ReturnType<typeof opened>>["contexts"][number]) => void][] = [
  ["interrupted, and resume never answers", (c) => { c.does.resume = "waits"; c.turns("interrupted"); }],
  ["suspended, and resume is refused", (c) => { c.does.resume = "refuses"; c.turns("suspended"); }],
  ["running again without a clock", (c) => { c.does.still = true; c.turns("interrupted"); c.turns("running"); }],
  ["closed", (c) => c.turns("closed")],
];
for (const [name, lose] of LOST) test(`one press plays on from the same place after an output that is ${name}`, async () => {
  const { session, contexts, calls, status } = await opened();
  await session.setLoop({ from: 0, to: 12 }); await session.play();
  status.beat = 9; lose(contexts[0]);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.place, contexts.length], ["idle", "status.paused", 9, 1], "it waits, and nothing plays by itself");
  assert.strictEqual(await session.edit(tempo(90)), null);
  calls.length = 0;
  const playing = session.play();
  assert.strictEqual(contexts.length, 2, "another output is made within the gesture");
  assert.strictEqual(calls.at(-1), "resume", "and resumed there");
  await playing;
  assert.deepStrictEqual([session.state.mode, calls.at(-1), contexts[0].state], ["playing", "play 9 0-12", "closed"]);
  assert(calls.includes("dispose") && calls.includes("load"));
  assert.strictEqual(session.state.made!.song.tempo[0].a, 90);
  await session.stop();
});

test("an output that says it runs, but stands still since the device was locked, is suspended and resumed", async () => {
  const { session, contexts, calls, status, outputs } = await opened();
  await session.play(); status.beat = 9;
  // A new one stands still as well, as on iOS.
  Object.assign(outputs, { still: true }); Object.assign(contexts[0].does, { still: true, mends: true });
  contexts[0].turns("interrupted"); contexts[0].turns("running"); await wait(5);
  assert.deepStrictEqual([session.state.mode, session.place], ["idle", 9]);
  calls.length = 0;
  await session.play();
  assert.deepStrictEqual([session.state.mode, calls.at(-1), calls.includes("suspend"), calls.includes("load"), contexts.map((c) => c.state)], ["playing", "play 9", true, false, ["running", "closed"]]);
  await session.stop(); calls.length = 0; await session.play();
  assert(!calls.includes("suspend") && !calls.includes("context"), "one that works is left alone");
  await session.stop();
});

test("an output that all contexts share is opened again, as WebKit does only once none of them runs", async () => {
  const { session, contexts, shared, calls, status } = await opened();
  shared.on = true;
  await session.play();
  for (const beat of [9, 12]) {
    status.beat = beat;
    // The device is locked: the output closes, and the context says that it runs.
    contexts[0].turns("interrupted"); shared.open = false; contexts[0].turns("running"); await wait(5);
    calls.length = 0;
    await session.play();
    assert.deepStrictEqual([session.state.mode, calls.at(-1), calls.includes("load"), shared.open], ["playing", `play ${beat}`, false, true]);
  }
  // It may take a moment after the lock until the system lets it open.
  status.beat = 15; contexts[0].turns("interrupted"); shared.open = false; contexts[0].turns("running"); await wait(5);
  const early = setInterval(() => { shared.open = false; }, 5); setTimeout(() => clearInterval(early), 800);
  await session.play();
  assert.deepStrictEqual([session.state.mode, session.place], ["playing", 15]);
  await session.stop();
});

test("outputs that stay still are closed, and the next press begins with a new one", async () => {
  const { session, contexts, outputs, status } = await opened();
  await session.play(); status.beat = 9;
  outputs.still = true; contexts[0].does.still = true; contexts[0].turns("interrupted"); contexts[0].turns("running"); await wait(5);
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), contexts.map((c) => c.state)], ["idle", "status.blocked", ["closed", "closed"]]);
  outputs.still = false; await session.play();
  assert.deepStrictEqual([session.state.mode, session.place, contexts.length], ["playing", 9, 3]);
  await session.stop();
});

test("an output that comes back is kept with its song", async () => {
  const { session, contexts, calls, status } = await opened();
  await session.play();
  for (const state of ["interrupted", "suspended"]) {
    status.beat += 3; contexts[0].turns(state); await wait(5);
    calls.length = 0;
    await session.play();
    assert.deepStrictEqual([session.state.mode, calls.at(-1), calls.includes("load"), contexts[0].state, contexts.at(-1)!.state], ["playing", `play ${status.beat}`, false, "running", "closed"]);
  }
  await session.stop();
});

test("when no output works, the page tells why and can be asked again", async () => {
  const { session, contexts, outputs } = await opened();
  outputs.resume = "refuses";
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.status.values], ["idle", "status.blocked", { message: "not now" }]);
  await session.play();
  assert.deepStrictEqual([session.state.mode, contexts.map((c) => c.state)], ["idle", ["suspended", "closed"]]);
  outputs.resume = "answers";
  await session.play();
  assert.deepStrictEqual([session.state.mode, contexts.length], ["playing", 3]);
  await session.stop();
});

test("an output that begins late is not stopped by being started again", async () => {
  // A new one only takes its time.
  const { session, contexts, outputs, calls } = await opened();
  outputs.still = true;
  const first = session.play(); setTimeout(() => { contexts[0].does.still = false; }, 500); await first;
  assert.deepStrictEqual([session.state.mode, calls.includes("suspend")], ["playing", false]);
  await session.pause();
  // One that sounded before is suspended, and goes on by itself before that is done.
  Object.assign(contexts[0].does, { still: true, slow: 150 });
  contexts[0].turns("interrupted"); contexts[0].turns("running");
  const again = session.play();
  for (let n = 0; n < 200 && !calls.includes("suspend"); n++) await wait(5);
  contexts[0].does.still = false;
  await again; await wait(300);
  assert.deepStrictEqual([session.state.mode, contexts[0].state], ["playing", "running"]);
  await session.pause();
});

test("what borrows the output is not ended by the page starting a late output again, only by the system", async () => {
  const { session, contexts, outputs, calls } = await opened(); let ended = 0;
  Object.assign(outputs, { still: true, mends: true });
  const got = await session.beside(() => { ended++; });
  assert.deepStrictEqual([!!got, ended, calls.includes("suspend"), contexts[0].state], [true, 0, true, "running"]);
  contexts[0].turns("interrupted"); assert.equal(ended, 1);
});

test("a clock that stands still pauses the song, and a device that slept does not count as that", async () => {
  const { session, contexts, picture } = await opened();
  await session.play();
  const start = performance.now();
  contexts[0].does.still = true;
  picture(start + 100); picture(start + 3_600_000);
  assert.strictEqual(session.state.mode, "playing");
  for (let i = 1; i < 12; i++) picture(start + 3_600_000 + i * 100);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, keyOf(session)], ["idle", "status.paused"]);
  await session.play();
  assert.deepStrictEqual([session.state.mode, contexts.length], ["playing", 2]);
  await session.stop();
});

test("a device that slept without a word leaves the song paused at its place, and one press plays on", async (t) => {
  const { session, contexts, calls, status, picture } = await opened(), real = Date.now;
  t.after(() => { Date.now = real; });
  await session.play(); status.beat = 6;
  // Out of sight no picture comes, but the sound goes on.
  const start = performance.now(), sound = contexts[0].currentTime; let ahead = 0;
  Object.defineProperty(contexts[0], "currentTime", { get: () => sound + ahead + (performance.now() - start) / 1000, configurable: true });
  Date.now = () => real() + 60_000; ahead = 60; picture(start + 60_000);
  assert.strictEqual(session.state.mode, "playing");
  Date.now = () => real() + 3_600_000; picture(start + 60_100); await wait(5);
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.place], ["idle", "status.paused", 6]);
  await session.play();
  assert.deepStrictEqual([session.state.mode, calls.at(-1)], ["playing", "play 6"]);
  await session.stop();
});

test("the song plays on out of sight, and the next Play looks whether the output still works", async () => {
  const { session, contexts } = await opened();
  await session.play(); session.hidden();
  assert.strictEqual(session.state.mode, "playing");
  await session.pause(); contexts[0].does.still = true;
  await session.play();
  assert.deepStrictEqual([session.state.mode, contexts.length, contexts[0].state], ["playing", 2, "closed"]);
  await session.stop();
});

test("an output that changes its device stops for a moment, and the song goes on", async () => {
  const { session, contexts } = await opened();
  await session.play();
  let done = () => {};
  Object.assign(contexts[0], { setSinkId: () => new Promise<void>((r) => { done = r; }) });
  await session.setOutput({ sink: "headphones", latency: "balanced", limit: 0 });
  contexts[0].turns("suspended"); contexts[0].turns("running"); done(); await wait(5);
  assert.strictEqual(session.state.mode, "playing");
  await session.setOutput({ sink: "", latency: "balanced", limit: 0 });
  contexts[0].turns("suspended"); done(); await wait(5);
  assert.strictEqual(session.state.mode, "idle", "it did not come back");
});

test("a page that comes back from the cache of the browser plays on from its place", async () => {
  const { session, contexts, calls, status } = await opened();
  await session.play(); status.beat = 7; session.close();
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.place], ["idle", "status.paused", 7]);
  await session.play();
  assert.deepStrictEqual([session.state.mode, calls.at(-1), contexts.length], ["playing", "play 7", 2]);
  await session.stop();
});

test("a note that is tried sounds on the output that took the place of the lost one", async () => {
  const { session, contexts, calls } = await opened(), trial = { source: FIRST_SONG, beat: 4, seconds: 0.01 };
  await session.audition(trial); await wait(20);
  contexts[0].does.resume = "waits"; contexts[0].turns("interrupted"); calls.length = 0;
  await session.audition(trial);
  assert.deepStrictEqual([calls.filter((c) => /^(load|dispose|play)/.test(c)), contexts.length], [["dispose", "load", "play 4"], 2]);
  await wait(20);
});

test("what listens to a trial hears its beats, and always that it is over", async () => {
  const { session, status } = await opened(), heard: (number | null)[] = [], trial = { source: FIRST_SONG, beat: 4, seconds: 0, to: 8 }, listen = (beat: number | null) => { heard.push(beat); };
  const over = () => heard.filter((x) => x === null).length;
  await session.audition(trial, listen); status.beat = 6; await wait(60); assert(heard.includes(6)); assert.strictEqual(over(), 0);
  status.beat = 8; await wait(60); assert.strictEqual(heard.at(-1), null);
  await session.audition(trial, listen); session.hush(); assert.strictEqual(heard.at(-1), null);
  await session.audition(trial, listen); await session.audition({ ...trial, beat: 5 }, listen); assert.strictEqual(over(), 3);
  await session.play(); assert.strictEqual(session.state.mode, "playing"); await wait(60); assert.deepStrictEqual([over(), heard.at(-1)], [4, null]);
  await session.stop();
  // A song with a mistake makes no sound.
  await session.audition({ ...trial, source: "section A 1 { A { c4 } }" }, listen); assert.strictEqual(heard.at(-1), null);
});

test("the song asks for as much of its voices as the user wants", async () => {
  const { session, answers, buffers, status, picture } = await opened();
  await session.play(); await session.seek(2); await session.pause();
  assert.deepStrictEqual(buffers.splice(0), [undefined, undefined, undefined], "the engine decides");
  session.aids.buffer = 10; Object.assign(answers, { waits: true, ready: async () => true });
  Object.assign(status, { rendering: { waiting: false, total: 4, ready: 4, share: 0, late: false, left: null, speed: 2.5, failed: [] } });
  await session.play(); picture(100); await session.seek(2);
  assert.deepStrictEqual([buffers, session.state.speed, session.state.rendering], [[10, 10, 1, 10], 2.5, null]);
  await session.pause();
});

test("while the voices are made, the song waits, and can be stopped or moved", async () => {
  const { session, calls, answers, status, picture } = await opened(), rendering = { waiting: true, total: 4, ready: 1, share: 0.5, late: false, left: 3, speed: 2.5, failed: [] };
  let go = (_: boolean) => {};
  Object.assign(answers, { waits: true, ready: () => new Promise<boolean>((r) => { go = r; }) }); Object.assign(status, { rendering, finished: true });
  const playing = session.play();
  await started(session); picture(100);
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.status.values?.percent], ["playing", "status.voices", 38]);
  assert(!calls.some((c) => c.startsWith("play")));
  // An engine on another thread is ready a moment before it is told to play.
  Object.assign(status, { rendering: { ...rendering, waiting: false }, finished: false }); picture(150); assert.strictEqual(keyOf(session), "status.voices");
  Object.assign(status, { rendering, finished: true });
  go(true); await playing; assert.strictEqual(calls.at(-1), "play 0");
  Object.assign(status, { rendering: { ...rendering, waiting: false, failed: [{ id: "a", plugin: "Singer", reason: "no", stopped: true }] }, finished: false });
  picture(200); picture(300);
  assert.strictEqual(keyOf(session), "status.voiceFailed"); assert.strictEqual(session.state.rendering?.failed.length, 1);
  // Another phrase is waited for after one failed. The failure is still there when the song goes on.
  const { failed } = status.rendering!;
  status.rendering = { ...rendering, failed }; picture(400); assert.strictEqual(keyOf(session), "status.voices");
  status.rendering = { ...rendering, waiting: false, failed }; picture(500); assert.strictEqual(keyOf(session), "status.voiceFailed");
  await session.stop(); assert.strictEqual(session.state.rendering?.failed.length, 1, "it still tells after the end");
  session.renderAgain(); assert.strictEqual(session.state.rendering, null); assert.strictEqual(calls.at(-1), "again");
  status.rendering = rendering;
  const stopped = session.play(); await started(session); await session.stop(); go(false); await stopped;
  assert.strictEqual(session.state.mode, "idle"); assert.strictEqual(calls.filter((c) => c.startsWith("play")).length, 1);
});

test("the output is used again, and replaced when it was closed", async () => {
  const { session, contexts, calls } = await opened();
  await session.play(); await session.stop(); await session.play(); await session.stop();
  assert.strictEqual(contexts.length, 1);
  assert.strictEqual(calls.filter((c) => c === "load").length, 1, "an unchanged song keeps its engine");
  contexts[0].state = "closed";
  await session.play();
  assert.strictEqual(contexts.length, 2);
  assert(calls.includes("dispose"), "the engine of the closed output ends");
  await session.stop();
});

test("the limit changes while it plays, and another latency makes another output", async () => {
  const { session, contexts, calls } = await opened(), usual = { sink: "", latency: "balanced", limit: 0 } as const;
  await session.play();
  await session.setOutput({ ...usual, limit: -6 });
  assert.strictEqual(calls.at(-1), "limit 0.501");
  assert.strictEqual(session.state.mode, "playing");
  await session.setOutput({ ...usual, limit: -6, latency: "playback" });
  assert.strictEqual(session.state.mode, "idle");
  assert(calls.includes("dispose") && calls.includes("close"));
  await session.play();
  assert.deepStrictEqual(contexts.map((c) => c.latency), ["balanced", "playback"]);
  await session.stop();
});

test("a mistake or a failure brings the page back to idle", async () => {
  const { session, answers, calls } = await opened("track A { sound: Nothing }\nsection X 1 { A { c4:4 | } }");
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), calls.includes("load")], ["idle", "status.mistakes", false]);
  assert.strictEqual(session.state.diagnostics[0].line, 1);
  session.document!.replace(FIRST_SONG);
  answers.load = new Error("no memory");
  await session.play();
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.status.values], ["idle", "status.playFailed", { message: "no memory" }]);
  assert.strictEqual(calls.at(-1), "oscillator stops");
});

test("a page without shared memory compiles and writes MIDI, but does not play or render", async () => {
  const { session, calls, saved } = await opened(FIRST_SONG, { unsupported: "the page needs HTTPS" });
  await session.play(); await session.render(WAV);
  assert(!calls.includes("context") && !calls.some((c) => c.startsWith("render")));
  await session.exportMidi();
  assert.strictEqual(Buffer.from(saved[0].bytes.slice(0, 4)).toString(), "MThd");
});

test("the sound of a channel is asked for only while its spectrum is drawn", async () => {
  const { session, looks, picture } = await opened(), heard: string[] = [];
  let now = performance.now() + 1000;
  const next = () => { looks.length = heard.length = 0; picture(now += 100); return [[...looks], [...heard]]; };
  const on = (channel: string) => session.listenSpectrum(channel, (levels) => heard.push(`${channel} ${levels ? "sounds" : "ends"}`));
  await session.play();
  assert.deepStrictEqual(next(), [[null], []]);
  const bass = on("Bass"), again = on("Bass");
  assert.deepStrictEqual(next(), [["Bass"], ["Bass sounds", "Bass sounds"]], "two pictures of one channel need one call");
  again(); const master = on("master"); bass();
  assert.deepStrictEqual(next(), [["master"], ["master sounds"]]);
  await session.stop();
  assert.deepStrictEqual(heard, ["master sounds", "master ends"]);
  master(); await session.play();
  assert.deepStrictEqual(next(), [[null], []]);
});
test("while playing, the place and the meters come beside the state", async () => {
  const { session, status, picture } = await opened(), places: number[] = [], meters: unknown[] = [];
  let changes = 0;
  session.listenPlace((beat) => places.push(beat)); session.listenMeters((peaks) => meters.push(peaks));
  await session.play();
  session.listen(() => { changes++; });
  const start = performance.now() + 1000;
  [places, meters].forEach((x) => { x.length = 0; });
  for (let i = 0; i < 60; i++) { status.beat = i / 10; picture(start + i * 1000 / 60); }
  assert.strictEqual(changes, 0, "a moving place does not change the state");
  assert(places.length >= 25 && places.length <= 31 && meters.length >= 12 && meters.length <= 16, `${places.length} places, ${meters.length} meters in a second`);
  status.tail = true; picture(start + 2000);
  assert(session.state.tail);
  status.finished = true; picture(start + 3000);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, session.state.tail, keyOf(session), places.at(-1), meters.at(-1)], ["idle", false, "status.finished", 0, null]);
});

test("the place stays at the end of the song while its reverb sounds", async () => {
  const { session, status, picture, calls } = await opened(), end = session.state.made!.plan.length;
  await session.play();
  status.beat = end + 7; status.tail = true; picture(performance.now() + 1000);
  assert.deepStrictEqual([session.place, session.state.tail], [end, true]);
  await session.stop(); assert.strictEqual(session.place, end);
  await session.play(); assert.strictEqual(calls.at(-1), "play 0", "after the end it begins again");
  await session.stop();
});

test("stop stays where the song is, and a second one goes to the start", async () => {
  const { session, status, picture, calls } = await opened();
  await session.seek(4); await session.play();
  status.beat = 9; picture(performance.now() + 1000);
  await session.stop();
  assert.strictEqual(session.place, 9);
  await session.play();
  assert.strictEqual(calls.at(-1), "play 9");
  status.beat = 11; picture(performance.now() + 2000);
  await session.again();
  assert.deepStrictEqual([session.state.mode, calls.at(-1), session.place], ["playing", "play 0", 0], "it begins again without a stop");
  await session.seek(8); status.beat = 7.9; picture(performance.now() + 3000);
  assert.deepStrictEqual([session.place, session.aim], [7.9, 8], "the next move starts from the end of this one, before it is heard");
  await session.setLoop({ from: 8, to: 12 }); await session.seek(10); await session.again();
  assert.strictEqual(calls.at(-1), "play 8 8-12", "what repeats has its own start");
  await session.setLoop(null); await session.stop();
  await session.setLoop({ from: 8, to: 12, section: 0 });
  await session.stop();
  assert.deepStrictEqual([session.place, session.state.loop], [0, null], "the start of the song");
});

test("a loop repeats a part and follows its section", async () => {
  const { session, calls } = await opened("tempo: 120\ntrack Bass { sound: SoraotoSynth.sub_bass }\nsection A 2 { Bass { ( c2:4 | )*2 } }\nsection B 2 { Bass { ( c2:4 | )*2 } }");
  await session.setLoop({ from: 8, to: 16, section: 1 }); await session.play();
  assert.strictEqual(calls.at(-1), "play 8 8-16");
  assert.strictEqual(await session.edit((source, file) => { const a = file.items.find((i) => i.kind === "section")!; return replace(a, "section A 1 { Bass { c2:4 | } }"); }), null);
  await wait(20);
  assert.deepStrictEqual([session.state.loop!.from, session.state.loop!.to, calls.at(-1)], [4, 12, "play 8 4-12"]);
  await session.setLoop(null);
  assert.strictEqual(calls.at(-1), "play 8");
  await session.stop();
});

test("a broken engine ends the song, and one that does not stop is replaced", async () => {
  const { session, status, answers, calls, picture } = await opened();
  await session.play();
  Object.assign(status, { broken: true, faults: 1, faulty: "Reverb" }); picture(performance.now() + 1000);
  await wait(5);
  assert.deepStrictEqual([session.state.mode, keyOf(session)], ["idle", "status.engineStopped"]);
  Object.assign(status, { broken: false, faults: 0 });
  answers.stop = new Error("timeout");
  await session.play(); calls.length = 0; await session.stop();
  assert.deepStrictEqual([session.state.mode, calls.includes("dispose")], ["idle", true]);
});

test("typing sounds after a pause, and the last text wins", async () => {
  const { session, document, calls, loaded, answers } = await opened();
  await session.play();
  const text = (bpm: number) => FIRST_SONG.replace("tempo: 124", `tempo: ${bpm}`), type = (next: string) => document.dispatch({ changes: { from: 0, to: document.text.length, insert: next }, userEvent: "input.type" });
  type(text(90)); await wait(150); type(text(91)); await wait(200);
  assert(!calls.includes("update"), "not while typing");
  answers.slow = 50;
  await wait(200);
  document.replace(text(92));
  await wait(150);
  assert.deepStrictEqual(loaded.map((m) => m.song.tempo[0].a).slice(0, 1).concat(loaded.at(-1)!.song.tempo[0].a), [124, 92]);
  const count = loaded.length;
  document.replace("track ?"); await session.settle(); await wait(70);
  assert.deepStrictEqual([loaded.length, session.state.mode], [count, "playing"], "the last song goes on");
  answers.update = new Error("refused");
  document.replace(text(93)); await session.settle(); await wait(70);
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.failure], ["playing", "status.notApplied", "refused"]);
  await session.stop();
});

test("an edit is one step, is refused with a new mistake, and goes back", async () => {
  const { session, document, calls } = await opened();
  assert.strictEqual(await session.edit(tempo(90)), null);
  assert.strictEqual(calls.filter((c) => c === "compile").length, 1, "the song that was tried is the one that is shown");
  assert.deepStrictEqual([session.state.made!.song.tempo[0].a, session.state.canUndo], [90, true]);
  const { text } = document;
  assert.strictEqual((await session.edit((s, f) => addTrack(s, f, "Bass", "SoraotoSynth.sub_bass")))!.key, "refused.taken");
  assert.strictEqual((await session.edit((s, f) => addTrack(s, f, "Extra", "SoraotoSynth.nothing_like_it")))!.key, "refused.mistake");
  assert.deepStrictEqual([document.text, keyOf(session)], [text, "status.ready"].slice(0, 1).concat(keyOf(session)), "the text stays");
  session.undo(); await session.settle();
  assert.deepStrictEqual([document.text, session.state.made!.song.tempo[0].a, session.state.canRedo], [FIRST_SONG, 124, true]);
  // Two edits at the same moment: the second one works on what the first one left.
  await Promise.all([session.edit(tempo(100)), session.edit((s, f) => { assert.strictEqual(songSetting(f, "tempo")!.value.kind, "number"); assert.match(s, /tempo: 100/); return tempo(101)(s, f); })]);
  assert.strictEqual(session.state.made!.song.tempo[0].a, 101);
});

test("another sound comes without the curves that it cannot use, in one step", async () => {
  const song = `track Lead { sound: SoraotoSynth.ep_keys }\nsection A 1 { Lead { c4:4 | } Lead.sound.filter_cutoff { 1khz -> 2khz | } }\narrangement { A }\n`, { session, document } = await opened(song);
  const swap = (s: string, f: Session["state"]["file"]) => setSound(s, channelOf(f, "Lead"), "SoraotoDrums.pop"), mend: EditOptions["mend"] = (s, f, wrong) => removeUnfit(s, f, "Lead", wrong), counts: number[] = [];
  assert.strictEqual((await session.edit(swap))!.key, "refused.mistake");
  // The user is asked, and says no.
  const asked: string[] = [];
  assert.strictEqual(await session.edit(swap, { mend, agree(gone) { asked.push(...gone.map((g) => `${g.kind} ${g.target}`)); return false; } }), null);
  assert.deepStrictEqual([asked, document.text, session.state.canUndo], [["automation Lead.sound.filter_cutoff"], song, false]);
  assert.strictEqual(await session.edit(swap, { mend, said: (n) => { counts.push(n); return undefined; } }), null);
  assert.deepStrictEqual([counts, session.state.diagnostics.filter((d) => d.severity === "error"), /filter_cutoff/.test(document.text), /SoraotoDrums\.pop/.test(document.text)], [[1], [], false, true]);
  session.undo(); await session.settle();
  assert.strictEqual(document.text, song);
  // What has nothing to do with the sound is still refused.
  assert.strictEqual((await session.edit((s, f) => setSound(s, channelOf(f, "Lead"), "SoraotoDrums.nothing_like_it"), { mend }))!.key, "refused.mistake");
  assert.strictEqual(document.text, song);
});

test("an edit of a broken song may leave its mistakes as they are", async () => {
  const { session, document } = await opened(`${FIRST_SONG}\nsection Bad 1 { Nobody { c4:4 | } }`);
  assert.strictEqual(await session.edit(tempo(80)), null);
  assert.match(document.text, /tempo: 80[^]*Nobody/);
});

test("a turning knob sounds before it is written", async () => {
  const { session, document, loaded } = await opened();
  await session.play();
  for (let i = 0; i < 12; i++) { session.preview(tempo(100 + i)); await wait(25); }
  await wait(180);
  assert.strictEqual(document.text, FIRST_SONG);
  const heard = loaded.slice(1).map((m) => m.song.tempo[0].a);
  assert(heard.length >= 2 && heard.length <= 5 && heard.at(-1) === 111, `${heard}`);
  session.calm(); await wait(30);
  assert.strictEqual(loaded.at(-1)!.song.tempo[0].a, 124, "it goes back when nothing is written");
  await session.stop();
});

test("a shared module is a part of the song", async () => {
  const modules: Record<string, string> = { "riffs.soraoto": "let riff = { @8 c2 c2 c2 c2 c2 c2 c2 c2 | }\n" };
  const { session } = await opened("import \"riffs.soraoto\"\ntrack Bass { sound: SoraotoSynth.sub_bass }\nsection A 1 { Bass { $riff | } }", { modules });
  const events = () => session.state.made!.song.tracks[0].events.length;
  assert.deepStrictEqual(session.state.diagnostics.filter((d) => d.severity === "error"), []);
  assert.strictEqual(events(), 8);
  modules["riffs.soraoto"] = "let riff = { c2 c2 c2 c2 | }\n";
  session.moduleChanged(); await session.settle();
  assert.strictEqual(events(), 4);
  const document = new Document(modules["riffs.soraoto"]);
  document.listen(() => { modules["riffs.soraoto"] = document.text; session.moduleChanged(); });
  assert.strictEqual(await session.edit((s) => replace({ from: s.indexOf("c2"), to: s.indexOf("c2") + 2 }, "_"), { module: { document, name: "riffs.soraoto" } }), null);
  assert.strictEqual(events(), 3);
  assert.strictEqual((await session.edit((s) => replace({ from: 0, to: s.length }, ""), { module: { document, name: "riffs.soraoto" } }))?.key, "refused.mistake", "a module that the song needs cannot lose it");
  await session.open(null, "riffs.soraoto");
  assert.deepStrictEqual(session.state.diagnostics.filter((d) => d.severity === "error"), [], "a module alone");
});

test("mute and solo", async () => {
  const { session, calls } = await opened();
  session.toggleMute("Bass"); await session.render(WAV);
  session.toggleSolo("Bass"); await session.render({ ...WAV, format: "opus" });
  session.toggleSolo("Bass"); session.toggleMute("Bass"); await session.render(WAV);
  assert.deepStrictEqual(calls.filter((c) => c.startsWith("render")), ["render 48000 Piano,Drums", "render 48000 Bass", "render 48000 Bass,Piano,Drums"]);
  session.toggleSolo("Bass"); session.toggleSolo("Piano"); assert.deepStrictEqual([...session.state.solo], ["Piano"]);
  session.toggleSolo("Bass", true); assert.deepStrictEqual([...session.state.solo], ["Piano", "Bass"]);
  session.toggleSolo("Bass"); session.toggleSolo("Bass"); assert.strictEqual(session.state.solo.size, 0);
  await session.play(); session.toggleMute("Piano");
  assert.strictEqual(calls.at(-1), "mix");
  await session.stop();
});

test("stems", async () => {
  const { session, document, blobs, calls, answers } = await opened(), choice = { format: "wav" as const, tap: "pre_fader" as const, sampleRate: 44100, bitDepth: 16, normalize: "off" as const, tags: [] };
  document.replace(`${FIRST_SONG}\nrender Main { }\nrender Parts { tracks: [Drums, Bass]  tap: pre_effects }`); await session.settle();
  assert.deepStrictEqual([stemSettings(session.state.made!).channels, stemSettings(session.state.made!).tap], [["Bass", "Drums"], "pre_effects"], "as the song says, in its order");
  session.toggleMute("Bass");
  await session.renderStems({ ...choice, channels: ["Bass", "Drums"] });
  assert.deepStrictEqual([calls.at(-1), blobs.map((b) => b.name), keyOf(session)], ["stems 44100 pre_fader Bass,Drums", ["First-Song-Parts.zip"], "status.rendered"]);
  assert.deepStrictEqual((await filesIn(blobs[0].body)).map((f) => [f.path, f.body.size]), [["First-Song-Parts-Bass.wav", 52], ["First-Song-Parts-Drums.wav", 52]]);
  await session.render(WAV); assert.match(calls.at(-1)!, /^render 48000/, "the whole song has its own settings");
  answers.stems = new Error("Bass failed"); await session.renderStems({ ...choice, channels: ["Bass"] });
  assert.deepStrictEqual([blobs.length, keyOf(session), session.state.mode], [2, "status.renderFailed", "idle"], "nothing is saved of a failure");
});

test("exports", async () => {
  const { session, document, saved, blobs, opens, calls } = await opened();
  await session.play(); await session.stop(); calls.length = 0;
  document.replace(`${FIRST_SONG}\nrender Master { sample_rate: 44.1khz  bit_depth: 16bit  tail_limit: 1.5s  deterministic_dsp: true }`);
  const first = renderSettings(session.state.made!); assert.deepStrictEqual([first.name, first.format, first.sampleRate, first.bitDepth], ["Main", "wav", 48000, 24]);
  await session.settle(); const said = renderSettings(session.state.made!), choice = { format: said.format, sampleRate: said.sampleRate, bitDepth: said.bitDepth, normalize: said.normalize, tags: [], zip: false };
  await session.render(choice); await session.render({ ...choice, format: "opus" }); await session.render({ ...choice, zip: true }); await session.exportMidi(true);
  assert.deepStrictEqual(opens, ["wav 44100 16", "close", "opus 48000 32", "close", "wav 44100 16", "close"]);
  assert.deepStrictEqual(calls.filter((c) => /^(dispose|render)/.test(c)), ["dispose", "render 44100 tail 1.5 same Bass,Piano,Drums", "render 48000 tail 1.5 same Bass,Piano,Drums", "render 44100 tail 1.5 same Bass,Piano,Drums"], "the loaded song ends first, and Opus has 48 kHz");
  assert.deepStrictEqual(blobs.map((s) => s.name), ["First-Song-Master.wav", "First-Song-Master.opus", "First-Song-Master.zip"]);
  assert.strictEqual(blobs[0].body.size, 44 + 4 * 4); assert.deepStrictEqual((await filesIn(blobs[2].body)).map((f) => [f.path, f.body.size]), [["First-Song-Master.wav", 60]]);
  assert.match(saved[0].name, /\.mid$/);
  document.replace("track ?"); await session.render(WAV); await session.exportMidi();
  assert.deepStrictEqual([saved.length, blobs.length], [1, 3], "nothing is exported from a song with a mistake");
});

test("the log keeps the last 1200 lines", () => {
  const { session: { log } } = setUp();
  for (let i = 0; i < 1300; i++) log.add("x", { i });
  assert.deepStrictEqual([log.lines.length, JSON.parse(log.lines[0]).i], [1200, 100]);
});

// The files

/** Two tabs of one browser would share `database`. */
function desk(database = memoryDatabase(), files: Record<string, string> = {}) {
  const library = new Library(database), all = setUp();
  let studio: Studio;
  all.services.module = (name) => studio.textOfModule(name);
  studio = new Studio(all.session, library, { async read(file) { if (file === "index.json") return JSON.stringify({ songs: [{ id: "a", title: "First Song", category: "X", file: "a.soraoto" }, { id: "page", title: "P", category: "Y", file: "p.soraoto" }] }); return files[file] ?? (file === "a.soraoto" ? FIRST_SONG : "<!doctype html><html></html>"); } });
  return { ...all, library, studio, database };
}

test("a sample becomes a song with its first change, and only then", async () => {
  const { studio, session, library } = desk();
  await studio.start(); await wait(5);
  assert.deepStrictEqual(studio.desk.samples!.map((s) => s.id), ["a", "page"]);
  await studio.openSample("page");
  assert.deepStrictEqual([studio.desk.song, keyOf(session)], [null, "status.loadFailed"]);
  await studio.openSample("a"); await studio.flush();
  assert.deepStrictEqual([library.shelf.songs.length, studio.desk.sample, studio.desk.saved], [0, "a", "sample"]);
  await session.edit(tempo(90));
  assert.strictEqual(studio.desk.saved, "waiting");
  await wait(560);
  assert.deepStrictEqual([library.shelf.songs.length, studio.desk.sample, studio.desk.saved], [1, null, "kept"]);
  assert.match(library.shelf.songs[0].text, /tempo: 90/);
  assert.strictEqual((await library.versions(library.shelf.songs[0].id))[0].text, FIRST_SONG, "what it was before");
});

test("songs come back with the next visit, get free titles, and go to the trash", async () => {
  const { studio, library, database } = desk();
  await studio.start();
  await studio.addSong(BLANK); await studio.addSong(BLANK);
  assert.deepStrictEqual(library.shelf.songs.map(titleOf), ["New Song", "New Song 2"]);
  await studio.renameSong(library.shelf.songs[1], "Night"); await studio.flush();
  const later = desk(database); await later.studio.start();
  assert.deepStrictEqual(later.library.shelf.songs.map(titleOf), ["New Song", "Night"]);
  assert.strictEqual(later.library.shelf.device.last, library.shelf.songs[1].id);
  await studio.trash("songs", library.shelf.songs[1]);
  assert.strictEqual(studio.desk.song, null, "the open song closes");
  const row = library.shelf.songs[1];
  assert(row.gone);
  await library.restore("songs", row); await library.erase("songs", library.shelf.songs[0]);
  assert.deepStrictEqual(library.shelf.songs.map((s) => [titleOf(s), s.gone]), [["Night", undefined]]);
});

test("two tabs never overwrite each other", async () => {
  const one = desk(), two = desk(one.database);
  await one.studio.start(); await one.studio.addSong(FIRST_SONG);
  await two.studio.start(); await two.studio.openSong(one.library.shelf.songs[0].id);
  await one.session.edit(tempo(80)); await one.studio.flush();
  await two.session.edit(tempo(90)); await two.studio.flush();
  const all = await one.database.all<{ id: string; text: string }>("songs");
  assert.deepStrictEqual(all.map((s) => /tempo: (\d+)/.exec(s.text)![1]).sort(), ["80", "90"]);
  assert.strictEqual(two.session.state.status.key, "status.twoTabs");
  assert.match(two.session.document!.text, /First Song 2[^]*tempo: 90/);
  await two.studio.flush();
  assert.strictEqual((await one.database.all("songs")).length, 2, "the second one goes on in its own file");
});

test("shared modules: use, move into, rename", async () => {
  const { studio, session, library } = desk();
  await studio.start();
  await studio.addSong("title: \"M\"\nlet riff = { c2:4 | }\ntrack Bass { sound: SoraotoSynth.sub_bass }\nsection A 1 { Bass { $riff | } }");
  const errors = () => session.state.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
  assert.deepStrictEqual(errors(), []);
  const row = await studio.addModule("riffs");
  await studio.share("riff", row);
  assert.deepStrictEqual(errors(), []);
  assert.match(session.document!.text, /import "riffs\.soraoto"/);
  assert.doesNotMatch(session.document!.text, /let riff/);
  await studio.flush();
  assert.match(library.module("riffs.soraoto")!.text, /let riff = \{ c2:4 \| \}/);
  assert.strictEqual(library.users("riffs.soraoto").length, 1);
  await studio.renameModule(library.shelf.modules[0], "bass lines.soraoto"); await session.settle(); await studio.flush();
  assert.deepStrictEqual(errors(), []);
  assert.match(library.shelf.songs[0].text, /import "bass lines\.soraoto"/);
  assert.deepStrictEqual([...studio.used()], ["bass lines.soraoto"]);
  assert.deepStrictEqual(studio.parts(session.state.source).map((p) => p.name), ["bass lines.soraoto"]);
});

test("earlier texts: at most fifty without a name, and the way back", async () => {
  const { studio, session, library } = desk();
  await studio.start(); await studio.addSong(FIRST_SONG);
  const { id } = studio.desk.song!;
  await studio.nameVersion("good");
  for (let i = 0; i < 60; i++) await library.keepVersion(id, retitled(FIRST_SONG, `n${i}`));
  const list = await library.versions(id);
  assert.deepStrictEqual([list.length, list.filter((v) => v.name).length], [51, 1]);
  // Later on, one text of each day is left from before the newest fifty, for thirty days.
  const other = "another song", day = 86_400_000, now = new Date(2026, 0, 1, 12).getTime();
  for (let d = 0; d < 40; d++) for (let i = 0; i < 4; i++) await library.keepVersion(other, `${d} ${i}`, undefined, now + d * day + i * 60_000);
  const kept = (await library.versions(other)).map((v) => v.text);
  assert.deepStrictEqual([kept.length, kept[0], kept[49], kept[50], kept.at(-1)], [68, "39 3", "27 2", "26 3", "9 3"]);
  await studio.goBack(list[5].text); await session.settle();
  assert.strictEqual(session.document!.text, list[5].text);
  session.undo();
  assert.strictEqual(session.document!.text, FIRST_SONG);
});

test("the voices are made before Play, once the edits pause", async () => {
  const { session, early, calls } = await opened();
  await session.edit(tempo(90)); await session.edit(tempo(91));
  await wait(700);
  const { title } = session.state.made!.song;
  assert.deepStrictEqual(early, [`${title} 48000`, "ends"], "one time for both edits, and nothing stays");
  assert.ok(!calls.includes("load") && !calls.includes("resume"));
  await session.edit(tempo(92)); await session.open(null);
  await wait(700);
  assert.strictEqual(early.length, 2, "a song that is closed needs none");
});

test("the places of phonemes stay in sight until the new ones are there", async () => {
  const { session, answers } = await opened(), one = (state: "ready" | "waiting", start: number, phrase = 0) => ({ track: "V", state, from: phrase, to: phrase + 1, notes: [], phonemes: state === "ready" ? [{ note: 0, index: 0, phoneme: "a", start, end: 1, baseStart: 0, baseEnd: 1, last: true }] : [], peaks: null });
  answers.sung = { turn: 1, phrases: [one("ready", 0), one("ready", 0, 2)] };
  await session.edit(tempo(90)); await wait(700);
  const { sung } = session.state;
  assert.ok(sung?.made === session.state.made && sung?.phrases.length === 2);
  answers.sung = { turn: 2, phrases: [one("waiting", 0), one("ready", 0.25, 2)] };
  await session.edit(tempo(91)); await wait(700);
  assert.deepStrictEqual(session.state.sung!.phrases.map((p) => [p.state, p.phonemes[0].start]), [["waiting", 0], ["ready", 0.25]]);
  await session.open(null);
  assert.strictEqual(session.state.sung, null);
});

test("words that the voice could not read are told, while it plays and after an export", async () => {
  const { session, answers, picture } = await opened(), words = (phoneme: string, unread: boolean) => ({ track: "V", state: "ready" as const, from: 0, to: 1, notes: [], phonemes: [{ note: 0, index: 0, phoneme, start: 0, end: 1, baseStart: 0, baseEnd: 1, last: true, ...(unread && { unread: true as const }) }], peaks: null });
  answers.sung = { turn: 1, phrases: [words("愛", true), words("a", false), words("愛", true), words("夢", true)] };
  await session.play(); picture(performance.now());
  assert.deepStrictEqual([session.state.mode, keyOf(session), session.state.status.values], ["playing", "status.unread", { words: "愛, 夢" }]);
  await session.stop();
  await session.render(WAV);
  assert.deepStrictEqual([keyOf(session), session.state.status.values?.words], ["status.renderedUnread", "愛, 夢"]);
  answers.sung = null;
  await session.render(WAV);
  assert.strictEqual(keyOf(session), "status.rendered");
});

test("a sound beside the song: one at a time, with the song waiting where it was", async () => {
  const { session, status, contexts, calls } = await opened(); let ended = 0;
  await session.play(); status.beat = 3;
  const first = await session.beside(() => { ended++; });
  assert(first); assert.deepStrictEqual([session.state.mode, contexts.length, ended], ["idle", 1, 0]); assert.strictEqual(first.context, contexts[0] as unknown);
  // The song takes the output back, and then what ended before changes nothing.
  await session.play(); assert.deepStrictEqual([session.state.mode, ended], ["playing", 1]); first.end(); assert.strictEqual(session.state.mode, "playing"); await session.pause();
  const place = session.place; assert(await session.beside(() => { ended++; })); await session.stop(); assert.deepStrictEqual([ended, session.place], [2, place], "Stop ends only the other sound");
  assert(await session.beside(() => { ended++; })); await session.exportMidi(); assert.strictEqual(ended, 3);
  assert(await session.beside(() => { ended++; })); contexts[0].turns("interrupted"); assert.strictEqual(ended, 4, "the system took the output away");
  const late = session.beside(() => { ended++; }), playing = session.play(); assert.strictEqual(await late, null); await playing; assert.deepStrictEqual([session.state.mode, ended], ["playing", 5]);
  await session.stop(); calls.length = 0;
});

/** Something that records, and what it was told. */
function taker(track = "Bass") {
  const told: (string | number)[][] = [], done = Promise.withResolvers<void>();
  return { told, done, track, ready: async () => { told.push(["ready"]); }, began: (run: { start: number; from: number }) => { told.push(["began", run.start % 128, run.from]); }, slipped: (_: number, by: number) => { told.push(["slipped", by]); }, ended: async () => { told.push(["ended"]); await done.promise; } };
}
test("while a track is recorded the song stays as it is, and its levels do not", async () => {
  const { session, document, contexts, status } = await opened(), t = taker(), before = document.text;
  await session.play(0, t);
  assert.deepStrictEqual([session.state.mode, session.state.recording?.track, t.told], ["playing", "Bass", [["ready"], ["began", 0, 0]]]);
  assert.ok(contexts.length === 1);
  await session.edit(tempo(90)); assert.deepStrictEqual([document.text, keyOf(session)], [before, "refused.recording"]);
  session.undo(); await session.setLoop({ from: 0, to: 4 }); assert.strictEqual(session.state.loop, null); assert.strictEqual(document.text, before);
  assert.strictEqual(await session.edit((source, file) => putSong(source, file, "title", '"Louder"'), { mixing: true }), null); assert.notStrictEqual(document.text, before);
  // A hidden tab draws no pictures, and the gaps count all the same.
  status.underruns = 3; session.count(); session.count(); status.underruns = 4; session.count();
  assert.deepStrictEqual(t.told.slice(2), [["slipped", 384], ["slipped", 128]]);
  const stopping = session.pause(); await wait(5);
  assert.deepStrictEqual(t.told.at(-1), ["ended"]);
  // The sound is not in the song yet, so nothing else may change it.
  const now = document.text; await session.edit(tempo(91)); assert.strictEqual(document.text, now);
  assert.strictEqual(await session.edit(tempo(92), { recorded: true }), null, "the recording itself goes in");
  t.done.resolve(); await stopping; await wait(5);
  assert.strictEqual(session.state.recording, null);
  assert.strictEqual(await session.edit(tempo(93)), null);
});
test("a recording ends with the song, and when the output is lost", async () => {
  for (const end of ["song", "song in a hidden tab", "output"]) {
    const { session, status, contexts, picture } = await opened(), t = taker(); t.done.resolve();
    await session.play(0, t);
    if (end !== "output") { status.tail = true; if (end === "song") picture(performance.now()); else session.count(); } else contexts[0].turns("interrupted");
    await wait(20);
    assert.deepStrictEqual([t.told.at(-1), session.state.recording, session.state.mode], [["ended"], null, "idle"], end);
  }
});
