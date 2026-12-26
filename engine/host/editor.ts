// One instance of a plugin that works for its screen (spec §70.3). It has a memory of its own and never makes sound.
import { Encoded, Float, decode, encode } from "./cbor.ts";
import { configuration, denormalize, descriptorOf, normalizedOf, usualBuses } from "./descriptor.ts";
import { type Services, hostFunctions } from "./services.ts";
import { dylink } from "./thread.ts";
import type { Descriptor, Value } from "./types.ts";

export type Target = "song" | "user";
/** `slot` is the place of a file of the user, and a file of the song has none. */
export interface FileOf { name: string; size: number; uri: string; slot?: string }
export interface Listed { name: string; size: number; revision: number; slot?: string }
/** What the instance has to know from the start. */
export interface Given { sampleRate: number; params: Record<string, Value>; state: Partial<Record<Target, Uint8Array>>; files: FileOf[] }
export class PluginError extends Error { status: number; constructor(what: string, status: number) { super(`${what} failed (${status})`); this.status = status; } }

const OP = { CONFIGURE: 2, SET_PARAMETER_VALUES: 9, GET_STATE: 36, SET_STATE: 37, CHECK_STATE: 38, LIST_FILES: 39, GET_FILE: 40, SET_FILE: 41, RUN_COMMAND: 42, UI_EVENTS: 43, GET_UI_OUTPUT: 44 };
const PAGE = 65536, STACK = 128 * 1024, OUT_OF_MEMORY = -6, PART = 1 << 20;

export class EditorInstance {
  readonly descriptor: Descriptor;
  #module: WebAssembly.Module; #services: Services;
  #memory!: WebAssembly.Memory; #top = 1024; #exports!: Record<string, any>; #instance = 0; #buffer: [at: number, size: number] = [0, 0];
  #given: Given;

  constructor(module: WebAssembly.Module, given: Given, services: Services) {
    this.#module = module;
    this.#services = services;
    this.#given = given;
    this.descriptor = descriptorOf(module);
    this.#start(0);
  }

