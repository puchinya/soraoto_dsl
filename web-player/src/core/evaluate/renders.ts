// The renders of the open song that an agent asked for: which goes on, what is kept of them, and for how long.
import type { Tap } from "../../../../engine/compiler/song.ts";
import { type Made, errorsOf } from "../song.ts";
import type { Document } from "../document.ts";
import type { Session } from "../session.ts";
import type { Studio } from "../studio.ts";
import { secondsAt } from "../timing.ts";
import type { Hands } from "./hands.ts";
import type { Hearer, Hearing } from "./hear.ts";
import { RATE, type Table } from "./meter.ts";
import { type Range, barsOf } from "./places.ts";
import { type Heard, type Tables, unheard } from "./sound.ts";
import { type Phrase, TRY, alone, isMaster, phraseSong, trackSong } from "./trial.ts";

export type Kind = "song" | "range" | "trial";
export interface Kept {
  /** `r1` for the song, `t1` for a sound that was tried. */
  id: string; kind: Kind; key: string;
  /** What was rendered: the text of the song and of the shared modules that it reads. */
  source: string; modules: string;
  made: Made; heard: Heard;
  /** The beat where the render began. Two sounds can only be the same with the same one. */
  begin: number;
  /** Where the sound lies, or why it is not there. `before` has the taps in front of the effects. */
  sound: { folder: string; taps: Map<string, number>; before: Map<string, number>; bytes: number } | null; silent?: string; /** It was there. */ gone?: boolean;
  /** Every text that came from this one by nothing but tools of the agent. */
  after: Set<string>;
  /** Files of plugins that are not on this device. */
  missing: string[];
  /** The sound that was tried, and the sample where its last note ends. */
  tried?: { sound: string; end: number };
}
export type Refusal = { sound: string; reason: string };
export type Outcome = { kept: Kept[]; refused: Refusal[] } | { error: string } | { stopped: string };
export type Answer = Outcome | { percent: number };
/** `input`: what was asked for, whatever the song was. `stale`: the agent itself changed the song since then, so it wants the new one. */
interface Job { key: string; input: string; stale: boolean; share: number; source: string; why?: string; end: AbortController; done: Promise<Outcome>; over: boolean }

export interface Services {
  studio: Studio;
  compile(text: string): Promise<Made>;
  listening(made: Made, what: Hearing & { taps: { name: string; tap: Tap }[] }, hearer: Hearer, signal: AbortSignal): Promise<void>;
  hands: Hands;
  /** Bytes that the browser may still keep. */
  room(): Promise<number>;
  /** The folder of this tab. */
  folder: string;
  /** What else the sound depends on, such as the plugins that are installed. Null when nobody can know. */
  world(made: Made): string | null;
  /** Names of files that plugins of the song want and that are not here. */
  missing(made: Made): Promise<string[]>;
  /** Milliseconds that one call waits. */
  patience?: number;
}
/** How many of each kind are kept: the numbers of song and range together, and the sounds. */
const NUMBERS = { render: 8, trial: 16 }, SOUNDS: Record<Kind, number> = { song: 2, range: 4, trial: 16 };
/** Bytes on the disk: the most, the part of the free room, and what one frame of one channel takes, as measured with songs. */
const MOST = 2 * 2 ** 30, PART = 0.25, FRAME = 5;
const OLD = "Only the newest renders keep their sound.";
/** Bars in front of a range that are rendered and thrown away, and seconds after a sound that is tried. */
const LEAD = 2, RING = 4;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const PLAYS = "The user began to play or export the song, so the render was stopped. Try again when it is over.";

