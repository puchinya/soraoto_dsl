// Records the microphone while the song plays: opens the input, writes what comes in every second, and puts it into the song.
import { parse } from "../../../../engine/compiler/parser.ts";
import type { Song } from "../../../../engine/compiler/song.ts";
import { type Sounded, type Take, addRecording } from "../../edit/record.ts";
import { songPart } from "../../edit/tree.ts";
import type { Database } from "../database.ts";
import { type Library, newId, titleOf } from "../library.ts";
import type { Materials } from "../material/materials.ts";
import type { Session, Taker } from "../session.ts";
import type { Studio } from "../studio.ts";
import { beatAfter, lengthOf, secondsAt } from "../timing.ts";
import { wavHeader } from "../wav.ts";
import { type Device, type Opened, type Trouble, devices, openInput, troubleOf } from "./input.ts";
import { COUNT, FARTHEST, GAP, chirp, find, lateFrom } from "./latency.ts";
import { type Clock, LEAD, type Piece, type Run, TAIL, filesOf, passesOf } from "./place.ts";
import type { Came } from "./recorder.worklet.ts";

/** Bytes of samples in one file, so that no file of the song is larger than it may be. */
const MOST = 45_000_000, BYTES = 3, FULL = 2 ** 23;
/** Seconds for which there should be room before a recording begins. The samples lie there twice until the file is made. */
const ROOM = 600;
/** Milliseconds that a recording can come late. */
export const LATES = { min: -200, max: 800 };
const within = (ms: number) => Math.max(LATES.min, Math.min(LATES.max, Math.round(ms)));

/** What is known of a recording from its start on. Every second another row of samples follows. */
interface Head {
  id: string; song: string; title: string; track: string; group: string; made: number;
  run: Run; channels: number; /** The first frame that is kept. */ first: number; /** Starts of the bars, in beats from the first sound. */ bars: number[]; beat: number;
  late: number; input: string; output: string;
}
interface Second { id: string; frame: number; until: number | null; slips: Run["slips"]; body: ArrayBuffer }
/** Where the file of a recording began, to tell how late its sound is now. */
export interface Origin { id: string; group: string; /** The files of one take have the same. */ take: string; /** Seconds. */ zero: number; /** Beats from the first sound. */ at: number; input: string; output: string }
/** A recording that did not get into its song, as the tab or the browser closed. */
export interface Left { id: string; title: string; track: string; seconds: number; at: number; made: number; /** Its song and its track are there. */ fits: boolean }
export interface State {
  /** The track that records next. */
  armed: string | null; opening: boolean; trouble: Trouble | "unplugged" | null;
  input: { channels: number; changed: boolean } | null; devices: readonly Device[]; picks: readonly number[]; monitor: boolean; late: number; /** Nobody measured or changed it. */ guessed: boolean;
  /** Reached the most that can be recorded, until the user has seen it. */
  clipped: boolean;
  /** Seconds and the number of the pass while it records. */
  now: { track: string; seconds: number; pass: number; waits: boolean } | null;
  saving: boolean; measuring: boolean; /** The files of the last recording. */ last: { track: string; group: string; paths: readonly string[]; broken: boolean } | null; left: readonly Left[];
}
/** Part of what is heard of a recording that goes on: a place of the song, and the highest sample there. */
export interface Pulse { beat: number; peak: number }
export interface Ports {
  database: Database; session: Session; studio: Studio; library: Library; materials: Pick<Materials, "add">;
  /** Bytes that the browser still has room for. */ room(): Promise<number>;
  /** Holds a name until the answer is called, or null when another tab has it. */ lock(name: string): Promise<(() => void) | null>;
  save(file: Blob, name: string): void; open?: typeof openInput; devices?: typeof devices;
}
const HEAD = "head:", FILE = "file:", rowsOf = (id: string) => `${id}/`;
export const pairOf = (input: string, output: string) => `${input}>${output}`;
export const originsOf = (song: string) => `${FILE}${song}/`;
/** Beats and samples of a song that does not play. */
export const clockOf = (song: Song, rate: number): Clock => ({ sampleAt: (beat) => Math.round(secondsAt(song, beat) * rate), beatAt: (sample) => beatAfter(song, 0, sample / rate) });

