// Checks that a WASM module, alone or in a .soraotoplug, follows soraotoDSL Plugin ABI 1.0.
//
// This single file is all that is needed: copy it into any plugin repository and run it with Node 24 or later.
//
//     node soraoto-abi-check.ts plugin.wasm                   static and dynamic checks
//     node soraoto-abi-check.ts plugin.wasm --static-only     does not run the plugin
//     node soraoto-abi-check.ts plugin.wasm --json report.json
//
// Exit code: 0 conforming, 1 not conforming, 2 wrong usage or a file that cannot be read.
// Running one module on several threads at once is not checked here.
import { readFileSync, writeFileSync } from "node:fs";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { crc32, inflateRawSync } from "node:zlib";

export const ABI = "1.0", ABI_NUMBER = 0x0001_0000, REVISION = 1;
const PAGE = 65536;
// Longest answer to a control query that is read. The descriptor of a large instrument has more than 100 KB.
const MAX_RESPONSE = 1 << 20;

// ---------------------------------------------------------------- report

type Problems = Iterable<string>;

export class Report {
  failures: { rule: string; problems: string[] }[] = [];
  passed: string[] = [];

  /** Records one rule. `problems` holds a message for each violation. */
  rule(name: string, problems: Problems): boolean {
    const list = [...problems];
    if (list.length) this.failures.push({ rule: name, problems: list });
    else if (!this.passed.includes(name)) this.passed.push(name);
    return !list.length;
  }
}

/** The bytes of the module, of its CBOR or of its package cannot be read. */
export class Malformed extends Error {}

/** A value in a message. */
function show(v: unknown): string {
  if (typeof v === "string") return `'${v}'`;
  if (v instanceof Real || typeof v === "bigint") return String(v);
  return JSON.stringify(v) ?? "nothing";
}

// ---------------------------------------------------------------- binary format

const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
function utf8(bytes: Uint8Array): string {
  try { return UTF8.decode(bytes); } catch { throw new Malformed("text is not UTF-8"); }
}

export class Bytes {
  data: Buffer;
  pos: number;
  end: number;
  constructor(data: Uint8Array, pos = 0, end = data.length) {
    this.data = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    this.pos = pos;
    this.end = end;
  }

  take(n: number): Buffer {
    if (this.pos + n > this.end) throw new Malformed(`unexpected end at byte ${this.pos}`);
    this.pos += n;
    return this.data.subarray(this.pos - n, this.pos);
  }

  /** A reader of the next `n` bytes, which this one leaves out. */
  part(n: number): Bytes {
    const at = this.pos;
    this.take(n);
    return new Bytes(this.data, at, at + n);
  }

  byte(): number {
    return this.take(1)[0];
  }

  /** An unsigned LEB128. Above 2^53 it is not exact, but no size or index is that large. */
  u(): number {
    for (let value = 0, scale = 1, n = 1; ; n++) {
      const b = this.byte();
      value += (b & 127) * scale;
      if (b < 128) return value;
      if (n === 10) throw new Malformed(`integer too long at byte ${this.pos}`);
      scale *= 128;
    }
  }

  /** Goes past a signed LEB128. */
  skipSigned() {
    for (let n = 1; this.byte() >= 128; n++) if (n === 11) throw new Malformed(`integer too long at byte ${this.pos}`);
  }

  name(): string {
    return utf8(this.take(this.u()));
  }

  done(): boolean {
    return this.pos >= this.end;
  }

  /** A vector: its length and then each entry. */
  list<T>(entry: (index: number) => T): T[] {
    const out: T[] = [];
    for (let i = 0, n = this.u(); i < n; i++) out.push(entry(i));
    return out;
  }
}

const VALUE: Record<number, string> = { 0x7f: "i32", 0x7e: "i64", 0x7d: "f32", 0x7c: "f64", 0x7b: "v128", 0x70: "funcref", 0x6f: "externref" };
/** The type of a function as text, so that two of them can be compared. */
const signature = (params: string, results: string) => `(${params}) -> (${results})`;

interface Limits { flags: number; min: number; max?: number }
type Info = { kind: "func"; type: string } | { kind: "table"; element: string } | { kind: "memory"; limits: Limits } | { kind: "global"; type: string; mutable: number } | { kind: "tag" };

/** The parts of a core module the rules look at. */
export class Module {
  types: string[] = [];
  imports: { module: string; name: string; info: Info }[] = [];
  functions: number[] = [];
  exports = new Map<string, { kind: number; index: number }>();
  customs: { name: string; body: Buffer }[] = [];
  tables = 0;
  memories = 0;
  mutableGlobals = 0;
  /** The size of each data segment. */
  segments: number[] = [];
  start: number | undefined;
  /** The functions that use each feature. */
  features = new Map<string, Set<number>>();
  /** Where the flags of the imported memory are. */
  sharedFlagAt = -1;

  constructor(data: Uint8Array) {
    const r = new Bytes(data);
    if (!r.take(8).equals(Buffer.from("\0asm\x01\0\0\0", "latin1"))) throw new Malformed("not a core WebAssembly module");
    while (!r.done()) {
      const section = r.byte(), body = r.part(r.u());
      if (section === 0) this.customs.push({ name: body.name(), body: body.data.subarray(body.pos, body.end) });
      else if (section === 1) this.#types(body);
      else if (section === 2) this.#imports(body);
      else if (section === 3) this.functions = body.list(() => body.u());
      else if (section === 4) this.tables = body.u();
      else if (section === 5) this.memories = body.u();
      else if (section === 6) this.#globals(body);
      else if (section === 7) body.list(() => this.exports.set(body.name(), { kind: body.byte(), index: body.u() }));
      else if (section === 8) this.start = body.u();
      else if (section === 10) this.#code(body);
      else if (section === 11) this.#data(body);
      else if (section !== 9 && section !== 12) throw new Malformed(`unknown section ${section}`);
    }
  }

  #types(r: Bytes) {
    const values = () => r.list(() => VALUE[r.byte()] ?? "?").join(" ");
    r.list(() => {
      if (r.byte() !== 0x60) throw new Malformed("only function types are allowed");
      this.types.push(signature(values(), values()));
    });
  }

  #imports(r: Bytes) {
    const limits = (): Limits => {
      const flags = r.byte();
      return { flags, min: r.u(), max: flags & 1 ? r.u() : undefined };
    };
    const info = (module: string, name: string): Info => {
      const kind = r.byte();
      if (kind === 0) {
        const type = this.types[r.u()];
        if (type === undefined) throw new Malformed(`${module}.${name} has an unknown type`);
        return { kind: "func", type };
      }
      if (kind === 1) {
        const element = VALUE[r.byte()] ?? "?";
        limits();
        return { kind: "table", element };
      }
      if (kind === 2) {
        if (module === "env" && name === "memory") this.sharedFlagAt = r.pos;
        return { kind: "memory", limits: limits() };
      }
      if (kind === 3) return { kind: "global", type: VALUE[r.byte()] ?? "?", mutable: r.byte() };
      r.take(1);
      r.u();
      return { kind: "tag" };
    };
    r.list(() => {
      const module = r.name(), name = r.name();
      this.imports.push({ module, name, info: info(module, name) });
    });
  }

  #globals(r: Bytes) {
    r.list(() => {
      r.byte();
      if (r.byte()) this.mutableGlobals++;
      this.#body(r);
    });
  }

  #data(r: Bytes) {
    r.list(() => {
      const mode = r.u();
      if (mode === 2) r.u();
      if (mode !== 1) this.#body(r);
      const size = r.u();
      r.take(size);
      this.segments.push(size);
    });
  }

  #code(r: Bytes) {
    const first = this.imports.filter((i) => i.info.kind === "func").length;
    r.list((index) => {
      const body = r.part(r.u());
      body.list(() => { body.u(); body.byte(); });
      this.#body(body, first + index);
    });
  }

  #use(feature: string, fn?: number) {
    let users = this.features.get(feature);
    if (!users) this.features.set(feature, (users = new Set()));
    if (fn !== undefined) users.add(fn);
  }

  #memarg(r: Bytes, fn?: number) {
    if (r.u() & 64) {
      r.u();
      this.#use("multiple memories", fn);
    }
    r.u();
  }

  /** Walks instructions up to the matching end. */
  #body(r: Bytes, fn?: number) {
    for (let depth = 1; depth; ) {
      const op = r.byte();
      if (op === 2 || op === 3 || op === 4) { r.skipSigned(); depth++; }
      else if (op === 0x0b) depth--;
      else if (op === 0x0c || op === 0x0d || op === 0x10 || op === 0xd2 || (op >= 0x20 && op <= 0x26)) r.u();
      else if (op === 0x0e) { r.list(() => r.u()); r.u(); }
      else if (op === 0x11) { r.u(); r.u(); }
      else if (op === 0x1c) r.take(r.u());
      else if (op >= 0x28 && op <= 0x3e) this.#memarg(r, fn);
      else if (op === 0x3f) r.u();
      else if (op === 0x40) { r.u(); this.#use("memory.grow", fn); }
      else if (op === 0x41 || op === 0x42 || op === 0xd0) r.skipSigned();
      else if (op === 0x43) r.take(4);
      else if (op === 0x44) r.take(8);
      else if (op === 0 || op === 1 || op === 5 || op === 0x0f || op === 0x1a || op === 0x1b || op === 0xd1 || (op >= 0x45 && op <= 0xc4)) continue;
      else if (op === 0xfc) {
        const sub = r.u();
        if (sub > 17) throw new Malformed(`unknown instruction 0xfc ${sub}`);
        // 0 to 7 convert numbers and have no operand.
        for (let n = [2, 1, 2, 1, 2, 1, 2, 1, 1, 1][sub - 8] ?? 0; n; n--) r.u();
      } else if (op === 0xfd) this.#simd(r, r.u(), fn);
      else if (op === 0xfe) {
        const sub = r.u();
        if (sub === 3) r.byte();
        else this.#memarg(r, fn);
        this.#use(sub === 1 || sub === 2 ? "atomic wait" : "atomics", fn);
      } else {
        const names: Record<number, string> = { 0x12: "tail call", 0x13: "tail call", 0x14: "typed references", 0x15: "typed references", 0xfb: "GC" };
        throw new Malformed(`forbidden instruction 0x${op.toString(16).padStart(2, "0")} (${names[op] ?? "exception handling or unknown"})`);
      }
    }
  }

  #simd(r: Bytes, sub: number, fn?: number) {
    this.#use(sub >= 0x100 ? "relaxed-simd" : "simd128", fn);
    if (sub <= 11 || sub === 92 || sub === 93) this.#memarg(r, fn);
    else if (sub === 12 || sub === 13) r.take(16);
    else if (sub >= 21 && sub <= 34) r.byte();
    else if (sub >= 84 && sub <= 91) { this.#memarg(r, fn); r.byte(); }
  }

  signature(fn: number): string | undefined {
    const imported = this.imports.flatMap((i) => (i.info.kind === "func" ? [i.info.type] : []));
    return fn < imported.length ? imported[fn] : this.types[this.functions[fn - imported.length]];
  }

  sections(name: string): Buffer[] {
    return this.customs.filter((c) => c.name === name).map((c) => c.body);
  }
}

