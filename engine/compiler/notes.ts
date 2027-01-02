// The written bars of a part as events (spec §5 to §18, §40). Repeats, replaced bars and fragments are laid out first,
// then each bar is played where it ends up.
import type * as A from "./ast.ts";
import { type PlacedClip, type PlacedComp, positionOf, takesOf } from "./audio.ts";
import { parseChord, voiced } from "./chords.ts";
import { evaluate, reference } from "./convert.ts";
import { type Chord, type ChordItem, type Item, type KeyContext, type NoteItem, type Source, type Step, toneOf } from "./events.ts";
import { EventId } from "./ids.ts";
import { bass } from "./library.ts";
import { pipeline } from "./macros.ts";
import type { PartModel, SectionModel } from "./names.ts";
import { multiple, noteLength, ONE, Ratio, ratio, ZERO } from "./ratio.ts";
import { attempt, type Content, type Context, describe, fail, letter, type Scope } from "./values.ts";

export const LEVELS: Record<string, number> = { pp: 0.2, p: 0.35, mp: 0.5, mf: 0.65, f: 0.85, ff: 1 };
const DRUMS: Record<string, number> = { x: 0.8, X: 1, g: 0.35, o: 0.8, c: 0.8, r: 0.75, f: 0.8 };
/** Most bars of a section, and most events of a voice. */
export const BARS = 20_000, EVENTS = 1_000_000;
const QUARTER = ONE, SIXTEENTH = ratio(1, 4);

/** One playing of a section, as its parts need it. */
export interface Playing {
  model: SectionModel;
  occurrence: number;
  /** Number of bars, and the length of one. */
  bars: number;
  bar: Ratio;
  /** Length of the section before, or undefined at the start of the song. */
  before?: Ratio;
  /** The last bar of a song that begins with a pickup may be short. */
  short: boolean;
  key?: KeyContext;
  chords: ChordItem[];
  sections: Map<string, SectionModel>;
  context: Context;
}
export interface Attributes { gate?: number; articulation?: string; grace?: number[]; values: Record<string, unknown> }
export interface PartContext extends Playing {
  part: string;
  /** Reads `{ technique: hammer }` for the performance of the track. */
  attributes: (settings: A.Attributes, scope: Scope) => Attributes;
  /** The strength that `dynamics` sets at a time, if the section has it. */
  dynamics?: (at: Ratio) => number;
}
export interface Expanded { items: Item[]; stages: Stages; /** How many of the stages belong to the chords themselves. */ inner?: number; /** How long before the section the pickup begins. */ lead: Ratio; voices: string[]; /** Audio at its place in the section. */ clips: PlacedClip[]; comps: PlacedComp[]; /** Whether audio is written, also with errors. */ audio: boolean }
export type Stages = { stage: A.Stage | A.Call; scope: Scope }[];

/** What the bars of a pattern share. */
interface Frame {
  scope: Scope;
  unit?: Ratio;
  strength?: number;
  voicing?: { open: boolean; from: number };
  /** Changes with each fragment, because a tie does not go into it or out of it. */
  home: object;
  made: readonly Step[];
  pipe?: Pipe;
}
/** A fragment that goes through macros after its notes are known. */
interface Pipe { stages: Stages; up?: Pipe; depth: number }
interface CellBar { bar: A.Bar<A.Cells>; frame: Frame; name: A.Word }
/** One bar of the section. */
interface Slot {
  frame: Frame;
  bar?: A.Bar<A.NoteItem | A.ChordItem>;
  lanes?: Map<string, CellBar>;
  chords?: boolean;
  /** Nothing before this bar can be tied into it. */
  start?: boolean;
}
type Bars = (A.PatternItem | A.Chords["items"][number])[];

const span = (scope: Scope, at: A.Span): Source => ({ file: scope.module.uri, from: at.from, to: at.to });
export function unitOf(text: string, scope: Scope, at: A.Span): Ratio {
  const [, n, kind, a, b] = text.match(/^@(\d+)([dt]?)(?:\((\d+):(\d+)\))?$/)!;
  if (!Number(n) || (a && !Number(a)) || (b && !Number(b))) return fail(scope, at, "range", "A length is more than 0");
  const base = noteLength(`1/${Number(n)}${kind}`);
  return a ? base.times(ratio(Number(b), Number(a))) : base;
}
const long = (d: A.Word | undefined, scope: Scope): Ratio => { try { return d ? multiple(d.text.slice(1)) : ONE; } catch { return fail(scope, d!, "range", "A length is more than 0"); } };
export function strengthOf(w: A.Word, scope: Scope): number {
  const text = w.text.replace(/^!/, "");
  if (/^\d/.test(text)) return Number(text) <= 1 ? Number(text) : fail(scope, w, "range", "A strength is from 0 to 1");
  return LEVELS[text] ?? fail(scope, w, "unknown", `There is no strength ${text}. Use ${Object.keys(LEVELS).join(", ")} or a number from 0 to 1`);
}
/** What can stand where notes stand. Chords need a macro that makes notes. */
const SOUNDS = ["notes", "drums", "chords"];


/** Reads the head of a pattern: `@8 !mf` and `voicing:`. */
function head(p: A.Pattern, frame: Frame, context: Context): Frame {
  const next = { ...frame };
  for (const kind of ["unit", "strength"]) for (const i of p.items.filter((i) => i.kind === kind).slice(0, -1)) frame.scope.module.report.add("unused", "Another one before the first note takes its place", i.from, i.to, "warning");
  for (const i of p.items) {
    if (i.kind === "unit") next.unit = attempt(frame.scope, i, () => unitOf(i.text, frame.scope, i), next.unit);
    else if (i.kind === "strength") next.strength = attempt(frame.scope, i, () => strengthOf(i, frame.scope), next.strength);
    else if (i.kind === "voicing") next.voicing = attempt(frame.scope, i.value, () => {
      const v = evaluate(i.value, frame.scope, context);
      return v.t === "voicing" ? v : fail(frame.scope, i.value, "type", `voicing is close(c4) or open(c4), not ${describe(v)}`);
    }, next.voicing);
  }
  return next;
}
/** Whether bars are written in a pattern. */
const whole = (node: A.Pattern | A.Chords): boolean => ("lanes" in node && node.lanes) || node.items.some((i) => i.kind === "bar" || i.kind === "repeat" || i.kind === "loop");

