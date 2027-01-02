// The standard macros (spec §19.8).
import type * as A from "./ast.ts";
import { type Chord, type ChordItem, inOrder, type Item, type NoteItem, toneOf } from "./events.ts";
import { type EventId, random } from "./ids.ts";
import { closed, usual } from "./frets.ts";
import { derive, further, hits } from "./macros.ts";
import { decimal, least, offset, type Ratio, ratio, ticks, weight, ZERO } from "./ratio.ts";
import { conform, type Context, count, fail, float, int, MOST, mod, octave, pitch, type Scope, type Value } from "./values.ts";
import { hint } from "./diagnostics.ts";

/** `least` may be written, `above` may not. Both narrow the type. */
interface Limit { least?: number; above?: number }
export interface Parameter extends Limit { name: string; /** A type of the language, or the names that may be written. */ type: string | string[]; /** A text may be written, too. */ text?: true; default?: Value }
const at = (name: string, type: string | string[], value?: Value, limit?: Limit): Parameter => ({ name, type, default: value, ...limit }), ABOVE: Limit = { above: 0 }, SOME: Limit = { least: 0 }, ONE: Limit = { least: 1 };
const name = (v: string): Value => ({ t: "name", v }), length = (n: number, d: number): Value => ({ t: "beats", v: ratio(4 * n, d) }), NULL: Value = { t: "null" };
const RANGE = (low: string, high: string): Value => ({ t: "range", low: { t: "pitch", v: pitch(low) }, high: { t: "pitch", v: pitch(high) } }), CELL = at("cell", "BeatDuration", length(1, 8), ABOVE);
const TUNING = ["e4", "b3", "g3", "d3", "a2", "e2"], LEADING = at("voice_leading", ["smooth", "fixed"], name("smooth"));

/** What each macro takes, and its parameters after that. */
export const STANDARD: Record<string, { from: "notes" | "chords"; parameters: Parameter[] }> = {
  Humanize: { from: "notes", parameters: [at("timing", "Time or BeatDuration", length(0, 1), SOME), at("velocity", "Norm", float(0)), at("seed", "UInt64", NULL)] },
  Quantize: { from: "notes", parameters: [at("grid", "BeatDuration", undefined, ABOVE), at("strength", "Norm", float(1))] },
  Swing: { from: "notes", parameters: [at("grid", "BeatDuration", length(1, 8), ABOVE), at("amount", "Norm", float(1))] },
  Transpose: { from: "notes", parameters: [at("by", "Semitone")] },
  Accent: { from: "notes", parameters: [at("every", "UInt32", undefined, ONE), at("amount", "Float", float(1.15), SOME), at("offset", "UInt32", int(0))] },
  Arpeggio: { from: "chords", parameters: [at("rate", "BeatDuration", length(1, 8), ABOVE), { ...at("order", ["up", "down", "up_down", "as_chord"], name("up")), text: true }, at("octave", "Int", int(4)), at("octaves", "UInt8", int(1), ONE)] },
  BassLine: { from: "chords", parameters: [at("pattern", "String", NULL), at("octave", "Int", int(2)), CELL, at("mode", ["chord_bass", "root"], name("chord_bass"))] },
  WalkingBass: { from: "chords", parameters: [at("octave", "Int", int(2)), at("rate", "BeatDuration", length(1, 4), ABOVE)] },
  ChordVoicing: { from: "chords", parameters: [at("range", "Range", RANGE("c3", "c5")), at("style", ["close", "open", "drop2", "drop3"], name("close")), at("tones", ["full", "rootless", "shell", "power"], name("full")), at("voices", "UInt8", NULL, ONE), at("bass", "Int", NULL), LEADING] },
  GuitarVoicing: { from: "chords", parameters: [at("style", ["open", "compact"], name("open")), at("tuning", "List", { t: "list", v: TUNING.map((p): Value => ({ t: "pitch", v: pitch(p) })) }), at("frets", "UInt16", int(24)), at("max_fret_span", "UInt8", int(5))] },
  GuitarStrum: { from: "notes", parameters: [at("rhythm", "String", NULL), CELL, at("spread", "BeatDuration", length(1, 128), SOME)] },
  Rhythm: { from: "notes", parameters: [at("pattern", "String"), CELL] },
};

