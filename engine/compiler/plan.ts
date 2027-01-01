// Turns a compiled song into the plan of the engine and the plugins it needs. engine/README.md describes the plan.
import type { Automation, Channel as PlanChannel, Curve, Key, Note, Plan, PlanPlugin, Value, Words } from "../host/types.ts";
import { between } from "./automation.ts";
import type { CatalogEntry } from "./catalog.ts";
import { CODES, type Diagnostic, hint } from "./diagnostics.ts";
import type { Ease, Source } from "./events.ts";
import { random } from "./ids.ts";
import { MASTER } from "./mix.ts";
import type { Ratio } from "./ratio.ts";
import type { AudioInfo, Channel, Clip, Comp, Control, Device, Envelope, Fade, Level, Lfo, Lyric, Performance, Segment, Song, Tap, Track } from "./song.ts";
import { type SlotFiles, stateBytes } from "./state.ts";
import { MOST_STEPS, type Pace, stepsOf, takenAt } from "./warp.ts";

/** Something the engine cannot play as written. An error is left out of the plan, and the rest plays. */
export type Problem = Omit<Diagnostic, "line" | "column">;
/** A plugin of the plan. `module` is a `builtin:` effect or the module of the catalog. */
/** `state` is CBOR, `files` has the SHA-256 of each file of it, and `slots` those of the files of the user. */
export interface PlanSource { id: string; module: string; params: Record<string, Value>; state?: Uint8Array; files?: Record<string, string>; slots?: SlotFiles }
/** A sound that is made from a file before the engine gets it (spec §64.3). The clip then plays it as it is. */
export interface AudioChange {
  /** Seconds of the file. The count of the loop is finite. */
  from: number; to: number; reverse: boolean; loop: [from: number, to: number, count: number, crossfade: number] | null;
  /** The length of what is made. */
  seconds: number;
  /** Seconds of what is made, and of the sound behind the loop that is heard there. The speed is the same between two places. */
  map: [made: number, taken: number][];
  /** Semitones. */
  transpose: number; formant: number;
}
/** A file, as it is or changed. */
export type PlanAudio = AudioInfo & { path: string; change?: AudioChange };
export interface Built {
  plan: Plan;
  sources: PlanSource[];
  /** Name of the track behind each of `plan.tracks`. A lane that only ducks has the name of its track. */
  tracks: string[];
  /** The sounds that `plan.clips` count, each one once. */
  audio: PlanAudio[];
  /** Seconds that clips go on after the end of the song. */
  rest: number;
  /** When each channel of the song is muted. */
  mutes: ReadonlyMap<string, Curve>;
  problems: Problem[];
}

const FADES: Fade["curve"][] = ["linear", "equal_power", "ease_in", "ease_out"];
/** Seconds of the file that a clip plays, before anything changes its length. */
export const soundOf = ({ from, to, loop }: Clip) => to - from + (loop ? (loop.count - 1) * (loop.to - loop.from) : 0);
/** A part of a comp in seconds. `rise` and `fall` are the halves of the crossfades at its ends. */
export interface CompPart { take: string | null; from: number; to: number; rise: number; fall: number }
/** The parts of a comp, with the silence before its first line. Lines with the same take are one part (spec §64.10). */
export function partsOf({ rows, crossfade }: Pick<Comp, "rows" | "crossfade">, secondsAt: (at: Ratio) => number): CompPart[] {
  const starts: { take: string | null; from: number }[] = [{ take: null, from: -Infinity }];
  for (const r of rows) if (r.take !== starts.at(-1)!.take) starts.push({ take: r.take, from: secondsAt(r.at) });
  const end = (i: number) => starts[i + 1]?.from ?? Infinity, half = starts.map((p, i) => (i ? Math.min(crossfade, p.from - starts[i - 1].from, end(i) - p.from) / 2 : 0));
  return starts.map(({ take, from }, i) => ({ take, from, to: end(i), rise: half[i], fall: half[i + 1] ?? 0 }));
}
/** Seconds of the fade where a file is cut, and how far two places may be from each other and still be the same one. */
const CUT = 0.003, SAME = 1e-4, /** Seconds that the digits of written times may move a sound. It is less than a tenth of a sample. */ DIGITS = 2e-6;
/** The place in its file, in seconds, where a clip is after it used `taken` seconds of sound. A pass that is over is at the end of its loop. */
export function placeIn({ from, to, reverse, loop }: Pick<Clip, "from" | "to" | "reverse" | "loop">, taken: number): number {
  const place = (s: number) => (reverse ? to - s : from + s);
  if (!loop) return place(taken);
  const [a, b] = reverse ? [to - loop.to, to - loop.from] : [loop.from - from, loop.to - from], rest = taken - b - (loop.count - 1) * (b - a), pass = (taken - b) % (b - a);
  return place(taken - b <= SAME ? taken : rest >= -SAME ? b + rest : pass < SAME ? b : a + pass);
}
const EASES: Ease[] = ["step", "linear", "ease_in", "ease_out", "ease_in_out"], STEP = 0, LINEAR = 1;
/** Keys of the drum sounds: spec §40.7 with a closed `Hat`, and two more that SoraotoDrums has. */
export const DRUMS: Record<string, number> = { Kick: 36, Snare: 38, Hat: 42, LowTom: 45, MidTom: 47, HighTom: 50, Crash: 49, Ride: 51, Rim: 37, Clap: 39, Cowbell: 56, Tambourine: 54, Shaker: 82, OpenHat: 46, FloorTom: 43, PedalHat: 44, Splash: 55, China: 52, RideBell: 53, HighBongo: 60, LowBongo: 61, MuteConga: 62, HighConga: 63, LowConga: 64, HighTimbale: 65, LowTimbale: 66, HighAgogo: 67, LowAgogo: 68, Cabasa: 69, Maracas: 70, Guiro: 74, Claves: 75, HighBlock: 76, LowBlock: 77, MuteTriangle: 80, Triangle: 81 };
/** The General MIDI key of a drum hit, or undefined for a sound of its own. */
export const drumKey = (e: Performance): number | undefined => (e.drum === "Hat" && e.articulation === "open" ? 46 : Object.hasOwn(DRUMS, e.drum!) ? DRUMS[e.drum!] : undefined);
/** Pedals and the switch of an instrument that has them. */
const PEDALS: Record<string, string> = { "pedal.sustain": "sustain_pedal", "pedal.sostenuto": "sostenuto_pedal", "pedal.una_corda": "una_corda_pedal", "pedal.half_pedal": "half_pedal" };
/** Expressions that a note begins with. The pitch goes on along its curve. */
const EXPRESSIONS = { pressure: 2, timbre: 3, expression: 4, pan: 5 } as const, PITCH = 1;
/** Decibels of nothing. */
const SILENT = -200;
/** Changes of one parameter that an LFO may make when the engine cannot run it itself. */
const MOST = 200_000;

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const audible = (db: number) => Math.max(SILENT, db);

