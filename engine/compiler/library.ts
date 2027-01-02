// The standard macros (spec §19.8).
import type * as A from "./ast.ts";
import { type Chord, type ChordItem, inOrder, type Item, type NoteItem, toneOf } from "./events.ts";
import { type EventId, random } from "./ids.ts";
import { derive } from "./macros.ts";
import { decimal, least, offset, type Ratio, ratio, ticks, weight, ZERO } from "./ratio.ts";
import { conform, type Context, fail, float, int, octave, pitch, type Scope, type Value } from "./values.ts";
import { hint } from "./diagnostics.ts";

/** `least` may be written, `above` may not. Both narrow the type. */
interface Limit { least?: number; above?: number }
export interface Parameter extends Limit { name: string; /** A type of the language, or the names that may be written. */ type: string | string[]; default?: Value }
const at = (name: string, type: string | string[], value?: Value, limit?: Limit): Parameter => ({ name, type, default: value, ...limit }), ABOVE: Limit = { above: 0 }, SOME: Limit = { least: 0 }, ONE: Limit = { least: 1 };
const name = (v: string): Value => ({ t: "name", v }), length = (n: number, d: number): Value => ({ t: "beats", v: ratio(4 * n, d) }), NULL: Value = { t: "null" };
const TUNING = ["e4", "b3", "g3", "d3", "a2", "e2"], LEADING = at("voice_leading", ["smooth", "fixed"], name("smooth"));

/** What each macro takes, and its parameters after that. */
export const STANDARD: Record<string, { from: "notes" | "chords"; parameters: Parameter[] }> = {
  Humanize: { from: "notes", parameters: [at("timing", "Time or BeatDuration", length(0, 1), SOME), at("velocity", "Norm", float(0)), at("seed", "UInt64", NULL)] },
  Quantize: { from: "notes", parameters: [at("grid", "BeatDuration", undefined, ABOVE), at("strength", "Norm", float(1))] },
  Swing: { from: "notes", parameters: [at("grid", "BeatDuration", length(1, 8), ABOVE), at("amount", "Norm", float(1))] },
  Transpose: { from: "notes", parameters: [at("by", "Semitone")] },
  Accent: { from: "notes", parameters: [at("every", "UInt32", undefined, ONE), at("amount", "Float", float(1.15), SOME), at("offset", "UInt32", int(0))] },
  Arpeggio: { from: "chords", parameters: [at("rate", "BeatDuration", length(1, 8), ABOVE), at("order", ["up", "down", "up_down", "as_chord"], name("up")), at("octave", "Int", int(4)), at("octaves", "UInt8", int(1), ONE)] },
  BassRoot: { from: "chords", parameters: [at("octave", "Int"), at("mode", ["root", "chord_bass"], name("chord_bass"))] },
  WalkingBass: { from: "chords", parameters: [at("octave", "Int"), at("rate", "BeatDuration", length(1, 4), ABOVE)] },
  PianoVoicing: { from: "chords", parameters: [at("range", "Range"), at("voices", "UInt8", int(4), ONE), LEADING] },
  PadVoicing: { from: "chords", parameters: [at("range", "Range"), at("voices", "UInt8", int(4), ONE), LEADING] },
  GuitarVoicing: { from: "chords", parameters: [at("style", ["open", "compact"], name("open")), at("tuning", "List", { t: "list", v: TUNING.map((p): Value => ({ t: "pitch", v: pitch(p) })) }), at("frets", "UInt16", int(24)), at("max_fret_span", "UInt8", int(5))] },
  GuitarStrum: { from: "notes", parameters: [at("style", ["pop8", "custom"], name("pop8")), at("rhythm", "String", NULL), at("spread", "BeatDuration", length(1, 128), SOME)] },
};

const typeName = (text: string, of?: string): A.TypeName => ({ name: { text, from: 0, to: 0 }, ...(of && { of: typeName(of) }), from: 0, to: 0 });
const clamp = (x: number) => Math.min(1, Math.max(0, x)), wrap = (n: number) => ((n % 12) + 12) % 12;
const PITCHES: Record<string, string> = { Range: "Pitch", List: "Pitch" };

