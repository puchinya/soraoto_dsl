// What a voice does with each note that is written: pitch, begin, breaks, vibrato and strength. Reports what it finds and judges nothing.
import type { NoteCurve } from "../../../../engine/compiler/events.ts";
import { between } from "../../../../engine/compiler/automation.ts";
import type { Performance } from "../../../../engine/compiler/song.ts";
import { RATE } from "./meter.ts";
import { type LineOf, notesOf } from "./score.ts";
import { type Range, barsOf, noteName } from "./places.ts";
import { type Heard, type Row, clockOf } from "./sound.ts";
import { COLOURS, FINE_STEP, HIGH, PITCH_STEP, TONE, type Voice } from "./voice.ts";

/** Smaller differences are usual in good singing, or are no more than the error of measuring. */
export const COUNTS = { cents: 40, vowel_ms: 80, level_db: 12, high_db: 12 } as const;
/** Changes between two renders that are more than chance. */
const MOVES = { cents: 10, vowel_ms: 15, level_db: 2 } as const;
const PITCHES = RATE / PITCH_STEP, STEPS = RATE / FINE_STEP;

/** Samples count from where the voice was followed. */
export interface Written {
  from: number; to: number; pitch: number; curve?: NoteCurve;
  velocity: number;
  /** Syllables that share the note. It has consonants inside with more than one. */
  units: number;
  /** A closed mouth, as っ alone. */
  closed: boolean;
  /** It goes on with the vowel of the note before. */
  held: boolean;
  /** Another note sounds with it, so that there is no single pitch. */
  crowded: boolean;
}
export interface Vibrato { hz: number; cents: number; steady_percent: number }
export interface Sung {
  /** From the written pitch with its curve. */
  cents?: number; no_pitch?: string;
  /** From the begin of the note to the begin of its vowel. A consonant comes before it. */
  vowel_ms?: number; no_vowel?: string;
  voiced_percent: number; vibrato?: Vibrato;
  /** The strength while it sounds, and how much of it is high. */
  level_db?: number; high_db?: number;
  gap?: { ms: number; after_ms: number }; early_ms?: number; short?: boolean; leap?: { cents: number; after_ms: number }; swell?: { db: number; after_ms: number };
}
const UNSTEADY = "the pitch is not steady";
const middle = (list: ArrayLike<number>) => { const s = Float64Array.from(list).sort(); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const round = (x: number, digits = 0) => +x.toFixed(digits) || 0;

/** Semitones that the written curve adds at a place from 0 to 1. */
export function curveAt(curve: NoteCurve | undefined, at: number) {
  if (!curve?.length) return 0;
  const i = Math.max(0, curve.findLastIndex((k) => k.at <= at)), a = curve[i], b = curve[i + 1];
  return !b || a.ease === "step" ? a.value : between(a.value, b.value, Math.max(0, Math.min(1, (at - a.at) / Math.max(1e-9, b.at - a.at))), a.ease);
}

/** Brings what is an octave off to the rest, and gives the middle. A sound that really has two octaves in it is taken by the one that is written. */
function oneOctave(list: { sung: number; off: number }[]) {
  const usual = middle(list.map((c) => c.off)), parts = Map.groupBy(list, (c) => Math.round((c.off - usual) / 1200)), [at] = [...parts].filter(([, p]) => p.length >= list.length * 0.08).map(([, p]) => middle(p.map((c) => c.off))).sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const c of list) { const by = 1200 * Math.round((c.off - (at ?? usual)) / 1200); if (Math.abs(c.off - (at ?? usual) - by) < 150) { c.off -= by; c.sung -= by; } }
  return at ?? usual;
}

