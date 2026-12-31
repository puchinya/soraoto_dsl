// Edits the sound of audio clips without touching their files: a clip is cut into parts, and each part says what it plays (spec §41, §64).
import type * as A from "../../../engine/compiler/ast.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { placeIn } from "../../../engine/compiler/plan.ts";
import { type Ratio, ZERO, least, ratio } from "../../../engine/compiler/ratio.ts";
import type { Clip, Fade, Song } from "../../../engine/compiler/song.ts";
import { beatsFor, beatsOf, secondsAt, takenIn } from "../core/timing.ts";
import { type Where, clipsIn, each, lengthText, moveAudio, setAudio } from "./audio.ts";
import { inTurn } from "./check.ts";
import { type Change, indent, refuse, replace, textOf } from "./text.ts";
import { partIn, sectionOf } from "./tree.ts";

/** A setting by its path, and its text or null to leave it out. */
export type Setting = readonly [path: string, text: string | null];
/** A clip of a section as it sounds. `n` is its number in the text, and `at` its place in the section. */
export interface Placed { n: number; at: Ratio; beats: number; sounds: Clip }
/** A piece of a clip. `from` and `to` are what it plays of the file, when it plays that once. */
export interface Piece { at: Ratio; beats: number; from: number; to: number; loops: boolean; reverse: boolean; gain: number; mute: boolean; fadeIn?: Fade; fadeOut?: Fade; settings: Setting[]; /** The markers of what it plays, or of its whole part of the file when that loops, and the beats of that. */ warp?: { pins: Pin[]; beats: Ratio } }
/** A place of the file in seconds, and the beats after the start of a clip where it is heard. */
export interface Pin { source: number; target: Ratio }
export interface Range { from: Ratio; to: Ratio }

/** The finest step of a place: 1/3840 note. */
export const FINE = ratio(1, 960);
const TINY = 1e-6, /** Beats that are too short for a clip. */ SHORT = 1 / 1920;
export const fine = (beats: number) => FINE.times(ratio(Math.round(beats * 960)));
export const timeText = (seconds: number) => `${+seconds.toFixed(6)}s`;
export const gainText = (db: number) => (db ? `${+db.toFixed(2)}db` : null);
const near = (a: number, b: number, by = 1e-4) => Math.abs(a - b) < by, whole = (c: Clip) => c.audio.frames / c.audio.sampleRate;
/** What a clip says to play from one place of its file to another. */
const bounds = (c: Clip, from: number, to: number): Setting[] => [["source_start", from < TINY ? null : timeText(from)], ["source_end", to > whole(c) - TINY ? null : timeText(to)]];
const fadeOf = (key: "fade_in" | "fade_out", f: Pick<Fade, "seconds" | "curve"> | undefined): Setting[] => (f ? [[`${key}.duration`, timeText(f.seconds)], [`${key}.curve`, f.curve === "linear" ? null : f.curve]] : [[`${key}.duration`, null]]);
/** A fade is never longer than what it is on. */
const down = (x: number) => Math.floor(x * 1e4 + 1e-6) / 1e4, fitted = (f: Fade | undefined, seconds: number) => (f && f.seconds > seconds ? { ...f, seconds: down(seconds) } : f);

/** Seconds of the song from one place of a clip to another. */
export const lasts = (song: Song, c: Clip, from: number, to: number) => { const at = c.start.value - song.start.value; return secondsAt(song, at + to) - secondsAt(song, at + from); };