/** Runs a standard macro. */
export function standard(macro: string, items: Item[], args: A.Argument[], given: Value[], stage: A.Span, scope: Scope, context: Context): Item[] {
  const { from, parameters } = STANDARD[macro], values: Record<string, Value> = {}, places: Record<string, A.Span> = {};
  if (items.some((i) => i.kind !== (from === "notes" ? "note" : "chord"))) return fail(scope, stage, "type", `${macro} needs ${from}`);
  let next = 0;
  for (const [i, arg] of args.entries()) {
    const p = arg.name ? parameters.find((p) => p.name === arg.name!.text) : parameters[next++];
    if (!p) return fail(scope, arg, "arguments", arg.name ? `${macro} has no ${arg.name.text}${hint(arg.name.text, parameters.map((p) => p.name))}` : `${macro} takes ${parameters.length} arguments`);
    if (values[p.name]) return fail(scope, arg, "arguments", `${macro} has ${p.name} already`);
    const v = given[i];
    places[p.name] = arg.value;
    if (Array.isArray(p.type)) { if (v.t !== "name" || !p.type.includes(v.v)) return fail(scope, arg.value, "type", `${p.name} is one of ${p.type.join(", ")}`); values[p.name] = v; } else if (p.type === "Time or BeatDuration" && v.t === "unit" && v.unit === "s") values[p.name] = v;
    else if (v.t === "null" && p.default?.t === "null") values[p.name] = v;
    else values[p.name] = conform(v, typeName(p.type === "Time or BeatDuration" ? "BeatDuration" : p.type, PITCHES[p.type]), scope, arg.value, context);
  }
  for (const p of parameters) values[p.name] ??= p.default ?? fail(scope, stage, "arguments", `${macro} needs ${p.name}`);
  const n = (key: string) => (values[key] as { v: number }).v, beat = (key: string) => (values[key] as { v: Ratio }).v, word = (key: string) => (values[key] as { v: string }).v;
  const wrong = (key: string, message: string): never => fail(scope, places[key] ?? stage, "range", message);
  for (const { name, least, above } of parameters) {
    const v = values[name], x = v.t === "beats" ? v.v.value : v.t === "unit" || v.t === "int" || v.t === "float" ? v.v : undefined;
    if (x !== undefined && above !== undefined && x <= above) return wrong(name, `${name} is more than ${above}`);
    if (x !== undefined && least !== undefined && x < least) return wrong(name, `${name} is at least ${least}`);
  }
  const place = context.place!, notes = items as NoteItem[], chords = items as ChordItem[];

  /** A note that comes from `from`. */
  const note = (from: Item, id: EventId, start: Ratio, duration: Ratio, pitch: number, velocity: number, group: number, attributes: Record<string, unknown> = {}): NoteItem => ({ kind: "note", id, at: start, duration, pitch, velocity, voice: "", attributes, chord: group, sources: from.sources, made: from.made, ...(from.kind === "chord" && { harmony: from.chord }), ...(from.ahead && { ahead: true }) });

  switch (macro) {
    case "Humanize": {
      const timing = values.timing, velocity = n("velocity"), seconds = timing.t === "unit" ? timing.v : 0, most = timing.t === "beats" ? timing.v : ZERO;
      if ((seconds || most.n || velocity) && values.seed.t === "null") return fail(scope, stage, "arguments", "Humanize needs seed");
      return inOrder(notes.map((i) => humanized(i, timing, velocity, values.seed.t === "null" ? 0 : n("seed"), context)));
    }
    case "Quantize": {
      const grid = beat("grid"), w = weight(n("strength"));
      return inOrder(notes.map((i) => {
        const t = place.start.plus(i.at), q = t.over(grid), low = q.floor(), rest = q.minus(ratio(low)), target = grid.times(ratio(rest.compare(ratio(1, 2)) <= 0 ? low : low + 1));
        return { ...i, at: i.at.plus(target.minus(t).times(w)) };
      }));
    }
    case "Swing": {
      const grid = beat("grid"), delay = grid.times(weight(n("amount"))).over(ratio(3));
      return inOrder(notes.map((i) => (place.start.plus(i.at).over(grid).floor() % 2 ? { ...i, at: i.at.plus(delay) } : i)));
    }
    case "Transpose": return notes.map((i) => {
      if (i.attributes.string !== undefined || i.attributes.fret !== undefined) return fail(scope, stage, "type", "Transpose cannot move notes that have a string and a fret. Change the chords, or use key: in the arrangement");
      return i.pitch === undefined ? i : { ...i, pitch: i.pitch + n("by") };
    });
    case "Accent": {
      const every = n("every"), amount = n("amount");
      return notes.map((i, k) => ((k - n("offset")) % every === 0 ? { ...i, velocity: clamp(i.velocity * amount) } : i));
    }
    case "Arpeggio": {
      const rate = beat("rate"), octaves = n("octaves"), low = 12 * (n("octave") + 1), order = word("order");
      return chords.flatMap((c) => {
        const base = [...new Set(c.chord.tones.map((t) => low + wrap(c.chord.root + t.semitones)))];
        let row = [...new Set(Array.from({ length: octaves }, (_, k) => base.map((p) => p + 12 * k)).flat())];
        if (order !== "as_chord") row.sort((a, b) => a - b);
        if (order === "down") row.reverse();
        if (order === "up_down") row = [...row, ...row.slice(1, -1).reverse()];
        const out: NoteItem[] = [], end = c.at.plus(c.duration);
        for (let t = c.at, k = 0; t.compare(end) < 0; t = t.plus(rate), k++) out.push(note(c, derive(context, c.id), t, least(rate, end.minus(t)), row[k % row.length], 0.8, ++context.group));
        return out;
      });
    }
    case "BassRoot": return chords.map((c) => note(c, derive(context, c.id), c.at, c.duration, bass(c.chord, n("octave"), word("mode") === "chord_bass"), 0.8, ++context.group));
    case "WalkingBass": {
      const rate = beat("rate"), low = 12 * n("octave"), high = low + 35;
      let previous: number | undefined;
      const near = (pc: number) => { let best = NaN; for (let p = low + wrap(pc); p <= high; p += 12) if (!(Math.abs(p - previous!) >= Math.abs(best - previous!))) best = p; return best; };
      return chords.flatMap((c, index) => {
        const { root, tones } = c.chord, end = c.at.plus(c.duration), after = chords[index + 1]?.chord, out: NoteItem[] = [], step = (d: number, other: number) => { const t = toneOf(c.chord, d); return near(root + (typeof t === "number" ? t : other)); };
        for (let t = c.at, k = 0; t.compare(end) < 0; t = t.plus(rate), k++) {
          let p: number;
          if (previous === undefined) p = bass(c.chord, n("octave"), false);
          else if (k % 4 === 0) p = near(root);
          else if (k % 4 === 1) p = step(3, (tones[1] ?? tones[0]).semitones);
          else if (k % 4 === 2) p = step(5, tones.at(-1)!.semitones);
          else if (after) { const target = after.bass !== after.root ? after.bass : after.root, [a, b] = [near(target - 1), near(target + 1)], d = Math.abs(a - previous) - Math.abs(b - previous); p = d < 0 || (!d && a < b) ? a : b; } else p = step(7, 0);
          out.push(note(c, derive(context, c.id), t, least(rate, end.minus(t)), previous = p, 0.8, ++context.group));
        }
        return out;
      });
    }
    case "PianoVoicing": case "PadVoicing": {
      const range = values.range as { low: { v: number }; high: { v: number } }, low = Math.ceil(range.low.v), high = Math.floor(range.high.v), voices = n("voices");
      if (low > high) return wrong("range", "The lower end of range comes first");
      const known = new Map<string, number[] | undefined>();
      let previous: number[] | undefined, lowest: number | undefined;
      return chords.flatMap((c) => {
        const key = `${c.chord.root} ${c.chord.bass} ${c.chord.tones.map((t) => `${t.degree}:${t.semitones}`)} ${previous}`;
        if (!known.has(key)) known.set(key, voicing(c.chord, low, high, voices, previous, lowest));
        previous = known.get(key) ?? fail(scope, stage, "range", `${c.chord.symbol} does not fit in ${octave(low)}..${octave(high)} with ${voices} voices`);
        if (word("voice_leading") === "fixed") lowest ??= c.chord.tones.find((t) => wrap(c.chord.root + t.semitones - previous![0]) === 0)?.degree ?? 1;
        const group = ++context.group;
        return previous.map((p) => note(c, derive(context, c.id), c.at, c.duration, p, macro === "PadVoicing" ? 0.65 : 0.75, group));
      });
    }
    case "GuitarVoicing": {
      const tuning = (values.tuning as { v: { v: number }[] }).v.map((p) => p.v), known = new Map<string, number[] | undefined>();
      if (!tuning.length || tuning.some((p, i) => i && p >= tuning[i - 1])) return wrong("tuning", "tuning goes from the highest string to the lowest one");
      let previous: number[] | undefined;
      return chords.flatMap((c) => {
        const key = `${c.chord.root} ${c.chord.bass} ${c.chord.tones.map((t) => `${t.degree}:${t.semitones}`)} ${previous}`;
        if (!known.has(key)) known.set(key, (word("style") === "compact" ? closed : fingering)(c.chord, tuning, n("frets"), n("max_fret_span"), previous));
        previous = known.get(key) ?? fail(scope, stage, "range", `There is no way to play ${c.chord.symbol} on these strings`);
        const group = ++context.group;
        return previous.flatMap((fret, i) => (fret < 0 ? [] : [{ i, fret }])).reverse().map(({ i, fret }) => note(c, derive(context, c.id), c.at, c.duration, tuning[i] + fret, 0.75, group, { string: i + 1, fret, technique: "normal", guitar: true }));
      });
    }
    default: { // GuitarStrum
      const written = values.rhythm, rhythm = written.t === "string" ? written.v : "D.DU.UD.", spread = beat("spread");
      if (word("style") === "custom" && written.t !== "string") return fail(scope, stage, "arguments", "GuitarStrum with style: custom needs rhythm");
      if (!/^[DU.]*[DU][DU.]*$/.test(rhythm)) return wrong("rhythm", "rhythm has D, U and . with at least one D or U");
      if (notes.some((i) => i.attributes.string === undefined)) return fail(scope, stage, "type", "GuitarStrum needs notes with strings. Use GuitarVoicing first");
      const groups = new Map<string, NoteItem[]>();
      for (const i of notes) { const key = `${i.at} ${i.duration}`, group = groups.get(key); if (group) group.push(i); else groups.set(key, [i]); }
      return inOrder([...groups.values()].flatMap((group) => {
        const cell = group[0].duration.over(ratio(rhythm.length)), end = group[0].at.plus(group[0].duration), wide = least(spread, cell.over(ratio(2)));
        return [...rhythm].flatMap((stroke, k) => {
          if (stroke === ".") return [];
          const start = group[0].at.plus(cell.times(ratio(k))), chord = ++context.group, order = [...group].sort((a, b) => (stroke === "D" ? 1 : -1) * ((b.attributes.string as number) - (a.attributes.string as number)));
          return order.map((i, m): NoteItem => {
            const late = order.length > 1 ? wide.times(ratio(m, order.length - 1)) : ZERO, onset = start.plus(late);
            return { ...i, id: derive(context, i.id), at: onset, duration: least(cell.minus(late), end.minus(onset)), velocity: clamp(i.velocity * (stroke === "D" ? 1 : 0.92)), chord };
          });
        });
      }));
    }
  }
}

