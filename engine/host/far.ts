// The engine of a page whose threads cannot share memory: one thread computes the songs, and this side asks it.
import { encode } from "./cbor.ts";
import { FRAMES } from "./descriptor.ts";
import { type EngineOptions, SEEN, builtinsOf, songPool } from "./engine.ts";
import type { engineHere } from "./engine.ts";
import type { Ask, Said } from "./far.worker.ts";
import type { AudioFile, Descriptor, EngineExports, FarRenderer, Mode, Plan, Source, Status } from "./types.ts";

type Here = Awaited<ReturnType<typeof engineHere>>;
type Whole = Awaited<ReturnType<Here["load"]>>;
/** What a page can do with a song, wherever it is computed. */
export type AnySong = Pick<Whole, "length" | "sampleAt" | "beatAt" | "memoryUse" | "status" | "renderAgain" | "sung" | "meters" | "look" | "kept" | "setAudible" | "setInteractive" | "steady" | "connect" | "play" | "stop" | "waits" | "ready" | "ahead" | "update" | "render" | "dispose" | "edge" | "pour">;
export interface FarEngine extends Pick<Here, "renderers"> { builtins: Map<string, Descriptor>; load(plan: Plan, plugins: Source[], options?: { mode?: Mode; audio?: AudioFile[] }): Promise<AnySong> }
type Played = Parameters<Whole["play"]>[0];

/** Seconds without a sign of the thread after which it counts as stuck: while it makes instances and reads files, and else. */
const LONGEST = 120, LONG = 5;
const STUCK = "the engine does not respond";

