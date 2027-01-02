// The compiler: a song as text becomes a song with every note in its place (spec §32, §33, §19).
import type * as A from "./ast.ts";
import { barsAt, clipOf, compOf, type FindAudio, type PlacedClip, positionInSong, takesOf } from "./audio.ts";
import { between, curveBars, type Piece, pieces, placed, valueAt } from "./automation.ts";
import type { Catalog, CatalogEntry } from "./catalog.ts";
import { keyOf, moved, movedChord, SCALE_NAMES } from "./chords.ts";
import { evaluate } from "./convert.ts";
import { type Diagnostic, hint } from "./diagnostics.ts";
import type { ChordItem, Item, KeyContext, NoteItem } from "./events.ts";
import { humanized } from "./library.ts";
import { align } from "./lyrics.ts";
import { pipeline } from "./macros.ts";
import { bits, hertz, MASTER, Mixer, type MixTrack, outputs } from "./mix.ts";
import { load, type PartModel, type SectionModel } from "./names.ts";
import { BARS, chordBars, EVENTS, expand, type Expanded, harmony, length, LEVELS, linked, type Playing } from "./notes.ts";
import { attributes, checked, clipped, control, ornaments, perform, type Player, usual } from "./performance.ts";
import { least, type Ratio, ratio, ZERO } from "./ratio.ts";
import { INFO, INFO_BYTES } from "./song.ts";
import type { Channel, Control, Family, Lyric, PlayedSection, Segment, Song, Track } from "./song.ts";
import { attempt, type Context, describe, fail, plain, type Place, type Scope, type Value } from "./values.ts";

export type * from "./song.ts";
export type { Diagnostic } from "./diagnostics.ts";
export type { Catalog, CatalogEntry } from "./catalog.ts";

export interface Options {
  /** What `build/engine/catalog.json` has. */
  catalog: Catalog;
  /** Name of the song file, from the top of the project. */
  uri?: string;
  /** Text of an imported file, or undefined when there is none. */
  read?: (uri: string) => string | undefined;
  /** What an imported plugin has, or why it cannot be used. */
  plugin?: (uri: string) => CatalogEntry | string | undefined;
  /** What an audio file has, or why it cannot be used. */
  audio?: FindAudio;
}

type Setting = number | string | boolean;
interface Play extends Playing { transpose: number; verse: number; start: Ratio; length: Ratio; node: A.Span; check: boolean; parts: { part: PartModel; track: MixTrack; expanded: Expanded }[] }

/**
 * Compiles a song. It never throws because of what the song says: `diagnostics` has the mistakes, and `song` is
 * everything that has none. A song with an error can play while someone edits it, and nothing should be exported from it.
 */