/** The least squares of a sine on a bent line: how much of the movement it is. */
function sineIn(y: readonly number[], hz: number) {
  const n = y.length, rows = 5, m = Array.from({ length: rows }, () => new Float64Array(rows + 1)), base = (i: number) => { const t = 2 * i / n - 1, a = 2 * Math.PI * hz * i / PITCHES; return [1, t, t * t, Math.sin(a), Math.cos(a)]; };
  for (let i = 0; i < n; i++) { const b = base(i); for (let r = 0; r < rows; r++) { for (let c = 0; c < rows; c++) m[r][c] += b[r] * b[c]; m[r][rows] += b[r] * y[i]; } }
  for (let p = 0; p < rows; p++) { let q = p; for (let r = p + 1; r < rows; r++) if (Math.abs(m[r][p]) > Math.abs(m[q][p])) q = r; [m[p], m[q]] = [m[q], m[p]]; if (Math.abs(m[p][p]) < 1e-9) return null; for (let r = 0; r < rows; r++) if (r !== p) { const f = m[r][p] / m[p][p]; for (let c = p; c <= rows; c++) m[r][c] -= f * m[p][c]; } }
  const k = m.map((r, i) => r[rows] / r[i]);
  let left = 0, moved = 0;
  for (let i = 0; i < n; i++) { const b = base(i), line = k[0] + k[1] * b[1] + k[2] * b[2], wave = k[3] * b[3] + k[4] * b[4]; left += (y[i] - line - wave) ** 2; moved += (y[i] - line) ** 2; }
  return { depth: Math.hypot(k[3], k[4]), share: moved > 0 ? 1 - left / moved : 0 };
}
/** A slow and even movement of the pitch: 3.5 to 9 times in a second, at least 2.5 times in all. */
function vibratoOf(y: readonly number[]): Vibrato | undefined {
  if (y.length < 0.4 * PITCHES) return undefined;
  let best: { hz: number; depth: number; share: number } | undefined;
  for (let hz = Math.max(3.5, 2.5 * PITCHES / y.length); hz <= 9; hz += 0.05) { const s = sineIn(y, hz); if (s && (!best || s.share > best.share)) best = { hz, ...s }; }
  return best && best.share >= 0.5 && best.depth >= 10 ? { hz: round(best.hz, 1), cents: round(best.depth), steady_percent: round(100 * best.share) } : undefined;
}

/** Where the sound turns into the vowel of the note, in ms from its begin, or why that cannot be told. */
function vowelOf({ colour }: Voice, n: Written, before: Written | undefined): number | string {
  const own = (n.to - n.from) / n.units, long = colour.length / COLOURS;
  if (own < 0.1 * RATE) return "too short";
  const at = (shift: number) => {
    const start = n.from + shift, a = Math.round((start + Math.min(0.15 * RATE, own * 0.4)) / FINE_STEP), b = Math.max(a + 3, Math.round((start + Math.min(0.25 * RATE, own * 0.75)) / FINE_STEP));
    const first = Math.max(0, Math.round(Math.max(start - 0.2 * RATE, before && before.to > n.from - 0.2 * RATE ? (before.from + n.from) / 2 : 0) / FINE_STEP));
    if (b > long || a <= first) return null;
    // The low and middle bands make the vowel. The high ones are breath.
    const vowel = Float64Array.from({ length: HIGH - 1 }, (_, c) => { let s = 0; for (let i = a; i < b; i++) s += colour[i * COLOURS + c]; return s / (b - a); });
    const far = Array.from({ length: b - first }, (_, i) => { let s = 0; for (let c = 0; c < vowel.length; c++) s += (colour[(first + i) * COLOURS + c] - vowel[c]) ** 2; return Math.sqrt(s / vowel.length); });
    const near = middle(far.slice(a - first)), most = Math.max(...far.slice(0, a - first)), edge = near + (most - near) / 2;
    let i = a - first;
    while (i > 0 && far[i - 1] < edge) i--;
    return i === 0 ? null : { ms: 1000 * ((first + i) * FINE_STEP - n.from) / RATE, clear: most - near };
  };
  // What is true does not depend on where it was looked for.
  const found = [0, -1, 1].map((s) => at(s * Math.min(0.03 * RATE, own * 0.1))), [here] = found;
  if (!here || here.clear < 1.5) return "no clear change of the sound";
  const all = found.map((f) => f?.ms ?? Infinity);
  return Math.max(...all) - Math.min(...all) > 20 ? "no clear change of the sound" : round(here.ms);
}

