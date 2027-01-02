// How a track is played: the family of its instrument, and notes as performances (spec §11, §35 to §40, §63).
import type * as A from "./ast.ts";
import { pieces, type Piece, valueAt } from "./automation.ts";
import { evaluate } from "./convert.ts";
import { hint, type Report } from "./diagnostics.ts";
import type { NoteCurve, NoteItem } from "./events.ts";
import { EventId } from "./ids.ts";
import { language } from "./lyrics.ts";
import type { Attributes } from "./notes.ts";
import { NO_BARS } from "./parser.ts";
import { decimal, greatest, least, ONE, type Ratio, ratio, ZERO } from "./ratio.ts";
import type { Family, Lyric, Performance } from "./song.ts";
import { type Context, describe, fail, plain, type Scope, type Value, valued } from "./values.ts";

/** Kinds of the values that a performance takes. A list has the names that may be written. */
type Kind = "norm" | "bool" | "string" | "strings" | "count" | "curve" | "pitches" | "range" | "language" | "offsets" | string[];
interface Spec { type: Performance["type"]; options: Record<string, Kind>; attributes: Record<string, Kind>; controls: Record<string, Kind>; defaults?: Record<string, unknown> }
const norms = (...names: string[]): Record<string, Kind> => Object.fromEntries(names.map((n) => [n, "norm" as const]));
const STATES = ["flat", "natural", "sharp"], BELLOWS = ["push", "pull", "unspecified"];

export const PEDALS = ["sustain", "sostenuto", "una_corda", "half_pedal"];
export const FAMILIES: Record<Family, Spec> = {
  note: { type: "Note", options: {}, attributes: {}, controls: {} },
  guitar: {
    type: "Guitar", options: { tuning: "pitches", frets: "count" }, defaults: { tuning: [64, 59, 55, 50, 45, 40], frets: 24 }, controls: {},
    attributes: { string: "count", fret: "count", technique: ["normal", "hammer", "pull", "slide", "bend", "vibrato", "mute", "palm_mute", "harmonic", "dead_note"], bend_curve: "curve" },
  },
  bass: {
    type: "Bass", options: { tuning: "pitches", frets: "count", default_technique: ["finger", "pick", "slap", "pop"] }, defaults: { tuning: [43, 38, 33, 28], frets: 24, default_technique: "finger" }, controls: {},
    attributes: { string: "count", fret: "count", technique: ["finger", "pick", "slap", "pop", "mute", "harmonic", "slide"] },
  },
  bowed_string: {
    type: "BowedString", options: { tuning: "pitches", max_position: "count" }, defaults: { max_position: 12 }, controls: norms("bow_pressure", "bow_speed", "vibrato"),
    attributes: { string: "count", position: "count", finger: "count", bow_direction: ["up", "down", "none"], ...norms("bow_pressure", "bow_speed", "vibrato") },
  },
  harp: {
    type: "Harp", options: { range: "range" }, attributes: { string_index: "count", technique: ["normal", "harmonic", "pres_de_la_table", "etouffe", "gliss"] },
    controls: Object.fromEntries([..."CDEFGAB"].map((c) => [`pedal.${c}`, STATES])),
  },
  accordion: { type: "Accordion", options: {}, attributes: { manual: ["right", "left_bass", "left_chord"], bellows_direction: BELLOWS, bellows_pressure: "norm" }, controls: { bellows_direction: BELLOWS, bellows_pressure: "norm" } },
  organ: { type: "Organ", options: {}, attributes: { manual: "string", stops: "strings" }, controls: { expression: "norm", manual: "string", "stop.*": "bool" } },
  pedal_steel: {
    type: "PedalSteel", options: { tuning: "pitches", pedals: "strings", knee_levers: "strings" }, defaults: { pedals: [], knee_levers: [] }, controls: { "pedal.*": "bool", "knee.*": "bool" },
    attributes: { string: "count", fret: "count", active_pedals: "strings", active_knee_levers: "strings" },
  },
  wind: { type: "Wind", options: {}, attributes: { tonguing: ["none", "soft", "normal", "hard", "double", "triple"], ...norms("breath", "growl", "flutter") }, controls: norms("breath", "growl", "flutter") },
  piano: { type: "Piano", options: {}, attributes: { finger: "count", ...norms(...PEDALS) }, controls: {} },
  vocal: {
    type: "Vocal", options: { language: "language", phoneme_alphabet: "string", phoneme_generation: ["none", "text", "reading"] }, defaults: { language: "und", phoneme_alphabet: null, phoneme_generation: "none" },
    attributes: { lyric: "string", reading: "string", phoneme_offsets: "offsets", ...norms("breath", "vibrato") }, controls: norms("breath", "vibrato"),
  },
};
/** Seconds that a phoneme may move, and how many phonemes of a note may (spec §39.7). */
export const MOST_OFFSET = 10, MOST_PHONEMES = 64;
const ARTICULATIONS = ["staccato", "legato", "tenuto", "accent"];