interface Link { size: number; align: number; slots: number; tableAlign: number; needed: string[] }
const unlinked = (): Link => ({ size: 0, align: 0, slots: 0, tableAlign: 0, needed: [] });

/** Alignments are exponents of 2. */
export function dylink(data: Uint8Array): Link {
  const out = unlinked(), r = new Bytes(data);
  while (!r.done()) {
    const kind = r.byte(), body = r.part(r.u());
    if (kind === 1) [out.size, out.align, out.slots, out.tableAlign] = [body.u(), body.u(), body.u(), body.u()];
    else if (kind === 2) out.needed = body.list(() => body.name());
  }
  return out;
}

// ---------------------------------------------------------------- CBOR (spec §61.1)

/** A floating-point number, which CBOR keeps apart from an integer. */
export class Real {
  readonly value: number;
  constructor(value: number) {
    this.value = value;
  }
  toString() {
    return String(this.value);
  }
}

/** What CBOR holds: integers as number or bigint, floating-point numbers as Real, maps as objects without a prototype. */
type Value = any;

const isMap = (v: Value): boolean => typeof v === "object" && v !== null && !Array.isArray(v) && !(v instanceof Real) && !(v instanceof Uint8Array);
/** The value of an integer or a Real, and NaN for anything else. */
const number = (v: Value): number => (v instanceof Real ? v.value : typeof v === "number" || typeof v === "bigint" ? Number(v) : NaN);
const isNumber = (v: Value): boolean => v instanceof Real || typeof v === "number" || typeof v === "bigint";
const isText = (v: Value): v is string => typeof v === "string";

export function cborEncode(v: Value): Buffer {
  const head = (major: number, n: number | bigint) => {
    if (n < 24) return Buffer.from([(major << 5) | Number(n)]);
    const info = n < 2 ** 8 ? 24 : n < 2 ** 16 ? 25 : n < 2 ** 32 ? 26 : 27, out = Buffer.alloc(9);
    out.writeBigUInt64BE(BigInt(n), 1);
    const size = 1 << (info - 24);
    out[8 - size] = (major << 5) | info;
    return out.subarray(8 - size);
  };
  if (v === null || v === undefined) return Buffer.from([0xf6]);
  if (typeof v === "boolean") return Buffer.from([v ? 0xf5 : 0xf4]);
  if (typeof v === "number" || typeof v === "bigint") return v >= 0 ? head(0, v) : head(1, -1n - BigInt(v));
  if (v instanceof Real) {
    const out = Buffer.alloc(9, 0xfb);
    // Adding 0 makes -0 to 0.
    out.writeDoubleBE(v.value + 0, 1);
    return out;
  }
  if (isText(v)) return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(cborEncode)]);
  const keys = Object.keys(v).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return Buffer.concat([head(5, keys.length), ...keys.flatMap((k) => [cborEncode(k), cborEncode(v[k])])]);
}

/** Decodes one item and rejects everything but the canonical encoding. */
export function cborDecode(data: Uint8Array): Value {
  const r = new Bytes(data);
  let hasBytes = false;
  const item = (): Value => {
    const b = r.byte(), major = b >> 5, info = b & 31;
    if (major === 7) {
      if (info === 20 || info === 21) return info === 21;
      if (info === 22) return null;
      if (info === 27) return new Real(r.take(8).readDoubleBE());
      throw new Malformed(`CBOR simple value or short float at byte ${r.pos}`);
    }
    if (info > 27 || major === 6) throw new Malformed(`CBOR tag or indefinite length at byte ${r.pos}`);
    const long = info < 24 ? BigInt(info) : r.take(1 << (info - 24)).reduce((n, byte) => (n << 8n) | BigInt(byte), 0n), n = Number(long);
    if (major < 2) {
      const value = major ? -1n - long : long;
      return Number.isSafeInteger(Number(value)) ? Number(value) : value;
    }
    if (major === 2) {
      hasBytes = true;
      return r.take(n);
    }
    if (major === 3) {
      const text = utf8(r.take(n));
      if (text.normalize("NFC") !== text) throw new Malformed(`text is not NFC: ${show(text)}`);
      return text;
    }
    if (major === 4) {
      const out: Value[] = [];
      for (let i = 0; i < n; i++) out.push(item());
      return out;
    }
    const out = Object.create(null);
    for (let i = 0; i < n; i++) {
      const key = item();
      if (!isText(key) || Object.hasOwn(out, key)) throw new Malformed(`CBOR key ${show(key)} is not text or is repeated`);
      out[key] = item();
    }
    return out;
  };
  try {
    const value = item();
    if (!r.done()) throw new Malformed("bytes after the CBOR item");
    if (!hasBytes && !cborEncode(value).equals(data)) throw new Malformed("not the canonical CBOR encoding");
    return value;
  } catch (e) {
    if (e instanceof RangeError) throw new Malformed("the CBOR item has too many levels");
    throw e;
  }
}

// ---------------------------------------------------------------- static rules

const plugin = (params: string, results = "") => signature(params, results);
const EXPORTS = {
  abi_version: plugin("", "i32"),
  layout: plugin("i32 i32 i32", "i32"),
  create: plugin("i32 i32 i32", "i32"),
  destroy: plugin("i32"),
  control: plugin("i32 i32 i32 i32 i32 i32", "i32"),
  activate: plugin("i32", "i32"),
  deactivate: plugin("i32"),
  start_processing: plugin("i32", "i32"),
  stop_processing: plugin("i32"),
  process: plugin("i32 i32", "i32"),
  reset: plugin("i32"),
  latency_samples: plugin("i32", "i32"),
  tail_samples: plugin("i32", "i64"),
};
type Export = keyof typeof EXPORTS;
const CALLS = Object.keys(EXPORTS) as Export[];

const OK = 0, INVALID = -1, BAD_STATE = -2, UNSUPPORTED = -3, INCOMPATIBLE = -5, NOT_FOUND = -8;
/** The type of each Host function, and what it answers in the dynamic checks. */
const HOST = new Map<string, { type: string; answer?: number | bigint }>([
  ["log", { type: signature("i32 i32 i32", "") }],
  ["asset_open", { type: signature("i32 i32", "i32"), answer: NOT_FOUND }],
  ["asset_size", { type: signature("i32", "i64"), answer: BigInt(NOT_FOUND) }],
  ["asset_read", { type: signature("i32 i64 i32 i32", "i32"), answer: NOT_FOUND }],
  ["asset_close", { type: signature("i32", "") }],
  ["host_query", { type: signature("i32 i32", "i32"), answer: 0 }],
  ["system_time_ns", { type: signature("", "i64"), answer: -1n }],
  ["host_request", { type: signature("i32 i64 i64 i64", "i32"), answer: UNSUPPORTED }],
  ["progress_begin", { type: signature("i32 i32 i32", "i64"), answer: 1n }],
  ["progress_update", { type: signature("i64 f64", "i32"), answer: UNSUPPORTED }],
  ["progress_end", { type: signature("i64 i32", "i32"), answer: UNSUPPORTED }],
]);

function* checkImports(m: Module): Problems {
  for (const { module, name, info } of m.imports) {
    const label = `${module}.${name}`;
    if (module === "soraoto_host_v1") {
      const host = HOST.get(name);
      if (!host) yield `${label} is not a Host function`;
      else if (info.kind !== "func" || info.type !== host.type) yield `${label} has the wrong signature`;
    } else if (label === "env.memory") {
      if (info.kind !== "memory" || info.limits.flags !== 3 || info.limits.max !== 65536) yield "env.memory must be a shared memory32 with a declared maximum of 65536 pages";
    } else if (label === "env.__indirect_function_table") {
      if (info.kind !== "table" || info.element !== "funcref") yield `${label} must be a funcref table`;
    } else if (["env.__memory_base", "env.__table_base", "env.__stack_pointer"].includes(label)) {
      if (info.kind !== "global" || info.type !== "i32" || info.mutable !== Number(name === "__stack_pointer")) yield `${label} has the wrong type or mutability`;
    } else yield `${label} is not allowed`;
  }
  if (!m.imports.some((i) => i.module === "env" && i.name === "memory")) yield "env.memory is not imported";
}

function* checkExports(m: Module): Problems {
  for (const [short, wanted] of Object.entries(EXPORTS)) {
    const name = `soraoto_plugin_${short}`, found = m.exports.get(name);
    if (!found) yield `${name} is missing`;
    else if (found.kind !== 0) yield `${name} is not a function`;
    else if (m.signature(found.index) !== wanted) yield `${name} has signature ${m.signature(found.index)}, expected ${wanted}`;
  }
  for (const [name, { kind }] of m.exports) if (kind === 2) yield `memory is exported as ${name}`;
}

const sum = (values: Iterable<number>) => { let n = 0; for (const v of values) n += v; return n; };

function* checkState(m: Module, link: Link): Problems {
  if (m.memories) yield "the module defines a memory";
  if (m.tables) yield "the module defines a table";
  // The linker itself adds one, __tls_base.
  if (m.mutableGlobals > 1) yield "the module defines mutable globals";
  const given = sum(m.segments), padding = m.segments.length * (2 ** link.align - 1);
  if (link.size > given + 4 + padding) yield `${link.size - given} bytes of static data are uninitialised (.bss); keep state in the instance block`;
}

function* checkInstructions(m: Module): Problems {
  if (!m.features.has("simd128")) yield "no simd128 instruction";
  for (const feature of ["memory.grow", "relaxed-simd", "multiple memories"]) {
    const users = m.features.get(feature);
    if (users) yield `${feature} is used in function ${[...users].join(", ")}`;
  }
  const waits = [...(m.features.get("atomic wait") ?? [])].filter((f) => f !== m.start);
  if (waits.length) yield `memory.atomic.wait outside the start function, in function ${waits.join(", ")}`;
}

const KINDS = ["instrument", "sampler", "effect", "generator", "analyzer", "event_effect", "hybrid"];
const LISTS = `compatible_plugin_ids required_wasm_features required_host_features optional_host_features
process_context_requirements process_modes io_modes kinds units audio_buses event_buses routing_hints parameters controllers
note_expressions articulations key_switches physical_ui_mappings orchestral_articulations controller_mappings
remote_representations data_exchange_queues parameter_aliases factory_presets program_lists`.split(/\s+/);
const WASM_FEATURES = ["simd128", "shared-memory", "bulk-memory", "sign-extension", "multi-value"];
const PARAM_FIELDS = `id path name unit_id type unit default min max enum_values scale interpolation automation modulation read_only
hidden meter bypass program_selector wrap_around list`.split(/\s+/);

const uint = (v: Value, bits = 32): v is number => typeof v === "number" && v >= 0 && v < 2 ** bits;
const within = (values: Value[], allowed: Value[]) => values.every((v) => allowed.includes(v));
const ascending = (values: number[]) => values.sort((a, b) => a - b);

