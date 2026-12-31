// Browser and Node host of the engine: loads modules, creates the plugins, starts the threads.
// Has no dependency on web-player. engine/README.md describes the plan.
import { sizesOf } from "../ui/archive.ts";
import { checkLicenses } from "./licenses.ts";
import { Encoded, Float, decode, encode } from "./cbor.ts";
import { FRAMES, type Range, bus, configuration, descriptorOf, normalize, numeric, parameter, stereo, vocal } from "./descriptor.ts";
import { FULL, FeedOutput, type Output, SharedOutput, type Taken, breath, pause, until } from "./output.ts";
import { type Prepared, Rendered } from "./rendered.ts";
import { Renderers } from "./renderer.ts";
import { NAMES, bytesAsset, threaded } from "./services.ts";
export { FRAMES, descriptorOf };
import { type FarEngine, farEngine } from "./far.ts";
export type { AnySong as Song } from "./far.ts";
import { callAll, dylink, instantiate } from "./thread.ts";
import type { AudioBus, AudioFile, Automation, Begin, Calls, Change, Descriptor, EngineExports, Loop, Mode, Parameter, Plan, Setup, SongFile, Source, Status, Unit, Value, SungPhrase } from "./types.ts";
import { PIECE } from "./pcm.ts";

export type * from "./types.ts";

/** Milliseconds after which the engine has ended an instance that was replaced. */
const RINGS = 11_000;
const PAGE = 65536, STACK = 128 * 1024;
const OP = { CONFIGURE: 2, SET_PARAMETER_VALUES: 9, LOAD_FACTORY_PRESET: 10, SET_STATE: 37, SET_FILE: 41 };
const ERRORS: Record<string, string> = { "-1": "the plan is not valid", "-2": "the routing feeds back into itself", "-3": "the loop is too short" };
/** Imports a plugin may have. */
const PLUGIN_IMPORTS = new Set([...NAMES.map((n) => `soraoto_host_v1.${n}`), "env.memory", "env.__indirect_function_table", "env.__memory_base", "env.__table_base", "env.__stack_pointer"]);

/** The descriptor of a module that this engine can use. It runs nothing of the module. */
export function checkedDescriptor(module: WebAssembly.Module): Descriptor {
  const descriptor = descriptorOf(module), unknown = WebAssembly.Module.imports(module).map((x) => `${x.module}.${x.name}`).filter((n) => !PLUGIN_IMPORTS.has(n));
  if (unknown.length) throw new TypeError(`${descriptor.name} needs ${unknown.join(", ")}, which this engine does not provide`);
  checkLicenses(descriptor, sizesOf(module));
  return descriptor;
}

const compile = async (source: WebAssembly.Module | BufferSource) => source instanceof WebAssembly.Module ? source : WebAssembly.compile(source);
const RING = 96;
/** Most blocks that `kept` gives (`SEEN` in `soraoto-engine-core`), 8192 samples. */
export const SEEN = 64;
/** Milliseconds that a thread computes before it looks at its messages, when it computes alone. */
const TURN = 8;
/** Why this environment cannot run the engine, or null. */
export function unsupported() {
  if (globalThis.isSecureContext === false) return "the page needs HTTPS";
  // A shared memory and a SIMD instruction.
  if (!WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11]))) return "this browser has no WebAssembly SIMD or shared memory";
  return null;
}

interface Thread { done: Promise<string[]> | null; begin(message: Begin | Change): Promise<void>; terminate(): void }

/** A worker thread. `begin(message)` lets it work and resolves when it does; `done` resolves with its traps when it stops. */
async function spawn(workerUrl?: string | URL) {
  const url = workerUrl ?? new URL("./worker.ts", import.meta.url);
  const Worker: any = globalThis.Worker ?? (await import("node:worker_threads")).Worker;
  const worker = new Worker(url, { type: "module" });
  const listen = (type: string, f: (data: any) => void) => worker.on ? worker.on(type, f) : worker.addEventListener(type, (e: any) => f(type === "error" ? new Error(e.message) : e.data));
  let started: { resolve(): void; reject(e: Error): void }, stopped: (traps: string[]) => void, failure: Error | undefined;
  const fail = (e: Error) => { failure = e; started?.reject(e); stopped?.([String(e.message)]); };
  // In Node, a thread without work does not keep the program alive.
  listen("message", (m) => { if (m.started) started.resolve(); else if (m.stopped) { worker.unref?.(); stopped(m.traps); } else fail(new Error(m.error)); });
  listen("error", fail);
  const thread: Thread = {
    done: null,
    begin(message) {
      if (failure) throw failure;
      const ready = new Promise<void>((resolve, reject) => { started = { resolve, reject }; });
      thread.done = new Promise<string[]>((resolve) => { stopped = resolve; });
      worker.ref?.();
      worker.postMessage(message);
      return ready;
    },
    terminate: () => worker.terminate(),
  };
  return thread;
}

/** Milliseconds that a plugin may take to read its files. */
const READS = 120_000;
/** A thread that prepares plugins with files, because only a thread can read a part of a file at once. */
class Reader {
  #url?: string | URL; #worker: any;
  constructor(url?: string | URL) { this.#url = url; }
  async call(message: Calls): Promise<[name: string, status: number]> {
    const Worker: any = globalThis.Worker ?? (await import("node:worker_threads")).Worker;
    const worker = this.#worker ??= new Worker(this.#url ?? new URL("./worker.ts", import.meta.url), { type: "module" });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await new Promise((resolve, reject) => {
        const answer = (m: any) => (m.called ? resolve(m.called) : reject(new Error(m.error))), failed = (e: any) => reject(new Error(e.message || "the thread did not start"));
        if (worker.on) { worker.removeAllListeners(); worker.on("message", answer); worker.on("error", failed); }
        else { worker.onmessage = (e: MessageEvent) => answer(e.data); worker.onerror = failed; }
        timer = setTimeout(() => reject(new Error(`no answer in ${READS / 1000} s`)), READS);
        worker.postMessage(message);
      });
    } catch (e) { this.end(); throw e; } finally { clearTimeout(timer); }
  }
  end() { this.#worker?.terminate(); this.#worker = undefined; }
}

/**
 * Memories of one kind, in pages. A browser reserves the maximum at once and limits the sum for a page: Safari
 * allows about 20 GiB, and keeps memories that nothing uses any more. So the memories of ended songs are used again.
 */