/** The family of `performance:` with its options. */
export function family(value: A.Value, scope: Scope, context: Context): { family: Family; options: Record<string, unknown> } {
  const name = value.kind === "component" ? value.path : value;
  if (name.kind === "string") return fail(scope, value, "unsupported", "This version has no performances of its own kind");
  const text = name.kind === "path" ? name.text : fail(scope, value, "type", `performance is one of ${Object.keys(FAMILIES).join(", ")}`);
  if (!Object.hasOwn(FAMILIES, text)) return fail(scope, name, "unknown", `There is no performance ${text}${hint(text, Object.keys(FAMILIES))}. It is one of ${Object.keys(FAMILIES).join(", ")}`);
  const spec = FAMILIES[text as Family], options: Record<string, unknown> = { ...spec.defaults };
  for (const item of value.kind === "component" ? valued(value.settings, scope) : []) {
    const kind = spec.options[item.name.text];
    if (!kind) return fail(scope, item.name, "unknown", `${text} has no ${item.name.text}${hint(item.name.text, Object.keys(spec.options))}`);
    options[item.name.text] = take(kind, item.name.text, item.value, scope, context);
  }
  const tuning = options.tuning as number[] | undefined;
  if (tuning?.some((p, i) => i && p >= tuning[i - 1])) return fail(scope, value, "range", "tuning goes from the highest string to the lowest one");
  if (options.frets === 0) return fail(scope, value, "range", "frets is at least 1");
  if (text === "bowed_string" && !tuning) return fail(scope, value, "arguments", "bowed_string needs tuning, like [e5, a4, d4, g3]");
  return { family: text as Family, options };
}

function take(kind: Kind, name: string, value: A.Value | A.Settings | A.Curve, scope: Scope, context: Context): unknown {
  if (value.kind === "settings" || value.kind === "component") return fail(scope, value, "type", `${name} takes a value and not a block`);
  if (kind === "curve") return noteCurve(value, scope, context);
  if (value.kind === "curve") return fail(scope, value, "type", `${name} takes one value and not a curve`);
  return checked(kind, name, evaluate(value, scope, context), scope, value);
}
export function checked(kind: Kind, name: string, v: Value, scope: Scope, at: A.Span): unknown {
  const no = (need: string): never => fail(scope, at, "type", `${name} needs ${need}, not ${describe(v)}`);
  if (Array.isArray(kind)) return v.t === "name" && kind.includes(v.v) ? v.v : fail(scope, at, "unknown", `${name} is one of ${kind.join(", ")}`);
  switch (kind) {
    case "norm": { const n = plain(v) ?? no("a number"); return n >= 0 && n <= 1 ? n : fail(scope, at, "range", `${name} is from 0 to 1`); }
    case "count": return v.t === "int" && v.v >= 0 && v.v < 65536 ? v.v : no("a whole number from 0");
    case "bool": return v.t === "bool" ? v.v : no("true or false");
    case "string": return v.t === "string" ? v.v.normalize("NFC") : no('a text in "');
    case "language": return v.t === "string" ? language(v.v, scope, at) : no('a text like "ja-JP"');
    case "strings": return v.t === "list" && v.v.every((x) => x.t === "string") ? [...new Set(v.v.map((x) => (x as { v: string }).v.normalize("NFC")))] : no("a list of texts");
    case "offsets": {
      if (v.t !== "list") return no("a list of times like [-30ms, 10ms]");
      if (v.v.length > MOST_PHONEMES) return fail(scope, at, "range", `${name} has at most ${MOST_PHONEMES} times`);
      return v.v.map((x) => (x.t !== "unit" || x.unit !== "s" ? fail(scope, at, "type", `${name} needs times like -30ms, not ${describe(x)}`) : Math.abs(x.v) <= MOST_OFFSET ? x.v : fail(scope, at, "range", `${name} is from -${MOST_OFFSET}s to ${MOST_OFFSET}s`)));
    }
    case "pitches": return v.t === "list" && v.v.length && v.v.every((x) => x.t === "pitch") ? v.v.map((x) => (x as { v: number }).v) : no("a list of pitches");
    default: return v.t === "range" && v.low.t === "pitch" && v.high.t === "pitch" ? [v.low.v, v.high.v] : no("a range like c1..g7");
  }
}
/** Semitones over the length of a note: `curve { 0st -> 2st }`, or the name of one. */
function noteCurve(value: A.Expr | A.Curve, scope: Scope, context: Context): NoteCurve {
  // The parser has said so already when the curve stands on the note.
  const v = value.kind === "curve" ? undefined : evaluate(value, scope, context), bar = v?.t === "content" && v.v.sort === "curve" ? (v.v.node as A.Curve).items.find((i) => i.kind !== "tail") : undefined;
  if (bar) return fail(scope, value, "place", NO_BARS);
  const list = pieces(value, scope, 1, ONE, context, true, (v, s, at) => (v.t === "unit" && v.unit === "st" ? v.v : fail(s, at, "type", `This needs semitones like 2st, not ${describe(v)}`)));
  const points = list.flatMap((p) => { const a = p.a ?? 0; return [{ at: p.from.value, value: a, ease: p.b === undefined ? "step" as const : p.ease }, ...(p.b === undefined ? [] : [{ at: p.to.value, value: p.b, ease: "step" as const }])]; });
  return points.filter((p, n) => points[n + 1]?.at !== p.at);
}

