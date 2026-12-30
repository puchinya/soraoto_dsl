// What a line does with its notes: phrases, shapes that come again, and notes that lean on a chord. All of it is a guess from the written notes, and says how sure it is.
import type { Song } from "../../../../engine/compiler/song.ts";
import { type Range, noteName, sectionName } from "./places.ts";
import { type LineOf, type Note, TINY, chordsOf, highestOf, keyAt, notesOf, place, round, spread, strong, wrap } from "./score.ts";
import type { Row } from "./sound.ts";

/** Beats of a rest that ends a phrase, and of one that surely does. */
const REST = 0.5, SURE = 1;
/** Beats after which it is no longer likely that one phrase goes on. */
const LASTS = 32;
/** Notes of a shape: the fewest and the most. */
const SHORT = 3, LONG = 8;
export const MANNER = {
  phrases: "Guessed from rests of half a beat and more, long notes and sections.",
  motifs: "3 to 8 notes with the same rhythm and the same steps of the key, found at least twice.",
  tension: "Notes outside of the written chord that are on a strong beat or last a beat. They may well be meant.",
};

/** A place in the grid of quarters and triplets of a beat, where one is near. What is played a little early or late is the same rhythm. */
const snap = (x: number) => { const near = [1 / 4, 1 / 6].map((g) => Math.round(x / g) * g).sort((a, b) => Math.abs(a - x) - Math.abs(b - x))[0]; return round(Math.abs(near - x) < 0.041 ? near : x, 2); };
/** How many steps of the key a note is from the lowest one. Without a key, or outside of it, in semitones. */
function stepOf(song: Song, n: Note) {
  const key = keyAt(song, n.at), pitch = Math.round(n.pitch!);
  if (!key || key.mask === 0xfff) return `s${pitch}`;
  const above = pitch - key.tonic, degree = [...Array(wrap(above)).keys()].filter((i) => key.mask >> i & 1).length, size = [...Array(12).keys()].filter((i) => key.mask >> i & 1).length;
  return key.mask >> wrap(above) & 1 ? Math.floor(above / 12) * size + degree : `s${pitch}`;
}
type Step = ReturnType<typeof stepOf>;
/** From one note to the next one. Two notes outside of the key are compared by their semitones. */
const between = (a: Step, b: Step, x: Note, y: Note) => (typeof a === "number" && typeof b === "number" ? `${b - a}` : `s${Math.round(y.pitch!) - Math.round(x.pitch!)}`);
const written = (n: Note) => `${noteName(n.pitch!)}:${round(n.to - n.at)}`;
const at = (n: Note) => { const { bar, beat } = place(n); return `${bar}:${beat}`; };
const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);

/** The lines that can be read as melodies. Where nobody names one, a track counts that mostly plays one note at a time. */
export function linesIn(song: Song, range: Range, only?: string) {
  return song.tracks.flatMap(({ name }) => {
    if (only !== undefined && name !== only) return [];
    const all = notesOf(song, range, [name]).filter((n) => n.pitch !== undefined), { line } = highestOf(all);
    return line.length && (only !== undefined || line.length > all.length * 0.8) ? [{ track: name, line, chords: line.length < all.length }] : [];
  });
}

