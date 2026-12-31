// What is no mistake of the language in a song and yet may not be meant: bars that are not full, notes that nobody can hear or sing. Changes and refuses nothing.
import { CODES, type Diagnostic } from "../../../engine/compiler/diagnostics.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { soundOf } from "../../../engine/compiler/plan.ts";
import type { Song } from "../../../engine/compiler/song.ts";
import { partIn, sectionsOf } from "../edit/tree.ts";
import { type Row } from "./evaluate/sound.ts";
import { lineOf } from "./evaluate/lines.ts";
import { barsOf, noteName, sectionName } from "./evaluate/places.ts";
import { SONG } from "./song.ts";
import { beatsOf, secondsAt } from "./timing.ts";

/** A pitch needs some waves, and a syllable needs more. */
const SHORT = 0.03, SUNG = 0.08, TINY = 1e-6;
const MUSICAL: readonly string[] = [CODES.short, CODES.overlap];
/** Warnings of the compiler that are about music and not about the text. */
export const musical = (d: Diagnostic) => d.severity === "warning" && MUSICAL.includes(d.code);
const round = (x: number, digits = 2) => +x.toFixed(digits);

/** `modules`: names and texts of the shared modules. The same thing in one track is told once, with how often and where first. */
export function musicOf({ song, diagnostics }: { song: Song; diagnostics: readonly Diagnostic[] }, source: string, modules: readonly (readonly [string, string])[] = []): Row[] {
  const out: Row[] = [], line = lineOf(source, modules), bars = barsOf(song), sections = sectionsOf(parse(source).file);
  const place = (beat: number): { section?: string; bar?: number; beat?: number } => { const at = beat - song.start.value, b = bars.findLast((x) => x.from <= at + TINY); return b ? { ...(b.section >= 0 && { section: sectionName(song, b.section) }), bar: b.bar, beat: round(at - b.from + 1) } : {}; };
  for (const d of diagnostics.filter(musical)) {
    const s = d.file === SONG ? sections.find((x) => x.from <= d.from && d.to <= x.to) : undefined, track = s?.items.find((i) => i.kind === "part" && i.from <= d.from && d.to <= i.to), from = s && song.sections.find((x) => x.name === s.name.text)?.start.value;
    let bar: number | undefined;
    if (s && track?.kind === "part" && track.value.kind === "pattern" && from !== undefined && partIn(s, track.name.text) === track) {
      // Bars of the pattern before this one, when nothing makes them hard to count.
      let n = 0, sure = true;
      for (const i of track.value.items) { if (i.kind === "bar" && i.from <= d.from && d.from < i.to) { bar = sure ? n : undefined; break; } if (i.kind === "bar") n += i.again ?? 1; else if (i.kind === "repeat" || i.kind === "loop" || i.kind === "ref" || i.kind === "at" || i.kind === "voice") sure = false; }
      const first = bars.findIndex((b) => b.from >= from - song.start.value - TINY);
      bar = bar === undefined || first < 0 ? undefined : bars[first + bar]?.bar;
    }
    out.push({ found: d.code === CODES.short ? "bars are not full" : "a pickup overlaps the section before", ...(s && { section: s.name.text }), ...(track?.kind === "part" && { track: track.name.text }), ...(bar !== undefined && { bar }), line: d.line, ...(d.file !== SONG && { file: d.file }), about: d.message });
  }
  for (const t of song.tracks) {
    const notes = t.events.filter((e) => e.pitch !== undefined).sort((a, b) => a.start.value - b.start.value), sings = notes.some((e) => e.lyric), lists: Record<string, { event: (typeof notes)[number]; more: Row }[]> = {}, add = (found: string, event: (typeof notes)[number], more: Row = {}) => (lists[found] ??= []).push({ event, more });
    const sounding = new Map<number, (typeof notes)[number]>(), wordsIn = new Set(notes.flatMap((e) => (e.lyric ? [place(e.start.value).section] : [])));
    let last: (typeof notes)[number] | undefined;
    for (const e of notes) {
      const from = e.start.value, long = secondsAt(song, from - song.start.value + e.duration.value) - secondsAt(song, from - song.start.value), before = sounding.get(e.pitch!);
      if (long < (e.lyric ? SUNG : SHORT) - TINY) add(e.lyric ? "too short to sing" : "note is extremely short", e, { ms: Math.round(1000 * long) });
      if (before && before.voice === e.voice && before.start.value + before.duration.value > from + 0.02) add("the same note sounds already", e);
      // A little overlap ties a sung line together.
      if (sings && last && last.start.value + last.duration.value > from + 0.25) add("sung notes overlap", e);
      if (sings && !e.lyric && wordsIn.has(place(from).section)) add("note without words", e);
      sounding.set(e.pitch!, e); if (!last || from + e.duration.value > last.start.value + last.duration.value) last = e;
    }
    for (const [found, list] of Object.entries(lists)) { const [{ event, more }] = list; out.push({ found, track: t.name, ...place(event.start.value), note: noteName(event.pitch!), line: line(event), ...more, ...(list.length > 1 && { times: list.length }) }); }
    const clips = t.clips.map((c) => { const from = c.start.value, begin = secondsAt(song, Math.max(0, from - song.start.value)), whole = c.warp ? secondsAt(song, from - song.start.value + beatsOf(song, c)) : c.sourceTempo ? secondsAt(song, from - song.start.value + (soundOf(c) * c.sourceTempo.bpm) / 60) : begin + soundOf(c) * c.stretch, cut = c.length ? secondsAt(song, from - song.start.value + c.length.value) : Infinity; return { c, begin, end: Math.min(whole, cut) }; }).sort((a, b) => a.begin - b.begin), over = clips.filter((x, i) => clips.slice(0, i).some((o) => o.end - (o.c.fadeOut?.seconds ?? 0) > x.begin + 0.02));
    if (over.length) { const [{ c }] = over; out.push({ found: "audio clips overlap", track: t.name, ...place(c.start.value), file: c.path, ...(over.length > 1 && { times: over.length }) }); }
  }
  return out;
}
