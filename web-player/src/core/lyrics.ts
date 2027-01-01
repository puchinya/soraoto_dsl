// The words of a song as a reader sees them: lines in time, made from what the compiler gave each note (spec §39.8.15).
import type { Song } from "../../../engine/compiler/song.ts";
import { eventsIn, spanOf } from "./timing.ts";

/** Beats from the first sound. */
export interface Span { from: number; to: number }
/** Letters that stand together, with the reading over them. Each note that sings them is one of `parts`. */
export interface Piece { text: string; reading: string | null; /** A blank comes after it. */ space: boolean; parts: Span[] }
/** What one singer has in a line. Tracks that sing the same together share it. */
export interface Voice extends Span { tracks: string[]; pieces: Piece[] }
/** Voices that sound together. `gap` is where the silence before it began, when that is long. */
export interface Row extends Span { voices: Voice[]; gap: number | null }

/** Half a bar of 4/4 or less is a breath, and a bar is an interlude. A line comes in a beat before it is sung. */
const BREATH = 1, PAUSE = 3.9, EARLY = 1, WIDE = 24, TINY = 1e-6;
const KANA = /^[\p{sc=Hiragana}\p{sc=Katakana}ー\p{P}\p{S}\s]*$/u;
/** How wide a text is, in letters like 歌. */
export const widthOf = (text: string) => [...text].reduce((sum, c) => sum + (/[\u0000-\u024f]/.test(c) ? 0.55 : 1), 0);
export const textIn = (v: Voice) => v.pieces.map((p) => p.text + (p.space ? " " : "")).join("").trim();
const wide = (v: Voice) => widthOf(textIn(v)) + (v.tracks.length > 1 ? 2 : 0);

interface Unit extends Span { surface: string; reading: string; space: boolean; ends: boolean }

/** The tracks that sing. */
export const singersOf = (song: Song) => song.tracks.filter((t) => t.events.some((e) => e.lyric)).map((t) => t.name);

/** Cuts what has no phrase marks: at a breath, and where it is too long for one line. */
function lines(units: Unit[]): Unit[][] {
  const out: Unit[][] = [];
  for (const u of units) { const last = out.at(-1)?.at(-1); if (last && u.surface && u.from - last.to > BREATH - TINY) out.push([u]); else if (out.length) out.at(-1)!.push(u); else out.push([u]); }
  const halve = (line: Unit[]): Unit[][] => {
    if (line.reduce((sum, u) => sum + widthOf(u.surface) + (u.space ? 0.5 : 0), 0) <= WIDE) return [line];
    // The longest breath near the middle, or else the end of a word.
    let best = 0, most = -Infinity;
    for (let i = 1; i < line.length; i++) { if (!line[i].surface) continue; const worth = (line[i].from - line[i - 1].to) * 4 + (line[i - 1].space ? 1 : 0) - Math.abs(i / line.length - 0.5) * 3; if (worth > most) { most = worth; best = i; } }
    return best ? [...halve(line.slice(0, best)), ...halve(line.slice(best))] : [line];
  };
  return out.flatMap(halve);
}
/** Units without letters of their own go on with the reading of the one before. */
function pieces(units: Unit[]): Piece[] {
  const out: (Piece & { said: string; own: boolean })[] = [];
  for (const u of units) {
    const last = out.at(-1), part = { from: u.from, to: u.to };
    if (!u.surface && last) { last.parts.push(part); last.said += u.reading; last.own = true; last.space = u.space; } else out.push({ text: u.surface || u.reading, said: u.reading, own: !!u.surface && u.reading !== u.surface, reading: null, space: u.space, parts: [part] });
  }
  // Kana say themselves how they are read.
  return out.map(({ text, said, own, space, parts }) => ({ text, reading: own && said !== text && !KANA.test(text) ? said : null, space, parts }));
}

