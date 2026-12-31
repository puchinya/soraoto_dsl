// Changes settings: `name: value` in tracks, sections, components and the song itself.
import type * as A from "../../../engine/compiler/ast.ts";
import { type Change, append, before, insert, refuse, replace, strike } from "./text.ts";
import { type Automation, type Channel, type Song, chain, songSetting } from "./tree.ts";

export type Blocks = Channel | A.Section;
type Item = A.Setting | Automation | Extract<A.MixItem, { kind: "humanize" | "apply" }>;
const nameIn = (i: { kind: string }) => { const x = i as Item; return x.kind === "setting" ? x.name.text : x.kind === "automation" ? x.target.text : x.kind === "humanize" || x.kind === "apply" ? x.kind : undefined; };
/** The item of a block with a name: `gain`, `apply`, `humanize`, or `Lead.gain` in a section. */
export const itemOf = (block: Blocks, name: string) => (block.items as { kind: string }[]).find((i) => nameIn(i) === name) as Item | undefined;

const UNITS: Record<string, string> = { hz: "hz", db: "db", seconds: "s", cent: "cent", semitone: "st" };
const digits = (v: number) => String(+(Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2)));
/** A number as the song writes it. It keeps the unit of `now`, like `ms` or `khz`. */
export function numberText(value: number, unit: string | undefined, now?: string): string {
  const m = /^[+-]?[\d._]+([a-z%]*)$/i.exec(now ?? "");
  if (m && (m[1] || !UNITS[unit ?? ""])) { const scale = { ms: 1000, khz: 1 / 1000 }[m[1]] ?? 1; return digits(value * scale) + m[1]; }
  if (unit === "seconds" && Math.abs(value) < 1) return `${digits(value * 1000)}ms`;
  return digits(value) + (UNITS[unit ?? ""] ?? "");
}

/** A value of a parameter as the song writes it, without losing any of it. */
export const exactText = (value: number | string | boolean, unit: string | undefined, type: string) => (typeof value !== "number" ? String(value) : type === "int" ? String(Math.round(value)) : (Math.abs(value) < 1e-6 ? "0" : String(+value.toPrecision(7)).replace(/^(-?)(\d)(?:\.(\d+))?e-(\d+)$/, (_, s, a, b = "", n) => `${s}0.${"0".repeat(n - 1)}${a}${b}`)) + (UNITS[unit ?? ""] ?? ""));