function checkDescriptor(d: Value): string[] {
  if (!isMap(d)) return ["the descriptor is not a map"];
  const problems: string[] = [];
  const need = (ok: unknown, text: string) => { if (!ok) problems.push(text); };
  need(d.abi_major === 1 && d.abi_minor === 0, "abi_major / abi_minor must be 1 / 0");
  need(isText(d.id) && d.id.length >= 3 && d.id.length <= 255 && /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9][A-Za-z0-9_-]*)+$/.test(d.id), `id ${show(d.id)} is not a reverse-DNS name`);
  for (const key of ["vendor", "name"]) need(isText(d[key]) && d[key], `${key} must be text`);
  need(isText(d.version) && /^(0|[1-9]\d*)(\.(0|[1-9]\d*)){2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(d.version), "version must be SemVer");
  for (const key of LISTS) need(Array.isArray(d[key]), `${key} must be a list`);
  for (const key of ["supports_f64", "supports_in_place", "deterministic_dsp", "distributable"]) need(typeof d[key] === "boolean", `${key} must be a Bool`);
  need(d.max_instances === null || (uint(d.max_instances) && d.max_instances), "max_instances must be null or at least 1");
  need(["never", "supported", "state_dependent"].includes(d.prefetch_support), "prefetch_support is invalid");
  for (const key of ["event_output", "host_requests", "asset_requests", "data_exchange_packets"]) need(uint(d[`max_${key}_per_block`]), `max_${key}_per_block must be UInt32`);
  if (problems.length) return problems;

  need(d.kinds.length && within(d.kinds, KINDS), `kinds ${show(d.kinds)} is empty or unknown`);
  need(d.process_modes.length && within(d.process_modes, ["realtime", "offline"]), "process_modes is empty or unknown");
  need(d.io_modes.length && within(d.io_modes, ["simple", "advanced", "offline"]), "io_modes is empty or unknown");
  need(within(d.required_wasm_features, WASM_FEATURES), "required_wasm_features has an unknown value");
  need(within(["simd128", "shared-memory"], d.required_wasm_features), "required_wasm_features must include simd128 and shared-memory");
  const unique = (key: string, values: Value[]) => {
    const repeated = [...new Set(values.filter((v, i) => values.indexOf(v) !== i).map(show))].sort();
    need(!repeated.length, `${key}: repeated ${repeated.join(", ")}`);
  };
  for (const key of ["units", "audio_buses", "event_buses", "parameters", "controllers", "articulations", "factory_presets", "program_lists"]) {
    if (!d[key].every((e: Value) => isMap(e) && uint(e.id))) problems.push(`${key}: every entry needs a UInt32 id`);
    else unique(`${key} id`, d[key].map((e: Value) => e.id));
  }
  if (problems.length) return problems;

  unique("bus id", [...d.audio_buses, ...d.event_buses].map((b) => b.id));
  const units = d.units.map((u: Value) => u.id);
  need(units.length, "units is empty");
  for (const key of ["audio_buses", "event_buses", "parameters"]) for (const e of d[key]) need(units.includes(e.unit_id), `${key} ${e.id}: unknown unit ${show(e.unit_id)}`);
  for (const b of d.audio_buses) {
    const where = `audio bus ${b.id}`;
    need(["input", "output"].includes(b.direction), `${where}: direction`);
    need(["main", "aux", "sidechain", "analysis", "control", "custom", "rendered"].includes(b.role), `${where}: role`);
    need(["audio", "control_voltage"].includes(b.sample_semantics), `${where}: sample_semantics`);
    need(typeof b.default_active === "boolean" && typeof b.required === "boolean", `${where}: default_active / required`);
    need(Array.isArray(b.supported_layouts) && b.supported_layouts.length && b.supported_layouts.every(channels), `${where}: supported_layouts`);
    if (isOther(b)) {
      need(isText(b.path) && /^[a-z][a-z0-9_]*$/.test(b.path) && b.path !== "main", `${where}: path`);
      need(b.default_active === false && b.required === false, `${where}: an aux output is neither required nor active by default`);
    }
  }
  const others = d.audio_buses.filter(isOther).map((b: Value) => b.path);
  need(others.length <= 32, "audio_buses: at most 32 aux outputs");
  unique("aux output path", others);
  for (const b of d.event_buses) {
    const where = `event bus ${b.id}`;
    need(["input", "output"].includes(b.direction), `${where}: direction`);
    need(uint(b.channel_count, 16) && b.channel_count >= 1 && b.channel_count <= 65534, `${where}: channel_count`);
    need(Array.isArray(b.dialects) && b.dialects.length, `${where}: dialects`);
  }
  unique("parameter path", d.parameters.map((p: Value) => p.path));
  for (const p of d.parameters) for (const text of checkParameter(p)) problems.push(`parameter ${p.id} (${p.path}): ${text}`);
  for (const f of d.factory_presets) need(isMap(f.meta), `factory preset ${f.id}: meta`);
  for (const q of d.program_lists) {
    if (!Array.isArray(q.programs) || !q.programs.every((p: Value) => isMap(p) && uint(p.id))) problems.push(`program list ${q.id}: programs`);
    else unique(`program list ${q.id}: program id`, q.programs.map((p: Value) => p.id));
  }
  return problems;
}

/** Channel count of a ChannelLayout, or 0 when it is not usable here. */
function channels(layout: Value): number {
  if (!isMap(layout)) return 0;
  if (Array.isArray(layout.channels)) return layout.channels.length;
  if (layout.kind === "ambisonic" && uint(layout.order, 8)) return (layout.order + 1) ** 2;
  return [layout.count, layout.channel_count].find((n) => uint(n, 8)) ?? 0;
}

/** An output that a song may route on its own (spec §25.1). */
const isOther = (b: Value): boolean => b.direction === "output" && b.role === "aux";

function* checkParameter(p: Value): Problems {
  const missing = PARAM_FIELDS.filter((f) => !Object.hasOwn(p, f));
  if (missing.length) {
    yield `missing ${missing.join(", ")}`;
    return;
  }
  const { type, default: value } = p, low = number(p.min), high = number(p.max), scale = isMap(p.scale) ? p.scale.kind : undefined, modulation = isMap(p.modulation) ? p.modulation.kind : undefined;
  if (!isText(p.path) || !p.path) yield "path must be text";
  if (!["step", "linear"].includes(p.interpolation) || !["none", "sample_accurate"].includes(p.automation)) yield "interpolation / automation";
  if (!["none", "control", "audio"].includes(modulation)) yield "modulation";
  if (type === "int" || type === "float") {
    if (!(low < high)) yield "needs min < max";
    else if (!(low <= number(value) && number(value) <= high)) yield `default ${show(value)} is outside ${low}..${high}`;
    else if (scale === "log" && low <= 0) yield "a log scale needs a positive range";
  } else if (type === "bool") {
    if (typeof value !== "boolean") yield "default must be a Bool";
  } else if (type === "enum") {
    const values = p.enum_values;
    if (!Array.isArray(values) || !values.length || new Set(values).size !== values.length) yield "enum_values must be a list of distinct names";
    else if (!values.includes(value) && !(uint(value) && value < values.length)) yield `default ${show(value)} is not an enum value`;
  } else if (type !== "string") yield `unknown type ${show(type)}`;
  if (!["linear", "log", "power", "piecewise"].includes(scale)) yield "scale";
  if (type !== "float" && modulation === "audio") yield "audio-rate modulation on a discrete type";
}

const UNITS = new Map([["hz", 1], ["khz", 1000], ["s", 1], ["ms", 0.001], ["us", 1e-6], ["db", 1], ["bpm", 1], ["st", 1], ["ct", 1], ["cent", 1], ["semitone", 1], ["%", 0.01], ["", 1]]);
/** `\w` and `\b` of a name, which may have letters of any script. */
const WORD = String.raw`[\p{L}\p{N}_]`, BEGIN = `(?<!${WORD})`, END = `(?!${WORD})`;
const IDENTIFIER = new RegExp(String.raw`^[\p{L}\p{Nl}\p{No}_]${WORD}*$`, "u");
const isClose = (a: number, b: number, relative = 1e-9, absolute = 1e-12) => a === b || Math.abs(a - b) <= Math.max(relative * Math.max(Math.abs(a), Math.abs(b)), absolute);
/** Whether a value between 0 and 1 came back. Plugins may keep it as f32. */
const isNear = (a: number, b: number) => isClose(a, b, 1e-9, 1e-5);