/** The value of a curve at a beat. Before its first key it has the value of that key. `left` is what it comes from. */
export function valueOf(c: Curve, beat: number, left = false): number {
  if (typeof c !== "object") return Number(c);
  let i = 0;
  for (let high = c.length; high - i > 1;) { const middle = (i + high) >> 1; if (left ? c[middle][0] < beat : c[middle][0] <= beat) i = middle; else high = middle; }
  const [from, a, shape] = c[i], next = c[i + 1];
  if (left && shape !== STEP && next?.[0] === beat) return Number(next[1]);
  return shape === STEP || !next || beat <= from ? Number(a) : between(Number(a), Number(next[1]), (beat - from) / (next[0] - from), EASES[shape]);
}
const moves = (c: Curve): c is Key[] => typeof c === "object";
/** Beats at which a curve bends. A part that is not straight gets some more. */
export const beatsOf = (c: Curve): number[] => (moves(c) ? c.flatMap((k, i) => (k[2] > LINEAR && c[i + 1] ? Array.from({ length: 16 }, (_, n) => k[0] + ((c[i + 1][0] - k[0]) * n) / 16) : [k[0]])) : []);
/** Straight lines through `f`, which may jump at the given beats. */
function drawn(beats: number[], f: (beat: number, left: boolean) => number): Curve {
  const out: Key[] = [];
  for (const beat of [...new Set([0, ...beats])].sort((a, b) => a - b)) {
    const a = f(beat, true), b = f(beat, false);
    if (out.length && a !== b) out.push([beat, a, LINEAR]);
    out.push([beat, b, LINEAR]);
  }
  return out;
}
/** Decibels of a channel that may be silent. */
export const loud = (gain: Curve, mute: Curve): Curve => (mute === 0 ? combined(gain, 0, audible) : combined(gain, mute, (g, m) => (m ? SILENT : audible(g))));
export const placed = (pan: Curve, balance: Curve): Curve => combined(pan, balance, (a, b) => clamp(a + b, -1, 1));
/** Makes one curve of two. One that stands still keeps the shape of the other. */
function combined(a: Curve, b: Curve, f: (a: number, b: number) => number): Curve {
  if (!moves(a) || !moves(b)) return moves(a) ? a.map(([beat, v, s]): Key => [beat, f(Number(v), Number(b)), s]) : moves(b) ? b.map(([beat, v, s]): Key => [beat, f(Number(a), Number(v)), s]) : f(Number(a), Number(b));
  return drawn([...beatsOf(a), ...beatsOf(b)], (beat, left) => f(valueOf(a, beat, left), valueOf(b, beat, left)));
}

/** One curve of what the sections write, in beats of the engine. `rest` holds where nothing is written. */
export function joined(segments: Segment[], rest: Curve, song: Song): Curve {
  const keys: Key[] = [], length = song.end.minus(song.start).value, put = (beat: number, v: Segment["a"], shape: number) => {
    const value = typeof v === "boolean" ? Number(v) : v, before = keys.at(-1);
    // A key that says nothing new is left out.
    if (before && before[2] === STEP && shape === STEP && before[1] === value) return;
    keys.push([beat, value, shape]);
  }, still = (beat: number) => (typeof rest === "object" ? valueOf(rest, beat) : rest);
  let end = 0;
  for (const s of segments) {
    const from = s.from.minus(song.start).value, to = s.to.minus(song.start).value, shape = s.a === s.b ? STEP : EASES.indexOf(s.ease);
    if (from > end) put(end, still(end), STEP);
    put(from, s.a, shape);
    if (s.a !== s.b) put(to, s.b, STEP);
    end = to;
  }
  // A curve that reaches the end stays there, so that a fade-out fades the tail too.
  if (end < length) put(end, still(end), STEP);
  return keys.length === 1 ? keys[0][1] : keys;
}

