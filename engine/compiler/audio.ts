// Audio clips of a part (spec §41, §64).
import type * as A from "./ast.ts";
import { evaluate } from "./convert.ts";
import { hint } from "./diagnostics.ts";
import { Ratio, ratio, ZERO, noteLength } from "./ratio.ts";
import type { AudioInfo, Clip, Comp, Fade, Song } from "./song.ts";
import { type Context, describe, fail, inBeats, plain, type Scope, type Value, valued } from "./values.ts";

/** What a file has, why it cannot be used, or undefined when there is none. */
export type FindAudio = (path: string) => AudioInfo | string | undefined;
/** A clip as it is written, with its place in the section. */
export interface PlacedClip { at: Ratio; clip: A.Clip; scope: Scope }
/** Takes as they are written, with their places in the section. */
export interface PlacedComp { node: A.Takes; takes: { node: A.Take; clips: PlacedClip[] }[]; rows: { at: Ratio; node: A.CompRow }[]; crossfade?: A.Expr; scope: Scope }

const KEYS = ["length", "source_start", "source_end", "gain", "mute", "reverse", "stretch", "source_tempo", "transpose", "formant", "loop", "warp", "fade_in", "fade_out"];
const CURVES = ["linear", "equal_power", "ease_in", "ease_out"] as const;
/** A time may miss the end of a file by less than a sample. */
const NEAR = 1e-6;

/** The place of `bar.beat` in a section, or undefined outside of it. */
export function positionOf(text: string, bar: Ratio, beat: Ratio, bars: number): Ratio | undefined {
  const [, b, step, sign, more] = text.match(/^(\d+)\.(\d+)(?:([+-])(.+))?$/)!, moved = more ? noteLength(more) : ZERO, inside = beat.times(ratio(Number(step) - 1));
  const start = bar.times(ratio(Number(b) - 1)).plus(inside).plus(sign === "-" ? new Ratio(-moved.n, moved.d) : moved);
  return !Number(b) || !Number(step) || inside.compare(bar) >= 0 || start.n < 0 || start.compare(bar.times(ratio(bars))) >= 0 ? undefined : start;
}

type Bars = Pick<Song, "sections" | "meters">;
/** The section that plays at a place, or the one next to it, and the length of its bar and beat. */
export function barsAt(song: Bars, at: Ratio) {
  const section = song.sections.findLast((s) => s.start.compare(at) <= 0) ?? song.sections[0], meter = song.meters.findLast((m) => m.at.compare(section?.start ?? ZERO) <= 0);
  const beat = ratio(4, meter?.denominator ?? 4);
  return { section, bar: beat.times(ratio(meter?.numerator ?? 4)), beat };
}
/** The place of `bar.beat` in the song (spec §41.1), or undefined where there is none. The last meter goes on after the end. */
export function positionInSong(text: string, song: Bars & Pick<Song, "start">): Ratio | undefined {
  const [, b, step] = text.match(/^(\d+)\.(\d+)/)!, number = Number(b), section = song.sections.findLast((s) => s.startBar <= number);
  if (!section || !Number(step)) return;
  const { bar, beat } = barsAt(song, section.start);
  if (beat.times(ratio(Number(step) - 1)).compare(bar) >= 0) return;
  const [, sign, more] = text.match(/([+-])(.+)$/) ?? [], moved = more ? noteLength(more) : ZERO;
  const at = section.start.plus(bar.times(ratio(number - section.startBar))).plus(beat.times(ratio(Number(step) - 1))).plus(sign === "-" ? new Ratio(-moved.n, moved.d) : moved);
  return at.compare(song.start) < 0 ? undefined : at;
}

