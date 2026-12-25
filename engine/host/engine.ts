// Browser and Node host of the engine: loads modules, creates the plugins, starts the threads.
// Has no dependency on web-player. engine/README.md describes the plan.
import { Float, decode, encode } from "./cbor.ts";
import { dylink, instantiate } from "./thread.ts";
import type { AudioBus, Automation, Begin, Change, Descriptor, EngineExports, Loop, Mode, Parameter, Plan, Setup, Source, Status, Unit, Value } from "./types.ts";

export type * from "./types.ts";

export const FRAMES = 128;
const PAGE = 65536, STACK = 128 * 1024;
const OP = { CONFIGURE: 2, SET_PARAMETER_VALUES: 9, LOAD_FACTORY_PRESET: 10 };
const ERRORS: Record<string, string> = { "-1": "the plan is not valid", "-2": "the routing feeds back into itself", "-3": "the loop is too short" };
/** Imports a plugin may have. The host services of spec §23.2 are not available yet. */
const PLUGIN_IMPORTS = new Set(["env.memory", "env.__indirect_function_table", "env.__memory_base", "env.__table_base", "env.__stack_pointer"]);

const compile = async (source: WebAssembly.Module | BufferSource) => source instanceof WebAssembly.Module ? source : WebAssembly.compile(source);
const RING = 96;
/** Lets other work run. Browsers slow the timers of a hidden page down, but not its messages. */
const pause = (ms = 0) => new Promise<void>((resolve) => {
  if (ms || !globalThis.document?.hidden) { setTimeout(resolve, ms); return; }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});
async function until(done: () => unknown, ms: number, message: string) {
  for (const end = performance.now() + ms; !done(); await pause(2)) if (performance.now() > end) throw new Error(message);
}

/** Why this environment cannot run the engine, or null. */
export function unsupported() {
  if (globalThis.isSecureContext === false) return "the page needs HTTPS";
  if (globalThis.crossOriginIsolated === false) return "the server does not send the headers Cross-Origin-Opener-Policy and Cross-Origin-Embedder-Policy";
  // A shared memory and a SIMD instruction.
  if (typeof SharedArrayBuffer === "undefined" || !WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 96, 0, 0, 3, 2, 1, 0, 5, 4, 1, 3, 1, 1, 10, 9, 1, 7, 0, 65, 0, 253, 15, 26, 11]))) return "this browser has no WebAssembly SIMD or shared memory";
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

/** Descriptor of a plugin module. */
export function descriptorOf(module: WebAssembly.Module): Descriptor {
  const [section] = WebAssembly.Module.customSections(module, "soraoto.plugin.v1");
  if (!section) throw new TypeError("not a plugin module: no soraoto.plugin.v1 section");
  return decode(new Uint8Array(section));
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

/** The effects linked into the engine: identifier, number and descriptor. */
interface Builtin { number: number; descriptor: Descriptor }
function builtinsOf(engine: WebAssembly.Module, pool: Pool) {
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

interface Range { id: number; p: Parameter; min: number; max: number; scale: Parameter["scale"] }
function parameter(d: Descriptor, path: string): Range {
  const p = d.parameters.find((p) => p.path === path);
  if (!p) throw new RangeError(`${d.name} has no parameter ${path}`);
  const [min, max] = p.type === "bool" ? [0, 1] : p.type === "enum" ? [0, p.enum_values.length - 1] : [p.min, p.max];
  const scale = p.type === "float" ? p.scale : { kind: "linear" as const };
  return { id: p.id, p, min, max, scale };
}

/** A written value as a number. */
const numeric = ({ p }: Range, value: Value) => (typeof value === "string" ? p.enum_values.indexOf(value) : Number(value));

function normalize(q: Range, value: Value) {
  const { min, max, scale } = q, v = Math.min(max, Math.max(min, numeric(q, value)));
  if (max === min) return 0;
  if (scale.kind === "log") return Math.log(v / min) / Math.log(max / min);
  if (scale.kind === "power") return ((v - min) / (max - min)) ** (1 / scale.exponent!);
  return (v - min) / (max - min);
}

const bus = (d: Descriptor, direction: string, role: string) => d.audio_buses.find((b) => b.direction === direction && b.role === role);
const stereo = (b: AudioBus) => b.supported_layouts.find((l) => l.kind === "speakers" && l.channels.length === 2);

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
    return { events: d.event_buses.find((b) => b.direction === "input")?.id ?? 0, input: input?.id, output: output.id, merge: !!p.merge, params };
  });
  return { ...plan, plugins };
}