  #alloc(size: number, align = 16) {
    const at = Math.ceil(this.#top / align) * align, end = at + Math.max(1, size), more = Math.ceil(end / PAGE) - this.#memory.buffer.byteLength / PAGE;
    if (more > 0) this.#memory.grow(more);
    this.#top = end;
    return at;
  }
  /** The place of requests and answers. It grows with them. */
  #room(size: number) {
    if (size > this.#buffer[1]) { const n = Math.max(size * 2, PAGE); this.#buffer = [this.#alloc(n), n]; }
    return this.#buffer[0];
  }
  #call(name: string, ...args: number[]): number {
    const status = this.#exports[`soraoto_plugin_${name}`](...args);
    if (status < 0) throw new PluginError(name, status);
    return status;
  }
  #start(spare: number) {
    const { params, state, files, sampleRate } = this.#given, d = this.descriptor, { size, align, table } = dylink(this.#module), word = (value: number, mutable = false) => new WebAssembly.Global({ value: "i32", mutable }, value);
    // The memory of a former instance goes away with it.
    this.#memory = new WebAssembly.Memory({ initial: 1, maximum: 16384, shared: true });
    [this.#top, this.#buffer] = [1024, [0, 0]];
    const base = this.#alloc(size, Math.max(16, align)), stack = this.#alloc(STACK) + STACK;
    const env = { memory: this.#memory, __indirect_function_table: new WebAssembly.Table({ element: "anyfunc", initial: 1 + table }), __memory_base: word(base), __table_base: word(1), __stack_pointer: word(stack, true) };
    this.#exports = new WebAssembly.Instance(this.#module, { env, soraoto_host_v1: hostFunctions(this.#memory, this.#services) }).exports;
    this.#exports.__wasm_apply_data_relocs?.();
    this.#exports.__wasm_call_ctors?.();
    const config = encode({ ...configuration(d, usualBuses(d), state.song, files, { sampleRate, mode: d.process_modes[0], events: 64, points: 64 }), role: "editor", spare_bytes: spare, host_capabilities: ["progress"] });
    const put = this.#room(config.length + 8), out = put + Math.ceil(config.length / 4) * 4;
    new Uint8Array(this.#memory.buffer).set(config, put);
    this.#call("layout", put, config.length, out);
    const [need, unit] = new Uint32Array(this.#memory.buffer, out, 2);
    this.#instance = this.#alloc(need, unit);
    this.#call("create", this.#instance, put, config.length);
    this.change(OP.CONFIGURE, config);
    for (const f of files) this.setFile(f);
    for (const target of ["song", "user"] as const) if (state[target]) this.setState(target, state[target]);
    this.setParameters(params);
  }

  #send(op: number, body: Uint8Array, out = 0, capacity = 0) {
    const at = this.#room(body.length);
    new Uint8Array(this.#memory.buffer).set(body, at);
    return this.#call("control", this.#instance, op, at, body.length, out, capacity);
  }
  change(op: number, body: Uint8Array) { this.#send(op, body); }
  #query(op: number, request: unknown): Uint8Array {
    const body = encode(request), need = this.#send(op, body);
    this.#room(body.length + need + 16);
    const out = this.#buffer[0] + Math.ceil(body.length / 16) * 16, got = this.#send(op, body, out, need);
    if (got !== need) throw new Error(`control ${op} gave ${got} bytes after ${need}`);
    return new Uint8Array(this.#memory.buffer, out, need).slice();
  }

  setParameters(params: Record<string, Value>) {
    this.#given.params = params;
    const values = parameterValues(this.descriptor, params);
    if (values.length) this.change(OP.SET_PARAMETER_VALUES, encode({ values }));
  }
  /** Where the files of the user are, for an instance that comes after this one. */
  #uris = new Map<string, string>();
  setFile({ name, size, uri, slot }: FileOf) { if (slot) this.#uris.set(`${slot}/${name}`, uri); this.change(OP.SET_FILE, encode({ name, size, uri, ...(slot && { slot }) })); }
  setState(target: Target, state: Uint8Array) { this.change(OP.SET_STATE, encode({ target, state: new Encoded(state) })); }
  /** The state as CBOR. */
  state(target: Target): Uint8Array {
    const answer = this.#query(OP.GET_STATE, { target });
    // A map with the one key `state`.
    if (answer[0] !== 0xa1 || answer[1] !== 0x65) throw new TypeError("GET_STATE gave no state");
    return answer.slice(7);
  }
  check(target: Target, state: Uint8Array): { path: string; message: string }[] { return decode(this.#query(OP.CHECK_STATE, { target, state: new Encoded(state) })).problems; }
  files(): Listed[] { return this.descriptor.state_schema?.song.some((f) => f.type === "file") ? decode(this.#query(OP.LIST_FILES, null)).files : []; }
  /** The body of a file, part by part. */
  *body({ name, size, slot }: Pick<Listed, "name" | "size" | "slot">): Generator<Uint8Array<ArrayBuffer>> {
    for (let offset = 0; offset < size;) {
      const { data } = decode(this.#query(OP.GET_FILE, { name, offset, length: PART, ...(slot && { slot }) })) as { data: Uint8Array<ArrayBuffer> };
      if (!data.length || offset + data.length > size) throw new Error(`the plugin gave ${offset + data.length} of ${size} bytes of ${name}`);
      yield data.slice();
      offset += data.length;
    }
  }

  /** Runs a command. After it ran out of memory, a new instance with more of it tries once more. */
  run(id: string, args: unknown[] | Encoded) {
    const body = encode({ id, arguments: args });
    for (const a of (args instanceof Encoded ? decode(args.bytes) : args) as unknown[]) if (Array.isArray(a)) for (const f of a as Partial<FileOf>[]) if (f?.slot && f.uri) this.#uris.set(`${f.slot}/${f.name}`, f.uri);
    try { this.change(OP.RUN_COMMAND, body); }
    catch (e) {
      if (!(e instanceof PluginError) || e.status !== OUT_OF_MEMORY) throw e;
      const { asset } = this.#services, listed = this.files(), own = new Map(listed.filter((f) => !f.slot).map((f) => [f.name, { ...f, uri: `asset://kept/${f.name}`, bytes: join([...this.body(f)]) }]));
      this.#given = { ...this.#given, files: [...[...own.values()].map(({ name, size, uri }) => ({ name, size, uri })), ...listed.filter((f) => f.slot).map(({ name, size, slot }) => ({ name, size, slot, uri: this.#uris.get(`${slot}/${name}`)! }))], state: Object.fromEntries((this.descriptor.state_targets ?? []).map((t) => [t, this.state(t)])) };
      this.#services.asset = (uri) => { const kept = [...own.values()].find((f) => f.uri === uri); return kept ? { size: kept.size, read(offset, into) { const part = kept.bytes.subarray(offset, offset + into.length); into.set(part); return part.length; } } : asset?.(uri); };
      try { this.#start(64 << 20); } finally { this.#services.asset = asset; }
      this.change(OP.RUN_COMMAND, body);
    }
    return this.#output();
  }
  /** Tells what the places that the plugin writes itself have now. */
  shelf(files: FileOf[]) { for (const f of files) this.placed(f); return this.events([{ canvas: null, kind: "files", time_ms: new Float(0), files: files.map(({ name, size, slot, uri }) => ({ name, size, slot, uri })) }]); }
  /** Where a file is that the plugin has written. */
  placed({ slot, name, uri }: FileOf) { this.#uris.set(`${slot}/${name}`, uri); }
  events(events: object[] | Encoded) { this.change(OP.UI_EVENTS, encode({ events })); return this.#output(); }
  #output(): UiOutput {
    return withPaths(this.descriptor, decode(this.#query(OP.GET_UI_OUTPUT, null)));
  }
}
/** The values of a song as SET_PARAMETER_VALUES takes them. */
export const parameterValues = (d: Descriptor, params: Record<string, Value>) => d.parameters.filter((p) => !p.read_only && Object.hasOwn(params, p.path)).map((p) => ({ parameter_id: p.id, value: { kind: "numeric", normalized: new Float(normalizedOf(d, p.path, params[p.path])) } }));
/** Adds the new values as a song writes them. */
export function withPaths(d: Descriptor, out: UiOutput): UiOutput {
  for (const a of out.actions) if (a.kind === "set_parameters") a.paths = Object.fromEntries((a.values as { parameter_id: number; value: { normalized: number } }[]).map((v) => { const p = d.parameters.find((p) => p.id === v.parameter_id); if (!p) throw new TypeError(`the plugin set an unknown parameter ${v.parameter_id}`); return [p.path, denormalize(d, p.path, v.value.normalized)]; }));
  return out;
}
const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/** `paths` has the new values of `set_parameters` as a song writes them. */
export interface UiAction { kind: string; paths?: Record<string, Value>; [key: string]: unknown }
export interface Region { id: string; role: string; label: string; x: number; y: number; width: number; height: number; value?: number | null; value_text?: string | null; parameter_id?: number | null }
export interface Drawing { canvas: string; commands: unknown[][]; regions: Region[]; cursor: string }
export interface UiOutput { result?: unknown; actions: UiAction[]; drawings: Drawing[]; next_timer_ms: number | null }
