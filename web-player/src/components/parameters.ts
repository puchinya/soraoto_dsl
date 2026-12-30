// The words and the scales of parameters.
import type { CatalogParameter } from "../../../engine/compiler/catalog.ts";
import type { Channel as Mixed, Device } from "../../../engine/compiler/song.ts";
import { FAMILIES } from "../../../engine/compiler/performance.ts";
import type { Catalog } from "../../../engine/compiler/index.ts";
import { i18n } from "../i18n/index.ts";
import type { useDesk } from "../stores/desk.ts";
import { t } from "./actions.ts";

/** `name` is what the plugin itself calls it. */
export const paramLabel = (path: string, name?: string) => { const band = /^band(\d)_(\w+)$/.exec(path), key = band ? `band.${band[2]}` : `parameters.${path}`; return i18n.global.te(key) ? `${band ? `${band[1]} ` : ""}${t(key)}` : name && name !== path ? name : path.replaceAll("_", " ").replaceAll(".", " "); };
export const valueLabel = (value: string) => (i18n.global.te(`parameterValues.${value}`) ? t(`parameterValues.${value}`) : value.replaceAll("_", " "));
/** A name of the language as a word, such as `voice_leading`. */
export const wordFor = (group: "arguments" | "options" | "attributes", name: string) => (i18n.global.te(`${group}.${name}`) ? t(`${group}.${name}`) : name.replaceAll("_", " "));
/** A value for the eye. */
export const human = (v: number, unit: string) => (unit === "seconds" ? (v < 1 ? `${+(v * 1000).toFixed(v < 0.01 ? 1 : 0)} ms` : `${v.toFixed(2)} s`) : unit === "hz" ? (v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : v < 10 ? `${+v.toFixed(2)} Hz` : `${Math.round(v)} Hz`) : unit === "db" ? `${v.toFixed(1)} dB` : unit === "percent" ? `${Math.round(v)}%` : unit === "cent" ? `${v > 0 ? "+" : ""}${v.toFixed(0)} cent` : unit === "semitone" ? `${v > 0 ? "+" : ""}${+v.toFixed(2)} st` : unit === "int" ? String(Math.round(v)) : v.toFixed(2));
export interface Scale { min: number; max: number; unit: string }
/** Between 0 and 1, so that each step sounds as large as the last one. */
export function scaleOf({ min, max, unit }: Scale) {
  const low = unit === "hz" && min <= 0 ? 20 : min, log = low > 0 && max / low > 20, cubic = unit === "seconds" && !log, span = max - low;
  return {
    to: (v: number) => Math.max(0, Math.min(1, log ? Math.log(Math.max(v, low) / low) / Math.log(max / low) : cubic ? Math.cbrt((v - low) / span) : (v - low) / span)),
    back: (x: number) => (log ? low * (max / low) ** x : low + (cubic ? x ** 3 : x) * span),
  };
}
export const NOTE_LENGTHS = ["1/32", "1/16t", "1/16", "1/16d", "1/8t", "1/8", "1/8d", "1/4t", "1/4", "1/4d", "1/2", "1/1"];

/** Something of a channel that can change with the time. `fixed` is a value for what has nothing in between. */
export interface Movable { path: string; label: string; value: number; scale: Scale; fixed?: string }
export function movables(c: Mixed, family: string | undefined, drums: boolean, shared: boolean, catalog: Catalog): Movable[] {
  if (c.kind === "master") return [];
  const out: Movable[] = [], norm = { min: 0, max: 1, unit: "norm" }, at = (path: string, label: string, value: number, scale: Scale = norm, fixed?: string) => out.push({ path: `${c.name}.${path}`, label, value, scale, ...(fixed && { fixed }) });
  if (!shared) {
    at("gain", t("mixer.volume"), c.gain, { min: -30, max: 12, unit: "db" });
    at("pan", t("mixer.pan"), c.pan, { min: -1, max: 1, unit: "pan" });
    at("balance", t("mixer.balance"), c.balance ?? 0, { min: -1, max: 1, unit: "pan" });
    at("width", t("mixer.width"), c.width ?? 1, { min: 0, max: 2, unit: "width" });
    at("mute", t("mixer.muteWord"), 0, norm, "true");
  }
  if (family && !drums) {
    at("dynamics", t("notes.strength"), 0.65);
    for (const p of ["sustain", "sostenuto", "una_corda"]) at(p, paramLabel(p), 0);
    for (const [k, kind] of Object.entries(FAMILIES[family as keyof typeof FAMILIES]?.controls ?? {})) if (!k.includes("*")) at(k, paramLabel(k), 0.5, norm, kind === "norm" ? undefined : Array.isArray(kind) ? kind[0] : '""');
  }
  if (shared) return out;
  for (const s of c.sends) at(`send.${s.to}`, `${t("route.send")} › ${s.to}`, s.gain, { min: -60, max: 6, unit: "db" });
  const more = (label: string, where: string, d: Device) => { for (const q of catalog[d.name]?.parameters ?? []) if (moves(q)) at(`${where}.${q.path}`, `${label} › ${paramLabel(q.path, q.name)}`, typeof d.values[q.path] === "number" ? d.values[q.path] as number : Number(q.default), { min: q.min, max: q.max, unit: q.unit }); };
  if (c.sound) more(t("mixer.instrument"), "sound", c.sound);
  for (const e of c.effects) more(e.name, `effects.${e.name}`, e);
  return out;
}
/** What can move of the channel that is chosen. */
export function movablesOf(desk: ReturnType<typeof useDesk>, catalog: Catalog): Movable[] {
  const track = desk.song?.tracks.find((x) => x.name === desk.channel), c = desk.song?.channels.find((x) => x.name === desk.channel) ?? (track && desk.song?.channels.find((x) => x.name === track.channel));
  return c ? movables({ ...c, name: desk.channel }, track?.family, desk.laned.get(desk.channel) ?? false, !!track?.shared, catalog) : [];
}
const moves = (q: CatalogParameter) => q.type === "float" && !!q.automation && q.automation !== "none";
