// What the compiler knows about instruments and effects. `engine/build-catalog.ts` makes the file of the built-in ones.

import type { License } from "../host/licenses.ts";
import type { Descriptor } from "../host/types.ts";

export interface CatalogParameter {
  /** The number and the scale that a preset file needs. */
  id?: number;
  scale?: { kind: "linear" | "log" | "power"; exponent?: number };
  path: string;
  name?: string;
  type: "float" | "int" | "bool" | "enum";
  min: number;
  max: number;
  unit: string;
  /** Names of an enum, in the order of their numbers. */
  values?: string[];
  default: number | string | boolean;
  automation: "none" | "block" | "sample_accurate";
  readOnly?: boolean;
  hidden?: boolean;
  /** What a change does to the sound, and what each value of an enum means. */
  description?: string;
  values_about?: string[];
}

/** What the author of a preset advises (spec §30.9). `voices` and `playable` are no advice: the plugin cannot do more. */
export interface PresetTraits { family?: string; roles?: string[]; plays?: "lines" | "chords" | "both"; techniques?: string[]; tone?: string[]; genres?: string[]; range?: [string, string]; voices?: number; playable?: [string, string] }

export interface CatalogEntry {
  id: string;
  /** `builtin:…` for an effect inside the engine, else the name of a module. */
  module: string;
  kind: "instrument" | "effect";
  parameters: CatalogParameter[];
  /** Values by path. A value that is not here is the default of the parameter. */
  presets: Record<string, Record<string, number | string | boolean>>;
  /** What each preset is for. */
  presets_about?: Record<string, string>;
  /** What each preset is good for, as far as its author says so. */
  presets_traits?: Record<string, PresetTraits>;
  /** The outputs beside the main one: their audio buses, and what a song calls them. */
  outputs?: { id: number; path: string; name: string }[];
  /** ID of the audio bus that listens to another channel. */
  sidechain?: number;
  /** Whether its phonemes can be moved (spec §31.16). */
  phonemes?: boolean;
  /** Whether it keeps a state in the song. */
  state?: boolean;
  about?: { name: string; version: string; vendor: string; homepage?: string; description?: string };
  /** Words to find it by: what somebody wants who needs it. */
  tags?: string[];
  /** That of the plugin itself, and those of what is in it (spec §24.3). An effect inside the engine has none of its own. */
  licenses?: License[];
  slots?: NonNullable<Descriptor["file_slots"]>;
  commands?: NonNullable<Descriptor["commands"]>;
  canvases?: NonNullable<Descriptor["canvases"]>;
  /** Names of the streams of data. */
  queues?: string[];
  schema?: NonNullable<Descriptor["state_schema"]>;
  /** The texts of the archive of a bundled plugin by path. The others carry their own. */
  texts?: Record<string, string>;
  /** The pictures in it, which only the plugin itself has. */
  pictures?: string[];
  /** Numbers of the ways to play a note that it knows, by the name that a song uses (spec §26.4). */
  articulations?: Record<string, number>;
  /** SHA-256 and size of the file of a bundled plugin, which is a module or a package. */
  file?: { sha256: string; size: number; form?: "soraotoplug" };
}

/** By the name that a song uses. */
export type Catalog = Record<string, CatalogEntry>;