/** Reads `{ … }` after a note. */
export function attributes(settings: A.Attributes, name: Family, scope: Scope, context: Context): Attributes {
  const out: Attributes = { values: {} }, spec = FAMILIES[name], seen = new Set<string>();
  for (const item of valued(settings, scope)) {
    const key = item.name.text, { value } = item, value_ = () => (value.kind === "settings" || value.kind === "component" || value.kind === "curve" ? fail(scope, value, "type", `${key} takes one value and not a ${value.kind === "curve" ? "curve" : "block"}`) : evaluate(value, scope, context));
    if (seen.has(key)) return fail(scope, item.name, "twice", `This note has ${key} already`);
    seen.add(key);
    if (key === "gate") {
      const v = value_(), n = plain(v) ?? fail(scope, value, "type", `gate needs a number, not ${describe(v)}`);
      out.gate = n > 0 && n <= 2 ? n : fail(scope, value, "range", "gate is more than 0 and at most 2");
    } else if (key === "articulation") {
      const v = value_();
      out.articulation = v.t === "string" ? v.v.normalize("NFC") : v.t === "name" && ARTICULATIONS.includes(v.v) ? v.v : fail(scope, value, "unknown", `articulation is ${ARTICULATIONS.join(", ")} or a text in "`);
    } else if (key === "grace") {
      const v = value_();
      out.grace = v.t === "pitch" ? [v.v] : checked("pitches", key, v, scope, value) as number[];
    } else if (["expression", "pressure", "timbre"].includes(key)) out.values[key] = take("norm", key, value, scope, context);
    else if (key === "pan") { const v = value_(), n = plain(v) ?? fail(scope, value, "type", `pan needs a number, not ${describe(v)}`); out.values.pan = n >= -1 && n <= 1 ? n : fail(scope, value, "range", "pan is from -1 to 1"); } else if (key === "pitch_curve" && name !== "guitar") out.values.pitch_curve = take("curve", key, value, scope, context);
    else if (Object.hasOwn(spec.attributes, key)) out.values[key] = take(spec.attributes[key], key, value, scope, context);
    else if (key === "phonemes" || key === "phoneme_alphabet" || key === "pedals") return fail(scope, item, "unsupported", `This version has no ${key} yet`);
    else {
      const other = (Object.keys(FAMILIES) as Family[]).find((f) => Object.hasOwn(FAMILIES[f].attributes, key));
      return fail(scope, item.name, "unknown", `A ${name} performance has no ${key}${other ? `. Write performance: ${other} in the track` : hint(key, ["gate", "articulation", "expression", "pressure", "timbre", "pan", "pitch_curve", "grace", ...Object.keys(spec.attributes)])}`);
    }
  }
  return out;
}