export class Recorder {
  #ports: Ports; #state: State = { armed: null, opening: false, trouble: null, input: null, devices: [], picks: [0], monitor: false, late: 0, guessed: true, clipped: false, now: null, saving: false, measuring: false, last: null, left: [] };
  #listeners = new Set<(state: State) => void>(); #levels = new Set<(peak: number) => void>();
  #input: Opened | null = null; #turn = 0; #group = "";
  /** The last second, which a file has before its first beat. */
  #before: Came[] = [];
  #take: { head: Head; clock: Clock; next: number; until: number | null; rows: number; parts: Uint8Array[]; from: number; writing: Promise<void>; unwritten: Second[]; failed: unknown; pulses: Pulse[]; pass: number; done(): void; all: Promise<void> } | null = null;
  #heard: ((data: Came) => void) | null = null;
  #origins = new Map<string, Origin>(); #song: string | null = null; #owning = false;

  constructor(ports: Ports) {
    this.#ports = ports;
    ports.studio.listen(({ song }) => { if ((song?.id ?? null) !== this.#song && !this.#owning) void this.#opened(song?.id ?? null); });
    // The track went away, or its clips went into the sections.
    ports.session.listen(({ file, recording }) => { const { armed } = this.#state; if (armed && !recording && !this.#owning && !songPart(file, armed)) this.disarm(); });
  }
  get state(): Readonly<State> { return this.#state; }
  listen(listener: (state: State) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** The highest sample of the input, many times in a second. */
  listenLevel(listener: (peak: number) => void) { this.#levels.add(listener); return () => { this.#levels.delete(listener); }; }
  /** What was recorded in this pass so far. */
  get pulses(): readonly Pulse[] { return this.#take?.pulses ?? []; }
  #set(change: Partial<State>) { this.#state = { ...this.#state, ...change }; this.#listeners.forEach((f) => f(this.#state)); }
  origin(path: string) { return this.#origins.get(path); }
  /** The files that were recorded one after the other with this one. */
  groupOf(group: string) { return [...this.#origins].filter(([, o]) => o.group === group).map(([path]) => path); }
  async #opened(song: string | null) {
    this.#song = song;
    this.disarm();
    this.#origins = new Map();
    this.#set({ last: null });
    if (song) await this.#read(song);
  }
  async #read(song: string) {
    const { database } = this.#ports, start = originsOf(song), rows = await Promise.all((await database.ids("recordings", start)).map((id) => database.get<Origin>("recordings", id)));
    if (this.#song === song) { this.#origins = new Map(rows.flatMap((r) => (r ? [[r.id.slice(start.length), r]] : []))); this.#set({}); }
  }

  // The input

  /** Gets a track ready, which opens the input. Must be called from within a click or key press. */
  async arm(track: string) {
    if (this.#busy()) return;
    if (this.#state.armed === track && this.#input) return;
    this.#group = newId();
    this.#set({ armed: track, last: null });
    if (!this.#input) await this.#open();
  }
  disarm() {
    if (this.#take) return;
    this.#turn++;
    this.#close();
    if (this.#state.armed || this.#state.opening) { this.#set({ armed: null, opening: false }); this.#ports.session.quiet(); }
  }
  /** Tries again after the user has done something about it. */
  again() { return this.#open(); }
  #close() { this.#input?.close(); this.#input = null; this.#before = []; if (this.#state.input) this.#set({ input: null, clipped: false }); this.#levels.forEach((f) => f(0)); }
  get #device() { return this.#ports.library.shelf.device; }
  async #open(): Promise<boolean> {
    const { session } = this.#ports, turn = ++this.#turn, opening = session.output(), open = this.#ports.open ?? openInput;
    this.#close();
    this.#set({ opening: true, trouble: null });
    const start = async (context: AudioContext, device: string) => {
      const made = await open(context, device, session.outOf(context), { came: (data) => this.#came(data), lost: () => void this.#lost() });
      if (turn !== this.#turn) { made.close(); return null; }
      return made;
    };
    try {
      let context = await opening;
      const { input: wanted } = this.#device;
      // The chosen device may not be connected. Then the usual one takes its place.
      let made = await start(context, wanted).catch((e) => { if (wanted && troubleOf(e) === "absent") return start(context, ""); throw e; });
      // Some devices change their output when an input opens.
      const other = made && await session.renewed(context);
      if (made && other) { made.close(); context = other; made = await start(context, made.device); }
      if (!made) return false;
      this.#input = made;
      const { channels, changed } = made;
      this.#set({ opening: false, input: { channels, changed } });
      this.#settle();
      void this.look();
      return true;
    } catch (e) {
      if (turn !== this.#turn) return false;
      session.log.add("input.failed", { message: String(e) });
      this.#set({ opening: false, trouble: troubleOf(e) });
      return false;
    }
  }
  /** The settings of this device. */
  #settle() {
    const input = this.#input;
    if (!input) return;
    const own = this.#device.inputs[input.device], picks = own?.picks.filter((c) => c < input.channels) ?? [], known = this.#device.lates[this.#pair];
    input.pick(picks.length ? picks : [0]);
    input.monitor(!!own?.monitor);
    this.#before = [];
    const { baseLatency, outputLatency } = input.context;
    this.#set({ picks: picks.length ? picks : [0], monitor: !!own?.monitor, late: known ?? within(((outputLatency || baseLatency || 0) + input.latency) * 1000), guessed: known === undefined });
  }
  get #pair() { return pairOf(this.#input?.device ?? this.#device.input, this.#device.sink); }
  /** Reads which devices there are. The browser tells their names only after the permission. */
  async look() { this.#set({ devices: await (this.#ports.devices ?? devices)() }); }
  async choose(input: string) { if (this.#busy()) return; await this.#ports.library.setDevice({ input }).catch(() => {}); if (this.#state.armed) await this.#open(); }
  async #own(change: Partial<{ picks: readonly number[]; monitor: boolean }>) {
    const { picks, monitor } = this.#state, id = this.#input?.device ?? "", { inputs } = this.#device;
    await this.#ports.library.setDevice({ inputs: { ...inputs, [id]: { picks: [...picks], monitor, ...change } as { picks: number[]; monitor: boolean } } }).catch(() => {});
    this.#settle();
  }
  pick(picks: readonly number[]) { return this.#busy() ? undefined : this.#own({ picks }); }
  monitor(monitor: boolean) { return this.#own({ monitor }); }
  /** What the next recording counts as late. */
  async setLate(ms: number, pair = this.#pair) {
    await this.#ports.library.setDevice({ lates: { ...this.#device.lates, [pair]: within(ms) } }).catch(() => {});
    if (pair === this.#pair) this.#set({ late: within(ms), guessed: false });
  }
  seen() { this.#set({ clipped: false }); }
  forget() { this.#set({ last: null }); }
  /** Recording goes on, or its sound is not in the song yet. */
  #busy() { return !!this.#take || this.#state.saving || this.#state.measuring; }
  async #lost() {
    const recording = !!this.#take;
    // What came before is kept.
    if (recording) await this.stop();
    this.#turn++;
    this.#close();
    this.#set({ trouble: "unplugged" });
    if (!recording) this.#ports.session.say("error", "record.unplugged");
  }
  /** The output was made anew, and its clock with it. */
  renew() { if (this.#input && !this.#take) void this.#open(); }

  // Recording

  /** Records from the place on, or from the start of what repeats. Must be called from within a click or key press. */
  async record() {
    const { session, studio, database, library } = this.#ports, { armed: track } = this.#state;
    if (session.state.recording || this.#busy()) { if (this.#take) await this.stop(); return; }
    if (!track || this.#state.opening) return;
    if (session.state.mode !== "idle") await session.pause();
    // Before any wait, as iOS asks for it.
    void session.output().catch(() => {});
    if (!this.#input && !await this.#open()) return;
    this.#owning = true;
    const row = await studio.own().finally(() => { this.#owning = false; });
    if (!row) return;
    if (this.#song !== row.id) { this.#song = row.id; this.#origins = new Map(); }
    const { channels } = { channels: this.#state.picks.length }, need = ROOM * this.#input!.rate * channels * BYTES * 2;
    const free = library.shelf.safe && await this.#ports.room() < need, id = newId(), unlock = await this.#ports.lock(`recording:${id}`).catch(() => null) ?? (() => {});
    let done = () => {};
    const all = new Promise<void>((f) => { done = f; });
    const taker: Taker = {
      track,
      ready: async (context) => { if (this.#input?.context !== context && !await this.#open()) throw new Error("the input did not open"); },
      began: (run, clock, song) => {
        const bars: number[] = [], input = this.#input!, first = run.start - Math.round(LEAD * run.rate);
        for (let b = 0, i = 0; b < run.end; i++) { const m = song.meters.findLast((m) => m.at.minus(song.start).value <= b + 1e-6) ?? song.meters[0], at = m ? m.at.minus(song.start).value : 0, size = m ? m.numerator * 4 / m.denominator : 4, next = song.meters.find((x) => x.at.minus(song.start).value > b + 1e-6)?.at.minus(song.start).value ?? Infinity, bar = at + Math.round((b - at) / size) * size; if (bar >= 0) bars.push(bar); b = Math.min(next, bar + size); if (i > 1e5) break; }
        const meter = song.meters.findLast((m) => m.at.minus(song.start).value <= run.from + 1e-6), head: Head = { id: HEAD + id, song: row.id, title: titleOf(row), track, group: (this.#group ||= newId()), made: Date.now(), run, channels: this.#state.picks.length, first, bars, beat: 4 / (meter?.denominator ?? 4), late: this.#state.late, input: input.device, output: this.#device.sink };
        this.#take = { head, clock, next: first, until: null, rows: 0, parts: [], from: first, writing: database.put("recordings", head).catch((e) => { this.#broke(e); }), unwritten: [], failed: null, pulses: [], pass: 1, done, all };
        this.#set({ now: { track, seconds: 0, pass: 1, waits: true }, last: null });
        const kept = this.#before;
        this.#before = [];
        kept.forEach((c) => this.#came(c));
      },
      slipped: (frame, by) => { const take = this.#take; if (take) { take.head.run = { ...take.head.run, slips: [...take.head.run.slips, { frame, by }] }; } },
      ended: async (frame) => {
        try { await this.#end(frame, row.id); } finally { this.#take = null; unlock(); this.#set({ now: null, saving: false }); }
      },
    };
    if (free) session.say("error", "record.room");
    const { loop } = session.state;
    await session.play(loop ? loop.from : undefined, taker);
    if (!session.state.recording && !this.#take) unlock();
  }
  stop() { return this.#ports.session.pause(); }
  #broke(e: unknown) { const take = this.#take; if (!take || take.failed) return; take.failed = e; void this.stop(); }

  #came(data: Came) {
    let peak = 0;
    const { sound, frames, channels } = data, chunk = sound.length / 2;
    for (let c = 0; c < channels; c++) for (let i = 0; i < frames; i++) { const v = Math.abs(sound[c * chunk + i]); if (v > peak) peak = v; }
    if (peak >= 1 - 1 / FULL && !this.#state.clipped) this.#set({ clipped: true });
    this.#heard?.(data);
    const take = this.#take;
    if (!take) {
      this.#levels.forEach((f) => f(peak));
      // The buffer goes back to the audio thread.
      this.#before.push({ ...data, sound: sound.slice() });
      while (this.#before.length > 1 && this.#before[1].frame < data.frame - (LEAD + 0.5) * (this.#input?.rate ?? 48000)) this.#before.shift();
      return;
    }
    this.#ports.session.count();
    const { head } = take, end = take.until === null ? Infinity : take.until + Math.round(TAIL * head.run.rate);
    // What did not come is silence, so that the rest stays at its place.
    if (channels === head.channels) {
      if (Math.min(data.frame, end) > take.next) this.#ports.session.log.add("recording.gap", { frame: take.next, frames: data.frame - take.next });
      while (take.next < Math.min(data.frame, end)) this.#write(new Uint8Array(Math.min(Math.min(data.frame, end) - take.next, head.run.rate) * channels * BYTES), true);
      const from = take.next - data.frame, to = Math.min(frames, end - data.frame);
      if (from >= 0 && from < to) {
        const out = new Uint8Array((to - from) * channels * BYTES);
        for (let i = from, at = 0; i < to; i++) for (let c = 0; c < channels; c++) { const n = Math.max(-FULL, Math.min(FULL - 1, Math.round(sound[c * chunk + i] * FULL))); out[at++] = n; out[at++] = n >> 8; out[at++] = n >> 16; }
        this.#write(out);
      }
    }
    this.#levels.forEach((f) => f(peak));
    const { run } = head, middle = data.frame + frames / 2;
    if (take.until === null) {
      const passes = passesOf(run, take.clock, middle), now = passes.at(-1)?.at(-1);
      if (now) { if (passes.length !== take.pass) { take.pass = passes.length; take.pulses = []; } take.pulses.push({ beat: now.to, peak }); }
      const seconds = Math.max(0, middle - run.start) / run.rate, was = this.#state.now;
      if (!was || Math.floor(was.seconds * 10) !== Math.floor(seconds * 10) || was.pass !== take.pass || was.waits !== middle < run.start) this.#set({ now: { track: head.track, seconds, pass: take.pass, waits: middle < run.start } });
    }
    if (take.next >= end) take.done();
  }
  #write(bytes: Uint8Array, silence = false) {
    const take = this.#take!, { run, channels } = take.head;
    if (!bytes.length) return;
    take.parts.push(bytes);
    take.next += bytes.length / channels / BYTES;
    if (silence || take.next - take.from >= run.rate) this.#second();
  }
  /** Writes what came since the last row. It stays in memory until the browser has it. */
  #second() {
    const take = this.#take!, { parts, head } = take;
    if (!parts.length) return;
    const body = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let at = 0;
    for (const p of parts) { body.set(p, at); at += p.length; }
    const row: Second = { id: `${rowsOf(head.id)}${String(take.rows++).padStart(7, "0")}`, frame: take.from, until: take.until, slips: head.run.slips, body: body.buffer };
    [take.parts, take.from] = [[], take.next];
    take.unwritten.push(row);
    take.writing = take.writing.then(() => (take.failed ? undefined : this.#ports.database.put("recorded", row).then(() => { take.unwritten.shift(); }))).catch((e) => { this.#broke(e); });
  }
  async #end(frame: number, song: string) {
    const take = this.#take, { session } = this.#ports;
    if (!take) return;
    this.#set({ now: null, saving: true });
    take.until = frame;
    // A device that is gone sends no more.
    await Promise.race([take.all, new Promise((f) => setTimeout(f, TAIL * 1000 + 700))]);
    this.#second();
    await take.writing;
    if (take.failed) session.log.add("recording.unwritten", { message: String(take.failed) });
    if (!passesOf(take.head.run, take.clock, frame).length) { await this.#drop(take.head.id); session.say("", "record.none"); return; }
    try {
      const { count, broken } = await this.#keep(take.head, frame, take.clock, song, take.unwritten);
      if (take.failed) session.say("error", "record.unwritten");
      else if (this.#state.trouble === "unplugged") session.say("error", "record.unpluggedKept"); else session.say(broken ? "error" : "ok", broken ? "record.broken" : count > 1 ? "record.takes" : "record.done", { n: count, track: take.head.track });
    } catch (e) { session.log.add("recording.failed", { message: String(e) }); session.say("error", "record.failed", { message: e instanceof Error ? e.message : String(e) }); await this.leftovers(take.head.id); }
  }
  #drop(id: string) { const { database } = this.#ports; return Promise.all([database.drop("recorded", rowsOf(id)), database.delete("recordings", id)]).catch(() => {}); }

  /** The samples from one frame to another as a file. Where there are none it is silent. */
  async #file(head: Head, from: number, to: number, more: readonly Second[] = []): Promise<Blob> {
    const { database } = this.#ports, size = head.channels * BYTES, parts: BlobPart[] = [wavHeader({ sampleRate: head.run.rate, channels: head.channels, frames: to - from, bitDepth: 24 })], ids = await database.ids("recorded", rowsOf(head.id));
    let at = from;
    const add = (row: Second) => {
      const end = row.frame + row.body.byteLength / size, a = Math.max(at, row.frame), b = Math.min(to, end);
      if (a >= b) return;
      if (a > at) parts.push(new Uint8Array((a - at) * size));
      parts.push(row.body.slice((a - row.frame) * size, (b - row.frame) * size));
      at = b;
    };
    // No row is longer than two seconds, so the first ones of a long recording need not be read for its end.
    for (const [i, id] of ids.entries()) { if (at >= to || head.first + (i + 1) * 2 * head.run.rate < from) continue; const row = await database.get<Second>("recorded", id); if (row) add(row); }
    more.filter((r) => !ids.includes(r.id)).forEach(add);
    if (at < to) parts.push(new Uint8Array((to - at) * size));
    return new Blob(parts, { type: "audio/wav" });
  }
  /** Makes the files and puts them into the song. Only then the samples go away. */
  async #keep(head: Head, until: number, clock: Clock, song: string, more: readonly Second[] = []) {
    const { session, studio, materials, database } = this.#ports, { run } = head, last = (p: readonly Piece[]) => p.at(-1)!.to - p[0].at;
    let passes = passesOf(run, clock, until);
    if (passes.length > 1 && last(passes.at(-1)!) < head.beat - 1e-6) passes = passes.slice(0, -1);
    const most = Math.floor(MOST / (head.channels * BYTES)), takes: Take[] = [], origins: Origin[] = [];
    for (const pass of passes) {
      const take: Sounded[] = [], one = newId();
      for (const cut of filesOf(pass, run.rate, clock, most, head.bars)) {
        const { row } = await materials.add(song, await this.#file(head, cut.from, cut.to, more), `${head.track}.wav`), long = (cut.to - cut.from) / run.rate;
        for (const c of cut.clips) take.push({ path: row.path, at: c.at, beats: c.beats, start: Math.max(0, Math.min(long - 0.01, c.zero + head.late / 1000)), rise: c.rise, fall: c.fall });
        origins.push({ id: originsOf(song) + row.path, group: head.group, take: one, zero: cut.clips[0].zero, at: cut.clips[0].at.value, input: head.input, output: head.output });
      }
      takes.push(take);
    }
    for (const o of origins) { await database.put("recordings", o); this.#origins.set(o.id.slice(originsOf(song).length), o); }
    const wrong = await session.edit((source, file, made) => addRecording(source, file, made.song, head.track, takes), { recorded: true });
    if (wrong) throw new Error("the song did not take it");
    await studio.flush();
    if (studio.desk.saved === "failed") throw new Error("the browser did not keep the song");
    await this.#drop(head.id);
    const broken = run.slips.some((s) => s.frame < until);
    this.#set({ last: { track: head.track, group: head.group, paths: origins.map((o) => o.id.slice(originsOf(song).length)), broken } });
    return { count: takes.length, broken };
  }

  // What was left when a tab closed

  /** Finds recordings that are in no song. One that another tab makes now is not shown. */
  async leftovers(own?: string) {
    const { database, lock } = this.#ports, left: Left[] = [];
    for (const id of await database.ids("recordings", HEAD)) {
      const free = id === own ? () => {} : await lock(`recording:${id.slice(HEAD.length)}`).catch(() => null);
      if (!free) continue;
      free();
      const got = await this.#whole(id);
      if (!got || !passesOf(got.head.run, { sampleAt: (b) => b, beatAt: (s) => s }, got.until).length) { await this.#drop(id); continue; }
      const { head, until } = got;
      left.push({ id, title: this.#row(head) ? titleOf(this.#row(head)!) : head.title, track: head.track, seconds: (until - head.run.start) / head.run.rate, at: head.run.from, made: head.made, fits: !!this.#row(head) && !!songPart(parse(this.#row(head)!.text).file, head.track) });
    }
    this.#set({ left });
  }
  #row(head: Head) { const row = this.#ports.library.song(head.song); return row?.gone ? undefined : row; }
  /** A recording as far as it was written. */
  async #whole(id: string) {
    const { database } = this.#ports, head = await database.get<Head>("recordings", id), last = head && await database.get<Second>("recorded", (await database.ids("recorded", rowsOf(id))).at(-1) ?? "");
    if (!head || !last) return null;
    const end = last.frame + last.body.byteLength / head.channels / BYTES;
    return { head: { ...head, run: { ...head.run, slips: last.slips } }, until: Math.min(last.until ?? end, end), end };
  }
  /** Puts it into its song, which opens for that. */
  async bring({ id }: Left) {
    const { session, studio } = this.#ports, got = await this.#whole(id);
    if (!got || this.#busy()) return;
    this.#set({ saving: true });
    try {
      if (studio.desk.song?.id !== got.head.song) await studio.openSong(got.head.song);
      await session.settle();
      const { made } = session.state;
      if (studio.desk.song?.id !== got.head.song || !made) throw new Error("the song did not open");
      const { count } = await this.#keep({ ...got.head, run: { ...got.head.run, end: Math.min(got.head.run.end, lengthOf(made.song)) } }, got.until, clockOf(made.song, got.head.run.rate), got.head.song);
      session.say("ok", count > 1 ? "record.takes" : "record.done", { n: count, track: got.head.track });
    } catch (e) { session.say("error", "record.failed", { message: e instanceof Error ? e.message : String(e) }); }
    finally { this.#set({ saving: false }); await this.leftovers(); }
  }
  /** The whole sound as one file, with what came before and after it. */
  async file({ id, title, track }: Left) { const got = await this.#whole(id); if (got) this.#ports.save(await this.#file(got.head, got.head.first, got.end), `${title} - ${track}.wav`); }
  async discard({ id }: Left) { await this.#drop(id); await this.leftovers(); }

  // How late it is

  /** Lets short sounds out of the speaker and finds them in the input. Must be called from within a click or key press. */
  async measure(): Promise<{ ms: number } | { failed: "quiet" | "apart" | "ended" }> {
    const input = this.#input;
    if (!input || this.#busy()) return { failed: "ended" };
    this.#set({ measuring: true });
    let ended = false;
    const heard: Came[] = [], sources: AudioBufferSourceNode[] = [], place = await this.#ports.session.beside(() => { ended = true; });
    try {
      if (!place || place.context !== input.context) return { failed: "ended" };
      const { context, out } = place, rate = context.sampleRate, sound = chirp(rate), buffer = context.createBuffer(1, sound.length, rate), start = Math.ceil((context.currentTime + 0.3) * rate), sent = Array.from({ length: COUNT }, (_, i) => start + Math.round(i * GAP * rate)), end = sent.at(-1)! + Math.ceil((FARTHEST + 0.1) * rate);
      buffer.copyToChannel(sound, 0);
      const gain = context.createGain();
      gain.gain.value = 0.5;
      gain.connect(out);
      input.monitor(false);
      this.#heard = (c) => heard.push({ ...c, sound: c.sound.slice(0, c.frames) });
      for (const at of sent) { const s = context.createBufferSource(); s.buffer = buffer; s.connect(gain); s.start(at / rate); sources.push(s); }
      const last = performance.now() + (COUNT * GAP + FARTHEST + 3) * 1000;
      while (!ended && this.#input === input && context.currentTime * rate < end + 4096 && performance.now() < last) await new Promise((f) => setTimeout(f, 50));
      gain.disconnect();
      if (ended || this.#input !== input) return { failed: "ended" };
      const all = new Float32Array(end - start);
      for (const c of heard) for (let i = 0; i < c.frames; i++) { const at = c.frame + i - start; if (at >= 0 && at < all.length) all[at] = c.sound[i]; }
      const got = lateFrom(find(all, sent.map((s) => s - start), rate));
      if ("ms" in got) await this.setLate(got.ms);
      return got;
    } finally {
      this.#heard = null;
      sources.forEach((s) => { try { s.stop(); } catch { /* It did not begin. */ } });
      place?.end();
      input.monitor(this.#state.monitor);
      this.#set({ measuring: false });
    }
  }
}