/** Compares `soraoto.interface` with the descriptor fields both contain (§24.11). */
function* checkInterface(data: Uint8Array, d: Value): Problems {
  let text: string;
  try { text = utf8(data); } catch {
    yield "not UTF-8";
    return;
  }
  if (text.startsWith("\ufeff") || /[\r\0]/.test(text) || !text.endsWith("\n") || text.normalize("NFC") !== text) yield "source is not normalised (UTF-8 without BOM, NFC, LF, final LF)";
  text = text.replace(/\/\/[^\n]*|\/\*.*?\*\//gs, "");
  const executable = new RegExp(String.raw`^\s*(project|track|notes|drums|lyrics|pattern|macro|fn|import)${END}(?!\s*:)`, "mu").exec(text.replace(/"[^"\n]*"/g, '""'));
  if (executable) yield `executable construct '${executable[1]}'`;
  const top = text.split(new RegExp(String.raw`${BEGIN}parameter\s`, "u"))[0];
  if (!new RegExp(String.raw`^\s*plugin\s+interface\s+${WORD}+\s*\{`, "u").test(text)) yield "does not start with a plugin interface declaration";
  for (const [key, wanted] of [["abi", ABI], ["id", d.id], ["name", d.name], ["version", d.version]]) {
    const found = new RegExp(String.raw`${BEGIN}${key}\s*:\s*"([^"]*)"`, "u").exec(top)?.[1];
    if (found !== wanted) yield `${key} differs from the descriptor (${show(found)}, ${show(wanted)})`;
  }
  const kind = new RegExp(String.raw`${BEGIN}kind\s*:\s*(${WORD}+)`, "u").exec(top)?.[1];
  if (d.kinds.length !== 1 || d.kinds[0] !== kind) yield "kind differs from the descriptor";

  const enums = new Map([...text.matchAll(new RegExp(String.raw`${BEGIN}enum\s+(${WORD}+)\s*\{([^}]*)\}`, "gu"))].map((e) => [e[1], e[2].split(/[\s,]+/).filter(Boolean)]));
  const known = new Map<string, Value>(d.parameters.map((p: Value) => [p.path, p])), seenPaths = new Set<string>(), seenIds = new Set<string | undefined>();
  /** The number that a text such as `200ms` stands for, or the text itself. */
  const scalar = (token: string): number | string => {
    const found = /^([-+]?[\d.]+(?:e[-+]?\d+)?)([a-z%]*)$/i.exec(token), unit = UNITS.get(found?.[2].toLowerCase() ?? "?");
    return found && unit !== undefined ? Number(found[1]) * unit : token;
  };
  const same = (written: number | string, actual: Value) => typeof written === "number" && isClose(written, number(actual));
  for (const [, path, type, body] of text.matchAll(new RegExp(String.raw`${BEGIN}parameter\s+([\p{L}\p{N}_.]+)\s*:\s*([^\s{]+)\s*\{([^}]*)\}`, "gu"))) {
    const fields = new Map([...body.matchAll(new RegExp(String.raw`(${WORD}+)\s*:\s*("[^"]*"|[^\s}]+)`, "gu"))].map((f) => [f[1], f[2]])), where = `parameter ${path}`;
    if (seenPaths.has(path) || seenIds.has(fields.get("id"))) yield `${where}: repeated path or id`;
    seenPaths.add(path);
    seenIds.add(fields.get("id"));
    const p = known.get(path);
    if (!p) {
      yield `${where}: not in the descriptor`;
      continue;
    }
    const isEnum = type.startsWith("Enum<"), values = isEnum ? enums.get(type.slice(5, -1)) : undefined;
    const want = isEnum ? "enum" : type === "Bool" ? "bool" : type === "Int" ? "int" : type === "String" ? "string" : "float";
    const written = fields.get("default"), modulation = fields.get("modulation") ?? "none", ends = (fields.get("range") ?? "").split("..").map(scalar);
    const checks: [string, boolean][] = [
      ["id", fields.get("id") === String(p.id)],
      ["type", want === p.type],
      ["enum values", !values || isDeepStrictEqual(values, p.enum_values)],
      ["automation", (fields.get("automation") ?? "none") === p.automation],
      ["scale", (fields.get("scale") === "logarithmic" ? "log" : "linear") === p.scale.kind],
      ["modulation", want === "float" ? modulation === p.modulation.kind : modulation !== "audio"],
      ["default", want === "bool" ? written === String(p.default)
        : want === "enum" ? written !== undefined && (written === p.default || (uint(p.default) && written === values?.[p.default]))
        : same(scalar(written ?? ""), p.default)],
      ["range", ends.length < 2 || (same(ends[0], p.min) && same(ends[1], p.max))],
    ];
    for (const [name, ok] of checks) if (!ok) yield `${where}: ${name} differs from the descriptor`;
  }
  for (const path of [...known.keys()].filter((k) => !seenPaths.has(k)).sort()) yield `parameter ${path}: missing from the interface`;
}

// Operations that a command must not be named like, as a screen has them already.
const ACTIONS = ["set", "reset", "show", "import", "save", "copy", "preset", "save_preset", "play"];
const ARGUMENTS = ["bool", "int", "float", "string", "bytes", "files"], RESULTS = ["none", "bool", "int", "float", "string", "bytes", "choices", "file"];

/** The optional fields for states, files, commands and drawings. */
function* checkServices(d: Value): Problems {
  const lists: Record<string, Value[]> = {};
  for (const key of ["state_targets", "file_slots", "commands", "canvases"]) {
    lists[key] = d[key] || [];
    if (!Array.isArray(lists[key])) {
      yield `${key} must be a list`;
      return;
    }
  }
  for (const key of ["file_slots", "commands", "canvases"]) {
    const ids = lists[key].map((e) => (isMap(e) ? e.id : undefined));
    if (!ids.every((i) => isText(i) && IDENTIFIER.test(i)) || new Set(ids).size !== ids.length) {
      yield `${key}: every entry needs a name of its own as id`;
      return;
    }
  }
  for (const slot of lists.file_slots) {
    const url = slot.terms_url ?? null;
    if (url !== null && !(isText(url) && /^https:\/\/[^/\s]/.test(url))) yield `file_slots: ${slot.id} needs an https address as terms_url`;
    if (typeof (slot.writable ?? false) !== "boolean") yield `file_slots: writable of ${slot.id} must be a Bool`;
  }
  if (typeof (d.archive ?? false) !== "boolean") yield "archive must be a Bool";
  if (!within(lists.state_targets, ["song", "user"])) yield "state_targets has an unknown value";
  if (lists.state_targets.length && !(isMap(d.state_schema) && ["song", "user"].every((t) => Array.isArray(d.state_schema[t])))) yield "state_targets needs a state_schema with song and user";
  yield* checkRenderer(d);
  for (const c of lists.commands) {
    const where = `command ${c.id}`;
    if (ACTIONS.includes(c.id)) yield `${where}: this is the name of an action`;
    if (!(uint(c.timeout_ms) && c.timeout_ms >= 1 && c.timeout_ms <= 600_000)) yield `${where}: timeout_ms must be from 1 to 600000`;
    if (!RESULTS.includes(c.result)) yield `${where}: result is not a type`;
    const parameters = c.parameters || [];
    if (!Array.isArray(parameters) || !parameters.every((p) => isMap(p) && isText(p.name) && ARGUMENTS.includes(p.type))) yield `${where}: a parameter needs a name and a type`;
  }
  const known = d.parameters.map((p: Value) => p.id);
  for (const c of lists.canvases) if (!Array.isArray(c.parameters || []) || !within(c.parameters || [], known)) yield `canvas ${c.id}: unknown parameter`;
}

/** The program that makes sound ahead of time, and the bus where the plugin gets it. */
function* checkRenderer(d: Value): Problems {
  const buses = d.audio_buses.filter((b: Value) => b.role === "rendered"), r = d.renderer ?? null;
  if (r === null) {
    if (buses.length) yield "a rendered bus needs a renderer";
    return;
  }
  if (!isMap(r)) {
    yield "renderer must be a map";
    return;
  }
  const pairs = r.outputs || [];
  if (!Array.isArray(pairs) || !pairs.every((p) => isMap(p) && uint(p.bus_id) && uint(p.rendered_id))) {
    yield "renderer: outputs must have a bus_id and a rendered_id each";
    return;
  }
  const same = (a: number[], b: number[]) => isDeepStrictEqual(ascending(a), ascending(b)), ids = (list: Value[]) => list.map((b) => b.id);
  if (!uint(r.bus_id) || buses.some((b: Value) => b.direction !== "input") || !same(ids(buses), [r.bus_id, ...pairs.map((p) => p.rendered_id)])) yield "renderer: bus_id and outputs must name each input bus with the role rendered once";
  if (!same(pairs.map((p) => p.bus_id), ids(d.audio_buses.filter(isOther)))) yield "renderer: outputs must have each output with the role aux once";
  if (!Array.isArray(r.parameters) || !within(r.parameters, ids(d.parameters.filter((p: Value) => p.type !== "string")))) yield "renderer: unknown parameter";
  for (const [key, most] of [["control_hz", 1000], ["timeout_ms", 600_000]] as const) if (!(uint(r[key]) && r[key] >= 1 && r[key] <= most)) yield `renderer: ${key} must be from 1 to ${most}`;
  if (!["none", "tempo", "position"].includes(r.timeline ?? "none")) yield "renderer: timeline must be none, tempo or position";
}

/** Whether it has the form of an SPDX expression. Names are not looked up. */
function spdx(expression: string): boolean {
  let depth = 0, name = true, exception = false;
  for (const word of expression.replace(/[()]/g, " $& ").split(/\s+/).filter(Boolean)) {
    if (word === "(" && name && !exception) depth++;
    else if (word === ")" && !name && depth) depth--;
    else if ((word === "AND" || word === "OR") && !name) { name = true; exception = false; }
    else if (word === "WITH" && !name && !exception) name = exception = true;
    else if (name && !["AND", "OR", "WITH"].includes(word) && (exception ? /^[A-Za-z0-9.:-]+$/ : /^[A-Za-z0-9.:-]+\+?$/).test(word)) name = false;
    else return false;
  }
  return !name && !depth;
}

/** §24.3. `files` has the sizes of the files in the archive. */
function* checkLicenses(d: Value, files: Map<string, number>): Problems {
  if (!isMap(d.license)) yield "license is missing";
  if (!Array.isArray(d.third_party)) yield "third_party is missing";
  const all: [string, Value][] = [...(isMap(d.license) ? [["license", d.license] as [string, Value]] : []), ...(Array.isArray(d.third_party) ? d.third_party : []).map((l: Value, i: number): [string, Value] => [`third_party[${i}]`, l])];
  for (const [where, l] of all) {
    if (!isMap(l) || ["name", "version", "copyright", "license", "url", "note", "text", "file"].some((k) => !isText(l[k] ?? ""))) {
      yield `${where} must have texts`;
      continue;
    }
    const text: string = l.text ?? "", file: string = l.file ?? "";
    if (where !== "license" && !(l.name ?? "").trim()) yield `${where} needs a name`;
    if (!spdx(l.license ?? "")) yield `${where}: license is not an SPDX expression`;
    if (l.url && !l.url.startsWith("https://")) yield `${where}: url must begin with https://`;
    if (Boolean(text.trim()) === Boolean(file)) yield `${where} needs either text or file`;
    if (Buffer.byteLength(text) > 4096) yield `${where}: text has more than 4096 bytes`;
    const size = files.get(file) ?? 0;
    if (file && !(file.startsWith("docs/licenses/") && size > 0 && size <= 1 << 20)) yield `${where}: the archive has no ${file} of at most 1 MiB`;
  }
}

// ---------------------------------------------------------------- ZIP

const MOST_BYTES = 64 << 20, MOST_FILES = 4096, MOST_RATIO = 200, MOST_CODE = 256 << 20;
interface Entry { path: string; flags: number; method: number; crc: number; packed: number; size: number; head: number }

/** The files that a ZIP lists. ZIP64 is not read, and neither does the Host read it. */
function zipList(zip: Buffer): Entry[] {
  let end = zip.length - 22;
  for (const first = Math.max(0, end - 65535); end >= first && zip.readUInt32LE(end) !== 0x06054b50; end--);
  if (end < 0 || zip.readUInt32LE(end) !== 0x06054b50) throw new Malformed("it has no list of files");
  if (zip.readUInt32LE(end + 12) + zip.readUInt32LE(end + 16) !== end) throw new Malformed("its list of files is not where it says");
  const out: Entry[] = [];
  for (let left = zip.readUInt16LE(end + 10), at = zip.readUInt32LE(end + 16); left; left--) {
    if (at + 46 > end || zip.readUInt32LE(at) !== 0x02014b50) throw new Malformed("its list of files is broken");
    const name = at + 46, rest = name + zip.readUInt16LE(at + 28);
    if (rest > end) throw new Malformed("its list of files is broken");
    out.push({ path: utf8(zip.subarray(name, rest)), flags: zip.readUInt16LE(at + 8), method: zip.readUInt16LE(at + 10), crc: zip.readUInt32LE(at + 16), packed: zip.readUInt32LE(at + 20), size: zip.readUInt32LE(at + 24), head: zip.readUInt32LE(at + 42) });
    at = rest + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  return out;
}

/** Whether the Host can unpack it. */
const isReadable = (f: Entry) => (f.method === 0 || f.method === 8) && !(f.flags & 1);

function zipRead(zip: Buffer, f: Entry): Buffer {
  if (!isReadable(f)) throw new Malformed("only stored and deflated files without a password are allowed");
  if (f.head + 30 > zip.length || zip.readUInt32LE(f.head) !== 0x04034b50) throw new Malformed("the file is missing");
  const from = f.head + 30 + zip.readUInt16LE(f.head + 26) + zip.readUInt16LE(f.head + 28);
  if (from + f.packed > zip.length) throw new Malformed("the file is cut off");
  let body = zip.subarray(from, from + f.packed);
  if (f.method) {
    // Never makes more than the size in the list.
    try { body = inflateRawSync(body, { maxOutputLength: Math.max(1, f.size) }); } catch { throw new Malformed("the compressed data is broken"); }
  }
  if (body.length !== f.size) throw new Malformed("the file has another size than the list says");
  if (crc32(body) !== f.crc) throw new Malformed("Bad CRC-32");
  return body;
}

/** Whether a path leaves its folder or cannot be a path at all. */
const isBadPath = (path: string) => /[\\\0]/.test(path) || path.replace(/\/+$/, "").split("/").some((p) => p === "" || p === "." || p === "..");
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The size of each file in the archive. */
function archived(sections: Buffer[]): Map<string, number> {
  try { return new Map(sections.length ? zipList(sections[0]).map((f) => [f.path, f.size]) : []); } catch { return new Map(); }
}

function* checkArchive(sections: Buffer[], d: Value): Problems {
  if (sections.length > 1) {
    yield "more than one soraoto.archive section";
    return;
  }
  if (Boolean(d.archive) !== Boolean(sections.length)) yield "the archive of the descriptor differs from the section";
  if (!sections.length) return;
  let files: Entry[];
  try { files = zipList(sections[0]); } catch (e) {
    yield `not a ZIP: ${message(e)}`;
    return;
  }
  if (files.length > MOST_FILES || sum(files.map((f) => f.size)) > MOST_BYTES) {
    yield `more than ${MOST_FILES} files or 64 MiB`;
    return;
  }
  if (new Set(files.map((f) => f.path)).size !== files.length) yield "the same path twice";
  for (const f of files) {
    if (isBadPath(f.path)) yield `${show(f.path)} is not a path inside the archive`;
    else if (!["ui", "resources", "docs"].includes(f.path.split("/")[0])) yield `${f.path}: only ui, resources and docs are allowed`;
    else if (!isReadable(f)) yield `${f.path}: only stored and deflated files without a password are allowed`;
    else if (f.size > MOST_RATIO * Math.max(1, f.packed)) yield `${f.path}: compressed more than ${MOST_RATIO} times`;
    else try { zipRead(sections[0], f); } catch (e) { yield `${f.path}: ${message(e)}`; }
  }
}

/** The module and the paths of a .soraotoplug. Throws Malformed. */
function openPackage(data: Buffer): { code: Buffer; paths: string[] } {
  let files: Entry[];
  try { files = zipList(data); } catch (e) { throw new Malformed(`not a package: ${message(e)}`); }
  if (files.length > MOST_FILES) throw new Malformed(`more than ${MOST_FILES} files`);
  const paths = files.map((f) => f.path);
  if (new Set(paths).size !== paths.length) throw new Malformed("the same path twice");
  for (const path of paths) {
    if (isBadPath(path)) throw new Malformed(`${show(path)} is not a path inside the package`);
    if (path !== "plugin.wasm" && !["resources", "renderer"].includes(path.split("/")[0])) throw new Malformed(`${path}: only plugin.wasm, resources and renderer are allowed`);
  }
  const main = files.find((f) => f.path === "plugin.wasm");
  if (!main) throw new Malformed("there is no plugin.wasm");
  if (main.size > MOST_CODE) throw new Malformed("plugin.wasm is too large");
  let code = data;
  for (const f of files) {
    try {
      const body = zipRead(data, f);
      if (f === main) code = body;
    } catch (e) { throw new Malformed(`${f.path} is broken: ${message(e)}`); }
  }
  return { code, paths: paths.filter((p) => !p.endsWith("/")) };
}

/** The descriptor and the files must agree about the renderer. A bare module has no files. */
function* checkPackage(paths: string[], d: Value): Problems {
  if (d.renderer && !paths.includes("renderer/main.js")) yield "the plugin needs a package with renderer/main.js";
  if (!d.renderer && paths.some((p) => p.startsWith("renderer/"))) yield "the package has a renderer that the descriptor does not name";
}

export interface Parsed { module: Module; link: Link; descriptor: Value; section: Buffer }

/** Returns nothing when nothing more can be checked. */
export function staticChecks(data: Uint8Array, report: Report): Parsed | undefined {
  let m: Module;
  try { m = new Module(data); } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    report.rule("module", [e.message]);
    return;
  }
  report.rule("module", []);
  const linked = m.sections("dylink.0"), problems: string[] = [];
  let link = unlinked();
  if (linked.length !== 1) problems.push("needs exactly one dylink.0 section (a position-independent module)");
  else {
    try { link = dylink(linked[0]); } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      problems.push(e.message);
    }
    if (link.needed.length) problems.push(`needs other libraries: ${link.needed.join(", ")}`);
  }
  const ok = [
    report.rule("position-independent", problems),
    report.rule("imports", checkImports(m)),
    report.rule("exports", checkExports(m)),
    report.rule("no-static-state", checkState(m, link)),
    report.rule("instructions", checkInstructions(m)),
  ].every(Boolean);
  const found = m.sections("soraoto.plugin.v1");
  let descriptor: Value, wrong: string[];
  try {
    if (found.length !== 1) throw new Malformed(`needs exactly one soraoto.plugin.v1 section, found ${found.length}`);
    descriptor = cborDecode(found[0]);
    wrong = checkDescriptor(descriptor);
    if (!wrong.length) wrong = [...checkServices(descriptor)];
  } catch (e) {
    if (!(e instanceof Malformed)) throw e;
    wrong = [e.message];
  }
  if (!report.rule("descriptor", wrong)) return;
  const archive = m.sections("soraoto.archive"), source = m.sections("soraoto.interface");
  report.rule("archive", checkArchive(archive, descriptor));
  report.rule("licenses", checkLicenses(descriptor, archived(archive)));
  if (source.length) report.rule("interface", source.length === 1 ? checkInterface(source[0], descriptor) : ["more than one soraoto.interface section"]);
  return ok ? { module: m, link, descriptor, section: found[0] } : undefined;
}

// ---------------------------------------------------------------- dynamic rules

const GET_DESCRIPTOR = 1, CONFIGURE = 2, GET_ACTIVE_CONFIG = 3, GET_SNAPSHOT = 4, SET_VALUES = 9, LOAD_PRESET = 10, GET_PROGRAM = 20, LOAD_PROGRAM = 21;
const GET_STATE = 36, SET_STATE = 37, CHECK_STATE = 38, LIST_FILES = 39, GET_FILE = 40, RUN_COMMAND = 42, UI_EVENTS = 43, UI_OUTPUT = 44;
const OPCODES = Array.from({ length: UI_OUTPUT }, (_, i) => i + 1).filter((n) => n <= 12 || (n >= 20 && n <= 22) || n >= 27);
const FILL = 0xa5, OUT_EVENTS = 64, OUT_PARAMS = 512, OUT_BLOB = 4096, REQUESTS = 16;
const NULL = cborEncode(null);

/** The plugin broke a rule in a way that ends the current group of checks. */
export class Fault extends Error {}

type Range = [from: number, to: number];
const u32 = (...values: number[]) => {
  const out = Buffer.alloc(values.length * 4);
  values.forEach((v, i) => out.writeUInt32LE(v, i * 4));
  return out;
};

/** One copy of the module in one ordinary memory, with every write checked. */
export class Sandbox {
  memory: WebAssembly.Memory;
  exports: WebAssembly.Exports;
  hostCalls: string[] = [];
  stack: Range = [64, 2 * PAGE];
  /** Where the static data of the module is, and what is in it. */
  static: Range;
  staticBytes: Buffer;
  /** Holds the number of the export that runs, counted from 1, for who ends a plugin that never returns. */
  calling: Int32Array;
  #next: number;
  #before = Buffer.alloc(0);

  constructor(data: Uint8Array, { module: m, link }: Parsed, calling: Int32Array = new Int32Array(1)) {
    this.calling = calling;
    // An ordinary memory can be compared without other threads: the copy differs in one flag bit only.
    const copy = Uint8Array.from(data);
    copy[m.sharedFlagAt] &= ~2;
    const module = new WebAssembly.Module(copy);
    const needed = Math.max(32, ...m.imports.map((i) => (i.info.kind === "memory" ? i.info.limits.min : 0)));
    this.memory = new WebAssembly.Memory({ initial: needed, maximum: 65536 });
    const align = 2 ** link.align, base = Math.ceil((3 * PAGE) / align) * align;
    this.static = [base, base + link.size];
    this.#next = base + link.size + PAGE;
    if (this.#next > this.size) this.memory.grow(Math.ceil((this.#next - this.size) / PAGE));
    this.fill(0, this.size);
    this.write(base, Buffer.alloc(link.size));
    const tableBase = 2 ** link.tableAlign, constant = (v: number, mutable = false) => new WebAssembly.Global({ value: "i32", mutable }, v);
    const env = { memory: this.memory, __indirect_function_table: new WebAssembly.Table({ element: "anyfunc", initial: tableBase + link.slots }), __memory_base: constant(base), __table_base: constant(tableBase), __stack_pointer: constant(this.stack[1], true) };
    const host = Object.fromEntries([...HOST].map(([name, { answer }]) => [name, () => { this.hostCalls.push(name); return answer; }]));
    this.exports = new WebAssembly.Instance(module, { env, soraoto_host_v1: host }).exports;
    if (m.exports.has("__wasm_apply_data_relocs")) (this.exports.__wasm_apply_data_relocs as () => void)();
    this.staticBytes = this.read(base, link.size);
  }

  get size(): number {
    return this.memory.buffer.byteLength;
  }

  /** The memory itself. It is valid until the memory grows. */
  view(): Buffer {
    return Buffer.from(this.memory.buffer);
  }

  /** A copy of `n` bytes. */
  read(at: number, n: number): Buffer {
    return Buffer.from(this.view().subarray(at, at + n));
  }

  write(at: number, data: Uint8Array) {
    this.view().set(data, at);
  }

  fill(at: number, end: number) {
    this.view().fill(FILL, at, end);
  }

  floats(at: number, n: number): Float32Array {
    return new Float32Array(this.memory.buffer, at, n);
  }

  /** A new range with untouched guard bytes on both sides. */
  reserve(size: number, align = 64): number {
    const at = Math.ceil(this.#next / align) * align, old = this.size;
    this.#next = at + size + 4096;
    if (this.#next > old) {
      this.memory.grow(Math.floor((this.#next - old) / PAGE) + 1);
      this.fill(old, this.size);
    }
    return at;
  }

  /** Calls an export and fails if it wrote outside `writable` and the stack. */
  call(name: Export, args: number[] = [], writable: Range[] = []): number {
    const size = this.size;
    if (this.#before.length !== size) this.#before = Buffer.alloc(size);
    this.view().copy(this.#before);
    let result: number | bigint | undefined;
    Atomics.store(this.calling, 0, CALLS.indexOf(name) + 1);
    try { result = (this.exports[`soraoto_plugin_${name}`] as (...args: number[]) => number | bigint | undefined)(...args); } catch (e) { throw new Fault(`${name} trapped: ${message(e)}`); }
    Atomics.store(this.calling, 0, 0);
    if (this.size !== size) throw new Fault(`${name} changed the memory size`);
    const before = this.#before, after = this.view();
    let at = 0;
    for (const [start, end] of [this.stack, ...writable].sort((a, b) => a[0] - b[0]).concat([[size, size]])) {
      if (start > at && !before.subarray(at, start).equals(after.subarray(at, start))) {
        let bad = at;
        while (before[bad] === after[bad]) bad++;
        throw new Fault(`${name} wrote to ${bad >= this.static[0] && bad < this.static[1] ? "static data" : `address ${bad}`}, outside its instance, output ranges and stack`);
      }
      at = Math.max(at, end);
    }
    return Number(result ?? 0);
  }
}

const dialect = (bus: Value): string => (isText(bus.dialects[0]) ? bus.dialects[0] : String(bus.dialects[0]?.id ?? ""));

function makeConfig(d: Value, { frames = 256, rate = 48000, role = "processor", others = false } = {}): Value {
  const offline = !d.process_modes.includes("realtime");
  return {
    abi: 1,
    sample_rate: new Real(rate),
    sample_format: "f32",
    max_frames: frames,
    process_mode: offline ? "offline" : "realtime",
    io_mode: offline ? "offline" : ["advanced", "simple"].find((m) => d.io_modes.includes(m)) ?? d.io_modes[0],
    automation_state: "read",
    host_info: { id: "soraoto.abi-check", name: "soraoto ABI check", vendor: "soraotoDSL", version: `1.0.${REVISION}` },
    host_capabilities: [],
    role,
    state_bytes: 0,
    files: [],
    spare_bytes: 0,
    control_quantum_samples: 64,
    active_audio_buses: d.audio_buses.filter((b: Value) => b.default_active || b.required || (others && isOther(b))).map((b: Value) => ({ bus_id: b.id, layout: b.supported_layouts[0], presentation_latency_samples: 0 })),
    active_event_buses: d.event_buses.map((b: Value) => ({ bus_id: b.id, dialect: dialect(b) })),
    data_exchange_queues: d.data_exchange_queues.map((q: Value) => ({ queue_id: q.id, block_size: q.block_size_max, block_count: q.block_count_min, delivery: q.delivery, presentation_sync: q.presentation_sync })),
    capacities: {
      input_events: 64, output_events: OUT_EVENTS, input_parameter_points: 512, output_parameter_points: OUT_PARAMS, modulation_buffers: 0,
      host_requests: REQUESTS, asset_requests: REQUESTS, asset_completions: 0, data_exchange_packets: REQUESTS, input_blob_bytes: 0, output_blob_bytes: OUT_BLOB,
    },
  };
}

interface Point { offset: number; id: number; value: number }
type Signal = (bus: number, channel: number, sample: number) => number;
/** The samples of each output channel, by `bus/channel`. */
type Output = Map<string, Buffer>;
interface Block { frames: number; events?: Buffer[]; points?: Point[]; signal?: Signal }

/** One plugin instance and its process arena. */
export class Plugin {
  box: Sandbox;
  d: Value;
  config: Value;
  bytes: Buffer;
  size: number;
  inst: number;
  own: Range;
  request: number;
  response: number;
  block: number;
  #audio: { bus: number; input: boolean; data: number[] }[] = [];
  /** Where the buses of each direction are, and how many. */
  #buses: Record<"input" | "output", [number, number]> = { input: [0, 0], output: [0, 0] };
  #at: Record<"events" | "points" | "context" | "outEvents" | "outParams" | "outBlob" | "assets" | "host" | "packets", number>;
  #position = 0;

  constructor(box: Sandbox, d: Value, config: Value = makeConfig(d)) {
    this.box = box;
    this.d = d;
    this.config = config;
    this.bytes = cborEncode(config);
    this.request = box.reserve(1 << 16);
    this.response = box.reserve(MAX_RESPONSE);
    const [size, align] = this.layout(this.bytes);
    this.size = size;
    this.inst = box.reserve(size, align);
    this.own = [this.inst, this.inst + size];
    this.expect("create", this.create(), OK);

    this.block = box.reserve(176);
    for (const direction of ["input", "output"] as const) {
      const buses = config.active_audio_buses.filter((b: Value) => d.audio_buses.find((a: Value) => a.id === b.bus_id).direction === direction), at = box.reserve(Math.max(1, buses.length) * 32);
      buses.forEach((b: Value, k: number) => {
        const count = channels(b.layout), table = box.reserve(count * 4), data = Array.from({ length: count }, () => box.reserve(config.max_frames * 4));
        box.write(table, u32(...data));
        box.write(at + k * 32, u32(b.bus_id, count, table, 0, 0, 0, 0, 0));
        this.#audio.push({ bus: b.bus_id, input: direction === "input", data });
      });
      this.#buses[direction] = [at, buses.length];
    }
    this.#at = {
      events: box.reserve(64 * 64), points: box.reserve(512 * 24), context: box.reserve(192),
      outEvents: box.reserve(OUT_EVENTS * 64), outParams: box.reserve(OUT_PARAMS * 24), outBlob: box.reserve(OUT_BLOB),
      assets: box.reserve(REQUESTS * 32), host: box.reserve(REQUESTS * 32), packets: box.reserve(REQUESTS * 32),
    };
  }

  /** Makes the instance in its cleared block and returns the status. */
  create(): number {
    this.box.write(this.inst, Buffer.alloc(this.size));
    this.put(this.bytes);
    return this.box.call("create", [this.inst, this.request, this.bytes.length], [this.own]);
  }

  put(data: Uint8Array) {
    this.box.write(this.request, data);
  }

  /** The status of `layout` for a configuration. */
  askLayout(config: Uint8Array): number {
    this.put(config);
    return this.box.call("layout", [this.request, config.length, this.response], [[this.response, this.response + 8]]);
  }

  layout(config: Uint8Array): [size: number, align: number] {
    this.expect("layout", this.askLayout(config), OK);
    const out = this.box.read(this.response, 8), size = out.readUInt32LE(0), align = out.readUInt32LE(4);
    if (!size || size > 1 << 30 || ![16, 32, 64].includes(align)) throw new Fault(`layout returned size ${size}, align ${align}`);
    return [size, align];
  }

  step(name: Export, ...args: number[]): number {
    return this.box.call(name, [this.inst, ...args], [this.own]);
  }

  /** Without `capacity` it is a size query or a mutation. */
  control(opcode: number, request: Uint8Array, capacity = 0): { status: number; data: Buffer } {
    this.put(request);
    const out = capacity ? this.response : 0;
    const status = this.box.call("control", [this.inst, opcode, request.length ? this.request : 0, request.length, out, capacity], capacity ? [this.own, [out, out + capacity]] : [this.own]);
    return { status, data: this.box.read(out, Math.max(0, Math.min(status, capacity))) };
  }

  /** The status of a request with a value. */
  ask(opcode: number, request: Value): number {
    return this.control(opcode, cborEncode(request)).status;
  }

  query(opcode: number, request: Value = null): Buffer {
    const bytes = cborEncode(request), need = this.control(opcode, bytes).status;
    if (need <= 0 || need > MAX_RESPONSE) throw new Fault(`control ${opcode}: size query returned ${need}`);
    const { status, data } = this.control(opcode, bytes, need);
    if (status !== need) throw new Fault(`control ${opcode}: returned ${status} after asking for ${need} bytes`);
    return data;
  }

  expect(what: string, got: number, wanted: number) {
    if (got !== wanted) throw new Fault(`${what} returned ${got}, expected ${wanted}`);
  }

  configure() {
    this.expect("CONFIGURE", this.control(CONFIGURE, this.bytes).status, OK);
  }

  runToProcessing(): this {
    this.configure();
    this.expect("activate", this.step("activate"), OK);
    this.expect("start_processing", this.step("start_processing"), OK);
    return this;
  }

  /** Runs one block. `signal` gives the input. */
  process({ frames, events = [], points = [], signal }: Block): Output {
    const { box } = this, at = this.#at, input = this.#buses.input, output = this.#buses.output;
    const writable: Range[] = [this.own, [this.block, this.block + 176], [output[0], output[0] + 32 * output[1]]];
    for (const { bus, input: isInput, data } of this.#audio) data.forEach((to, c) => {
      if (isInput) {
        const samples = box.floats(to, frames);
        for (let i = 0; i < frames; i++) samples[i] = signal ? signal(bus, c, this.#position + i) : 0;
      } else {
        box.fill(to, to + 4 * this.config.max_frames);
        writable.push([to, to + 4 * frames]);
      }
    });
    for (const [from, size] of [[at.outEvents, OUT_EVENTS * 64], [at.outParams, OUT_PARAMS * 24], [at.outBlob, OUT_BLOB], [at.assets, REQUESTS * 32], [at.host, REQUESTS * 32], [at.packets, REQUESTS * 32]]) writable.push([from, from + size]);
    box.write(at.events, Buffer.concat(events));
    box.write(at.points, Buffer.concat([...points].sort((a, b) => a.offset - b.offset || a.id - b.id || a.value - b.value).map((p) => {
      const out = Buffer.alloc(24);
      out.writeUInt32LE(p.id, 0);
      out.writeUInt32LE(p.offset, 4);
      out.writeDoubleLE(p.value, 8);
      return out;
    })));
    const context = Buffer.alloc(192);
    context.writeUInt32LE(192, 0);
    context.writeUInt32LE(0b1011, 4);
    context.writeBigUInt64LE(1n, 8);
    context.writeBigInt64LE(BigInt(this.#position), 16);
    context.writeBigInt64LE(BigInt(this.#position), 24);
    context.writeDoubleLE((this.#position / this.config.sample_rate.value) * 2, 32);
    context.writeDoubleLE(120, 48);
    box.write(at.context, context);
    box.write(this.block, u32(
      176, ABI_NUMBER, frames, 0, ...input, ...output, at.events, events.length, at.outEvents, OUT_EVENTS, 0, 0,
      at.points, points.length, at.outParams, OUT_PARAMS, 0, 0, 0, 0, at.context, 0, 0, 0, at.outBlob, OUT_BLOB, 0, 0,
      at.assets, REQUESTS, 0, 0, 0, at.host, REQUESTS, 0, 0, 0, at.packets, REQUESTS, 0, 0,
    ));
    box.hostCalls.length = 0;
    this.expect("process", box.call("process", [this.inst, this.block], writable), OK);
    if (box.hostCalls.length) throw new Fault(`process called the Host function ${box.hostCalls[0]}`);
    const block = box.read(this.block, 176);
    for (const [name, index, limit] of [["output_events", 12, OUT_EVENTS], ["output_params", 18, OUT_PARAMS], ["output_blob", 28, OUT_BLOB], ["asset_requests", 32, REQUESTS], ["host_requests", 37, REQUESTS], ["data_exchange_packets", 42, REQUESTS]] as const) {
      const got = block.readUInt32LE(index * 4);
      if (got > limit) throw new Fault(`process returned ${got} ${name}, capacity ${limit}`);
    }
    this.#position += frames;
    const result: Output = new Map();
    for (const { bus, input: isInput, data } of this.#audio) if (!isInput) data.forEach((from, c) => {
      if (!box.floats(from, frames).every(Number.isFinite)) throw new Fault(`output bus ${bus} channel ${c} has NaN or infinity`);
      result.set(`${bus}/${c}`, box.read(from, frames * 4));
    });
    return result;
  }
}

function note(kind: number, id: number, offset: number, pitch: number, bus: Value): Buffer {
  const out = Buffer.alloc(64);
  out.writeUInt16LE(kind, 0);
  out.writeUInt32LE(64, 4);
  out.writeUInt32LE(bus.id, 8);
  out.writeUInt32LE(offset, 12);
  out.writeBigUInt64LE(BigInt(id), 16);
  out.writeDoubleLE(pitch, 24);
  out.writeFloatLE(0.7, 32);
  out.writeUInt32LE(bus.unit_id, 36);
  return out;
}

const sine = (seed: number): Signal => (bus, c, n) => (Math.floor(n / 700) % 3 ? 0.4 * Math.sin((n + seed) * (0.031 + 0.007 * c + 0.003 * (bus % 7))) : 0);
const automatable = (d: Value): Value[] => d.parameters.filter((p: Value) => !p.read_only && p.type !== "string" && p.automation === "sample_accurate");

/** A repeatable list of blocks: varying lengths, notes and automation. */
function performance(d: Value, seed: number): Block[] {
  const bus = d.event_buses.find((b: Value) => b.direction === "input" && ["soraoto-note-v1", "soraoto-vocal-v1"].includes(dialect(b))), moving = automatable(d).slice(0, 12);
  return Array.from({ length: 24 }, (_, n) => {
    const frames = [128, 1, 256, 77, 128][n % 5], pitch = 48 + ((seed * 5 + n) % 24);
    let events: Buffer[] = [];
    if (bus && n % 5 === 0) events = [note(1, 100 + n, 0, pitch, bus), note(1, 101 + n, 60, pitch + 7, bus)];
    else if (bus && n % 5 === 4) events = [note(2, 96 + n, 10, pitch - 4, bus), note(2, 97 + n, 100, pitch + 3, bus)];
    const points = moving.flatMap((p, k) => ((n + k) % 4 ? [] : [{ offset: Math.min(frames - 1, 40 * (k % 3)), id: p.id, value: ((seed + n * 3 + k * 5) % 11) / 10 }]));
    return { frames, events, points, signal: sine(seed) };
  });
}

/** Processes the performances block by block, one plugin after the other. */
export function render(plugins: Plugin[], seeds: number[], d: Value): Output[][] {
  const performances = seeds.map((s) => performance(d, s)), outputs: Output[][] = plugins.map(() => []);
  performances[0].forEach((_, n) => plugins.forEach((p, i) => outputs[i].push(p.process(performances[i][n]))));
  return outputs;
}

type Values = Map<number, Value>;
function snapshot(p: Plugin): Values {
  const values = cborDecode(p.query(GET_SNAPSHOT));
  if (!isMap(values) || !Array.isArray(values.values)) throw new Fault("the parameter snapshot is not a ParameterSnapshotV1");
  return new Map(values.values.map((v: Value) => {
    if (!isMap(v) || v.parameter_id === undefined || !isMap(v.value)) throw new Fault("malformed snapshot entry");
    return [v.parameter_id, Object.hasOwn(v.value, "normalized") ? v.value.normalized : v.value.value];
  }));
}

const entry = (id: number, normalized: number) => ({ parameter_id: id, value: { kind: "numeric", normalized: new Real(normalized) } });
const update = (values: [number, number][]) => ({ values: [...new Map(values)].map(([id, v]) => entry(id, v)) });
/** The same value with plain numbers, where 1 and 1.0 are equal. */
const plain = (v: Value): Value => (v instanceof Real ? v.value : Array.isArray(v) ? v.map(plain) : isMap(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)])) : v);

function* groupVersion(box: Sandbox): Problems {
  const version = box.call("abi_version");
  if (version !== ABI_NUMBER) yield `abi_version returned 0x${(version >>> 0).toString(16).padStart(8, "0")}`;
}

function* groupLayout(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const p = new Plugin(box, d);
  if (!isDeepStrictEqual(p.layout(p.bytes), p.layout(p.bytes))) yield "layout differs between two calls";
  for (const [what, bad] of [["an empty request", Buffer.alloc(0)], ["null", NULL], ["truncated bytes", p.bytes.subarray(0, -3)], ["missing fields", cborEncode({ abi: 1 })]] as const) {
    if (p.askLayout(bad) >= 0) yield `layout accepted ${what} as configuration`;
  }
}

function* groupLifecycle(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const p = new Plugin(box, d);
  p.expect("activate before CONFIGURE", p.step("activate"), BAD_STATE);
  p.expect("start_processing before CONFIGURE", p.step("start_processing"), BAD_STATE);
  p.expect("process before start_processing", p.step("process", p.block), BAD_STATE);
  p.expect("GET_ACTIVE_CONFIG before CONFIGURE", p.ask(GET_ACTIVE_CONFIG, null), BAD_STATE);
  p.expect("SET_PARAMETER_VALUES before CONFIGURE", p.ask(SET_VALUES, update([])), BAD_STATE);
  p.runToProcessing();
  p.expect("activate while processing", p.step("activate"), BAD_STATE);
  p.expect("control while processing", p.ask(GET_DESCRIPTOR, null), BAD_STATE);
  p.process({ frames: 0 });
  p.process({ frames: 64 });
  p.step("stop_processing");
  p.expect("process after stop_processing", p.step("process", p.block), BAD_STATE);
  p.step("reset");
  p.expect("restart", p.step("start_processing"), OK);
  p.step("stop_processing");
  p.step("deactivate");
  p.expect("start_processing after deactivate", p.step("start_processing"), BAD_STATE);
  p.step("destroy");
  p.expect("create after destroy", p.create(), OK);
  p.runToProcessing();
}

function* groupControl(box: Sandbox, { descriptor: d, section }: Parsed): Problems {
  const p = new Plugin(box, d);
  if (!p.query(GET_DESCRIPTOR).equals(section)) yield "GET_DESCRIPTOR differs from the soraoto.plugin.v1 section";
  p.configure();
  if (!p.query(GET_ACTIVE_CONFIG).equals(p.bytes)) yield "GET_ACTIVE_CONFIG differs from the CONFIGURE request";
  for (const opcode of [GET_DESCRIPTOR, GET_ACTIVE_CONFIG, GET_SNAPSHOT]) {
    const need = p.ask(opcode, null), small = Math.max(1, Math.floor(need / 2));
    box.fill(p.response, p.response + small);
    const { status } = p.control(opcode, NULL, small);
    if (need > small && (status !== need || !box.read(p.response, small).every((b) => b === FILL))) yield `control ${opcode}: a short buffer must return ${need} and stay untouched, returned ${status}`;
  }
  const broken = [["truncated CBOR", Buffer.from([0xa1, 0x61])], ["trailing bytes", Buffer.concat([NULL, NULL])], ["an unknown field", cborEncode({ zz: 1 })]] as const;
  for (const opcode of OPCODES) {
    const accepted = broken.find(([, bad]) => p.control(opcode, bad).status >= 0);
    if (accepted) yield `control ${opcode} accepted ${accepted[0]}`;
  }
  if (p.ask(999, null) >= 0) yield "an unknown opcode was accepted";
  const bigger = cborEncode(makeConfig(d, { frames: 4096, rate: 192000 }));
  if (p.layout(bigger)[0] > p.size) {
    const before = p.query(GET_ACTIVE_CONFIG);
    p.expect("CONFIGURE beyond the created capacity", p.control(CONFIGURE, bigger).status, INCOMPATIBLE);
    if (!p.query(GET_ACTIVE_CONFIG).equals(before)) yield "a refused CONFIGURE changed the active configuration";
  }
}

/** The normalized default, or nothing where it is not computed here. */
function defaultNormalized(p: Value): number | undefined {
  if (p.type === "string") return;
  if (p.type === "bool") return Number(p.default);
  let low = number(p.min), high = number(p.max), value = number(p.default);
  if (p.type === "enum") [low, high, value] = [0, p.enum_values.length - 1, isText(p.default) ? p.enum_values.indexOf(p.default) : p.default];
  if (high === low) return 0;
  const scale = p.scale.kind, linear = (value - low) / (high - low);
  if (p.type === "float" && scale === "log") return Math.log(value / low) / Math.log(high / low);
  if (p.type === "float" && scale === "power") return linear ** (1 / number(p.scale.exponent));
  return scale === "piecewise" ? undefined : linear;
}

function* groupParameters(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const p = new Plugin(box, d);
  p.configure();
  const writable: Value[] = d.parameters.filter((q: Value) => !q.read_only), first = snapshot(p);
  if (first.size !== writable.length || !writable.every((q) => first.has(q.id))) {
    yield "the snapshot must list every writable parameter exactly once";
    return;
  }
  for (const q of writable) {
    const wanted = defaultNormalized(q), got = first.get(q.id);
    if (wanted !== undefined && !(got instanceof Real && isNear(got.value, wanted))) yield `parameter ${q.path}: initial value ${show(got)}, default ${wanted}`;
  }
  const numeric: number[] = writable.filter((q) => q.type !== "string").map((q) => q.id);
  if (numeric.length) {
    const target = numeric.slice(0, 20).map((id, i): [number, number] => [id, [0.25, 1, 0, 0.5][i % 4]]);
    p.expect("SET_PARAMETER_VALUES", p.ask(SET_VALUES, update(target)), OK);
    const now = snapshot(p);
    if (!target.every(([id, v]) => isNear(number(now.get(id)), v))) yield "SET_PARAMETER_VALUES did not change the snapshot";
    const id = numeric[0];
    let unknown = 1;
    while (d.parameters.some((q: Value) => q.id === unknown)) unknown++;
    for (const [what, bad] of [["an unknown id", update([[id, 0.75], [unknown, 0.5]])], ["a value above 1", update([[id, 0.75], [numeric[numeric.length - 1], 1.5]])], ["a repeated id", { values: [entry(id, 0.5), entry(id, 0.5)] }]] as const) {
      if (p.ask(SET_VALUES, bad) !== INVALID || !isDeepStrictEqual(snapshot(p), now)) yield `SET_PARAMETER_VALUES with ${what} must fail and change nothing`;
    }
  }
  for (const preset of d.factory_presets) p.expect(`LOAD_FACTORY_PRESET ${preset.id}`, p.ask(LOAD_PRESET, { preset_id: preset.id }), OK);
  if (d.factory_presets.length) p.expect("LOAD_FACTORY_PRESET with an unknown id", p.ask(LOAD_PRESET, { preset_id: 0xffffffff }), INVALID);
  for (const list of d.program_lists) for (const program of list.programs) {
    const key = { program_list_id: list.id, program_id: program.id };
    if (!isDeepStrictEqual(plain(cborDecode(p.query(GET_PROGRAM, key))), plain(program))) yield `GET_PROGRAM_INFO ${program.id} differs from the descriptor`;
    p.expect(`LOAD_PROGRAM ${program.id}`, p.ask(LOAD_PROGRAM, key), OK);
  }
  if ([...snapshot(p).values()].some((v) => v instanceof Real && !(v.value >= 0 && v.value <= 1))) yield "a preset set a normalized value outside 0..1";
}

function* groupProcess(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const p = new Plugin(box, d).runToProcessing(), moving = automatable(d), all = (value: number, list = moving) => list.map((q) => ({ offset: 0, id: q.id, value }));
  p.process({ frames: 0, points: all(0.5, moving.slice(0, 1)) });
  if (moving.length) {
    p.step("stop_processing");
    if (!isNear(number(snapshot(p).get(moving[0].id)), 0.5)) yield "a zero-frame block did not apply its parameter point";
    p.step("start_processing");
  }
  for (const extreme of [0, 1]) {
    p.process({ frames: 128, points: all(extreme), signal: sine(1) });
    p.process({ frames: 128, signal: () => 1 });
  }
  render([p], [3], d);
  if (d.audio_buses.some(isOther)) render([new Plugin(box, d, makeConfig(d, { others: true })).runToProcessing()], [3], d);
  const latency = p.step("latency_samples"), tail = p.step("tail_samples");
  if (latency < 0) yield `latency_samples returned ${latency}`;
  if (tail < -1) yield `tail_samples returned ${tail}`;
}

/** Two instances taking turns must behave as if each were alone. */
function* groupInstances(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const started = () => new Plugin(box, d).runToProcessing(), [a, b] = render([started(), started()], [1, 2], d);
  if (!d.deterministic_dsp) return;
  for (const [name, seed, together] of [["first", 1, a], ["second", 2, b]] as const) {
    const [alone] = render([started()], [seed], d), block = alone.findIndex((out, i) => !isDeepStrictEqual(out, together[i]));
    if (block >= 0) yield `the ${name} of two interleaved instances differs from the same instance alone, from block ${block}`;
  }
  if (!box.read(box.static[0], box.staticBytes.length).equals(box.staticBytes)) yield "static data changed while processing";
}

/** States, files, commands and drawings, of an instance for the sound and of one for the screen. */
function* groupServices(box: Sandbox, { descriptor: d }: Parsed): Problems {
  const sounding = new Plugin(box, d), editor = new Plugin(box, d, makeConfig(d, { role: "editor" }));
  sounding.configure();
  editor.configure();
  editor.expect("activate of an editor", editor.step("activate"), BAD_STATE);
  const targets: string[] = d.state_targets || [], commands: Value[] = d.commands || [], canvases: Value[] = d.canvases || [];
  // A state is kept as its bytes, as it must come back the same.
  const request = (target: string, state: Uint8Array) => Buffer.concat([Buffer.from([0xa2]), cborEncode("state"), state, cborEncode("target"), cborEncode(target)]);
  const stateOf = (target: string) => editor.query(GET_STATE, { target }).subarray(1 + cborEncode("state").length);
  for (const target of ["song", "user"]) {
    if (!targets.includes(target)) {
      editor.expect(`GET_STATE ${target}, which the descriptor does not have,`, editor.ask(GET_STATE, { target }), UNSUPPORTED);
      continue;
    }
    if (target === "user") sounding.expect("GET_STATE user of an instance that sounds", sounding.ask(GET_STATE, { target }), BAD_STATE);
    const others = targets.filter((t) => t !== target).map((t) => ({ name: t, state: stateOf(t) })), first = stateOf(target);
    if (!isMap(cborDecode(first))) {
      yield `the state of ${target} is not a map`;
      continue;
    }
    editor.expect(`SET_STATE ${target} with its own state`, editor.control(SET_STATE, request(target, first)).status, OK);
    if (!stateOf(target).equals(first)) yield `the state of ${target} changes when it is set to itself`;
    const unknown = request(target, cborEncode({ "zz unknown": 1 })), need = editor.control(CHECK_STATE, unknown).status;
    const found = need > 0 && need <= MAX_RESPONSE ? cborDecode(editor.control(CHECK_STATE, unknown, need).data) : undefined;
    if (!isMap(found) || !Array.isArray(found.problems) || !found.problems.length || !found.problems.every((q: Value) => isMap(q) && isDeepStrictEqual(Object.keys(q).sort(), ["message", "path"]))) yield `CHECK_STATE ${target} does not report an unknown key`;
    const deep = Buffer.concat([Buffer.from([0xa1, 0x61, 0x61]), Buffer.alloc(32, 0x81), Buffer.from([1])]);
    for (const [what, bad] of [["an unknown key", unknown], ["a list", request(target, cborEncode([]))], ["33 levels", request(target, deep)]] as const) {
      if (editor.control(SET_STATE, bad).status !== INVALID || !stateOf(target).equals(first)) yield `SET_STATE ${target} with ${what} must fail and change nothing`;
    }
    if (others.some((o) => !stateOf(o.name).equals(o.state))) yield `SET_STATE ${target} changed the other state`;
  }
  if ((d.state_schema?.song || []).some((f: Value) => isMap(f) && f.type === "file")) {
    // A file of the user is only named.
    for (const f of cborDecode(editor.query(LIST_FILES)).files.filter((f: Value) => !Object.hasOwn(f, "slot"))) {
      const part = cborDecode(editor.query(GET_FILE, { name: f.name, offset: 0, length: 1000 }));
      if (part.data.length !== Math.min(1000, f.size)) yield `GET_FILE ${f.name}: ${part.data.length} bytes of ${f.size}`;
    }
    editor.expect("GET_FILE of an unknown file", editor.ask(GET_FILE, { name: "zz", offset: 0, length: 1 }), INVALID);
  }
  const slot = (d.file_slots || []).find((s: Value) => s.writable);
  if (slot) {
    editor.expect("UI_EVENTS files", editor.ask(UI_EVENTS, { events: [{ canvas: null, kind: "files", time_ms: new Real(0), files: [] }] }), OK);
    editor.expect("GET_FILE of a file that it does not write", editor.ask(GET_FILE, { name: "zz", offset: 0, length: 1, slot: slot.id }), INVALID);
  }
  if (commands.length) {
    // What a command does is not known here, so none is run.
    sounding.expect("RUN_COMMAND of an instance that sounds", sounding.ask(RUN_COMMAND, { id: commands[0].id, arguments: [] }), BAD_STATE);
    editor.expect("RUN_COMMAND with an unknown id", editor.ask(RUN_COMMAND, { id: "zz unknown", arguments: [] }), INVALID);
    for (const c of commands) editor.expect(`RUN_COMMAND ${c.id} with one argument too many`, editor.ask(RUN_COMMAND, { id: c.id, arguments: Array((c.parameters || []).length + 1).fill(null) }), INVALID);
  } else editor.expect("RUN_COMMAND without commands", editor.ask(RUN_COMMAND, { id: "zz", arguments: [] }), UNSUPPORTED);
  for (const c of canvases) {
    const event = { kind: "open", canvas: c.id, time_ms: new Real(0), width: new Real(320), height: new Real(160), scale: new Real(2), theme: { accent: 0x336699ff }, language: "en", knob_mode: "linear" };
    editor.expect(`UI_EVENTS open of ${c.id}`, editor.ask(UI_EVENTS, { events: [event] }), OK);
    if (!(cborDecode(editor.query(UI_OUTPUT)).drawings ?? []).some((x: Value) => x.canvas === c.id)) yield `canvas ${c.id}: nothing is drawn when it opens`;
  }
}

const GROUPS: Record<string, (box: Sandbox, parsed: Parsed) => Problems> = { "abi-version": groupVersion, layout: groupLayout, lifecycle: groupLifecycle, control: groupControl, parameters: groupParameters, process: groupProcess, instances: groupInstances, services: groupServices };

/** What a Worker of this file gets. It posts null once the plugin is ready, and each problem as text. */
interface Job { soraotoAbiGroup: string; data: Uint8Array; calling: Int32Array }

function work({ soraotoAbiGroup: name, data, calling }: Job) {
  const post = (v: string | null) => parentPort!.postMessage(v), parsed = staticChecks(data, new Report())!;
  let box: Sandbox;
  try { box = new Sandbox(data, parsed, calling); } catch (e) {
    post(`the module cannot be instantiated: ${message(e)}`);
    return;
  }
  post(null);
  try { for (const problem of GROUPS[name](box, parsed)) post(problem); } catch (e) {
    // A RangeError comes from a memory that cannot grow or a place outside it.
    if (!(e instanceof Fault || e instanceof Malformed || e instanceof RangeError)) throw e;
    post(e.message);
  }
}

/** Runs one group in a thread of its own, so that a plugin that never returns can be ended. */
function runGroup(name: string, data: Uint8Array, seconds: number): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const problems: string[] = [], calling = new Int32Array(new SharedArrayBuffer(4)), job: Job = { soraotoAbiGroup: name, data, calling };
    const worker = new Worker(new URL(import.meta.url), { workerData: job });
    const limit = () => setTimeout(() => {
      const running = Atomics.load(calling, 0);
      problems.push(`${running ? `${CALLS[running - 1]} trapped: ` : ""}stopped after ${seconds} seconds`);
      void worker.terminate();
    }, Math.min(seconds * 1000, 2 ** 31 - 1));
    let timer = limit();
    worker.on("message", (v: string | null) => {
      if (v !== null) problems.push(v);
      else {
        clearTimeout(timer);
        timer = limit();
      }
    });
    worker.on("error", (e) => { clearTimeout(timer); reject(e); });
    worker.on("exit", () => { clearTimeout(timer); resolve(problems); });
  });
}

// ---------------------------------------------------------------- command line

export interface Options { staticOnly?: boolean; seconds?: number }

export async function check(data: Buffer, { staticOnly = false, seconds = 120 }: Options = {}): Promise<Report> {
  const report = new Report();
  let paths: string[] = [];
  if (data.subarray(0, 4).equals(Buffer.from("PK\x03\x04"))) {
    try { ({ code: data, paths } = openPackage(data)); } catch (e) {
      if (!(e instanceof Malformed)) throw e;
      report.rule("package", [e.message]);
      return report;
    }
  }
  const parsed = staticChecks(data, report);
  if (!parsed) return report;
  report.rule("package", checkPackage(paths, parsed.descriptor));
  if (!staticOnly) for (const name of Object.keys(GROUPS)) report.rule(name, await runGroup(name, data, seconds));
  return report;
}

const USAGE = `Usage: node soraoto-abi-check.ts [options] <plugin.wasm or plugin.soraotoplug>...

  --static-only       skip the checks that run the plugin
  --json FILE         write the results as JSON
  --timeout SECONDS   limit for each group of dynamic checks (120)
  --version           show the version of the ABI and the revision of the checker
  --help              show this text

Exit code: 0 conforming, 1 not conforming, 2 wrong usage or a file that cannot be read.`;

async function main(): Promise<number> {
  const read = () => parseArgs({ allowPositionals: true, options: { "static-only": { type: "boolean", default: false }, json: { type: "string" }, timeout: { type: "string", default: "120" }, version: { type: "boolean" }, help: { type: "boolean", short: "h" } } });
  let args: ReturnType<typeof read>;
  try { args = read(); } catch (e) {
    console.error(`${message(e)}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = args, seconds = Number(values.timeout), staticOnly = values["static-only"];
  if (values.help || values.version) {
    console.log(values.help ? USAGE : `soraoto ABI check, ABI ${ABI}, revision ${REVISION}`);
    return 0;
  }
  if (!positionals.length || !(seconds > 0)) {
    console.error(USAGE);
    return 2;
  }
  const results = [];
  for (const path of positionals) {
    let data: Buffer;
    try { data = readFileSync(path); } catch (e) {
      console.error(message(e));
      return 2;
    }
    const { passed, failures } = await check(data, { staticOnly, seconds }), result = failures.length ? "fail" : "pass";
    results.push({ module: path, result, passed, failures });
    console.log(`${path}: ${result.toUpperCase()} (ABI ${ABI}, checker revision ${REVISION}${staticOnly ? ", static only" : ""})`);
    for (const name of passed) console.log(`  pass  ${name}`);
    for (const { rule, problems } of failures) for (const problem of problems) console.log(`  FAIL  ${rule}: ${problem}`);
  }
  if (values.json) writeFileSync(values.json, JSON.stringify({ abi: ABI, revision: REVISION, static_only: staticOnly, results }, null, 2));
  return results.some((r) => r.result === "fail") ? 1 : 0;
}

if (!isMainThread && workerData?.soraotoAbiGroup) work(workerData);
else if (import.meta.main) process.exitCode = await main();
