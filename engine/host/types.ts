// What the host, the engine and the callers exchange. engine/README.md describes the plan.
import type { License } from "./licenses.ts";
import type { Other } from "./others.ts";

/** `[beat, value, shape]`. Shapes: 0 step, 1 linear, 2 ease in, 3 ease out, 4 ease in and out. */
export type Key = [beat: number, value: number | string, shape: number];
/** A constant or its keys. */
export type Curve = number | string | Key[];
export interface Automation {
  curves: Curve[];
  /** Wave, beats of a period, amount, and whether the amount is a share of the value. */
  lfo?: [wave: number, beats: number, amount: number, relative: boolean];
}
/** What a note sings: group, place in it, notes of it, flags of spec §29.6, surface, reading and language. */
export type Words = [group: number, index: number, count: number, flags: number, surface: string, reading: string, language: string];
/** Start and length in beats, key, velocity, channel, articulation, `[offset, id, value]` of expressions, the words or null, and the seconds that each phoneme moves. The engine itself does not get the last two items when they are not there. */
export type Note = [beat: number, length: number, pitch: number, velocity: number, ...rest: any[]];
export interface Channel { id?: string; source?: number; inserts?: number[]; gain?: Curve; balance?: Curve; width?: Curve }
export interface Edge { id?: string; from: number; /** Another output bus of the instrument of `from`, which goes past the channel. */ output?: number; to?: number; pre?: boolean; gain?: Curve; sidechain?: [plugin: number, bus: number] }
export interface PlanPlugin { automation?: Record<string, Automation>; merge?: boolean; /** The output buses beside the main one that edges take, in ascending order. */ outputs?: number[] }
export interface PlanTrack { id?: string; /** Missing for a track that has only clips. */ instrument?: number; channel?: number; bend?: Curve; notes: Note[] }
/** Channel, number of the file, beat, beats after which it is cut or null, the part of the file in seconds, decibels, backwards, a loop
 *  with its times, passes (0 without end) and crossfade, and the fades: seconds and shape (0 linear, 1 equal power, 2 ease in, 3 ease out). */
export type PlanClip = [channel: number, audio: number, at: number, length: number | null, from: number, to: number, gain: number, reverse: boolean, loop: [from: number, to: number, count: number, crossfade: number] | null, fadeIn: [seconds: number, shape: number] | null, fadeOut: [seconds: number, shape: number] | null];
export interface Plan {
  tempo: [from: number, to: number | null, bpm: number, end: number, shape: number][];
  meter?: [beat: number, beats: number, unit: number][];
  length: number;
  channels: Channel[];
  master: number;
  edges: Edge[];
  plugins: PlanPlugin[];
  tracks: PlanTrack[];
  clips?: PlanClip[];
  /** Channels that `render` also gives one by one: 0 before the inserts, 1 before the fader, 2 behind it. */
  /** `at`: 0 before the effects, 1 before the fader, 2 behind it, 3 behind the plugin `insert` of the channel. */
  taps?: { from: number; at: number; insert?: number; gain: Curve }[];
}

export type Value = number | string | boolean;
/** `module` is a module, its bytes, or the identifier of an effect in the engine. */
/** A file that a sound server gets from where it is published (spec §70.2). `file` has the whole text of the terms in the archive. */
export interface Download { name: string; title: string; description?: string | null; url: string; size: number; sha256: string; entry?: string | null; terms: { title: string; file: string; url: string }[]; credits: string[]; unavailable?: string | null }
/** A renderer that is not in the package: `port` opens a way to it, which speaks as `renderer.worker.ts` does (spec §71.7). */
export interface FarRenderer { id: string; /** Those whose sound is better, so that it is used where it is there already. */ also?: string[]; port(): Promise<MessagePort> }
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
  /** The renderer of the package (spec §31.16). It runs with the rights of the page, so only the caller can decide that it may.
   *  `id` names its content, and `files` are those of `/renderer/` and `/resources/` by their path in the package. */
  renderer?: { id: string; files: ReadonlyMap<string, Blob> } | FarRenderer;
  /** Its sound does not come from phrases. The caller gives it with `Song.pour` while the song plays (spec §71.7). */
  live?: boolean;
}