/** What `Track.item` controls, and how it is named outside. */
export function control(item: string, name: Family): { target: string; kind: Kind } | undefined {
  if (PEDALS.includes(item)) return { target: `pedal.${item}`, kind: "norm" };
  const { controls } = FAMILIES[name], kind = Object.hasOwn(controls, item) ? controls[item] : controls[item.replace(/\..*$/, ".*")];
  return kind && { target: `${name}.${item}`, kind };
}
export const usual = (kind: Kind): number | string | boolean => (kind === "norm" ? 0 : kind === "bool" ? false : Array.isArray(kind) ? (kind.includes("natural") ? "natural" : "unspecified") : "");

/** What the notes of one playing of a section need to become performances. */
export interface Player {
  family: Family;
  options: Record<string, unknown>;
  /** Controls of the section by their name in the song. */
  controls: Map<string, Piece<number | string | boolean>[]>;
  reports: Map<string, Report>;
  scope: Scope;
  context: Context;
  voice: (name: string) => number;
  /** By the chord of the written note. */
  lyrics: Map<number, Lyric>;
  /** Last fret or position of each voice. */
  hands: Map<number, Hand>;
}
interface Hand { fret: number; string: number }

/** Rolls, flams and grace notes, and the lengths that sound (steps 6 and `gate`). */
export function ornaments(items: NoteItem[], context: Context): NoteItem[] {
  const place = context.place!, twenty = (at: Ratio) => { const bpm = place.bpm(place.start.plus(at)); try { return decimal(0.02).times(decimal(bpm)).over(ratio(60)); } catch { return ratio(Math.floor((0.02 * bpm / 60) * 2 ** 24), 2 ** 24); } };
  return items.flatMap((i) => {
    const { gate, ...rest } = i.attributes, main: NoteItem = gate === undefined ? i : { ...i, attributes: rest, duration: i.duration.times(decimal(gate as number)) };
    if (i.cell === "r") {
      const half = i.duration.over(ratio(2));
      return [{ ...i, duration: half }, { ...i, duration: half, at: i.at.plus(half), id: EventId.derived("roll", 0, i.id, 1) }];
    }
    if (i.cell === "f") {
      const early = least(twenty(i.at), i.duration.over(ratio(4)));
      return [{ ...i, at: i.at.minus(early), duration: early, velocity: i.velocity * 0.5 / 0.8, id: EventId.derived("flam", 0, i.id, 1) }, i];
    }
    const { grace, ...plain } = main;
    if (!grace) return [main];
    const each = least(ratio(1, 8), i.duration.over(ratio(4)));
    return [...grace.map((pitch, n): NoteItem => ({ ...plain, attributes: {}, pitch, duration: each, at: i.at.minus(each.times(ratio(grace.length - n))), velocity: i.velocity * 0.8, id: EventId.derived("grace", 0, i.id, n + 1) })), plain];
  });
}

/** Keeps notes inside the section and the song (spec §19.7). Times become beats of the song. */
export function clipped(items: NoteItem[], context: Context): NoteItem[] {
  const { start, length, songStart } = context.place!, stop = start.plus(length);
  return items.flatMap((i) => {
    let from = start.plus(i.at), to = from.plus(i.duration);
    if (!i.free) { if (from.compare(stop) >= 0) return []; to = least(to, stop); }
    from = greatest(from, songStart);
    return to.compare(from) > 0 ? [{ ...i, at: from, duration: to.minus(from) }] : [];
  });
}

