// What a voice says at each note: the phonemes that its renderer names, and where they sound (spec §31.16). Nothing here is heard or guessed.
import type { SungPhrase } from "../../../../engine/host/types.ts";
import type { Performance, Song } from "../../../../engine/compiler/song.ts";
import { secondsAt } from "../timing.ts";
import { type Range, noteName } from "./places.ts";
import { type LineOf, notesOf, place } from "./score.ts";
import type { Row } from "./sound.ts";

/** A phrase as a render keeps it. */
export type Said = Pick<SungPhrase, "track" | "notes" | "phonemes">;
/** Milliseconds from the begin of the note. `base`: where it would be without `phoneme_offsets`. */
export interface Part { name: string; from: number; to: number; base: [number, number] }
export interface NoteSaid { bar: number; beat: number; note: string; track: string; words?: string; reading?: string; event: Performance; parts: Part[]; /** The voice could not read the words, so the note is silent. */ unread: boolean; /** Why there are no phonemes. */ none?: string }

/** Smaller differences are no more than the rounding of a renderer. */
const MOVES = 5;

/** What of a made song a render keeps. */
export const saidIn = (phrases: readonly SungPhrase[]): Said[] => phrases.filter((p) => p.state === "ready").map(({ track, notes, phonemes }) => ({ track, notes, phonemes }));
/** Words that no voice could read, each once. */
export const unreadIn = (phrases: readonly Pick<SungPhrase, "phonemes">[]): string[] => [...new Set(phrases.flatMap((p) => p.phonemes.filter((x) => x.unread).map((x) => x.phoneme)))];

export function said(song: Song, range: Range, tracks: readonly string[], phrases: readonly Said[]): NoteSaid[] {
  const notes = new Map<string, { phrase: Said; index: number; beat: number; pitch: number }[]>(), slot = (track: string, beat: number) => `${track} ${Math.round(beat * 1000)}`;
  for (const phrase of phrases) phrase.notes.forEach(({ beat, pitch }, index) => { const key = slot(phrase.track, beat), list = notes.get(key); if (list) list.push({ phrase, index, beat, pitch }); else notes.set(key, [{ phrase, index, beat, pitch }]); });
  return notesOf(song, range, tracks).filter((n) => n.pitch !== undefined).sort((a, b) => a.at - b.at).map((n): NoteSaid => {
    // A beat may be rounded to the one beside it.
    const near = [-0.001, 0, 0.001].flatMap((by) => notes.get(slot(n.track, n.at + by)) ?? []).sort((a, b) => Math.abs(a.pitch - n.pitch!) - Math.abs(b.pitch - n.pitch!))[0], { lyric } = n.event, zero = secondsAt(song, n.at), ms = (beat: number) => Math.round((secondsAt(song, beat) - zero) * 1000);
    const own = near?.phrase.phonemes.filter((p) => p.note === near.index) ?? [], unread = own.some((p) => p.unread);
    const parts = unread ? [] : own.map((p): Part => ({ name: p.phoneme, from: ms(p.start), to: ms(p.end), base: [ms(p.baseStart), ms(p.baseEnd)] }));
    return {
      ...place(n), note: noteName(n.pitch!), track: n.track, ...(lyric && !lyric.index && { words: lyric.surface, reading: lyric.reading }), event: n.event, parts, unread,
      ...(!parts.length && { none: unread ? "not read, silent" : !near ? "not rendered" : lyric?.index ? "goes on from the note before" : "none" }),
    };
  });
}

const moved = (p: Part) => p.from !== p.base[0] || p.to !== p.base[1];
/** `w -35..0, a 0..480`. What `phoneme_offsets` moved has its own place behind it: `w -60..0 [-35..0]`. */
const spelled = (n: NoteSaid) => n.none ?? n.parts.map((p) => `${p.name} ${p.from}..${p.to}${moved(p) ? ` [${p.base[0]}..${p.base[1]}]` : ""}`).join(", ");
const where = (n: NoteSaid, line: LineOf): Row => ({ bar: n.bar, beat: n.beat, note: n.note, ...(n.words !== undefined && { words: n.words }), ...(n.reading !== undefined && n.reading !== n.words && { reading: n.reading }), line: line(n.event) });

export const HOW = "Each phoneme with its begin..end in ms from the begin of the note, named as the instrument names it. In brackets: without phoneme_offsets.";
export const SAID_COLUMNS = ["bar", "beat", "note", "words", "reading", "line", "phonemes"] as const;
export const saidRows = (notes: readonly NoteSaid[], line: LineOf) => notes.map((n) => [n.bar, n.beat, n.note, n.words ?? "", n.reading ?? "", line(n.event) ?? "", spelled(n)]);
/** How many there are, before the places that stand out. */
export const allSaid = (notes: readonly NoteSaid[]): Row => ({ notes: notes.length, with_phonemes: notes.filter((n) => n.parts.length).length, not_read: notes.filter((n) => n.unread).length, moved: notes.filter((n) => n.parts.some(moved)).length });
/** What was not read, then what was moved, in the order of the song. */
export const saidFindings = (notes: readonly NoteSaid[], line: LineOf): Row[] => [
  ...notes.filter((n) => n.unread).map((n) => ({ found: "not read, silent", ...where(n, line) })),
  ...notes.filter((n) => n.parts.some(moved)).map((n) => ({ found: "moved by phoneme_offsets", ...where(n, line), phonemes: spelled(n) })),
];

/** The same notes in two renders: first those that say something else, then those whose phonemes begin or end elsewhere. */
export function saidCompared(before: readonly NoteSaid[], after: readonly NoteSaid[], line: LineOf): Row & { rows: Row[] } {
  const key = (n: NoteSaid) => `${n.track} ${n.bar} ${n.beat} ${n.note}`, old = new Map(before.map((n) => [key(n), n])), other: Row[] = [], shifted: { by: number; row: Row }[] = [];
  let only = 0;
  for (const n of after) {
    const was = old.get(key(n));
    if (!was) { only++; continue; }
    old.delete(key(n));
    const row = { ...where(n, line), phonemes: [spelled(was), spelled(n)] };
    if (was.none !== n.none || was.parts.map((p) => p.name).join(" ") !== n.parts.map((p) => p.name).join(" ")) { other.push({ changed: "phonemes", ...row }); continue; }
    const by = Math.max(0, ...n.parts.flatMap((p, i) => [Math.abs(p.from - was.parts[i].from), Math.abs(p.to - was.parts[i].to)]));
    if (by >= MOVES) shifted.push({ by, row: { changed: "places", by_ms: by, ...row } });
  }
  return { notes: after.length, other_phonemes: other.length, other_places: shifted.length, ...(old.size && { only_before: old.size }), ...(only && { only_after: only }), rows: [...other, ...shifted.sort((a, b) => b.by - a.by).map((s) => s.row)] };
}
