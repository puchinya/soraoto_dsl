// The renders of the open song that an agent asked for: which goes on, what is kept of them, and for how long.
import type { Source } from "../../../../engine/compiler/events.ts";
import type { Tap } from "../../../../engine/compiler/song.ts";
import { type Job, Jobs } from "../jobs.ts";
import { type Made, errorsOf } from "../song.ts";
import type { Document } from "../document.ts";
import type { Session } from "../session.ts";
import type { Studio } from "../studio.ts";
import { secondsAt } from "../timing.ts";
import type { Hands } from "./hands.ts";
import type { Hearer, Hearing } from "./hear.ts";
import { type Said, saidIn } from "./phonemes.ts";
import { lineOf } from "./lines.ts";
import { RATE, type Table } from "./meter.ts";
import { type Range, barsOf } from "./places.ts";
import { type Heard, type Tables, unheard } from "./sound.ts";
import { type Phrase, TRY, alone, isMaster, phraseSong, trackSong, trackSongWithout } from "./trial.ts";

export type Kind = "song" | "range" | "trial";
export interface Kept {
  /** `r1` for the song, `t1` for a sound that was tried. */
  id: string; kind: Kind; key: string;
  /** What was rendered: the text of the song and of the shared modules that it reads. */
  source: string; modules: string;
  made: Made; heard: Heard;
  /** What the voices said, of those that tell it. */
  said: Said[];
  /** The beat where the render began. Two sounds can only be the same with the same one. */
  begin: number;
  /** Where the sound lies, or why it is not there. `before` has the taps in front of the effects. */
  sound: { folder: string; taps: Map<string, number>; before: Map<string, number>; bytes: number } | null; silent?: string; /** It was there. */ gone?: boolean;
  /** Every text that came from this one by nothing but tools of the agent. */
  after: Set<string>;
  /** The text of the open song that this is a candidate for. Gone once the song is this. Empty when no song was open. */
  base?: string;
  /** What else the sound depends on, as `Services.world` says it. */
  world: string | null;
  /** Channels whose sound may differ each time, though the song is the same, and why. */
  varies: string[];
  /** Files of plugins that are not on this device. */
  missing: string[];
  /** The job that rendered it. */
  job?: string;
  /** The sound that was tried, and the sample where its last note ends. */
  tried?: { sound: string; end: number };
}
export type Refusal = { sound: string; reason: string };
export interface Outcome { kept: Kept[]; refused: Refusal[] }
export type RenderJob = Job<Outcome>;
/** Whether a job of the song renders, and why it could not take what is kept. `like`: the newest render that was asked for in the same way. */
export type Origin = { kept: Kept } | { why: "asked_again" | "sound_server" | "sound_dropped" | "none_kept"; like?: string };
/** What a job gives to its work. */
interface Goes { signal: AbortSignal; progress(share: number): void }

export interface Services {
  studio: Studio;
  compile(text: string): Promise<Made>;
  listening(made: Made, what: Hearing & { taps: { name: string; tap: Tap | number }[] }, hearer: Hearer, signal: AbortSignal): Promise<void>;
  hands: Hands;
  /** Bytes that the browser may still keep. */
  room(): Promise<number>;
  /** The folder of this tab. */
  folder: string;
  /** What else the sound depends on, such as the plugins that are installed. Null when nobody can know. */
  world(made: Made): string | null;
  /** Modules of the song whose sound may differ each time. */
  unsteady(made: Made): Promise<string[]>;
  /** Names of files that plugins of the song want and that are not here. */
  missing(made: Made): Promise<string[]>;
}
/** How many of each kind are kept: the numbers of song and range together, and the sounds. */
const NUMBERS = { render: 8, trial: 16 }, SOUNDS: Record<Kind, number> = { song: 2, range: 4, trial: 16 };
/** Bytes on the disk: the most, the part of the free room, and what one frame of one channel takes, as measured with songs. */
const MOST = 2 * 2 ** 30, PART = 0.25, FRAME = 5;
const OLD = "Only the newest renders keep their sound.";
/** Bars in front of a range that are rendered and thrown away, and seconds after a sound that is tried. */
const LEAD = 2, RING = 4;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const INSTEAD = "Another render was asked for.";
const PLAYS = "The user began to play or export the song, so the render was stopped. Try again when it is over.";