/** The number of a note such as c4 or F#2. */
export function midiOf(note: string): number | undefined {
  const m = /^([a-g])(#|b)?(-?\d)$/i.exec(note), key = m && 12 * (Number(m[3]) + 1) + [9, 11, 0, 2, 4, 5, 7][m[1].toLowerCase().charCodeAt(0) - 97] + (m[2] === "#" ? 1 : m[2] ? -1 : 0);
  return key !== null && key >= 0 && key <= 127 ? key : undefined;
}
/** Reads the meta of a preset and the attributes of its program. What is not there or not right stays away. */
export function traitsOf(p: { instrument?: string | null; style?: string | null; character?: string | null; attributes?: Record<string, string> | null }): PresetTraits | undefined {
  const a = (key: string) => p.attributes?.[`soraoto.${key}`], list = (v: string | null | undefined) => { const all = (v ?? "").split(",").map((s) => s.trim()).filter(Boolean); return all.length ? all : undefined; };
  const range = (v: string | undefined): [string, string] | undefined => { const m = /^([a-g][#b]?-?\d)-([a-g][#b]?-?\d)$/i.exec(v ?? ""), from = m && midiOf(m[1]), to = m && midiOf(m[2]); return m && from != null && to != null && from <= to ? [m[1].toLowerCase(), m[2].toLowerCase()] : undefined; };
  const plays = a("plays"), voices = Number(a("polyphony")), all: PresetTraits = {
    family: p.instrument || undefined, roles: list(a("roles")), plays: plays === "lines" || plays === "chords" || plays === "both" ? plays : undefined, techniques: list(a("techniques")), tone: list(p.character), genres: list(p.style),
    range: range(a("recommended_range")), voices: Number.isInteger(voices) && voices > 0 ? voices : undefined, playable: range(a("playable_range")),
  }, there = Object.entries(all).filter(([, v]) => v !== undefined);
  return there.length ? Object.fromEntries(there) : undefined;
}

/** What a descriptor says about an instrument or effect. `module` is what `buildPlan` names. */
export function catalogEntry(d: any, module: string, presets: CatalogEntry["presets"] = {}, texts?: Record<string, string>): CatalogEntry {
  const parameters = d.parameters.map((p: any): CatalogParameter => ({
    id: p.id, ...(p.scale && p.scale.kind !== "linear" && { scale: p.scale }), path: p.path, name: p.name, type: p.type, min: p.min ?? 0, max: p.max ?? (p.enum_values?.length ?? 2) - 1, unit: p.unit, ...(p.enum_values && { values: p.enum_values }),
    default: p.type === "enum" ? p.enum_values[p.default] ?? p.default : p.type === "bool" ? !!p.default : p.default, automation: p.automation,
    ...(p.read_only && { readOnly: true }), ...(p.hidden && { hidden: true }), ...(p.description && { description: p.description }), ...(p.enum_descriptions && { values_about: p.enum_descriptions }),
  }));
  const told = (d.factory_presets ?? []).flatMap((p: any) => (p.meta?.comment ? [[p.meta.name, p.meta.comment]] : [])), key = d.audio_buses.find((b: any) => b.direction === "input" && b.role === "sidechain");
  const others = d.audio_buses.filter((b: any) => b.direction === "output" && b.role === "aux").map(({ id, path, name }: any) => ({ id, path, name }));
  const programs = new Map<number, any>((d.program_lists ?? []).flatMap((l: any) => l.programs ?? []).map((p: any) => [p.id, p]));
  const traits = (d.factory_presets ?? []).flatMap((p: any) => { const t = p.meta?.name ? traitsOf({ ...p.meta, attributes: programs.get(p.id)?.attributes }) : undefined; return t ? [[p.meta.name, t]] : []; });
  return { id: d.id, module, kind: d.kinds[0], parameters, presets, ...(told.length && { presets_about: Object.fromEntries(told) }), ...(traits.length && { presets_traits: Object.fromEntries(traits) }), ...(others.length && { outputs: others }), ...(key && { sidechain: key.id }), ...(d.renderer?.phonemes && { phonemes: true }), ...(d.state_targets?.includes("song") && { state: true }),
    about: { name: d.name, version: d.version, vendor: d.vendor, ...(d.homepage && { homepage: d.homepage }), ...(d.description && { description: d.description }) },
    ...(d.tags?.length && { tags: d.tags }),
    ...(d.license && { licenses: [d.license, ...(d.third_party ?? [])] }),
    ...(d.file_slots?.length && { slots: d.file_slots.map(({ terms_url: to, ...s }: any) => ({ ...s, ...(/^https:/i.test(to ?? "") && URL.canParse(to) && { terms_url: to }) })) }), ...(d.commands?.length && { commands: d.commands }), ...(d.canvases?.length && { canvases: d.canvases }), ...(d.articulations?.some((a: any) => a.semantic_id) && { articulations: Object.fromEntries(d.articulations.flatMap((a: any) => (a.semantic_id ? [[a.semantic_id, a.id]] : []))) }), ...(d.data_exchange_queues?.length && { queues: d.data_exchange_queues.map((q: any) => q.name) }),
    ...(d.state_schema && { schema: d.state_schema }), ...(texts && Object.keys(texts).length && { texts }),
  };
}