/** The plan of a song. `entries` has every instrument and effect that the song uses. */
export function buildPlan(song: Song, entries: Iterable<CatalogEntry>): Built {
  const known = new Map([...entries].map((e) => [e.id, e])), problems: Problem[] = [];
  const say = (at: Source | undefined, message: string, severity: Problem["severity"] = "error", code: keyof typeof CODES = "unsupported") => {
    const { file, from, to } = at ?? { file: "", from: 0, to: 0 };
    if (!problems.some((p) => p.from === from && p.to === to && p.file === file && p.message === message)) problems.push({ code: CODES[code], severity, message, file, from, to });
  };
  /** Beats of the engine begin with the pickup. */
  const beatOf = (r: Ratio) => r.minus(song.start).value, length = beatOf(song.end), lead = -song.start.value;

  const tempo: Plan["tempo"] = song.tempo.map((s) => [beatOf(s.from), beatOf(s.to), s.a, s.b, EASES.indexOf(s.ease)]);
  if (!tempo.length) tempo.push([0, length, 120, 120, STEP]);
  if (tempo[0][0] > 0) tempo.unshift([0, tempo[0][0], tempo[0][2], tempo[0][2], STEP]);
  const last = tempo.at(-1)!;
  if (last[4] === STEP) last[1] = null; else tempo.push([last[1]!, null, last[3], last[3], STEP]);
  const bpmAt = (beat: number) => { const [from, to, a, b, shape] = tempo.findLast((s) => s[0] <= beat) ?? tempo[0]; return shape === STEP || to === null ? a : between(a, b, (beat - from) / (to - from), EASES[shape]); };
  /** Seconds of a number of beats, which change with the tempo. */
  const secondsOf = (beats: number): Curve => {
    if (tempo.every((t) => t[2] === tempo[0][2] && t[3] === t[2])) return (beats * 60) / tempo[0][2];
    return tempo.flatMap(([from, to, a, b, shape]): Key[] => (shape === STEP || a === b ? [[from, (beats * 60) / a, STEP]] : Array.from({ length: 16 }, (_, i) => from + ((to! - from) * i) / 16).map((beat): Key => [beat, (beats * 60) / bpmAt(beat), LINEAR])));
  };

  const meter: NonNullable<Plan["meter"]> = song.meters.map((m) => [beatOf(m.at), m.numerator, m.denominator]);
  // The pickup is a short bar.
  if (lead > 0 && meter.length) meter.unshift([0, meter[0][1], meter[0][2]]);
  const plan: Plan = { tempo, meter, length, channels: [], master: -1, edges: [], plugins: [], tracks: [] }, sources: PlanSource[] = [], tracks: string[] = [], mutes = new Map<string, Curve>();
  /** What waits for the notes of all tracks. */
  const later: (() => void)[] = [];

  /** `id` stays the same when other parts of the song are edited. */
  const add = (id: string, device: Device, more: PlanPlugin = {}): number => {
    const params: Record<string, Value> = {}, automation: Record<string, Automation> = {};
    for (const [path, level] of Object.entries(device.values)) {
      const v = typeof level === "object" ? secondsOf(level.beats.value) : level;
      if (typeof v === "object") automation[path] = { curves: [v] }; else params[path] = v;
    }
    sources.push({ id, module: device.module, params, ...(device.state && { state: stateBytes(device.state) }), ...(device.files && { files: device.files }), ...(device.slots && { slots: device.slots }) });
    plan.plugins.push({ ...more, ...(Object.keys(automation).length && { automation }) });
    return sources.length - 1;
  };
  const baseOf = (level: Level | undefined): Curve | undefined => (level === undefined ? undefined : typeof level === "object" ? secondsOf(level.beats.value) : typeof level === "boolean" ? Number(level) : level);
  const curveOf = (segments: Segment[], rest: Curve) => joined(segments, rest, song);
  const entryOf = (d: Device) => known.get(d.id)!;

  const channels = new Map<string, number>(), instruments = new Map<string, number>(), ducks: { from: string; plugin: number; bus: number }[] = [];
  /** Adds a channel with its plugins. `id` differs from the name of the channel for a lane that only ducks. */
  const strip = (c: Channel, id: string) => {
    const at = plan.channels.length, out: PlanChannel = { id, inserts: [] };
    plan.channels.push(out);
    channels.set(id, at);
    if (c.sound) { out.source = add(`${id}/instrument`, c.sound, c.sameKey === "merge" ? { merge: true } : {}); instruments.set(id, out.source); }
    const counted = new Map<string, number>(), insert = (d: Device) => {
      const n = counted.get(d.name) ?? 0;
      counted.set(d.name, n + 1);
      const index = add(`${id}/${d.name}#${n}`, d);
      out.inserts!.push(index);
      return index;
    }, effects = c.effects.map(insert);
    for (const d of c.ducks) {
      const { sidechain } = entryOf(d.device), plugin = insert(d.device);
      ducks.push({ from: d.lane === undefined ? d.from : `${d.from}.${d.lane}`, plugin, bus: sidechain! });
    }
    const curve = (kind: string, rest: number, to?: string): Curve => {
      const a = c.automation.find(({ target: t }) => t.kind === kind && (t.kind !== "send" || t.to === to));
      return a ? curveOf(a.segments, rest) : rest;
    };
    const mute = curve("mute", Number(c.mute)), silenced = (gain: Curve) => loud(gain, mute);
    mutes.set(id, mute);
    out.gain = silenced(curve("gain", c.gain));
    out.balance = placed(curve("pan", c.pan), curve("balance", c.balance ?? 0));
    out.width = curve("width", c.width ?? 1);
    /** Automated and modulated parameters of a plugin. */
    const parameters = new Map<string, { index: number; path: string; device: Device; changes: Channel["modulation"] }>();
    const parameter = (t: Channel["modulation"][number]["target"], change?: Channel["modulation"][number]) => {
      if (t.kind !== "sound" && t.kind !== "effect") return;
      const device = t.kind === "sound" ? c.sound! : c.effects[t.index], index = t.kind === "sound" ? out.source! : effects[t.index], key = `${index} ${t.path}`, p = parameters.get(key) ?? { index, path: t.path, device, changes: [] };
      if (change) p.changes.push(change);
      parameters.set(key, p);
      return p;
    };
    const set = (index: number, path: string, a: Automation) => { (plan.plugins[index].automation ??= {})[path] = a; };
    const restOf = (device: Device, path: string) => baseOf(device.values[path] ?? entryOf(device).parameters.find((p) => p.path === path)!.default)!;
    for (const { target, segments } of c.automation) { const p = parameter(target); if (p) set(p.index, p.path, { curves: [curveOf(segments, restOf(p.device, p.path))] }); }
    for (const m of c.modulation) parameter(m.target, m);
    for (const { index, path, device, changes } of parameters.values()) if (changes.length) {
      const a = (plan.plugins[index].automation ??= {})[path] ??= { curves: [restOf(device, path)] };
      later.push(() => {
        const { curves: [moved], lfo } = modulated(a.curves[0], changes, () => plan.tracks.filter((t) => t.instrument === instruments.get(c.name)).flatMap((t) => t.notes));
        a.curves[0] = moved;
        if (lfo) a.lfo = lfo;
      });
    }
    return { at, silenced, curve };
  };

  /** Beat of the seconds and seconds of the beat, along the tempo. */
  let marks: [beat: number, seconds: number][] | undefined;
  const clock = (x: number, from: 0 | 1): number => {
    if (!marks) {
      marks = [[0, 0]];
      for (const [start, to, a, b, shape] of tempo) {
        const stop = to ?? length, parts = shape === STEP || a === b ? 1 : 256;
        for (let i = 1; i <= parts; i++) {
          const [beat, seconds] = marks.at(-1)!, next = start + ((stop - start) * i) / parts;
          if (next > beat) marks.push([next, seconds + ((next - beat) * 60) / bpmAt((beat + next) / 2)]);
        }
      }
    }
    let low = 0, high = marks.length - 1;
    while (high - low > 1) { const middle = (low + high) >> 1; if (marks[middle][from] <= x) low = middle; else high = middle; }
    const a = marks[low], b = marks[high], to = 1 - from;
    return a === b || a[from] === b[from] ? a[to] : a[to] + ((x - a[from]) * (b[to] - a[to])) / (b[from] - a[from]);
  };
  /** An envelope along the notes, from 0 to 1 (spec §48.3). Its lines are straight in seconds, so they bend where the tempo changes. */
  const shaped = ({ attack, decay, sustain, release, trigger }: Envelope, notes: Note[]): Key[] => {
    const turns = notes.flatMap(([beat, long]) => [{ beat, at: clock(beat, 0), by: 1 }, { beat: beat + long, at: clock(beat + long, 0), by: -1 }]).sort((a, b) => a.at - b.at), out: Key[] = [];
    // Where the envelope goes if nothing else happens.
    let path: { at: number; value: number; beat?: number }[] = [{ at: 0, value: 0, beat: 0 }], last = path[0], mark = 0;
    const put = (p: typeof last) => {
      const beat = Math.max(p.beat ?? clock(p.at, 1), out.at(-1)?.[0] ?? 0);
      for (; marks![mark] && marks![mark][0] < beat; mark++) { const [bend, at] = marks![mark]; if (last.value !== p.value && bend > out.at(-1)![0]) out.push([bend, last.value + ((p.value - last.value) * (at - last.at)) / (p.at - last.at), LINEAR]); }
      out.push([beat, p.value, LINEAR]);
      last = p;
    };
    for (let i = 0, active = 0; i < turns.length;) {
      const { at, beat } = turns[i];
      const held = active > 0;
      let struck = false;
      // A note that ends where the next one begins does not release the envelope.
      for (; i < turns.length && turns[i].at - at < 1e-9; i++) { active += turns[i].by; struck ||= turns[i].by > 0; }
      // With `single`, a note that begins while others sound, or right where they end, only goes on.
      if (held && trigger === "single") struck = false;
      if (!struck && active) continue;
      while (path.length && path[0].at <= at) put(path.shift()!);
      const [next] = path, value = next ? last.value + ((next.value - last.value) * (at - last.at)) / (next.at - last.at) : last.value;
      path = [{ at, value, beat }, ...(struck ? [{ at: at + attack, value: 1 }, { at: at + attack + decay, value: sustain }] : [{ at: at + release, value: 0 }])];
      for (const p of path) if (p.at === at) p.beat = beat;
      // A note too short to hold anything has ended already.
      if (struck && !active) path = [{ at, value, beat }, { at: at + release, value: 0 }];
    }
    path.forEach(put);
    return out;
  };
  /** A parameter that LFOs and envelopes move (spec §48). The engine runs the waves it has, and gets a curve of the others. */
  function modulated(still: Curve, all: Channel["modulation"], notes: () => Note[]): Automation {
    const envelopes = all.flatMap((m) => (m.envelope ? [{ amount: m.amount, curve: shaped(m.envelope, notes()) }] : [])), changes = all.filter((m): m is typeof m & Lfo => !m.envelope);
    const base = envelopes.length ? drawn([...beatsOf(still), ...envelopes.flatMap((e) => beatsOf(e.curve))], (beat, left) => envelopes.reduce((sum, e) => sum + e.amount * valueOf(e.curve, beat, left), valueOf(still, beat, left))) : still;
    if (!changes.length) return { curves: [base] };
    const constant = tempo.every((t) => t[2] === tempo[0][2] && t[3] === t[2]), periodOf = (m: typeof changes[number]) => ("beats" in m.rate ? m.rate.beats.value : tempo[0][2] / 60 / m.rate.hz);
    if (changes.length === 1 && ("beats" in changes[0].rate || constant)) {
      const [m] = changes, turned = (n: number) => (m.phase - n + 1) % 1;
      // Wave, the phase at which the engine begins it, and the phase at which its opposite begins.
      const [wave, same, opposite] = { sine: [0, 0, 0.5], triangle: [1, 0.25, 0.75], square: [2, 0.5, 0], saw: [3, 0, -1], sample_hold: [-1, -1, -1] }[m.lfo], sign = wave < 0 ? 0 : !turned(same) ? 1 : opposite >= 0 && !turned(opposite) ? -1 : 0;
      if (sign) return { curves: [base], lfo: [wave, periodOf(m), sign * m.amount, false] };
    }
    const waves = changes.map((m) => {
      const steady = "beats" in m.rate || constant, period = steady ? periodOf(m) : 1 / (m.rate as { hz: number }).hz, end = steady ? length : clock(length, 0);
      const parts = { sine: 16, triangle: 2, square: 2, saw: 1, sample_hold: 1 }[m.lfo], cycles = end / period;
      if (cycles * parts > MOST) { say(m.sources[0], "This LFO is too fast for this version. Write a slower rate, or phase: 0"); return { beats: [], at: () => 0 }; }
      const beats = Array.from({ length: Math.ceil(cycles * parts) + 2 * parts }, (_, n) => (n / parts - m.phase) * period).filter((x) => x >= 0 && x < end + period).map((x) => (steady ? x : clock(x, 1)));
      return { beats, at: (beat: number, left: boolean) => {
        const place = (steady ? beat : clock(beat, 0)) / period + m.phase, cycle = Math.floor(place + (left ? -1e-7 : 1e-7)), p = clamp(place - cycle, 0, 1);
        return m.amount * { sine: () => Math.sin(2 * Math.PI * p), triangle: () => 1 - 4 * Math.abs(p - 0.5), saw: () => 2 * p - 1, square: () => (p + (left ? -1e-7 : 1e-7) < 0.5 ? -1 : 1), sample_hold: () => 2 * random(m.seed!, { tuple: ["lfo-sample-hold", cycle] }) - 1 }[m.lfo]();
      } };
    });
    return { curves: [drawn([...beatsOf(base), ...waves.flatMap((w) => w.beats)], (beat, left) => waves.reduce((sum, w) => sum + w.at(beat, left), valueOf(base, beat, left)))] };
  }

  const named = new Map(song.channels.map((c) => [c.name, c])), routed = song.channels.map((c) => ({ c, ...strip(c, c.name) }));
  plan.master = channels.get(MASTER)!;
  for (const { c, at, silenced, curve } of routed) {
    // The fader does not reach them, but the mute does.
    for (const o of c.outputs) plan.edges.push({ id: `${c.name}.${o.output}->${o.to}`, from: at, output: o.id, to: channels.get(o.to)!, gain: silenced(0) });
    if (c.outputs.length) plan.plugins[instruments.get(c.name)!].outputs = c.outputs.map((o) => o.id).sort((a, b) => a - b);
    if (c.to !== undefined) plan.edges.push({ id: `${c.name}->${c.to}`, from: at, to: channels.get(c.to)! });
    for (const s of c.sends) {
      const gain = curve("send", s.gain, s.to);
      plan.edges.push({ id: `${c.name}->${s.to}:send`, from: at, to: channels.get(s.to)!, pre: s.pre, gain: s.pre ? silenced(gain) : combined(gain, 0, audible) });
    }
  }
  /** Lanes that only ducking hears, with an instrument of their own. Their channels may duck too, so the list grows. */
  const lanes = new Map<string, { track: string; lane: string }>();
  for (const d of ducks) {
    if (!channels.has(d.from)) {
      const [track, lane] = d.from.split(".");
      lanes.set(d.from, { track, lane });
      strip(named.get(track)!, d.from);
    }
    plan.edges.push({ id: `${d.from}->${sources[d.plugin].id}`, from: channels.get(d.from)!, sidechain: [d.plugin, d.bus] });
  }

  /** A pedal that is down while its value is at least a half. */
  const switched = (track: Track, target: string) => {
    const out: { beat: number; down: boolean }[] = [];
    for (const c of track.controls) if (c.target === target) { const down = Number(c.value) >= 0.5; if (down !== (out.at(-1)?.down ?? false)) out.push({ beat: beatOf(c.at), down }); }
    if (out.at(-1)?.down) out.push({ beat: length, down: false });
    return out;
  };
  /** The pedal goes down just after the strike, as in playing, so that notes ending on that beat are damped first. */
  const pedalCurve = (changes: ReturnType<typeof switched>): Key[] => {
    const keys = changes.map(({ beat, down }, i): Key => [down ? beat + Math.min((0.05 * bpmAt(beat)) / 60, (changes[i + 1].beat - beat) / 2) : beat, Number(down), STEP]);
    return keys[0][0] > 0 ? [[0, 0, STEP], ...keys] : keys;
  };
  let syllables = 0;
  const tuned = 12 * Math.log2(song.tuning / 440);
  /** The notes of a track on its instrument, or those of one lane. */
  const part = (track: Track, id: string, instrument: number, device: Device, events: Performance[]) => {
    let sustain: ReturnType<typeof switched> = [];
    for (const [target, path] of Object.entries(PEDALS)) {
      const changes = switched(track, target);
      if (!changes.length) continue;
      if (entryOf(device).parameters.some((p) => p.path === path)) ((plan.plugins[instrument].automation ??= {})[path] ??= { curves: [] }).curves.push(pedalCurve(changes));
      else if (path === "sustain_pedal") sustain = changes;
      else say(track.controls.find((c) => c.target === target)!.sources[0], `${device.name} has no ${target.slice(6)} pedal, so it does nothing`, "warning");
    }
    const silentControl = track.controls.find((c: Control) => !Object.hasOwn(PEDALS, c.target));
    if (silentControl) say(silentControl.sources[0], `${device.name} does not hear ${silentControl.target}`, "warning");
    /** Without a pedal, notes last until it would come up. */
    const held = (end: number) => { const i = sustain.findLastIndex((c) => c.beat <= end); return i >= 0 && sustain[i].down ? sustain[i + 1].beat : end; };
    const notes: Note[] = [], groups = new Map<string, number>();
    const wordsOf = ({ unit, index, count, wordAfter, phraseStart, phraseEnd, surface, reading, language }: Lyric): Words => {
      const key = unit.text, last = index === count - 1;
      if (!groups.has(key)) groups.set(key, ++syllables);
      return [groups.get(key)!, index, count, (wordAfter && last ? 1 : 0) | (phraseStart && !index ? 2 : 0) | (phraseEnd && last ? 4 : 0), surface.normalize("NFC"), reading.normalize("NFC"), language];
    };
    const known = entryOf(device).articulations ?? {}, unknown = new Set<string>();
    let deaf = false;
    /** How the instrument plays a note. The technique says more than the accent, which is in the velocity already. 0 is nothing special. */
    const articulationOf = (e: Performance) => {
      const technique = e.values.technique as string | undefined, name = [technique, e.articulation].find((n) => n !== undefined && Object.hasOwn(known, n) && n !== "normal");
      // The usual way of the track needs no name, and the pitch curve of the note bends it.
      if (technique !== undefined && !Object.hasOwn(known, technique) && !["normal", "bend", track.options.default_technique].includes(technique) && !unknown.has(technique)) { unknown.add(technique); say(e.sources[0], `${device.name} does not know the technique ${technique}, so the note sounds as usual`, "warning"); }
      return name === undefined ? 0 : known[name];
    };
    for (const e of events) {
      const beat = beatOf(e.start), drum = e.type === "Drum", pitch = drum ? drumKey(e) : e.pitch! + tuned;
      if (pitch === undefined) { say(e.sources[0], `There is no key for the drum sound ${e.drum}${hint(e.drum!, Object.keys(DRUMS))}`); continue; }
      const own = e.duration.value, expressions: [number, number, number][] = [];
      for (const [name, number] of Object.entries(EXPRESSIONS)) { const v = e[name as keyof typeof EXPRESSIONS]; if (v !== undefined && !(name === "expression" && v === 1)) expressions.push([0, number, v]); }
      e.curve?.forEach((k, i) => {
        const next = e.curve![i + 1], span = next ? (next.at - k.at) * own : 0, parts = next && k.ease !== "step" && next.value !== k.value ? Math.min(1024, Math.ceil(span * 64)) : 1;
        for (let n = 0; n < parts; n++) expressions.push([(k.at * own) + (span * n) / parts, PITCH, parts === 1 ? k.value : between(k.value, next.value, n / parts, k.ease)]);
      });
      const offsets = e.values.phoneme_offsets as number[] | undefined, moved = !!offsets?.some((v) => v), sings = !!entryOf(device).phonemes;
      if (moved && !sings && !deaf) { deaf = true; say(e.sources[0], `${device.name} has no phonemes that can move, so phoneme_offsets does nothing`, "warning"); }
      notes.push([beat, drum ? own : held(beat + own) - beat, pitch, clamp(e.velocity, 0, 1), 0xffff, articulationOf(e), expressions, ...(e.lyric ? [wordsOf(e.lyric)] : moved && sings ? [null] : []), ...(moved && sings ? [offsets] : [])]);
    }
    tracks.push(track.name);
    plan.tracks.push({ id, instrument, ...(channels.has(id) && { channel: channels.get(id)! }), bend: 0, notes });
  };
  for (const track of song.tracks) if (track.channel !== undefined) part(track, track.name, instruments.get(track.channel)!, named.get(track.channel)!.sound!, track.events);
  for (const [id, { track: name, lane }] of lanes) {
    const track = song.tracks.find((t) => t.name === name), { sound } = named.get(name)!;
    // Without an instrument there is nothing to hear. The song already has that mistake.
    if (track && sound) part(track, id, instruments.get(id)!, sound, track.events.filter((e) => e.drum === lane));
  }
  for (const f of later) f();
  const round = (x: number) => Math.round(x * 1e9) / 1e9;
  const made = (c: Clip, seconds: number, map: AudioChange["map"]): AudioChange => {
    // An endless loop goes on for as long as it is heard.
    const { loop } = c, most = loop && Math.ceil(map.at(-1)![1] / (loop.to - loop.from)) + 1;
    return { from: c.from, to: c.to, reverse: c.reverse, loop: loop ? [loop.from, loop.to, Math.min(loop.count, most!), loop.crossfade] : null, seconds: round(seconds), map, transpose: c.transpose, formant: c.formant };
  };
  const paceAt = (at: number): Pace => { const begin = clock(at, 0); return { seconds: (beats) => clock(at + beats, 0) - begin, beats: (seconds) => clock(begin + seconds, 1) - at }; };
  const speed = ([a, b]: [number, number], [x, y]: [number, number]) => (y - b) / (x - a);
  /** Where the speed stays, there is nothing to say. */
  const straight = (places: AudioChange["map"]) => places.filter((p, i) => !i || i === places.length - 1 || Math.abs(speed(places[i - 1], p) - speed(p, places[i + 1])) > 1e-7);
  /** The same for written times, which have six digits. No place gets further from where it was than they allow. */
  const level = (places: AudioChange["map"]) => {
    const out = [places[0]];
    for (let i = 1, left: AudioChange["map"] = []; i < places.length; i++) {
      const from = out.at(-1)!, next = places[i + 1];
      if (next && [...left, places[i]].every(([a, b]) => Math.abs(from[1] + (a - from[0]) * speed(from, next) - b) < DIGITS)) left.push(places[i]); else { out.push(places[i]); left = []; }
    }
    return out;
  };
  /** What happens to the sound of a clip from a beat on, nothing, or null when that is an error. */
  const changeOf = (c: Clip, at: number, seconds: number): AudioChange | undefined | null => {
    const begin = clock(at, 0), own = c.sourceTempo?.bpm, to = clock(begin + seconds, 1);
    let map: AudioChange["map"] = [[0, 0], [round(seconds), round(seconds / c.stretch)]];
    if (c.warp) {
      const pace = paceAt(at), end = to - at, steps = stepsOf(c, pace, end - 1e-9), places: AudioChange["map"] = [[0, 0]];
      if (steps.length >= MOST_STEPS) { say(c.sources[0], "This loop goes round too often for a clip with warp", "error", "range"); return null; }
      for (let i = 1; i < steps.length; i++) {
        const a = steps[i - 1], b = steps[i], last = Math.min(b.beat, end);
        // Along the beats, the speed also changes with the tempo.
        for (const beat of [...(b.clock ? [] : marks!.map(([x]) => x - at).filter((x) => x > a.beat + 1e-4 && x < last - 1e-4)), last]) {
          const place: [number, number] = [pace.seconds(beat), takenAt(steps.slice(i - 1, i + 1), pace, beat)], before = places.at(-1)!, longer = (place[0] - before[0]) / (place[1] - before[1]);
          if (place[0] - before[0] < 1e-7) continue;
          if (longer < 0.5 - 1e-4 || longer > 2 + 1e-4) { say(b.marker === undefined ? c.sourceTempo?.source ?? c.sources[0] : c.warp[b.marker].at, `The sound before this gets ${Number(longer.toFixed(2))} times as long, and 0.5 to 2 is possible`, "error", "range"); return null; }
          places.push(place);
        }
      }
      map = level(places).map(([made, taken]) => [round(made), round(taken)]);
    } else if (own) {
      const places: AudioChange["map"] = [at, ...marks!.map(([b]) => b).filter((b) => b > at + 1e-4 && b < to - 1e-4), to].map((b) => [clock(b, 0) - begin, ((b - at) * 60) / own]);
      map = straight(places).map(([made, taken]) => [round(made), round(taken)]);
      const wrong = places.slice(1).map((p, i) => 1 / speed(places[i], p)).find((r) => r < 0.5 - 1e-6 || r > 2 + 1e-6);
      if (wrong !== undefined) { say(c.sourceTempo!.source, `At the tempo of the song this gets ${Number(wrong.toFixed(2))} times as long, and 0.5 to 2 is possible`, "error", "range"); return null; }
    }
    if (map.length === 2 && Math.abs(map[1][0] - map[1][1]) < (c.warp ? DIGITS : 1e-6) && !c.transpose && !c.formant) return undefined;
    return made(c, seconds, map);
  };
  let rest = 0;
  /** The clips of a track that sound, to see which of them go on with the same audio. A comp cuts the ends that say so. */
  interface Sounding { clip: Clip; at: number; end: number; first: number; last: number; cut: [start: boolean, end: boolean]; line: NonNullable<Plan["clips"]>[number] }
  const sounding = new Map<string, Sounding[]>(), LIKE = ["reverse", "stretch", "transpose", "formant"] as const;
  const goesOn = (a: Sounding, b: Sounding) => a !== b && !a.cut[1] && !b.cut[0] && Math.abs(a.end - b.at) < SAME && Math.abs(a.last - b.first) < SAME && a.clip.audio.sha256 === b.clip.audio.sha256 && LIKE.every((k) => a.clip[k] === b.clip[k]) && a.clip.sourceTempo?.bpm === b.clip.sourceTempo?.bpm && !a.clip.fadeOut?.seconds && !b.clip.fadeIn?.seconds;
  const audio: Built["audio"] = [], clips: NonNullable<Plan["clips"]> = [];
  /** When a clip sounds and what changes it, or null when it does not sound. */
  const measure = (c: Clip) => {
    const at = beatOf(c.start), beats = c.length?.value ?? null, begin = clock(at, 0), own = c.sourceTempo?.bpm;
    /** Seconds after which the sound of the clip ends. */
    const seconds = Math.min(c.warp ? clock(at + stepsOf(c, paceAt(at), beats ?? Infinity).at(-1)!.beat, 0) - begin : own ? clock(at + (soundOf(c) * own) / 60, 0) - begin : soundOf(c) * c.stretch, beats === null ? Infinity : clock(at + beats, 0) - begin);
    const long = [c.fadeIn, c.fadeOut].filter((f): f is Fade => !!f && f.seconds > seconds + 1e-6);
    for (const f of long) say(f.source, `This fade is longer than the clip, which sounds for ${Number(seconds.toFixed(3))}s`, "error", "range");
    if (long.length || c.mute) return null;
    const change = changeOf(c, at, seconds);
    return change === null ? null : { at, beats, begin, seconds, change, taken: change?.map.at(-1)![1] ?? seconds, offset: 0 };
  };
  type Measured = NonNullable<ReturnType<typeof measure>>;
  /** The maps of clips that go on with each other, as one. What is written of a cut has six digits, and that alone does not bend the speed there. */
  const mapOf = (row: readonly { c: Clip; m: Measured }[]): AudioChange["map"] => {
    const [{ c, m }] = row, cuts = new Set<number>(), out: AudioChange["map"] = [];
    for (const x of row) {
      const later = x.m.begin - m.begin, before = Math.abs(placeIn(x.c, 0) - placeIn(c, 0));
      if (out.length) cuts.add(out.length - 1);
      for (const [a, b] of (x.m.change?.map ?? [[0, 0], [x.m.seconds, x.m.taken]]).slice(out.length ? 1 : 0)) out.push([round(a + later), round(b + before)]);
    }
    for (const i of [...cuts].reverse()) { const [p, q, r] = out.slice(i - 1, i + 2); if (Math.abs(p[1] + (q[0] - p[0]) * speed(p, r) - q[1]) < DIGITS) out.splice(i, 1); }
    return out;
  };
  /** Measures clips. Those that go on with the same audio get one sound, so that a cut does not begin the change anew. */
  const measured = (list: readonly Clip[]) => {
    const all = list.map((c) => ({ c, m: measure(c) })), like = (a: Clip, b: Clip) => a.audio.sha256 === b.audio.sha256 && LIKE.every((k) => a[k] === b[k]) && a.sourceTempo?.bpm === b.sourceTempo?.bpm;
    const open = all.filter((x): x is { c: Clip; m: Measured } => !!x.m && !x.c.loop).sort((a, b) => a.m.begin - b.m.begin), done = new Set<Clip>();
    for (const first of open) {
      if (done.has(first.c)) continue;
      const { c, m } = first, row = [first], endOf = (x: Measured) => x.begin + x.seconds;
      for (;;) {
        const next = open.find((x) => !done.has(x.c) && !row.includes(x) && Math.abs(x.m.begin - endOf(row.at(-1)!.m)) < SAME && like(c, x.c) && Math.abs(placeIn(x.c, 0) - placeIn(row.at(-1)!.c, row.at(-1)!.m.taken)) < SAME);
        if (!next) break;
        row.push(next);
      }
      if (row.length === 1 || !row.some((x) => x.m.change)) continue;
      const all = { ...c, from: Math.min(...row.map((x) => x.c.from)), to: Math.max(...row.map((x) => x.c.to)) }, seconds = endOf(row.at(-1)!.m) - m.begin, change = row.some((x) => x.c.warp) ? made(all, seconds, mapOf(row)) : changeOf(all, m.at, seconds);
      if (change) for (const x of row) { done.add(x.c); x.m.change = change; x.m.offset = x.m.begin - m.begin; }
    }
    return all;
  };
  /** Where a comp begins and ends to play a take, in seconds of the song, and how long it fades there. */
  interface Cut { from: number; rise: number; to: number; fall: number }
  const lay = (track: string, c: Clip, m: Measured, cut?: Cut) => {
    const { begin, seconds } = m, a = cut && cut.from > begin + 1e-6 ? cut.from - begin : 0, b = cut && cut.to < begin + seconds - 1e-6 ? cut.to - begin : seconds, ends: Sounding["cut"] = [a > 0, b < seconds], some = ends[0] || ends[1];
    if (b - a < 1e-6) return;
    rest = Math.max(rest, begin + b - clock(length, 0));
    // The engine has no place inside of a loop to begin at. The loop is then done before.
    const change = m.change ?? (some && c.loop ? made(c, seconds, [[0, 0], [round(seconds), round(seconds)]]) : undefined);
    // Clips with the same settings play the same sound.
    const name = JSON.stringify(change);
    let index = audio.findIndex((a) => a.sha256 === c.audio.sha256 && JSON.stringify(a.change) === name);
    if (index < 0) index = audio.push({ ...c.audio, path: c.path, ...(change && { change }) }) - 1;
    const fade = (f?: Pick<Fade, "seconds" | "curve">): [number, number] | null => (f?.seconds ? [Math.min(f.seconds, b - a), FADES.indexOf(f.curve)] : null), curve = "equal_power" as const;
    const part = change ? [round(m.offset + a), m.offset + b > change.seconds - 1e-6 ? change.seconds : round(m.offset + b)] as const : !some ? [c.from, c.to] as const : c.reverse ? [c.to - b, c.to - a] as const : [c.from + a, c.from + b] as const;
    const line: Sounding["line"] = [channels.get(track)!, index, a ? clock(begin + a, 1) : m.at, some ? null : m.beats, ...part, c.gain, !change && c.reverse, c.loop && !change ? [c.loop.from, c.loop.to, c.loop.count === Infinity ? 0 : c.loop.count, c.loop.crossfade] : null, fade(ends[0] ? { seconds: cut!.rise, curve } : c.fadeIn), fade(ends[1] ? { seconds: cut!.fall, curve } : c.fadeOut)];
    const all = sounding.get(track) ?? [];
    all.push({ clip: c, at: begin + a, end: begin + b, first: placeIn(c, 0), last: placeIn(c, m.taken), cut: ends, line }); sounding.set(track, all);
    clips.push(line);
  };
  /** Plays the takes that a comp chooses, each from the middle of one crossfade to the middle of the next (spec §64.10). */
  const choose = (track: string, comp: Comp) => {
    const sounds = new Map(comp.takes.map((t) => [t.name, measured(t.clips)]));
    for (const p of partsOf(comp, (at) => clock(beatOf(at), 0))) if (p.take !== null) for (const { c, m } of sounds.get(p.take)!) if (m && m.begin < p.to - 1e-6 && m.begin + m.seconds > p.from + 1e-6) lay(track, c, m, { from: p.from - p.rise, rise: 2 * p.rise, to: p.to + p.fall, fall: 2 * p.fall });
  };
  for (const track of song.tracks) {
    for (const { c, m } of measured(track.clips)) if (m) lay(track.name, c, m);
    for (const c of track.comps) choose(track.name, c);
  }
  // Where a file is cut, a very short fade keeps the end from clicking. Audio that goes on in the next clip has no cut there.
  for (const all of sounding.values()) for (const s of all) {
    const file = s.clip.audio.frames / s.clip.audio.sampleRate, open = (x: number) => x > SAME && x < file - SAME, short: [number, number] = [Math.min(CUT, (s.end - s.at) / 2), 0];
    if (!s.cut[0] && !s.clip.fadeIn && open(s.first) && !all.some((o) => goesOn(o, s))) s.line[9] = short;
    if (!s.cut[1] && !s.clip.fadeOut && open(s.last) && !all.some((o) => goesOn(s, o))) s.line[10] = short;
  }
  // Without notes of its own, a track with clips is still one that can be muted.
  for (const track of song.tracks) if ((track.clips.length || track.comps.length) && !plan.tracks.some((t) => t.id === track.name)) { tracks.push(track.name); plan.tracks.push({ id: track.name, channel: channels.get(track.name)!, bend: 0, notes: [] }); }
  if (clips.length) plan.clips = clips;
  return { plan, sources, tracks, audio, rest, mutes, problems };
}

const TAPS: Tap[] = ["pre_effects", "pre_fader", "post_fader"];
/** The plan with taps at some channels of the song, in this order (spec §52.5). */
export const withTaps = (built: Pick<Built, "plan" | "mutes">, channels: string[], tap: Tap): Plan => withTapsAt(built, channels.map((name) => ({ name, tap })));
/** The same with a place of its own for each tap. A number is the place behind that effect, counted from 0; ducking follows the effects. */
export function withTapsAt({ plan, mutes }: Pick<Built, "plan" | "mutes">, taps: readonly { name: string; tap: Tap | number }[]): Plan {
  // The fader follows the mute already.
  return { ...plan, taps: taps.map(({ name, tap }) => ({ from: plan.channels.findIndex((c) => c.id === name), ...(typeof tap === "number" ? { at: 3, insert: tap } : { at: TAPS.indexOf(tap) }), gain: tap === "post_fader" ? 0 : loud(0, mutes.get(name) ?? 0) })) };
}
