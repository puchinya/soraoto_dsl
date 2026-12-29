// What the notes of a compiled song say, before anything is rendered. Reports what it finds and judges nothing.
import { parseChord } from "../../../../engine/compiler/chords.ts";
import type { Performance, Song, Track } from "../../../../engine/compiler/song.ts";
import { meterAt } from "../timing.ts";
import { type Asked, type Row, groupsOf } from "./sound.ts";
import { type Bar, type Range, barsOf, noteName, sectionName } from "./places.ts";

export const NOTE_ABOUT = ["notes", "harmony", "melody", "rhythm", "structure"] as const;
export type NoteAbout = (typeof NOTE_ABOUT)[number];
/** Where a source is: `12`, or `riffs.soraoto:3`. */
export type LineOf = (event: Pick<Performance, "sources">) => number | string | undefined;
/** One sounding note with its beats from the first sound. */
interface Note { track: string; at: number; to: number; pitch?: number; drum?: string; event: Performance; bar: Bar }

const round = (x: number, digits = 2) => +x.toFixed(digits), TINY = 1e-6;
const wrap = (n: number) => ((n % 12) + 12) % 12;
export function notesOf(song: Song, range: Range, tracks?: readonly string[]): Note[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to), out: Note[] = [];
  if (!bars.length) return out;
  const from = bars[0].from, to = bars.at(-1)!.to;
  for (const track of song.tracks) {
    if (tracks && !tracks.includes(track.name)) continue;
    let k = 0;
    for (const event of track.events) {
      const at = event.start.value - song.start.value;
      if (at < from - TINY || at >= to - TINY) continue;
      while (k + 1 < bars.length && at >= bars[k + 1].from - TINY) k++;
      while (k > 0 && at < bars[k].from - TINY) k--;
      out.push({ track: track.name, at, to: at + event.duration.value, pitch: event.pitch, drum: event.drum, event, bar: bars[k] });
    }
  }
  return out;
}
const place = (n: Note) => ({ bar: n.bar.bar, beat: round(n.at - n.bar.from + 1) });
const keyAt = (song: Song, beat: number) => song.keys.findLast((k) => k.at.value - song.start.value <= beat + TINY)?.key;
const chordAt = (song: Song, beat: number) => song.chords.findLast((c) => c.at.value - song.start.value <= beat + TINY && c.at.value - song.start.value + c.duration.value > beat + TINY);
const KEYS = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
/** The pitch classes of a chord. The symbol of a transposed one names its root and what was written: `D (C +2)`. */
export function tonesOf(symbol: string, key: ReturnType<typeof keyAt>): number | null {
  const moved = /^\S+ \((.*) ([+-]\d+)\)$/.exec(symbol), by = moved ? Number(moved[2]) : 0, chord = parseChord(moved ? moved[1] : symbol, moved && key ? { ...key, tonic: wrap(key.tonic - by) } : key);
  if (!chord || typeof chord === "string") return null;
  let mask = 1 << wrap(chord.bass + by);
  for (let i = 0; i < 12; i++) if (chord.mask >> i & 1) mask |= 1 << wrap(i + by);
  return mask;
}
/** On a beat of the bar that the meter stresses. */
const strong = (song: Song, n: Note) => { const m = meterAt(song, n.at), one = 4 / m.denominator, beat = (n.at - n.bar.from) / one; return Math.abs(beat - Math.round(beat)) < 0.02 && (m.numerator % 3 === 0 && m.numerator > 3 ? Math.round(beat) % 3 === 0 : m.numerator === 4 ? Math.round(beat) % 2 === 0 : Math.round(beat) === 0); };