/** What a renderer gets (spec §31.16). Times are samples from the start of the phrase. */
export interface RenderNote {
  start: number; end: number; pitch: number; velocity: number;
  lyric?: { surface: string; reading: string; language: string; index: number; count: number; word_after: boolean; phrase_start: boolean; phrase_end: boolean };
  /** How far phonemes begin from where the renderer would put them. */
  phonemes: { index: number; offset: number }[];
  /** Expressions of spec §29.6 by their number. */
  curves: { expression: number; points: [at: number, value: number][] }[];
}
export interface RenderRequest { sample_rate: number; length: number; notes: RenderNote[]; parameters: { id: number; control_hz: number; values: number[] }[]; state: unknown; timeline: RenderTimeline | null; /** The output buses beside the main one that sound for themselves. */ outputs: number[] }
/** Tempo in quarter notes a minute, meters by sample, and where the phrase lies, in quarter notes from the first bar. */
export interface RenderTimeline { tempo: { control_hz: number; values: number[] }; meters: { at: number; numerator: number; denominator: number }[]; position: { beat: number; bar_beat: number } | null }
/** Where a phoneme sounds, and where it would without an offset. `note` is that of the request, and `index` counts in the note. */
export interface Phoneme { note: number; index: number; phoneme: string; start: number; end: number; base_start: number; base_end: number; /** The renderer could not read the words of the note, and `phoneme` is what they are. */ unread?: true }
/** One or two channels, whose first `lead` samples sound before the phrase starts. */
export interface Rendered { audio: Float32Array<ArrayBuffer>[]; lead: number; phonemes?: Phoneme[]; outputs?: Other[] }
/** A phrase for the screen. Times are beats of the plan. `notes` says where each note begins, and which offsets it was asked for with. */
export interface SungPhrase {
  track: string; state: "ready" | "waiting" | "failed"; from: number; to: number;
  notes: { beat: number; pitch: number; offsets: number[] }[];
  phonemes: { note: number; index: number; phoneme: string; start: number; end: number; baseStart: number; baseEnd: number; /** Nothing follows it, so its end can move. */ last: boolean; /** Words that the voice could not read, in place of a phoneme. The note is silent. */ unread?: true }[];
  /** The loudest sample of each part of the sound, from the beat `at` on, `every` seconds long. */
  peaks: { at: number; every: number; values: Float32Array } | null;
}
/** How far the phrases of a song are. `waiting`: the song begins when those near it are there. `late`: one is missing where the song plays now. `share` is that of the phrase in work. */
export interface Rendering { waiting: boolean; total: number; ready: number; share: number; late: boolean; /** Seconds until a song that waits probably begins. */ left: number | null; /** Seconds of sound that the slowest renderer makes in one second. */ speed: number | null; failed: { id: string; plugin: string; reason: string; stopped: boolean }[] }
/** A decoded audio file for the clips of a plan, at the rate of the engine. `id` names the samples, so the same ones are read once.
 *  `body` has 32-bit floats in the pieces of `pcm.ts`. */
export interface AudioFile { id: string; channels: 1 | 2; frames: number; body(): Promise<Blob> }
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
export interface AudioBus { id: number; name: string; /** The name of an output with the role aux in a song. */ path?: string | null; direction: "input" | "output"; role: string; required?: boolean; default_active?: boolean; supported_layouts: { kind: string; channels: unknown[] }[] }
export interface Descriptor {
  id: string;
  name: string;
  version: string;
  vendor: string;
  homepage?: string | null;
  description?: string | null;
  license: License;
  third_party: License[];
  /** The same input makes the same bits each time (spec §60.3). */
  deterministic_dsp?: boolean;
  parameters: Parameter[];
  state_schema?: Record<"song" | "user", { path: string; type: string; description: string; min?: number | null; max?: number | null; values?: string[] | null; required: boolean }[]> | null;
  audio_buses: AudioBus[];
  event_buses: { id: number; direction: "input" | "output"; dialects?: string[] }[];
  renderer?: { bus_id: number; outputs?: { bus_id: number; rendered_id: number }[] | null; parameters: number[]; control_hz: number; timeout_ms: number; timeline?: "none" | "tempo" | "position" | null; repeatable?: boolean | null; phonemes?: boolean | null } | null;
  factory_presets: { id: number; meta: { name: string } }[];
  io_modes: string[];
  process_modes: string[];
  archive?: boolean;
  state_targets?: ("song" | "user")[];
  file_slots?: { id: string; name: string; description?: string | null; extensions: string[]; max_count: number; max_bytes: number; required: boolean; writable?: boolean | null; terms_url?: string | null; downloads?: Download[] | null }[];
  commands?: { id: string; name: string; description?: string | null; parameters: { name: string; type: string }[]; result: string; timeout_ms: number }[];
  canvases?: { id: string; description: string; parameters: number[]; queues: number[] }[];
  data_exchange_queues?: { id: number; name?: string }[];
  required_host_features?: string[];
}

export interface Status { position: number; finished: boolean; underruns: number; faults: number; faulty: string | null; broken: boolean; rendering: Rendering | null }
export type Loop = [start: number, end: number] | null;
export type Mode = "offline" | "realtime";

type Call = (...args: number[]) => number;
/** Functions of the engine module, all on numbers. */
export type EngineExports = Record<
  | "engine_alloc" | "engine_free" | "engine_used" | "engine_new" | "engine_check" | "engine_song" | "engine_song_free" | "engine_song_sound" | "engine_fits" | "engine_capacity"
  | "engine_song_sample" | "engine_song_beat" | "engine_song_rendered" | "engine_parts" | "engine_parts_free" | "engine_rendered" | "engine_heard"
  | "engine_length" | "engine_sample" | "engine_beat" | "engine_status" | "engine_meter" | "engine_look" | "engine_kept" | "engine_set_audible" | "engine_set_lead"
  | "engine_start" | "engine_stop" | "engine_pull" | "engine_tap" | "engine_park" | "engine_parked" | "engine_fade_out" | "engine_faded" | "engine_assume_faded"
  | "engine_prepare" | "engine_swap" | "engine_cut" | "engine_reached" | "engine_work" | "engine_step" | "engine_available" | "engine_recover" | "engine_store8" | "builtin_describe", Call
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
