// Edits of one sound or effect in the text of a song: its preset, its values and what its plugin keeps.
import type * as A from "../../../engine/compiler/ast.ts";
import type { CatalogEntry } from "../../../engine/compiler/catalog.ts";
import type { Device, Level } from "../../../engine/compiler/song.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import type { Value } from "../../../engine/host/types.ts";
import { inTurn } from "./check.ts";
import { effectsOf, soundOf } from "./mix.ts";
import { numberText, parameterOf, putParameter } from "./settings.ts";
import { type Kept, deviceText, putKept } from "./state.ts";
import { type Change, indent, replace, textOf } from "./text.ts";
import { type Song, channelOf } from "./tree.ts";

export type DeviceNode = A.Component | A.Atom | A.Ref;
/** One step for the undo of the song. Null takes a setting out. A preset takes out every parameter that `values` does not have. `whole` replaces every setting. */
export interface DeviceEdit { values: Record<string, Value | null>; preset?: string | null; kept?: Kept; whole?: boolean }
/** Where a device is written. */
export interface Written { name: string; entry: CatalogEntry; find(file: Song): DeviceNode | undefined }

/** Without an index it is the sound of the channel, else an effect. */
export const nodeOf = (file: Song, channel: string, index: number | null) => { const c = channelOf(file, channel); return (index === null ? soundOf(c) : effectsOf(c)[index]) as DeviceNode | undefined; };

const plain = (v: Level | undefined, tempo: number): Value | undefined => (typeof v === "object" ? (v.beats.value * 60) / tempo : v);
/** Every value of a device. A length in beats becomes seconds. */
export const valuesOf = (entry: CatalogEntry, device: Device, tempo: number): Record<string, Value> => Object.fromEntries(entry.parameters.map((p) => [p.path, plain(device.values[p.path], tempo) ?? p.default]));

export const putValues = ({ entry, find }: Written, values: Record<string, string | number | null>) => Object.entries(values).map(([path, v]) => (source: string, file: Song): readonly Change[] => {
  const node = find(file)!, q = entry.parameters.find((p) => p.path === path)!, was = node.kind === "ref" ? undefined : parameterOf(node, path).setting;
  return putParameter(source, node, path, v === null || typeof v === "string" ? v : q.type === "int" ? String(Math.round(v)) : numberText(v, q.unit, was && textOf(source, was.value)));
});
export const texts = (values: Record<string, Value | null>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "boolean" ? String(v) : v]));

/** The parameters that the song writes for a device. They would hide the values of another preset. */
const writtenOf = (node: DeviceNode, entry: CatalogEntry) => (node.kind === "ref" ? [] : entry.parameters.filter((p) => parameterOf(node, p.path).setting).map((p) => p.path));

export function editDevice(source: string, at: Written, e: DeviceEdit): Change[] {
  const { find, entry } = at, name = `${at.name}${e.preset ? `.${e.preset}` : ""}`;
  const values = e.preset === undefined || e.whole ? e.values : { ...Object.fromEntries(writtenOf(find(parse(source).file)!, entry).map((path) => [path, null])), ...e.values };
  return inTurn(source, e.whole ? [(s, f) => { const node = find(f)!; return replace(node, deviceText(name, entry, e.values as Record<string, Value>, e.kept, indent(s, node.from))); }] : [
    ...(e.preset === undefined ? [] : [(_: string, f: Song) => { const n = find(f)!; return replace(n.kind === "component" ? n.path : n, name); }]),
    ...putValues(at, texts(values)), ...(e.kept ? [(s: string, f: Song) => putKept(s, find(f)!, e.kept!)] : []),
  ]);
}