/** One note after the other. `before` is the one that ends where this begins. */
export function sing(voice: Voice, notes: readonly Written[]): Sung[] {
  const { hz, differs, level } = voice;
  return notes.map((n, k): Sung => {
    const long = n.to - n.from, p0 = Math.max(0, Math.round(n.from / PITCH_STEP)), p1 = Math.min(hz.length, Math.round(n.to / PITCH_STEP)), f0 = Math.max(0, Math.round(n.from / FINE_STEP)), f1 = Math.min(level.length, Math.round(n.to / FINE_STEP));
    // The next consonant sounds before its note, and may close the mouth. In a short note little is left between the two.
    const c0 = f0 + Math.round(Math.min(0.08 * STEPS, (f1 - f0) * 0.3)), c1 = f1 - Math.round(Math.min(0.15 * STEPS, (f1 - f0) * 0.3)), over = Math.min(c1, f1 - 0.15 * STEPS);
    let loudest = -120;
    for (let i = c0; i < c1; i++) loudest = Math.max(loudest, level[i]);
    if (loudest < -60) { const why = n.closed ? "a closed mouth" : "silent"; return { voiced_percent: 0, no_pitch: why, no_vowel: why }; }
    const tone = (i: number) => differs[i] < TONE && hz[i] > 0 && level[2 * i] > loudest - 30;
    let voiced = 0;
    for (let i = p0; i < p1; i++) if (tone(i)) voiced++;
    const out: Sung = { voiced_percent: round(100 * voiced / Math.max(1, p1 - p0)) };
    if (n.crowded) return { ...out, no_pitch: "notes overlap", no_vowel: "notes overlap" };
    const vowel = n.held ? "goes on from the note before" : vowelOf(voice, n, notes[k - 1]);
    if (typeof vowel === "number") out.vowel_ms = vowel; else out.no_vowel = vowel;

    // The way to the pitch and the way to the next note are no mistakes, so only the core counts.
    const a = p0 + Math.round((p1 - p0) * 0.3), b = p1 - Math.round((p1 - p0) * 0.15), cents: { i: number; sung: number; off: number }[] = [];
    for (let i = a; i < b; i++) if (tone(i)) { const sung = 1200 * Math.log2(hz[i] / 440) + 6900; cents.push({ i, sung, off: sung - 100 * (n.pitch + curveAt(n.curve, (i * PITCH_STEP - n.from) / long)) }); }
    const mean = oneOctave(cents), sure = cents.filter((c) => Math.abs(c.off - mean) < 600), spread = middle(sure.map((c) => Math.abs(c.off - mean)));
    if (long < 0.08 * RATE || b - a < 5) out.no_pitch = "too short";
    else if (cents.length < (b - a) / 2) out.no_pitch = "no clear tone";
    else if (sure.length < cents.length * 0.8 || spread > 100) out.no_pitch = UNSTEADY;
    else {
      out.cents = round(mean);
      // A short hole is bridged. A long one ends what can be followed.
      let run: number[] = [], best: number[] = [];
      for (const [j, c] of sure.entries()) { const last = sure[j - 1], hole = last ? c.i - last.i : 1; if (hole > 4) run = []; else for (let h = 1; h < hole; h++) run.push(last.sung + (c.sung - last.sung) * h / hole); run.push(c.sung); if (run.length > best.length) best = run; }
      const vibrato = vibratoOf(best);
      if (vibrato) out.vibrato = vibrato;
      let leap = 0, where = 0;
      for (let j = 5; j + 5 <= sure.length; j++) { const l = sure.slice(j - 5, j), r = sure.slice(j, j + 5); if (r[4].i - l[0].i > 14 || 2 * r[4].i > over || (r[0].i * PITCH_STEP - n.from) / RATE < 0.25) continue; const d = middle(r.map((c) => c.off)) - middle(l.map((c) => c.off)); if (Math.abs(d) > Math.abs(leap)) { leap = d; where = r[0].i; } }
      if (Math.abs(leap) >= Math.max(150, 2.5 * (vibrato?.cents ?? 0))) out.leap = { cents: round(leap), after_ms: round(1000 * (where * PITCH_STEP - n.from) / RATE) };
    }

    const core = level.slice(c0, c1), sounding = [...core].filter((v) => v > loudest - 30), strength = middle(sounding);
    if (!sounding.length) return out;
    out.level_db = round(strength, 1);
    if (long < 0.3 * RATE) out.short = true;
    let all = 0, high = 0, last = f0;
    for (let i = c0; i < c1; i++) if (level[i] > loudest - 30) for (let c = 0; c < COLOURS; c++) { const v = Math.exp(voice.colour[i * COLOURS + c]); all += v; if (c >= HIGH) high += v; }
    out.high_db = round(10 * Math.log10((high + 1e-12) / (all + 1e-12)), 1);
    for (let i = f0; i < c1; i++) if (level[i] > strength - 30) last = i;
    const early = last < c1 - 1 ? 1000 * (f1 - 1 - last) / STEPS : 0;
    if (!n.closed && early > 200 && early > 350 * long / RATE) out.early_ms = round(early);
    if (n.units > 1 || n.closed) return out;
    for (let i = c0, quiet = 0; i < over; i++) {
      if (level[i] < strength - 25) { quiet++; continue; }
      if (quiet >= 0.04 * STEPS && i > c0 + quiet && (!out.gap || quiet * 1000 / STEPS > out.gap.ms)) out.gap = { ms: round(quiet * 1000 / STEPS), after_ms: round(1000 * (i - quiet - f0) / STEPS) };
      quiet = 0;
    }
    if (!out.gap && !out.early_ms) {
      let swell = 0, where = 0;
      for (let i = c0 + 6; i + 6 < over; i++) { const d = middle(level.subarray(i + 1, i + 7)) - middle(level.subarray(i - 6, i)); if (Math.abs(d) > Math.abs(swell)) { swell = d; where = i; } }
      if (Math.abs(swell) >= 12) out.swell = { db: round(swell), after_ms: round(1000 * (where - f0) / STEPS) };
    }
    return out;
  });
}