interface Phrase { notes: Note[]; after: string; sure: "high" | "medium" | "low" }
export function phrasesOf(line: readonly Note[]): Phrase[] {
  const gaps = line.slice(1).map((n, i) => n.at - line[i].at).sort((a, b) => a - b), usual = gaps[gaps.length >> 1] ?? 1, out: Phrase[] = [];
  for (const [i, n] of line.entries()) {
    const last = line[i - 1], rest = last ? n.at - last.to : 0;
    const why: [string, Phrase["sure"]] | null = !last ? ["start", "high"] : rest >= SURE - TINY ? [`rest of ${round(rest)}`, "high"] : n.bar.section !== last.bar.section ? ["section", "medium"] : rest >= REST - TINY ? [`rest of ${round(rest)}`, "medium"] : last.to - last.at >= Math.max(2, 2 * usual) - TINY ? ["long note", "low"] : null;
    // One or two notes are no phrase of their own, unless there is silence around them.
    if (why && (why[1] === "high" || out.at(-1)!.notes.length >= SHORT)) out.push({ notes: [n], after: why[0], sure: why[1] }); else out.at(-1)!.notes.push(n);
  }
  return out;
}
/** What a phrase has in common with an earlier one, or null. */
function alike(song: Song, a: Phrase, b: Phrase): { how: string; percent: number } | null {
  const onsets = (p: Phrase) => new Map(p.notes.map((n) => [snap(n.at - p.notes[0].at), n])), x = onsets(a), y = onsets(b), both = [...y].flatMap(([t, n]) => (x.has(t) ? [[x.get(t)!, n] as const] : []));
  const rhythm = both.length / (x.size + y.size - both.length), most = (list: string[]) => [...Map.groupBy(list, (v) => v)].map(([v, l]) => ({ v, share: l.length / Math.max(1, list.length) })).sort((p, q) => q.share - p.share)[0];
  const moved = most(both.map(([p, q]) => `${Math.round(q.pitch!) - Math.round(p.pitch!)}`)), steps = most(both.flatMap(([p, q]) => { const [u, v] = [stepOf(song, p), stepOf(song, q)]; return typeof u === "number" && typeof v === "number" ? [`${v - u}`] : ["none"]; }));
  const percent = (n: number) => Math.round(100 * n);
  if (rhythm >= 0.8) {
    // What is moved along the key keeps more of its steps than of its semitones.
    if (moved.share >= 0.8 && !(steps.v !== "none" && steps.share > moved.share)) return { how: moved.v === "0" ? "same" : `moved by ${signed(Number(moved.v))} semitones`, percent: percent(rhythm * moved.share) };
    if (steps.share >= 0.8 && steps.v !== "none") return { how: `moved by ${signed(Number(steps.v))} steps of the key`, percent: percent(rhythm * steps.share) };
    return { how: "same rhythm, other notes", percent: percent(rhythm) };
  }
  const begins = both.length >= 4 && [...x.keys()].slice(0, 4).every((t, i) => t === [...y.keys()][i] && Math.round(x.get(t)!.pitch!) === Math.round(y.get(t)!.pitch!));
  if (begins) return { how: "begins the same", percent: percent(rhythm) };
  const shape = (p: Phrase) => p.notes.slice(1).map((n, i) => Math.round(n.pitch!) - Math.round(p.notes[i].pitch!)).join();
  return a.notes.length >= 5 && shape(a) === shape(b) ? { how: "same steps, other rhythm", percent: 100 } : null;
}
export function phrases(song: Song, range: Range, line: LineOf, only?: string): Row[] {
  const chord = chordsOf(song);
  return linesIn(song, range, only).flatMap(({ track, line: m }) => {
    const all = phrasesOf(m);
    return all.map((p, i): Row => {
      const [first, last] = [p.notes[0], p.notes.at(-1)!], high = p.notes.reduce((a, n) => (n.pitch! > a.pitch! ? n : a)), under = chord(last.at), pitch = wrap(Math.round(last.pitch!));
      const like = all.slice(0, i).flatMap((q, k) => { const l = alike(song, q, p); return l ? [{ phrase: k + 1, ...l }] : []; }).sort((a, b) => Number(b.how === "same") - Number(a.how === "same") || b.percent - a.percent)[0];
      return {
        track, phrase: i + 1, from: at(first), section: sectionName(song, first.bar.section), beats: round(last.to - first.at), notes: p.notes.length, range: spread(p.notes.map((n) => n.pitch!)), highest: `${noteName(high.pitch!)} at ${at(high)}`,
        ends_on: `${noteName(last.pitch!)}${under ? `, ${pitch === under.root ? "root" : under.mask >> pitch & 1 ? "note" : "outside"} of ${under.symbol}` : ""}`, begins_after: p.after, sure: last.to - first.at > LASTS ? "low" : p.sure, ...(like && { like }), line: line(first.event),
      };
    });
  });
}

