// Changes what a plugin keeps in the song: its state and the names of its files (spec §70.5).
import type * as A from "../../../engine/compiler/ast.ts";
import { type StateMap, writeFiles, writeState } from "../../../engine/compiler/state.ts";
import { type Change, before, indent, insert, refuse, replace } from "./text.ts";

/** Null takes one of them out. What stays as it is keeps its text. */
export function putKept(source: string, device: A.Component | A.Atom | A.Ref, kept: { state: StateMap | null; files: Record<string, string> | null }): Change[] {
  if (device.kind === "ref") return refuse("fragment", device.name);
  const settings = "settings" in device ? device.settings : undefined, pad = `${indent(source, device.from)}  `, out: Change[] = [], fresh: string[] = [];
  for (const word of ["state", "files"] as const) {
    const now = settings?.items.find((i) => i.kind === word), value = kept[word], text = !value || (word === "files" && !Object.keys(value).length) ? null : `${word} ${word === "state" ? writeState(value as StateMap, pad) : writeFiles(value as Record<string, string>, pad)}`;
    if (now && text === null) out.push({ from: before(source, now.from), to: now.to, text: "" });
    else if (now && source.slice(now.from, now.to) !== text) out.push(...replace(now, text!));
    else if (!now && text !== null) fresh.push(text);
  }
  if (!fresh.length) return out;
  const lines = fresh.map((t) => `\n${pad}${t}`).join(""), last = settings?.items.at(-1);
  if (!settings) return [...out, ...insert(device.to, ` {${lines}\n${pad.slice(2)}}`)];
  const end = source.slice(last?.to ?? settings.from + 1, settings.to - 1);
  return [...out, ...(last && end.includes("\n") ? insert(last.to, lines) : last ? [{ from: last.to, to: settings.to, text: `${lines}\n${pad.slice(2)}}` }] : replace(settings, `{${lines}\n${pad.slice(2)}}`))];
}
