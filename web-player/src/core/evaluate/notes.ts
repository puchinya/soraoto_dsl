// What the notes of a compiled song say, before anything is rendered. Reports what it finds and judges nothing.
import type { Song, Track } from "../../../../engine/compiler/song.ts";
import { heardOf } from "../timing.ts";
import { arrangement } from "./arrangement.ts";
import { MANNER, linesIn, motifs, phrases, tension } from "./phrases.ts";
import { beside, largest } from "./compare.ts";
import { type Bar, type Range, barsOf, noteName, sectionName } from "./places.ts";
import { KEYS, type LineOf, type Note, TINY, chordsOf, highestOf, keyAt, notesOf, place, round, spread, strong, wrap } from "./score.ts";
import { type Asked, type Row, groupsOf } from "./sound.ts";

export const NOTE_ABOUT = ["notes", "harmony", "melody", "rhythm", "structure", "phrases", "motifs", "tension", "arrangement"] as const;
export type NoteAbout = (typeof NOTE_ABOUT)[number];
/** The topics that can tell the difference to other bars. */
export const COMPARED: ReadonlySet<string> = new Set(["notes", "melody", "rhythm"]);
function atOnce(list: Note[]) {
  const points = list.flatMap((n) => [[n.at, 1], [Math.max(n.at, n.to - TINY), -1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let now = 0, most = 0;
  for (const [, d] of points) most = Math.max(most, now += d);
  return most;
}
const emptyBars = (bars: Bar[], list: Note[]) => { const full = new Set(list.map((n) => n.bar.bar)); return bars.filter((b) => !full.has(b.bar)).length; };
/** `1-3, 6`. */
const listBars = (bars: number[]) => { const out: string[] = []; for (let i = 0; i < bars.length; i++) { const from = bars[i]; while (bars[i + 1] === bars[i] + 1) i++; out.push(from === bars[i] ? `${from}` : `${from}-${bars[i]}`); } return out.length > 8 ? `${out.slice(0, 8).join(", ")}, …` : out.join(", "); };
function counts(list: Note[], bars: Bar[]): Row {
  const pitches = list.flatMap((n) => (n.pitch === undefined ? [] : [n.pitch])), loud = list.map((n) => n.event.velocity);
  if (!list.length) return { notes: 0 };
  return { notes: list.length, per_bar: round(list.length / bars.length, 1), ...(pitches.length && { range: spread(pitches) }), at_once: atOnce(list), velocity: `${round(Math.min(...loud))}..${round(Math.max(...loud))}`, empty_bars: emptyBars(bars, list) };
}

function melody(list: Note[], bars: Bar[], line: LineOf): Row | null {
  const { line: m, chords } = highestOf(list);
  if (!m.length) return null;
  const jumps = m.slice(1).flatMap((n, i) => (n.at - m[i].to < 2 ? [{ n, by: n.pitch! - m[i].pitch! }] : [])), big = jumps.filter((j) => Math.abs(j.by) > 7), most = jumps.reduce<(typeof jumps)[0] | null>((a, j) => (!a || Math.abs(j.by) > Math.abs(a.by) ? j : a), null);
  let same = 1, long = 1, phrase = 0, since = m[0].at, rest = 0;
  for (let i = 1; i < m.length; i++) {
    same = m[i].pitch === m[i - 1].pitch ? same + 1 : 1; long = Math.max(long, same);
    const gap = m[i].at - m[i - 1].to;
    if (gap >= 0.25) { phrase = Math.max(phrase, m[i - 1].to - since); since = m[i].at; rest += gap; }
  }
  phrase = Math.max(phrase, m.at(-1)!.to - since);
  const steps = jumps.filter((j) => j.by && Math.abs(j.by) <= 2).length, pitches = m.map((n) => n.pitch!), top = m.reduce((a, n) => (n.pitch! > a.pitch! ? n : a)), longest = m.reduce((a, n) => (n.to - n.at > a.to - a.at + TINY ? n : a)), high = Math.max(...pitches) - (Math.max(...pitches) - Math.min(...pitches)) / 4;
  const lengths = [...Map.groupBy(m, (n) => round(n.to - n.at))].sort((a, b) => b[1].length - a[1].length).slice(0, 3).map(([l, x]) => `${l}: ${Math.round(100 * x.length / m.length)} %`);
  /** Bars where notes of a kind sound for half of the time or longer. */
  const full = (is: (n: Note) => boolean) => listBars(bars.filter((b) => m.reduce((t, n) => t + (is(n) ? Math.max(0, Math.min(n.to, b.to) - Math.max(n.at, b.from)) : 0), 0) >= (b.to - b.from) / 2 - TINY).map((b) => b.bar)), highs = high < Math.max(...pitches) - 2 ? full((n) => n.pitch! >= high) : "", longs = full((n) => n.to - n.at >= 2 - TINY);
  return {
    range: spread(m.map((n) => n.pitch!)), semitones: Math.max(...m.map((n) => n.pitch!)) - Math.min(...m.map((n) => n.pitch!)), ...(jumps.length && { steps_percent: Math.round(100 * steps / jumps.length) }), leaps_over_a_fifth: big.length,
    ...(most && Math.abs(most.by) > 7 && { largest_leap: { semitones: most.by, ...place(most.n), line: line(most.n.event) } }), same_note_in_a_row: long, longest_without_rest_beats: round(phrase), rest_percent: Math.round(100 * rest / Math.max(TINY, m.at(-1)!.to - m[0].at)), empty_bars: emptyBars(bars, list),
    notes_per_bar: round(m.length / bars.length, 1), mean_note: noteName(pitches.reduce((a, b) => a + b, 0) / m.length), highest: { note: noteName(top.pitch!), ...place(top) }, longest: { beats: round(longest.to - longest.at), ...place(longest) }, lengths_in_beats: lengths.join(", "), ...(highs && { high_notes_fill_bars: highs }), ...(longs && { long_notes_fill_bars: longs }),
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
  const beats = (n: Note) => round(n.to - n.at), chord = chordsOf(song), tones = (n: Note) => chord(n.at);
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

/** The played sections: how full, high and strong each is, what changes from the one before, and which earlier one it is most like. */
function structure(song: Song, range: Range): Row[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to), list = notesOf(song, range), out: Row[] = [];
  const parts = [...new Set(bars.map((b) => b.section))].filter((s) => s >= 0).map((s) => {
    const own = bars.filter((b) => b.section === s), notes = list.filter((n) => n.bar.section === s), at = (n: Note) => (n.at - own[0].from).toFixed(3);
    return { name: sectionName(song, s), bars: own, notes, tracks: new Set(notes.map((n) => n.track)), exact: new Set(notes.map((n) => `${n.track} ${at(n)} ${n.pitch ?? n.drum}`)), beats: new Set(notes.map((n) => `${n.track} ${at(n)}`)) };
  });
  const alike = (a: Set<string>, b: Set<string>) => { let both = 0; for (const x of a) if (b.has(x)) both++; const all = a.size + b.size - both; return all ? Math.round(100 * both / all) : 100; };
  const facts = parts.map((p) => { const pitches = p.notes.flatMap((n) => (n.pitch === undefined ? [] : [n.pitch])), mean = (list: number[]) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length); return { density: p.notes.length / p.bars.length, high: pitches.length ? mean(pitches) : null, velocity: mean(p.notes.map((n) => n.event.velocity)), range: spread(pitches), at_once: atOnce(p.notes) }; });
  for (const [i, p] of parts.entries()) {
    const own = facts[i], last = parts[i - 1], was = facts[i - 1], enters = last ? [...p.tracks].filter((t) => !last.tracks.has(t)) : [], leaves = last ? [...last.tracks].filter((t) => !p.tracks.has(t)) : [];
    const same = parts.slice(0, i).map((q) => ({ q, notes: alike(p.exact, q.exact) })).sort((a, b) => b.notes - a.notes)[0];
    out.push({ section: p.name, bars: `${p.bars[0].bar}-${p.bars.at(-1)!.bar}`, tracks: p.tracks.size, notes_per_bar: round(own.density, 1), at_once: own.at_once, ...(own.range && { range: own.range }), mean_velocity: round(own.velocity), ...(last && { from_the_last: { notes_per_bar: round(own.density - was.density, 1), ...(own.high !== null && was.high !== null && { mean_pitch: round(own.high - was.high, 1) }), velocity: round(own.velocity - was.velocity), ...(enters.length && { enters: enters.join(", ").slice(0, 120) }), ...(leaves.length && { leaves: leaves.join(", ").slice(0, 120) }) } }), ...(same && { most_like: same.q.name, same_notes_percent: same.notes, same_rhythm_percent: alike(p.beats, same.q.beats), same_tracks_percent: alike(p.tracks, same.q.tracks) }) });
  }
  return out;
}

const badness: Partial<Record<NoteAbout, (r: Row) => number>> = { notes: (r) => Number(r.per_bar ?? 0), melody: (r) => Number(r.semitones), rhythm: (r) => Number(r.off_the_grid_percent ?? 0), structure: (r) => Number(r.same_notes_percent ?? -1), harmony: (r) => Number(r["\0"]), tension: (r) => Number(r["\0"]), phrases: (r) => (r.sure === "low" ? 0 : 1000) + Number(r.notes), motifs: () => 0, arrangement: () => 0 };
/** Rows about the notes, the most remarkable first when `worst` is asked for. */
export function readNumbers(song: Song, { about, range, channel, by, compare }: Omit<Asked, "about"> & { about: NoteAbout }, line: LineOf, worst = false): { rows: Row[]; missing?: string[]; top?: Row } {
  const names = song.tracks.map((t) => t.name), playing = song.tracks.filter((t) => t.events.length).map((t) => t.name);
  let rows: Row[], missing: string[] | undefined, top: Row | undefined;
  if (about === "harmony") { const h = harmony(song, range, line, channel); rows = h.rows; if (h.missing.length) missing = h.missing; }
  else if (about === "structure") rows = structure(song, range);
  else if (about === "phrases") { rows = phrases(song, range, line, channel); top = { how: MANNER.phrases }; }
  else if (about === "motifs") { rows = motifs(song, range, line, channel); top = { how: MANNER.motifs }; }
  else if (about === "tension") { const t = tension(song, range, line, channel); rows = t.rows; top = { how: MANNER.tension, ...t.top }; if (!song.chords.length) missing = ["no chords are written, so nothing was compared with them"]; }
  else if (about === "arrangement") rows = arrangement(song, range, channel);
  else {
    const of = (name: string, r: Range): Row | null => {
      const bars = barsOf(song).filter((b) => b.bar >= r.from && b.bar <= r.to), list = notesOf(song, r, [name]);
      return about === "notes" ? counts(list, bars) : about === "melody" ? melody(list, bars, line) : rhythm(list, notesOf(song, r), bars);
    };
    rows = (channel ? [channel] : playing).filter((n) => names.includes(n)).flatMap((track) => groupsOf(song, by === "channel" ? "whole" : by, range, track, []).flatMap((g): Row[] => {
      const own = of(track, g.range), other = compare && of(track, compare);
      const row = compare ? beside({ track, ...g.label }, own, other ?? null, "no notes") : own && { track, ...g.label, ...own };
      return row ? [row] : [];
    }));
  }
  if ((about === "phrases" || about === "motifs" || about === "tension") && !linesIn(song, range, channel).length) missing = [channel ? "this track has no notes with a pitch here" : "no track mostly plays one note at a time; name one as channel to read its highest notes"];
  if (worst) { const n = compare && COMPARED.has(about) ? largest : badness[about]!; rows = [...rows].sort((a, b) => n(b) - n(a) || 0); }
  return { rows: rows.map(({ "\0": _, ...r }) => r), ...(missing && { missing }), ...(top && { top }) };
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
      for (const h of t.comps.flatMap((c) => heardOf(song, c))) if (h.from >= b.from - TINY && h.from < b.to - TINY) out.push({ bar: b.bar, track: t.name, clip: h.clip.path.slice(0, 120), take: h.take, beat: round(h.from - b.from + 1), beats: round(h.to - h.from) });
    }
  }
  return out;
}