/** Beats and samples of songs, computed on this thread because a picture needs them at once. */
class Clocks {
  #x: EngineExports; #memory: WebAssembly.Memory; #rate: number;
  constructor(engine: WebAssembly.Module, memory: WebAssembly.Memory, rate: number) {
    [this.#memory, this.#rate] = [memory, rate];
    this.#x = new WebAssembly.Instance(engine, { env: { memory } }).exports as unknown as EngineExports;
  }
  /** Null for a plan that the engine refuses; the thread says why. */
  make({ tempo, meter, length }: Plan) {
    const x = this.#x, bytes = encode({ tempo, ...(meter && { meter }), length, channels: [{}], master: 0, edges: [], plugins: [], tracks: [] }), at = x.engine_alloc(bytes.length, 16) >>> 0;
    new Uint8Array(this.#memory.buffer).set(bytes, at);
    const song = x.engine_song(at, bytes.length, this.#rate);
    x.engine_free(at, bytes.length, 16);
    if (song < 0 && song > -100) return null;
    return {
      /** Rounds halves to the even sample, as the engine does. */
      sample(beat: number) { const v = x.engine_song_sample(song, beat), r = Math.round(v); return r - v === 0.5 && r % 2 ? r - 1 : r; },
      beat: (sample: number) => x.engine_song_beat(song, Math.trunc(sample)),
      free() { x.engine_song_free(song); },
    };
  }
}
type Clock = NonNullable<ReturnType<Clocks["make"]>>;

/** Where the phonemes of a song are. */
export type Sung = NonNullable<ReturnType<Whole["sung"]>>;
/** What the thread told last about a song. `version` counts its edits, and `frame` is when it was there by the clock of the output. */
export interface Told { status: Status; length: number; use: number[]; version: number; frame: number | null; loop: [number, number] | null; /** Samples from the position to the first one that is surely not computed. */ ahead: number }

/** The thread, with the calls that wait for an answer. */
class Link {
  over = false; requests = 0; songs = new Map<number, Song>();
  /** Files and resources that the thread may ask for, by a name that says what is in them. */
  bodies = new Map<string, () => Promise<unknown>>();
  /** A module arrives as another object each time, so each goes once, and then as its number. An edit keeps the instances of the same module. */
  modules = new Map<object, number>();
  #worker: any; #calls = new Map<number, { done(v: any): void; failed(e: Error): void; part?(p: any): void; long: boolean }>(); #next = 0; #quiet = 0; #timer?: ReturnType<typeof setInterval>;
  static async open({ engine, relay, sampleRate, workerUrl, rendererUrl, farUrl }: EngineOptions) {
    const link = new Link(), Worker: any = globalThis.Worker ?? (await import("node:worker_threads")).Worker, worker = link.#worker = new Worker(farUrl ?? new URL("./far.worker.ts", import.meta.url), { type: "module" });
    if (worker.on) { worker.on("message", (m: Said) => link.#hear(m)); worker.on("error", (e: Error) => link.end(e.message)); worker.unref(); }
    else { worker.onmessage = (e: MessageEvent) => link.#hear(e.data); worker.onerror = (e: ErrorEvent) => { e.preventDefault?.(); link.end(e.message || "the thread did not start"); }; }
    // Ticks are counted, not the time, because a computer that slept has not waited.
    link.#timer = setInterval(() => { if (link.#quiet++ >= ([...link.#calls.values()].some((c) => c.long) ? LONGEST : LONG)) link.end(STUCK); else link.#post({ ping: true }); }, 1000);
    (link.#timer as any).unref?.();
    try { await link.call({ do: "start", args: [{ engine, relay, sampleRate, workerUrl: workerUrl && String(workerUrl), rendererUrl: rendererUrl && String(rendererUrl) }] }, { long: true }); } catch (e) { link.end(String((e as Error).message)); throw e; }
    return link;
  }
  #post(m: Ask, transfer: Transferable[] = []) { if (!this.over) this.#worker.postMessage(m, transfer); }
  tell(song: number, name: string, ...args: unknown[]) { this.#post({ song, do: name, args }); }
  /** `part` gets what comes before the answer. */
  call({ song, do: name, args }: { song?: number; do: string; args: unknown[] }, { transfer, long = false, part }: { transfer?: Transferable[]; long?: boolean; part?(p: any): void } = {}): Promise<any> {
    if (this.over) return Promise.reject(new Error(STUCK));
    const id = ++this.#next;
    return new Promise((done, failed) => {
      this.#calls.set(id, { done, failed, part, long });
      this.#worker.ref?.();
      try { this.#post({ id, song, do: name, args }, transfer); } catch (e) { this.#settle(id); failed(e as Error); }
    });
  }
  #settle(id: number) { const c = this.#calls.get(id); this.#calls.delete(id); if (!this.#calls.size) this.#worker.unref?.(); return c; }
  #hear(m: Said) {
    this.#quiet = 0;
    if ("told" in m) { this.requests = m.requests; this.songs.get(m.song)?.hear(m.told, m.peaks, m.sound, m.sung); }
    else if ("want" in m) {
      const body = this.bodies.get(m.body), answer = (a: { value?: unknown; error?: string }) => this.#post({ got: m.want, ...a }, a.value instanceof MessagePort ? [a.value] : []);
      Promise.resolve().then(() => { if (!body) throw new Error(`${m.body} is not there any more`); return body(); }).then((value) => answer({ value }), (e) => answer({ error: String(e?.message ?? e) }));
    } else if ("part" in m) { const c = this.#calls.get(m.id); try { c?.part?.(m.part); } catch (e) { this.#settle(m.id)?.failed(e as Error); } }
    else if ("id" in m) {
      const c = this.#settle(m.id);
      if (m.error === undefined) c?.done(m.value); else c?.failed(new ({ TypeError, RangeError }[m.name!] ?? Error)(m.error));
    }
  }
  /** Ends the thread, with every song that it computes. */
  end(reason: string) {
    if (this.over) return;
    this.over = true;
    clearInterval(this.#timer);
    this.#worker.terminate();
    for (const id of [...this.#calls.keys()]) this.#settle(id)!.failed(new Error(reason));
    this.songs.forEach((s) => s.lost());
  }
}

/** The files and the resources of the sources stay here, and the thread asks for what it needs. */
function sent(link: Link, song: number, sources: Source[]) {
  return sources.map(({ resources, files, module: given, renderer, ...plain }, i) => {
    let module: Source["module"] | number = given;
    if (typeof given === "object") {
      const known = link.modules.get(given), number = known ?? link.modules.size;
      if (known === undefined) { link.modules.set(given, number); link.tell(song, "module", number, given); }
      module = number;
    }
    const own = `resources/${song}/${plain.id ?? i}`, far = renderer && "port" in renderer ? { id: renderer.id, also: renderer.also, port: `renderer/${song}/${plain.id ?? i}/${renderer.id}` } : null;
    if (far) link.bodies.set(far.port, () => (renderer as FarRenderer).port());
    if (resources) link.bodies.set(own, resources);
    files?.forEach((f) => link.bodies.set(`file/${f.sha256}`, () => f.body()));
    return { ...plain, module, ...(renderer && { renderer: far ?? renderer as Exclude<Source["renderer"], FarRenderer> }), ...(resources && { resources: own }), ...(files && { files: files.map(({ body: _, ...f }) => ({ ...f, body: `file/${f.sha256}` })) }) };
  });
}
/** The decoded audio files stay here too. */
function sounds(link: Link, audio: AudioFile[]) {
  return audio.map(({ body, ...a }) => { link.bodies.set(`audio/${a.id}`, body); return { ...a, body: `audio/${a.id}` }; });
}
export type SentAudio = ReturnType<typeof sounds>[number];
/** Sources as they go to the thread. */
export type SentSource = ReturnType<typeof sent>[number];

/** A song that the thread computes. */
class Song implements AnySong {
  #link: Link; #id: number; #clocks: Clocks; #clock!: Clock; #sinkUrl?: string | URL; #rate: number;
  #told!: Told; #next: { version: number; clock: Clock } | null = null; #broken = false; #ended = false;
  #peaks: number[] = []; #old: number[] = [];
  #context: BaseAudioContext | null = null; #node: AudioWorkletNode | null = null; #running = false;
  constructor(link: Link, id: number, clocks: Clocks, rate: number, sinkUrl?: string | URL) { [this.#link, this.#id, this.#clocks, this.#rate, this.#sinkUrl] = [link, id, clocks, rate, sinkUrl]; }
  async load(plan: Plan, sources: Source[], mode: Mode, audio: AudioFile[]) {
    const clock = this.#clocks.make(plan);
    this.#link.songs.set(this.#id, this);
    try { await this.#link.call({ song: this.#id, do: "load", args: [plan, sent(this.#link, this.#id, sources), mode, sounds(this.#link, audio)] }, { long: true }); }
    catch (e) { this.#forget(); clock?.free(); throw e; }
    this.#clock = clock!;
  }
  #forget() { this.#link.songs.delete(this.#id); for (const k of [...this.#link.bodies.keys()]) if (k.startsWith(`resources/${this.#id}/`)) this.#link.bodies.delete(k); }
  hear(told: Told, peaks: number[] | undefined, sound?: { look: number; parts: Float32Array[] }, sung?: Sung) {
    if (sung) this.#sung = sung;
    if (this.#next && told.version >= this.#next.version) { this.#clock.free(); this.#clock = this.#next.clock; this.#next = null; }
    this.#told = told;
    peaks?.forEach((p, i) => { this.#peaks[i] = Math.max(p, this.#peaks[i] ?? 0); });
    if (sound?.look === this.#choice) for (const p of sound.parts) { this.#kept.copyWithin(0, p.length); this.#kept.set(p, this.#kept.length - p.length); }
  }
  lost() { this.#broken = true; this.#silence(); }
  #call(name: string, args: unknown[] = [], more?: Parameters<Link["call"]>[1]) {
    if (this.#ended) return Promise.reject(new Error("the song has ended"));
    this.#look();
    return this.#link.call({ song: this.#id, do: name, args }, more);
  }
  #tell(name: string, ...args: unknown[]) { if (!this.#ended) this.#link.tell(this.#id, name, ...args); }

  get length() { return this.#told.length; }
  get memoryUse() { return this.#told.use; }
  sampleAt(beat: number) { return this.#clock.sample(beat); }
  beatAt(sample: number) { return this.#clock.beat(sample); }
  status(): Status {
    const { status, frame, loop } = this.#told;
    let { position } = status;
    // The song went on since the last message, by a few milliseconds.
    if (frame !== null && this.#running && !status.finished && !this.#ended && !this.#broken) {
      const inside = loop && position < loop[1];
      position += Math.max(0, Math.min(2048, Math.round(this.#context!.currentTime * this.#rate) - frame)) || 0;
      if (inside && position >= loop[1]) position -= loop[1] - loop[0];
    }
    return { ...status, position, broken: status.broken || this.#broken };
  }
  /** With room for the way to the thread. */
  get edge() { return this.status().position + this.#told.ahead + 512; }
  pour(at: number, audio: Float32Array[]) { this.#tell("pour", at, audio); }
  meters(channels: number) {
    if (this.#peaks.length) [this.#old, this.#peaks] = [this.#peaks, []];
    return Array.from({ length: channels }, (_, i) => this.#old[i] ?? 0);
  }
  #looked: string | null = null; /** Counts the choices, as sound of the last one may still come. */ #choice = 0; #kept = new Float32Array(SEEN * 2 * FRAMES);
  look(id: string | null) {
    if (id === this.#looked) return;
    this.#looked = id;
    this.#kept.fill(0);
    this.#tell("look", id, ++this.#choice);
  }
  kept(blocks = SEEN) { return this.#looked === null ? null : this.#kept.slice(-blocks * 2 * FRAMES); }
  renderAgain() { this.#tell("renderAgain"); }
  #sung: Sung | null = null;
  sung(turn = -1) { return this.#ended || this.#sung?.turn === turn ? null : this.#sung; }
  async ahead(onRendered?: (share: number) => void) { await this.#call("ahead", [], { long: true, part: ({ share }) => onRendered?.(share) }); }
  setAudible(audible: (boolean | number)[]) { this.#tell("setAudible", audible); }
  setInteractive(on: boolean) { this.#tell("setInteractive", on); }
  steady() { this.#tell("steady"); }

  /** Tells the thread whether the output takes sound. */
  #look = () => { const running = this.#context?.state === "running"; if (running !== this.#running) this.#tell("running", this.#running = running); };
  async connect(context: BaseAudioContext) {
    if (context.sampleRate !== this.#rate) throw new RangeError(`the engine runs at ${this.#rate} Hz, the output at ${context.sampleRate} Hz`);
    await context.audioWorklet.addModule(this.#sinkUrl ?? new URL("./sink.ts", import.meta.url));
    const node = this.#node = new AudioWorkletNode(context, "soraoto-feed", { numberOfInputs: 0, outputChannelCount: [2] }), { port1, port2 } = new MessageChannel();
    node.port.postMessage(port2, [port2]);
    this.#context = context;
    context.addEventListener("statechange", this.#look);
    await this.#link.call({ song: this.#id, do: "connect", args: [port1] }, { transfer: [port1] });
    this.#look();
    return node;
  }
  #silence() {
    this.#context?.removeEventListener("statechange", this.#look);
    this.#node?.port.postMessage(null);
    this.#node?.disconnect();
    this.#node = null;
  }
  play(options: Played = {}): Promise<void> { this.#kept.fill(0); return this.#call("play", [options]); }
  stop(): Promise<void> { return this.#call("stop"); }
  /** The thread knows the phrases. Here some may be missing as long as not all are there; then `ready` is at once. */
  waits() { const r = this.#told.status.rendering; return !this.#ended && !!r && r.ready < r.total; }
  ready(options: Parameters<Whole["ready"]>[0] = {}): Promise<boolean> { return this.#call("ready", [options]).catch((e) => { if (this.#ended || this.#broken) return false; throw e; }); }
  async update(plan: Plan, sources: Source[], options: Parameters<Whole["update"]>[2] = {}) {
    // Edits come one after the other, so the clock of an earlier one is in use by then.
    const before = this.#updating, run = async () => {
      await before.catch(() => {});
      const clock = this.#clocks.make(plan);
      if (clock) this.#next = { version: this.#told.version + 1, clock };
      try { await this.#call("update", [plan, sent(this.#link, this.#id, sources), { ...options, audio: sounds(this.#link, options.audio ?? []) }], { long: true }); }
      finally { if (clock && this.#next?.clock === clock) { this.#next = null; clock.free(); } }
    };
    return this.#updating = run();
  }
  #updating: Promise<void> = Promise.resolve();
  async render({ onBlock, onRendered, onTap, ...options }: Parameters<Whole["render"]>[0]) {
    await this.#call("render", [options, !!onTap], { part({ audio, share, taps = 0 }: { audio?: Float32Array; share?: number; taps?: number }) {
      if (share !== undefined) onRendered?.(share);
      for (let at = 0; audio && at < audio.length;) for (let tap = 0; tap <= taps; tap++, at += 256) {
        const block = [audio.subarray(at, at + 128), audio.subarray(at + 128, at + 256)] as const;
        if (tap < taps) onTap!(tap, ...block); else onBlock(...block);
      }
    } });
  }
  async dispose(): Promise<string[]> {
    if (this.#ended) return [];
    const ending = this.#call("dispose").catch(() => []);
    this.#ended = true;
    const traps = await ending;
    this.#silence();
    this.#forget();
    return traps;
  }
}

/** Starts the thread with the first song, and another one after it got stuck. */
export async function farEngine(options: EngineOptions & { engine: WebAssembly.Module }): Promise<FarEngine> {
  const { sampleRate = 48000, engine } = options, pool = songPool(), builtins = builtinsOf(engine, pool), clocks = new Clocks(engine, pool.take(), sampleRate);
  let link: Promise<Link> | null = null, now: Link | null = null, songs = 0;
  return {
    renderers: { get requests() { return now?.requests ?? 0; } },
    builtins: new Map([...builtins].map(([name, { descriptor }]) => [name, descriptor])),
    async load(plan, plugins, { mode = "offline", audio = [] }: { mode?: Mode; audio?: AudioFile[] } = {}) {
      if (now?.over) link = null;
      now = await (link ??= Link.open({ ...options, sampleRate }).catch((e) => { link = null; throw e; }));
      const song = new Song(now, ++songs, clocks, sampleRate, options.sinkUrl);
      await song.load(plan, plugins, mode, audio);
      return song;
    },
  };
}