/** The markers as they are written, or null without any. */
export const warpText = (pins: readonly Pin[]) => (pins.length ? `{ ${pins.map((p) => `${timeText(p.source)}: ${lengthText(p.target)}`).join("  ")} }` : null);
/** A clip that plays its part of the file once, to its end. */
export const once = (c: Clip): Clip => ({ ...c, loop: undefined, length: undefined });
/** The markers for another part of the file: from one place to another, along the direction of the clip. `start` is the beat of the first one. */
export function pinsIn(song: Song, c: Clip, from: number, to: number, start?: Ratio): Pin[] {
  const { warp = [] } = c, bare = once(c), place = (file: number) => (c.reverse ? c.to - file : file - c.from), file = (at: number) => Math.max(0, Math.min(whole(c), c.reverse ? c.to - at : c.from + at)), last = warp.at(-1);
  if (!last || from >= place(last.source) - TINY) return [];
  // Before its start the clip goes on at its own speed.
  const beat = (at: number) => fine(at < -TINY ? -beatsBefore(song, c, -at) : beatsFor(song, bare, Math.max(0, at))), begin = start ?? beat(from), out: Pin[] = from < -TINY ? [{ source: file(0), target: ZERO.minus(begin) }] : [];
  for (const { source, target } of warp) if (place(source) > from + TINY && place(source) <= to + TINY && target.compare(begin) > 0) out.push({ source, target: target.minus(begin) });
  if (to < place(last.source) - TINY) out.push({ source: file(to), target: beat(to).minus(begin) });
  return out;
}
/** Beats before a clip that some seconds of its file would take there. */
export function beatsBefore(song: Song, c: Clip, seconds: number): number {
  if (c.sourceTempo) return (seconds * c.sourceTempo.bpm) / 60;
  let [low, top] = [0, c.start.value - song.start.value];
  if (lasts(song, c, -top, 0) <= seconds * c.stretch) return top;
  for (let i = 0; i < 40; i++) { const mid = (low + top) / 2; if (lasts(song, c, -mid, 0) < seconds * c.stretch) low = mid; else top = mid; }
  return low;
}