const SMALL = /[ぁぃぅぇぉゃゅょゎァィゥェォャュョヮー\s]/g;
/** In Japanese each kana is one. In other languages one syllable goes to a note. */
const unitsOf = (e: Performance) => (e.lyric?.language.startsWith("ja") && !e.lyric.index && e.lyric.count === 1 ? Math.max(1, [...e.lyric.reading.replace(SMALL, "")].length) : 1);

export interface NoteSung { bar: number; beat: number; note: string; words?: string; velocity: number; event: Performance; pitch: number; /** Samples of the render. */ from: number; to: number; sung: Sung }
/** Tracks that sound in a channel. */
export const tracksIn = (heard: Heard, channel: string) => heard.song.tracks.filter((t) => t.channel === channel && t.events.some((e) => e.pitch !== undefined)).map((t) => t.name);
/** The samples of the render that hold these bars. */
export function stretch(heard: Heard, range: Range): [number, number] { const clock = clockOf(heard), bars = barsOf(heard.song), end = heard.channels[0].tables.post.frames; return [Math.max(0, Math.floor(clock(bars.find((b) => b.bar === range.from)!.from) - RATE / 2)), Math.min(end, Math.ceil(clock(bars.find((b) => b.bar === range.to)!.to) + RATE))]; }
/** `voice` begins at the sample `start` of the render. */
export function vocal(heard: Heard, channel: string, range: Range, voice: Voice, start: number): NoteSung[] {
  const { song } = heard, clock = clockOf(heard), list = notesOf(song, range, tracksIn(heard, channel)).filter((n) => n.pitch !== undefined).sort((a, b) => a.at - b.at), every = song.tracks.filter((t) => t.channel === channel).flatMap((t) => t.events).filter((e) => e.pitch !== undefined).map((e) => [e.start.value - song.start.value, e.duration.value, e] as const);
  // A little overlap is how a line is tied together.
  const written = list.map((n): Written => { const from = clock(n.at), to = clock(n.to), more = Math.min(0.06 * RATE, (to - from) / 4), next = Math.min(Infinity, ...every.filter(([at]) => at > n.at + 1e-6 && at < n.to).map(([at]) => clock(at))); return { from: from - start, to: Math.min(to, next) - start, pitch: n.pitch!, curve: n.event.curve, velocity: n.event.velocity, units: unitsOf(n.event), closed: /^[っッ]+$/.test(n.event.lyric?.reading ?? ""), held: (n.event.lyric?.index ?? 0) > 0, crowded: every.some(([at, long, e]) => e !== n.event && clock(Math.min(at + long, n.to)) - clock(Math.max(at, n.at)) > more) }; });
  const sung = sing(voice, written);
  return list.map((n, i) => ({ bar: n.bar.bar, beat: round(n.at - n.bar.from + 1, 2), note: noteName(n.pitch!), ...(n.event.lyric && !n.event.lyric.index && { words: n.event.lyric.surface }), velocity: n.event.velocity, event: n.event, pitch: n.pitch!, from: written[i].from + start, to: written[i].to + start, sung: sung[i] }));
}