const typeName = (text: string, of?: string): A.TypeName => ({ name: { text, from: 0, to: 0 }, ...(of && { of: typeName(of) }), from: 0, to: 0 });
const clamp = (x: number) => Math.min(1, Math.max(0, x)), loud = (velocity: number, accent: boolean) => (accent ? clamp(velocity * 1.25) : velocity);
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
    if (Array.isArray(p.type)) { if (!(v.t === "name" && p.type.includes(v.v)) && !(p.text && v.t === "string")) return fail(scope, arg.value, "type", `${p.name} is one of ${p.type.join(", ")}${p.text ? ", or a text" : ""}`); values[p.name] = v; } else if (p.type === "Time or BeatDuration" && v.t === "unit" && v.unit === "s") values[p.name] = v;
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
  /** The chords with the next one, for a `^` at the end. Its identity does not change the ones of the others. */
  const all = () => further(chords, context, (after) => after.id) as ChordItem[];
  /** The hits of a rhythm that stands in the parameter `key`. */
  const laid = <T extends Item>(from: T[], rhythm: string, letters: string, cell: Ratio, key: string) => hits(from, rhythm, letters, cell, (k, message) => wrong(k === "rhythm" ? key : k, message), context);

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
        const base = [...new Set(c.chord.tones.map((t) => low + mod(c.chord.root + t.semitones)))];
        const places = values.order.t === "string" ? order : undefined;
        if (places !== undefined && !/^[1-9]+$/.test(places)) return wrong("order", "order has the numbers 1 to 9, counted from the lowest note");
        let row = [...new Set(Array.from({ length: octaves }, (_, k) => base.map((p) => p + 12 * k)).flat())];
        if (order !== "as_chord") row.sort((a, b) => a - b);
        if (order === "down") row.reverse();
        if (order === "up_down") row = [...row, ...row.slice(1, -1).reverse()];
        if (places) { const all = row; row = [...places].map((x) => all[(+x - 1) % all.length] + 12 * octaves * Math.floor((+x - 1) / all.length)); }
        const out: NoteItem[] = [], end = c.at.plus(c.duration);
        for (let t = c.at, k = 0; t.compare(end) < 0; t = t.plus(rate), k++) out.push(note(c, derive(context, c.id), t, least(rate, end.minus(t)), row[k % row.length], 0.8, ++context.group));
        return out;
      });
    }
    case "BassLine": {
      const low = (c: Chord) => bass(c, n("octave"), word("mode") === "chord_bass"), written = values.pattern;
      if (written.t !== "string") return chords.map((c) => note(c, derive(context, c.id), c.at, c.duration, low(c.chord), 0.8, ++context.group));
      return laid(all(), written.v, "13578", beat("cell"), "pattern").map(({ letter, time, duration, accent, items: [c] }) => note({ ...c, ahead: undefined }, derive(context, c.id), time, duration, degreeAbove(c.chord, +letter, low(c.chord)), loud(0.8, accent), ++context.group));
    }
    case "WalkingBass": {
      const rate = beat("rate"), low = 12 * n("octave"), high = low + 35;
      let previous: number | undefined;
      const near = (pc: number) => { let best = NaN; for (let p = low + mod(pc); p <= high; p += 12) if (!(Math.abs(p - previous!) >= Math.abs(best - previous!))) best = p; return best; };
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
    case "ChordVoicing": {
      const range = values.range as { low: { v: number }; high: { v: number } }, low = Math.ceil(range.low.v), high = Math.floor(range.high.v), voices = values.voices.t === "int" ? values.voices.v : undefined, extra = values.bass.t === "int" ? values.bass.v : undefined;
      if (low > high) return wrong("range", "The lower end of range comes first");
      if (voices !== undefined && voices > 12) return wrong("voices", "voices is at most 12");
      let previous: number[] | undefined, lowest: number | undefined, told = false;
      return all().flatMap((c) => {
        const found = voicing(c.chord, { low, high, voices, style: word("style"), tones: word("tones"), previous, lowest });
        if (!found.pitches.length) return wrong("range", `${c.chord.symbol} has no place near ${octave(low)}..${octave(high)}`);
        previous = found.pitches;
        if (found.out && !c.ahead && !told) { told = true; const at = places.range ?? stage; scope.module.report.add("range", `${c.chord.symbol} does not fit in ${octave(low)}..${octave(high)}, so it goes outside`, at.from, at.to, "warning"); }
        if (word("voice_leading") === "fixed") lowest ??= c.chord.tones.find((t) => mod(c.chord.root + t.semitones - previous![0]) === 0)?.degree ?? 1;
        const group = ++context.group, under = extra === undefined ? undefined : 12 * (extra + 1) + mod(c.chord.bass), pitches = under === undefined ? previous : [under, ...previous.filter((p) => p !== under)];
        return pitches.map((p) => note(c, derive(context, c.id), c.at, c.duration, p, 0.75, group));
      });
    }
    case "GuitarVoicing": {
      const tuning = (values.tuning as { v: { v: number }[] }).v.map((p) => p.v), frets = n("frets"), span = n("max_fret_span");
      if (!tuning.length || tuning.some((p, i) => i && p >= tuning[i - 1])) return wrong("tuning", "tuning goes from the highest string to the lowest one");
      let previous: number[] | undefined;
      return all().flatMap((c) => {
        const found = word("style") === "compact" ? closed(c.chord, tuning, frets, span, previous, context) : usual(c.chord, tuning, frets, span, context);
        if (found === undefined) count(MOST + 1, stage, scope, context);
        // The next section says it itself if it cannot play its chord.
        if (!found && c.ahead) return [];
        previous = found ?? fail(scope, stage, "range", `There is no way to play ${c.chord.symbol} on these strings`);
        const group = ++context.group;
        return previous.flatMap((fret, i) => (fret < 0 ? [] : [{ i, fret }])).reverse().map(({ i, fret }) => note(c, derive(context, c.id), c.at, c.duration, tuning[i] + fret, 0.75, group, { string: i + 1, fret, technique: "normal", guitar: true }));
      });
    }
    case "Rhythm": return inOrder(laid(notes, (values.pattern as { v: string }).v, "abc", beat("cell"), "pattern").flatMap(({ letter, time, duration, accent, items: group }) => {
      const low = group.reduce((a, b) => ((b.pitch ?? Infinity) < (a.pitch ?? Infinity) ? b : a)), chord = ++context.group;
      return group.filter((i) => letter === "a" || (i === low) === (letter === "b")).map((i): NoteItem => ({ ...i, id: derive(context, i.id), at: time, duration, velocity: loud(i.velocity, accent), chord, ahead: undefined }));
    }));
    default: { // GuitarStrum
      const written = values.rhythm, spread = beat("spread");
      if (notes.some((i) => i.attributes.string === undefined)) return fail(scope, stage, "type", "GuitarStrum needs notes with strings. Use GuitarVoicing first");
      // Without a rhythm, as much of the usual one as a bar has, or one stroke for a bar that it does not fit.
      const cells = place.bar.over(beat("cell")), [rhythm, cell] = written.t === "string" ? [written.v, beat("cell")] : cells.d === 1 ? ["D.DU.UD.".repeat(Math.ceil(cells.n / 8)).slice(0, cells.n), beat("cell")] : ["D", place.bar];
      return inOrder(laid(notes, rhythm, "DU", cell, "rhythm").flatMap(({ letter, time, duration, accent, items: group }) => {
        const wide = least(spread, duration.over(ratio(2))), chord = ++context.group, order = [...group].sort((a, b) => (letter === "D" ? 1 : -1) * ((b.attributes.string as number) - (a.attributes.string as number)));
        return order.map((i, m): NoteItem => {
          const late = order.length > 1 ? wide.times(ratio(m, order.length - 1)) : ZERO;
          return { ...i, id: derive(context, i.id), at: time.plus(late), duration: duration.minus(late), velocity: loud(clamp(i.velocity * (letter === "D" ? 1 : 0.92)), accent), chord, ahead: undefined };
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
export function bass(c: Chord, octave: number, slash: boolean) { const root = 12 * (octave + 1) + c.root; return slash ? root - mod(c.root - c.bass) : root; }

const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
/** Whether `a` is better than `b`: the first cost that differs decides. */
const better = (a: number[], b: number[]) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };

/** The pitch of a degree above the bass note: 8 is the octave. A chord without the degree lends another tone (spec §19.8.7). */
function degreeAbove(c: Chord, degree: number, low: number): number {
  if (degree === 1) return low;
  if (degree === 8) return low + 12;
  const tone = (d: number) => c.tones.find((t) => t.degree === d)?.semitones, steps = { 3: tone(3) ?? tone(4) ?? tone(2), 5: tone(5), 7: tone(7) ?? tone(6) }[degree] ?? 0;
  return low + 1 + mod(c.root + steps - low - 1);
}

interface Wish { low: number; high: number; voices?: number; style: string; tones: string; previous?: number[]; /** The degree that stays at the bottom. */ lowest?: number }
/** The pitch classes that a voicing has, the most important one first. */
function classesOf(c: Chord, tones: string): number[] {
  const of = (...degrees: number[]) => c.tones.filter((t) => degrees.includes(t.degree)), first = (...degrees: number[]) => degrees.map((d) => of(d)).find((l) => l.length) ?? [], third = first(3, 4, 2);
  const list = tones === "shell" ? [...of(1), ...third, ...first(7, 6, 5)] : tones === "power" ? [...of(1), ...of(5)] : [...of(1), ...third, ...of(7), ...c.tones.filter((t) => t.degree !== 5), ...of(5)];
  const all = [...new Set(list.map((t) => mod(c.root + t.semitones)))];
  return tones === "rootless" && of(6, 7).length ? all.filter((pc) => pc !== mod(c.root)) : all;
}
/** The pitches for a chord next to the previous ones (spec §19.8.9). `out` is how many steps they stand outside the range. */
function voicing(c: Chord, { low, high, voices, style, tones, previous, lowest }: Wish): { pitches: number[]; out: number } {
  const all = classesOf(c, tones), size = voices ?? (tones === "power" ? 3 : tones === "shell" || (tones === "rootless" && !all.includes(mod(c.root))) ? Math.min(4, all.length) : 4), classes = all.slice(0, size);
  const degree = lowest && c.tones.find((t) => t.degree === lowest && classes.includes(mod(c.root + t.semitones))), bottom = tones === "shell" || tones === "power" || (lowest && !degree) ? mod(c.root) : degree ? mod(c.root + degree.semitones) : undefined;
  const middle = (low + high) / 2, rows: number[] = [];
  for (let p = Math.max(0, low - 36); p <= Math.min(127, high + 36); p++) if (classes.includes(mod(p))) rows.push(p);
  let pitches: number[] = [], cost: number[] = [];
  for (let i = 0; i + size <= rows.length; i++) {
    const pick = rows.slice(i, i + size);
    if (style === "open" && size > 2) pick[1] += 12;
    if (style === "drop2" && size > 2) pick[size - 2] -= 12;
    if (style === "drop3" && size > 3) pick[size - 3] -= 12;
    pick.sort((a, b) => a - b);
    if (pick[0] < 0 || pick[size - 1] > 127 || new Set(pick).size < size || (bottom !== undefined && mod(pick[0]) !== bottom)) continue;
    const moves = pick.map((p, k) => Math.abs(p - (previous?.[Math.min(k, previous.length - 1)] ?? middle))), move = sum(moves), span = pick[size - 1] - pick[0];
    const costs = [sum(pick.map((p) => Math.max(0, low - p, p - high))), ...(previous ? [move, Math.max(...moves), span, sum(pick)] : [span, move]), ...pick];
    if (!pitches.length || better(costs, cost)) { pitches = pick; cost = costs; }
  }
  return { pitches, out: cost[0] };
}