/** Cuts a clip at places of its section. What a loop cuts in two gets a piece for each. */
export function cut(song: Song, clip: Placed, at: readonly Ratio[]): Piece[] {
  const { sounds: c } = clip, { loop } = c, spots = at.map((x) => x.minus(clip.at)).filter((x) => x.value > SHORT && x.value < clip.beats - SHORT).sort((a, b) => a.compare(b)).filter((x, i, all) => !i || x.compare(all[i - 1])), out: Piece[] = [];
  const all = takenIn(song, c, Math.min(clip.beats, beatsOf(song, c))), file = (place: number) => (c.reverse ? c.to - place : c.from + place);
  /** `place` is where the piece begins in the part of the file that the clip plays, along its direction. */
  const add = (from: Ratio, to: Ratio | null, place: number, used: number, settings: Setting[], loops = false, stop = c.to - c.from) => {
    const ends = loops ? [c.from, c.to] : [file(place), file(place + Math.max(0, used))], start = loop ? undefined : from, begin = loops && !from.n ? 0 : place;
    // The part of the file is another one, and so are the markers in it.
    if (c.warp && from.n) settings.push(["warp", warpText(pinsIn(song, c, place, stop, start))]);
    const pins = c.warp && { pins: pinsIn(song, c, begin, loops ? c.to - c.from : place + Math.max(0, used), start), beats: loops ? fine(beatsFor(song, once(c), c.to - c.from) - beatsFor(song, once(c), begin)) : to ? to.minus(from) : fine(clip.beats).minus(from) };
    out.push({ at: clip.at.plus(from), beats: (to ? to.value : clip.beats) - from.value, from: Math.min(...ends), to: Math.max(...ends), loops, reverse: c.reverse, gain: c.gain, mute: c.mute, settings, ...(pins && { warp: pins }) });
  };
  const rest = (from: Ratio, to: Ratio | null): Setting => ["length", to ? lengthText(to.minus(from)) : c.length ? lengthText(c.length.minus(from)) : null], bare: Setting = ["loop.repeat", null];
  const starts = (place: number): Setting => bounds(c, file(place), file(place))[c.reverse ? 1 : 0];
  [ZERO, ...spots].forEach((from, i) => {
    const to = spots[i] ?? null, end = to ? takenIn(song, c, to.value) : all;
    let here = from, taken = takenIn(song, c, from.value);
    if (!loop) { add(from, to, taken, end - taken, from.n ? [starts(taken), rest(from, to)] : to ? [rest(from, to)] : []); return; }
    const [a, b] = c.reverse ? [c.to - loop.to, c.to - loop.from] : [loop.from - c.from, loop.to - c.from], size = b - a;
    if (!from.n) { const once = end <= b + TINY; add(from, to, 0, end, to ? [...(once ? [bare] : []), rest(from, to)] : [], !once); return; }
    for (;;) {
      const pass = taken < b - TINY ? 0 : Math.floor((taken - b) / size + TINY) + 1, last = loop.count - 1, place = pass > last ? taken - last * size : pass ? a + taken - b - (pass - 1) * size : taken;
      const over = b + pass * size;
      if (pass >= last || (over >= end - TINY && place > a + TINY)) { add(here, to, place, end - taken, [bare, starts(place), rest(here, to)]); return; }
      if (place < a + TINY) {
        // The passes that are left, with what comes before the first of them.
        const left = loop.count - pass, start = file(place), edges = bounds(c, loop.from, loop.to), [low, high] = c.reverse ? [c.from, start] : [start, c.to];
        const [first, second] = [loop.from <= low + TINY ? null : edges[0][1], loop.to >= high - TINY ? null : timeText(loop.to)];
        add(here, to, place, 0, [["loop.repeat", left === Infinity ? "infinite" : String(left)], ["loop.source_start", first], ["loop.source_end", second], starts(place), rest(here, to)], true);
        return;
      }
      const next = fine(clip.at.value + beatsFor(song, c, over)).minus(clip.at);
      if (next.compare(here) > 0) add(here, next, place, over - taken, [bare, starts(place), bounds(c, loop.from, loop.to)[c.reverse ? 0 : 1], ["length", null]], false, b);
      [here, taken] = [next, over];
    }
  });
  // The fades stay at the two ends.
  out.forEach((p, i) => {
    const from = p.at.minus(clip.at).value, seconds = lasts(song, c, from, from + p.beats), first = !i, last = i === out.length - 1;
    if (first && c.fadeIn) p.fadeIn = fitted(c.fadeIn, seconds);
    if (last && c.fadeOut) p.fadeOut = fitted(c.fadeOut, seconds);
    if (c.fadeIn && p.fadeIn !== c.fadeIn) p.settings.push(...fadeOf("fade_in", p.fadeIn));
    if (c.fadeOut && p.fadeOut !== c.fadeOut) p.settings.push(...fadeOf("fade_out", p.fadeOut));
  });
  return out;
}
/** The pieces that lie in a range. */
export const within = (pieces: readonly Piece[], { from, to }: Range) => pieces.filter((p) => p.at.value >= from.value - TINY && p.at.value + p.beats <= to.value + SHORT);
export const moved = (p: Piece, at: Ratio): Piece => ({ ...p, at });
export const louder = (p: Piece, gain: number): Piece => ({ ...p, gain, settings: [...p.settings, ["gain", gainText(gain)]] });
export const muted = (p: Piece, mute: boolean): Piece => ({ ...p, mute, settings: [...p.settings, ["mute", mute ? "true" : null]] });
/** Plays a piece from its end to its start. The fades change their sides. */
export function turned(p: Piece, c: Clip): Piece {
  const settings: Setting[] = [["reverse", p.reverse ? null : "true"]];
  if (!p.loops) settings.push(...bounds(c, p.from, p.to), ["length", null]);
  const { pins, beats } = p.warp ?? { pins: [], beats: ZERO }, [first, end] = p.loops ? [c.from, c.to] : [p.from, p.to];
  // What was heard at a beat is now as far from the end.
  const back = pins.length ? [...pins.filter((x) => x.target.compare(beats) < 0).map((x) => ({ source: x.source, target: beats.minus(x.target) })).reverse(), { source: p.reverse ? end : first, target: beats }] : [];
  if (p.warp) settings.push(["warp", warpText(back)]);
  if (p.fadeIn || p.fadeOut) settings.push(...fadeOf("fade_in", p.fadeOut), ...fadeOf("fade_out", p.fadeIn));
  return { ...p, ...(p.warp && { warp: { pins: back, beats } }), reverse: !p.reverse, settings: [...p.settings, ...settings], fadeIn: p.fadeOut, fadeOut: p.fadeIn };
}
/** Plays the sound of a piece some times. 1 plays it once, and Infinity needs the `length` in beats that it goes on for. */
export function repeated(p: Piece, c: Clip, times: number, length?: Ratio): Piece {
  const more: Setting[] = times > 1 ? [["loop.repeat", times === Infinity ? "infinite" : String(times)]] : [["loop.repeat", null]];
  return { ...p, loops: times > 1, settings: [...p.settings, ...(p.loops ? [] : bounds(c, p.from, p.to)), ...(p.warp && !p.loops ? [["warp", warpText(p.warp.pins)] as const] : []), ...more, ["length", length ? lengthText(length) : null]] };
}