interface Shape { track: string; from: number; notes: Note[] }
/** Shapes of a few notes that come again, the ones that make up most of the lines first. */
export function motifs(song: Song, range: Range, line: LineOf, only?: string): Row[] {
  const lines = linesIn(song, range, only).map(({ track, line: m }) => {
    const steps = m.map((n) => stepOf(song, n));
    return { track, m, to: m.slice(1).map((n, i) => ({ step: between(steps[i], steps[i + 1], m[i], n), time: snap(n.at - m[i].at), rest: n.at - m[i].to })) };
  });
  const all = (key: (t: (typeof lines)[0]["to"][0]) => string, size: number) => {
    const found = new Map<string, Shape[]>();
    for (const { track, m, to } of lines) for (let i = 0; i + size <= m.length; i++) {
      const part = to.slice(i, i + size - 1);
      // A shape does not go on over a long silence.
      if (part.some((t) => t.rest >= SURE - TINY || t.time > 4)) continue;
      const k = part.map(key).join(" ");
      let list = found.get(k);
      if (!list) found.set(k, list = []);
      list.push({ track, from: i, notes: m.slice(i, i + size) });
    }
    return found;
  };
  /** Those that do not share notes with one before. */
  const apart = (list: readonly Shape[], size: number, taken: Set<string> = new Set()) => {
    const own = new Set<string>();
    return list.filter((s) => { const ids = Array.from({ length: size }, (_, i) => `${s.track} ${s.from + i}`); if (ids.some((x) => taken.has(x) || own.has(x))) return false; ids.forEach((x) => own.add(x)); return true; });
  };
  const candidates = Array.from({ length: LONG - SHORT + 1 }, (_, i) => LONG - i).flatMap((size) => [...all((t) => `${t.step}/${t.time}`, size)].flatMap(([key, list]) => {
    // One note again and again is no shape.
    if (list.length < 2 || key.split(" ").every((k) => /^s?0\//.test(k))) return [];
    const places = apart(list, size);
    return places.length > 1 ? [{ size, places, weight: (places.length - 1) * (size - 1) }] : [];
  })).sort((a, b) => b.weight - a.weight || b.size - a.size);
  const taken = new Set<string>(), rows: Row[] = [], byTime = new Map<number, Map<string, Shape[]>>(), byStep = new Map<number, Map<string, Shape[]>>();
  const table = (kept: typeof byTime, size: number, key: Parameters<typeof all>[0]) => { let t = kept.get(size); if (!t) kept.set(size, t = all(key, size)); return t; };
  for (const { size, places } of candidates) {
    if (rows.length >= 12) break;
    const free = apart(places, size, taken);
    if (free.length < 2) continue;
    for (const s of free) for (let i = 0; i < size; i++) taken.add(`${s.track} ${s.from + i}`);
    const [first] = free, own = new Set(free.map((s) => `${s.track} ${s.from}`)), { to } = lines.find((l) => l.track === first.track)!, part = to.slice(first.from, first.from + size - 1);
    const others = (list: Shape[] | undefined) => apart((list ?? []).filter((s) => !own.has(`${s.track} ${s.from}`)), size, taken).length;
    const rhythm = size > SHORT ? others(table(byTime, size, (t) => `${t.time}`).get(part.map((t) => `${t.time}`).join(" "))) : 0, steps = size > SHORT ? others(table(byStep, size, (t) => t.step).get(part.map((t) => t.step).join(" "))) : 0;
    const said = free.map((s) => { const by = Math.round(s.notes[0].pitch!) - Math.round(first.notes[0].pitch!); return `${s.track === first.track ? "" : `${s.track} `}${at(s.notes[0])}${by ? ` ${signed(by)}` : ""}`; });
    rows.push({ track: first.track, notes: first.notes.map(written).join(" "), times: free.length, at: said.length > 8 ? `${said.slice(0, 8).join(", ")}, …` : said.join(", "), ...(rhythm && { same_rhythm_elsewhere: rhythm }), ...(steps && { same_steps_elsewhere: steps }), line: line(first.notes[0].event) });
  }
  return rows;
}

const DEGREES = ["root", "b9", "9", "minor third", "major third", "11", "#11", "fifth", "b13", "13", "minor seventh", "major seventh"];
/** Notes that lean on the chord: how the line comes to them and where it goes. */
export function tension(song: Song, range: Range, line: LineOf, only?: string): { rows: Row[]; top: Row } {
  const chord = chordsOf(song), rows: { row: Row; n: number }[] = [];
  let looked = 0, inside = 0, resolved = 0;
  for (const { track, line: m } of linesIn(song, range, only)) for (const [i, n] of m.entries()) {
    const pitch = Math.round(n.pitch!), heavy = strong(song, n), under = chord(n.at), has = (c: ReturnType<typeof chord>) => !!c && !!(c.mask >> wrap(pitch) & 1);
    // A note may fit where it begins, and not when the chord changes under it.
    const change = song.chords.map((c) => c.at.value - song.start.value).find((b) => b > n.at + TINY && b < n.to - 0.5 + TINY), later = change === undefined ? null : chord(change);
    if (!under && !later) continue;
    const held = has(under) && !!later && !has(later), early = !!under && !has(under) && has(later);
    if (!heavy && n.to - n.at < 1 - TINY && !held) continue;
    looked++;
    const c = held ? later! : under;
    if (!c || (!held && has(under))) { inside++; continue; }
    const last = m[i - 1], next = m[i + 1], near = (a: Note | undefined, b: Note | undefined) => !!a && !!b && b.at - a.to < 1 + TINY, come = near(last, n) ? pitch - Math.round(last.pitch!) : null, go = near(n, next) ? Math.round(next.pitch!) - pitch : null, step = (x: number | null) => x !== null && x !== 0 && Math.abs(x) <= 2;
    const target = go !== null ? chord(next.at) : null, ends = early || ((step(go) || go === 0) && !!target && !!(target.mask >> wrap(Math.round(next.pitch!)) & 1));
    if (ends) resolved++;
    const kind = early ? "comes before its chord" : held ? "held into the next chord" : come === 0 ? "same note as before" : step(come) && step(go) ? (Math.sign(come!) === Math.sign(go!) ? "passes by" : "neighbour") : step(go) ? "leans, then a step" : go === null ? "ends the line" : go === 0 ? "is repeated" : "left by a leap";
    rows.push({ n: (heavy ? 2 : 1) * Math.min(4, n.to - n.at) * (ends ? 1 : 2), row: { track, ...place(n), note: noteName(pitch), beats: round(n.to - n.at), ...(heavy && { strong_beat: true }), chord: c.symbol, is_its: DEGREES[wrap(pitch - c.root)], kind, ...(ends ? { resolves_to: noteName(early ? pitch : next.pitch!), after_beats: round((early ? change! : next.at) - (held ? change! : n.at)) } : { resolves: false }), line: line(n.event) } });
  }
  return { rows: rows.map((r) => ({ ...r.row, "\0": r.n })), top: looked ? { strong_or_long_notes: looked, in_the_chord_percent: Math.round(100 * inside / looked), resolved, not_resolved: rows.length - resolved } : {} };
}
