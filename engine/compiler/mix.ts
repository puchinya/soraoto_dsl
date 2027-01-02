// Tracks, groups, buses and instruments as channels (spec §34, §44 to §48).
import type * as A from "./ast.ts";
import { HOST, level, smooth } from "./automation.ts";
import type { Catalog, CatalogEntry, CatalogParameter } from "./catalog.ts";
import { evaluate, reference } from "./convert.ts";
import { type Code, hint } from "./diagnostics.ts";
import type { Source } from "./events.ts";
import { family } from "./performance.ts";
import type { Channel, Device, Envelope, Family, Level, Song, Target } from "./song.ts";
import { attempt, type Context, describe, fail, plain, type Scope, type Value, valued } from "./values.ts";
import { readFiles, readRecord, readSlots } from "./state.ts";
import type { Stages } from "./notes.ts";

export interface MixTrack {
  name: string;
  node: A.Track;
  /** Its own channel, or none when it plays a shared instrument. */
  channel?: Channel;
  shared?: string;
  sounds: boolean;
  /** Audio at places of the song. A track with it has no parts in the sections. */
  linear?: (A.Audio | A.Takes)[];
  /** Missing when nothing says it. */
  family?: { family: Family; options: Record<string, unknown> };
  /** Macros of the track, then of its groups from the inside. */
  apply: Stages;
  humanize?: { timing: Value; velocity: number; seed: number };
}
export interface Mix { tracks: Map<string, MixTrack>; channels: Map<string, Channel>; /** Sources of `duck` that name a drum lane. */ lanes: { track: string; lane: string; at: A.Atom }[] }

type Setting = number | string | boolean;

/** What may be written where. */
const EVERYWHERE = ["gain", "mute", "pan", "balance", "width", "effects", "duck", "modulate"];
export const ALLOWED: Record<Channel["kind"], string[]> = {
  track: ["sound", "performance", ...EVERYWHERE, "send", "outputs", "apply", "humanize", "audio", "takes"], group: [...EVERYWHERE, "send", "apply"], bus: [...EVERYWHERE, "send"], instrument: ["sound", ...EVERYWHERE, "send", "outputs", "same_key"], master: EVERYWHERE,
};
const KEYS: Record<string, string> = { effects: "effects", sends: "send", outputs: "outputs", ducks: "duck", modulations: "modulate", apply: "apply", humanize: "humanize", audio: "audio", takes: "takes" };
const keyOf = (i: Exclude<A.MixItem, A.Bad>) => (i.kind === "setting" ? i.name.text : KEYS[i.kind]);
/** The own name of the master channel. A song cannot use the word for anything else. */
export const MASTER = "master";

/** What the DSL writes in another way than the effect itself has it (spec §45). */
export const SPOKEN: Record<string, { names: Record<string, string>; defaults: Record<string, Level> }> = {
  "builtin:soraoto/stereo-delay": { names: { "feedback_filter.high_pass": "feedback_high_pass", "feedback_filter.low_pass": "feedback_low_pass" }, defaults: { ping_pong: false, mix: 0.25 } },
};
/** Times of an echo and turns of a movement may follow the tempo. */
const IN_BEATS = new Set(["builtin:soraoto/stereo-delay time", "builtin:soraoto/stereo-delay left", "builtin:soraoto/stereo-delay right", "builtin:soraoto/delay time", ...["flanger", "phaser", "tremolo", "auto-filter"].map((n) => `builtin:soraoto/${n} cycle`)]);

export class Mixer {
  readonly scope: Scope;
  readonly context: Context;
  readonly catalog: Catalog;
  readonly plugin: (name: string, at: A.Span) => CatalogEntry | undefined;
  readonly mix: Mix = { tracks: new Map(), channels: new Map(), lanes: [] };
  readonly #nodes = new Map<string, A.Track | A.Group | A.Strip>();
  constructor(scope: Scope, context: Context, catalog: Catalog, plugin: (name: string, at: A.Span) => CatalogEntry | undefined) { this.scope = scope; this.context = context; this.catalog = catalog; this.plugin = plugin; }

  say(code: Code, message: string, at: A.Span) { this.scope.module.report.add(code, message, at.from, at.to); }
  source(at: A.Span): Source[] { return [{ file: this.scope.module.uri, from: at.from, to: at.to }]; }