export class Renders {
  #on: Services; #session: Session;
  #kept: Kept[] = []; #job: Job | null = null; #count = { r: 0, t: 0 };
  #document: Document | null = null;
  #listeners = new Set<(share: number | null) => void>();
  constructor(on: Services) {
    this.#on = on; this.#session = on.studio.session;
    this.#session.listen(({ mode }) => {
      // Rendering takes all threads, and the user must hear the song without gaps.
      if (mode !== "idle") this.stop(PLAYS);
      this.#look();
    });
  }
  /** Hears how far the render is, and null when none goes on. */
  listen(listener: (share: number | null) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #tell() { this.#listeners.forEach((f) => f(this.#job && !this.#job.over ? this.#job.share : null)); }
  /** Another song is open: nothing of the last one stays. */
  #look() {
    if (this.#session.document === this.#document) return;
    this.#document = this.#session.document;
    this.stop("Another song was opened.");
    this.#job = null;
    const old = this.#kept;
    this.#kept = []; this.#count = { r: 0, t: 0 };
    for (const k of old) this.#silence(k, "");
  }

  /** The kept ones, the oldest first. */
  get all(): readonly Kept[] { this.#look(); return this.#kept; }
  get(id: string) { return this.all.find((k) => k.id === id); }
  latest(but?: string) { return this.all.findLast((k) => k.kind !== "trial" && k.id !== but); }
  modulesOf(source: string) { return JSON.stringify(this.#on.studio.parts(source).map((m) => [m.name, m.text])); }
  /** Whether the open song is still what was rendered. */
  current(k: Kept) { const text = this.#session.document?.text; return text === k.source && this.modulesOf(k.source) === k.modules; }
  /** A tool of the agent changed the song. */
  edited(before: string, after: string) { if (this.#job) this.#job.stale = true; for (const k of this.all) if (k.after.has(before)) k.after.add(after); }

  stop(why: string) { const job = this.#job; if (!job || job.over || job.end.signal.aborted) return false; job.why = why; job.end.abort(); return true; }
  get running() { return this.#job && !this.#job.over ? this.#job : null; }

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

  /** Waits for the job with this key, or begins it in place of the one that goes on. An abort of the caller stops it, too. */
  async #ask(key: string, input: string, source: string, signal: AbortSignal | undefined, work: (job: Job) => Promise<Outcome>): Promise<Answer> {
    // An edit of the user does not begin it anew each time that the agent asks how far it is.
    if (!this.#job || (this.#job.key !== key && (this.#job.stale || this.#job.input !== input))) {
      const last = this.#job;
      this.stop("Another render was asked for.");
      const job: Job = { key, input, stale: false, share: 0, source, end: new AbortController(), over: false, done: Promise.resolve({ error: "" }) };
      this.#job = job;
      job.done = (last?.done ?? Promise.resolve()).then(async (): Promise<Outcome> => {
        try { if (job.end.signal.aborted) return { stopped: job.why! }; return await work(job); }
        catch (e) { return job.end.signal.aborted ? { stopped: job.why! } : { error: messageOf(e) }; }
        finally { job.over = true; this.#tell(); }
      });
      this.#tell();
    }
    const job = this.#job!;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const aborted = () => { if (this.#job === job) this.stop("The agent stopped it."); };
    if (signal?.aborted) aborted(); else signal?.addEventListener("abort", aborted, { once: true });
    const out = await Promise.race([job.done, new Promise<null>((r) => { timer = setTimeout(() => r(null), this.#on.patience ?? 20_000); })]);
    clearTimeout(timer);
    signal?.removeEventListener("abort", aborted);
    if (!out) return { percent: Math.floor(100 * job.share) };
    // Once told, the same question begins anew.
    if (this.#job === job) this.#job = null;
    return out;
  }

  /** The open song as it is now, or some bars of it. The song must be compiled and without mistakes. */
  async song({ range, before = [], signal }: { range?: Range; before?: readonly string[]; signal?: AbortSignal }): Promise<Answer & { again?: true }> {
    this.#look();
    const made = this.#session.state.made!, { source } = this.#session.state, modules = this.modulesOf(source), bars = barsOf(made.song), world = this.#on.world(made);
    if (range && range.from <= bars[0].bar && range.to >= bars.at(-1)!.bar) range = undefined;
    const key = JSON.stringify(["song", source, modules, range ?? null, [...before].sort(), world]);
    // A sound that is gone has to be made again.
    const same = world !== null && this.#kept.find((k) => k.key === key && !k.gone);
    if (same) { this.stop("Another render was asked for."); return { kept: [same], refused: [], again: true }; }
    return this.#ask(key, JSON.stringify(["song", range ?? null, before]), source, signal, async (job) => {
      const { song } = made, first = bars.findIndex((b) => b.bar === (range?.from ?? bars[0].bar)), last = bars.findLast((b) => b.bar <= (range?.to ?? Infinity))!, begin = bars[Math.max(0, first - LEAD)].from;
      const taps: { name: string; tap: Tap }[] = [], add = (name: string, tap: Tap) => taps.push({ name, tap }) - 1, all = [...song.channels.filter((c) => !isMaster(c)), ...song.channels.filter(isMaster)];
      const channels = all.map((c) => ({ name: c.name, kind: c.kind, post: isMaster(c) ? -1 : add(c.name, "post_fader"), ...((c.effects.length > 0 || before.includes(c.name)) && { dry: add(c.name, "pre_effects"), wet: add(c.name, "pre_fader") }) }));
      const kept = await this.#make(job, {
        kind: range ? "range" : "song", key, source, modules, made, channels, taps, before, tail: !range, range: { from: bars[first].bar, to: last.bar },
        what: { begin: range ? begin : 0, from: range ? bars[first].from : 0, ...(range && { to: last.to }), marks: [...bars.slice(first, bars.indexOf(last) + 1).map((b) => b.from), last.to] },
      }, (s) => s);
      this.#keep(kept);
      return { kept: [kept], refused: [] };
    });
  }

  /** Tries sounds one by one, in the phrase of a track or in a fixed one. */
  async sounds(sounds: readonly string[], where: { track: string; range: Range } | { phrase: Phrase }, signal?: AbortSignal): Promise<Answer> {
    this.#look();
    const source = this.#session.document!.text, modules = this.modulesOf(source), key = JSON.stringify(["trial", source, modules, sounds, where, this.#on.world(this.#session.state.made!)]);
    return this.#ask(key, JSON.stringify(["trial", sounds, where]), source, signal, async (job) => {
      const kept: Kept[] = [], refused: Refusal[] = [];
      for (const [i, sound] of sounds.entries()) {
        try {
          const text = "track" in where ? trackSong(source, where.track, sound)! : phraseSong(source, sound, where.phrase), whole = await this.#on.compile(text), wrong = errorsOf(whole)[0], track = "track" in where ? where.track : TRY;
          if (wrong) throw new Error(wrong.message);
          const all = barsOf(whole.song), range = "track" in where ? where.range : { from: all[0].bar, to: all.at(-1)!.bar }, made = alone(whole, track, range), own = made.song.tracks[0], bars = all.filter((b) => b.bar >= range.from && b.bar <= range.to);
          if (!own.events.length) throw new Error("The track has no notes in these bars.");
          const channel = own.channel ?? own.name, from = bars[0].from, to = bars.at(-1)!.to, end = Math.max(...own.events.map((e) => e.start.value + e.duration.value)) - made.song.start.value;
          const k = await this.#make(job, {
            kind: "trial", key: `${key} ${i}`, source, modules, made, taps: [{ name: channel, tap: "pre_effects" }], before: [], tail: true, range,
            channels: [{ name: channel, kind: "track", post: 0 }], what: { begin: from, from, to, after: RING, marks: [...bars.map((b) => b.from), to] },
          }, (s) => (i + s) / sounds.length);
          k.tried = { sound, end: Math.round((secondsAt(made.song, end) - secondsAt(made.song, from)) * RATE) };
          const silent = unheard(k.heard, range);
          if (silent.length === own.events.length) refused.push({ sound, reason: "None of the notes sounds. They may lie outside of its range." });
          this.#keep(k); kept.push(k);
        } catch (e) { if (job.end.signal.aborted) throw e; refused.push({ sound, reason: messageOf(e) }); }
      }
      return { kept, refused };
    });
  }

  async #make(job: Job, { kind, key, source, modules, made, channels, taps, before, tail, range, what }: { kind: Kind; key: string; source: string; modules: string; made: Made; channels: { name: string; kind: string; post: number; dry?: number; wet?: number }[]; taps: { name: string; tap: Tap }[]; before: readonly string[]; tail: boolean; range: Range; what: Hearing }, share: (s: number) => number): Promise<Kept> {
    const { hands } = this.#on, letter = kind === "trial" ? "t" : "r", id = `${letter}${++this.#count[letter]}`, folder = `${this.#on.folder}/${id}-${Math.random().toString(36).slice(2, 8)}`, master = taps.length;
    const places = channels.map((c) => ({ ...c, post: c.post < 0 ? master : c.post })), dry = places.filter((c) => c.dry !== undefined && before.includes(c.name)), kept = new Set([...places.map((c) => c.post), ...dry.map((c) => c.dry!)]), measured = new Set(places.flatMap((c) => [c.post, c.dry ?? c.post, c.wet ?? c.post]));
    let keep = false, at: number[] = [], done = false;
    try {
      const missing = await this.#on.missing(made).catch(() => []);
      await this.#on.listening(made, { ...what, taps }, {
        begin: async ({ marks, frames }) => {
          keep = await this.#room(frames * kept.size * FRAME, kind); at = marks;
          await hands.begin(folder, marks, frames, [...measured].map((tap) => ({ tap, keep: keep && kept.has(tap), between: tap === master })));
        },
        block: (tap, left, right) => (measured.has(tap) ? hands.write(tap, left, right) : undefined),
        progress: (s) => { job.share = share(s); this.#tell(); },
      }, job.end.signal);
      const { tables, bytes, failed } = await hands.end(), table = (tap: number | undefined): Table | undefined => (tap === undefined ? undefined : tables.get(tap));
      if (job.end.signal.aborted) throw new Error("stopped");
      if (failed !== undefined) { void hands.remove(folder).catch(() => {}); keep = false; }
      const heard: Heard = { song: made.song, range, at, tail, channels: places.map((c) => ({ name: c.name, kind: c.kind, tables: { post: table(c.post)!, ...(c.dry !== undefined && { dry: table(c.dry), wet: table(c.wet) }) } as Tables })) };
      done = true;
      return {
        id, kind, key, source, modules, made, heard, begin: what.begin, after: new Set([source]), missing,
        sound: keep ? { folder, bytes, taps: new Map(places.map((c) => [c.name, c.post])), before: new Map(dry.map((c) => [c.name, c.dry!])) } : null,
        ...(!keep && { silent: failed !== undefined ? `The browser could not keep the sound: ${failed}` : "The browser has too little room to keep the sound." }),
      };
    } finally { if (!done) { hands.drop(); void hands.remove(folder).catch(() => {}); } }
  }
}