const known = new WeakMap<Song, Map<string, Row[]>>();
/** The lines of one track, or of all. */
export function rowsOf(song: Song, track: string | null): Row[] {
  let all = known.get(song);
  if (!all) known.set(song, all = new Map());
  const key = track ?? "", had = all.get(key);
  if (had) return had;
  const beat = song.start.value, voices: Voice[] = [];
  for (const name of track === null ? singersOf(song) : [track]) song.sections.forEach((_, i) => {
    // Each voice of a track has words of its own. All notes of a chord sing one word.
    const parts = new Map<number, Map<string, Unit>>();
    for (const e of eventsIn(song, name, i).filter((e) => e.lyric).sort((a, b) => a.start.compare(b.start))) {
      const l = e.lyric!, voice = e.voice, units = parts.get(voice) ?? new Map<string, Unit>(), from = e.start.value - beat, to = from + e.duration.value, u = units.get(l.unit.hex);
      parts.set(voice, units);
      if (u) u.to = Math.max(u.to, to); else units.set(l.unit.hex, { from, to, surface: l.surface, reading: l.reading, space: l.wordAfter, ends: l.phraseEnd });
    }
    for (const found of parts.values()) {
      const units = [...found.values()], phrases: Unit[][] = [[]];
      for (const u of units) { phrases.at(-1)!.push(u); if (u.ends) phrases.push([]); }
      for (const line of units.some((u) => u.ends) ? phrases.filter((p) => p.length) : lines(units)) voices.push({ tracks: [name], pieces: pieces(line), from: line[0].from, to: Math.max(...line.map((u) => u.to)) });
    }
  });
  const rows: Row[] = [];
  for (const v of voices.sort((a, b) => a.from - b.from)) {
    const row = rows.at(-1);
    if (row && v.from < row.to - 0.5) {
      const twin = row.voices.find((x) => Math.abs(x.from - v.from) < 0.5 && textIn(x) === textIn(v));
      if (twin) { if (!twin.tracks.includes(v.tracks[0])) twin.tracks.push(v.tracks[0]); continue; }
      if (!row.voices.some((x) => x.tracks.includes(v.tracks[0]) && x.to <= v.from + TINY)) { row.voices.push(v); row.to = Math.max(row.to, v.to); continue; }
    }
    rows.push({ voices: [v], from: v.from, to: v.to, gap: null });
  }
  let quiet = 0;
  for (const r of rows) { if (r.from - quiet > PAUSE) r.gap = quiet; quiet = Math.max(quiet, r.to); }
  all.set(key, rows);
  return rows;
}
/** When a line takes the place of the one before. It does not while that one is still sung. */
const comes = (rows: readonly Row[], i: number) => Math.min(rows[i].from, Math.max(rows[i].from - EARLY, rows[i - 1]?.to ?? 0));
/** The line at a beat, or -1 before the first one. */
export function rowAt(rows: readonly Row[], beat: number): number {
  let low = 0, high = rows.length;
  while (low < high) { const mid = (low + high) >> 1; if (comes(rows, mid) <= beat + TINY) low = mid + 1; else high = mid; }
  return low - 1;
}
/** How much of a piece has been sung, from 0 to 1. */
export const sungOf = (p: Piece, beat: number) => p.parts.reduce((sum, { from, to }) => sum + Math.min(1, Math.max(0, (beat - from) / Math.max(TINY, to - from))), 0) / p.parts.length;
/** How much of the silence before a line has passed, from 0 to 3. */
export const waited = (rows: readonly Row[], i: number, beat: number) => { const r = rows[i], from = r.gap ?? 0; return Math.min(3, Math.max(0, ((beat - from) / Math.max(TINY, comes(rows, i) - from)) * 3)); };
/** Whether nobody sings for long, so that the next line is waited for. */
export const waits = (rows: readonly Row[], at: number, beat: number) => at < 0 || (rows[at + 1]?.gap != null && beat > rows[at].to + EARLY);
/** The width that a line needs in the strip, where voices stand side by side. */
export const roomOf = (r: Row) => r.voices.slice(0, 2).reduce((sum, v) => sum + wide(v), 0) + (r.voices.length > 1 ? 2 : 0);

// What moves behind the words --------------------------------------------------------------------------------------

export type Mood = "stars" | "waves" | "sparks";
const moods = new WeakMap<Song, Mood[]>();
/** One for each played section: calm where few tracks sound, lively where most of them do. */
export function moodsOf(song: Song): Mood[] {
  let all = moods.get(song);
  if (!all) {
    const counts = song.sections.map((s, i) => { const { from, to } = spanOf(song, s), at = song.start.value; return song.tracks.filter((t) => eventsIn(song, t.name, i).length || t.clips.some((c) => { const a = c.start.value - at; return a < to && a + (c.length?.value ?? Infinity) > from; })).length; }), most = Math.max(1, ...counts);
    moods.set(song, all = counts.every((n) => n === most) ? counts.map(() => "waves") : counts.map((n) => (n / most <= 0.6 ? "stars" : n / most <= 0.85 ? "waves" : "sparks")));
  }
  return all;
}
/** The sung notes, in time. */
export const notesSung = (song: Song, tracks: readonly string[]) => song.tracks.filter((t) => tracks.includes(t.name)).flatMap((t) => t.events.flatMap((e) => (e.lyric && e.pitch !== undefined ? [{ from: e.start.value - song.start.value, to: e.start.value + e.duration.value - song.start.value, pitch: e.pitch }] : []))).sort((a, b) => a.from - b.from);