  build(file: A.File): Mix {
    const { channels, tracks } = this.mix, order: { node: A.Track | A.Group | A.Strip; name: string; up: string[] }[] = [];
    let master: A.Strip | undefined;
    const collect = (items: (A.Top | A.Group["items"][number])[], up: string[]) => {
      for (const node of items) {
        if (node.kind === "master") { if (master) this.say("twice", "There is another master", node); else master = node; continue; }
        if (node.kind !== "track" && node.kind !== "group" && node.kind !== "bus" && node.kind !== "instrument") continue;
        const { text: name } = node.name;
        if (this.#nodes.has(name)) { this.say("twice", `There is another ${this.#nodes.get(name)!.kind} ${name}`, node.name); continue; }
        this.#nodes.set(name, node);
        order.push({ node, name, up });
        if (node.kind === "group") collect(node.items, [name, ...up]);
      }
    };
    collect(file.items, []);
    // Every name is known before a send or an effect asks for one.
    const jobs: (() => void)[] = [];
    for (const { node, name, up } of order) {
      const items = this.items(node), to = up[0] ?? MASTER;
      if (node.kind !== "track") { channels.set(name, this.channel(name, node.kind as Channel["kind"], to, node, items, jobs)); continue; }
      const sound = items.get("sound") as A.Setting | undefined, shared = sound?.value.kind === "path" && this.#nodes.get(sound.value.text)?.kind === "instrument" ? sound.value.text : undefined;
      const track: MixTrack = { name, node, sounds: !!sound, apply: [], ...(shared && { shared }) };
      const linear = [items.get("audio") as A.Audio | undefined, items.get("takes") as A.Takes | undefined].filter((i) => i !== undefined);
      if (linear.length) track.linear = linear;
      tracks.set(name, track);
      if (shared) {
        for (const key of [...EVERYWHERE, "send", "outputs"]) { const i = items.get(key); if (i) this.say("place", `${name} plays the shared instrument ${shared}. Write ${key} there`, i); }
      } else channels.set(name, track.channel = this.channel(name, "track", to, node, items, jobs));
      const performance = items.get("performance") as A.Setting | undefined, humanize = items.get("humanize") as Extract<A.MixItem, { kind: "humanize" }> | undefined;
      if (performance) track.family = attempt(this.scope, performance, () => performance.value.kind === "settings" ? fail(this.scope, performance, "type", "performance is a name, like performance: guitar { … }") : family(performance.value, this.scope, this.context), undefined);
      if (humanize) track.humanize = attempt(this.scope, humanize, () => this.humanize(humanize.settings), undefined);
      for (const owner of [name, ...up]) {
        const own = owner === name ? items : this.items(this.#nodes.get(owner)!), apply = own.get("apply") as Extract<A.MixItem, { kind: "apply" }> | undefined;
        if (apply) track.apply.push(...apply.calls.map((stage) => ({ stage, scope: this.scope })));
      }
    }
    channels.set(MASTER, this.channel(MASTER, "master", undefined, master ?? file, master ? this.items(master) : new Map(), jobs));
    for (const job of jobs) job();
    this.circles();
    return this.mix;
  }

  #merged = new Map<object, Map<string, Exclude<A.MixItem, A.Bad>>>();
  /** Settings by name, with the ones of the track that this one begins with. */
  items(node: A.Track | A.Group | A.Strip, busy: object[] = []): Map<string, Exclude<A.MixItem, A.Bad>> {
    const known = this.#merged.get(node);
    if (known) return known;
    const { kind } = node, own = new Map<string, Exclude<A.MixItem, A.Bad>>();
    let base: ReturnType<Mixer["items"]> | undefined;
    if (kind === "track" && node.base) {
      const other = this.#nodes.get(node.base.text);
      if (other?.kind !== "track") this.say("unknown", `There is no track ${node.base.text}${hint(node.base.text, this.mix.tracks.keys())}`, node.base);
      else if (other === node || busy.includes(other)) this.say("circle", `${node.name.text} begins with itself`, node.base);
      else base = this.items(other, [...busy, node]);
    }
    for (const i of node.items) {
      if (i.kind === "bad" || i.kind === "track" || i.kind === "group") continue;
      const key = keyOf(i), at = i.kind === "setting" ? i.name : { from: i.from, to: i.from + key.length };
      if (!ALLOWED[kind].includes(key)) this.say("place", Object.values(ALLOWED).some((a) => a.includes(key)) ? `A ${kind} has no ${key}` : `There is no setting ${key}${hint(key, ALLOWED[kind])}`, at);
      else if (i.kind === "setting" && Object.values(KEYS).includes(key)) this.say("type", `${key} is written ${key} { … }, without :`, at);
      else if (own.has(key)) this.say("twice", `There is another ${key}`, at);
      else own.set(key, i);
    }
    const merged = new Map([...[...(base ?? [])].filter(([key]) => key !== "audio" && key !== "takes"), ...own]);
    this.#merged.set(node, merged);
    return merged;
  }

  channel(name: string, kind: Channel["kind"], to: string | undefined, node: A.Span, items: ReturnType<Mixer["items"]>, jobs: (() => void)[]): Channel {
    const { scope, context } = this, c: Channel = { name, kind, ...(to !== undefined && { to }), gain: 0, mute: false, pan: 0, effects: [], ducks: [], outputs: [], sends: [], automation: [], modulation: [], sources: this.source(node) };
    for (const [key, i] of items) if (i.kind === "setting") attempt(scope, i.value, () => {
      const { value } = i;
      if (Object.hasOwn(HOST, key)) (c as unknown as Record<string, Level>)[key] = level(this.value(value, key), HOST[key], scope, value);
      else if (key === "sound") c.sound = this.device(value, "instrument");
      else if (key === "same_key") c.sameKey = value.kind === "path" && ["merge", "independent"].includes(value.text) ? value.text as "merge" : fail(scope, value, "type", "same_key is merge or independent");
    }, undefined);
    if (kind === "instrument") {
      c.sameKey ??= "merge";
      if (!items.has("sound")) this.say("arguments", `${name} needs sound`, node);
    }
    const effects = items.get("effects") as A.Effects | undefined;
    if (effects) this.effects(effects, scope, c.effects);
    // These name other channels, so they wait until all of them are there.
    jobs.push(() => {
      for (const i of (items.get("send") as Extract<A.MixItem, { kind: "sends" }> | undefined)?.items ?? []) if (i.kind !== "bad") attempt(scope, i, () => {
        const to = i.target.text;
        if (this.mix.channels.get(to)?.kind !== "bus") return fail(scope, i.target, "unknown", `There is no bus ${to}${hint(to, [...this.mix.channels.values()].filter((c) => c.kind === "bus").map((c) => c.name))}`);
        if (c.sends.some((s) => s.to === to)) return fail(scope, i.target, "twice", `There is another send to ${to}`);
        c.sends.push({ to, gain: level(evaluate(i.amount, scope, context), HOST.gain, scope, i.amount) as number, pre: i.pre, sources: this.source(i) });
      }, undefined);
      for (const i of (items.get("outputs") as Extract<A.MixItem, { kind: "outputs" }> | undefined)?.items ?? []) if (i.kind !== "bad") attempt(scope, i, () => this.output(c, i), undefined);
      for (const i of (items.get("duck") as Extract<A.MixItem, { kind: "ducks" }> | undefined)?.items ?? []) if (i.kind !== "bad") attempt(scope, i, () => this.duck(c, i), undefined);
      for (const i of (items.get("modulate") as Extract<A.MixItem, { kind: "modulations" }> | undefined)?.items ?? []) if (i.kind !== "bad") attempt(scope, i, () => this.modulate(c, i), undefined);
    });
    return c;
  }
  value(v: A.Value | A.Settings, name: string): Value { return v.kind === "settings" ? fail(this.scope, v, "type", `${name} takes a value and not a block`) : evaluate(v, this.scope, this.context); }

  effects(node: A.Effects, scope: Scope, out: Device[], depth = 0) {
    for (const i of node.items) if (i.kind !== "bad") attempt(scope, i, () => {
      if (i.kind !== "ref") { out.push(this.device(i, "effect", scope)); return; }
      const v = reference(i, scope, this.context);
      if (v.t === "content" && v.v.sort === "effects") this.effects(v.v.node as A.Effects, v.v.scope, out, depth + 1);
      else out.push(this.device(i, "effect", scope));
    }, undefined);
  }

  /** `Name`, `Name.preset` and `Name.preset { … }`. */
  device(value: A.Value | A.Settings, kind: "instrument" | "effect", scope = this.scope): Device {
    const what = kind === "instrument" ? "an instrument" : "an effect", wrong = (at: A.Span): never => fail(scope, at, "type", `This needs ${what}, like ${kind === "instrument" ? "SoraotoSynth.mono_lead" : "Reverb.hall"}`);
    if (value.kind === "ref") {
      const v = reference(value, scope, this.context);
      if (v.t === "content" && v.v.sort === "device") return this.device(v.v.node as A.Component, kind, v.v.scope);
      return v.t === "name" ? this.named(v.v, value, undefined, kind, scope) : fail(scope, value, "type", `$${value.name} is ${describe(v)}, not ${what}`);
    }
    if (value.kind === "component") return this.named(value.path.text, value.path, value.settings, kind, scope);
    return value.kind === "path" ? this.named(value.text, value, undefined, kind, scope) : wrong(value);
  }
  named(text: string, at: A.Span, settings: A.Settings | undefined, kind: "instrument" | "effect", scope: Scope): Device {
    const [name, ...rest] = text.split("."), preset = rest.join("."), entry = scope.module.plugins.has(name) ? this.plugin(name, at) : Object.hasOwn(this.catalog, name) ? this.catalog[name] : undefined;
    const fitting = () => Object.keys(this.catalog).filter((n) => this.catalog[n].kind === kind);
    if (!entry) return fail(scope, at, "unknown", scope.module.plugins.has(name) ? `${name} is not loaded` : `There is no ${kind} ${name}${hint(name, fitting())}`);
    if (entry.kind !== kind) return fail(scope, at, "type", `${name} is an ${entry.kind}, and this needs an ${kind}`);
    if (preset && !Object.hasOwn(entry.presets, preset)) return fail(scope, at, "unknown", `${name} has no preset ${preset}${hint(preset, Object.keys(entry.presets))}`);
    const device: Device = { name, id: entry.id, module: entry.module, ...(preset && { preset }), values: { ...SPOKEN[entry.module]?.defaults, ...(preset ? entry.presets[preset] : {}) }, sources: this.source(at) }, seen = new Set<string>();
    const put = (items: A.Settings["items"], prefix: string) => {
      for (const i of items) if (i.kind !== "bad") attempt(scope, i, () => {
        if (i.kind !== "setting") {
          const word = { from: i.from, to: i.from + i.kind.length };
          if (prefix) return fail(scope, word, "place", `${i.kind} is not inside another setting`);
          if (!entry.state) return fail(scope, word, "unknown", `${name} keeps no ${i.kind} in the song`);
          if (device[i.kind]) return fail(scope, word, "twice", `There is another ${i.kind}`);
          if (i.kind === "state") device.state = readRecord(i.record, scope.module.report); else if (i.kind === "files") device.files = readFiles(i, scope.module.report); else device.slots = readSlots(i, (entry.slots ?? []).map((s) => s.id), scope.module.report);
          return;
        }
        const path = prefix + i.name.text;
        if (i.value.kind === "settings") { put(i.value.items, `${path}.`); return; }
        if (seen.has(path)) return fail(scope, i.name, "twice", `There is another ${path}`);
        seen.add(path);
        const v = i.value.kind === "component" ? fail(scope, i.value, "type", `${path} takes a value`) : evaluate(i.value, scope, this.context);
        if (path === "mode" && entry.module === "builtin:soraoto/stereo-delay") {
          device.values.ping_pong = v.t === "name" && ["stereo", "ping_pong"].includes(v.v) ? v.v === "ping_pong" : fail(scope, i.value, "unknown", "mode is one of stereo, ping_pong");
          return;
        }
        const p = this.parameter(entry, path, i.name, scope);
        if (v.t === "null") delete device.values[p.path]; else device.values[p.path] = level(v, p, scope, i.value, IN_BEATS.has(`${entry.module} ${p.path}`));
      }, undefined);
    };
    if (settings) put(settings.items, "");
    return device;
  }
  parameter(entry: CatalogEntry, path: string, at: A.Span, scope = this.scope): CatalogParameter {
    const inside = SPOKEN[entry.module]?.names[path] ?? path;
    return entry.parameters.find((p) => p.path === inside) ?? fail(scope, at, "unknown", `There is no ${path}${hint(path, entry.parameters.map((p) => p.path))}`);
  }
  entry(d: Device): CatalogEntry { return [...Object.values(this.catalog)].find((e) => e.id === d.id) ?? this.plugin(d.name, { from: d.sources[0].from, to: d.sources[0].to })!; }

  output(c: Channel, { output: { text: output, ...at }, target, from, to: end }: A.Output) {
    const { scope } = this, { channels } = this.mix, to = target.text;
    if (!c.sound) return fail(scope, at, "unknown", `${c.name} has no sound`);
    const all = this.entry(c.sound).outputs ?? [], bus = all.find((o) => o.path === output);
    if (output === "main") return fail(scope, at, "route", `The main output is the sound of ${c.name} itself, so it has no other way`);
    if (!all.length) return fail(scope, at, "unknown", `${c.sound.name} has only one output`);
    if (!bus) return fail(scope, at, "unknown", `${c.sound.name} has no output ${output}${hint(output, all.map((o) => o.path))}`);
    if (c.outputs.some((o) => o.output === output)) return fail(scope, at, "twice", `There is another ${output}`);
    if (!["bus", "group"].includes(channels.get(to)?.kind ?? "")) return fail(scope, target, "unknown", `There is no bus or group ${to}${hint(to, [...channels.values()].filter((x) => x.kind === "bus" || x.kind === "group").map((x) => x.name))}`);
    c.outputs.push({ output, id: bus.id, to, sources: this.source({ from, to: end }) });
  }

  duck(c: Channel, i: A.Duck) {
    const { scope } = this, [from, lane, ...more] = i.source.text.split("."), track = this.mix.tracks.get(from), source = this.mix.channels.get(from);
    if (track?.shared) return fail(scope, i.source, "place", `${from} plays the shared instrument ${track.shared}, so it has no sound of its own. Use ${track.shared}`);
    if (!source || !["track", "instrument"].includes(source.kind) || more.length) return fail(scope, i.source, "unknown", `duck needs a track or an instrument, and there is no ${i.source.text}${hint(from, [...this.mix.channels.values()].filter((c) => c.kind === "track" || c.kind === "instrument").map((c) => c.name))}`);
    if (source === c) return fail(scope, i.source, "route", `${from} cannot duck itself`);
    if (lane !== undefined && source.kind !== "track") return fail(scope, i.source, "place", "Only a track has lanes");
    const device = this.named("Sidechain", i.source, i.settings, "effect", scope), amount = this.parameter(this.entry(device), "amount", i.amount);
    if (i.settings?.items.some((s) => s.kind === "setting" && !["attack", "release"].includes(s.name.text))) return fail(scope, i.settings, "unknown", "duck has attack and release");
    device.values.amount = level(evaluate(i.amount, scope, this.context), amount, scope, i.amount);
    if (lane !== undefined) this.mix.lanes.push({ track: from, lane, at: i.source });
    c.ducks.push({ device, from, ...(lane !== undefined && { lane }) });
  }

  modulate(c: Channel, i: A.Modulation) {
    const { scope, context } = this, { target, parameter: p } = this.target(c, i.target.text, i.target);
    if (target.kind !== "sound" && target.kind !== "effect") return fail(scope, i.target, "unsupported", "This version can only modulate instruments and effects");
    if (!smooth(p)) return fail(scope, i.target, "type", `${p.path} has no values in between`);
    // An amount is a distance, so it may go either way and be as wide as the parameter.
    const wide = p.max - p.min, size = () => level(evaluate(i.amount, scope, context), { ...p, min: -wide, max: wide }, scope, i.amount) as number, values = new Map<string, A.Setting>();
    if (i.settings.items.some((s) => s.kind === "setting" && s.name.text === "envelope")) { const envelope = this.envelope(c, i.settings); c.modulation.push({ target, amount: size(), envelope, sources: this.source(i) }); return; }
    for (const s of valued(i.settings, scope)) {
      if (!["lfo", "rate", "phase", "seed"].includes(s.name.text)) return fail(scope, s.name, "unknown", `An LFO has lfo, rate, phase and seed, not ${s.name.text}`);
      if (values.has(s.name.text)) return fail(scope, s.name, "twice", `There is another ${s.name.text}`);
      values.set(s.name.text, s);
    }
    const need = (key: string) => values.get(key) ?? fail(scope, i.settings, "arguments", `An LFO needs ${key}`), shape = need("lfo").value, rate = this.value(need("rate").value, "rate"), shapes = ["sine", "triangle", "saw", "square", "sample_hold"];
    if (shape.kind !== "path" || !shapes.includes(shape.text)) return fail(scope, shape, "unknown", `lfo is one of ${shapes.join(", ")}`);
    const at = need("rate").value, speed = rate.t === "unit" && rate.unit === "hz" && rate.v > 0 ? { hz: rate.v } : rate.t === "beats" && rate.v.n > 0 ? { beats: rate.v } : fail(scope, at, "type", `rate needs a length like 1/8 or a frequency, not ${describe(rate)}`);
    const number = (key: string, whole: boolean) => { const s = values.get(key); if (!s) return; const n = plain(this.value(s.value, key)); return n === undefined || n < 0 || (whole ? !Number.isInteger(n) : n > 1) ? fail(scope, s.value, "type", whole ? `${key} is a whole number` : `${key} is from 0 to 1`) : n; };
    const seed = number("seed", true);
    if (shape.text === "sample_hold" && seed === undefined) return fail(scope, i.settings, "arguments", "sample_hold needs seed");
    c.modulation.push({ target, amount: size(), lfo: shape.text as "sine", rate: speed, phase: number("phase", false) ?? 0, ...(seed !== undefined && { seed }), sources: this.source(i) });
  }

  /** `envelope { attack: 10ms decay: 100ms sustain: 0.7 release: 200ms trigger: single }` (spec §48.3). */
  envelope(c: Channel, settings: A.Settings): Envelope {
    const { scope } = this, [first, ...more] = [...valued(settings, scope)], names = ["attack", "decay", "sustain", "release"] as const, out: Partial<Envelope> = {};
    const other = first.name.text === "envelope" ? more[0] : first;
    if (other) return fail(scope, other.name, other.name.text === "envelope" ? "twice" : "arguments", other.name.text === "envelope" ? "There is another envelope" : `An envelope stands alone, without ${other.name.text}`);
    if (c.kind !== "track" && c.kind !== "instrument") return fail(scope, first.name, "place", `Notes start an envelope, and ${c.name} has none. Write it in a track`);
    if (first.value.kind !== "settings") return fail(scope, first.value, "type", "envelope needs a block with attack, decay, sustain and release");
    for (const s of valued(first.value, scope)) {
      if (s.name.text === "trigger") {
        if (out.trigger) return fail(scope, s.name, "twice", "There is another trigger");
        const { value } = s;
        out.trigger = value.kind === "path" && (value.text === "multi" || value.text === "single") ? value.text : fail(scope, value, "unknown", "trigger is one of multi, single");
        continue;
      }
      const name = names.find((n) => n === s.name.text) ?? fail(scope, s.name, "unknown", `An envelope has attack, decay, sustain, release and trigger, not ${s.name.text}`);
      if (out[name] !== undefined) return fail(scope, s.name, "twice", `There is another ${name}`);
      const v = this.value(s.value, name), n = plain(v);
      out[name] = name === "sustain" ? (n !== undefined && n >= 0 && n <= 1 ? n : fail(scope, s.value, "type", "sustain is from 0 to 1")) : v.t === "unit" && v.unit === "s" && v.v >= 0 ? v.v : fail(scope, s.value, "type", `${name} needs a time like 10ms, not ${v.t === "unit" && v.unit === "s" ? "one below 0" : describe(v)}`);
    }
    const missing = names.find((n) => out[n] === undefined);
    return missing ? fail(scope, first, "arguments", `An envelope needs ${missing}`) : out as Envelope;
  }

  /** What `sound.filter_cutoff` or `effects.EQ.band1_gain` means in a channel. */
  target(c: Channel, path: string, at: A.Span): { target: Target; parameter: CatalogParameter } {
    const { scope } = this, [head, ...rest] = path.split("."), one = <T extends { target: Target; parameter: CatalogParameter }>(t: T) => (t.parameter.automation === "sample_accurate" ? t : fail(scope, at, "type", `${t.parameter.path} cannot change while the song plays`));
    if (!rest.length && Object.hasOwn(HOST, head)) return { target: { kind: head as "gain" }, parameter: HOST[head] };
    if (head === "send" && rest.length === 1) return c.sends.some((s) => s.to === rest[0]) ? { target: { kind: "send", to: rest[0] }, parameter: { ...HOST.gain, path } } : fail(scope, at, "unknown", `${c.name} has no send to ${rest[0]}${hint(rest[0], c.sends.map((s) => s.to))}`);
    if (head === "sound" && rest.length) {
      if (!c.sound) return fail(scope, at, "unknown", `${c.name} has no sound`);
      const parameter = this.parameter(this.entry(c.sound), rest.join("."), at);
      return one({ target: { kind: "sound", path: parameter.path }, parameter });
    }
    if (head === "effects" && rest.length > 1) {
      const found = c.effects.flatMap((e, index) => (e.name === rest[0] ? [index] : []));
      if (found.length !== 1) return fail(scope, at, found.length ? "ambiguous" : "unknown", found.length ? `${c.name} has more than one ${rest[0]}` : `${c.name} has no effect ${rest[0]}${hint(rest[0], c.effects.map((e) => e.name))}`);
      const parameter = this.parameter(this.entry(c.effects[found[0]]), rest.slice(1).join("."), at);
      return one({ target: { kind: "effect", index: found[0], path: parameter.path }, parameter });
    }
    return fail(scope, at, "unknown", `There is no ${path} in ${c.name}${hint(head, [...Object.keys(HOST), "send", "sound", "effects"])}`);
  }

  level(v: Value, p: CatalogParameter, scope: Scope, at: A.Span): Setting { return level(v, p, scope, at) as Setting; }
  /** The value outside of all curves. `bpm` turns a length into a time. */
  written(c: Channel, target: Target, p: CatalogParameter, bpm: number): Setting {
    if (target.kind === "send") return c.sends.find((s) => s.to === target.to)!.gain;
    if (target.kind !== "sound" && target.kind !== "effect") return c[target.kind] ?? (p.default as Setting);
    const v = (target.kind === "sound" ? c.sound! : c.effects[target.index]).values[target.path] ?? p.default;
    return typeof v === "object" ? (v.beats.value * 60) / bpm : v;
  }

  humanize(settings: A.Settings): NonNullable<MixTrack["humanize"]> {
    const { scope } = this, out: NonNullable<MixTrack["humanize"]> = { timing: { t: "unit", unit: "s", v: 0 }, velocity: 0, seed: 0 };
    for (const i of valued(settings, scope)) {
      const v = this.value(i.value, i.name.text), n = plain(v);
      if (i.name.text === "timing") out.timing = (v.t === "unit" && v.unit === "s" && v.v >= 0) || (v.t === "beats" && v.v.n >= 0) ? v : fail(scope, i.value, "type", `timing needs a time like 3ms, not ${describe(v)}`);
      else if (i.name.text === "velocity") out.velocity = n !== undefined && n >= 0 && n <= 1 ? n : fail(scope, i.value, "type", "velocity is from 0 to 1");
      else if (i.name.text === "seed") out.seed = v.t === "int" && v.v >= 0 ? v.v : fail(scope, i.value, "type", "seed is a whole number");
      else return fail(scope, i.name, "unknown", `humanize has timing, velocity and seed, not ${i.name.text}`);
    }
    return out;
  }

  /** Takes out sends and ducking that come back to where they begin (spec §46.7). */
  circles() {
    const { channels } = this.mix, next = new Map([...channels.values()].map((c) => [c.name, new Set(c.to === undefined ? [] : [c.to])]));
    const reaches = (from: string, to: string, seen = new Set<string>()): boolean => from === to || (!seen.has(from) && (seen.add(from), [...next.get(from)!].some((n) => reaches(n, to, seen))));
    const allow = (from: string, to: string, at: Source, drop: () => void) => {
      if (!reaches(to, from)) { next.get(from)!.add(to); return; }
      this.say("route", `The sound of ${from} would come back to itself through ${to}`, at);
      drop();
    };
    for (const c of channels.values()) {
      for (const s of [...c.sends]) allow(c.name, s.to, s.sources[0], () => c.sends.splice(c.sends.indexOf(s), 1));
      for (const d of [...c.ducks]) allow(d.from, c.name, d.device.sources[0], () => c.ducks.splice(c.ducks.indexOf(d), 1));
    }
  }
}

/** Tracks that `render` and `export` name. */
export function outputs(file: A.File, mix: Mix, scope: Scope, context: Context, song: Song) {
  const names = new Set<string>();
  const settings = (s: A.Settings, read: Record<string, (v: Value, at: A.Span) => void>) => {
    const seen = new Set<string>();
    for (const i of valued(s, scope)) attempt(scope, i, () => {
      const key = i.name.text;
      if (!Object.hasOwn(read, key)) return fail(scope, i.name, "unknown", `There is no setting ${key}${hint(key, Object.keys(read))}`);
      if (seen.has(key)) return fail(scope, i.name, "twice", `There is another ${key}`);
      seen.add(key);
      if (i.value.kind === "settings") return fail(scope, i.value, "type", `${key} takes a value and not a block`);
      read[key](evaluate(i.value, scope, context), i.value);
    }, undefined);
  };
  const list = (v: Value, at: A.Span, known: Iterable<string>, what: string): string[] => {
    const all = [...known];
    if (v.t !== "list") return fail(scope, at, "type", `tracks needs a list like [${all.slice(0, 2).join(", ")}]`);
    return v.v.map((x) => (x.t === "name" && all.includes(x.v) ? x.v : fail(scope, at, "unknown", x.t === "name" ? `There is no ${what} ${x.v}${mix.tracks.get(x.v)?.shared ? `. Its sound is in ${mix.tracks.get(x.v)!.shared}` : hint(x.v, all)}` : `This needs names, not ${describe(x)}`)));
  };
  const word = (v: Value, at: A.Span, allowed: string[]) => (v.t === "name" && allowed.includes(v.v) ? v.v : fail(scope, at, "type", `This is one of ${allowed.join(", ")}`));
  const yes = (v: Value, at: A.Span) => (v.t === "bool" ? v.v : fail(scope, at, "type", "This is true or false"));
  const count = (v: Value, at: A.Span, low: number, high: number) => (v.t === "int" && v.v >= low && v.v <= high ? v.v : fail(scope, at, "range", `This is a whole number from ${low}${high < Infinity ? ` to ${high}` : ""}`));
  for (const item of file.items) {
    if (item.kind === "render") {
      if (names.has(item.name.text)) { scope.module.report.add("twice", `There is another render ${item.name.text}`, item.name.from, item.name.to); continue; }
      names.add(item.name.text);
      const r: Song["renders"][number] = { name: item.name.text, format: "wav", sampleRate: song.sampleRate, bitDepth: song.bitDepth, normalize: "off", dither: "tpdf", deterministic: false, ditherSeed: 0, tailLimit: 10, tap: "post_fader" };
      let tap: A.Span | undefined, form: A.Span | undefined;
      settings(item.settings, {
        format: (v, at) => { r.format = word(v, at, ["wav", "flac", "wavpack"]) as "wav"; form = at; }, sample_rate: (v, at) => { r.sampleRate = hertz(v, scope, at); }, bit_depth: (v, at) => { r.bitDepth = bits(v, scope, at); },
        normalize: (v, at) => { r.normalize = word(v, at, ["off", "overload_only", "on"]) as "on"; }, dither: (v, at) => { r.dither = word(v, at, ["none", "tpdf"]) as "tpdf"; }, deterministic_dsp: (v, at) => { r.deterministic = yes(v, at); }, dither_seed: (v, at) => { r.ditherSeed = count(v, at, 0, Infinity); },
        tail_limit: (v, at) => { r.tailLimit = v.t === "unit" && v.unit === "s" && v.v >= 0 ? v.v : fail(scope, at, "type", "tail_limit needs a time like 10s"); },
        tracks: (v, at) => { r.channels = list(v, at, [...mix.channels.keys()].filter((n) => n !== MASTER), "track"); }, tap: (v, at) => { r.tap = word(v, at, ["post_fader", "pre_fader", "pre_effects"]) as "pre_fader"; tap = at; },
      });
      if (tap && !r.channels) scope.module.report.add("type", "tap needs tracks, such as tracks: [Lead]", (tap as A.Span).from, (tap as A.Span).to);
      if (r.format === "flac" && r.bitDepth === 32) scope.module.report.add("type", "flac has no 32bit. Write bit_depth: 24bit, or format: wavpack", (form as unknown as A.Span).from, (form as unknown as A.Span).to);
      song.renders.push(r);
    } else if (item.kind === "export") {
      if (song.midi) { scope.module.report.add("twice", "There is another export midi", item.from, item.to); continue; }
      const m: Song["midi"] = song.midi = { ppq: 960, mpe: "auto" };
      settings(item.settings, { tracks: (v, at) => { m.tracks = list(v, at, mix.tracks.keys(), "track"); }, ppq: (v, at) => { m.ppq = count(v, at, 96, 32767); }, mpe: (v, at) => { m.mpe = word(v, at, ["off", "on", "auto"]) as "auto"; } });
    }
  }
}
export function hertz(v: Value, scope: Scope, at: A.Span): number { return v.t === "unit" && v.unit === "hz" && v.v > 0 ? v.v : fail(scope, at, "type", "This needs a frequency like 48khz"); }
export function bits(v: Value, scope: Scope, at: A.Span): number { return v.t === "unit" && v.unit === "bit" && [16, 24, 32].includes(v.v) ? v.v : fail(scope, at, "type", "bit_depth is 16bit, 24bit or 32bit"); }
