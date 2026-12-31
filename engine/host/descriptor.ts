// What a plugin says about itself, and the settings that an instance begins with.
import { Float, decode } from "./cbor.ts";
import { othersOf } from "./others.ts";
import type { AudioBus, Descriptor, Parameter, Value } from "./types.ts";

/** Frames of a block. */
export const FRAMES = 128;

/** Descriptor of a plugin module. */
export function descriptorOf(module: WebAssembly.Module): Descriptor {
  const [section] = WebAssembly.Module.customSections(module, "soraoto.plugin.v1");
  if (!section) throw new TypeError("not a plugin module: no soraoto.plugin.v1 section");
  return decode(new Uint8Array(section));
}

/** What `deterministic_dsp` of a `render` asks of a plugin (spec §60.3), and of its renderer (spec §31.16). */
export const sameEachTime = (d: Pick<Descriptor, "deterministic_dsp" | "renderer">) => !!d.deterministic_dsp && d.renderer?.repeatable !== false;

export interface Range { id: number; p: Parameter; min: number; max: number; scale: Parameter["scale"] }
export function parameter(d: Descriptor, path: string): Range {
  const p = d.parameters.find((p) => p.path === path);
  if (!p) throw new RangeError(`${d.name} has no parameter ${path}`);
  const [min, max] = p.type === "bool" ? [0, 1] : p.type === "enum" ? [0, p.enum_values.length - 1] : [p.min, p.max];
  const scale = p.type === "float" ? p.scale : { kind: "linear" as const };
  return { id: p.id, p, min, max, scale };
}

/** A written value as a number. */
export const numeric = ({ p }: Range, value: Value) => (typeof value === "string" ? p.enum_values.indexOf(value) : Number(value));

export function normalize(q: Range, value: Value) {
  const { min, max, scale } = q, v = Math.min(max, Math.max(min, numeric(q, value)));
  if (max === min) return 0;
  if (scale.kind === "log") return Math.log(v / min) / Math.log(max / min);
  if (scale.kind === "power") return ((v - min) / (max - min)) ** (1 / scale.exponent!);
  return (v - min) / (max - min);
}

export const bus = (d: Descriptor, direction: string, role: string) => d.audio_buses.find((b) => b.direction === direction && b.role === role);
export const stereo = (b: AudioBus) => b.supported_layouts.find((l) => l.kind === "speakers" && l.channels.length === 2);
/** Back to a value as a song writes it. */
export function denormalize(d: Descriptor, path: string, n: number): Value {
  const { min, max, scale, p } = parameter(d, path), v = scale.kind === "log" ? min * (max / min) ** n : min + (scale.kind === "power" ? n ** scale.exponent! : n) * (max - min), step = Math.min(max, min + Math.floor(n * (max - min + 1)));
  return p.type === "bool" ? n >= 0.5 : p.type === "enum" ? p.enum_values[step] : p.type === "int" ? step : v;
}
export const normalizedOf = (d: Descriptor, path: string, value: Value) => normalize(parameter(d, path), value);
/** The buses that an instance has without a song. */
export const usualBuses = (d: Descriptor) => d.audio_buses.filter((b) => b.required || b.default_active).map((b) => ({ bus_id: b.id, layout: stereo(b) ?? b.supported_layouts[0], presentation_latency_samples: 0 }));

/** The words that a bus understands, if it can. */
export const vocal = (d: Descriptor) => !!d.event_buses.find((b) => b.direction === "input")?.dialects?.includes("soraoto-vocal-v1");
/** Throws when the renderer of a descriptor cannot be used, or when a package has none for it (spec §31.16). `far`: it is not in the package. */
export function checkRenderer(d: Descriptor, files: Pick<ReadonlyMap<string, unknown>, "has"> | "far" | undefined) {
  const others = othersOf(d);
  if (others.length > 32 || others.some((b, i) => !/^[a-z][a-z0-9_]*$/.test(b.path ?? "") || b.path === "main" || b.default_active || b.required || others.findIndex((o) => o.path === b.path) !== i)) throw new TypeError(`the outputs of ${d.name} are not described well`);
  const r = d.renderer, buses = d.audio_buses.filter((b) => b.role === "rendered"), whole = (v: unknown, most: number) => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= most;
  if (!r) {
    if (buses.length) throw new TypeError(`${d.name} has a rendered bus without a renderer`);
    if (files === "far" || files?.has("renderer/main.js")) throw new TypeError(`${d.name} has a renderer that its descriptor does not name`);
    return;
  }
  if (files !== "far" && !files?.has("renderer/main.js")) throw new TypeError(`${d.name} needs a renderer, and there is no renderer/main.js`);
  const known = Array.isArray(r.parameters) && r.parameters.every((id) => d.parameters.some((p) => p.id === id));
  const pairs = r.outputs ?? [], same = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x)) && new Set(a).size === a.length;
  if (!Array.isArray(pairs) || !same(buses.map((b) => b.id), [r.bus_id, ...pairs.map((p) => p.rendered_id)]) || !same(others.map((b) => b.id), pairs.map((p) => p.bus_id)) || buses.some((b) => b.direction !== "input") || !known || !whole(r.control_hz, 1000) || !whole(r.timeout_ms, 600_000) || ![undefined, null, "none", "tempo", "position"].includes(r.timeline) || ![undefined, null, true, false].includes(r.phonemes)) throw new TypeError(`the renderer of ${d.name} is not described well`);
}

/** `PluginConfigV1` of an instance that sounds. */
export function configuration(d: Descriptor, buses: object[], state: Uint8Array | undefined, files: readonly { name: string; size: number; slot?: string }[], { sampleRate, mode, events, points, text = 0 }: { sampleRate: number; mode: string; events: number; points: number; text?: number }) {
  return {
    abi: 1, sample_rate: new Float(sampleRate), sample_format: "f32", max_frames: FRAMES, process_mode: mode,
    io_mode: ["advanced", "simple", "offline"].find((m) => d.io_modes.includes(m)), automation_state: "read",
    host_info: { id: "net.puchinya.soraotodsl.engine", name: "soraoto engine", vendor: "soraotoDSL", version: "0.1.0" },
    host_capabilities: [], control_quantum_samples: 32,
    role: "processor", state_bytes: state?.length ?? 0, files: files.map(({ name, size, slot }) => ({ name, size, ...(slot && { slot }) })), spare_bytes: 0,
    active_audio_buses: buses,
    active_event_buses: d.event_buses.filter((b) => b.direction === "input").map((b) => ({ bus_id: b.id, dialect: b.dialects?.includes("soraoto-vocal-v1") ? "soraoto-vocal-v1" : "soraoto-note-v1" })),
    data_exchange_queues: [],
    capacities: { input_events: events, output_events: 0, input_parameter_points: points, output_parameter_points: 0, modulation_buffers: 0, host_requests: 0, asset_requests: 0, asset_completions: 0, data_exchange_packets: 0, input_blob_bytes: text, output_blob_bytes: 0 },
  };
}