const spread = (pitches: number[]) => (pitches.length ? `${noteName(Math.min(...pitches))}..${noteName(Math.max(...pitches))}` : "");
function atOnce(list: Note[]) {
  const points = list.flatMap((n) => [[n.at, 1], [Math.max(n.at, n.to - TINY), -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, most = 0;
  for (const [, d] of points) most = Math.max(most, now += d);
  return most;
}
const emptyBars = (bars: Bar[], list: Note[]) => { const full = new Set(list.map((n) => n.bar.bar)); return bars.filter((b) => !full.has(b.bar)).length; };
function counts(list: Note[], bars: Bar[]): Row {
  const pitches = list.flatMap((n) => (n.pitch === undefined ? [] : [n.pitch])), loud = list.map((n) => n.event.velocity);
  if (!list.length) return { notes: 0 };
  return { notes: list.length, per_bar: round(list.length / bars.length, 1), ...(pitches.length && { range: spread(pitches) }), at_once: atOnce(list), velocity: `${round(Math.min(...loud))}..${round(Math.max(...loud))}`, empty_bars: emptyBars(bars, list) };
}

/** The highest line, and whether other notes sounded with it. */
function lineOf(list: Note[]) {
  const sorted = list.filter((n) => n.pitch !== undefined).sort((a, b) => a.at - b.at || b.pitch! - a.pitch!), line: Note[] = [];
  let chords = false;
  for (const n of sorted) {
    const last = line.at(-1);
    if (last && n.at < last.at + TINY) { chords = true; continue; }
    if (last && n.at < last.to - 0.1 && n.pitch! < last.pitch!) { chords = true; continue; }
    line.push(n);
  }
  return { line, chords };
}
function melody(list: Note[], bars: Bar[], line: LineOf): Row | null {
  const { line: m, chords } = lineOf(list);
  if (!m.length) return null;
  const jumps = m.slice(1).flatMap((n, i) => (n.at - m[i].to < 2 ? [{ n, by: n.pitch! - m[i].pitch! }] : [])), big = jumps.filter((j) => Math.abs(j.by) > 7), most = jumps.reduce<(typeof jumps)[0] | null>((a, j) => (!a || Math.abs(j.by) > Math.abs(a.by) ? j : a), null);
  let same = 1, long = 1, phrase = 0, since = m[0].at, rest = 0;
  for (let i = 1; i < m.length; i++) {
    same = m[i].pitch === m[i - 1].pitch ? same + 1 : 1; long = Math.max(long, same);
    const gap = m[i].at - m[i - 1].to;
    if (gap >= 0.25) { phrase = Math.max(phrase, m[i - 1].to - since); since = m[i].at; rest += gap; }
  }
  phrase = Math.max(phrase, m.at(-1)!.to - since);
  const steps = jumps.filter((j) => j.by && Math.abs(j.by) <= 2).length;
  return {
    range: spread(m.map((n) => n.pitch!)), semitones: Math.max(...m.map((n) => n.pitch!)) - Math.min(...m.map((n) => n.pitch!)), ...(jumps.length && { steps_percent: Math.round(100 * steps / jumps.length) }), leaps_over_a_fifth: big.length,
    ...(most && Math.abs(most.by) > 7 && { largest_leap: { semitones: most.by, ...place(most.n), line: line(most.n.event) } }), same_note_in_a_row: long, longest_without_rest_beats: round(phrase), rest_percent: Math.round(100 * rest / Math.max(TINY, m.at(-1)!.to - m[0].at)), empty_bars: emptyBars(bars, list),
    ...(chords && { highest_line_of_chords: true }),
  };
}

const LOW = /^(Kick|BassDrum)/;
function rhythm(list: Note[], others: Note[], bars: Bar[]): Row | null {
  if (!list.length) return null;
  const on = { beat: 0, eighth: 0, sixteenth: 0, triplet: 0, other: 0 };
  let off = 0, starts = 0;
  const seen = new Set<string>(), at = (n: Note) => n.at - n.bar.from;
  for (const n of list) {
    const key = n.at.toFixed(4);
    if (seen.has(key)) continue;
    seen.add(key); starts++;
    const x = at(n), near = (grid: number) => Math.abs(x / grid - Math.round(x / grid)) * grid;
    if (near(1) < 0.03) on.beat++; else if (near(0.5) < 0.03) on.eighth++; else if (near(0.25) < 0.03) on.sixteenth++; else if (near(1 / 3) < 0.03) on.triplet++; else on.other++;
    off += Math.min(near(0.25), near(1 / 3));
  }
  const percent = (n: number) => Math.round(100 * n / starts), out: Row = { starts_per_bar: round(starts / bars.length, 1), on_the_beat_percent: percent(on.beat), offbeat_eighths_percent: percent(on.eighth), sixteenths_percent: percent(on.sixteenth) };
  if (on.triplet) out.triplets_percent = percent(on.triplet);
  if (on.other) out.off_the_grid_percent = percent(on.other);
  if (off / starts > 0.002) out.mean_distance_from_grid_beats = round(off / starts, 3);
  // Kick and bass: how many of the low notes begin with a kick.
  const kicks = new Set(others.filter((n) => n.drum && LOW.test(n.drum)).map((n) => n.at.toFixed(2))), pitches = list.flatMap((n) => (n.pitch === undefined ? [] : [n.pitch]));
  if (kicks.size && pitches.length && pitches.reduce((a, b) => a + b, 0) / pitches.length < 50) out.with_the_kick_percent = percent([...seen].filter((k) => kicks.has(Number(k).toFixed(2))).length);
  return out;
}

/** Notes outside of the key or the chord, and semitones between two tracks. The strong and long ones come first with `worst`. */
export function harmony(song: Song, range: Range, line: LineOf, only?: string): { rows: Row[]; missing: string[] } {
  const list = notesOf(song, range).filter((n) => n.pitch !== undefined && song.tracks.find((t) => t.name === n.track)), rows: { row: Row; n: number }[] = [], missing: string[] = [];
  if (!song.keys.length) missing.push("no key is written, so nothing was compared with it");
  if (!song.chords.length) missing.push("no chords are written, so nothing was compared with them");
  const chords = new Map<string, number | null>(), beats = (n: Note) => round(n.to - n.at);
  const tones = (n: Note) => { const c = chordAt(song, n.at); if (!c) return null; const key = keyAt(song, n.at), id = `${c.symbol} ${key?.tonic} ${key?.mask}`; if (!chords.has(id)) chords.set(id, tonesOf(c.symbol, key)); const mask = chords.get(id)!; return mask === null ? null : { symbol: c.symbol, mask }; };
  const weight = (n: Note) => Math.min(4, n.to - n.at) * (strong(song, n) ? 2 : 1);
  for (const n of list) {
    if (only && n.track !== only) continue;
    const key = keyAt(song, n.at), chord = tones(n), pitch = wrap(Math.round(n.pitch!)), base = () => ({ ...place(n), track: n.track, note: noteName(n.pitch!), beats: beats(n), ...(strong(song, n) && { strong_beat: true }), line: line(n.event) });
    const outside = key && key.mask !== 0xfff && !(key.mask >> wrap(pitch - key.tonic) & 1), alien = chord && !(chord.mask >> pitch & 1);
    if (outside && (!chord || alien)) rows.push({ row: { found: "not in the key", ...base(), key: `${KEYS[key.tonic]}.${key.name}`, ...(chord && { chord: chord.symbol }) }, n: weight(n) * 2 });
    // Short notes between the beats pass by.
    else if (alien && (strong(song, n) || n.to - n.at >= 1)) rows.push({ row: { found: "not in the chord", ...base(), chord: chord.symbol }, n: weight(n) });
  }
  const sorted = [...list].sort((a, b) => a.at - b.at);
  for (let i = 0; i < sorted.length; i++) for (let k = i + 1; k < sorted.length && sorted[k].at < sorted[i].to - TINY; k++) {
    const a = sorted[i], b = sorted[k], apart = Math.abs(Math.round(a.pitch!) - Math.round(b.pitch!)), long = Math.min(a.to, b.to) - b.at;
    if (a.track === b.track || long < 0.25 || ![1, 11, 13].includes(apart) || (only && a.track !== only && b.track !== only)) continue;
    const chord = tones(b);
    if (chord && chord.mask >> wrap(Math.round(a.pitch!)) & 1 && chord.mask >> wrap(Math.round(b.pitch!)) & 1) continue;
    rows.push({ row: { found: "a semitone apart", ...place(b), notes: `${a.track} ${noteName(a.pitch!)} + ${b.track} ${noteName(b.pitch!)}`, beats: round(long), ...(strong(song, b) && { strong_beat: true }), lines: [line(a.event), line(b.event)] }, n: Math.min(4, long) * (strong(song, b) ? 3 : 1.5) });
  }
  return { rows: rows.map((r) => ({ ...r.row, "\0": r.n })), missing };
}

/** How alike the played sections are, by their notes, by their rhythm and by who plays. */
function structure(song: Song, range: Range): Row[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to), list = notesOf(song, range), out: Row[] = [];
  const parts = [...new Set(bars.map((b) => b.section))].filter((s) => s >= 0).map((s) => {
    const own = bars.filter((b) => b.section === s), notes = list.filter((n) => n.bar.section === s), at = (n: Note) => (n.at - own[0].from).toFixed(3);
    return { name: sectionName(song, s), bars: own, notes, tracks: new Set(notes.map((n) => n.track)), exact: new Set(notes.map((n) => `${n.track} ${at(n)} ${n.pitch ?? n.drum}`)), beats: new Set(notes.map((n) => `${n.track} ${at(n)}`)) };
  });
  const alike = (a: Set<string>, b: Set<string>) => { let both = 0; for (const x of a) if (b.has(x)) both++; const all = a.size + b.size - both; return all ? Math.round(100 * both / all) : 100; };
  for (const [i, p] of parts.entries()) {
    const same = parts.slice(0, i).map((q) => ({ q, notes: alike(p.exact, q.exact) })).sort((a, b) => b.notes - a.notes)[0];
    out.push({ section: p.name, bars: `${p.bars[0].bar}-${p.bars.at(-1)!.bar}`, tracks: p.tracks.size, notes_per_bar: round(p.notes.length / p.bars.length, 1), mean_velocity: round(p.notes.reduce((s, n) => s + n.event.velocity, 0) / Math.max(1, p.notes.length)), ...(same && { most_like: same.q.name, same_notes_percent: same.notes, same_rhythm_percent: alike(p.beats, same.q.beats), same_tracks_percent: alike(p.tracks, same.q.tracks) }) });
  }
  return out;
}

const badness: Partial<Record<NoteAbout, (r: Row) => number>> = { notes: (r) => Number(r.per_bar ?? 0), melody: (r) => Number(r.semitones), rhythm: (r) => Number(r.off_the_grid_percent ?? 0), structure: (r) => Number(r.same_notes_percent ?? -1), harmony: (r) => Number(r["\0"]) };
/** Rows about the notes, the most remarkable first when `worst` is asked for. */
export function readNumbers(song: Song, { about, range, channel, by, compare }: Omit<Asked, "about"> & { about: NoteAbout }, line: LineOf, worst = false): { rows: Row[]; missing?: string[] } {
  const names = song.tracks.map((t) => t.name), playing = song.tracks.filter((t) => t.events.length).map((t) => t.name);
  let rows: Row[], missing: string[] | undefined;
  if (about === "harmony") { const h = harmony(song, range, line, channel); rows = h.rows; if (h.missing.length) missing = h.missing; }
  else if (about === "structure") rows = structure(song, range);
  else {
    const of = (name: string, r: Range): Row | null => {
      const bars = barsOf(song).filter((b) => b.bar >= r.from && b.bar <= r.to), list = notesOf(song, r, [name]);
      return about === "notes" ? counts(list, bars) : about === "melody" ? melody(list, bars, line) : rhythm(list, notesOf(song, r), bars);
    };
    rows = (channel ? [channel] : playing).filter((n) => names.includes(n)).flatMap((track) => groupsOf(song, by === "channel" ? "whole" : by, range, track, []).flatMap((g): Row[] => {
      const own = of(track, g.range), other = compare && of(track, compare);
      if (!own) return [];
      if (!compare) return [{ track, ...g.label, ...own }];
      return [{ track, ...g.label, ...(other ? Object.fromEntries(Object.entries(own).flatMap(([k, v]) => (typeof v === "number" ? [[k, round(v - Number(other[k] ?? 0))]] : JSON.stringify(v) === JSON.stringify(other[k]) ? [] : [[k, v]]))) : { compared_is_empty: true }) }];
    }));
  }
  if (worst) rows = [...rows].sort((a, b) => badness[about]!(b) - badness[about]!(a));
  return { rows: rows.map(({ "\0": _, ...r }) => r), ...(missing && { missing }) };
}

/** What sounds in each bar, one line for each track: `1 c4:1 v0.8` is beat, pitch, length in beats and velocity. */
export function readNotes(song: Song, range: Range, line: LineOf, tracks?: readonly string[]): Row[] {
  const out: Row[] = [], all = Map.groupBy(notesOf(song, range, tracks), (n) => n.bar.bar), shown: Track[] = song.tracks.filter((t) => !tracks || tracks.includes(t.name));
  for (const b of barsOf(song)) {
    if (b.bar < range.from || b.bar > range.to) continue;
    const key = keyAt(song, b.from), chords = song.chords.filter((c) => { const at = c.at.value - song.start.value; return at < b.to - TINY && at + c.duration.value > b.from + TINY; }).map((c) => { const at = c.at.value - song.start.value; return at > b.from + TINY ? `${round(at - b.from + 1)} ${c.symbol}` : c.symbol; });
    out.push({ bar: b.bar, section: sectionName(song, b.section), ...(key && { key: `${KEYS[key.tonic]}.${key.name}` }), ...(chords.length && { chords: chords.join(" | ") }) });
    for (const t of shown) {
      const list = (all.get(b.bar) ?? []).filter((n) => n.track === t.name).sort((x, y) => x.at - y.at || (x.pitch ?? 0) - (y.pitch ?? 0));
      // A full bar of drums is longer than one answer should be, so a long line goes on in the next row.
      for (let i = 0; i < list.length; i += 16) {
        const part = list.slice(i, i + 16), at = [...new Set(part.map((n) => line(n.event)).filter((l) => l !== undefined))];
        out.push({ bar: b.bar, track: t.name, notes: part.map((n) => `${round(n.at - b.from + 1, 3)} ${n.pitch === undefined ? n.drum : `${noteName(n.pitch)}:${round(n.to - n.at, 3)}`} v${round(n.event.velocity)}${n.event.lyric ? ` "${n.event.lyric.surface}"` : ""}`).join(", "), ...(at.length && { lines: at.slice(0, 6) }) });
      }
      for (const c of t.clips) { const at = c.start.value - song.start.value; if (at >= b.from - TINY && at < b.to - TINY) out.push({ bar: b.bar, track: t.name, clip: c.path.slice(0, 120), beat: round(at - b.from + 1), ...(c.length && { beats: round(c.length.value) }) }); }
    }
  }
  return out;
}