/** Sets `name: text` in a block, or takes it out when the text is null. */
export function putItem(source: string, block: Blocks, name: string, text: string | null): Change[] {
  const i = itemOf(block, name);
  if (text === null) return i ? strike(source, i) : [];
  if (!i) return append(source, block, `${name}: ${text}`);
  return "value" in i && i.value.kind !== "curve" ? replace(i.value, text) : replace(i, `${name}: ${text}`);
}
export function putSong(source: string, file: Song, name: string, text: string | null): Change[] {
  const i = songSetting(file, name);
  if (text === null) return i ? strike(source, i) : [];
  if (i) return replace(i.value, text);
  const last = file.items.findLast((x) => x.kind === "song_setting"), first = file.items[0];
  return last ? insert(last.to, `\n${name}: ${text}`) : insert(first?.from ?? source.length, `${name}: ${text}\n${first ? "\n" : ""}`);
}
/** What sets the tempo or the meter of a section: its own value, the one of the section it begins with, or the one of the song. */
export function heldBy(file: Song, section: string | undefined, name: "tempo" | "meter"): { value: A.Span & { kind: string }; section?: string } | undefined {
  for (const s of section === undefined ? [] : chain(file, section)) { const i = itemOf(s, name); if (i && "value" in i) return { value: i.value, section: s.name.text }; }
  const own = songSetting(file, name);
  return own && { value: own.value };
}
/** Changes the tempo or the meter where the one that plays in a section is written. */
export function putHeld(source: string, file: Song, section: string | undefined, name: "tempo" | "meter", text: string): Change[] {
  const held = heldBy(file, section, name);
  return held?.section === undefined ? putSong(source, file, name, text) : replace(held.value, text);
}
/** A setting inside braces, or its removal. Braces without a setting go, too, when `whole` says what they belong to. */
export function putIn(source: string, settings: A.Settings | NonNullable<A.Clip["settings"]>, name: string, text: string | null, whole?: A.Span): Change[] {
  const list = settings.items, s = (list as readonly (typeof list)[number][]).find((i): i is A.Setting<A.Warp> => i.kind === "setting" && i.name.text === name);
  if (text !== null) {
    if (s) return replace(s.value, text);
    const end = list.at(-1), line = end && source.slice(settings.from, end.from).includes("\n") ? `\n${/^[ \t]*/.exec(source.slice(source.lastIndexOf("\n", end.from) + 1))![0]}` : "  ";
    return end ? insert(end.to, `${line}${name}: ${text}`) : replace(settings, `{ ${name}: ${text} }`);
  }
  if (!s) return [];
  if (list.length > 1) return s === list[0] ? [{ from: s.from, to: list[1].from, text: "" }] : [{ from: before(source, s.from), to: s.to, text: "" }];
  return whole && whole.from < settings.from && whole.to === settings.to ? [{ from: before(source, settings.from), to: settings.to, text: "" }] : whole ? strike(source, whole) : replace(settings, "{ }");
}
/** A setting in a block like `humanize { … }`, which may not be there yet. */
export function putBlock(source: string, block: Blocks, word: "humanize", name: string, text: string | null): Change[] {
  const b = itemOf(block, word) as Extract<A.MixItem, { kind: "humanize" }> | undefined;
  if (!b) return text === null ? [] : append(source, block, `${word} { ${name}: ${text} }`);
  return text === null && b.settings.items.length === 1 && b.settings.items[0].kind === "setting" && b.settings.items[0].name.text === name ? strike(source, b) : putIn(source, b.settings, name, text);
}

/** Where a parameter of a sound or an effect is written. Some have a second way to write them. */
export function parameterOf(device: A.Component | A.Atom, path: string): { settings?: A.Settings; setting?: A.Setting; mode?: true } {
  const settings = "settings" in device ? device.settings : undefined, find = (list: A.Settings | undefined, n: string) => list?.items.find((i): i is A.Setting => i.kind === "setting" && i.name.text === n);
  const parts = path.split("."), pass = /^feedback_(high|low)_pass$/.exec(path);
  let at = settings, setting = find(at, path);
  if (!setting && parts.length > 1) for (const [n, part] of parts.entries()) {
    setting = find(at, part);
    if (n < parts.length - 1) { if (setting?.value.kind !== "settings") { setting = undefined; break; } at = setting.value; }
  }
  if (!setting && pass) { const f = find(settings, "feedback_filter"); if (f?.value.kind === "settings") { setting = find(f.value, path.slice(9)); if (setting) at = f.value; } }
  if (!setting && path === "ping_pong") { const mode = find(settings, "mode"); if (mode) return { settings, setting: mode, mode: true }; }
  return { ...((setting ? at : settings) && { settings: (setting ? at : settings)! }), ...(setting && { setting }) };
}
export function putParameter(source: string, device: A.Component | A.Atom | A.Ref, path: string, text: string | null): Change[] {
  if (device.kind === "ref") return refuse("fragment", device.name);
  const { settings, setting, mode } = parameterOf(device, path);
  if (setting && text !== null) return replace(setting.value, mode ? (text === "true" ? "ping_pong" : "stereo") : text);
  if (setting && settings) return putIn(source, settings, setting.name.text, null, settings === (device as A.Component).settings ? device : undefined);
  if (text === null) return [];
  return settings ? putIn(source, settings, path, text) : insert(device.to, ` { ${path}: ${text} }`);
}