/** The clip with its file. `start` is its place in the song. */
export function clipOf({ clip, scope }: PlacedClip, start: Ratio, find: FindAudio, context: Context): Clip {
  const path = clip.file.value, parts = path.split("/");
  if (/[\\:\p{Cc}]/u.test(path) || parts.some((p) => !p || p === "." || p === "..")) return fail(scope, clip.file, "asset", "This needs the path of a file beside the song, like \"audio/verse.wav\"");
  const info = find(path);
  if (typeof info !== "object") return fail(scope, clip.file, "asset", info ?? `There is no audio file ${path}`);
  const seconds = info.frames / info.sampleRate;

  type Read = Record<string, (v: Value, at: A.Span) => void>;
  const settings = (s: A.Settings<A.Warp>, read: Read, blocks: Record<string, (s: A.Settings) => void> = {}) => {
    const seen = new Set<string>();
    for (const i of valued(s, scope)) {
      const key = i.name.text, known = [...Object.keys(read), ...Object.keys(blocks), ...(read === main ? ["warp"] : [])];
      if (key === "warp_markers") fail(scope, i.name, "unsupported", `A song writes warp { 0.5s: 1/4 } and not ${key}`);
      if (!known.includes(key)) fail(scope, i.name, "unknown", `There is no setting ${key}${hint(key, known)}`);
      if (seen.has(key)) fail(scope, i.name, "twice", `There is another ${key}`);
      seen.add(key);
      if (i.value.kind === "warp") { warp = i.value; continue; }
      if (key === "warp") fail(scope, i.value, "type", "warp takes a block like warp { 0.5s: 1/4 }");
      if (i.value.kind === "settings") { if (blocks[key]) blocks[key](i.value); else fail(scope, i.value, "type", `${key} takes a value and not a block`); continue; }
      if (!read[key]) fail(scope, i.value, "type", `${key} takes a block`);
      read[key](evaluate(i.value, scope, context), i.value);
    }
  };
  let warp: A.Warp | undefined;
  const time = (v: Value, at: A.Span) => (v.t !== "unit" || v.unit !== "s" ? fail(scope, at, "type", `This needs a time like 1.5s, not ${describe(v)}`) : v.v < 0 ? fail(scope, at, "range", "A time is at least 0s") : v.v);
  const said = (n: number) => `${Number(n.toFixed(3))}s`;

  let length: Ratio | undefined, from = 0, to = seconds, end: A.Span = clip.file, gain = 0, mute = false, reverse = false, stretch = 1, sourceTempo: Clip["sourceTempo"], transpose = 0, formant = 0;
  /** `stretch` and `source_tempo` say the same thing in two ways. */
  let long: string | undefined;
  const once = (key: string, at: A.Span) => { if (long) fail(scope, at, "arguments", `A clip has either stretch or source_tempo, and there is ${long} already`); long = key; };
  const semitones = (key: string, v: Value, at: A.Span) => { const n = v.t === "unit" && v.unit === "st" ? v.v : fail(scope, at, "type", `${key} needs semitones like 2st, not ${describe(v)}`); return Math.abs(n) <= 12 ? n : fail(scope, at, "range", `${key} is from -12st to 12st`); };
  let loop: { from?: number; to?: number; count?: number; crossfade: number; node: A.Settings } | undefined;
  const fades: { fade_in?: Fade; fade_out?: Fade } = {};
  const fade = (key: keyof typeof fades) => (s: A.Settings) => {
    let duration: number | undefined, curve: Fade["curve"] = "linear";
    settings(s, {
      duration: (v, at) => { duration = time(v, at); },
      curve: (v, at) => { curve = v.t === "name" ? CURVES.find((c) => c === v.v) ?? fail(scope, at, "type", `This is one of ${CURVES.join(", ")}`) : fail(scope, at, "type", `This is one of ${CURVES.join(", ")}`); },
    });
    if (duration === undefined) return fail(scope, s, "arguments", `${key} needs a duration, like duration: 5ms`);
    fades[key] = { seconds: duration, curve, source: { file: scope.module.uri, from: s.from, to: s.to } };
  };
  const main: Read = {
    length: (v, at) => { const beats = inBeats(v, context); length = !beats ? fail(scope, at, "type", `length needs a length like 4bars or 1/2, not ${describe(v)}`) : beats.n <= 0 ? fail(scope, at, "range", "A length is more than 0") : beats; },
    source_start: (v, at) => { from = time(v, at); end = at; },
    source_end: (v, at) => { to = time(v, at); end = at; },
    gain: (v, at) => { gain = v.t === "unit" && v.unit === "db" ? v.v : fail(scope, at, "type", `gain needs decibels like -2db, not ${describe(v)}`); },
    mute: (v, at) => { mute = v.t === "bool" ? v.v : fail(scope, at, "type", "This is true or false"); },
    reverse: (v, at) => { reverse = v.t === "bool" ? v.v : fail(scope, at, "type", "This is true or false"); },
    stretch: (v, at) => { once("stretch", at); const n = plain(v) ?? fail(scope, at, "type", `stretch needs a number like 1.25, not ${describe(v)}`); stretch = n >= 0.5 && n <= 2 ? n : fail(scope, at, "range", "stretch is from 0.5 to 2"); },
    source_tempo: (v, at) => { once("source_tempo", at); const n = (v.t === "unit" && v.unit === "bpm" ? v.v : plain(v)) ?? fail(scope, at, "type", `source_tempo needs a number like 120, not ${describe(v)}`); sourceTempo = { bpm: n > 0 ? n : fail(scope, at, "range", "source_tempo is more than 0"), source: { file: scope.module.uri, from: at.from, to: at.to } }; },
    transpose: (v, at) => { transpose = semitones("transpose", v, at); },
    formant: (v, at) => { formant = semitones("formant", v, at); },
  };
  if (clip.settings) settings(clip.settings, main, {
    loop: (node) => {
      const l: NonNullable<typeof loop> = loop = { crossfade: 0, node };
      settings(node, {
        source_start: (v, at) => { l.from = time(v, at); }, source_end: (v, at) => { l.to = time(v, at); }, crossfade: (v, at) => { l.crossfade = time(v, at); },
        repeat: (v, at) => { l.count = v.t === "name" && v.v === "infinite" ? Infinity : v.t === "int" && v.v >= 1 && v.v < 2 ** 32 ? v.v : fail(scope, at, "range", "repeat is a whole number from 1, or infinite"); },
      });
    },
    fade_in: fade("fade_in"), fade_out: fade("fade_out"),
  });
  if (to > seconds + NEAR) fail(scope, end, "range", `${path} has only ${said(seconds)}`);
  to = Math.min(to, seconds);
  if (to <= from) fail(scope, end, "range", from >= seconds ? `${path} has only ${said(seconds)}` : "source_end is after source_start");
  let turns: Clip["loop"];
  if (loop) {
    const { node, crossfade, count } = loop, a = loop.from ?? from, b = loop.to ?? to;
    if (count === undefined) return fail(scope, node, "arguments", "loop needs repeat, like repeat: 4");
    if (a < from - NEAR || b > to + NEAR) return fail(scope, node, "range", `The loop is outside of the part from ${said(from)} to ${said(to)} that the clip plays`);
    if (b <= a) return fail(scope, node, "range", "source_end of the loop is after its source_start");
    if (crossfade > (b - a) / 2) return fail(scope, node, "range", `crossfade is at most half of the loop, ${said((b - a) / 2)}`);
    if (count === Infinity && !length) return fail(scope, node, "arguments", "A loop with repeat: infinite needs the length of the clip");
    turns = { from: Math.max(a, from), to: Math.min(b, to), count, crossfade };
  }
  const marks: NonNullable<Clip["warp"]> = [];
  for (const m of warp?.items ?? []) if (m.kind === "marker") {
    const source = time(evaluate(m.source, scope, context), m.source), value = evaluate(m.target, scope, context), target = inBeats(value, context) ?? fail(scope, m.target, "type", `A marker needs a length like 1/4, not ${describe(value)}`), last = marks.at(-1);
    if (source < from - NEAR || source > to + NEAR) return fail(scope, m.source, "range", `The marker is outside of the part from ${said(from)} to ${said(to)} that the clip plays`);
    // The start of the clip is always where it is.
    const [far, near] = reverse ? [(last?.source ?? to) - source, "before"] : [source - (last?.source ?? from), "after"];
    if (far <= NEAR) return fail(scope, m.source, "range", `The marker needs a time ${near} ${said(last?.source ?? (reverse ? to : from))}`);
    if (target.compare(last?.target ?? ZERO) <= 0) return fail(scope, m.target, "range", last ? "The marker is not after the one before it" : "The marker is not after the start of the clip");
    marks.push({ source: Math.min(Math.max(source, from), to), target, at: { file: scope.module.uri, from: m.from, to: m.to } });
  }
  return { start, ...(length && { length }), path, audio: info, from, to, gain, mute, reverse, stretch, ...(sourceTempo && { sourceTempo }), transpose, formant, ...(turns && { loop: turns }), ...(marks.length && { warp: marks }), ...(fades.fade_in && { fadeIn: fades.fade_in }), ...(fades.fade_out && { fadeOut: fades.fade_out }), sources: [{ file: scope.module.uri, from: clip.from, to: clip.to }] };
}
/** Checks what `takes` says. `placeOf` gives the place of a position in the section. */
export function takesOf(node: A.Takes, scope: Scope, clipsOf: (items: A.Take["items"]) => PlacedClip[], placeOf: (at: A.Atom) => Ratio): PlacedComp {
  const say = (code: "twice" | "unknown" | "bars", message: string, at: A.Span) => scope.module.report.add(code, message, at.from, at.to);
  const takes: PlacedComp["takes"] = [], names = () => takes.map((t) => t.node.name.text);
  let comp: A.Comp | undefined, crossfade: A.Expr | undefined;
  for (const i of node.items) {
    if (i.kind === "take") { if (names().includes(i.name.text)) say("twice", `There is another take ${i.name.text}`, i.name); else takes.push({ node: i, clips: clipsOf(i.items) }); }
    if (i.kind === "comp") { if (comp) say("twice", "There is another comp", i); else comp = i; }
    if (i.kind === "crossfade") { if (crossfade) say("twice", "There is another crossfade", i); else crossfade = i.value; }
  }
  if (!comp || !comp.items.length) return fail(scope, comp ?? node, "arguments", "takes needs a comp that says which take is heard, like comp { 1.1 A }");
  const rows: PlacedComp["rows"] = [];
  for (const row of comp.items) if (row.kind === "row") {
    const at = placeOf(row.at), { text } = row.take;
    if (rows.length && at.compare(rows.at(-1)!.at) <= 0) { say("bars", `${row.at.text} is not after the line before it`, row.at); continue; }
    if (text !== "_" && !names().includes(text)) { say("unknown", `There is no take ${text}${hint(text, names())}`, row.take); continue; }
    rows.push({ at, node: row });
  }
  return { node, takes, rows, ...(crossfade && { crossfade }), scope };
}
/** The takes with their files. `start` is the start of the section in the song. */
export function compOf({ node, takes, rows, crossfade, scope }: PlacedComp, start: Ratio, clip: (placed: PlacedClip) => Clip | undefined, context: Context): Comp {
  const source = ({ from, to }: A.Span) => ({ file: scope.module.uri, from, to });
  let seconds = 0.005;
  if (crossfade) { const v = evaluate(crossfade, scope, context); seconds = v.t !== "unit" || v.unit !== "s" ? fail(scope, crossfade, "type", `crossfade needs a time like 10ms, not ${describe(v)}`) : v.v < 0 ? fail(scope, crossfade, "range", "A time is at least 0s") : v.v; }
  return {
    takes: takes.map((t) => ({ name: t.node.name.text, clips: t.clips.flatMap((c) => clip(c) ?? []), source: source(t.node) })),
    rows: rows.map((r) => ({ at: start.plus(r.at), take: r.node.take.text === "_" ? null : r.node.take.text, source: source(r.node) })), crossfade: seconds, sources: [source(node)],
  };
}
export { KEYS as CLIP_KEYS };