/** A note that is a little early or late, and a little louder or softer (spec §19.8.1). */
export function humanized(i: NoteItem, timing: Value, velocity: number, seed: number, context: Context): NoteItem {
  let most = 0;
  if (timing.t === "beats") most = ticks(timing.v);
  else if (timing.t === "unit" && timing.v) {
    const bpm = context.place!.bpm(context.place!.start.plus(i.at));
    try { most = ticks(decimal(timing.v).times(decimal(bpm)).over(ratio(60))); } catch { most = Math.floor((timing.v * bpm / 60) * 2 ** 24); }
  }
  return {
    ...i,
    ...(most && { at: i.at.plus(offset(most, random(seed, { tuple: [i.id, "humanize-time"] }))) }),
    ...(velocity && { velocity: clamp(i.velocity + random(seed, { tuple: [i.id, "humanize-velocity"] }) * 2 * velocity - velocity) }),
  };
}

/** The root in an octave, or the bass note right below it (spec §19.8.7). */
export function bass(c: Chord, octave: number, slash: boolean) { const root = 12 * (octave + 1) + c.root; return slash ? root - wrap(c.root - c.bass) : root; }

/** Whether `a` is better than `b`: the first cost that differs decides. */
const better = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

/** The best pitches for a chord next to the previous ones, with the tone of the degree `lowest` at the bottom if there is one (spec §19.8.9). */
function voicing(c: Chord, low: number, high: number, voices: number, previous: number[] | undefined, lowest?: number): number[] | undefined {
  const tones = [1, 3, 7, 5].flatMap((d) => c.tones.filter((t) => t.degree === d)).concat(c.tones), classes = [...new Set(tones.map((t) => (c.root + t.semitones) % 12))].slice(0, voices);
  const pitches = Array.from({ length: high - low + 1 }, (_, i) => low + i).filter((p) => c.mask >> wrap(p) & 1), middle = (low + high) / 2;
  const wanted = c.tones.map((t) => (t.degree === lowest ? wrap(c.root + t.semitones) : -1)).find((pc) => classes.includes(pc)) ?? c.root % 12;
  let best: number[] | undefined, cost: number[] = [];
  const pick: number[] = [];
  // Costs grow with each voice, so a start that is worse already ends there.
  const search = (from: number, sum: number, missing: number) => {
    const n = pick.length;
    if (missing > voices - n) return;
    if (n === voices) {
      const span = pick[n - 1] - pick[0];
      const costs = previous ? [sum, Math.max(...pick.map((p, i) => Math.abs(p - previous[i]))), span, pick.reduce((a, b) => a + b, 0), ...pick] : [span, pick.reduce((a, p) => a + Math.abs(p - middle), 0), ...pick];
      if (!best || better(costs, cost)) { best = [...pick]; cost = costs; }
      return;
    }
    for (let i = from; i <= pitches.length - (voices - n); i++) {
      const p = pitches[i];
      if (!n && lowest && wrap(p) !== wanted) continue;
      const next = previous ? sum + Math.abs(p - previous[n]) : n ? p - pick[0] : 0;
      if (best && next > cost[0]) { if (previous && p < previous[n]) continue; break; }
      const needed = classes.includes(wrap(p)) && !pick.some((x) => wrap(x) === wrap(p));
      pick.push(p);
      search(i + 1, next, missing - (needed ? 1 : 0));
      pick.pop();
    }
  };
  search(0, 0, classes.length);
  return best;
}

