// Moves between sections and repeats them, for the buttons and the keys.
import type { Song } from "../../../engine/compiler/song.ts";
import { session } from "../core/page.ts";
import type { Loop } from "../core/session.ts";
import { beatAt, lengthOf, placeAt, sectionAt, spanOf } from "../core/timing.ts";
import { t } from "./actions.ts";

export function nextSection(by: 1 | -1) {
  const song = session.state.made?.song;
  if (!song?.sections.length) return;
  const i = sectionAt(song, session.place), at = i < 0 ? 0 : i, { from } = spanOf(song, song.sections[at]);
  // Back goes to the start of this section first.
  const next = by < 0 && session.place > from + 0.5 ? at : Math.max(0, at + by);
  if (next < song.sections.length) void session.seek(spanOf(song, song.sections[next]).from);
}
/** Goes to the start of a bar. Back goes to the start of this bar first. */
export function nextBar(by: 1 | -1) {
  const song = session.state.made?.song;
  if (!song) return;
  const { bar } = placeAt(song, session.place), start = beatAt(song, bar), inside = session.place > start + (session.state.mode === "playing" ? 0.5 : 1e-3), next = by > 0 ? beatAt(song, bar + 1) : inside ? start : beatAt(song, bar - 1);
  if (by < 0 || placeAt(song, lengthOf(song) - 1e-3).bar > bar) void session.seek(next);
}
/** Repeats the section where the song is, or goes on. */
export function repeatSection() {
  const song = session.state.made?.song;
  if (session.state.loop || !song) { void session.setLoop(null); return; }
  const i = Math.max(0, sectionAt(song, session.place)), s = song.sections[i];
  if (s) void session.setLoop({ ...spanOf(song, s), section: i });
}
export function barsText(song: Song, loop: Loop) {
  if (loop.section !== undefined && song.sections[loop.section]) return t("loop.section", { name: song.sections[loop.section].name });
  const a = placeAt(song, loop.from), b = placeAt(song, loop.to - 1e-3);
  return t("loop.bars", { from: a.bar, to: b.bar });
}