class Line {
  readonly c: PartContext;
  /** `main` or `pickup`, and the voice. */
  region = "main";
  voice: string;
  items: { item: Item; pipe?: Pipe }[] = [];
  /** Notes that `~` goes on with. `lost` follows a bar with a mistake. */
  last: { notes: (NoteItem | ChordItem)[]; home: object } | "lost" | undefined;
  /** Items of the pattern that may end with `~:2`, and notes after the last bar line of a pickup. */
  main: A.PatternItem[] | undefined;
  loose: A.NoteItem[] | undefined;
  constructor(c: PartContext, voice: string) { this.c = c; this.voice = voice; }

  /** The fragment behind `$name`, or undefined for another value. */
  content(ref: A.Ref, scope: Scope): Content | undefined { const v = reference(ref, scope, this.c.context); return v.t === "content" ? v.v : undefined; }
  /** Whether a fragment has whole bars. What cannot sound counts too, so that `run` says what it is. */
  full(c: Content): boolean {
    if (!SOUNDS.includes(c.sort)) return true;
    const { items } = c.node as A.Pattern, only = items.length === 1 && items[0].kind === "tail" && items[0].items.length === 1 ? items[0].items[0] : undefined;
    const ref = only?.kind === "note" && only.sound.kind === "ref" ? only.sound : undefined, inner = ref && this.content(ref, c.scope);
    return whole(c.node as A.Pattern) || (!!inner && this.full(inner));
  }
  inside(c: Content, frame: Frame): Frame {
    const pipe = c.stages.length ? { stages: c.stages, up: frame.pipe, depth: (frame.pipe?.depth ?? 0) + 1 } : frame.pipe;
    const next: Frame = { scope: c.scope, home: {}, made: [...frame.made, { kind: "fragment", definition: c.name }], pipe, voicing: frame.voicing };
    return "lanes" in c.node ? head(c.node, next, this.c.context) : next;
  }