/** Audio buses the song uses: the main ones and connected sidechains. */
function activeBuses(plan: Plan, d: Descriptor, index: number) {
  const keyed = new Set(plan.edges.filter((e) => e.sidechain?.[0] === index).map((e) => e.sidechain![1]));
  const buses = d.audio_buses.filter((b) => b.role === "main" || b.required || keyed.has(b.id));
  return buses.map((b) => {
    const layout = stereo(b);
    if (!layout) throw new TypeError(`${d.name}: bus ${b.name} has no stereo layout`);
    return { bus_id: b.id, layout, presentation_latency_samples: 0 };
  });
}

function configuration(plan: Plan, d: Descriptor, index: number, { sampleRate, mode, events, points }: { sampleRate: number; mode: string; events: number; points: number }) {
  return encode({
    abi: 1, sample_rate: new Float(sampleRate), sample_format: "f32", max_frames: FRAMES, process_mode: mode,
    io_mode: ["advanced", "simple", "offline"].find((m) => d.io_modes.includes(m)), automation_state: "read",
    host_info: { id: "net.puchinya.soraotodsl.engine", name: "soraoto engine", vendor: "soraotoDSL", version: "0.1.0" },
    host_capabilities: [], control_quantum_samples: 32,
    active_audio_buses: activeBuses(plan, d, index),
    active_event_buses: d.event_buses.filter((b) => b.direction === "input").map((b) => ({ bus_id: b.id, dialect: "soraoto-note-v1" })),
    data_exchange_queues: [],
    capacities: { input_events: events, output_events: 0, input_parameter_points: points, output_parameter_points: 0, modulation_buffers: 0, host_requests: 0, asset_requests: 0, asset_completions: 0, data_exchange_packets: 0, input_blob_bytes: 0, output_blob_bytes: 0 },
  });
}

/**
 * What the curves of a plugin must add so that instance `old` can go on as `part`, or null when a new instance is needed.
 * `old.lanes` are the parameters that curves move already, so the engine knows their values.
 */
