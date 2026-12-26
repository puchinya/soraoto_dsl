// `.soraoto.user`: what the screens of the plugins of a song keep for their user (spec §70.11). It never changes the sound.
import { parseUser } from "../compiler/parser.ts";
import { type StateMap, readRecord, writeState } from "../compiler/state.ts";

/** `place` is like `Vocal.sound` or `Vocal.effects.Delay`. */
export interface Kept { place: string; plugin: string; view?: StateMap; state?: StateMap }

/** Leaves out what cannot be read. */
export function readUser(text: string): Kept[] {
  const { places, report } = parseUser(text), out = new Map<string, Kept>();
  for (const p of places) {
    const view = p.view && readRecord(p.view, report), state = p.state && readRecord(p.state, report);
    out.set(p.name.text, { place: p.name.text, plugin: p.plugin.text, ...(view && { view }), ...(state && { state }) });
  }
  return [...out.values()];
}
export function writeUser(list: readonly Kept[]) {
  const some = (m?: StateMap) => m && Object.keys(m).length > 0;
  return list.filter((k) => some(k.view) || some(k.state)).map(({ place, plugin, view, state }) => `${place}: ${plugin} {\n${some(view) ? `  view ${writeState(view!, "  ")}\n` : ""}${some(state) ? `  state ${writeState(state!, "  ")}\n` : ""}}\n`).join("");
}
/** Follows a new name of a track, a group or a bus. */
export const renamePlace = (list: readonly Kept[], from: string, to: string) => list.map((k) => (k.place.startsWith(`${from}.`) ? { ...k, place: to + k.place.slice(from.length) } : k));