export class Renders {
  #on: Services; #session: Session;
  #kept: Kept[] = []; #count = { r: 0, t: 0 };
  #document: Document | null = null;
  /** Those of both kinds, as they share the threads. */
  readonly jobs = new Jobs<Outcome>();
  #origins = new WeakMap<RenderJob, Origin>();
  constructor(on: Services) {
    this.#on = on; this.#session = on.studio.session;
    this.#session.listen(({ mode }) => {
      // Rendering takes all threads, and the user must hear the song without gaps.
      if (mode !== "idle") this.jobs.cancel(PLAYS);
      this.#look();
    });
  }
  /** Another song is open: nothing of the last one stays. */
  #look() {
    if (this.#session.document === this.#document) return;
    this.#document = this.#session.document;
    this.jobs.clear("Another song was opened.");
    const old = this.#kept;
    this.#kept = []; this.#count = { r: 0, t: 0 };
    for (const k of old) this.#silence(k, "");
  }

  /** Where the result of a job comes from. Nothing for sounds that are tried. */
  originOf(job: RenderJob) { return this.#origins.get(job); }
  /** The kept ones, the oldest first. */
  get all(): readonly Kept[] { this.#look(); return this.#kept; }
  get(id: string) { return this.all.find((k) => k.id === id); }
  latest(but?: string) { return this.all.findLast((k) => k.kind !== "trial" && k.id !== but); }
  modulesOf(source: string) { return JSON.stringify(this.#on.studio.parts(source).map((m) => [m.name, m.text])); }
  /** Whether the open song is still what was rendered. */
  current(k: Kept) { const text = this.#session.document?.text; return text === k.source && this.modulesOf(k.source) === k.modules; }
  /** A tool of the agent changed the song. */
  edited(before: string, after: string) { for (const k of this.all) { if (k.base !== undefined && after === k.source) delete k.base; if (k.after.has(before)) k.after.add(after); } }
  /** Whether the song that this belongs to has changed since then. */
  outdated(k: Kept) { return !this.current(k) && !(k.base !== undefined && k.base === (this.#session.document?.text ?? "") && this.modulesOf(k.source) === k.modules); }

  /** Lets go of all sound, because the browser needs the room for songs. True when there was any. */
  async free() {
    const all = this.#kept.filter((k) => k.sound);
    await Promise.all(all.map((k) => this.#silence(k, "The browser needed the room to keep the songs.")));
    return all.length > 0;
  }
  #silence(k: Kept, why: string) { const { sound } = k; k.gone ||= !!sound; k.sound = null; k.silent = why; return sound ? this.#on.hands.remove(sound.folder).catch(() => {}) : Promise.resolve(); }
  get #bytes() { return this.#kept.reduce((n, k) => n + (k.sound?.bytes ?? 0), 0); }
  /** Makes room for a sound, the oldest first. False when it is too much by itself. */
  async #room(bytes: number, kind: Kind) {
    const free = await this.#on.room().catch(() => 0), most = Math.min(MOST, (free + this.#bytes) * PART);
    if (bytes > most) return false;
    // The one that this pushes out goes first, so that never more than what is kept lies on the disk.
    for (const k of this.#kept.filter((x) => x.kind === kind && x.sound).slice(0, 1 - SOUNDS[kind] || undefined)) await this.#silence(k, OLD);
    for (const k of this.#kept) { if (this.#bytes + bytes <= most) break; if (k.sound) await this.#silence(k, "Its sound was dropped to make room for a newer one."); }
    return true;
  }
  #keep(k: Kept) {
    this.#kept.push(k);
    const drop = (list: Kept[], most: number, f: (k: Kept) => void) => list.slice(0, Math.max(0, list.length - most)).forEach(f);
    for (const kind of ["song", "range", "trial"] as const) drop(this.#kept.filter((x) => x.kind === kind && x.sound), SOUNDS[kind], (x) => void this.#silence(x, OLD));
    for (const trial of [false, true]) drop(this.#kept.filter((x) => (x.kind === "trial") === trial), NUMBERS[trial ? "trial" : "render"], (x) => { this.#kept.splice(this.#kept.indexOf(x), 1); void this.#silence(x, ""); });
  }

  /** The open song as it is now, or some bars of it. A candidate is a text that is not the song. Both must be compiled and without mistakes. The job goes on whether somebody asks for it or not. `each` is a channel whose effects are measured one by one; `again` renders what is kept once more. */
  song({ range, before = [], each, again, candidate }: { range?: Range; before?: readonly string[]; each?: string; again?: boolean; candidate?: { source: string; base: string; made: Made } }): RenderJob {
    this.#look();
    const { made, source } = candidate ?? { made: this.#session.state.made!, source: this.#session.state.source }, base = candidate && candidate.base !== source ? candidate.base : undefined, modules = this.modulesOf(source), bars = barsOf(made.song), world = this.#on.world(made);
    if (range && range.from <= bars[0].bar && range.to >= bars.at(-1)!.bar) range = undefined;
    const key = JSON.stringify(["song", source, modules, range ?? null, [...before].sort(), each ?? null, world]);
    // A sound that is gone has to be made again.
    const like = this.#kept.findLast((k) => k.key === key), same = !again && world !== null && this.#kept.findLast((k) => k.key === key && !k.gone);
    if (same) { if (base === undefined) delete same.base; else if (!this.current(same)) same.base = base; }
    if (same) { const job = this.jobs.ready(key, { kept: [same], refused: [] }); this.#origins.set(job, { kept: same }); return job; }
    const job = this.jobs.begin(again ? `${key} again` : key, INSTEAD, async (progress, signal) => {
      const { song } = made, first = bars.findIndex((b) => b.bar === (range?.from ?? bars[0].bar)), last = bars.findLast((b) => b.bar <= (range?.to ?? Infinity))!, begin = bars[Math.max(0, first - LEAD)].from;
      const taps: { name: string; tap: Tap | number }[] = [], add = (name: string, tap: Tap | number) => taps.push({ name, tap }) - 1, all = [...song.channels.filter((c) => !isMaster(c)), ...song.channels.filter(isMaster)];
      const channels = all.map((c) => ({ name: c.name, kind: c.kind, post: isMaster(c) ? -1 : add(c.name, "post_fader"), ...((c.effects.length > 0 || before.includes(c.name)) && { dry: add(c.name, "pre_effects"), wet: add(c.name, "pre_fader") }) })), chain = song.channels.find((c) => c.name === each), names = chain && [...chain.effects.map((d) => ({ name: d.name, sources: d.sources })), ...chain.ducks.map((d) => ({ name: `duck by ${d.from}${d.lane === undefined ? "" : `.${d.lane}`}`, sources: d.device.sources }))];
      const steps = names?.map((n, i) => ({ ...n, tap: i === names.length - 1 && channels.find((c) => c.name === each)!.wet !== undefined ? channels.find((c) => c.name === each)!.wet! : add(each!, i) }));
      const kept = await this.#make({ signal, progress }, {
        kind: range ? "range" : "song", key, source, modules, made, world, channels, taps, before, ...(steps?.length && { steps: { of: each!, list: steps } }), tail: !range, range: { from: bars[first].bar, to: last.bar },
        what: { begin: range ? begin : 0, from: range ? bars[first].from : 0, ...(range && { to: last.to }), marks: [...bars.slice(first, bars.indexOf(last) + 1).map((b) => b.from), last.to] },
      });
      if (base !== undefined) kept.base = base;
      kept.job = job.id;
      this.#keep(kept);
      return { kept: [kept], refused: [] };
    });
    // One that goes on already keeps its own.
    if (!this.#origins.has(job)) this.#origins.set(job, { why: again ? "asked_again" : world === null ? "sound_server" : like ? "sound_dropped" : "none_kept", ...(like && { like: like.id }) });
    return job;
  }

  /** Tries sounds one by one, in the phrase of a track or in a fixed one. */
  sounds(sounds: readonly string[], where: { track: string; range: Range } | { phrase: Phrase }): RenderJob {
    this.#look();
    const source = this.#session.document!.text, modules = this.modulesOf(source), key = JSON.stringify(["trial", source, modules, sounds, where, this.#on.world(this.#session.state.made!)]);
    return this.jobs.begin(key, INSTEAD, async (progress, signal) => {
      const kept: Kept[] = [], refused: Refusal[] = [];
      for (const [i, sound] of sounds.entries()) {
        try {
          const text = "track" in where ? trackSong(source, where.track, sound)! : phraseSong(source, sound, where.phrase), track = "track" in where ? where.track : TRY;
          let whole = await this.#on.compile(text);
          const without = "track" in where && errorsOf(whole).length ? trackSongWithout(text, track, whole) : undefined;
          if (without) whole = await this.#on.compile(without);
          const wrong = errorsOf(whole)[0];
          if (wrong) throw new Error(wrong.message);
          const all = barsOf(whole.song), range = "track" in where ? where.range : { from: all[0].bar, to: all.at(-1)!.bar }, made = alone(whole, track, range), own = made.song.tracks[0], bars = all.filter((b) => b.bar >= range.from && b.bar <= range.to);
          if (!own.events.length) throw new Error("The track has no notes in these bars.");
          const channel = own.channel ?? own.name, from = bars[0].from, to = bars.at(-1)!.to, end = Math.max(...own.events.map((e) => e.start.value + e.duration.value)) - made.song.start.value;
          const k = await this.#make({ signal, progress: (s) => progress((i + s) / sounds.length) }, {
            kind: "trial", key: `${key} ${i}`, source, modules, made, world: this.#on.world(whole), taps: [{ name: channel, tap: "pre_effects" }], before: [], tail: true, range,
            channels: [{ name: channel, kind: "track", post: 0 }], what: { begin: from, from, to, after: RING, marks: [...bars.map((b) => b.from), to] },
          });
          k.tried = { sound, end: Math.round((secondsAt(made.song, end) - secondsAt(made.song, from)) * RATE) };
          const silent = unheard(k.heard, range);
          if (silent.length === own.events.length) refused.push({ sound, reason: "None of the notes sounds. They may lie outside of its range." });
          this.#keep(k); kept.push(k);
        } catch (e) { if (signal.aborted) throw e; refused.push({ sound, reason: messageOf(e) }); }
      }
      return { kept, refused };
    });
  }

  #line(source: string, sources: readonly Source[]) { return lineOf(source, this.#on.studio.parts(source).map((m) => [m.name, m.text]))({ sources: [...sources] }); }
  async #make({ signal, progress }: Goes, { kind, key, source, modules, made, world, channels, taps, before, steps, tail, range, what }: { world: string | null; steps?: { of: string; list: { name: string; sources: readonly Source[]; tap: number }[] }; kind: Kind; key: string; source: string; modules: string; made: Made; channels: { name: string; kind: string; post: number; dry?: number; wet?: number }[]; taps: { name: string; tap: Tap | number }[]; before: readonly string[]; tail: boolean; range: Range; what: Hearing }): Promise<Kept> {
    const { hands } = this.#on, letter = kind === "trial" ? "t" : "r", id = `${letter}${++this.#count[letter]}`, folder = `${this.#on.folder}/${id}-${Math.random().toString(36).slice(2, 8)}`, master = taps.length;
    const places = channels.map((c) => ({ ...c, post: c.post < 0 ? master : c.post })), dry = places.filter((c) => c.dry !== undefined && before.includes(c.name)), kept = new Set([...places.map((c) => c.post), ...dry.map((c) => c.dry!)]), measured = new Set(places.flatMap((c) => [c.post, c.dry ?? c.post, c.wet ?? c.post]).concat(steps?.list.map((s) => s.tap) ?? []));
    let keep = false, at: number[] = [], done = false, phrases: Said[] = [];
    try {
      const missing = await this.#on.missing(made).catch(() => []), unsteady = new Set(await this.#on.unsteady(made).catch(() => []));
      const varies = made.song.channels.flatMap((c) => [c.sound, ...c.effects].flatMap((d) => (d && unsteady.has(d.module) ? [`${c.name}: ${d.name}`] : [])));
      await this.#on.listening(made, { ...what, taps }, {
        begin: async ({ marks, frames }) => {
          keep = await this.#room(frames * kept.size * FRAME, kind); at = marks;
          await hands.begin(folder, marks, frames, [...measured].map((tap) => ({ tap, keep: keep && kept.has(tap), between: tap === master })));
        },
        block: (tap, left, right) => (measured.has(tap) ? hands.write(tap, left, right) : undefined),
        progress, sung: (all) => { phrases = saidIn(all); },
      }, signal);
      const { tables, bytes, failed } = await hands.end(), table = (tap: number | undefined): Table | undefined => (tap === undefined ? undefined : tables.get(tap));
      if (signal.aborted) throw new Error("stopped");
      if (failed !== undefined) { void hands.remove(folder).catch(() => {}); keep = false; }
      const heard: Heard = { song: made.song, range, at, tail, channels: places.map((c) => ({ name: c.name, kind: c.kind, tables: { post: table(c.post)!, ...(c.dry !== undefined && { dry: table(c.dry), wet: table(c.wet) }), ...(steps?.of === c.name && { steps: steps.list.map((s) => ({ name: s.name, line: this.#line(source, s.sources), table: table(s.tap)! })) }) } as Tables })) };
      done = true;
      return {
        id, kind, key, source, modules, made, world, varies, heard, said: phrases, begin: what.begin, after: new Set([source]), missing,
        sound: keep ? { folder, bytes, taps: new Map(places.map((c) => [c.name, c.post])), before: new Map(dry.map((c) => [c.name, c.dry!])) } : null,
        ...(!keep && { silent: failed !== undefined ? `The browser could not keep the sound: ${failed}` : "The browser has too little room to keep the sound." }),
      };
    } finally { if (!done) { hands.drop(); void hands.remove(folder).catch(() => {}); } }
  }
}