export function compile(source: string, options: Options): { song: Song; diagnostics: Diagnostic[] } {
  const program = load(source, options.uri ?? "song.soraoto", options.read), { entry, file, sections, used } = program, { scope, report } = entry;
  const context: Context = { made: 0, group: 0 }, reports = new Map(program.reports.map((r) => [r.file, r]));
  const span = (at: A.Span) => ({ file: entry.uri, from: at.from, to: at.to }), say = (code: Parameters<typeof report.add>[0], message: string, at: A.Span, severity?: "warning") => report.add(code, message, at.from, at.to, severity);
  const song: Song = { title: "", info: {}, sampleRate: 48000, bitDepth: 24, tuning: 440, start: ZERO, end: ZERO, sections: [], tempo: [], meters: [], keys: [], chords: [], tracks: [], channels: [], renders: [] };

  // Settings of the whole song
  let tempo = 120, meter: [number, number] = [4, 4], key: KeyContext | undefined;
  const given = new Set<string>();
  for (const i of file.items) {
    if (i.kind !== "song_setting") continue;
    const name = i.name.text;
    if (given.has(name)) { say("twice", `There is another ${name}`, i.name); continue; }
    given.add(name);
    attempt(scope, i.value, () => {
      if (i.value.kind === "key") { key = keyOf(i.value.text) ?? fail(scope, i.value, "unknown", `There is no scale ${i.value.text.split(".")[1]}${hint(i.value.text.split(".")[1], SCALE_NAMES)}`); return; }
      const v = evaluate(i.value, scope, context);
      const about = INFO.find((n) => n === name);
      if (about || name === "title") {
        const text = v.t === "string" ? v.v : fail(scope, i.value, "type", `${name} needs a text`);
        // Files with these texts cannot hold more.
        if (new TextEncoder().encode(text).length > INFO_BYTES) fail(scope, i.value, "range", `${name} has more than ${INFO_BYTES} bytes`);
        if (text.includes("\0")) fail(scope, i.value, "range", `${name} cannot have U+0000`);
        if (!about) song.title = text; else if (text) song.info[about] = text;
      }
      else if (name === "tempo") tempo = bpmOf(v, scope, i.value);
      else if (name === "meter") meter = meterOf(v, scope, i.value);
      else if (name === "tuning") song.tuning = hertz(v, scope, i.value);
      else if (name === "sample_rate") song.sampleRate = hertz(v, scope, i.value);
      else if (name === "bit_depth") song.bitDepth = bits(v, scope, i.value);
    }, undefined);
  }

  const plugin = (name: string, at: A.Span): CatalogEntry | undefined => { const { uri } = scope.module.plugins.get(name)!; const found = options.plugin?.(uri); return typeof found === "object" ? found : fail(scope, at, "asset", found ?? `There is no plugin ${uri.replace(/^plugin:/, "")}`); };
  const mixer = new Mixer(scope, context, options.catalog, plugin), mix = mixer.build(file);
  // Lyrics make a track sing when it does not say how it plays.
  const sung = new Set([...sections.values()].flatMap((s) => s.words.map((w) => w.target.text)));
  const player = (t: MixTrack): { family: Family; options: Record<string, unknown> } => t.family ?? (sung.has(t.name) ? { family: "vocal", options: { language: "und", phoneme_alphabet: null, phoneme_generation: "none" } } : { family: "note", options: {} });
  const owner = (path: string): { name: string; item: string; track?: MixTrack; channel?: Channel } | undefined => {
    const [name, ...rest] = path.split("."), track = mix.tracks.get(name), channel = name === MASTER ? undefined : mix.channels.get(name);
    return track || channel ? { name, item: rest.join("."), ...(track && { track }), ...(channel && { channel }) } : undefined;
  };

  // The order of the sections
  const plays: { model: SectionModel; node: A.Span; transpose: number; verse: number }[] = [];
  const arrangement = file.items.filter((i) => i.kind === "arrangement");
  if (arrangement.length > 1) say("twice", "There is another arrangement", arrangement[1]);
  if (!sections.size && !report.list.some((d) => d.severity === "error")) say("arguments", "A song needs at least one section", { from: 0, to: 0 });
  if (!arrangement.length) for (const model of sections.values()) plays.push({ model, node: model.node.name, transpose: 0, verse: 1 });
  for (const i of arrangement[0]?.items ?? []) if (i.kind === "play") attempt(scope, i, () => {
    const model = sections.get(i.name.text) ?? fail(scope, i.name, "unknown", `There is no section ${i.name.text}${hint(i.name.text, sections.keys())}`);
    let transpose = 0, verse = 1;
    const seen = new Set<string>();
    for (const arg of i.args ?? []) {
      const name = arg.name?.text, v = evaluate(arg.value, scope, context);
      if (name !== "key" && name !== "lyrics") return fail(scope, arg, "arguments", `A section takes key: and lyrics:${name ? `, not ${name}:` : ""}`);
      if (seen.has(name)) return fail(scope, arg, "arguments", `There is another ${name}:`);
      seen.add(name);
      if (v.t !== "int") return fail(scope, arg.value, "type", `${name} needs a whole number, not ${describe(v)}`);
      if (name === "key") transpose = Math.abs(v.v) <= 24 ? v.v : fail(scope, arg.value, "range", "key is from -24 to 24");
      else verse = model.words.some((w) => (w.verse ?? 1) === v.v) ? v.v : fail(scope, arg.value, "lyrics", `${model.name} has no lyrics ${v.v}`);
    }
    if (plays.length + i.times > 10_000) return fail(scope, i, "items", "A song has at most 10000 sections");
    for (let n = 0; n < i.times; n++) plays.push({ model, node: i, transpose, verse });
  }, undefined);

  // Where each section begins
  const counted = new Map<string, number>(), pickupFirst = !!plays[0] && [...plays[0].model.parts.values()].some((p) => p.node.value.kind === "pattern" && hasPickup(p.node.value));
  const shape = (model: SectionModel): { bars: number; meter: [number, number] } => {
    const m = model.curves.get("meter"), own = m && m.value.kind !== "curve" ? attempt(scope, m.value, () => meterOf(evaluate(m.value as A.Expr, model.scope, context), scope, m.value), meter) : meter;
    if (model.bars !== undefined) {
      if (model.bars >= 1 && model.bars <= BARS) return { bars: model.bars, meter: own };
      say("range", `A section has from 1 to ${BARS} bars`, model.node.name);
      return { bars: 1, meter: own };
    }
    const p = playing(model, 0, 1, own), lengths = [...model.parts.values()].map((part) => attempt(scope, part.node, () => length(part, model, p), 0));
    const bars = Math.max(0, attempt(scope, model.node, () => chordBars(p), 0), ...lengths, ...[...model.curves.values()].map((c) => curveBars(c.value)));
    if (!bars) say("arguments", `Write how many bars ${model.name} has, like section ${model.name} 4`, model.node.name);
    return { bars: Math.min(BARS, bars || 1), meter: own };
  };
  const playing = (model: SectionModel, occurrence: number, bars: number, m: [number, number]): Playing => ({ model, occurrence, bars, bar: ratio(4 * m[0], m[1]), short: false, ...(key && { key }), chords: [], sections, context });
  const shapes = new Map<SectionModel, ReturnType<typeof shape>>(), shapeOf = (model: SectionModel) => { let s = shapes.get(model); if (!s) shapes.set(model, s = shape(model)); return s; };

  const all: Play[] = [];
  let at = ZERO, bar = 1;
  const add = (model: SectionModel, node: A.Span, transpose: number, verse: number, check: boolean, last: boolean): Play => {
    const { bars, meter: m } = shapeOf(model), occurrence = check ? 0 : counted.get(model.name) ?? 0, before = check ? undefined : all.at(-1)?.length;
    if (!check) counted.set(model.name, occurrence + 1);
    const p = { ...playing(model, occurrence, bars, m), ...(before && { before }), short: last && pickupFirst, transpose, verse, start: check ? ZERO : at, length: ratio(4 * m[0], m[1]).times(ratio(bars)), node, check, parts: [] };
    if (check) return p;
    const end = at.plus(p.length), meters = song.meters.at(-1), now = key && moved(key, transpose);
    if (!meters || meters.numerator !== m[0] || meters.denominator !== m[1]) song.meters.push({ bar, at, numerator: m[0], denominator: m[1] });
    if (now && now.tonic !== song.keys.at(-1)?.key.tonic) song.keys.push({ at, key: now });
    const place: PlayedSection = { name: model.name, occurrence, transpose, lyrics: verse, startBar: bar, bars, start: at, end, sources: [span(node)] };
    song.sections.push(place);
    all.push(p);
    at = end;
    bar += bars;
    return p;
  };
  attempt(scope, file, () => plays.forEach((p, n) => add(p.model, p.node, p.transpose, p.verse, false, n === plays.length - 1)), undefined);
  song.end = at;

  // Tempo
  const curves = new Map<unknown, Piece<Setting>[] | undefined>();
  const curve = (p: Play, name: string, ramps: boolean, read: (v: Value, s: Scope, at: A.Span) => Setting) => {
    const node = p.model.curves.get(name);
    if (!node) return;
    if (!curves.has(node)) curves.set(node, attempt(scope, node.value, () => pieces(node.value, p.model.scope, p.bars, p.bar, context, ramps, read), undefined));
    return curves.get(node);
  };
  const tempoOf = (p: Play): Segment<number>[] => placed((curve(p, "tempo", true, bpmOf) as Piece<number>[] | undefined) ?? [{ from: ZERO, to: p.length, a: tempo, ease: "step" }], p.start, tempo);
  for (const s of all.flatMap(tempoOf)) {
    const last = song.tempo.at(-1);
    if (last && last.ease === "step" && s.ease === "step" && last.a === s.a) last.to = s.to; else song.tempo.push(s);
  }
  const bpm = (list: Segment<number>[]) => (beat: Ratio) => {
    let low = 0, high = list.length;
    while (high - low > 1) { const middle = (low + high) >> 1; if (list[middle].from.compare(beat) <= 0) low = middle; else high = middle; }
    const s = list[low];
    if (!s) return tempo;
    return s.ease === "step" || beat.compare(s.from) <= 0 ? s.a : beat.compare(s.to) >= 0 ? s.b : between(s.a, s.b, beat.minus(s.from).over(s.to.minus(s.from)).value, s.ease);
  };

  // Sections that nobody plays are checked too.
  const checks = [...sections.values()].filter((m) => !plays.some((p) => p.model === m)).map((m) => add(m, m.node.name, 0, 1, true, false));
  const speed = bpm(song.tempo), place = (p: Play, songStart: Ratio, now: KeyContext | undefined): Place => ({
    start: p.start, length: p.length, bar: p.bar, beat: p.bar.over(ratio(shapeOf(p.model).meter[0])), songStart, ...(now && { key: now }), bpm: p.check ? bpm(tempoOf(p)) : speed,
  });

  // Written notes
  let made = 0;
  /** Whether the song still has room. Says so once when it is full. */
  const room = (at: A.Span, more: number) => { const had = made <= EVENTS; made += more; if (had && made > EVENTS) say("items", "This song has too many notes and changes. The rest is left out", at); return made <= EVENTS; };
  const verses = new Map<Play, Map<string, Map<number, Lyric>>>();
  for (const p of [...all, ...checks]) {
    if (made > EVENTS) break;
    context.place = place(p, ZERO, key);
    p.chords = attempt(scope, p.model.node, () => { const h = harmony(p); return linked(h.stages.length ? pipeline(linked(h.items), h.stages, context) : h.items) as ChordItem[]; }, []);
    if (p.chords.some((c) => c.kind !== "chord")) { say("type", "These macros make notes. chords stay chords", p.model.harmony!); p.chords = []; }
    if (!p.check) for (const c of p.chords) song.chords.push({ at: p.start.plus(c.at), duration: c.duration, symbol: movedChord(c.chord, p.transpose).symbol });
    for (const part of p.model.parts.values()) {
      const { text: name } = part.node.name, track = mix.tracks.get(name);
      if (!track) { say("unknown", mix.channels.has(name) ? `${name} is not a track, so it has no notes` : `There is no track ${name}${hint(name, mix.tracks.keys())}`, part.node.name); continue; }
      if (track.linear) { say("place", `${name} has its audio in the track, at places of the song. A section cannot have a part for it`, part.node.name); continue; }
      const { family } = player(track), dynamics = curve(p, `${name}.dynamics`, true, strength);
      const expanded = attempt(scope, part.node, () => expand(part, {
        ...p, part: name, attributes: (settings, s) => attributes(settings, family, s, context), ...(dynamics && { dynamics: (t: Ratio) => (valueAt(dynamics, t) as number | undefined) ?? LEVELS.mf }),
      }), undefined);
      if (expanded && !track.sounds && (expanded.items.length || !expanded.audio)) { say("place", `${name} has no sound:, so it cannot play notes`, part.node.name); expanded.items = []; }
      if (expanded && room(p.node, expanded.items.length + expanded.stages.length + expanded.clips.length + expanded.comps.reduce((n, c) => n + c.rows.length + c.takes.reduce((m, t) => m + t.clips.length, 0), 0))) p.parts.push({ part, track, expanded });
    }
    // Words belong to the notes as they are written, before any macro.
    const words = new Map<string, Map<number, Lyric>>();
    for (const w of p.model.words) {
      const { text: name } = w.target, found = p.parts.find((x) => x.track.name === name), track = mix.tracks.get(name);
      if (!track) { say("unknown", `There is no track ${name}${hint(name, mix.tracks.keys())}`, w.target); continue; }
      if (!found) { if (!p.model.parts.has(name)) say("lyrics", `${p.model.name} has no notes for these words`, w.target); continue; }
      const { options } = player(track), result = attempt(scope, w.lyrics, () => align(w, p.model.scope, found.expanded.items.filter((i) => i.kind === "note"), found.expanded.voices, (options.language as string) ?? "und", context), undefined);
      const has = p.model.words.some((x) => x.target.text === name && (x.verse ?? 1) === p.verse);
      if (!result || (w.verse ?? 1) !== (has ? p.verse : 1)) continue;
      const own = words.get(name) ?? new Map<number, Lyric>();
      for (const [note, lyric] of result) own.set(note.chord, lyric);
      words.set(name, own);
    }
    verses.set(p, words);
  }
  /** Where the longest pickup of a section begins, from its start. */
  const lead = (p: Play) => p.parts.reduce((low, { expanded: { lead } }) => least(low, ratio(-lead.n, lead.d)), ZERO);
  if (all[0]) song.start = lead(all[0]);

  // Performances
  const tracks = new Map<string, Track & { tails: Set<string>; voices: Map<string, number>; player: Pick<Player, "family" | "options" | "hands"> }>(), lanes = new Map<string, Set<string>>();
  for (const t of mix.tracks.values()) {
    const { family, options } = player(t), channel = t.shared ?? (t.channel?.sound ? t.name : undefined);
    tracks.set(t.name, { name: t.name, ...(channel && { channel }), shared: !!t.shared, family, options, events: [], controls: [], clips: [], comps: [], sources: [span(t.node)], tails: new Set(), voices: new Map(), player: { family, options, hands: new Map() } });
  }
  /** The chord right after each section, in the key of its own section. */
  const afters = new Map(all.map((p, i) => { const q = all[i + 1], c = q?.chords[0]; return [p, c && !c.at.n ? transposed(c, q.transpose) : undefined] as const; }));
  for (const p of [...all, ...checks]) {
    const { transpose } = p, after = afters.get(p);
    const here = place(p, p.check ? lead(p) : song.start, key && moved(key, transpose));
    context.place = here;
    for (const { part, track, expanded } of p.parts) attempt(scope, part.node, () => {
      const t = tracks.get(track.name)!, controls: Player["controls"] = new Map();
      const silent = (s: Scope, at: A.Span) => { if (track.sounds) fail(s, at, "place", `${track.name} has a sound:, so it cannot play audio. Give the audio a track without one`); };
      const clip = (placed: PlacedClip) => attempt(placed.scope, placed.clip, () => { silent(placed.scope, placed.clip); return clipOf(placed, p.start.plus(placed.at), options.audio ?? (() => undefined), context); }, undefined);
      for (const placed of expanded.clips) { const c = clip(placed); if (c && !p.check) t.clips.push(c); }
      for (const placed of expanded.comps) attempt(placed.scope, placed.node, () => { silent(placed.scope, placed.node); const c = compOf(placed, p.start, clip, context); if (!p.check) t.comps.push(c); }, undefined);
      if (!track.sounds) return;
      for (const name of p.model.curves.keys()) {
        const o = owner(name);
        if (o?.track !== track) continue;
        const c = control(o.item, t.family), list = c && curve(p, name, c.kind === "norm", (v, s, at) => checked(c.kind, o.item, v, s, at) as Setting);
        if (list) controls.set(o.item, list);
      }
      let items: Item[] = transpose ? expanded.items.map((i) => (i.kind === "chord" ? transposed(i, transpose) : i.kind === "note" ? shifted(i, transpose) : i)) : expanded.items;
      // The macros of the chords themselves see only their own section. The ones of the part see the chord after it.
      const { stages, inner = 0 } = expanded;
      context.place = here;
      items = pipeline(items, stages.slice(0, inner), context);
      context.place = { ...here, ...(after && { after }) };
      const last = items.at(-1);
      if (after && last?.kind === "chord") items = [...items.slice(0, -1), { ...last, next: after.chord }];
      items = pipeline(items, stages.slice(inner), context, inner);
      items = pipeline(items, track.apply, context, stages.length).filter((i) => !i.ahead);
      if (items.some((i) => i.kind !== "note")) return fail(p.model.scope, part.node.value, "type", "Chords make no sound. Add a macro, like |> PianoVoicing(range: c3..c5)");
      let notes = ornaments(items as NoteItem[], context);
      if (track.humanize) { const { timing, velocity, seed } = track.humanize; notes = notes.map((n) => humanized(n, timing, velocity, seed, context)); }
      notes = clipped(notes, context);
      const voice = (name: string) => { let n = t.voices.get(name); if (n === undefined) t.voices.set(name, n = t.voices.size); return n; }, words = verses.get(p)?.get(track.name);
      const events = perform(notes, { ...t.player, ...(p.check && { hands: new Map() }), controls, reports, scope: p.model.scope, context, voice, lyrics: words ?? new Map() });
      const own = lanes.get(track.name) ?? new Set<string>();
      for (const n of notes) if (n.lane !== undefined) own.add(n.lane);
      lanes.set(track.name, own);
      if (p.check) return;
      notes.forEach((n, i) => { if (n.free) t.tails.add(events[i].id.text); });
      if (expanded.lead.n && t.events.length) {
        const first = events.find((e) => e.start.compare(p.start) < 0);
        if (first && t.events.some((e) => e.start.plus(e.duration).compare(first.start) > 0)) say("overlap", "This pickup begins while the section before it still plays in this track", first.sources[0], "warning");
      }
      for (const e of events) t.events.push(e);
    }, undefined);
  }

  // Curves of channels, and controls of performances
  const targets = new Map<string, { channel: Channel; target: ReturnType<Mixer["target"]>["target"]; segments: Segment[] }>();
  const played = [...all, ...checks];
  played.forEach((p, n) => {
    context.place = place(p, song.start, key);
    for (const [name, node] of p.model.curves) attempt(scope, node.target, () => {
      if (name === "tempo") { if (p.check) curve(p, name, true, bpmOf); return; }
      if (name === "meter") { if (p.check && node.value.kind !== "curve") meterOf(evaluate(node.value as A.Expr, p.model.scope, context), scope, node.value); return; }
      const o = owner(name) ?? fail(scope, node.target, "unknown", `There is no ${name.split(".")[0]}${hint(name.split(".")[0], [...mix.tracks.keys(), ...mix.channels.keys()])}`), { item, track, channel } = o;
      if (item === "dynamics") return track ? void curve(p, name, true, strength) : fail(scope, node.target, "place", "Only a track has dynamics");
      const c = track && control(item, player(track).family);
      if (track && c) {
        if (track.shared && !c.target.startsWith("pedal.")) return fail(scope, node.target, "place", `${track.name} plays the shared instrument ${track.shared}, so it has only pedals`);
        const list = curve(p, name, c.kind === "norm", (v, s, at) => checked(c.kind, item, v, s, at) as Setting);
        if (!list || p.check) return;
        const rest = usual(c.kind), t = tracks.get(track.name)!, sources = [span(node)], next = all[n + 1], put = (at: Ratio, value: Setting) => t.controls.push({ at, target: c.target, value, sources });
        for (const s of placed(list, p.start, rest)) {
          put(s.from, s.a);
          if (s.ease !== "step" && s.a !== s.b) if (room(node, Math.ceil(s.to.minus(s.from).value * 32))) for (let k = 1; ; k++) { const at = s.from.plus(ratio(k, 32)); if (at.compare(s.to) >= 0) break; put(at, between(s.a as number, s.b as number, at.minus(s.from).over(s.to.minus(s.from)).value, s.ease)); }
        }
        if (!next?.model.curves.has(name)) put(p.start.plus(p.length), rest);
        return;
      }
      if (!channel) return fail(scope, node.target, "place", `${o.name} plays the shared instrument ${track!.shared}. Write ${track!.shared}.${item}`);
      const { target, parameter } = mixer.target(channel, item, node.target), list = curve(p, name, parameter.type === "float", (v, s, at) => mixer.level(v, parameter, s, at));
      if (!list || p.check) return;
      const id = `${channel.name} ${JSON.stringify(target)}`, known = targets.get(id) ?? { channel, target, segments: [] };
      known.segments.push(...placed(list, p.start, mixer.written(channel, target, parameter, speed(p.start))));
      targets.set(id, known);
    }, undefined);
  });
  for (const { channel, target, segments } of targets.values()) channel.automation.push({ target, segments });

  // Audio at places of the song
  for (const track of mix.tracks.values()) if (track.linear && song.sections.length) {
    const t = tracks.get(track.name)!;
    const placeOf = (at: A.Atom) => positionInSong(at.text, song) ?? fail(scope, at, "bars", `The song has no place ${at.text}`);
    const placed = (list: A.Take["items"]) => list.flatMap((clip): PlacedClip[] => (clip.kind === "clip" ? attempt(scope, clip, () => [{ at: placeOf(clip.at), clip, scope }], undefined) ?? [] : []));
    const clip = ({ at, clip }: PlacedClip) => attempt(scope, clip, () => {
      const { section, bar, beat } = barsAt(song, at), p = all[song.sections.indexOf(section)];
      context.place = { ...place(p, song.start, key && moved(key, p.transpose)), bar, beat };
      const c = clipOf({ at, clip, scope }, at, options.audio ?? (() => undefined), context);
      if (at.compare(song.end) < 0) return c;
      say("bars", `This begins at ${clip.at.text}, after the end of the song, so nobody hears it`, clip.at, "warning");
      return undefined;
    }, undefined);
    for (const node of track.linear) attempt(scope, node, () => {
      if (track.sounds) return fail(scope, node, "place", `${track.name} has a sound:, so it cannot play audio. Give the audio a track without one`);
      if (node.kind === "audio") { const list = placed(node.items); if (room(node, list.length)) t.clips.push(...list.flatMap((c) => clip(c) ?? [])); return; }
      const found = takesOf(node, scope, placed, placeOf);
      if (room(node, found.rows.length + found.takes.reduce((n, x) => n + x.clips.length, 0))) t.comps.push(compOf(found, ZERO, clip, context));
    }, undefined);
  }

  for (const { track, lane, at } of mix.lanes) if (!lanes.get(track)?.has(lane)) say("unknown", `${track} never plays ${lane}${hint(lane, lanes.get(track) ?? [])}`, at);
  for (const { tails, voices, player, ...t } of tracks.values()) {
    void voices; void player;
    t.events = t.events.map((e, n) => ({ e, n })).sort((a, b) => a.e.start.compare(b.e.start) || a.n - b.n).map((x) => x.e);
    // A note that goes on into the next section ends where the same key is struck again.
    t.events.forEach((e, n) => {
      if (!tails.has(e.id.text)) return;
      const next = t.events.slice(n + 1).find((x) => x.pitch === e.pitch && x.start.compare(e.start) > 0);
      if (next && next.start.compare(e.start.plus(e.duration)) < 0) e.duration = next.start.minus(e.start);
    });
    t.clips = t.clips.map((c, n) => ({ c, n })).sort((a, b) => a.c.start.compare(b.c.start) || a.n - b.n).map((x) => x.c);
    t.controls = ordered(t.controls);
    song.tracks.push(t);
  }
  song.channels = [...mix.channels.values()];
  // A track may be without notes only because of another mistake.
  const wrong = report.list.some((d) => d.severity === "error");
  for (const c of song.channels) c.modulation = c.modulation.filter((m) => {
    if (!m.envelope || song.tracks.some((t) => t.channel === c.name && t.events.length)) return true;
    if (!wrong) say("arguments", `${c.name} plays no notes, so nothing starts this envelope`, m.sources[0]);
    return false;
  });
  outputs(file, mix, scope, context, song);

  // What nothing uses
  const lets = [scope, ...[...sections.values()].map((s) => s.scope)].flatMap((s) => [...s.names.values()].flatMap((b) => ("let" in b ? [b.let] : [])));
  for (const l of new Set(lets)) if (!used.has(l)) say("unused", `Nothing uses $${l.name.text}`, l.name, "warning");
  if (arrangement.length) {
    const wanted = new Set([...plays.map((p) => p.model.name), ...[...sections.values()].flatMap((s) => [s.base, ...s.node.items.flatMap((i) => ((i.kind === "part" || i.kind === "harmony") && i.value.kind === "path" ? [i.value.text.split(".")[0]] : []))])]);
    for (const m of sections.values()) if (!wanted.has(m.name)) say("unused", `Nothing plays ${m.name}`, m.node.name, "warning");
  }
  return { song, diagnostics: program.reports.flatMap((r) => [...r.list].sort((a, b) => a.from - b.from || a.to - b.to || (a.code < b.code ? -1 : 1))) };
}