/** Whether a clip goes on with the sound of another one, right after it. */
export const follows = (song: Song, a: Placed, b: Placed) => { const x = a.sounds, y = b.sounds; return near(a.at.value + a.beats, b.at.value) && !x.loop && !y.loop && x.audio.sha256 === y.audio.sha256 && x.reverse === y.reverse && x.stretch === y.stretch && x.sourceTempo?.bpm === y.sourceTempo?.bpm && near(placeIn(x, takenIn(song, x, a.beats)), placeIn(y, 0)); };
/** The settings that make the first of some clips play what all of them do, or null when they are not parts of one sound. */
export function joined(song: Song, clips: readonly Placed[]): { keep: number; drop: number[]; settings: Setting[] } | null {
  const all = [...clips].sort((a, b) => a.at.compare(b.at)), one = all[0], last = all.at(-1);
  if (!last || last === one) return null;
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1], b = all[i], [x, y] = [a.sounds, b.sounds];
    if (!follows(song, a, b) || x.gain !== y.gain || x.mute !== y.mute || x.transpose !== y.transpose || x.formant !== y.formant || x.fadeOut?.seconds || y.fadeIn?.seconds) return null;
  }
  const pins = all.some((x) => x.sounds.warp) ? [["warp", warpText(joinedPins(song, all))] as const] : [];
  const { sounds: c } = one, { sounds: z } = last, length = z.length ? lengthText(last.at.plus(z.length).minus(one.at)) : null;
  return { keep: one.n, drop: all.slice(1).map((x) => x.n), settings: [c.reverse ? ["source_start", bounds(c, z.from, c.to)[0][1]] : ["source_end", bounds(c, c.from, z.to)[1][1]], ["length", length], ...pins, ...fadeOf("fade_out", z.fadeOut)] };
}
/** The markers of clips that go on with each other. Where they meet there is one only when the speed changes there. */
function joinedPins(song: Song, all: readonly Placed[]): Pin[] {
  const [{ at, sounds: c }] = all, begin = c.reverse ? c.to : c.from, out: (Pin & { cut?: boolean; /** The clip had no marker after this. */ free?: boolean })[] = [];
  all.forEach((x, i) => {
    const s = x.sounds, later = x.at.minus(at), next = all[i + 1], used = next ? takenIn(song, s, x.beats) : s.to - s.from, last = s.warp?.at(-1);
    for (const p of s.warp ?? []) if ((s.reverse ? s.to - p.source : p.source - s.from) < used - TINY * 2 || !next) out.push({ source: p.source, target: p.target.plus(later) });
    if (next) out.push({ source: next.sounds.reverse ? next.sounds.to : next.sounds.from, target: next.at.minus(at), cut: true, free: !last || (s.reverse ? s.to - last.source : last.source - s.from) < used - TINY * 2 });
  });
  for (let i = out.length - 1; i >= 0; i--) if (out[i].cut) {
    const p = out[i], a = out[i - 1] ?? { source: begin, target: ZERO }, b = out[i + 1];
    if (!b ? p.free : Math.abs(a.source + ((p.target.value - a.target.value) * (b.source - a.source)) / (b.target.value - a.target.value) - p.source) < 3 * TINY) out.splice(i, 1);
  }
  return out;
}
/** The fades that lead from one clip to the next where both sound, or null when there is no such place. */
export function crossing(song: Song, clips: readonly Placed[]): Map<number, Setting[]> | null {
  const [a, b, more] = [...clips].sort((x, y) => x.at.compare(y.at));
  if (!b || more) return null;
  const end = a.at.value + a.beats, over = end - b.at.value;
  if (over < TINY || b.at.value < a.at.value + TINY || b.at.value + b.beats < end + TINY) return null;
  const from = b.at.value - a.at.value, seconds = down(lasts(song, a.sounds, from, a.beats)), curve = "equal_power" as const, left = lasts(song, a.sounds, 0, a.beats) - seconds, right = lasts(song, b.sounds, 0, b.beats) - seconds;
  if (seconds <= 0) return null;
  const shorter = (key: "fade_in" | "fade_out", f: Fade | undefined, most: number) => (f && f.seconds > most ? fadeOf(key, fitted(f, Math.max(0, most))) : []);
  return new Map([[a.n, [...fadeOf("fade_out", { seconds, curve }), ...shorter("fade_in", a.sounds.fadeIn, left)]], [b.n, [...fadeOf("fade_in", { seconds, curve }), ...shorter("fade_out", b.sounds.fadeOut, right)]]]);
}

