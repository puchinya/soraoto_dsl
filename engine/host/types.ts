// What the host, the engine and the callers exchange. engine/README.md describes the plan.

/** `[beat, value, shape]`. Shapes: 0 step, 1 linear, 2 ease in, 3 ease out, 4 ease in and out. */
export type Key = [beat: number, value: number | string, shape: number];
/** A constant or its keys. */
export type Curve = number | string | Key[];
export interface Automation {
  curves: Curve[];
  /** Wave, beats of a period, amount, and whether the amount is a share of the value. */
  lfo?: [wave: number, beats: number, amount: number, relative: boolean];
}
/** Start and length in beats, key, velocity, release, channel and `[offset, id, value]` of expressions. */
export type Note = [beat: number, length: number, pitch: number, velocity: number, ...rest: any[]];
export interface Channel { id?: string; source?: number; inserts?: number[]; gain?: Curve; balance?: Curve; width?: Curve }
export interface Edge { id?: string; from: number; to?: number; pre?: boolean; gain?: Curve; sidechain?: [plugin: number, bus: number] }
export interface PlanPlugin { automation?: Record<string, Automation>; merge?: boolean }
export interface PlanTrack { id?: string; instrument: number; channel?: number; bend?: Curve; notes: Note[] }
export interface Plan {
  tempo: [from: number, to: number | null, bpm: number, end: number, shape: number][];
  meter?: [beat: number, beats: number, unit: number][];
  length: number;
  channels: Channel[];
  master: number;
  edges: Edge[];
  plugins: PlanPlugin[];
  tracks: PlanTrack[];
}

export type Value = number | string | boolean;
/** `module` is a module, its bytes, or the identifier of an effect in the engine. */
export interface Source {
  id?: string;
  module: WebAssembly.Module | BufferSource | string;
  memory?: "shared" | "isolated";
  preset?: string | number;
  params?: Record<string, Value>;
  /** What the plugin keeps in the song (spec §70.5), as CBOR. */
  state?: Uint8Array;
  /** Files that the state names (spec §70.6). */
  files?: SongFile[];
  /** Files of the plugin itself, by their path in `/resources/`. Of a Blob, only the parts come into the memory that the plugin reads. */
  resources?: () => Promise<Map<string, Uint8Array | Blob>>;
}
/** `sha256` is the content, and `body` gets it. It is only called when an instance needs the file, and only what the instance reads comes into the memory.
 *  A file of the user has the `slot` of the plugin that it is from. */
export interface SongFile { name: string; size: number; sha256: string; slot?: string; body(): Promise<Blob> }

export interface Parameter {
  id: number;
  path: string;
  type: "float" | "int" | "bool" | "enum";
  unit?: string | null;
  min: number;
  max: number;
  default: Value;
  scale: { kind: "linear" | "log" | "power"; exponent?: number };
  enum_values: string[];
  automation: string;
  read_only?: boolean;
  hidden?: boolean;
}
export interface AudioBus { id: number; name: string; direction: "input" | "output"; role: string; required?: boolean; default_active?: boolean; supported_layouts: { kind: string; channels: unknown[] }[] }
export interface Descriptor {
  id: string;
  name: string;
  version: string;
  vendor: string;
  homepage?: string | null;
  description?: string | null;
  parameters: Parameter[];
  state_schema?: Record<"song" | "user", { path: string; type: string; description: string; min?: number | null; max?: number | null; values?: string[] | null; required: boolean }[]> | null;
  audio_buses: AudioBus[];
  event_buses: { id: number; direction: "input" | "output" }[];
  factory_presets: { id: number; meta: { name: string } }[];
  io_modes: string[];
  process_modes: string[];
  archive?: boolean;
  state_targets?: ("song" | "user")[];
  file_slots?: { id: string; name: string; description?: string | null; extensions: string[]; max_count: number; max_bytes: number; required: boolean; writable?: boolean | null; terms_url?: string | null }[];
  commands?: { id: string; name: string; description?: string | null; parameters: { name: string; type: string }[]; result: string; timeout_ms: number }[];
  canvases?: { id: string; description: string; parameters: number[]; queues: number[] }[];
  data_exchange_queues?: { id: number; name?: string }[];
  required_host_features?: string[];
}

export interface Status { position: number; finished: boolean; underruns: number; faults: number; faulty: string | null; broken: boolean }
export type Loop = [start: number, end: number] | null;
export type Mode = "offline" | "realtime";

type Call = (...args: number[]) => number;
/** Functions of the engine module, all on numbers. */
export type EngineExports = Record<
  | "engine_alloc" | "engine_free" | "engine_used" | "engine_new" | "engine_check" | "engine_song" | "engine_song_free" | "engine_fits" | "engine_capacity"
  | "engine_length" | "engine_sample" | "engine_beat" | "engine_status" | "engine_meter" | "engine_set_audible" | "engine_set_lead"
  | "engine_start" | "engine_stop" | "engine_pull" | "engine_park" | "engine_parked" | "engine_fade_out" | "engine_faded" | "engine_assume_faded"
  | "engine_prepare" | "engine_swap" | "engine_cut" | "engine_reached" | "engine_work" | "engine_recover" | "engine_store8" | "builtin_describe", Call
> & { __stack_pointer: WebAssembly.Global; __indirect_function_table: WebAssembly.Table };

/** A plugin module on the memory of the engine, or one isolated plugin with its own memory. */
export interface Unit { key: number; module: WebAssembly.Module; memory: WebAssembly.Memory | null; base: number; stack: number; at: number }
export interface Setup {
  modules: { engine: WebAssembly.Module; relay: WebAssembly.Module };
  memory: WebAssembly.Memory;
  stack: number;
  stackSize: number;
  units: Unit[];
}
/** The first message to a worker, and the later ones. */
export interface Begin { setup: Setup; engine: number; worker: number }
/** Another message to a worker: it calls functions of a plugin that reads files, and then ends. */
export interface Calls { setup: Setup; thread: number; key: number; calls: [name: string, ...args: number[]][]; assets: Map<string, Uint8Array | Blob> }
export interface Change { add: Unit[]; remove: number[] }