const hasPickup = (p: A.Pattern): boolean => p.items.some((i) => i.kind === "pickup" || (i.kind === "voice" && hasPickup(i.pattern)));
/** Controls in time. At one time the last value counts, and a value that is there already is left out. */
function ordered(list: Control[]): Control[] {
  const last = new Map<string, Control>(), out: Control[] = [];
  for (const { c } of list.map((c, n) => ({ c, n })).sort((a, b) => a.c.at.compare(b.c.at) || a.n - b.n)) {
    const before = last.get(c.target);
    if (before && !before.at.compare(c.at)) { before.value = c.value; continue; }
    if (before && before.value === c.value) continue;
    const next = { ...c };
    last.set(c.target, next);
    out.push(next);
  }
  return out;
}
/** A chord event in another key. */
const transposed = (i: ChordItem, by: number): ChordItem => ({ ...i, chord: movedChord(i.chord, by), ...(i.previous && { previous: movedChord(i.previous, by) }), ...(i.next && { next: movedChord(i.next, by) }) });
function shifted(i: NoteItem, by: number): NoteItem {
  if (i.pitch === undefined) return i;
  const { fret } = i.attributes;
  return { ...i, pitch: i.pitch + by, ...(i.harmony && { harmony: movedChord(i.harmony, by) }), ...(i.grace && { grace: i.grace.map((p) => p + by) }), ...(fret !== undefined && { attributes: { ...i.attributes, fret: (fret as number) + by } }) };
}
const strength = (v: Value, scope: Scope, at: A.Span): number => {
  const n = v.t === "name" && Object.hasOwn(LEVELS, v.v) ? LEVELS[v.v] : plain(v);
  return n === undefined ? fail(scope, at, "type", `dynamics needs ${Object.keys(LEVELS).join(", ")} or a number from 0 to 1, not ${describe(v)}`) : n >= 0 && n <= 1 ? n : fail(scope, at, "range", "dynamics is from 0 to 1");
};
function bpmOf(v: Value, scope: Scope, at: A.Span): number {
  const n = v.t === "unit" && v.unit === "bpm" ? v.v : plain(v);
  return n === undefined ? fail(scope, at, "type", `tempo needs a number like 120, not ${describe(v)}`) : n > 0 ? n : fail(scope, at, "range", "tempo is more than 0");
}
function meterOf(v: Value, scope: Scope, at: A.Span): [number, number] {
  const m = v.t === "beats" ? v.text?.match(/^(\d+)\/(\d+)$/) : undefined, [n, d] = m ? [Number(m[1]), Number(m[2])] : [0, 0];
  return n >= 1 && n < 65536 && d >= 1 && d <= 64 && Number.isInteger(Math.log2(d)) ? [n, d] : fail(scope, at, "range", "A meter is like 4/4 or 6/8, and its lower number is 1, 2, 4, 8, 16, 32 or 64");
}