const ROLES: Record<string, NonNullable<Performance["hit"]>> = { X: "accent", g: "ghost", o: "open", c: "closed" };
const OPENED: Record<string, string> = { o: "open", c: "closed" };
/** Notes as performances. Times are beats of the song, and `at` gives the time in the section. */
export function perform(items: NoteItem[], p: Player): Performance[] {
  const { start } = p.context.place!, spec = FAMILIES[p.family], now = (name: string, i: NoteItem) => { const c = p.controls.get(name); return c && valueAt(c, greatest(ZERO, i.at.minus(start))); };
  const hands = fingers(items, p);
  return items.map((i, n): Performance => {
    const { expression, pressure, timbre, pan, pitch_curve, bend_curve, guitar, lyric, reading, ...own } = i.attributes, curve = (pitch_curve ?? bend_curve) as NoteCurve | undefined;
    const common: Performance = {
      type: "Note", id: i.id, start: i.at, duration: i.duration, voice: p.voice(i.voice), velocity: i.velocity, expression: (expression as number | undefined) ?? 1, ...(i.articulation && { articulation: i.articulation }),
      ...(i.pitch !== undefined && { pitch: i.pitch }), ...(pressure !== undefined && { pressure: pressure as number }), ...(timbre !== undefined && { timbre: timbre as number }), ...(pan !== undefined && { pan: pan as number }), ...(curve && { curve }),
      values: {}, sources: i.sources, made: i.made,
    };
    if (i.lane !== undefined) return { ...common, type: "Drum", drum: i.lane, hit: ROLES[i.cell!] ?? "normal", ...(OPENED[i.cell!] ? { articulation: OPENED[i.cell!] } : i.lane === "Hat" && !i.articulation && { articulation: "closed" }), values: { hand: "unspecified" } };
    if (guitar) return { ...common, type: "Guitar", values: own };
    const values: Record<string, unknown> = { ...own, ...hands?.[n] };
    // A control stands in where the note does not say anything itself.
    for (const name of Object.keys(spec.attributes)) if (values[name] === undefined) { const v = now(name, i); if (v !== undefined) values[name] = v; }
    switch (p.family) {
      case "guitar": case "harp": values.technique ??= "normal"; break;
      case "bass": values.technique ??= p.options.default_technique; break;
      case "bowed_string": values.bow_direction ??= "none"; break;
      case "accordion": values.manual ??= "right"; values.bellows_direction ??= "unspecified"; break;
      case "wind": values.tonguing ??= "normal"; break;
      case "organ": values.manual ??= ""; values.stops ??= [...p.controls.keys()].filter((k) => k.startsWith("stop.") && now(k, i) === true).map((k) => k.slice(5)).sort(); break;
      case "pedal_steel": {
        if (values.string === undefined || values.fret === undefined) return fault(i, p, "arguments", "pedal_steel notes need string and fret");
        for (const [key, kind, options] of [["active_pedals", "pedal", "pedals"], ["active_knee_levers", "knee", "knee_levers"]]) {
          const known = p.options[options] as string[];
          values[key] ??= known.filter((k) => now(`${kind}.${k}`, i) === true);
          for (const k of values[key] as string[]) if (!known.includes(k)) return fault(i, p, "unknown", `This instrument has no ${kind} ${k}`);
        }
        break;
      }
    }
    if (p.family === "harp") {
      const set = [..."CDEFGAB"].flatMap((c, k) => { const v = now(`pedal.${c}`, i); return v === undefined ? [] : [{ letter: k, pitch_class: [0, 2, 4, 5, 7, 9, 11][k], accidental: v as string }]; });
      const reach = [0, 2, 4, 5, 7, 9, 11].flatMap((pc, k) => { const s = set.find((x) => x.letter === k); return s ? [pc + STATES.indexOf(s.accidental) - 1] : [pc - 1, pc, pc + 1]; }).map((pc) => (pc + 12) % 12), range = p.options.range as [number, number] | undefined;
      if (!reach.includes(((i.pitch! % 12) + 12) % 12)) return fault(i, p, "range", "The pedals of the harp do not reach this note");
      if (range && (i.pitch! < range[0] || i.pitch! > range[1])) return fault(i, p, "range", "This note is outside the range of the harp");
      values.pedals = set.map(({ pitch_class, accidental }) => ({ pitch_class, accidental }));
    }
    if (p.family === "piano" && values.finger !== undefined && !((values.finger as number) >= 1 && (values.finger as number) <= 5)) return fault(i, p, "range", "finger is from 1 to 5");
    let words = p.lyrics.get(i.chord);
    if (p.family === "vocal" && (lyric !== undefined || reading !== undefined)) words = { unit: EventId.lyric(i.id, 1), language: p.options.language as string, wordAfter: false, phraseStart: false, phraseEnd: false, index: 0, count: 1, ...words, surface: (lyric as string) ?? words?.surface ?? "", reading: (reading ?? lyric ?? words?.reading) as string };
    if (words && !words.reading) return fault(i, p, "lyrics", "This note has words without a reading");
    return { ...common, type: spec.type, values, ...(words && { lyric: words }) };
  });
}
function fault(i: NoteItem, p: Player, code: Parameters<Report["add"]>[0], message: string): never {
  const at = i.sources[0], report = p.reports.get(at.file)!;
  return fail({ ...p.scope, module: { ...p.scope.module, report } }, at, code, message);
}

