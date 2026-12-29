// Notes that somebody plays on an instrument of a sound server, which makes their sound at once, block by block (spec §71.7).
import { Encoded } from "./cbor.ts";
import { stereo, usualBuses } from "./descriptor.ts";
import { parameterValues } from "./editor.ts";
import { DO, type Line, Remote } from "./remote.ts";
import type { Named } from "./renderer.worker.ts";
import { Resampler } from "./sound.ts";
import type { Descriptor, Value } from "./types.ts";

/** Reads the packets of one row of blocks, in their order. The channels lie sample by sample next to each other. */
export interface Packets { decode(packet: Uint8Array): Float32Array; close(): void }
/** How the sound comes when it is not exact. */
export interface SmallLive { bitrate: number; packets(channels: number): Promise<Packets> }
/** The song that lets the notes be heard. */
export interface Out { /** The first sample that still takes sound. */ readonly edge: number; pour(at: number, audio: Float32Array[]): void }
/** What the instrument sounds like. Another `id` stands for other files or another state. */
export interface Voicing { id: string; params: Record<string, Value>; state?: Uint8Array; files: Named[] }

/** Seconds of a block, and frames of one that is not exact. */
const BLOCK = 0.02, SMALL_FRAMES = 960, SMALL_RATE = 48000;
/** Seconds of sound that lie ready beyond the time of an answer: at first, at least and at most, how they grow and shrink, and how long it goes well before they shrink. */
const FIRST = 0.04, LEAST = 0.02, MOST = 0.4, STEP = 0.02, CLEAN = 5;
/** Seconds that a note sounds at least and at most, of silence that end the sound, and that it may take after the last note. */
const SHORT = 0.2, LONG = 30, SILENCE = 0.5, TAIL = 10;
/** What is as good as silence. */
const QUIET = 2 ** -16;
/** Seconds that an answer may take before nobody waits for it any more, and calls that may be on their way. */
const LOST = 5, ALONG = 64;

interface Change { on: boolean; id: number; pitch: number; velocity: number }
interface Point { id: number; value: number }
const ABI = 1 << 16, HEAD = 176, EVENT = 64, POINT = 24;
/** One block with its size before it, as the server reads it (spec §29.12). Its pointers count from its own first byte. */
export function blockOf(frames: number, channels: number, changes: Change[], points: Point[]): { bytes: Uint8Array; sound: number } {
  const events = HEAD, values = events + changes.length * EVENT, bus = Math.ceil((values + points.length * POINT) / 16) * 16, table = bus + 32, sound = table + 16, size = Math.ceil((sound + frames * 4 * channels) / 16) * 16;
  const bytes = new Uint8Array(16 + size), v = new DataView(bytes.buffer, 16);
  new DataView(bytes.buffer).setUint32(0, size, true);
  const words: [number, number][] = [[4, ABI], [8, frames], [24, bus], [28, 1], [32, events], [36, changes.length], [56, values], [60, points.length], [bus + 4, channels], [bus + 8, table]];
  for (const [at, n] of words) v.setUint32(at, n, true);
  for (let c = 0; c < channels; c++) v.setUint32(table + c * 4, sound + c * frames * 4, true);
  changes.forEach(({ on, id, pitch, velocity }, i) => { const at = events + i * EVENT; v.setUint16(at, on ? 1 : 2, true); v.setBigUint64(at + 16, BigInt(id), true); v.setFloat64(at + 24, pitch, true); v.setFloat32(at + 32, velocity, true); });
  points.forEach(({ id, value }, i) => { const at = values + i * POINT; v.setUint32(at, id, true); v.setFloat64(at + 8, value, true); });
  return { bytes, sound: 16 + sound };
}

interface Note { id: number; since: number; released: boolean; timers: ReturnType<typeof setTimeout>[] }
/** The blocks from the first note until its sound has died away. */
interface Row {
  small?: SmallLive; packets?: Packets; rate: number; frames: number; from?: Resampler[];
  /** The song that hears it. */ out: Out; /** Where the next sound goes. */ at: number | null;
  /** Seconds that were asked for and did not come yet, and calls. */ along: number; calls: number;
  /** Seconds of silence at the end of what came, and when the last note ended. */ silence: number; ended: number | null;
  /** The last time that sound came too late. */ clean: number; over: boolean;
}