/** Pitch classes that a shape on a guitar cannot leave out. */
const neededOf = (c: Chord) => [...new Set(c.tones.filter((t) => [1, 3, 7].includes(t.degree)).map((t) => (c.root + t.semitones) % 12))];
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);

/** Like `fingering`, for a shape without open strings that can move along the neck: strings side by side, with the bass on the lowest one. */
function closed(c: Chord, tuning: number[], frets: number, widest: number, previous: number[] | undefined): number[] | undefined {
  const needed = neededOf(c), position = (l: number[]) => Math.min(...l.filter((f) => f > 0)), before = previous && position(previous);
  let best: number[] | undefined, cost: number[] = [];
  // From the string of the bass to thinner ones. Each length is a shape.
  const search = (bass: number, pick: number[], low: number, high: number) => {
    if (high - low > widest || (best && (before === undefined ? high : high - low) > cost[0])) return;
    if (pick.length >= 3 && needed.every((pc) => pick.some((f, i) => wrap(tuning[bass - i] + f) === pc))) {
      const all = tuning.map((_, s) => pick[bass - s] ?? -1), span = high - low, muted = tuning.length - pick.length, costs = before === undefined ? [high, span, muted, sum(pick), ...all] : [Math.abs(low - before) + span, span, muted, high, sum(pick), ...all];
      if (!best || better(costs, cost)) { best = all; cost = costs; }
    }
    const s = bass - pick.length;
    if (s < 0 || pick.length === 6) return;
    for (let f = 1; f <= frets; f++) { const pc = wrap(tuning[s] + f); if (pick.length ? c.mask >> pc & 1 : pc === c.bass % 12) search(bass, [...pick, f], Math.min(low, f), Math.max(high, f)); }
  };
  for (let bass = tuning.length - 1; bass >= 2; bass--) search(bass, [], Infinity, 0);
  return best;
}