/** The text of a clip with another place and other settings. */
export function clipText(text: string, at: string | null, settings: readonly Setting[]): string {
  const before = "section A 1 { V { audio { ", source = `${before}${text} } } }`, clip = (f: ReturnType<typeof parse>["file"]) => clipsIn(partIn(sectionOf(f, "A"), "V"))[0] ?? refuse("gone");
  const changes = inTurn(source, [...(at === null ? [] : [(_: string, f: Parameters<typeof clip>[0]) => moveAudio(clip(f), at)]), ...settings.map(([path, value]) => (s: string, f: Parameters<typeof clip>[0]) => setAudio(s, clip(f), path, value))]);
  let next = source;
  for (const c of changes) next = next.slice(0, c.from) + c.text + next.slice(c.to);
  return textOf(next, clip(parse(next).file));
}
/** Many markers get lines of their own. */
const tidy = (text: string, settings: readonly Setting[], space: string) => (!settings.some(([path]) => path === "warp") ? text : text.replace(/\bwarp \{([^{}]*)\}/, (all, body: string) => {
  const list = body.match(/[^\s:]+:\s*\S+/g) ?? [];
  return list.length < 5 ? all : `warp {\n${Array.from({ length: Math.ceil(list.length / 4) }, (_, i) => `${space}  ${list.slice(4 * i, 4 * i + 4).join("  ")}`).join("\n")}\n${space}}`;
}));
/** Puts pieces in place of clips, by their number. An empty list takes a clip out. `more` are texts of clips that come last. */
export function putPieces(source: string, place: Where, pieces: ReadonlyMap<number, readonly { at: string | null; settings: readonly Setting[] }[]>, more: readonly string[] = []): Change[] {
  return each(source, place, [(s, clips) => {
    const all = [...pieces].flatMap(([n, list]) => { const c: A.Clip = clips[n] ?? refuse("gone"); return list.length ? replace(c, list.map((p) => tidy(clipText(textOf(s, c), p.at, p.settings), p.settings, indent(s, c.from))).join(`\n${indent(s, c.from)}`)) : []; }), last = clips.at(-1);
    return more.length && last ? [...all, { from: last.to, to: last.to, text: more.map((x) => `\n${indent(s, last.from)}${x}`).join("") }] : all;
  }], [...numbersOf(new Map([...pieces].filter(([, list]) => list.length)), Math.max(...pieces.keys(), 0) + 1)].filter(([n]) => pieces.get(n)?.length === 0).map(([, [n]]) => n));
}
/** The numbers of what `putPieces` puts there, one list for each clip. */
export function numbersOf(pieces: ReadonlyMap<number, readonly unknown[]>, count: number): Map<number, number[]> {
  const out = new Map<number, number[]>();
  for (let n = 0, at = 0; n < count; n++) { const size = pieces.get(n)?.length ?? 1; out.set(n, Array.from({ length: size }, (_, i) => at + i)); at += size; }
  return out;
}