  /** The bars of a pattern in order. `limit` is where the section ends, and without it `loop` counts as nothing. */
  lay(items: Bars, frame: Frame, out: Slot[], limit: number | undefined, chords = false, first = true): Slot[] {
    const { scope } = frame, begin = out.length;
    let looped = false;
    for (const item of items) {
      if (out.length > BARS) return fail(scope, item, "items", `A section has at most ${BARS} bars`);
      const start = first && out.length === begin;
      if (looped && ["bar", "repeat", "loop", "tail"].includes(item.kind)) { scope.module.report.add("bars", "Nothing can follow loop, because it goes on to the end", item.from, item.to); return out; }
      switch (item.kind) {
        case "unit": case "strength": case "voicing": case "at": case "pickup": case "free": case "audio": case "takes": case "voice": break;
        case "bad": out.push({ frame }); break;
        case "bar":
          if (item.bad) out.push({ frame });
          else if (item.again) {
            const last = start ? undefined : out.at(-1);
            if (!last) scope.module.report.add("bars", "% repeats the bar before it, and there is none", item.from, item.to);
            for (let n = 0; n < item.again && !(limit !== undefined && out.length > limit); n++) out.push(last ? { ...last, start: false } : { frame });
          } else this.bar(item as A.Bar<A.NoteItem>, frame, out, limit, chords, start);
          break;
        case "repeat": {
          const made: Frame = { ...frame, made: [...frame.made, { kind: "repeat", definition: "( )" }] };
          for (let n = 0; n < item.times && !(limit !== undefined && out.length > limit); n++) this.lay(item.bars as Bars, n ? made : frame, out, limit, chords, start && !n);
          break;
        }
        case "loop": {
          looped = true;
          const pattern = "chords" in item ? item.chords : item.pattern;
          if (limit === undefined) break;
          this.only(pattern, ["loop"], scope, "loop");
          const inner = "lanes" in pattern ? head(pattern, frame, this.c.context) : frame, body = { ...inner, made: [...inner.made, { kind: "repeat" as const, definition: "loop" }] };
          for (let n = 0; out.length < limit; n++) {
            const at = out.length;
            this.pattern(pattern, n ? body : inner, out, limit, chords);
            if (out.length === at) { scope.module.report.add("bars", "loop needs at least one bar that ends with |", item.from, item.to); break; }
            out[at] = { ...out[at], start: true };
          }
          if (out.length > limit) out.length = limit;
          break;
        }
        case "tail": {
          // `{ $riff }` may leave out the bar line, and so may chords.
          const only = item.items.length === 1 ? item.items[0] : undefined, ref = only?.kind === "note" ? (only.sound.kind === "ref" ? only.sound : undefined) : undefined;
          if (chords || (ref && attempt(scope, ref, () => { const c = this.content(ref, scope); return c && this.full(c); }, true))) this.bar({ kind: "bar", items: item.items as A.NoteItem[], from: item.from, to: item.to }, frame, out, limit, chords, start);
          else if (this.region === "pickup") this.loose = item.items as A.NoteItem[];
          else if (only?.kind !== "tie" || items !== this.main) scope.module.report.add("bars", "A bar ends with |", item.from, item.to);
          break;
        }
        case "ref": case "lane": break;
      }
    }
    return out;
  }
  /** Bars of a pattern of either kind. */
  pattern(p: A.Pattern | A.Chords, frame: Frame, out: Slot[], limit: number | undefined, chords: boolean) {
    if (!("lanes" in p) || !p.lanes) return this.lay(p.items as Bars, frame, out, limit, chords);
    const at = out.length, base = p.items.find((i) => i.kind === "ref"), lanes = new Map<string, A.Lane>();
    if (base) attempt(frame.scope, base, () => {
      const c = this.content(base, frame.scope);
      if (c?.sort !== "drums") return fail(frame.scope, base, "type", `$${base.name} before lanes needs to be drums`);
      this.pattern(c.node as A.Pattern, this.inside(c, frame), out, limit, false);
    }, undefined);
    for (const i of p.items) if (i.kind === "lane") {
      if (lanes.has(i.name.text)) { frame.scope.module.report.add("twice", `There is another lane ${i.name.text}`, i.name.from, i.name.to); continue; }
      lanes.set(i.name.text, i);
    }
    for (const [name, lane] of lanes) {
      const bars = this.lay(lane.bars as unknown as Bars, frame, [], limit === undefined ? undefined : limit - at);
      while (out.length < at + bars.length) out.push({ frame, lanes: new Map() });
      for (let n = at; n < out.length; n++) {
        const next = new Map(out[n].lanes), bar = bars[n - at];
        next.delete(name);
        if (bar?.bar) next.set(name, { bar: bar.bar as unknown as A.Bar<A.Cells>, frame: bar.frame, name: lane.name });
        out[n] = { ...out[n], lanes: next };
      }
    }
    // Lanes that begin where loops stand would need a place of their own.
    const loops = p.items.filter((i) => i.kind === "loop");
    if (loops.length) this.lay(loops, frame, out, limit);
    return out;
  }
  /** One written bar, or the bars of the fragment that stands alone in it. */
  bar(bar: A.Bar<A.NoteItem>, frame: Frame, out: Slot[], limit: number | undefined, chords: boolean, start: boolean) {
    const { scope } = frame, only = bar.items.length === 1 ? bar.items[0] as A.NoteItem | A.ChordItem : undefined;
    const ref = only?.kind === "ref" ? only : only?.kind === "note" && only.sound.kind === "ref" ? only.sound : undefined;
    const c = ref && attempt(scope, ref, () => this.content(ref, scope), "bad" as const);
    if (c === "bad") { out.push({ frame }); return; }
    if (!c || !SOUNDS.includes(c.sort) || !this.full(c)) { out.push({ frame, bar, ...(chords && { chords }), ...(start && { start }) }); return; }
    const times = only!.kind === "note" ? only!.times : 1;
    if (only!.kind === "note" && (only!.duration || only!.mark || only!.strength || only!.attributes)) { scope.module.report.add("place", "A fragment with bars takes only *2", only!.from, only!.to); out.push({ frame }); return; }
    if (chords ? c.sort !== "chords" : !SOUNDS.includes(c.sort)) { scope.module.report.add("type", `$${ref!.name} is ${describe({ t: "content", v: c })}, not ${chords ? "chords" : "notes"}`, ref!.from, ref!.to); out.push({ frame }); return; }
    for (let n = 0; n < times && !(limit !== undefined && out.length > limit); n++) {
      const at = out.length, inner = this.inside(c, frame);
      this.only(c.node as A.Pattern, ["loop"], c.scope, "a fragment");
      this.pattern(c.node as A.Pattern, inner, out, limit, c.sort === "chords");
      if (out.length > at) out[at] = { ...out[at], start: true };
      // What the caller writes next cannot go on with the notes of the fragment, see `tie`.
    }
  }
  /** Reports what may only stand directly in a part. */
  only(p: A.Pattern | A.Chords, allowed: string[], scope: Scope, where: string) {
    if (!("lanes" in p)) return;
    for (const i of p.items) if (["loop", "at", "pickup", "voice", "voicing", "free", "audio", "takes"].includes(i.kind) && !allowed.includes(i.kind)) scope.module.report.add("place", `${i.kind === "at" ? "bar" : i.kind} cannot stand inside ${where}`, i.from, i.to);
  }

  /** The bars of a line from its first to its last one. Bars with `bar N { … }` are in their place. */
  slots(p: A.Pattern, frame: Frame): Slot[] {
    this.main = p.items;
    const { bars } = this.c, out: Slot[] = [];
    this.pattern(p, frame, out, bars, false);
    if (out.length > bars) {
      const at = out[bars].bar ?? [...(out[bars].lanes?.values() ?? [])][0]?.bar ?? p;
      frame.scope.module.report.add("long", `${this.c.model.name} has ${bars} ${bars === 1 ? "bar" : "bars"}, and this is bar ${bars + 1}`, at.from, at.to);
      out.length = bars;
    }
    return out;
  }
  replace(out: Slot[], p: A.Pattern, frame: Frame) {
    const { bars } = this.c, { scope } = frame, taken = new Set<string>();
    for (const item of p.items) {
      if (item.kind !== "at") continue;
      const { first, last } = item, say = (message: string) => scope.module.report.add("bars", message, item.from, item.to), size = last - first + 1;
      if (first < 1 || last < first) { say(`There are no bars ${first}..${last}`); continue; }
      if (last > bars) { say(`There is no bar ${last}. ${this.c.model.name} has ${bars}`); continue; }
      this.only(item.pattern, ["loop"], scope, "bar");
      const inner = head(item.pattern, { ...frame, home: {} }, this.c.context), content = this.pattern(item.pattern, inner, [], size, false);
      if (content.length !== size) { say(content.length > size ? `This has more bars than ${size}` : `This needs ${size} bars and has ${content.length}`); continue; }
      while (out.length < last) out.push({ frame });
      content.forEach((slot, n) => {
        const at = first - 1 + n, keys = slot.lanes ? [...slot.lanes.keys()].map((l) => `${at} ${l}`) : [`${at}`];
        if (keys.some((k) => taken.has(k))) { if (!n || !taken.has(`${at - 1} said`)) say(`Bar ${at + 1} is replaced already`); taken.add(`${at} said`); return; }
        for (const k of keys) taken.add(k);
        const old = out[at];
        out[at] = slot.lanes && (old.lanes || !old.bar) ? { ...slot, lanes: new Map([...(old.lanes ?? []), ...slot.lanes]) } : { ...slot, start: n === 0 };
      });
    }
  }