function continued(old: Item, part: Part, automation: Record<string, Automation> = {}): Lanes | null {
  if (old.module !== part.module || old.isolated !== part.isolated || old.preset !== part.preset || old.merge !== part.merge || old.buses !== part.buses) return null;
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
}
interface Item extends Part { lanes: Set<string>; unit: Unit | null; blocks: [at: number, size: number, align: number][]; slot: number[] }
/** What `#make` made for a plan: addresses in the memory of the engine, and instances. */
interface Made { song: number; slots: number; reuse: number; items: Item[]; fresh: Item[]; units: Unit[]; count: number }
interface Engine {
  modules: Setup["modules"]; builtins: Map<string, Builtin>; pools: { song: Pool; plugin: Pool };
  sampleRate: number; workers: number; workerUrl?: string | URL; sinkUrl?: string | URL;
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
export type { Song };
class Song {
  static async load(engine: Engine, plan: Plan, sources: Source[], mode: Mode) {
    const song = new Song();
    try { await song.#load(engine, plan, sources, mode); return song; }
    catch (e) { song.terminate(); if (!song.#threaded) song.#recycle(); throw e; }
  }

  #engine!: Engine; #threads: Thread[] = []; #x!: EngineExports; #h = 0; #control!: ReturnType<typeof instantiate>; #setup!: Setup; #memory!: WebAssembly.Memory; #mode!: Mode; #traps: string[] = [];
  /** The plugins in the order of the plan, and the units their code lives in. */
  #items: Item[] = []; #units = new Map<WebAssembly.Module, Unit>(); #key = 0; #holes: number[] = [];
  #scratch = 0; #scratchSize = 0; #tracks = 0;
  #audioStack = 0; #context?: BaseAudioContext; #node?: AudioWorkletNode; #last: Promise<unknown> = Promise.resolve();
  #lead = RING; #underruns = 0; #metered = 0; #playing: { loop: Loop } | null = null; #failed = false;
  /** Whether threads got the memory, and the last status of a song that ended. */
  #threaded = false; #over: Status | null = null;

  async #load(engine: Engine, plan: Plan, sources: Source[], mode: Mode) {
    const { modules, workers } = this.#engine = engine;
    this.#mode = mode;
    const parts = await this.#resolve(plan, sources);
    const memory = this.#memory = engine.pools.song.take();
    // After the workers come the control thread and the audio thread.
    const boot = new WebAssembly.Instance(modules.engine, { env: { memory } }).exports as unknown as EngineExports, stack = boot.engine_alloc(STACK * (workers + 2), 16) >>> 0;
    this.#audioStack = stack + STACK * (workers + 2);
    this.#setup = { modules, memory, stackSize: STACK, stack, units: [] };
    this.#control = instantiate(this.#setup, workers);
    this.#x = this.#control.engine;
    const made = this.#make(plan, parts, []);
    this.#h = this.#checked(this.#x.engine_new(made.song, made.slots, workers));
    this.#adopt(plan, made);
    await this.#spawn();
  }

  /** Starts the missing threads. A song uses at most one per plugin. */
  async #spawn() {
    const { workers, workerUrl } = this.#engine, first = this.#threads.length;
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
    return Promise.all(sources.map(async ({ id, module: source, memory, preset, params = {} }, i) => {
      const linked = typeof source === "string" ? builtins.get(source) : null;
      if (linked === undefined) throw new RangeError(`the engine has no effect ${source}`);
      if (linked && memory === "isolated") throw new TypeError(`${source} is part of the engine and cannot be isolated`);
      const module = typeof source === "string" ? source : await compile(source), descriptor = linked?.descriptor ?? descriptorOf(module as WebAssembly.Module);
      const unknown = linked ? [] : WebAssembly.Module.imports(module as WebAssembly.Module).map((x) => `${x.module}.${x.name}`).filter((n) => !PLUGIN_IMPORTS.has(n));
      if (unknown.length) throw new TypeError(`${descriptor.name} needs ${unknown.join(", ")}, which this engine does not provide`);
      return {
        id: id ?? String(i), module, linked, descriptor, preset, params, isolated: !linked && (memory ?? "isolated") === "isolated",
        merge: !!plan.plugins[i]?.merge, buses: activeBuses(plan, descriptor, i).map((b) => b.bus_id).join(),
      };
    }));
  }

  /** Prepares the song, reuses `old` instances where that is possible, and creates the others. */
  #make(plan: Plan, parts: Part[], old: Item[]): Made {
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
    const made: Made = { song, slots: 0, reuse: 0, items: [], fresh: [], units: [], count: parts.length };
    try {
      made.slots = this.#alloc(parts.length * 44, 4);
      made.reuse = made.slots + parts.length * 40;
      parts.forEach((part, i) => {
        const at = lanes[i] ? byId.get(part.id)! : -1, moved = new Set(Object.keys({ ...plan.plugins[i].automation, ...lanes[i]?.constant }));
        const item = lanes[i] ? { ...old[at], params: part.params, lanes: moved } : this.#create(plan, part, i, made, moved);
        new Int32Array(this.#memory.buffer)[made.reuse / 4 + i] = at;
        if (!lanes[i]) new Uint32Array(this.#memory.buffer).set(item.slot, made.slots / 4 + i * 10);
        made.items.push(item);
      });
      return made;
    } catch (e) {
      x.engine_song_free(song);
      this.#discard(made);
      throw e;
    }
  }

  /** Creates the plugin `i`. Whatever it allocates is recorded first, for `#discard`. */
  #create(plan: Plan, part: Part, i: number, made: Made, lanes: Set<string>): Item {
    const x = this.#x, { linked, descriptor: d } = part, memory = this.#memory;
    const { linked: _, ...kept } = part, item: Item = { ...kept, lanes, unit: null, blocks: [], slot: [] };
    made.fresh.push(item);
    const shared = (size: number, align: number) => { const p = this.#alloc(size, align); item.blocks.push([p, size, align]); return p; };
    const own = part.isolated ? new Own(this.#engine.pools.plugin.take()) : null, m = own?.memory ?? memory, alloc = own ? (size: number, align: number) => own.alloc(size, align) : shared;
    if (!linked) item.unit = this.#unit(part.module as WebAssembly.Module, own, made);
    const { exports, functions } = item.unit ? this.#control.units.get(item.unit.key)! : { exports: {} as Record<string, any>, functions: [0, 0, 0, 0, 0, 0] };
    const call = (name: string, ...args: number[]): number => {
      const status = linked ? (x as Record<string, any>)[`builtin_${name}`](linked.number, ...args) : exports[`soraoto_plugin_${name}`](...args);
      if (status < 0) throw new Error(`${d.name}: ${name} failed (${status})`);
      return status;
    };
    const put = (bytes: Uint8Array) => { const p = alloc(Math.max(1, bytes.length), 16); new Uint8Array(m.buffer).set(bytes, p); return p; };
    const [events, points] = [0, 1].map((k) => x.engine_capacity(made.song, i, k)), mode = this.#mode;
    const config = configuration(plan, d, i, { sampleRate: this.#engine.sampleRate, mode: d.process_modes.includes(mode) ? mode : d.process_modes[0], events, points });
    const c = put(config), layout = alloc(8, 4);
    call("layout", c, config.length, layout);
    const [size, align] = new Uint32Array(m.buffer, layout, 2), inst = alloc(size, align);
    const send = (op: number, body: Uint8Array) => call("control", inst, op, put(body), body.length, 0, 0);
    call("create", inst, c, config.length);
    send(OP.CONFIGURE, config);
    if (part.preset !== undefined) {
      const preset = d.factory_presets.find((p) => p.meta.name === part.preset || p.id === part.preset);
      if (!preset) throw new RangeError(`${d.name} has no preset ${part.preset}`);
      send(OP.LOAD_FACTORY_PRESET, encode({ preset_id: preset.id }));
    }
    const values = Object.entries(part.params).map(([path, value]) => {
      const q = parameter(d, path);
      return { parameter_id: q.id, value: { kind: "numeric", normalized: new Float(normalize(q, value)) } };
    });
    if (values.length) send(OP.SET_PARAMETER_VALUES, encode({ values }));
    call("activate", inst);
    call("start_processing", inst);
    const far = own ? own.alloc(x.engine_capacity(made.song, i, 2), 64) : 0;
    item.slot = [inst, call("latency_samples", inst), ...functions, far, linked ? linked.number + 1 : 0];
    return item;
  }

  /** The code of a module: once for all plugins on the memory of the engine, and once for each isolated plugin. */
  #unit(module: WebAssembly.Module, own: Own | null, made: Made): Unit {
    const known = own ? undefined : this.#units.get(module);
    if (known) return known;
    const { size, align } = dylink(module), alloc = own ? (n: number, k: number) => own.alloc(n, k) : (n: number, k: number) => this.#alloc(n, k);
    const at = own && this.#holes.length ? this.#holes.pop()! : this.#x.__indirect_function_table.length;
    const unit: Unit = { key: this.#key++, module, memory: own?.memory ?? null, base: alloc(Math.max(1, size), Math.max(16, align)), stack: own ? own.alloc(STACK * (this.#engine.workers + 1), 16) : 0, at };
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
  #free({ unit, blocks }: Item) {
    blocks.forEach((b) => this.#x.engine_free(...b));
    if (unit?.memory) this.#release(unit);
  }
  /** Undoes `#make`. The threads never saw its isolated units; they get the shared ones with the next edit. */
  #discard(made: Made) {
    made.fresh.forEach((item) => { this.#free(item); if (item.unit?.memory) this.#engine.pools.plugin.give(item.unit.memory); });
    this.#unseen.push(...made.units.filter((u) => !u.memory));
    if (made.slots) this.#x.engine_free(made.slots, made.count * 44, 4);
  }
  #unseen: Unit[] = [];

  /** Takes over what `#make` made, once the engine has it. */
  #adopt(plan: Plan, made: Made) {
    this.#items = made.items;
    this.#tracks = plan.tracks.length;
    this.#x.engine_free(made.slots, made.count * 44, 4);
    const size = Math.max(48, this.#tracks);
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
    return { position, finished: !!finished, underruns, faults, faulty: plugin < 0 ? null : this.#items[plugin]?.descriptor.name, broken: !!broken || this.#failed };
  }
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
  setAudible(audible: (boolean | number)[]) {
    new Uint8Array(this.#memory.buffer, this.#scratch, this.#tracks).set(audible.map(Number));
    this.#x.engine_set_audible(this.#h, this.#scratch);
  }
  setLead(blocks: number) { this.#x.engine_set_lead(this.#h, blocks); }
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
    this.#context = context;
    return this.#node = new AudioWorkletNode(context, "soraoto-sink", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { module: this.#engine.modules.engine, memory: this.#memory, stack: this.#audioStack, engine: this.#h } });
  }
  /**
   * Plays from sample `at`, also while already playing. `loop` is `[start, end]`. `frames` limits a song without a loop.
   * With `from`, a time of the AudioContext, the song waits for it. The song is ready long before, so it begins exactly then.
   */
  async play({ at = 0, loop = null, frames = this.length - at, from = 0 }: { at?: number; loop?: Loop; frames?: number; from?: number } = {}) {
    return this.#queue(async () => { await this.#halt(); await this.#hold(from); this.#start(at, loop, loop ? 0xffffffff : Math.ceil(frames / FRAMES)); });
  }
  /** Lets the output wait until a time. The answer tells that it does. */
  async #hold(from: number) {
    const node = this.#node, context = this.#context;
    if (!node || !context || (!from && !this.#held)) return;
    this.#held = from;
    const answered = new Promise((resolve) => { node.port.onmessage = resolve; });
    node.port.postMessage(from * context.sampleRate);
    await Promise.race([answered, pause(500)]);
  }
  /** Fades out in 10 ms. */
  stop() { return this.#queue(() => this.#halt()); }

  /**
   * Puts an edited song in place of this one, also while it plays: the sound goes on, and what did not change is not
   * touched. `id` tells which sources belong together. The output ends `tail` samples after the song.
   * The song stays as it was when the new one has an error.
   */
  update(plan: Plan, sources: Source[], { tail = 0 }: { tail?: number } = {}) { return this.#queue(() => this.#update(plan, sources, tail)); }

  #queue<T>(f: () => T | Promise<T>): Promise<T> {
    const next = this.#last.catch(() => {}).then(() => { if (this.#over) throw new Error("the song has ended"); return f(); });
    this.#last = next;
    return next;
  }
  #check() {
    const { broken, faulty } = this.status();
    if (broken) throw new Error(`${faulty ?? "an edit"} stopped the engine`);
  }
  /** When the output begins to play, in seconds of its clock. */
  #held = 0;
  #heard() { return this.#node && this.#context?.state === "running"; }
  async #halt() {
    const x = this.#x, h = this.#h;
    // Before the time that a song waits for, there is nothing to fade out.
    if (this.#heard() && this.#context!.currentTime < this.#held) await this.#hold(Infinity);
    else if (this.#heard()) {
      x.engine_fade_out(h);
      await until(() => x.engine_faded(h) || !this.#heard(), 1000, "the audio output does not respond");
    }
    x.engine_assume_faded(h);
    x.engine_park(h);
    await until(() => x.engine_parked(h), 3000, "the engine does not respond");
    this.#playing = null;
  }
  #start(at: number, loop: Loop, blocks: number) {
    this.#check();
    this.#checked(this.#x.engine_start(this.#h, at, loop?.[0] ?? 0, loop?.[1] ?? -1, blocks));
    this.#playing = { loop };
  }

  async #update(plan: Plan, sources: Source[], tail: number) {
    const x = this.#x, h = this.#h, old = this.#items;
    this.#check();
    const made = this.#make(plan, await this.#resolve(plan, sources), old);
    let edit: number;
    try { edit = this.#checked(x.engine_prepare(h, made.song, made.slots, made.reuse)); }
    catch (e) { this.#discard(made); throw e; }

    const playing = this.status().finished ? null : this.#playing, going = playing && this.#heard() && await this.#cut(edit);
    const beats = [this.status().position, ...(playing?.loop ?? [])].map((s) => x.engine_beat(h, s));
    try { await this.#replace(edit, made, plan, tail, going); }
    catch (error) { this.#failed = true; throw error; }
    this.setLead(this.#lead);
    const [at, from, to] = beats.map((b) => x.engine_sample(h, b)), loop: Loop = playing?.loop ? [from, to] : null;
    if (going) this.#playing = { loop };
    else if (playing) this.#start(at, loop, playing.loop ? 0xffffffff : Math.max(0, Math.ceil((this.length + tail - at) / FRAMES)));
  }
  /** Ends the work of all threads, exchanges the songs and lets the threads go on. An error here leaves no song that works. */
  async #replace(edit: number, made: Made, plan: Plan, tail: number, going: unknown) {
    const x = this.#x, h = this.#h, old = this.#items;
    if (!going) await this.#halt();
    x.engine_stop(h);
    const traps = await Promise.race([Promise.all(this.#threads.map((t) => t.done!)), pause(3000).then(() => null)]);
    if (!traps) throw new Error("the engine does not respond");
    this.#traps.push(...traps.flat());
    x.engine_swap(h, edit, tail);
    const kept = new Set(made.items.map((item) => item.unit)), gone = old.filter((_, i) => !new Int32Array(this.#memory.buffer, made.reuse, made.count).includes(i));
    const change = { add: [...this.#unseen.splice(0), ...made.units], remove: gone.filter((i) => i.unit?.memory && !kept.has(i.unit)).map((i) => i.unit!.key) };
    const ready = this.#threads.map((t) => t.begin(change));
    this.#adopt(plan, made);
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
      await until(() => x.engine_reached(h) || !this.#heard(), 2000, "the audio output does not respond");
    } catch { return false; }
    return !!x.engine_reached(h);
  }

  /** Renders `frames` samples from `at` as fast as the threads allow. `onBlock(left, right)` gets views that it must copy. */
  async render({ at = 0, loop = null, frames = this.length - at, onBlock }: { at?: number; loop?: Loop; frames?: number; onBlock(left: Float32Array, right: Float32Array): void }) {
    if (this.#node) throw new Error("a song with an output cannot be rendered");
    const x = this.#x, h = this.#h;
    await this.#halt();
    const blocks = Math.ceil(frames / FRAMES);
    this.#start(at, loop, blocks);
    for (let i = 0; i < blocks;) {
      const p = x.engine_pull(h) >>> 0;
      if (p) { onBlock(new Float32Array(this.#memory.buffer, p, FRAMES), new Float32Array(this.#memory.buffer, p + FRAMES * 4, FRAMES)); i++; continue; }
      this.#check();
      await pause();
    }
  }

  /** Ends the threads. Returns the messages of the traps they caught. */
  async dispose() {
    await this.stop().catch(() => {});
    if (this.#over) return [];
    this.#over = this.status();
    const node = this.#node, silent = node && new Promise<unknown>((resolve) => { node.port.onmessage = resolve; });
    node?.port.postMessage(null);
    node?.disconnect();
    this.#x.engine_stop(this.#h);
    const traps = await Promise.race([Promise.all(this.#threads.map((t) => t.done!)), pause(3000).then(() => null)]);
    this.terminate();
    // The audio thread may answer late, or never when its context is closed. Then the memory is not used again.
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
  terminate() { this.#threads.forEach((t) => t.terminate()); this.#threads = []; }
}

/** Threads that leave room for the page and the audio output. */
const threads = () => Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 3) - 2));

/** `engine` and `relay` are modules or their bytes. A song uses at most one of the `workers` per plugin.
 *  A bundler moves files, so it tells where `worker.ts` and `sink.ts` are. */
export async function createEngine({ engine, relay, sampleRate = 48000, workers = threads(), workerUrl, sinkUrl }: { engine: WebAssembly.Module | BufferSource; relay: WebAssembly.Module | BufferSource; sampleRate?: number; workers?: number; workerUrl?: string | URL; sinkUrl?: string | URL }) {
  const modules = { engine: await compile(engine), relay: await compile(relay) };
  // 512 MiB for a song and 256 MiB for an isolated plugin. The largest of the published songs uses 42 MiB.
  const pools = { song: new Pool(128, 8192), plugin: new Pool(1, 4096) }, builtins = builtinsOf(modules.engine, pools.song);
  return {
    /** Descriptors of the effects in the engine, by identifier. */
    builtins: new Map([...builtins].map(([name, { descriptor }]) => [name, descriptor])),
    /** `plugins[i]` belongs to `plan.plugins[i]`: { module, memory: "shared" | "isolated", preset, params, id }.
     *  `module` is a module, its bytes, or the identifier of an effect in the engine. `Song.update` uses `id`. */
    load: (plan: Plan, plugins: Source[], { mode = "offline" }: { mode?: Mode } = {}) => Song.load({ modules, builtins, pools, sampleRate, workers, workerUrl, sinkUrl }, plan, plugins, mode),
  };
}
