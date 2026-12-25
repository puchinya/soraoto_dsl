// Browser and Node host of the engine: loads modules, creates the plugins, starts the threads.
// Has no dependency on web-player. engine/README.md describes the plan.
import { Float, decode, encode } from "./cbor.mjs";
import { dylink, instantiate } from "./thread.mjs";

export const FRAMES = 128;
const PAGE = 65536, STACK = 128 * 1024;
const OP = { CONFIGURE: 2, SET_PARAMETER_VALUES: 9, LOAD_FACTORY_PRESET: 10 };
const ERRORS = { "-1": "the plan is not valid", "-2": "the routing feeds back into itself", "-3": "the loop is too short" };
/** Imports a plugin may have. The host services of spec §23.2 are not available yet. */
const PLUGIN_IMPORTS = new Set(["env.memory", "env.__indirect_function_table", "env.__memory_base", "env.__table_base", "env.__stack_pointer"]);

const compile = async (source) => source instanceof WebAssembly.Module ? source : WebAssembly.compile(source);
const RING = 96;
/** Lets other work run. Browsers slow the timers of a hidden page down, but not its messages. */
const pause = (ms = 0) => new Promise((resolve) => {
  if (ms || !globalThis.document?.hidden) { setTimeout(resolve, ms); return; }
  const { port1, port2 } = new MessageChannel();
  port1.onmessage = () => { port1.close(); resolve(); };
  port2.postMessage(0);
});
async function until(done, ms, message) {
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

async function spawn(data, workerUrl) {
  const url = workerUrl ?? new URL("./worker.mjs", import.meta.url);
  const Thread = globalThis.Worker ?? (await import("node:worker_threads")).Worker;
  const thread = new Thread(url, { type: "module" });
  const listen = (type, f) => thread.on ? thread.on(type, f) : thread.addEventListener(type, (e) => f(type === "error" ? new Error(e.message) : e.data));
  let started, stopped;
  const ready = new Promise((resolve, reject) => { started = { resolve, reject }; });
  const done = new Promise((resolve) => { stopped = resolve; });
  listen("message", (m) => { if (m.started) started.resolve(); else if (m.stopped) stopped(m.traps); else fail(new Error(m.error)); });
  const fail = (e) => { started.reject(e); stopped([String(e.message)]); };
  listen("error", fail);
  thread.postMessage(data);
  return { ready, done, terminate: () => thread.terminate() };
}

/** Descriptor of a plugin module. */
export function descriptorOf(module) {
  const [section] = WebAssembly.Module.customSections(module, "soraoto.plugin.v1");
  if (!section) throw new TypeError("not a plugin module: no soraoto.plugin.v1 section");
  return decode(new Uint8Array(section));
}

/** The effects linked into the engine: identifier, number and descriptor. */
function builtinsOf(engine) {
  const memory = new WebAssembly.Memory({ initial: 128, maximum: 65536, shared: true });
  const x = new WebAssembly.Instance(engine, { env: { memory } }).exports, out = x.engine_alloc(16, 4), found = new Map();
  const read = (at, length) => new Uint8Array(memory.buffer, at, length).slice();
  for (let number = 0; x.builtin_describe(number, out); number++) {
    const [name, nameLength, descriptor, length] = new Uint32Array(memory.buffer, out, 4);
    found.set(new TextDecoder().decode(read(name, nameLength)), { number, descriptor: decode(read(descriptor, length)) });
  }
  return found;
}

function parameter(d, path) {
  const p = d.parameters.find((p) => p.path === path);
  if (!p) throw new RangeError(`${d.name} has no parameter ${path}`);
  const [min, max] = p.type === "bool" ? [0, 1] : p.type === "enum" ? [0, p.enum_values.length - 1] : [p.min, p.max];
  const scale = p.type === "float" ? p.scale : { kind: "linear" };
  return { id: p.id, p, min, max, scale };
}

function normalize({ p, min, max, scale }, value) {
  const v = Math.min(max, Math.max(min, typeof value === "string" ? p.enum_values.indexOf(value) : Number(value)));
  if (max === min) return 0;
  if (scale.kind === "log") return Math.log(v / min) / Math.log(max / min);
  if (scale.kind === "power") return ((v - min) / (max - min)) ** (1 / scale.exponent);
  return (v - min) / (max - min);
}

const bus = (d, direction, role) => d.audio_buses.find((b) => b.direction === direction && b.role === role);
const stereo = (b) => b.supported_layouts.find((l) => l.kind === "speakers" && l.channels.length === 2);

/** The plugin entries of the plan, with what the descriptors know filled in. */
function describe(plan, descriptors) {
  const plugins = plan.plugins.map((p, i) => {
    const d = descriptors[i], output = bus(d, "output", "main"), input = bus(d, "input", "main");
    if (!output) throw new TypeError(`${d.name} has no main output`);
    const params = Object.entries(p.automation ?? {}).map(([path, a]) => {
      const { id, min, max, scale } = parameter(d, path);
      return { id, min, max, log: scale.kind === "log" || undefined, power: scale.kind === "power" ? scale.exponent : undefined, curves: a.curves, lfo: a.lfo };
    });
    return { events: d.event_buses.find((b) => b.direction === "input")?.id ?? 0, input: input?.id, output: output.id, merge: !!p.merge, params };
  });
  return { ...plan, plugins };
}

/** Audio buses the song uses: the main ones and connected sidechains. */
function activeBuses(plan, d, index) {
  const keyed = new Set(plan.edges.filter((e) => e.sidechain?.[0] === index).map((e) => e.sidechain[1]));
  const buses = d.audio_buses.filter((b) => b.role === "main" || b.required || keyed.has(b.id));
  return buses.map((b) => {
    const layout = stereo(b);
    if (!layout) throw new TypeError(`${d.name}: bus ${b.name} has no stereo layout`);
    return { bus_id: b.id, layout, presentation_latency_samples: 0 };
  });
}

function configuration(plan, d, index, { sampleRate, mode, events, points }) {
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

/** Memory of one isolated plugin. Nothing is returned, as in the engine's memory. */
class Own {
  constructor() { this.memory = new WebAssembly.Memory({ initial: 1, maximum: 65536, shared: true }); this.next = 1024; }
  alloc(size, align) {
    const at = Math.ceil(this.next / align) * align;
    this.next = at + size;
    const missing = Math.ceil(this.next / PAGE) - this.memory.buffer.byteLength / PAGE;
    if (missing > 0) this.memory.grow(missing);
    return at;
  }
}

/** A song on its own memory and threads. */
class Song {
  static async load(engine, plan, sources, mode) {
    const song = new Song();
    try { await song.#load(engine, plan, sources, mode); return song; }
    catch (e) { song.terminate(); throw e; }
  }

  #threads = []; #x; #h; #memory; #scratch; #tracks; #names;
  #module; #sampleRate; #audioStack; #context; #node; #last = Promise.resolve();
  #lead = RING; #underruns = 0; #metered = 0;

  async #load({ modules, builtins, sampleRate, workers, workerUrl }, plan, sources, mode) {
    const linked = sources.map(({ module, memory }) => {
      if (typeof module !== "string") return null;
      const found = builtins.get(module);
      if (!found) throw new RangeError(`the engine has no effect ${module}`);
      if (memory === "isolated") throw new TypeError(`${module} is part of the engine and cannot be isolated`);
      return found;
    });
    const pluginModules = await Promise.all(sources.map((s, i) => (linked[i] ? null : compile(s.module))));
    const descriptors = pluginModules.map((m, i) => linked[i]?.descriptor ?? descriptorOf(m));
    for (const [i, m] of pluginModules.entries()) {
      if (!m) continue;
      const unknown = WebAssembly.Module.imports(m).map((x) => `${x.module}.${x.name}`).filter((n) => !PLUGIN_IMPORTS.has(n));
      if (unknown.length) throw new TypeError(`${descriptors[i].name} needs ${unknown.join(", ")}, which this engine does not provide`);
    }
    this.#names = descriptors.map((d) => d.name);
    this.#tracks = plan.tracks.length;
    workers = Math.max(1, Math.min(workers, sources.length));
    this.#module = modules.engine;
    this.#sampleRate = sampleRate;
    const memory = this.#memory = new WebAssembly.Memory({ initial: 128, maximum: 65536, shared: true });
    // After the workers come the control thread, which needs the engine before the plugins have addresses, and the audio thread.
    const setup = { modules, memory, stackSize: STACK, stack: 0, plugins: [] };
    const boot = new WebAssembly.Instance(modules.engine, { env: { memory } }).exports;
    const alloc = (size, align) => { const p = boot.engine_alloc(size, align) >>> 0; if (!p) throw new RangeError("out of memory"); return p; };
    const put = (bytes, to = memory, a = alloc) => { const p = a(Math.max(1, bytes.length), 16); new Uint8Array(to.buffer).set(bytes, p); return p; };
    setup.stack = alloc(STACK * (workers + 2), 16);
    this.#audioStack = setup.stack + STACK * (workers + 2);

    const bytes = encode(describe(plan, descriptors)), at = put(bytes);
    const stopped = boot.engine_check(at, bytes.length);
    if (stopped >= 0) throw new TypeError(`${ERRORS[-1]} (byte ${stopped} of the encoded plan)`);
    const songPointer = boot.engine_song(at, bytes.length, sampleRate);
    if (songPointer < 0 && songPointer > -100) throw new TypeError(ERRORS[songPointer]);

    // Static data once per shared module, and once per isolated plugin.
    const bases = new Map();
    const owners = sources.map((s, i) => {
      if (linked[i]) { setup.plugins.push(null); return { memory, alloc }; }
      const own = (s.memory ?? "isolated") === "isolated" ? new Own() : null, { size, align } = dylink(pluginModules[i]);
      const a = own ? (n, k) => own.alloc(n, k) : alloc;
      let base = own ? undefined : bases.get(pluginModules[i]);
      if (base === undefined) { base = a(Math.max(1, size), Math.max(16, align)); if (!own) bases.set(pluginModules[i], base); }
      setup.plugins.push({ module: pluginModules[i], memory: own?.memory ?? null, base, stack: own ? own.alloc(STACK * (workers + 1), 16) : 0 });
      return { memory: own?.memory ?? memory, alloc: a };
    });
    const control = instantiate(setup, workers);
    const x = this.#x = control.engine;

    const slots = alloc(sources.length * 40 + 4, 4);
    sources.forEach((s, i) => {
      const { memory: m, alloc: a } = owners[i], d = descriptors[i], { exports, functions } = control.plugins[i] ?? { functions: [0, 0, 0, 0, 0, 0] };
      const call = (name, ...args) => {
        const status = linked[i] ? x[`builtin_${name}`](linked[i].number, ...args) : exports[`soraoto_plugin_${name}`](...args);
        if (status < 0) throw new Error(`${d.name}: ${name} failed (${status})`);
        return status;
      };
      const [events, points] = [0, 1].map((k) => x.engine_capacity(songPointer, i, k));
      const config = configuration(plan, d, i, { sampleRate, mode: d.process_modes.includes(mode) ? mode : d.process_modes[0], events, points });
      const c = put(config, m, a), layout = a(8, 4);
      call("layout", c, config.length, layout);
      const [size, align] = new Uint32Array(m.buffer, layout, 2);
      const inst = a(size, align);
      const send = (op, body) => call("control", inst, op, put(body, m, a), body.length, 0, 0);
      call("create", inst, c, config.length);
      send(OP.CONFIGURE, config);
      if (s.preset !== undefined) {
        const preset = d.factory_presets.find((p) => p.meta.name === s.preset || p.id === s.preset);
        if (!preset) throw new RangeError(`${d.name} has no preset ${s.preset}`);
        send(OP.LOAD_FACTORY_PRESET, encode({ preset_id: preset.id }));
      }
      const values = Object.entries(s.params ?? {}).map(([path, value]) => {
        const q = parameter(d, path);
        return { parameter_id: q.id, value: { kind: "numeric", normalized: new Float(normalize(q, value)) } };
      });
      if (values.length) send(OP.SET_PARAMETER_VALUES, encode({ values }));
      call("activate", inst);
      call("start_processing", inst);
      const far = m === memory ? 0 : a(x.engine_capacity(songPointer, i, 2), 64);
      new Uint32Array(memory.buffer).set([inst, call("latency_samples", inst), ...functions, far, linked[i] ? linked[i].number + 1 : 0], slots / 4 + i * 10);
    });
    this.#h = x.engine_new(songPointer, slots, workers);
    if (this.#h < 0 && this.#h > -100) throw new TypeError(ERRORS[this.#h]);
    this.#scratch = alloc(Math.max(48, this.#tracks), 8);
    this.#threads = await Promise.all(Array.from({ length: workers }, (_, worker) => spawn({ setup, engine: this.#h, worker }, workerUrl)));
    await Promise.all(this.#threads.map((t) => t.ready));
  }

  /** Samples. */
  get length() { return this.#x.engine_length(this.#h); }
  sampleAt(beat) { return this.#x.engine_sample(this.#h, beat); }
  beatAt(sample) { return this.#x.engine_beat(this.#h, sample); }
  /** First address that was never allocated, and the size of the memory. Neither moves while playing. */
  get memoryUse() { return [this.#x.engine_used(), this.#memory.buffer.byteLength]; }

  status() {
    this.#x.engine_status(this.#h, this.#scratch);
    const [position, finished, underruns, faults, plugin, broken] = new Float64Array(this.#memory.buffer, this.#scratch, 6);
    return { position, finished: !!finished, underruns, faults, faulty: plugin < 0 ? null : this.#names[plugin], broken: !!broken };
  }
  /** Highest sample of each side over the last `blocks` blocks that were heard, at most 96. */
  meter(channel, blocks = 1) {
    this.#x.engine_meter(this.#h, channel, blocks, this.#scratch);
    return [...new Float32Array(this.#memory.buffer, this.#scratch, 2)];
  }
  /** Highest sample of each channel of the plan since the last call. */
  meters(channels) {
    const now = performance.now(), blocks = Math.ceil((now - this.#metered) / 1000 * this.#sampleRate / FRAMES) + 1;
    this.#metered = now;
    return Array.from({ length: channels }, (_, i) => Math.max(...this.meter(i, Math.min(blocks, RING))));
  }
  setAudible(audible) {
    new Uint8Array(this.#memory.buffer, this.#scratch, this.#tracks).set(audible.map(Number));
    this.#x.engine_set_audible(this.#h, this.#scratch);
  }
  setLead(blocks) { this.#x.engine_set_lead(this.#h, blocks); }
  /** Computes less in advance while the mixer is used, so that changes are heard sooner. */
  setInteractive(on) {
    this.#underruns = this.status().underruns;
    this.#lead = on ? Math.ceil(0.03 * this.#sampleRate / FRAMES) : RING;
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
  async connect(context) {
    if (context.sampleRate !== this.#sampleRate) throw new RangeError(`the engine runs at ${this.#sampleRate} Hz, the output at ${context.sampleRate} Hz`);
    await context.audioWorklet.addModule(new URL("./sink.mjs", import.meta.url));
    this.#context = context;
    return this.#node = new AudioWorkletNode(context, "soraoto-sink", { numberOfInputs: 0, outputChannelCount: [2], processorOptions: { module: this.#module, memory: this.#memory, stack: this.#audioStack, engine: this.#h } });
  }
  /** Plays from sample `at`, also while already playing. `loop` is `[start, end]`. `frames` limits a song without a loop. */
  play({ at = 0, loop = null, frames = this.length - at } = {}) {
    return this.#queue(async () => { await this.#halt(); this.#start(at, loop, loop ? 0xffffffff : Math.ceil(frames / FRAMES)); });
  }
  /** Fades out in 10 ms. */
  stop() { return this.#queue(() => this.#halt()); }

  #queue(f) { return this.#last = this.#last.catch(() => {}).then(f); }
  async #halt() {
    const x = this.#x, h = this.#h, heard = () => this.#node && this.#context.state === "running";
    if (heard()) {
      x.engine_fade_out(h);
      await until(() => x.engine_faded(h) || !heard(), 1000, "the audio output does not respond");
    }
    x.engine_assume_faded(h);
    x.engine_park(h);
    await until(() => x.engine_parked(h), 3000, "the engine does not respond");
  }
  #start(at, loop, blocks) {
    if (this.status().broken) throw new Error(`${this.status().faulty} stopped the engine`);
    const status = this.#x.engine_start(this.#h, at, loop?.[0] ?? 0, loop?.[1] ?? -1, blocks);
    if (status < 0) throw new RangeError(ERRORS[status]);
  }

  /** Renders `frames` samples from `at` as fast as the threads allow. `onBlock(left, right)` gets views that it must copy. */
  async render({ at = 0, loop = null, frames = this.length - at, onBlock }) {
    if (this.#node) throw new Error("a song with an output cannot be rendered");
    const x = this.#x, h = this.#h;
    await this.#halt();
    const blocks = Math.ceil(frames / FRAMES);
    this.#start(at, loop, blocks);
    for (let i = 0; i < blocks;) {
      const p = x.engine_pull(h) >>> 0;
      if (p) { onBlock(new Float32Array(this.#memory.buffer, p, FRAMES), new Float32Array(this.#memory.buffer, p + FRAMES * 4, FRAMES)); i++; continue; }
      if (this.status().broken) throw new Error(`${this.status().faulty} stopped the engine`);
      await pause();
    }
  }

  /** Ends the threads. Returns the messages of the traps they caught. */
  async dispose() {
    await this.stop().catch(() => {});
    this.#node?.port.postMessage(null);
    this.#node?.disconnect();
    this.#x.engine_stop(this.#h);
    const traps = await Promise.race([Promise.all(this.#threads.map((t) => t.done)), pause(3000).then(() => ["a thread did not end"])]);
    this.terminate();
    return traps.flat();
  }
  terminate() { this.#threads.forEach((t) => t.terminate()); this.#threads = []; }
}

/** Threads that leave room for the page and the audio output. */
const threads = () => Math.max(1, Math.min(4, (globalThis.navigator?.hardwareConcurrency ?? 3) - 2));

/** `engine` and `relay` are modules or their bytes. A song uses at most one of the `workers` per plugin. */
export async function createEngine({ engine, relay, sampleRate = 48000, workers = threads(), workerUrl }) {
  const modules = { engine: await compile(engine), relay: await compile(relay) };
  const builtins = builtinsOf(modules.engine);
  return {
    /** Descriptors of the effects in the engine, by identifier. */
    builtins: new Map([...builtins].map(([name, { descriptor }]) => [name, descriptor])),
    /** `plugins[i]` belongs to `plan.plugins[i]`: { module, memory: "shared" | "isolated", preset, params }.
     *  `module` is a module, its bytes, or the identifier of an effect in the engine. */
    load: (plan, plugins, { mode = "offline" } = {}) => Song.load({ modules, builtins, sampleRate, workers, workerUrl }, plan, plugins, mode),
  };
}