  // Playing ----------------------------------------------------------------------------------------------------------

  /** Notes, ties and rests from `from` on. Returns where they end. */
  run(items: (A.NoteItem | A.ChordItem)[], frame: Frame, from: Ratio, end: Ratio | undefined, state: { octave?: number; index: number }, bar: number): Ratio {
    const { scope } = frame;
    let at = from, unit = frame.unit ?? QUARTER;
    const next = (length: Ratio, item: A.Span) => {
      const to = at.plus(length);
      return end && to.compare(end) > 0 ? fail(scope, item, "long", `This goes past the end of the bar. The bar has ${end.minus(from)} ${end.minus(from).toString() === "1" ? "beat" : "beats"}`) : to;
    };
    for (const item of items) {
      if (this.items.length > EVENTS) return fail(scope, item, "items", "This makes too many events");
      if (item.kind === "unit") { unit = unitOf(item.text, scope, item); continue; }
      if (item.kind === "symbol" || item.kind === "ref") continue;
      if (item.kind === "rest" || item.kind === "tie") {
        const alone = items.length === 1 && !item.duration && end, to = alone ? end : next(unit.times(long(item.duration, scope)), item);
        if (item.kind === "tie") this.tie(to.minus(at), item, frame); else this.last = undefined;
        at = to;
        continue;
      }
      const value = item.sound.kind === "ref" ? reference(item.sound, scope, this.c.context) : undefined;
      if (value?.t === "content") {
        const ref = item.sound as A.Ref, c = value.v, node = c.node as A.Pattern;
        if (!SOUNDS.includes(c.sort)) return fail(scope, ref, "type", `$${ref.name} is ${describe(value)}, not notes`);
        if (this.full(c)) return fail(scope, ref, "place", `$${ref.name} has whole bars, so it stands alone between two |`);
        if (item.duration || item.mark || item.strength || item.attributes) return fail(scope, item, "place", "A fragment takes only *2");
        for (let n = 0; n < item.times; n++) {
          const inner = this.inside(c, frame), tail = node.items.find((i) => i.kind === "tail");
          this.last = undefined;
          this.only(node, [], c.scope, "a fragment");
          const inside = { index: state.index };
          if (tail) at = c.sort === "chords" ? this.chordRun(tail.items as unknown as A.ChordItem[], inner, at, undefined, inside, bar) : this.run(tail.items as A.NoteItem[], inner, at, undefined, inside, bar);
          state.index = inside.index;
          if (end && at.compare(end) > 0) return fail(scope, item, "long", "This goes past the end of the bar");
          this.last = undefined;
        }
        continue;
      }
      const length = unit.times(long(item.duration, scope)), more = item.attributes && this.c.attributes(item.attributes, scope);
      for (let n = 0; n < item.times; n++) { const to = next(length, item); this.note(item, value, at, length, frame, state, bar, more); at = to; }
    }
    return at;
  }
  tie(length: Ratio, item: A.Span, frame: Frame) {
    const { last } = this;
    if (last === "lost") return;
    if (!last || last.home !== frame.home) return fail(frame.scope, item, "tie", "~ goes on with the note before it, and there is none");
    for (const n of last.notes) n.duration = n.duration.plus(length);
  }

