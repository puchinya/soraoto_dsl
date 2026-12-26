// Changes what a plugin keeps in the song: its state and the names of its files (spec §70.5).
import type * as A from "../../../engine/compiler/ast.ts";
import { type SlotFiles, type StateMap, writeFiles, writeSlots, writeState } from "../../../engine/compiler/state.ts";
import type { Value } from "../../../engine/host/types.ts";
import type { CatalogEntry } from "../../../engine/compiler/catalog.ts";
import { exactText } from "./settings.ts";
import { type Change, before, indent, insert, refuse, replace } from "./text.ts";

/** The files of the user in the text of a song. They stay out of what is given to others (spec §70.6). */
export const SLOTS = /\bslots\s*\{(?:[^{}"]|"(?:[^"\\]|\\.)*"|\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\})*\}/g;
/** What a plugin keeps in the song. Null is nothing. */
export interface Kept { state: StateMap | null; files: Record<string, string> | null; slots: SlotFiles | null }
/** Each part as a line of the song. */
export function keptText({ state, files, slots }: Kept, pad: string): Record<keyof Kept, string | null> {
  return {
    state: state && `state ${writeState(state, pad)}`, files: files && Object.keys(files).length ? `files ${writeFiles(files, pad)}` : null,
    slots: slots && Object.values(slots).some((f) => Object.keys(f).length) ? `slots ${writeSlots(slots, pad)}` : null,
  };
}
/** A sound or an effect with everything that it sets. */
export function deviceText(name: string, entry: CatalogEntry, values: Record<string, Value>, kept: Kept | undefined, indent = "") {
  const pad = `${indent}  `, type = (path: string) => entry.parameters.find((p) => p.path === path)!, lines = Object.entries(values).map(([path, v]) => `${path}: ${exactText(v, type(path).unit, type(path).type)}`);
  if (kept) lines.push(...Object.values(keptText(kept, pad)).filter((t) => t !== null));
  return `${name}${lines.length ? ` {\n${lines.map((l) => `${pad}${l}\n`).join("")}${indent}}` : ""}`;
}
/** Null takes one of them out. What stays as it is keeps its text. */
export function putKept(source: string, device: A.Component | A.Atom | A.Ref, kept: Kept): Change[] {
  if (device.kind === "ref") return refuse("fragment", device.name);
  const settings = "settings" in device ? device.settings : undefined, pad = `${indent(source, device.from)}  `, texts = keptText(kept, pad), out: Change[] = [], fresh: string[] = [];
  for (const word of ["state", "files", "slots"] as const) {
    const now = settings?.items.find((i) => i.kind === word), text = texts[word];
    if (now && text === null) out.push({ from: before(source, now.from), to: now.to, text: "" });
    else if (now && text !== null && source.slice(now.from, now.to) !== text) out.push(...replace(now, text));
    else if (!now && text !== null) fresh.push(text);
  }
  if (!fresh.length) return out;
  const lines = fresh.map((t) => `\n${pad}${t}`).join(""), last = settings?.items.at(-1);
  if (!settings) return [...out, ...insert(device.to, ` {${lines}\n${pad.slice(2)}}`)];
  const end = source.slice(last?.to ?? settings.from + 1, settings.to - 1);
  return [...out, ...(last && end.includes("\n") ? insert(last.to, lines) : last ? [{ from: last.to, to: settings.to, text: `${lines}\n${pad.slice(2)}}` }] : replace(settings, `{${lines}\n${pad.slice(2)}}`))];
}