class Pool {
  #free: WebAssembly.Memory[] = [];
  size: WebAssembly.MemoryDescriptor;
  constructor(initial: number, maximum: number) { this.size = { initial, maximum, shared: true }; }
  /** A memory full of zeros. It may be larger than a new one. */
  take() {
    const memory = this.#free.pop();
    if (!memory) return new WebAssembly.Memory(this.size);
    new Uint8Array(memory.buffer).fill(0);
    return memory;
  }
  /** Takes back a memory that no thread uses any more. */
  give(memory: WebAssembly.Memory) { this.#free.push(memory); }
}

/** Memories for songs, of 768 MiB at most: half for the audio files, which the page limits, and half for the rest. */
export const songPool = () => new Pool(128, 12288);

/** The effects linked into the engine: identifier, number and descriptor. */
interface Builtin { number: number; descriptor: Descriptor }
export function builtinsOf(engine: WebAssembly.Module, pool: Pool) {
  const memory = pool.take();
  const x = new WebAssembly.Instance(engine, { env: { memory } }).exports as unknown as EngineExports, out = x.engine_alloc(16, 4), found = new Map<string, Builtin>();
  const read = (at: number, length: number) => new Uint8Array(memory.buffer, at, length).slice();
  for (let number = 0; x.builtin_describe(number, out); number++) {
    const [name, nameLength, descriptor, length] = new Uint32Array(memory.buffer, out, 4);
    found.set(new TextDecoder().decode(read(name, nameLength)), { number, descriptor: decode(read(descriptor, length)) });
  }
  pool.give(memory);
  return found;
}

/**
 * The plugin entries of the plan, with what the descriptors know filled in. `lanes[i]` holds what an edit adds:
 * constant curves for changed parameters, and the values that the plugin holds so far.
 */
interface Lanes { constant: Record<string, Automation>; from: Record<string, number | undefined> }
function describe(plan: Plan, descriptors: Descriptor[], lanes: (Lanes | null)[] = []) {
  const plugins = plan.plugins.map((p, i) => {
    const d = descriptors[i], output = bus(d, "output", "main"), input = bus(d, "input", "main");
    if (!output) throw new TypeError(`${d.name} has no main output`);
    const params = Object.entries({ ...p.automation, ...lanes[i]?.constant }).map(([path, a]) => {
      const { id, min, max, scale, p: { type } } = parameter(d, path);
      return { step: type !== "float" || undefined, from: lanes[i]?.from[path], id, min, max, log: scale.kind === "log" || undefined, power: scale.kind === "power" ? scale.exponent : undefined, curves: a.curves, lfo: a.lfo };
    });
    return { events: d.event_buses.find((b) => b.direction === "input")?.id ?? 0, input: input?.id, rendered: d.renderer?.bus_id, output: output.id, outputs: p.outputs?.length ? p.outputs.map((id) => [id, renderedFor(d, id) ?? null]) : undefined, merge: !!p.merge, vocal: vocal(d) || undefined, params };
  });
  // The seconds of the phonemes are only for the renderer.
  const tracks = plan.tracks.map((t) => (t.notes.some((n) => n.length > 8) ? { ...t, notes: t.notes.map((n) => (n[7] ? n.slice(0, 8) : n.slice(0, 7))) } : t));
  return { ...plan, plugins, tracks };
}

/** The input that gets the rendered sound of another output. */
const renderedFor = (d: Descriptor, output: number) => d.renderer?.outputs?.find((o) => o.bus_id === output)?.rendered_id;
/** Audio buses the song uses: the main ones, connected sidechains, and the outputs that go their own way. */
function activeBuses(plan: Plan, d: Descriptor, index: number) {
  const keyed = new Set(plan.edges.filter((e) => e.sidechain?.[0] === index).map((e) => e.sidechain![1]));
  const others = plan.plugins[index].outputs ?? [], used = new Set([d.renderer?.bus_id, ...others, ...others.map((o) => renderedFor(d, o))]);
  if (others.length && !d.io_modes.includes("advanced")) throw new TypeError(`${d.name} has only one output`);
  const buses = d.audio_buses.filter((b) => b.role === "main" || used.has(b.id) || b.required || keyed.has(b.id));
  return buses.map((b) => {
    const layout = stereo(b);
    if (!layout) throw new TypeError(`${d.name}: bus ${b.name} has no stereo layout`);
    return { bus_id: b.id, layout, presentation_latency_samples: 0 };
  });
}

/** Whether two instances have the same connections, so that one can ring on beside the other. */
const alike = (a: Part, b: Part) => a.module === b.module && a.isolated === b.isolated && a.preset === b.preset && a.merge === b.merge && a.buses === b.buses;

/**
 * What the curves of a plugin must add so that instance `old` can go on as `part`, or null when a new instance is needed.
 * `old.lanes` are the parameters that curves move already, so the engine knows their values.
 */
function continued(old: Item, part: Part, automation: Record<string, Automation> = {}): Lanes | null {
  if (!alike(old, part) || old.kept !== part.kept) return null;
  const constant: Lanes["constant"] = {}, from: Lanes["from"] = {}, d = part.descriptor;
  for (const path of new Set([...Object.keys({ ...old.params, ...part.params, ...automation }), ...old.lanes])) {
    const q = parameter(d, path), smooth = q.p.type === "float";
    // The values of a preset are not known here.
    const value = ({ params, preset }: Part) => { const v = params[path] ?? (preset === undefined ? q.p.default : undefined); return v === undefined ? undefined : numeric(q, v); };
    const [was, now] = [value(old), value(part)];
    if (path in automation) {
      if (old.lanes.has(path)) continue;
      if (smooth && was === undefined) return null;
      from[path] = was;
    } else if (old.lanes.has(path)) {
      if (now === undefined) return null;
      constant[path] = { curves: [now] };
    } else if (was !== now || (path in old.params) !== (path in part.params)) {
      if (was === undefined || now === undefined || !smooth || q.p.automation === "none") return null;
      [constant[path], from[path]] = [{ curves: [now] }, was];
    }
  }
  return { constant, from };
}

/** A source with what was found out about it, and the instance made from it. */
interface Part {
  id: string; module: WebAssembly.Module | string; linked?: Builtin | null; descriptor: Descriptor; preset?: string | number; params: Record<string, Value>;
  isolated: boolean; merge: boolean; buses: string;
  state?: Uint8Array; files: SongFile[]; resources?: Source["resources"]; renderer?: Source["renderer"]; live?: boolean;
  /** Tells two states with their files apart. */
  kept: string;
}
interface Item extends Part { /** When an instance that was replaced has ended for sure. */ until?: number; lanes: Set<string>; unit: Unit | null; blocks: [at: number, size: number, align: number][]; slot: number[] }
/** What `#make` made for a plan: addresses in the memory of the engine, and instances. */
interface Made { song: number; slots: number; reuse: number; items: Item[]; ringing: Item[]; fresh: Item[]; units: Unit[]; bytes: number; sung: Prepared; sounds: Map<string, Sound> }
/** Samples of an audio file in the memory of the engine. */
interface Sound { at: number; bytes: number; right: number; frames: number }
interface Engine {
  modules: Setup["modules"]; builtins: Map<string, Builtin>; pools: { song: Pool; plugin: Pool };
  renderers: Renderers; sampleRate: number; workers: number; workerUrl?: string | URL; sinkUrl?: string | URL;
  /** Whether this thread computes the songs itself. */
  alone: boolean;
}

/** Memory of one isolated plugin. Nothing is returned, as in the engine's memory. */
class Own {
  memory: WebAssembly.Memory; next = 1024;
  constructor(memory: WebAssembly.Memory) { this.memory = memory; }
  alloc(size: number, align: number) {
    const at = Math.ceil(this.next / align) * align;
    this.next = at + size;
    const missing = Math.ceil(this.next / PAGE) - this.memory.buffer.byteLength / PAGE;
    if (missing > 0) this.memory.grow(missing);
    return at;
  }
}

/** A song on its own memory and threads. */
class Song {
  static async load(engine: Engine, plan: Plan, sources: Source[], mode: Mode, audio: AudioFile[]) {
    const song = new Song();
    try { await song.#load(engine, plan, sources, mode, audio); return song; }
    catch (e) { song.terminate(); if (!song.#threaded) song.#recycle(); throw e; }
  }

  #engine!: Engine; #threads: Thread[] = []; #x!: EngineExports; #h = 0; #control!: ReturnType<typeof instantiate>; #setup!: Setup; #memory!: WebAssembly.Memory; #mode!: Mode; #traps: string[] = [];
  /** The plugins in the order of the plan, and the units their code lives in. */
  #items: Item[] = []; /** Instances that were replaced and still sound. */ #ringing: Item[] = []; #files = new Map<string, Uint8Array>(); #units = new Map<WebAssembly.Module, Unit>(); #key = 0; #holes: number[] = [];
  #rendered!: Rendered; /** Ends the waiting for rendered sound. */ #waits: AbortController | null = null;
  #scratch = 0; #scratchSize = 0; #tracks = 0; #channels = 0; #taps = 0;
  #audioStack = 0; #output: Output | null = null; #feed: FeedOutput | null = null; #working = false; #last: Promise<unknown> = Promise.resolve();
  #lead = RING; #underruns = 0; #metered = 0; #playing: { loop: Loop } | null = null; #failed = false;
  /** Whether threads got the memory, and the last status of a song that ended. */
  #threaded = false; #over: Status | null = null;

  async #load(engine: Engine, plan: Plan, sources: Source[], mode: Mode, audio: AudioFile[]) {
    const { modules, workers } = this.#engine = engine;
    this.#mode = mode;
    const parts = await this.#resolve(plan, sources);
    const memory = this.#memory = engine.pools.song.take();
    // After the workers come the control thread, the audio thread and the one that reads files.
    const boot = new WebAssembly.Instance(modules.engine, { env: { memory } }).exports as unknown as EngineExports, stack = boot.engine_alloc(STACK * (workers + 3), 16) >>> 0;
    this.#audioStack = stack + STACK * (workers + 2);
    this.#setup = { modules, memory, stackSize: STACK, stack, units: [] };
    this.#control = instantiate(this.#setup, workers, { asset: (uri) => { const bytes = this.#files.get(uri); return bytes && bytesAsset(bytes); } });
    this.#x = this.#control.engine;
    this.#rendered = new Rendered({ x: this.#x, memory, rate: engine.sampleRate, renderers: engine.renderers, position: () => this.#position(), playing: () => this.#playing });
    const made = await this.#made(plan, parts, audio, []);
    this.#h = this.#rendered.engine = this.#checked(this.#x.engine_new(made.song, made.slots, workers));
    this.#adopt(plan, made);
    this.#rendered.adopt(made.sung);
    await this.#spawn();
  }

  /** Computes on this thread, if there are no others, until enough lies ready. Messages come in meanwhile. */
  async #work() {
    if (!this.#engine.alone || this.#working) return;
    this.#working = true;
    try { while (!this.#over && this.#turn()) await breath(); } finally { this.#working = false; }
  }
  /** Computes for a few milliseconds. Returns false when there is nothing more to do. */
  #turn() {
    for (const end = performance.now() + TURN; performance.now() < end;) {
      let done = 0;
      try { done = this.#x.engine_step(this.#h, 0); }
      catch (e) { this.#traps.push(String((e as Error)?.message ?? e)); this.#control.reset(); this.#x.engine_recover(this.#h, 0); done = 1; }
      if (!this.#feed?.fill() && !done) return false;
    }
    return true;
  }

  /** Starts the missing threads. A song uses at most one per plugin. */
  async #spawn() {
    const { workers, workerUrl, alone } = this.#engine, first = this.#threads.length;
    if (alone) return;
    this.#threaded = true;
    const added = await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, this.#items.length)) - first }, () => spawn(workerUrl)));
    this.#threads.push(...added);
    await Promise.all(added.map((t, i) => t.begin({ setup: this.#setup, engine: this.#h, worker: first + i })));
  }

  #checked(result: number) {
    if (result < 0 && result > -100) throw new TypeError(ERRORS[result]);
    return result;
  }
  #alloc(size: number, align: number) {
    const p = this.#x.engine_alloc(size, align) >>> 0;
    if (!p) throw new RangeError("out of memory");
    return p;
  }

  /** Module and descriptor of each source. */
  async #resolve(plan: Plan, sources: Source[]): Promise<Part[]> {
    const { builtins } = this.#engine;
    return Promise.all(sources.map(async ({ id, module: source, memory, preset, params = {}, state, files = [], resources, renderer, live }, i) => {
      const linked = typeof source === "string" ? builtins.get(source) : null;
      if (linked === undefined) throw new RangeError(`the engine has no effect ${source}`);
      if (linked && memory === "isolated") throw new TypeError(`${source} is part of the engine and cannot be isolated`);
      const module = typeof source === "string" ? source : await compile(source), descriptor = linked?.descriptor ?? checkedDescriptor(module as WebAssembly.Module);
      Rendered.check({ descriptor, renderer, preset });
      return {
        id: id ?? String(i), module, linked, descriptor, preset, params, isolated: !linked && (memory ?? "isolated") === "isolated",
        merge: !!plan.plugins[i]?.merge, buses: activeBuses(plan, descriptor, i).map((b) => b.bus_id).join(),
        state, files, resources, renderer, live, kept: state || files.length ? JSON.stringify([state && Array.from(state, (b) => String.fromCharCode(b)).join(""), files.map((f) => [f.slot, f.name, f.sha256])]) : "",
      };
    }));
  }

  /** `#make`, with what new instances read while they are made. It is let go of again. */
  async #made(plan: Plan, parts: Part[], audio: AudioFile[], old: Item[]): Promise<Made> {
    // A thread that computes alone can also read a part of a file at once.
    this.#reader = this.#engine.alone ? { call: callAll, end() {} } : new Reader(this.#engine.workerUrl);
    try { return await this.#make(plan, parts, audio, old); }
    finally { this.#files.clear(); this.#reader.end(); }
  }
  #reader!: Pick<Reader, "call" | "end">;

  /** Prepares the song, reuses `old` instances where that is possible, and creates the others. */
  async #make(plan: Plan, parts: Part[], audio: AudioFile[], old: Item[]): Promise<Made> {
    if (plan.clips?.some((c) => !audio[c[1]])) throw new TypeError("a clip has no audio file");
    const x = this.#x, descriptors = parts.map((p) => p.descriptor), byId = new Map(old.map((item, i) => [item.id, i]));
    const lanes = parts.map((part, i) => (byId.has(part.id) ? continued(old[byId.get(part.id)!], part, plan.plugins[i].automation) : null));
    const encoded = () => {
      const bytes = encode(describe(plan, descriptors, lanes)), at = this.#alloc(bytes.length, 16);
      try {
        new Uint8Array(this.#memory.buffer).set(bytes, at);
        const stopped = x.engine_check(at, bytes.length);
        if (stopped >= 0) throw new TypeError(`${ERRORS[-1]} (byte ${stopped} of the encoded plan)`);
        return this.#checked(x.engine_song(at, bytes.length, this.#engine.sampleRate));
      } finally { x.engine_free(at, bytes.length, 16); }
    };
    let song = encoded();
    const full = lanes.map((l, i) => (l && !x.engine_fits(this.#h, byId.get(parts[i].id)!, song, i) ? i : -1)).filter((i) => i >= 0);
    if (full.length) {
      x.engine_song_free(song);
      full.forEach((i) => { lanes[i] = null; });
      song = encoded();
    }
    // An instance with another state rings on beside the new one. So do those that it has replaced shortly before.
    const pairs: [plugin: number, instance: number][] = [], ringing: Item[] = [], now = performance.now();
    if (this.#playing) parts.forEach((part, i) => {
      const at = byId.get(part.id), was = at === undefined ? undefined : old[at];
      if (!was || !alike(was, part)) return;
      if (!lanes[i] && was.kept !== part.kept) { pairs.push([i, at!]); ringing.push({ ...was, until: now + RINGS }); }
      this.#ringing.map((r, k) => [r, k] as const).filter(([r]) => r.id === part.id && r.until! > now).slice(-3).forEach(([r, k]) => { pairs.push([i, old.length + k]); ringing.push(r); });
    });
    const bytes = parts.length * 44 + 4 + pairs.length * 8, made: Made = { song, slots: 0, reuse: 0, items: [], ringing, fresh: [], units: [], bytes, sung: { voices: [] }, sounds: new Map() };
    try {
      for (const [i, file] of audio.entries()) {
        const { at, right, frames } = await this.#read(file, made);
        x.engine_song_sound(song, i, at, right, frames);
      }
      made.sung = await this.#rendered.prepare(song, plan, parts);
      made.slots = this.#alloc(bytes, 4);
      made.reuse = made.slots + parts.length * 40;
      new Int32Array(this.#memory.buffer).set([pairs.length, ...pairs.flat()], made.reuse / 4 + parts.length);
      for (const [i, part] of parts.entries()) {
        const at = lanes[i] ? byId.get(part.id)! : -1, moved = new Set(Object.keys({ ...plan.plugins[i].automation, ...lanes[i]?.constant }));
        const item = lanes[i] ? { ...old[at], params: part.params, lanes: moved } : await this.#create(plan, part, i, made, moved);
        new Int32Array(this.#memory.buffer)[made.reuse / 4 + i] = at;
        if (!lanes[i]) new Uint32Array(this.#memory.buffer).set(item.slot, made.slots / 4 + i * 10);
        made.items.push(item);
      }
      return made;
    } catch (e) {
      x.engine_song_free(song);
      this.#discard(made);
      throw e;
    }
  }

  /** Creates the plugin `i`. Whatever it allocates is recorded first, for `#discard`. */
  async #create(plan: Plan, part: Part, i: number, made: Made, lanes: Set<string>): Promise<Item> {
    // The files of a renderer that is far away stay where it is.
    const resources = [...((await part.resources?.()) ?? [])].map(([path, body]) => [`plugin://${part.descriptor.id}/${path}`, body] as const);
    const assets = new Map<string, Uint8Array | Blob>([...resources, ...await Promise.all((part.renderer && "port" in part.renderer ? [] : part.files).map(async (f) => [`asset://${f.sha256}`, await f.body()] as const))]), waits = [...assets.values()].some((b) => b instanceof Blob);
    this.#files = waits ? new Map() : assets as Map<string, Uint8Array>;
    const x = this.#x, { linked, descriptor: d } = part, memory = this.#memory;
    const { linked: _, ...kept } = part, item: Item = { ...kept, lanes, unit: null, blocks: [], slot: [] };
    made.fresh.push(item);
    const shared = (size: number, align: number) => { const p = this.#alloc(size, align); item.blocks.push([p, size, align]); return p; };
    const own = part.isolated ? new Own(this.#engine.pools.plugin.take()) : null, m = own?.memory ?? memory, alloc = own ? (size: number, align: number) => own.alloc(size, align) : shared;
    if (!linked) item.unit = this.#unit(part.module as WebAssembly.Module, own, made);
    const { exports, functions } = item.unit ? this.#control.units.get(item.unit.key)! : { exports: {} as Record<string, any>, functions: [0, 0, 0, 0, 0, 0] };
    /** Calls that wait for the thread which can read the files. */
    const later: Calls["calls"] | null = waits ? [] : null;
    const good = (name: string, status: number) => { if (status < 0) throw new Error(`${d.name}: ${name} failed (${status})`); return status; };
    const now = (name: string, ...args: number[]) => good(name, linked ? (x as Record<string, any>)[`builtin_${name}`](linked.number, ...args) : exports[`soraoto_plugin_${name}`](...args));
    const call = (name: string, ...args: number[]) => { if (later) later.push([name, ...args]); else now(name, ...args); };
    const put = (bytes: Uint8Array) => { const p = alloc(Math.max(1, bytes.length), 16); new Uint8Array(m.buffer).set(bytes, p); return p; };
    const [events, points, text] = [0, 1, 3].map((k) => x.engine_capacity(made.song, i, k)), mode = this.#mode;
    const config = encode(configuration(part.descriptor, activeBuses(plan, part.descriptor, i), part.state, part.files, { sampleRate: this.#engine.sampleRate, mode: d.process_modes.includes(mode) ? mode : d.process_modes[0], events, points, text }));
    const c = put(config), layout = alloc(8, 4);
    now("layout", c, config.length, layout);
    const [size, align] = new Uint32Array(m.buffer, layout, 2), inst = alloc(size, align);
    const send = (op: number, body: Uint8Array) => call("control", inst, op, put(body), body.length, 0, 0);
    call("create", inst, c, config.length);
    send(OP.CONFIGURE, config);
    if (part.preset !== undefined) {
      const preset = d.factory_presets.find((p) => p.meta.name === part.preset || p.id === part.preset);
      if (!preset) throw new RangeError(`${d.name} has no preset ${part.preset}`);
      send(OP.LOAD_FACTORY_PRESET, encode({ preset_id: preset.id }));
    }
    for (const { name, size, sha256, slot } of part.files) send(OP.SET_FILE, encode({ name, size, uri: `asset://${sha256}`, ...(slot && { slot }) }));
    if (part.state) send(OP.SET_STATE, encode({ target: "song", state: new Encoded(part.state) }));
    const values = Object.entries(part.params).map(([path, value]) => {
      const q = parameter(d, path);
      return { parameter_id: q.id, value: { kind: "numeric", normalized: new Float(normalize(q, value)) } };
    });
    if (values.length) send(OP.SET_PARAMETER_VALUES, encode({ values }));
    call("activate", inst);
    call("start_processing", inst);
    if (later) good(...await this.#reader.call({ setup: { ...this.#setup, units: [item.unit!] }, thread: this.#engine.workers + 2, key: item.unit!.key, calls: later, assets }));
    const far = own ? own.alloc(x.engine_capacity(made.song, i, 2), 64) : 0;
    item.slot = [inst, now("latency_samples", inst), ...functions, far, linked ? linked.number + 1 : 0];
    return item;
  }

  /** The code of a module: once for all plugins on the memory of the engine, and once for each isolated plugin. */
  #unit(module: WebAssembly.Module, own: Own | null, made: Made): Unit {
    const known = own ? undefined : this.#units.get(module);
    if (known) return known;
    const { size, align } = dylink(module), alloc = own ? (n: number, k: number) => own.alloc(n, k) : (n: number, k: number) => this.#alloc(n, k);
    const at = own && this.#holes.length ? this.#holes.pop()! : this.#x.__indirect_function_table.length;
    const unit: Unit = { key: this.#key++, module, memory: own?.memory ?? null, base: alloc(Math.max(1, size), Math.max(16, align)), stack: own ? own.alloc(STACK * (this.#engine.workers + 3), 16) : 0, at };
    this.#control.add(unit);
    // A shared module stays for good, as other songs of the same session will use it again.
    if (!own) this.#units.set(module, unit);
    this.#setup.units.push(unit);
    made.units.push(unit);
    return unit;
  }
  /** Ends an isolated unit on this thread. Its place in the table is free when no other thread has it. */
  #release(unit: Unit) {
    this.#control.remove(unit.key);
    this.#setup.units.splice(this.#setup.units.indexOf(unit), 1);
    this.#holes.push(unit.at);
  }
  /** Samples that clips play, and those that a clip before the last edit may still end with. */
  #sounds = new Map<string, Sound>(); #leaving = new Map<string, Sound>();
  /** Copies an audio file into the memory of the engine. */
  async #read({ id, channels, frames, body }: AudioFile, made: Made): Promise<Sound> {
    // One that an edit took away may come back at once.
    const kept = made.sounds.get(id) ?? this.#sounds.get(id) ?? this.#leaving.get(id);
    if (kept) { made.sounds.set(id, kept); return kept; }
    const bytes = Math.max(1, channels * frames) * 4, at = this.#alloc(bytes, 16), sound: Sound = { at, bytes, right: at + (channels - 1) * frames * 4, frames };
    made.sounds.set(id, sound);
    const blob = await body();
    if (blob.size !== channels * frames * 4) throw new TypeError(`audio file ${id} has ${blob.size} bytes and not ${channels * frames * 4}`);
    for (let first = 0; first < frames; first += PIECE) {
      const count = Math.min(PIECE, frames - first), piece = new Float32Array(await blob.slice(first * channels * 4, (first + count) * channels * 4).arrayBuffer());
      for (let c = 0; c < channels; c++) new Float32Array(this.#memory.buffer).set(piece.subarray(c * count, (c + 1) * count), at / 4 + c * frames + first);
    }
    return sound;
  }
  /** Gives the memory of samples back that are not in `kept`. */
  #drop(sounds: Map<string, Sound>, ...kept: Map<string, Sound>[]) { for (const [id, s] of sounds) if (!kept.some((k) => k.has(id))) this.#x.engine_free(s.at, s.bytes, 16); }

  #free({ unit, blocks }: Item) {
    blocks.forEach((b) => this.#x.engine_free(...b));
    if (unit?.memory) this.#release(unit);
  }
  /** Undoes `#make`. The threads never saw its isolated units; they get the shared ones with the next edit. */
  #discard(made: Made) {
    made.fresh.forEach((item) => { this.#free(item); if (item.unit?.memory) this.#engine.pools.plugin.give(item.unit.memory); });
    this.#unseen.push(...made.units.filter((u) => !u.memory));
    this.#rendered.discard(made.sung);
    this.#drop(made.sounds, this.#sounds, this.#leaving);
    if (made.slots) this.#x.engine_free(made.slots, made.bytes, 4);
  }
  #unseen: Unit[] = [];

  /** Takes over what `#make` made, once the engine has it. */
  #adopt(plan: Plan, made: Made) {
    [this.#items, this.#ringing] = [made.items, made.ringing];
    // The clips of the last song still pass over. Those before it are gone.
    this.#drop(this.#leaving, this.#sounds, made.sounds);
    [this.#leaving, this.#sounds] = [this.#sounds, made.sounds];
    [this.#tracks, this.#channels, this.#taps] = [plan.tracks.length, plan.channels.length, plan.taps?.length ?? 0];
    this.#x.engine_free(made.slots, made.bytes, 4);
    const ids = plan.channels.map((c) => c.id!), looked = this.#looked === null ? -1 : ids.indexOf(this.#looked);
    // The engine finds the channel in an edited song itself, but not one that comes back.
    if (looked >= 0 && !this.#ids.includes(this.#looked!)) this.#x.engine_look(this.#h, looked);
    this.#ids = ids;
    const size = Math.max(48, this.#tracks, this.#mode === "realtime" ? SEEN * 2 * FRAMES * 4 : 0);
    if (size <= this.#scratchSize) return;
    if (this.#scratchSize) this.#x.engine_free(this.#scratch, this.#scratchSize, 8);
    this.#scratch = this.#alloc(size, 8);
    this.#scratchSize = size;
  }

  /** Samples. */
  get length() { return this.#x.engine_length(this.#h); }
  sampleAt(beat: number) { return this.#x.engine_sample(this.#h, beat); }
  beatAt(sample: number) { return this.#x.engine_beat(this.#h, sample); }
  /** First address that was never allocated, and the size of the memory. Only `update` moves them. */
  get memoryUse() { return [this.#x.engine_used(), this.#memory.buffer.byteLength]; }

  /** Also after the end of the song. */
  status(): Status {
    if (this.#over) return this.#over;
    this.#x.engine_status(this.#h, this.#scratch);
    const [position, finished, underruns, faults, plugin, broken] = new Float64Array(this.#memory.buffer, this.#scratch, 6);
    // What went to the audio thread as a message is not heard yet.
    const heard = this.#feed && { ...(this.#feed.place ? { position: this.#feed.place.position, finished: this.#feed.place.finished } : { position: this.#begun, finished: false }), underruns: this.#feed.misses };
    return { position, finished: !!finished, underruns, ...heard, faults, faulty: plugin < 0 ? null : this.#items[plugin]?.descriptor.name, broken: !!broken || this.#failed, rendering: this.#rendered.status(!!this.#waits) };
  }
  /** Where the song began to play. */
  #begun = 0;
  #position() { if (!this.#scratch) return 0; if (this.#feed) return this.#feed.place?.position ?? this.#begun; this.#x.engine_status(this.#h, this.#scratch); return new Float64Array(this.#memory.buffer, this.#scratch, 1)[0]; }
  /** The first sample that no thread can have computed yet, so that sound for it still comes in time. */
  get edge() {
    if (this.#over || !this.#scratch) return 0;
    this.#x.engine_status(this.#h, this.#scratch);
    // Effects that look ahead let the instruments work ahead by as much.
    return new Float64Array(this.#memory.buffer, this.#scratch, 1)[0] + (this.#lead + 2) * FRAMES + this.#items.reduce((n, item) => n + (item.slot[1] ?? 0), 0);
  }
  /** Gives sound to the source that is `live`, from the project sample `at` on. */
  pour(at: number, audio: Float32Array[]) { if (!this.#over) this.#rendered.pour(at, audio); }
  /** Asks again for the phrases that failed. */
  renderAgain() { if (!this.#over) this.#rendered.again(); }
  /** Where the phonemes of the voices are, or null when that is still what it was at `turn`. */
  sung(turn = -1): { turn: number; phrases: SungPhrase[] } | null { return this.#over || this.#rendered.turn === turn ? null : { turn: this.#rendered.turn, phrases: this.#rendered.sung((s) => this.beatAt(s)) }; }
  /** Highest sample of each side over the last `blocks` blocks that were heard, at most 96. */
  meter(channel: number, blocks = 1) {
    this.#x.engine_meter(this.#h, channel, blocks, this.#scratch);
    return [...new Float32Array(this.#memory.buffer, this.#scratch, 2)];
  }
  /** Highest sample of each channel of the plan since the last call. */
  meters(channels: number) {
    const now = performance.now(), blocks = Math.ceil((now - this.#metered) / 1000 * this.#engine.sampleRate / FRAMES) + 1;
    this.#metered = now;
    return Array.from({ length: channels }, (_, i) => Math.max(...this.meter(i, Math.min(blocks, RING))));
  }
  #looked: string | null = null; #ids: string[] = [];
  /** Keeps the sound of the channel with this ID for `kept`, after its fader, or of none. Nothing is kept else. */
  look(id: string | null) {
    if (this.#over || id === this.#looked) return;
    this.#looked = id;
    this.#feed?.forget();
    this.#x.engine_look(this.#h, id === null ? -1 : this.#ids.indexOf(id));
  }
  /** The last sound that was heard of that channel, the oldest first: for each block 128 left and 128 right samples. Only a song that plays has it. */
  kept(blocks = SEEN) {
    if (this.#over || this.#looked === null || this.#mode !== "realtime") return null;
    this.#x.engine_kept(this.#h, blocks, this.#scratch);
    return new Float32Array(this.#memory.buffer, this.#scratch, blocks * 2 * FRAMES).slice();
  }
  setAudible(audible: (boolean | number)[]) {
    new Uint8Array(this.#memory.buffer, this.#scratch, this.#tracks).set(audible.map(Number));
    this.#x.engine_set_audible(this.#h, this.#scratch);
  }
  setLead(blocks: number) {
    this.#x.engine_set_lead(this.#h, blocks);
    if (this.#feed) this.#feed.target = blocks >= RING ? FULL : Math.min(FULL, 2 * blocks);
    void this.#work();
  }
  /** Computes less in advance while the mixer is used, so that changes are heard sooner. */
  setInteractive(on: boolean) {
    this.#underruns = this.status().underruns;
    this.#lead = on ? Math.ceil(0.03 * this.#engine.sampleRate / FRAMES) : RING;
    this.setLead(this.#lead);
  }
  /** Call this now and then while playing: it computes further ahead again when the short look-ahead does not suffice. */
  steady() {
    const { underruns } = this.status();
    if (underruns > this.#underruns && this.#lead < RING) this.setLead(this.#lead = Math.min(RING, this.#lead * 2));
    this.#underruns = underruns;
  }

  // Playing. Calls run one after the other.

  /** Creates the output of the song in an AudioContext that has the sample rate of the engine. */
  async connect(context: BaseAudioContext) {
    if (context.sampleRate !== this.#engine.sampleRate) throw new RangeError(`the engine runs at ${this.#engine.sampleRate} Hz, the output at ${context.sampleRate} Hz`);
    await context.audioWorklet.addModule(this.#engine.sinkUrl ?? new URL("./sink.ts", import.meta.url));
    const node = new AudioWorkletNode(context, "soraoto-sink", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { module: this.#engine.modules.engine, memory: this.#memory, stack: this.#audioStack, engine: this.#h } });
    this.#output = new SharedOutput(node, context, this.#x, this.#h);
    return node;
  }
  /** Sends the sound through `port` to an audio thread that cannot have the memory. `heard` is called after some blocks. */
  feed(port: MessagePort, heard: (peaks: number[], sound: Float32Array[]) => void) {
    const taken = (blocks: number): Taken => {
      this.#x.engine_status(this.#h, this.#scratch);
      const [position, finished] = new Float64Array(this.#memory.buffer, this.#scratch, 2);
      return { position, finished: !!finished, peaks: Array.from({ length: this.#channels }, (_, i) => Math.max(...this.meter(i, blocks))), sound: this.kept(blocks) };
    };
    return this.#output = this.#feed = new FeedOutput({ port, rate: this.#engine.sampleRate, x: this.#x, h: this.#h, memory: this.#memory, taken, heard: (peaks, sound) => { void this.#work(); heard(peaks, sound); } });
  }
  /** What a page needs to know where the song is between two messages. */
  get place() { return { frame: this.#feed?.place?.frame ?? null, loop: this.#playing?.loop ?? null }; }
  /**
   * Plays from sample `at`, also while already playing. `loop` is `[start, end]`. `frames` limits a song without a loop.
   * With `from`, a time of the AudioContext, the song waits for it. The song is ready long before, so it begins exactly then.
   * `buffer` are the seconds of rendered sound that must be there first. Without it, the engine decides from the pace of the renderers.
   */
  async play({ at = 0, loop = null, frames = this.length - at, from = 0, buffer }: { at?: number; loop?: Loop; frames?: number; from?: number; buffer?: number } = {}) {
    const { signal } = this.#wait(), x = this.#x, beats = [at, ...(loop ?? [])].map((s) => this.beatAt(s)), rest = frames - (this.length - at);
    const begin = async ([at, ...ends]: number[], frames: number) => { await this.#output?.hold(from); this.#start(at, loop && [ends[0], ends[1]], loop ? 0xffffffff : Math.ceil(frames / FRAMES)); this.#waits = null; };
    const missing = await this.#queue(async () => {
      await this.#halt();
      if (signal.aborted) return false;
      if (this.#rendered.near(at, loop, buffer)) return true;
      await begin([at, ...(loop ?? [])], frames);
      return false;
    });
    if (!missing) return;
    // An edit may come meanwhile. Then the beats stay.
    const places = () => beats.map((b) => x.engine_sample(this.#h, b));
    await this.#rendered.ready(() => { const [at, ...ends] = places(); return [at, loop && [ends[0], ends[1]]]; }, signal, buffer);
    if (!signal.aborted) await this.#queue(async () => { if (!signal.aborted) { const now = places(); await begin(now, this.length - now[0] + rest); } });
  }
  /** Ends the waiting for rendered sound, and begins another one. */
  #wait() { this.#waits?.abort(); return this.#waits = new AbortController(); }
  /** Whether `play` would wait for rendered sound. */
  waits({ at = 0, loop = null, buffer }: { at?: number; loop?: Loop; buffer?: number } = {}) { return !this.#over && this.#rendered.near(at, loop, buffer); }
  /** Waits until the rendered sound near `at` is there, as `play` does. False when another call to play, stop or end the song came. */
  async ready({ at = 0, loop = null, buffer }: { at?: number; loop?: Loop; buffer?: number } = {}) {
    const waits = this.#wait();
    await this.#rendered.ready(() => [at, loop], waits.signal, buffer);
    if (this.#waits === waits) this.#waits = null;
    return !waits.signal.aborted;
  }
  /** Fades out in 10 ms. */
  stop() { this.#waits?.abort(); this.#waits = null; return this.#queue(() => this.#halt()); }

  /**
   * Puts an edited song in place of this one, also while it plays: the sound goes on, and what did not change is not
   * touched. `id` tells which sources belong together. The output ends `tail` samples after the song.
   * The song stays as it was when the new one has an error.
   */
  update(plan: Plan, sources: Source[], { tail = 0, audio = [] }: { tail?: number; audio?: AudioFile[] } = {}) { return this.#queue(() => this.#update(plan, sources, tail, audio)); }

  #queue<T>(f: () => T | Promise<T>): Promise<T> {
    const next = this.#last.catch(() => {}).then(() => { if (this.#over) throw new Error("the song has ended"); return f(); });
    this.#last = next;
    return next;
  }
  #check() {
    const { broken, faulty } = this.status();
    if (broken) throw new Error(`${faulty ?? "an edit"} stopped the engine`);
  }
  #heard() { return !!this.#output?.running; }
  async #halt() {
    const x = this.#x, h = this.#h;
    await this.#output?.stop();
    x.engine_assume_faded(h);
    x.engine_park(h);
    await until(() => x.engine_parked(h), 3000, "the engine does not respond");
    this.#playing = null;
  }
  #start(at: number, loop: Loop, blocks: number) {
    this.#check();
    this.#rendered.restart(at);
    this.#checked(this.#x.engine_start(this.#h, at, loop?.[0] ?? 0, loop?.[1] ?? -1, blocks));
    this.#playing = { loop };
    this.#begun = at;
    this.#feed?.open();
    void this.#work();
  }

  async #update(plan: Plan, sources: Source[], tail: number, audio: AudioFile[]) {
    const x = this.#x, h = this.#h, old = this.#items;
    this.#check();
    const parts = await this.#resolve(plan, sources), feed = this.#playing && this.#heard() && !this.status().finished ? this.#feed : null;
    // The thread that computes makes the instances too. What lies ready at the output plays meanwhile.
    if (feed) { this.setLead(RING); await until(() => feed.waiting >= FULL || !this.#heard(), 400, "").catch(() => {}); }
    let made: Made, edit: number;
    try {
      made = await this.#made(plan, parts, audio, old);
      try { edit = this.#checked(x.engine_prepare(h, made.song, made.slots, made.reuse)); } catch (e) { this.#discard(made); throw e; }
    } catch (e) { this.setLead(this.#lead); throw e; }

    const playing = this.status().finished ? null : this.#playing, going = playing && this.#heard() && await this.#cut(edit);
    const beats = [this.status().position, ...(playing?.loop ?? [])].map((s) => x.engine_beat(h, s));
    try { await this.#replace(edit, made, plan, tail, going); }
    catch (error) { this.#failed = true; throw error; }
    this.setLead(this.#lead);
    const [at, from, to] = beats.map((b) => x.engine_sample(h, b)), loop: Loop = playing?.loop ? [from, to] : null;
    if (!going) { this.#drop(this.#leaving, this.#sounds); this.#leaving = new Map(); }
    if (going) this.#playing = { loop };
    else if (playing) this.#start(at, loop, playing.loop ? 0xffffffff : Math.max(0, Math.ceil((this.length + tail - at) / FRAMES)));
  }
  /** Ends the work of all threads, exchanges the songs and lets the threads go on. An error here leaves no song that works. */
  async #replace(edit: number, made: Made, plan: Plan, tail: number, going: unknown) {
    const x = this.#x, h = this.#h, old = [...this.#items, ...this.#ringing];
    if (!going) await this.#halt();
    x.engine_stop(h);
    const traps = await Promise.race([Promise.all(this.#threads.map((t) => t.done!)), pause(3000).then(() => null)]);
    if (!traps) throw new Error("the engine does not respond");
    this.#traps.push(...traps.flat());
    const places = new Map<number, number>();
    this.#feed?.move((p) => { places.set(p, x.engine_beat(h, p)); return p; });
    x.engine_swap(h, edit, tail);
    this.#feed?.move((p) => x.engine_sample(h, places.get(p)!));
    const all = [...made.items, ...made.ringing], kept = new Set(all.map((item) => item.unit)), gone = old.filter((item) => !all.some((n) => n.slot === item.slot));
    const change = { add: [...this.#unseen.splice(0), ...made.units], remove: gone.filter((i) => i.unit?.memory && !kept.has(i.unit)).map((i) => i.unit!.key) };
    const ready = this.#threads.map((t) => t.begin(change));
    this.#adopt(plan, made);
    this.#rendered.adopt(made.sung);
    gone.forEach((item) => this.#free(item));
    await Promise.all(ready);
    gone.forEach(({ unit }) => { if (unit?.memory && !kept.has(unit)) this.#engine.pools.plugin.give(unit.memory); });
    await this.#spawn();
  }
  /** Lets the song play up to the edit. False when the output does not get there; then the song has to be stopped. */
  async #cut(edit: number) {
    const x = this.#x, h = this.#h;
    try {
      this.setLead(RING);
      x.engine_park(h);
      await until(() => x.engine_parked(h), 3000, "the engine does not respond");
      if (!x.engine_cut(h, edit)) return false;
      void this.#work();
      await until(() => x.engine_reached(h) || !this.#heard(), 2000, "the audio output does not respond");
    } catch { return false; }
    return !!x.engine_reached(h);
  }

  /** Makes the rendered sound of the whole song and plays nothing. The sound is kept for songs that come later. Ends early with `dispose`. */
  async ahead(onRendered?: (share: number) => void) { const { signal } = this.#wait(); await this.#rendered.all(signal, onRendered); }

  /** Renders `frames` samples from `at` as fast as the threads allow. `onBlock(left, right)` gets views that it must copy.
   *  Where it returns a promise, nothing more is made until that is done.
   *  The rendered sound of the whole song comes first, and `onRendered` hears how much of it is there. */
  async render({ at = 0, loop = null, frames = this.length - at, onBlock, onRendered, onTap }: { onRendered?(share: number): void; /** Gets the block of each tap of the plan before `onBlock` gets that of the master. */ onTap?(tap: number, left: Float32Array, right: Float32Array): void; at?: number; loop?: Loop; frames?: number; onBlock(left: Float32Array, right: Float32Array): unknown }) {
    if (this.#output) throw new Error("a song with an output cannot be rendered");
    const x = this.#x, h = this.#h;
    await this.#halt();
    const { signal } = this.#wait();
    await this.#rendered.all(signal, onRendered);
    if (signal.aborted) throw new Error("the song has ended");
    this.#waits = null;
    const blocks = Math.ceil(frames / FRAMES);
    this.#start(at, loop, blocks);
    const block = (p: number) => [new Float32Array(this.#memory.buffer, p, FRAMES), new Float32Array(this.#memory.buffer, p + FRAMES * 4, FRAMES)] as const, all = Array.from({ length: onTap ? this.#taps : 0 }, (_, t) => t);
    for (let i = 0; i < blocks;) {
      const taps = all.map((t) => x.engine_tap(h, t) >>> 0), ready = taps.every(Boolean);
      if (ready) taps.forEach((p, t) => onTap!(t, ...block(p)));
      const p = ready && x.engine_pull(h) >>> 0;
      if (p) { const wait = onBlock(...block(p)); if (wait instanceof Promise) await wait; i++; continue; }
      this.#check();
      if (this.#engine.alone) { this.#turn(); await breath(); } else await pause();
    }
  }

  /** Ends the threads. Returns the messages of the traps they caught. */
  async dispose() {
    await this.stop().catch(() => {});
    if (this.#over) return [];
    this.#over = this.status();
    this.#rendered.end();
    const silent = this.#output?.end();
    this.#x.engine_stop(this.#h);
    const traps = await Promise.race([Promise.all(this.#threads.map((t) => t.done!)), pause(3000).then(() => null)]);
    this.terminate();
    // The audio thread may answer late, or never when its context stands still. Then the memory is not used again.
    if (traps) { if (silent) silent.then(() => this.#recycle()); else this.#recycle(); }
    return [...this.#traps, ...(traps?.flat() ?? ["a thread did not end"])];
  }
  /** Gives the memories back. No thread may use them any more. */
  #recycle() {
    const { song, plugin } = this.#engine.pools;
    if (this.#memory) song.give(this.#memory);
    this.#setup?.units.forEach((u) => { if (u.memory) plugin.give(u.memory); });
    // A call that comes too late must not reach the next song.
    this.#x = this.#control = this.#setup = this.#memory = null as never;
  }
  terminate() { this.#rendered?.end(); this.#threads.forEach((t) => t.terminate()); this.#threads = []; }
}

/** Threads that leave room for the page and the audio output. */
const threads = () => Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 3) - 2));

export interface EngineOptions {
  engine: WebAssembly.Module | BufferSource; relay: WebAssembly.Module | BufferSource; sampleRate?: number;
  /** A song uses at most one of them per plugin. */
  workers?: number;
  /** A bundler moves files, so it tells where `worker.ts`, `sink.ts`, `renderer.worker.ts` and `far.worker.ts` are. */
  workerUrl?: string | URL; sinkUrl?: string | URL; rendererUrl?: string | URL; farUrl?: string | URL;
  /** One thread computes everything, and no memory goes to another one. Without a value, only where the page cannot share memory. */
  alone?: boolean;
}

/** An engine whose songs the calling thread controls. With `alone` it also computes them, which takes a thread that has nothing else to do. */
export async function engineHere({ engine, relay, sampleRate = 48000, workers = threads(), workerUrl, sinkUrl, rendererUrl, alone = false }: EngineOptions) {
  const modules = { engine: await compile(engine), relay: await compile(relay) };
  // 256 MiB for an isolated plugin.
  const pools = { song: songPool(), plugin: new Pool(1, 4096) }, builtins = builtinsOf(modules.engine, pools.song);
  const renderers = new Renderers(rendererUrl);
  return {
    renderers: renderers as Pick<Renderers, "requests">,
    /** Descriptors of the effects in the engine, by identifier. */
    builtins: new Map([...builtins].map(([name, { descriptor }]) => [name, descriptor])),
    /** `plugins[i]` belongs to `plan.plugins[i]`: { module, memory: "shared" | "isolated", preset, params, id }.
     *  `module` is a module, its bytes, or the identifier of an effect in the engine. `Song.update` uses `id`. `audio[i]` is the file with that number in `plan.clips`. */
    load: (plan: Plan, plugins: Source[], { mode = "offline", audio = [] }: { mode?: Mode; audio?: AudioFile[] } = {}) => Song.load({ modules, builtins, pools, renderers, sampleRate, workers: alone ? 1 : workers, workerUrl, sinkUrl, alone }, plan, plugins, mode, audio),
  };
}

/** The engine for a page. Its songs sound the same whether threads can share memory or not. */
export async function createEngine(options: EngineOptions): Promise<FarEngine> {
  if (!(options.alone ?? !threaded())) return engineHere(options);
  return farEngine({ ...options, engine: await compile(options.engine), relay: await compile(options.relay) });
}