  /** Pitches of a sound, from the lowest one. */
  pitches(sound: A.Note["sound"], value: ReturnType<typeof reference> | undefined, at: Ratio, frame: Frame, state: { octave?: number }): number[] {
    const { scope } = frame;
    if (value) return value.t === "pitch" ? [value.v] : fail(scope, sound, "type", `This needs notes or a pitch, not ${describe(value)}`);
    if (sound.kind === "stack") {
      const all: number[] = [];
      let first: number | undefined;
      const inner = { octave: state.octave };
      for (const p of sound.pitches) {
        const v = this.relative(p, scope, inner);
        if (all.includes(v)) return fail(scope, p, "twice", "This pitch is in the chord already");
        all.push(v);
        first ??= inner.octave;
      }
      state.octave = first;
      return all.sort((a, b) => a - b);
    }
    if (sound.kind === "pitch") return [this.relative(sound, scope, state)];
    const chord = this.chordAt(at);
    if (sound.kind === "chord") return voiced(chord ?? fail(scope, sound, "chord", "There is no chord here"), frame.voicing?.open ?? false, frame.voicing?.from ?? 60);
    const [, tone, octave] = (sound as A.Word).text.match(/^([a-z]+?)(-?\d+)?$/)!;
    const root = 12 * (this.octave(octave, sound, scope, state) + 1);
    if (!chord) return fail(scope, sound, "chord", "There is no chord here");
    if (tone === "root" || tone === "bass") return [bass(chord, state.octave!, tone === "bass")];
    const steps = toneOf(chord, { third: 3, fifth: 5, seventh: 7, ninth: 9 }[tone]!);
    return [typeof steps === "number" ? root + chord.root + steps : fail(scope, sound, "chord", steps)];
  }
  octave(written: string | undefined, at: A.Span, scope: Scope, state: { octave?: number }) {
    if (written !== undefined) state.octave = Number(written);
    return state.octave ?? fail(scope, at, "octave", "The first note of a bar needs an octave, like c4");
  }
  relative(p: A.Pitch, scope: Scope, state: { octave?: number }) {
    const [, name, octave] = p.text.match(/^([a-g][#b]*)(-?\d+)?$/)!;
    return 12 * (this.octave(octave, p, scope, state) + 1) + letter(name);
  }
  chordAt(at: Ratio): Chord | undefined {
    const t = at.n < 0 || this.region === "pickup" ? ZERO : at;
    return this.c.chords.find((c) => c.at.compare(t) <= 0 && c.at.plus(c.duration).compare(t) > 0)?.chord;
  }
  /** The strength where neither the note nor the drum cell says it. */
  level(at: Ratio, frame: Frame): number | undefined { return this.c.dynamics?.(this.region === "pickup" ? ZERO : at) ?? frame.strength; }

  note(item: A.Note, value: ReturnType<typeof reference> | undefined, at: Ratio, duration: Ratio, frame: Frame, state: { octave?: number; index: number }, bar: number, more: Attributes | undefined) {
    const { scope } = frame, pitches = this.pitches(item.sound, value, at, frame, state), accent = item.mark?.text === ">";
    const strength = item.strength ? strengthOf(item.strength, scope) : this.level(at, frame) ?? LEVELS.mf, gate = more?.gate ?? (item.mark?.text === "'" ? 0.5 : undefined);
    const articulation = more?.articulation ?? (accent ? "accent" : item.mark ? "staccato" : undefined), source = [span(scope, item)], group = ++this.c.context.group, index = state.index++;
    const notes = pitches.map((pitch, tone): NoteItem => ({
      kind: "note", id: this.id("", bar, index, tone), at, duration, pitch, velocity: accent ? Math.min(1, strength * 1.15) : strength, ...(articulation && { articulation }),
      voice: this.voice, attributes: { ...more?.values, ...(gate !== undefined && { gate }) }, ...(more?.grace && !tone && { grace: more.grace }), chord: group, sources: source, made: frame.made,
    }));
    for (const n of notes) this.items.push({ item: n, pipe: frame.pipe });
    this.last = { notes, home: frame.home };
  }
  id(lane: string, bar: number, index: number, tone: number) { return EventId.written(this.c.model.name, this.c.occurrence, this.c.part, this.voice, this.region, lane, bar, index, tone); }

  /** Plays `f`, or takes back what it did. */
  whole(scope: Scope, at: A.Span, f: () => void) {
    const { last } = this, count = this.items.length, lengths = typeof last === "object" ? last.notes.map((n) => n.duration) : [];
    if (attempt(scope, at, () => { f(); return true; }, false)) return;
    this.items.length = count;
    if (typeof last === "object") last.notes.forEach((n, i) => { n.duration = lengths[i]; });
    this.last = "lost";
  }

  play(slots: Slot[], offset = ZERO) {
    const { bar: size } = this.c;
    slots.forEach((slot, n) => {
      const from = offset.plus(size.times(ratio(n))), end = from.plus(size), { bar, frame } = slot, final = this.region === "main" && this.c.short && n === this.c.bars - 1;
      if (slot.lanes) { this.last = undefined; for (const cells of slot.lanes.values()) this.whole(cells.frame.scope, cells.bar, () => this.cells(cells, from, end, n + 1, final)); return; }
      if (!bar) { this.last = "lost"; return; }
      if (slot.start) this.last = undefined;
      this.whole(frame.scope, bar, () => {
        if (slot.chords) { this.chordRun(bar.items as A.ChordItem[], frame, from, end, { index: 0 }, n + 1); return; }
        const to = this.run(bar.items as A.NoteItem[], frame, from, end, { index: 0 }, n + 1);
        if (to.compare(end) < 0 && !final && bar.items.some((i) => i.kind !== "rest" && i.kind !== "tie" && i.kind !== "unit")) this.missing(frame.scope, bar, end.minus(to));
      });
    });
  }
  missing(scope: Scope, bar: A.Span, rest: Ratio) { scope.module.report.add("short", `This bar is ${rest} ${rest.toString() === "1" ? "beat" : "beats"} short. The rest is silent`, bar.from, bar.to, "warning"); }
  cells({ bar, frame, name }: CellBar, from: Ratio, end: Ratio, number: number, final: boolean) {
    const unit = frame.unit ?? SIXTEENTH, { scope } = frame;
    let at = from, index = 0;
    for (const item of bar.items) {
      if (item.kind !== "cells") continue;
      for (const [k, cell] of [...item.text].entries()) {
        const to = at.plus(unit), place = { from: item.from + k, to: item.from + k + 1 };
        if (to.compare(end) > 0) return fail(scope, { from: place.from, to: item.to }, "long", `This goes past the end of the bar, which has ${end.minus(from).over(unit)} cells`);
        if (cell !== ".") this.hit(name.text, cell, at, unit, frame, number, index, place);
        at = to;
        index++;
      }
    }
    if (index && at.compare(end) < 0 && !final) this.missing(scope, bar, end.minus(at));
  }
  hit(lane: string, cell: string, at: Ratio, duration: Ratio, frame: Frame, bar: number, index: number, place: A.Span) {
    const level = this.level(at, frame), articulation = cell === "o" ? "open" : cell === "c" || (lane === "Hat" && "xXg".includes(cell)) ? "closed" : undefined;
    this.items.push({ pipe: frame.pipe, item: {
      kind: "note", id: this.id(lane, bar, index, 0), at, duration, velocity: Math.min(1, DRUMS[cell] * (level === undefined ? 1 : level / LEVELS.mf)), ...(articulation && { articulation }),
      voice: this.voice, attributes: {}, lane, cell, chord: ++this.c.context.group, sources: [span(frame.scope, place)], made: frame.made,
    } });
  }

  /** Chords: evenly over the bar, or in quarters when a length is written. Without `end`, every chord is a quarter. */
  chordRun(items: A.ChordItem[], frame: Frame, from: Ratio, end: Ratio | undefined, state: { index: number }, bar: number): Ratio {
    const flat = this.flat(items, frame), even = !!end && !flat.some((i) => "duration" in i.item && i.item.duration), size = end && even ? end.minus(from).over(ratio(flat.length)) : QUARTER;
    let at = from;
    for (const { item, frame: f } of flat) {
      const to = at.plus(even ? size : size.times(long(item.duration, f.scope)));
      if (end && to.compare(end) > 0) return fail(f.scope, item, "long", "This goes past the end of the bar");
      if (item.kind === "tie") this.tie(to.minus(at), item, f);
      else if (item.kind === "symbol") {
        const chord = parseChord(item.text, this.c.key);
        if (typeof chord === "string") return fail(f.scope, item, "chord", chord);
        const event: ChordItem | undefined = chord ? { kind: "chord", id: this.id("", bar, state.index++, 0), at, duration: to.minus(at), chord, index: 0, sources: [span(f.scope, item)], made: f.made } : undefined;
        if (event) this.items.push({ item: event, pipe: f.pipe });
        this.last = { notes: event ? [event] : [], home: f.home };
      }
      at = to;
    }
    if (end && at.compare(end) < 0 && items.some((i) => i.kind !== "tie")) this.missing(frame.scope, { from: items[0].from, to: items.at(-1)!.to }, end.minus(at));
    return at;
  }
  /** Chords with the ones of short fragments in their place. */
  flat(items: A.ChordItem[], frame: Frame): { item: Exclude<A.ChordItem, A.Ref>; frame: Frame }[] {
    return items.flatMap((item) => {
      if (item.kind !== "ref") return [{ item, frame }];
      const c = this.content(item, frame.scope);
      if (c?.sort !== "chords") return fail(frame.scope, item, "type", `$${item.name} is not chords`);
      if (whole(c.node as A.Chords)) return fail(frame.scope, item, "place", `$${item.name} has whole bars, so it stands alone between two |`);
      if (item.duration) return fail(frame.scope, item.duration, "place", "The chords of a fragment have their own lengths");
      const inner = this.inside(c, frame), tail = (c.node as A.Chords).items.find((i) => i.kind === "tail");
      return this.flat(tail?.items ?? [], inner);
    });
  }

  /** Events of the line, after the macros of its fragments. */
  finish(): Item[] {
    let items = this.items;
    for (;;) {
      const pipe = items.reduce<Pipe | undefined>((deep, i) => (i.pipe && i.pipe.depth > (deep?.depth ?? 0) ? i.pipe : deep), undefined);
      if (!pipe) return items.map((i) => i.item);
      const at = items.findIndex((i) => i.pipe === pipe), own = items.filter((i) => i.pipe === pipe).map((i) => i.item), { stage, scope } = pipe.stages[0];
      // Numbers of a part's own macros begin at 0, so these begin far from them.
      const made = attempt(scope, stage, () => pipeline(linked(own), pipe.stages, this.c.context, 1000 * pipe.depth), [] as Item[]).map((item) => ({ item: item.kind === "note" ? { ...item, voice: this.voice } : item, pipe: pipe.up }));
      const rest = items.slice(at).filter((i) => i.pipe !== pipe);
      items = [...items.slice(0, at), ...made, ...rest];
    }
  }
}

/** Tells each chord which ones stand next to it. */
export function linked(items: Item[]): Item[] {
  if (items[0]?.kind !== "chord") return items;
  const chords = items as ChordItem[];
  return chords.map((c, index) => ({ ...c, index, previous: chords[index - 1]?.chord, next: chords[index + 1]?.chord }));
}

/** Chords of a section as they are written. */
export function harmony(p: Playing, model = p.model, seen: SectionModel[] = []): { items: ChordItem[]; stages: Stages } {
  const node = model.harmony, { scope } = model;
  if (!node) return { items: [], stages: [] };
  const stages = node.stages.map((stage) => ({ stage, scope }));
  if (node.value.kind !== "chords") {
    const from = source(node.value, p, scope);
    if (from?.part !== "chords") return fail(scope, node.value, "unknown", `chords can only come from the chords of another section, like Verse.chords`);
    if (seen.includes(from.model) || from.model === model) return fail(scope, node.value, "circle", "These chords come from themselves");
    const copied = harmony(p, from.model, [...seen, model]);
    return { items: copied.items, stages: [...copied.stages, ...stages] };
  }
  const line = new Line({ ...p, model: { ...p.model }, chords: [], part: "chords", attributes: () => ({ values: {} }) }, ""), slots: Slot[] = [], chords = node.value;
  line.lay(chords.items as Bars, { scope, home: line, made: made(model) }, slots, p.bars, true);
  cut(line, slots, scope, chords);
  line.play(slots);
  return { items: line.finish() as ChordItem[], stages };
}
function cut(line: Line, slots: Slot[], scope: Scope, at: A.Span) {
  const { bars, model } = line.c;
  if (slots.length <= bars) return;
  const extra = slots[bars].bar ?? at;
  scope.module.report.add("long", `${model.name} has ${bars} ${bars === 1 ? "bar" : "bars"}, and this is bar ${bars + 1}`, extra.from, extra.to);
  slots.length = bars;
}
const made = (model: SectionModel): Step[] => (model.base ? [{ kind: "derived_section", definition: model.base }] : []);

/** `Verse.Lead`, `Verse.chords` or `Lead`. */
function source(path: A.Atom, p: Playing, scope: Scope): { model: SectionModel; part: string } | undefined {
  const [first, second, ...rest] = path.text.split(".");
  if (rest.length) return;
  if (second === undefined) return { model: p.model, part: first };
  const model = p.sections.get(first);
  return model ? { model, part: second } : fail(scope, path, "unknown", `There is no section ${first}`);
}

/** Written bars of a part, wherever they come from, with the bars that go over them. */
interface Written { bars?: { pattern: A.Pattern; model: SectionModel }; chords?: { items: ChordItem[]; stages: Stages }; over: { pattern: A.Pattern; model: SectionModel }[]; stages: Stages }
function written(part: PartModel, model: SectionModel, p: Playing, seen: PartModel[] = []): Written {
  const { node } = part, { scope } = model, own = node.stages.map((stage) => ({ stage, scope }));
  let result: Written;
  if (node.value.kind === "pattern") result = { bars: { pattern: node.value, model }, over: [], stages: own };
  // `chords` are those of the section that plays, also in a part that comes from another section (spec §32.4).
  else if (node.value.kind === "section_chords") result = { chords: harmony(p), over: [], stages: own };
  else {
    const from = source(node.value as A.Atom, p, scope);
    if (!from) return fail(scope, node.value, "unknown", "This is a part, like Lead or Verse.Lead");
    if (from.part === "chords") result = { chords: harmony(p, from.model), over: [], stages: own };
    else {
      // A name without a section means the part of the section that plays.
      const other = from.model.parts.get(from.part);
      if (!other) return fail(scope, node.value, "unknown", `${from.model.name} has no part ${from.part}`);
      if (seen.includes(other) || other === part) return fail(scope, node.value, "circle", `${node.name.text} comes from itself`);
      const copied = written(other, from.model, p, [...seen, part]);
      result = { ...copied, stages: [...copied.stages, ...own] };
    }
  }
  if (result.chords && !result.stages.length && !result.chords.stages.length) return fail(scope, node.value, "type", "Chords make no sound. Add a macro, like chords |> PianoVoicing(range: c3..c5)");
  return { ...result, over: [...result.over, ...part.over.map((o) => ({ pattern: o.value as A.Pattern, model }))], stages: [...result.stages, ...part.over.flatMap((o) => o.stages.map((stage) => ({ stage, scope })))] };
}

/** How many bars a part has without its loops, or undefined when it has none of its own. */
export function length(part: PartModel, model: SectionModel, p: Playing): number {
  const w = written(part, model, p);
  if (w.chords) return 0;
  const size = (pattern: A.Pattern, name = ""): number => {
    const line = new Line({ ...p, part: "", attributes: () => ({ values: {} }) }, name), frame: Frame = { scope: w.bars!.model.scope, home: line, made: [] };
    return Math.max(line.pattern(pattern, frame, [], undefined, false).length, ...pattern.items.map((i) => (i.kind === "voice" ? size(i.pattern) : i.kind === "at" ? i.last : 0)));
  };
  return Math.max(size(w.bars!.pattern), ...w.over.flatMap((o) => o.pattern.items.map((i) => (i.kind === "at" ? i.last : 0))));
}
export function chordBars(p: Playing): number {
  const node = p.model.harmony;
  if (node?.value.kind !== "chords") return 0;
  const line = new Line({ ...p, part: "", attributes: () => ({ values: {} }) }, "");
  return line.lay(node.value.items as Bars, { scope: p.model.scope, home: line, made: [] }, [], undefined, true).length;
}

/** Step 1 of a part: everything written, as events. Macros that belong to the part come back as stages. */
export function expand(part: PartModel, c: PartContext): Expanded {
  const w = written(part, c.model, c);
  if (w.chords) return { items: linked(w.chords.items), stages: [...w.chords.stages, ...w.stages], inner: w.chords.stages.length, lead: ZERO, voices: [""], clips: [], comps: [], audio: false };
  const { pattern, model } = w.bars!, { scope } = model, { report } = scope.module, outer = head(pattern, { scope, home: {}, made: made(c.model) }, c.context);
  const voices = pattern.items.filter((i) => i.kind === "voice"), items: Item[] = [], names: string[] = [], clips: PlacedClip[] = [], comps: PlacedComp[] = [];
  let audio = false;
  let lead = ZERO, count = 0;

  const line = (name: string, p: A.Pattern, frame: Frame, over: { pattern: A.Pattern; frame: Frame }[]) => {
    const l = new Line(c, name), slots = l.slots(p, frame);
    names.push(name);
    l.replace(slots, p, frame);
    for (const o of over) l.replace(slots, o.pattern, o.frame);
    count = Math.max(count, slots.length);
    l.play(slots);
    // `~:2` after the last bar goes into the next section.
    const tail = p.items.at(-1);
    if (tail?.kind === "tail" && !p.lanes) for (const item of tail.items) if (item.kind === "tie" && tail.items.length === 1) l.whole(scope, item, () => {
      if (slots.length < c.bars) return fail(scope, item, "tie", "~ after the last | goes on after the section, and this part ends before it");
      l.tie((frame.unit ?? QUARTER).times(long(item.duration, scope)), item, slots.at(-1)?.frame ?? frame);
      if (typeof l.last === "object") for (const n of l.last.notes) (n as NoteItem).free = true;
    });
    const pickups = p.items.filter((i) => i.kind === "pickup");
    if (pickups.length > 1) report.add("bars", "A part has only one pickup", pickups[1].from, pickups[1].to);
    if (pickups.length) { const at = pickup(l, pickups[0], frame); if (at.compare(lead) > 0) lead = at; }
    for (const i of p.items) if (i.kind === "free") free(l, i.items, frame);
    const placeOf = (at: A.Atom) => positionOf(at.text, c.bar, c.context.place!.beat, c.bars) ?? fail(frame.scope, at, "bars", `${at.text} is outside ${c.model.name}`);
    const placed = (list: A.Take["items"]) => list.flatMap((clip): PlacedClip[] => (clip.kind === "clip" ? attempt(frame.scope, clip, () => [{ at: placeOf(clip.at), clip, scope: frame.scope }], undefined) ?? [] : []));
    for (const i of p.items) if (i.kind === "audio" && (audio = true)) clips.push(...placed(i.items));
    for (const i of p.items) if (i.kind === "takes" && (audio = true)) {
      if (comps.length) { report.add("twice", "A part has only one takes", i.from, i.to); continue; }
      const comp = attempt(frame.scope, i, () => takesOf(i, frame.scope, placed, placeOf), undefined);
      if (comp) comps.push(comp);
    }
    items.push(...l.finish());
  };
  const overs = (name: string) => w.over.flatMap(({ pattern: o, model }) => {
    const base = head(o, { ...outer, scope: model.scope }, c.context), inner = o.items.filter((i) => i.kind === "voice" && i.name.text === name) as Extract<A.PatternItem, { kind: "voice" }>[];
    return name ? inner.map((i) => ({ pattern: i.pattern, frame: head(i.pattern, base, c.context) })) : [{ pattern: o, frame: base }];
  });
  if (voices.length) {
    for (const i of pattern.items) if (["bar", "repeat", "loop", "tail", "lane", "at", "pickup"].includes(i.kind)) { report.add("place", "A part with voices has all its bars inside them", i.from, i.to); break; }
    const seen = new Set<string>();
    for (const v of voices) {
      if (seen.has(v.name.text)) { report.add("twice", `There is another voice ${v.name.text}`, v.name.from, v.name.to); continue; }
      seen.add(v.name.text);
      for (const i of v.pattern.items) if (i.kind === "voice") report.add("place", "A voice cannot stand inside another one", i.from, i.to);
      line(v.name.text, v.pattern, head(v.pattern, { ...outer, home: {} }, c.context), overs(v.name.text));
    }
    for (const o of w.over) for (const i of o.pattern.items) {
      if (i.kind === "at") report.add("place", "This part has voices. Write bar inside one of them", i.from, i.to);
      if (i.kind === "voice" && !seen.has(i.name.text)) report.add("unknown", `There is no voice ${i.name.text}`, i.name.from, i.name.to);
    }
    // Loose notes and audio belong to the part and not to a voice.
    const loose = pattern.items.filter((i) => i.kind === "free" || i.kind === "audio" || i.kind === "takes");
    if (loose.length) line("", { ...pattern, items: loose }, outer, []);
  } else line("", pattern, outer, overs(""));
  const own = pattern.items.some((i) => ["bar", "repeat", "loop", "lane", "tail", "voice", "at", "ref"].includes(i.kind));
  if (own && count < c.bars) report.add("short", `${part.node.name.text} has ${count} of the ${c.bars} bars. The rest is silent`, part.node.name.from, part.node.name.to, "warning");
  return { items: inTime(items), stages: w.stages, lead, voices: names, clips, comps, audio };
}
/** Voices one after another, but in time. */
const inTime = (items: Item[]) => items.map((item, n) => ({ item, n })).sort((a, b) => a.item.at.compare(b.item.at) || a.n - b.n).map((x) => x.item);

/** Notes right before the section. Returns how long they take. */
function pickup(line: Line, item: Extract<A.PatternItem, { kind: "pickup" }>, frame: Frame): Ratio {
  const { c } = line, { pattern } = item, inner = head(pattern, { ...frame, home: {} }, c.context), { scope } = frame, before = line.items.length;
  line.only(pattern, [], scope, "pickup");
  line.region = "pickup";
  line.last = undefined;
  const slots = line.pattern(pattern, inner, [], undefined, false), { loose } = line;
  line.play(slots);
  let end = c.bar.times(ratio(slots.length));
  if (loose) line.whole(scope, item, () => { end = line.run(loose, inner, end, undefined, { index: 0 }, slots.length + 1); });
  line.region = "main";
  if (c.before && end.compare(c.before) >= 0) {
    scope.module.report.add("bars", "A pickup is shorter than the section before it", item.from, item.to);
    line.items.length = before;
    return ZERO;
  }
  for (const { item } of line.items.slice(before)) item.at = item.at.minus(end);
  return line.items.length > before ? end : ZERO;
}

/** Notes at their own places. */
function free(line: Line, items: (A.FreeNote | A.Bad)[], frame: Frame) {
  const { c } = line, { scope } = frame, total = c.bar.times(ratio(c.bars));
  line.region = "free";
  let index = 0;
  for (const item of items) {
    if (item.kind === "bad") continue;
    const n = index++;
    line.whole(scope, item, () => {
      const start = positionOf(item.at.text, c.bar, c.context.place!.beat, c.bars);
      if (!start) return fail(scope, item.at, "bars", `${item.at.text} is outside ${c.model.name}`);
      const duration = noteLength(item.length.text), end = start.plus(duration);
      if (end.compare(total) > 0) return fail(scope, item.length, "long", `This goes past the end of ${c.model.name}`);
      if (duration.n <= 0) return fail(scope, item.length, "range", "A length is more than 0");
      if (item.sound.kind === "lane") {
        const strength = item.strength && strengthOf(item.strength, scope);
        line.hit(item.sound.text, "x", start, duration, frame, 0, n, item);
        if (strength !== undefined) (line.items.at(-1)!.item as NoteItem).velocity = strength;
        return;
      }
      const note: A.Note = { kind: "note", sound: item.sound, times: 1, from: item.from, to: item.to, ...(item.strength && { strength: item.strength }), ...(item.attributes && { attributes: item.attributes }) };
      line.note(note, undefined, start, duration, frame, { index: n }, 0, item.attributes && c.attributes(item.attributes, scope));
    });
  }
  line.region = "main";
}
