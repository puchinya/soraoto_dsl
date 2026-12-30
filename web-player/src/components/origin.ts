// Notes that a clip takes from a definition, a loop or a shared module: where to change them.
import { parse } from "../../../engine/compiler/parser.ts";
import { library, session, studio } from "../core/page.ts";
import { definitions } from "../edit/definitions.ts";
import { ownBar, writeOut } from "../edit/structure.ts";
import { type Entry, useDesk } from "../stores/desk.ts";
import { t, useActions } from "./actions.ts";

/** What the keys do in the open editor of notes. */
export interface Hands { /** Takes a key of its own, and says so. */ key?(e: KeyboardEvent): boolean; /** The same with Ctrl or ⌘. */ mod?(e: KeyboardEvent): boolean; chosen(): number; copy(): void; cut(): void; paste(): boolean; all(): void; twice(): void; erase(): void; clear(): boolean; /** A key of a connected keyboard. Its strength is 0 when it goes up. */ play(pitch: number, strength: number): void }
export const hands: { now: Hands | null } = { now: null };

export function useOrigin() {
  const desk = useDesk(), actions = useActions();
  const where = (voice?: string) => ({ section: desk.section, track: desk.channel, bars: desk.barsOf(desk.section), ...(voice && { voice }) });
  /** Opens a definition of the song, or the shared module that has it. */
  async function openDefinition(name: string) {
    if (definitions(desk.file).all.some((d) => d.name === name)) { desk.definition = name; desk.view = "definitions"; return; }
    const row = library.shelf.modules.find((m) => !m.gone && studio.used().has(m.name) && definitions(parse(studio.textOfModule(m.name) ?? "").file).all.some((d) => d.name === name));
    if (row) await actions.openModule(row.id);
  }
  const inModule = (name: string) => !definitions(desk.file).all.some((d) => d.name === name);
  function entries(bar: number, fragment: string | undefined, voice?: string): Entry[] {
    return [
      ...(fragment ? [{ label: t(inModule(fragment) ? "origin.openModule" : "origin.open", { name: fragment }), icon: (inModule(fragment) ? "module" : "definitions") as Entry["icon"], run: () => void openDefinition(fragment) }] : []),
      { label: t("origin.own", { n: bar + 1 }), icon: "clip", run: () => void desk.edit((s, f) => ownBar(s, f, where(voice), bar), { key: "said.ownBar", values: { n: bar + 1 } }) },
      { label: t("origin.write"), icon: "notes", run: () => void desk.edit((s, f) => writeOut(s, f, where(voice)), { key: "said.writtenOut" }) },
    ];
  }
  /** After an edit that could not be done because the notes come from somewhere else. */
  function offer(at: { x: number; y: number }, bar: number, fragment: string | undefined, voice?: string) {
    const { key, values } = session.state.status;
    if (key !== "refused.fragment" && key !== "refused.copied") return;
    desk.menu = { ...at, items: entries(bar, fragment ?? (values?.detail ? String(values.detail) : undefined), voice) };
  }
  return { where, entries, offer, openDefinition };
}
