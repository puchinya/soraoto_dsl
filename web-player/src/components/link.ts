// What the cursor of the source points at, on the screen.
import type { File, Span } from "../../../engine/compiler/ast.ts";
import { channelsOf, nameOf, sectionsOf, walk } from "../edit/tree.ts";
import type { Tab } from "../stores/desk.ts";

export interface Pointed { section?: string; channel?: string; tab?: Tab; span?: Span }
export function pointedAt(file: File, at: number): Pointed | null {
  const inside = (s: Span) => s.from <= at && at <= s.to, section = sectionsOf(file).find(inside);
  if (section) {
    const item = section.items.find(inside), name = section.name.text;
    if (!item || item.kind === "bad" || item.kind === "let") return { section: name };
    if (item.kind === "harmony") return { section: name, tab: "chords" };
    if (item.kind === "automation") return { section: name, ...(item.target.text.includes(".") && { channel: item.target.text.split(".")[0] }), tab: "automation" };
    if (item.kind === "words") return { section: name, channel: item.target.text.split(".")[0], tab: "clip" };
    let span: Span | undefined;
    walk(item, (n) => { if ((n.kind === "note" || n.kind === "cells" || n.kind === "free_note") && inside(n)) span = { from: n.from, to: n.to }; });
    return { section: name, channel: item.name.text, tab: "notes", ...(span && { span }) };
  }
  // The innermost channel: a track in a group.
  const channel = channelsOf(file).findLast(inside);
  return channel ? { channel: nameOf(channel), tab: "sound" } : null;
}