/** Sung through the nose, and always softer. */
const SOFT = /^[んン]+$/;
const placeOf = (n: NoteSung, line: LineOf): Row => ({ bar: n.bar, beat: n.beat, note: n.note, ...(n.words !== undefined && { words: n.words }), line: line(n.event) });
/** What is beyond `COUNTS`, the largest first. */
export function findings(notes: readonly NoteSung[], line: LineOf): Row[] {
  const out: { n: number; row: Row }[] = [], add = (x: NoteSung, found: string, n: number, more: Row) => out.push({ n, row: { found, ...placeOf(x, line), ...more } });
  // A few notes do not tell what is usual for the voice.
  const all = notes.flatMap(({ sung: s }) => (s.high_db === undefined || s.cents === undefined ? [] : [s.high_db])), highs = all.length < 5 ? Infinity : middle(all);
  for (const [i, x] of notes.entries()) {
    const { sung: s } = x;
    if (s.no_pitch === UNSTEADY && !s.short) add(x, UNSTEADY, 3, {});
    if (s.no_pitch === "silent") add(x, "not heard", 20, {});
    if (s.cents !== undefined && Math.abs(s.cents) >= COUNTS.cents) add(x, s.cents > 0 ? "above the written pitch" : "below the written pitch", Math.abs(s.cents) / COUNTS.cents, { cents: s.cents, ...(x.event.curve && { has_pitch_curve: true }) });
    if (s.vowel_ms !== undefined && Math.abs(s.vowel_ms) >= COUNTS.vowel_ms) add(x, s.vowel_ms > 0 ? "vowel begins late" : "vowel begins early", Math.abs(s.vowel_ms) / COUNTS.vowel_ms, { vowel_ms: s.vowel_ms });
    if (s.gap) add(x, "silence inside the note", 2 + s.gap.ms / 60, s.gap);
    if (s.early_ms) add(x, "stops before the note ends", 1 + s.early_ms / 300, { early_ms: s.early_ms });
    if (s.leap) add(x, "pitch leaps inside the note", Math.abs(s.leap.cents) / 100, s.leap);
    if (s.swell) add(x, "level leaps inside the note", Math.abs(s.swell.db) / 9, s.swell);
    // Only what was not asked for by the velocity.
    const near = notes.slice(Math.max(0, i - 4), i + 5).filter((o) => o !== x && o.sung.level_db !== undefined && !o.sung.short), db = near.length >= 4 && s.level_db !== undefined && !s.short ? s.level_db - middle(near.map((o) => o.sung.level_db!)) : 0, meant = near.length ? x.velocity - middle(near.map((o) => o.velocity)) : 0;
    if (Math.abs(db) >= COUNTS.level_db && meant * Math.sign(db) < 0.1 && !(db < 0 && SOFT.test(x.event.lyric?.reading ?? ""))) add(x, db > 0 ? "louder than the notes around" : "quieter than the notes around", Math.abs(db) / COUNTS.level_db, { level_db: round(db, 1) });
    if (s.cents !== undefined && s.high_db !== undefined && s.high_db - highs >= COUNTS.high_db) add(x, "more high range than the other notes", (s.high_db - highs) / COUNTS.high_db, { high_db: round(s.high_db - highs, 1) });
  }
  return out.sort((a, b) => b.n - a.n).map((o) => o.row);
}
const share = (list: readonly number[], within: number) => round(100 * list.filter((v) => Math.abs(v) < within).length / list.length);
/** Everything together. How much was measured comes first, as numbers of a few notes say little. */
export function overall(notes: readonly NoteSung[]): Row {
  const all = notes.map((n) => n.sung), cents = all.flatMap((s) => s.cents ?? []), vowels = all.flatMap((s) => s.vowel_ms ?? []), waves = all.flatMap((s) => s.vibrato ?? []), levels = all.flatMap((s) => s.level_db ?? []), why: Record<string, number> = {};
  for (const s of all) if (s.no_pitch) why[s.no_pitch] = (why[s.no_pitch] ?? 0) + 1;
  return {
    notes: notes.length, pitch_measured: cents.length, vowel_measured: vowels.length, ...(Object.keys(why).length && { no_pitch: why }),
    ...(cents.length && { pitch: { middle_cents: round(middle(cents)), usual_distance_cents: round(middle(cents.map(Math.abs))), within_limit_percent: share(cents, COUNTS.cents) } }),
    ...(vowels.length && { vowel: { middle_ms: round(middle(vowels)), usual_distance_ms: round(middle(vowels.map(Math.abs))), within_limit_percent: share(vowels, COUNTS.vowel_ms) } }),
    voiced_percent: round(all.reduce((s, x) => s + x.voiced_percent, 0) / Math.max(1, all.length)),
    ...(waves.length && { vibrato: { notes: waves.length, hz: round(middle(waves.map((w) => w.hz)), 1), cents: round(middle(waves.map((w) => w.cents))), steady_percent: round(middle(waves.map((w) => w.steady_percent))) } }),
    ...(levels.length > 1 && { level_db: `${round(Math.min(...levels), 1)}..${round(Math.max(...levels), 1)}` }),
  };
}
export const COLUMNS = ["bar", "beat", "note", "words", "line", "cents", "vowel_ms", "voiced_percent", "level_db", "high_db", "vibrato_hz", "vibrato_cents", "vibrato_steady_percent"] as const;
/** One list for each note. In place of a number that cannot be told, it says why. */
export const noteRows = (notes: readonly NoteSung[], line: LineOf) => notes.map((n) => { const { sung: s } = n, v = s.vibrato, row = [n.bar, n.beat, n.note, n.words ?? "", line(n.event) ?? "", s.cents ?? s.no_pitch!, s.vowel_ms ?? s.no_vowel!, s.voiced_percent, s.level_db ?? "", s.high_db ?? "", ...(v ? [v.hz, v.cents, v.steady_percent] : [])]; return row; });