/** One instrument that somebody plays. It keeps its instance at the server until `end`. */
export class LiveNotes {
  #line: () => Line; #plugin: string; #d: Descriptor; #rate: number; #small: () => SmallLive | undefined; #failed: (reason: string) => void; #idle: () => void;
  #voicing: Voicing; #made: { remote: Remote; rate: number; id: string; params: Record<string, Value> } | null = null; #making: Promise<unknown> = Promise.resolve();
  #notes = new Map<number, Note>(); #changes: Change[] = []; #row: Row | null = null; #next = 0; #timer?: ReturnType<typeof setInterval>; #over = false;
  /** Seconds: what lies ready, and what an answer takes. */
  #cushion = FIRST; #trip = 0;
  /** Milliseconds from the last first note until its sound came. */
  delay: number | null = null;
  /** `failed`: nothing sounds any more, and the next note tries again. `idle`: the last sound has died away. */
  constructor({ line, plugin, descriptor, voicing, sampleRate, small, failed, idle = () => {} }: { line(): Line; plugin: string; descriptor: Descriptor; voicing: Voicing; /** That of the song. */ sampleRate: number; /** Asked before each row of blocks. */ small(): SmallLive | undefined; failed(reason: string): void; idle?(): void }) {
    [this.#line, this.#plugin, this.#d, this.#voicing, this.#rate, this.#small, this.#failed, this.#idle] = [line, plugin, descriptor, voicing, sampleRate, small, failed, idle];
  }
  /** Whether something sounds, or will at once. */
  get busy() { return !!this.#row; }
  /** Another sound from the next block on, or from the next note on when the instance has to be made again. */
  set voicing(next: Voicing) {
    const { params } = this.#voicing, row = this.#row;
    this.#voicing = next;
    if (row && this.#made?.id === next.id && JSON.stringify(params) !== JSON.stringify(next.params)) this.#points = this.#changed(this.#made.params, next.params);
  }
  #points: Point[] = [];
  /** Values that differ. One that the song does not name any more goes back to what the instrument begins with. */
  #changed(was: Record<string, Value>, now: Record<string, Value>): Point[] {
    const all = { ...Object.fromEntries(this.#d.parameters.filter((p) => p.path in was && !(p.path in now)).map((p) => [p.path, p.default])), ...now }, differ = Object.fromEntries(Object.entries(all).filter(([k, v]) => was[k] !== v));
    return parameterValues(this.#d, differ).map((v) => ({ id: v.parameter_id, value: v.value.normalized.value }));
  }

  /** Makes the instance before the first note, so that the note need not wait for it. */
  prepare(): Promise<void> { return this.#row ? Promise.resolve() : this.#ready(); }
  #ready(): Promise<void> { const next = this.#making.then(() => this.#make()); this.#making = next.catch(() => {}); return next; }
  async #make() {
    const { id, params, state, files } = this.#voicing, small = this.#small(), rate = small ? SMALL_RATE : this.#rate;
    if (this.#over) throw new Error("it has ended");
    if (this.#made && (this.#made.remote.line.over !== null || this.#made.rate !== rate || this.#made.id !== id)) { this.#made.remote.end(); this.#made = null; }
    if (!this.#made) {
      const remote = await Remote.make(this.#line(), this.#plugin, this.#d, files, { sampleRate: rate, role: "processor", mode: "realtime", frames: small ? SMALL_FRAMES : Math.round(rate * BLOCK) });
      try { if (state) await remote.control(SET_STATE, { target: "song", state: new Encoded(state) }); } catch (e) { remote.end(); throw e; }
      if (this.#over) { remote.end(); throw new Error("it has ended"); }
      this.#made = { remote, rate, id, params: {} };
      // Reads the program that opens the packets, so that the first note need not wait for it.
      if (small && remote.line.small) void small.packets(this.#channels).then((p) => p.close(), () => {});
    }
    const now = this.#changed(this.#made.params, params);
    if (now.length) await this.#made.remote.control(SET_PARAMETER_VALUES, { values: parameterValues(this.#d, Object.fromEntries(now.map((p) => { const { path } = this.#d.parameters.find((q) => q.id === p.id)!; return [path, params[path] ?? this.#d.parameters.find((q) => q.id === p.id)!.default]; }))) });
    this.#made.params = params;
    if (!this.#trip) { const sent = performance.now(); await this.#made.remote.line.call(0, DO.PING); this.#trip = (performance.now() - sent) / 1000; }
  }

  /** Lets a note sound in `out`, until `release` gets what this returns. */
  press(out: Out, pitch: number, velocity: number): number {
    const id = ++this.#next, note: Note = { id, since: performance.now(), released: false, timers: [setTimeout(() => this.release(id), LONG * 1000)] };
    this.#notes.set(id, note);
    this.#changes.push({ on: true, id, pitch, velocity });
    if (this.#row) { this.#row.ended = null; this.#row.silence = -this.#trip - this.#cushion; this.#ask(); } else void this.#begin(out, note.since);
    return id;
  }
  release(id: number) {
    const note = this.#notes.get(id);
    if (!note || note.released) return;
    note.released = true;
    const off = () => {
      note.timers.forEach(clearTimeout);
      if (!this.#notes.delete(id)) return;
      this.#changes.push({ on: false, id, pitch: 0, velocity: 0 });
      if (this.#row && !this.#notes.size) this.#row.ended = performance.now();
      this.#ask();
    }, left = SHORT * 1000 - (performance.now() - note.since);
    if (left > 0) note.timers.push(setTimeout(off, left)); else off();
  }
  /** Ends all notes. Their sound dies away. */
  releaseAll() { for (const id of [...this.#notes.keys()]) this.release(id); }

  async #begin(out: Out, since: number) {
    const row: Row = this.#row = { rate: this.#rate, frames: 0, out, at: null, along: 0, calls: 0, silence: 0, ended: null, clean: since, over: false };
    try {
      let small = this.#small();
      await this.#ready();
      const { remote, rate } = this.#made!, channels = this.#channels;
      // It may have changed meanwhile.
      small = rate === SMALL_RATE ? this.#small() ?? small : undefined;
      if (row.over) return;
      if (small && remote.line.small) [row.small, row.packets] = [small, await small.packets(channels)];
      if (row.over) { row.packets?.close(); return; }
      row.rate = rate;
      row.frames = row.small ? SMALL_FRAMES : Math.round(rate * BLOCK);
      if (rate !== this.#rate) row.from = Array.from({ length: channels }, () => new Resampler(rate, this.#rate));
      this.#starting = since;
      const started = remote.start();
      started.catch((e) => this.#fail(row, e));
      this.#timer = setInterval(() => this.#ask(), 10);
      (this.#timer as any).unref?.();
      this.#ask();
    } catch (e) { this.#fail(row, e); }
  }
  /** When the note came that waits for its first sound. */
  #starting: number | null = null;
  get #channels() { const { layout } = usualBuses(this.#d).find((b) => this.#d.audio_buses.some((a) => a.id === b.bus_id && a.direction === "output" && a.role === "main"))! as { layout: ReturnType<typeof stereo> & object }; return (layout as { channels: unknown[] }).channels.length; }

  /** Asks for the blocks that will be needed until an answer can be here. */
  #ask() {
    const row = this.#row, made = this.#made;
    if (!row || !row.frames || row.over || !made) return;
    const now = performance.now(), length = row.frames / row.rate;
    if (!this.#notes.size && !this.#changes.length && (row.silence >= SILENCE || (row.ended !== null && now - row.ended > TAIL * 1000))) { this.#stop(row); return; }
    // Until the first answer nothing is heard, so that nothing more is needed.
    if (row.at === null && row.calls) return;
    const wants = this.#trip + this.#cushion;
    let has = row.along + (row.at === null ? 0 : Math.max(0, row.at - row.out.edge) / this.#rate);
    while (has < wants && row.calls < ALONG) {
      const { bytes, sound } = blockOf(row.frames, this.#channels, this.#changes.splice(0), this.#points.splice(0)), sent = performance.now();
      row.along += length; has += length; row.calls++;
      const lost = setTimeout(() => this.#fail(row, new Error(`no sound came for ${LOST} s`)), LOST * 1000);
      made.params = this.#voicing.id === made.id ? this.#voicing.params : made.params;
      made.remote.process(bytes, row.small?.bitrate).then((body) => { row.along -= length; row.calls--; if (!row.over) this.#hear(row, body, sound, (performance.now() - sent) / 1000); }).catch((e) => this.#fail(row, e)).finally(() => clearTimeout(lost));
    }
  }
  #hear(row: Row, body: Uint8Array, sound: number, took: number) {
    this.#trip = Math.max(took, this.#trip + (took - this.#trip) * 0.1);
    const n = this.#channels, v = new DataView(body.buffer, body.byteOffset, body.length);
    let audio: Float32Array[];
    if (row.packets) {
      const all = row.packets.decode(body.subarray(8, 8 + v.getUint32(4, true)));
      if (all.length !== row.frames * n) throw new TypeError("the server gave a broken sound");
      audio = Array.from({ length: n }, (_, c) => Float32Array.from({ length: row.frames }, (_, i) => all[i * n + c]));
    } else {
      if (body.length < sound + row.frames * 4 * n) throw new TypeError("the server gave a broken sound");
      audio = Array.from({ length: n }, (_, c) => Float32Array.from({ length: row.frames }, (_, i) => v.getFloat32(sound + (c * row.frames + i) * 4, true)));
    }
    if (!audio.every((c) => c.every(Number.isFinite))) throw new RangeError("the server gave a sample that is not a number");
    row.silence = audio.every((c) => c.every((x) => Math.abs(x) < QUIET)) ? row.silence + row.frames / row.rate : 0;
    if (row.from) audio = audio.map((c, i) => row.from![i].take(c));
    const { edge } = row.out, now = performance.now();
    if (row.at === null) { row.at = edge; if (this.#starting !== null) { this.delay = now - this.#starting; this.#starting = null; } }
    else if (row.at < edge) {
      row.at = edge;
      // Several blocks may be late for one reason.
      if (now - row.clean > 100) this.#cushion = Math.min(MOST, this.#cushion + STEP);
      row.clean = now;
    } else if (now - row.clean > CLEAN * 1000) { this.#cushion = Math.max(LEAST, this.#cushion - STEP); row.clean = now; }
    if (audio[0].length) row.out.pour(row.at, audio);
    row.at += audio[0].length;
    this.#ask();
  }
  #close(row: Row) {
    row.over = true;
    row.packets?.close();
    if (this.#row !== row) return false;
    this.#row = null;
    clearInterval(this.#timer);
    return true;
  }
  #stop(row: Row) {
    if (!this.#close(row)) return;
    // The next notes wait until this is done.
    const { remote } = this.#made!, over = remote.stop();
    this.#making = this.#making.then(() => over).catch(() => { if (this.#made?.remote === remote) { remote.end(); this.#made = null; } });
    this.#idle();
  }
  #fail(row: Row, e: unknown) {
    if (row.over || !this.#close(row)) return;
    for (const n of this.#notes.values()) n.timers.forEach(clearTimeout);
    this.#notes.clear();
    [this.#changes, this.#points, this.#starting] = [[], [], null];
    this.#made?.remote.end();
    this.#made = null;
    if (!this.#over) { this.#failed(String((e as Error)?.message ?? e).slice(0, 500)); this.#idle(); }
  }
  /** Lets go of the instance. */
  end() {
    if (this.#over) return;
    this.#over = true;
    for (const n of this.#notes.values()) n.timers.forEach(clearTimeout);
    this.#notes.clear();
    if (this.#row) this.#close(this.#row);
    this.#made?.remote.end();
    this.#made = null;
  }
}
const SET_PARAMETER_VALUES = 9, SET_STATE = 37;