/** The best fret of each string, -1 for a string that does not sound (spec §19.8.11). */
function fingering(c: Chord, tuning: number[], frets: number, widest: number, previous: number[] | undefined): number[] | undefined {
  const needed = neededOf(c), pick: number[] = [];
  let best: number[] | undefined, cost: number[] = [];
  const search = (move: number, low: number, high: number) => {
    const s = pick.length;
    if (best && (previous ? move : high) > cost[0]) return;
    if (s === tuning.length) {
      const sounding = pick.flatMap((f, i) => (f < 0 ? [] : [wrap(tuning[i] + f)]));
      if (sounding.length < 3 || sounding.length > 6 || needed.some((pc) => !sounding.includes(pc))) return;
      const costs = [high, high ? high - low : 0, tuning.length - sounding.length, pick.reduce((a, f) => a + Math.max(0, f), 0), ...pick];
      if (previous) costs.unshift(move, pick.filter((f, i) => f < 0 !== previous[i] < 0).length);
      if (!best || better(costs, cost)) { best = [...pick]; cost = costs; }
      return;
    }
    for (let f = -1; f <= frets; f++) {
      if (f >= 0 && !(c.mask >> wrap(tuning[s] + f) & 1)) continue;
      const [a, b] = f > 0 ? [Math.min(low, f), Math.max(high, f)] : [low, high];
      if (b && b - a > widest) { if (f > high) break; continue; }
      pick.push(f);
      search(previous && f >= 0 && previous[s] >= 0 ? move + Math.abs(f - previous[s]) : move, a, b);
      pick.pop();
    }
  };
  search(0, Infinity, 0);
  return best;
}