/** The loudest and the most silent sample of each step of a file, by channel. */
export interface Peaks { rate: number; step: number; channels: { low: Float32Array; high: Float32Array }[] }
/** The highest level of a file between two times, from 0. */
export function peakIn({ rate, step, channels }: Peaks, from: number, to: number): number {
  let most = 0;
  const a = Math.max(0, Math.floor((from * rate) / step)), b = Math.ceil((to * rate) / step);
  for (const { low, high } of channels) for (let i = a; i < Math.min(b, low.length); i++) most = Math.max(most, high[i], -low[i]);
  return most;
}
/** What `strip silence` asks for. Times are in seconds. */
export interface Quiet { /** Decibels. */ level: number; least: number; before: number; after: number }
/** The places of a clip, as parts of the section, that are louder than a level. */
export function soundsIn(song: Song, clip: Placed, peaks: Peaks, { level, least: gap, before, after }: Quiet): Range[] {
  const { sounds: c } = clip, floor = 10 ** ((level - c.gain) / 20), step = 0.005, from = c.start.value - song.start.value, begin = secondsAt(song, from), all = lasts(song, c, 0, clip.beats), loud: [number, number][] = [];
  // Along the clock of the song, as the times are heard there.
  const beatAt = (seconds: number) => (seconds <= 0 ? 0 : seconds >= all ? clip.beats : beatsFrom(song, from, begin + seconds) - from);
  let last = 0;
  for (let t = 0; t < all - TINY; t += step) {
    const next = takenIn(song, c, beatAt(Math.min(all, t + step))), ends = [placeIn(c, last), placeIn(c, next)];
    last = next;
    if (peakIn(peaks, Math.min(...ends), Math.max(...ends)) <= floor) continue;
    const before = loud.at(-1), end = Math.min(all, t + step);
    if (before && t - before[1] < Math.max(gap, step)) before[1] = end; else loud.push([t, end]);
  }
  const kept: [number, number][] = [];
  for (const [a, b] of loud) { const x = Math.max(0, a - before), y = Math.min(all, b + after), o = kept.at(-1); if (o && x <= o[1] + TINY) o[1] = y; else kept.push([x, y]); }
  const end = fine(clip.at.value + clip.beats);
  return kept.map(([a, b]) => ({ from: a <= 0 ? clip.at : fine(clip.at.value + beatAt(a)), to: b >= all - TINY ? end : least(end, fine(clip.at.value + beatAt(b))) })).filter((r) => r.to.value - r.from.value > SHORT);
}
function beatsFrom(song: Song, low: number, seconds: number): number {
  let high = low + 1;
  while (secondsAt(song, high) < seconds) high = low + (high - low) * 2;
  for (let i = 0; i < 40; i++) { const mid = (low + high) / 2; if (secondsAt(song, mid) < seconds) low = mid; else high = mid; }
  return high;
}