/** The same notes in two renders. Nearer or farther means from what is written, not better or worse. */
export function sungCompared(before: readonly NoteSung[], after: readonly NoteSung[], line: LineOf): Row {
  const key = (n: NoteSung) => `${n.bar} ${n.beat}`, old = new Map(before.map((n) => [key(n), n])), rows: { n: number; row: Row }[] = [], count = { nearer: 0, farther: 0, only_before: before.length, only_after: 0 };
  for (const x of after) {
    const was = old.get(key(x));
    if (!was) { count.only_after++; continue; }
    old.delete(key(x));
    const a = was.sung, b = x.sung, row: Row = {}, ways: number[] = [];
    let n = 0;
    for (const [name, most] of [["cents", MOVES.cents], ["vowel_ms", MOVES.vowel_ms]] as const) {
      const p = a[name], q = b[name];
      if (p === undefined && q === undefined) continue;
      if (p === undefined || q === undefined) { row[name] = [p ?? a[name === "cents" ? "no_pitch" : "no_vowel"]!, q ?? b[name === "cents" ? "no_pitch" : "no_vowel"]!]; n = Math.max(n, name === "cents" ? 20 : 1); continue; }
      if (Math.abs(q - p) < most) continue;
      row[name] = [p, q]; n = Math.max(n, Math.abs(q - p) / most);
      if (Math.abs(Math.abs(q) - Math.abs(p)) >= most / 2) ways.push(Math.sign(Math.abs(p) - Math.abs(q)));
    }
    for (const [name, p, q] of [["gap_ms", a.gap?.ms, b.gap?.ms], ["early_ms", a.early_ms, b.early_ms], ["pitch_leap_cents", a.leap?.cents, b.leap?.cents], ["level_leap_db", a.swell?.db, b.swell?.db]] as const) if (!p !== !q) { row[name] = [p ?? 0, q ?? 0]; n = Math.max(n, 4); ways.push(p ? 1 : -1); }
    if (a.level_db !== undefined && b.level_db !== undefined && Math.abs(b.level_db - a.level_db) >= MOVES.level_db) { row.level_db = [a.level_db, b.level_db]; n = Math.max(n, Math.abs(b.level_db - a.level_db) / 3); }
    if ((a.vibrato?.cents ?? 0) - (b.vibrato?.cents ?? 0) >= 10 || (b.vibrato?.cents ?? 0) - (a.vibrato?.cents ?? 0) >= 10) { row.vibrato_cents = [a.vibrato?.cents ?? 0, b.vibrato?.cents ?? 0]; n = Math.max(n, 1); }
    if (!n) continue;
    const near = ways.length > 0 && ways.every((w) => w >= 0), far = ways.length > 0 && ways.every((w) => w <= 0);
    if (near) count.nearer++; else if (far) count.farther++;
    if (was.note !== x.note) row.was_note = was.note;
    rows.push({ n, row: { ...placeOf(x, line), ...row, ...((near || far) && { to_written: near ? "nearer" : "farther" }) } });
  }
  count.only_before = old.size;
  return { notes: after.length, nearer: count.nearer, farther: count.farther, ...(count.only_before && { only_before: count.only_before }), ...(count.only_after && { only_after: count.only_after }), rows: rows.sort((a, b) => b.n - a.n).map((r) => r.row) };
}