interface Choice { string: number; fret: number; position?: number; finger?: number }
/** Strings for the notes that do not say theirs (spec §36 to §38). A chord takes a string for each note. */
function fingers(items: NoteItem[], p: Player): (Partial<Choice> | undefined)[] | undefined {
  if (p.family !== "guitar" && p.family !== "bass" && p.family !== "bowed_string") return;
  const tuning = p.options.tuning as number[], bowed = p.family === "bowed_string", out: (Partial<Choice> | undefined)[] = [], most = bowed ? (p.options.max_position as number) : (p.options.frets as number);
  const choices = (i: NoteItem): Choice[] => {
    const { string, fret, position, finger } = i.attributes as Partial<Choice>;
    if (string !== undefined && !tuning[string - 1]) return fault(i, p, "range", `There is no string ${string}`);
    if (finger !== undefined && finger > 4) return fault(i, p, "range", "finger is from 0 to 4");
    const all = tuning.flatMap((open, s): Choice[] => {
      const stop = i.pitch! - open, near = Math.round(stop);
      if (near < 0 || Math.abs(stop - near) > 0.01) return [];
      if (!bowed) return near <= most ? [{ string: s + 1, fret: near }] : [];
      if (!near) return [{ string: s + 1, fret: 0, position: 1, finger: 0 }];
      // Each position begins a whole or a half tone higher, and each finger covers two semitones.
      return Array.from({ length: most }, (_, n) => ({ n: n + 1, first: near - Math.floor((n * 12) / 7) })).filter(({ first }) => first >= 1 && first <= 8).map(({ n, first }) => ({ string: s + 1, fret: near, position: n, finger: Math.ceil(first / 2) }));
    }).filter((c) => (string === undefined || c.string === string) && (fret === undefined || c.fret === fret) && (position === undefined || c.position === position) && (finger === undefined || c.finger === finger));
    return all.length ? all : fault(i, p, "range", string === undefined && fret === undefined && position === undefined && finger === undefined ? "This note cannot be played on these strings" : "This place on the strings gives another pitch");
  };
  const less = (a: number[], b: number[]) => { for (let k = 0; k < a.length; k++) if (a[k] !== b[k]) return a[k] < b[k]; return false; };
  const groups = new Map<string, number[]>();
  items.forEach((i, n) => { if (i.lane !== undefined || i.attributes.guitar) return; const key = `${i.voice} ${i.at}`, g = groups.get(key); if (g) g.push(n); else groups.set(key, [n]); });
  for (const group of groups.values()) {
    const voice = p.voice(items[group[0]].voice), before = p.hands.get(voice), all = group.map((n) => choices(items[n]));
    let best: Choice[] | undefined, cost: number[] = [];
    const pick: Choice[] = [], move = (c: Choice) => (before ? Math.abs((bowed ? c.position! : c.fret) - before.fret) : 0);
    // What the first notes cost never gets less with more notes, so a worse beginning ends the search there.
    let steps = 0;
    const search = () => {
      if (++steps > 200_000) return fault(items[group[0]], p, "items", "There are too many ways to play these notes. Write string for some of them");
      if (best && pick.length && !bowed && pick.length < all.length) {
        const frets = pick.map((c) => c.fret), low = all.length === 1 ? [] : [Math.max(...frets) - Math.min(...frets), pick.reduce((a, c) => a + move(c), 0), frets.reduce((a, b) => a + b, 0)];
        if (less(cost.slice(0, low.length), low)) return;
      }
      if (pick.length < all.length) { for (const c of all[pick.length]) if (!pick.some((x) => x.string === c.string)) { pick.push(c); search(); pick.pop(); } return; }
      const frets = pick.map((c) => c.fret), sum = (f: (c: Choice) => number) => pick.reduce((a, c) => a + f(c), 0), strings = pick.map((c) => c.string);
      const costs = bowed ? [sum((c) => (before && c.string !== before.string ? 1 : 0)), sum(move), sum((c) => c.position!), ...strings, ...pick.map((c) => c.finger!)]
        : pick.length === 1 ? [move(pick[0]), frets[0], strings[0]] : [Math.max(...frets) - Math.min(...frets), sum(move), sum((c) => c.fret), ...strings, ...frets];
      if (!best || less(costs, cost)) { best = [...pick]; cost = costs; }
    };
    search();
    if (!best) return fault(items[group[0]], p, "range", "These notes need the same string");
    p.hands.set(voice, { fret: bowed ? best[0].position! : best[0].fret, string: best[0].string });
    group.forEach((n, k) => { const { string, fret, position, finger } = best![k]; out[n] = bowed ? { string, position, finger } : { string, fret }; });
  }
  return out;
}
