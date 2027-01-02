// The open song: compiling, editing and playing it. It knows nothing of the screen: a listener gets the state.
import type { Rendering, SungPhrase } from "../../../engine/host/types.ts";
import { unreadIn } from "./evaluate/phonemes.ts";
import type { File, Span } from "../../../engine/compiler/ast.ts";
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import { ExportError, buildMidi, midiFilename } from "../../../engine/compiler/midi.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import type { Render, Song } from "../../../engine/compiler/song.ts";
import { applied, fresh, inTurn } from "../edit/check.ts";
import type { Version } from "../edit/linear.ts";
import type { Gone, Mended } from "../edit/mix.ts";
import { type Change, Refused } from "../edit/text.ts";
import type { MessageKey } from "../i18n/ja.ts";
import { AudioOutput, type Output, outOf } from "./audio.ts";
import type { Trial } from "./audition.ts";
import { Metronome, click, countIn } from "./clicks.ts";
import type { Levels } from "./loudness.ts";
import { spectrumOf } from "./spectrum.ts";
import type { Document } from "./document.ts";
import { LivePlayer, type LivePorts } from "./live.ts";
import { BLOCK, type Clock, type Run } from "./recording/place.ts";
import { Monitor } from "./monitor.ts";
import type { WindowSound } from "../../../engine/host/remote.ts";
import { Log } from "./log.ts";
import type { Ahead, Audible, Playing, Sound } from "./player.ts";
import { type StemChoice, type StemSource, stemFiles, stemSettings, writeStems } from "./stems.ts";
import { FORMATS, type FileChoice, OPUS_RATE, type OpenWriter, tagsOf, writeSong, zipped } from "./formats.ts";
import { type Compiler, type Made, SONG, errorsOf, placeOf } from "./song.ts";

/** Exactly one of these holds. */
/** Takes an exported file away, and tells how that went. */
export type Send = (body: Blob, name: string, type: string) => void;
export type Mode = "idle" | "starting" | "playing" | "stopping" | "rendering" | "exporting";
/** A text of the screen, without its language. */
export interface Message { key: MessageKey; values?: Record<string, string | number> }
export interface Status extends Message { tone: "" | "ok" | "error" }
/** Beats from the first sound. With a section it follows the section when that changes. */
export interface Loop { from: number; to: number; section?: number }

export interface State {
  mode: Mode;
  /** What the page is doing while it renders or exports. */
  doing: Message;
  /** The song has ended, and its reverb still sounds. */
  tail: boolean;
  /** The sound that plugins make ahead of time: how much is there, and what failed. Null when there is none to tell of. */
  rendering: Rendering | null;
  /** Where the phonemes of the voices are, as far as they are made, and of which song. */
  sung: { made: Made; phrases: SungPhrase[] } | null;
  /** Seconds of sound that the voices of the last song make in one second. */
  speed: number | null;
  status: Status;
  /** The text that the screen shows, with its syntax tree and what the compiler made of it. The editor may be ahead for a moment. */
  source: string;
  file: File;
  made: Made | null;
  diagnostics: Diagnostic[];
  /** A failure that has no place in the song. */
  failure: string | null;
  /** Why this page cannot play, or null. */
  cannotPlay: string | null;
  muted: ReadonlySet<string>;
  solo: ReadonlySet<string>;
  loop: Loop | null;
  /** The track that is recorded, from the press on until its sound is in the song. Nothing else changes the song meanwhile. */
  recording: { track: string; ended: boolean } | null;
  canUndo: boolean;
  canRedo: boolean;
}

/** Makes changes of the text from what the song is now. It throws `Refused` when it cannot. */
export type Operation = (source: string, file: File, made: Made) => readonly Change[];
export interface EditOptions {
  /** What the screen says when it is done. `count` is how much `mend` took out. */
  said?: Message | ((count: number) => Message | undefined);
  /** Takes out what the edit leaves without a meaning, from the places of the mistakes. */
  mend?: (source: string, file: File, wrong: readonly Span[]) => Mended;
  /** Whether `mend` may take these out. Without it the song stays as it is, and nothing is said. */
  agree?: (gone: readonly Gone[]) => boolean;
  /** What else changes when the edit is done, from the songs before and after it. */
  follow?: (was: Version, now: Version) => readonly Change[];
  /** Throws when the new song is not as it has to be. */
  check?: (was: Song, now: Song) => void;
  /** Takes the place of the last step, which was made from this. */
  instead?: { source: string; made: Made };
  /** What is chosen afterwards. */
  choose?: (source: string, file: File) => readonly Span[];
  /** A shared module instead of the song. */
  module?: { document: Document; name: string };
  /** Only how the channels are mixed changes, which may be done while something is recorded. */
  mixing?: boolean;
  /** Brings the recording itself. */
  recorded?: boolean;
}
/** What records while the song plays. */
export interface Taker {
  track: string;
  /** The song will play on this output. */
  ready(context: AudioContext): Promise<void>;
  /** The frames of the output at which the song will be heard. */
  began(run: Run, clock: Clock, song: Song): void;
  /** The song stood still for some frames. */
  slipped(frame: number, by: number): void;
  /** The song stopped at this frame. The song takes no edits until this is done. */
  ended(frame: number): Promise<void>;
}

/** What the session needs from the browser and the engine. */
export interface Services {
  compile: Compiler;
  /** The text of a shared module. */
  module(name: string): string | undefined;
  player: {
    unsupported(): string | null;
    load(made: Made, context: AudioContext, audible: Audible): Promise<Playing>;
    ahead(made: Made, sampleRate: () => number, onRendered?: () => void): Promise<Ahead | null>;
    render(made: Made, settings: Pick<Render, "sampleRate" | "tailLimit" | "deterministic"> & { exact?: boolean; sung?(phrases: SungPhrase[]): void }, audible: Audible, onProgress: (share: number) => void): Promise<Sound>;
    stems(made: Made, settings: Pick<Render, "sampleRate" | "tailLimit" | "deterministic" | "tap"> & { channels: string[]; exact?: boolean; sung?(phrases: SungPhrase[]): void }): StemSource;
  };
  /** Instruments that make their sound while somebody plays them. */
  live?: Pick<LivePorts, "load" | "notes">;
  /** The makers of files for one export. */
  writers(): { open: OpenWriter; close(): void };
  createContext(latency: Output["latency"]): AudioContext;
  save(bytes: Uint8Array<ArrayBuffer> | Blob, name: string, type: string): void;
  /** Resolves when the screen has shown the state. */
  painted(): Promise<void>;
  /** Calls back once with the time of the next picture. */
  frame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
}

/** Milliseconds: a pause in typing before the text counts, one in editing before the voices are made, between two sounds of a turning knob, and between two pictures of the place and of the meters. */
const TYPING = 300, AHEAD = 500, TURNING = 150, PLACE = 33, METERS = 66;
/** Milliseconds in which the clock of the output may stand still, and the most that one picture counts, as a device that slept shows none. */
const STILL = 1000, PICTURE = 100;
/** Seconds of the voices that a song has in any case. After the waiting nothing more is asked for. */
const LEAST = 1;
/** Seconds that a song gets to be ready when it has to begin at a certain time, and the longest that is tried. */
const SOON = 0.3, LATEST = 5;
export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const toggled = (set: ReadonlySet<string>, name: string) => { const next = new Set(set); if (!next.delete(name)) next.add(name); return next; };
const empty = parse("").file;
/** The place stays at the end of the song while its reverb still sounds. */
const within = (song: { made: Made }, beat: number) => Math.min(beat, song.made.plan.length);

interface Early { made: Made; song: Awaited<ReturnType<Services["player"]["ahead"]>> }

export class Session {
  readonly log = new Log();
  #services: Services;
  #audio: AudioOutput;
  #state: State;
  #listeners = new Set<(state: State) => void>();
  #places = new Set<(beat: number) => void>();
  #meters = new Set<(peaks: Record<string, number> | null) => void>();
  #spectra = new Set<{ channel: string; listener: (levels: Float32Array | null) => void }>();
  #levels = new Set<(levels: Levels) => void>();
  #metronome = new Metronome();
  /** What helps to play along. No export has it. */
  aids: { click: boolean; countIn: boolean; volume: number; /** Seconds of the voices to have before the song plays. 0: as the engine finds good. */ buffer: number } = { click: false, countIn: false, volume: 0.6, buffer: 0 };
  get #buffer() { return this.aids.buffer || undefined; }
  /** A small song to hear one thing. */
  #trial: { song: Playing; source: string; context: AudioContext; timer?: ReturnType<typeof setTimeout> } | null = null;
  #trying = 0;
  /** Hears the beat of what `audition` plays, and null when it is over. */
  #heard: ((beat: number | null) => void) | null = null;
  /** What the user plays by hand. */
  #live: LivePlayer | null = null;
  /** What the windows of instruments let sound. */
  #monitor: Monitor | null = null;
  /** Ends what sounds in place of the song. */
  #beside: (() => void) | null = null;
  #document: Document | null = null;
  #unlisten = () => {};
  /** Without a song, this module is compiled alone. */
  #alone = "";
  #song: (Playing & { made: Made; context: AudioContext }) | null = null;
  /** What a turning knob would make. It sounds but is not written yet. */
  #preview: Made | null = null;
  #turning: { timer: ReturnType<typeof setTimeout>; next?: Operation } | undefined;
  #ready: { source: string; made: Made } | null = null;
  #stale = false;
  #loads = 0;
  #plays = 0;
  #frame = 0;
  #place = 0; #aim: { beat: number; until: number } | null = null;
  /** What the engine repeats. */
  #looped: Loop | null = null;
  /** Blocks that the output has missed so far. */
  #missed = 0;
  #typing: ReturnType<typeof setTimeout> | undefined;
  #following: Promise<void> | null = null;
  #last: Promise<unknown> = Promise.resolve();

  constructor(services: Services) {
    this.#services = services;
    this.#audio = new AudioOutput((latency) => services.createContext(latency));
    this.#audio.failed = (e) => { this.log.add("output.failed", { message: messageOf(e) }); this.say("error", "status.noOutput"); };
    this.#audio.restarted = (contexts) => this.log.add("output.restarted", { contexts });
    this.#audio.stopped = () => { this.#quiet(); this.#monitor?.end(); void this.#cut(); };
    this.#state = { mode: "idle", doing: { key: "doing.midi" }, tail: false, rendering: null, sung: null, speed: null, status: { key: "status.ready", tone: "" }, source: "", file: empty, made: null, diagnostics: [], failure: null, cannotPlay: null, muted: new Set(), solo: new Set(), loop: null, recording: null, canUndo: false, canRedo: false };
    if (services.live) {
      const ports = {
        ...services.live, compile: (source) => services.compile(source, services.module), sampleRate: this.#sampleRate, unlock: () => this.#audio.unlock(), rest: () => this.#audio.rest(),
        free: () => this.#state.mode === "idle" && this.#state.cannotPlay === null && !this.#beside, log: (what, values) => this.log.add(what, values),
      } satisfies LivePorts;
      this.#live = new LivePlayer(ports);
      this.#monitor = new Monitor(ports);
    }
    this.log.context = () => { const time = this.#audio.context?.currentTime; return { audioTime: time === undefined ? null : +time.toFixed(6), load: this.#loads, play: this.#plays }; };
  }

  get state(): Readonly<State> { return this.#state; }
  get document() { return this.#document; }
  listen(listener: (state: State) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** Beats from the first sound. While playing it comes so often that it is not part of the state. */
  get place() { return this.#place; }
  /** Where the next move starts: the place, or the end of a move that is not heard yet. */
  get aim() { return this.#state.mode === "playing" && this.#aim && performance.now() < this.#aim.until ? this.#aim.beat : this.#place; }
  listenPlace(listener: (beat: number) => void) { this.#places.add(listener); return () => { this.#places.delete(listener); }; }
  /** The highest sample of each channel since the last call, and null at the end. */
  listenMeters(listener: (peaks: Record<string, number> | null) => void) { this.#meters.add(listener); return () => { this.#meters.delete(listener); }; }
  /** How strong each pitch of a channel is (`spectrumOf`), and null at the end. The song keeps the sound of one channel, so only the one that was asked for last is heard. */
  listenSpectrum(channel: string, listener: (levels: Float32Array | null) => void) { const one = { channel, listener }; this.#spectra.add(one); return () => { this.#spectra.delete(one); }; }

  /** How loud the song is, ten times in a second. */
  listenLevels(listener: (levels: Levels) => void) { this.#levels.add(listener); return () => { this.#levels.delete(listener); }; }

  #set(change: Partial<State>) {
    this.#state = { ...this.#state, ...change };
    this.#listeners.forEach((f) => f(this.#state));
  }
  say(tone: Status["tone"], key: MessageKey, values?: Message["values"]) { this.#set({ status: { tone, key, values } }); }
  #refuse(e: unknown): Message {
    const why: Message = e instanceof Refused ? { key: `refused.${e.reason}`, values: { detail: e.detail } } : { key: "refused.failed", values: { detail: messageOf(e) } };
    if (!(e instanceof Refused)) console.error(e);
    this.say("error", why.key, why.values);
    return why;
  }
  /** Changes the mode before any wait, so that two actions never overlap, and lets the screen show it. */
  async #enter(mode: Mode, doing?: MessageKey, values?: Message["values"]) {
    this.#quiet();
    this.#set({ mode, ...(doing && { doing: { key: doing, values } }) });
    await this.#services.painted();
  }
  get #title() { return this.#state.made?.song.title || "Soraoto"; }
  get #length() { return this.#state.made?.plan.length ?? 0; }
  /** What the track had before is silent while it is recorded. */
  #audible = (track: string) => !(this.#state.recording?.track === track && !this.#state.recording.ended) && (this.#state.solo.size ? this.#state.solo.has(track) : !this.#state.muted.has(track));

  check() {
    const cannotPlay = this.#services.player.unsupported();
    this.#set({ cannotPlay });
    if (cannotPlay) console.error("Soraoto cannot play here", cannotPlay);
  }

  // The text

  /** Takes another file. `alone` is a shared module to look at without a song. */
  async open(document: Document | null, alone = "") {
    await this.stop();
    this.#noAhead();
    clearTimeout(this.#typing);
    this.#unlisten();
    this.#loads++;
    this.#document = document;
    this.#alone = alone;
    this.#ready = this.#preview = null;
    this.#stale = true;
    this.#unlisten = document?.listen((trs) => { if (trs.some((t) => t.docChanged)) this.#edited(trs.some((t) => t.isUserEvent("input") || t.isUserEvent("delete"))); }) ?? (() => {});
    this.#set({ muted: new Set(), solo: new Set(), loop: null, sung: null, canUndo: document?.canUndo ?? false, canRedo: document?.canRedo ?? false });
    this.#move(0);
    await Promise.all([this.#release().catch(() => {}), this.settle()]);
  }
  /** A shared module has another text. */
  moduleChanged(typing = false) { this.#stale = true; this.#edited(typing); }
  #edited(typing: boolean) {
    const document = this.#document;
    if (document) this.#set({ canUndo: document.canUndo, canRedo: document.canRedo });
    clearTimeout(this.#typing);
    if (this.#ready && this.#ready.source === this.#text && !this.#stale) { const { source, made } = this.#ready; this.#show(source, made); return; }
    if (typing) this.#typing = setTimeout(() => void this.settle(), TYPING); else void this.settle();
  }
  get #text() { return this.#document?.text ?? (this.#alone && `import ${JSON.stringify(this.#alone)}\n`); }
  #taking: Promise<void> | null = null;
  async #compile(source: string, module?: { name: string; text: string }) {
    // While the engine takes over an edit, compiling would keep it from going on in time.
    if (this.#taking) await this.#taking;
    const made = await this.#services.compile(source, (name) => (module?.name === name ? module.text : this.#services.module(name)));
    // A module alone has no sections, and that is no mistake.
    return this.#document ? made : { ...made, diagnostics: made.diagnostics.filter((d) => d.file !== SONG) };
  }
  /** One after the other, as compiling may wait for a plugin. */
  #queue<T>(f: () => Promise<T>): Promise<T> { const next = this.#last.then(f, f); this.#last = next.catch(() => {}); return next; }
  /** Waits until the state shows the text of the editor. */
  settle() { return this.#queue(() => this.#settle()); }
  async #settle() {
    clearTimeout(this.#typing);
    while (this.#stale || this.#text !== this.#state.source || !this.#state.made) {
      const source = this.#text;
      this.#stale = false;
      try {
        const made = await this.#compile(source);
        if (source === this.#text) this.#show(source, made);
      } catch (e) {
        console.error(e);
        this.#set({ failure: messageOf(e) });
        this.say("error", "status.compileFailed", { message: messageOf(e) });
        return;
      }
    }
  }
  #show(source: string, made: Made) {
    const errors = errorsOf(made).length, { loop, muted, solo } = this.#state, tracks = new Set(made.song.tracks.map((t) => t.name)), known = (set: ReadonlySet<string>) => ([...set].every((n) => tracks.has(n)) ? set : new Set([...set].filter((n) => tracks.has(n))));
    this.#preview = null;
    this.#set({ source, file: parse(source).file, made, diagnostics: made.diagnostics, failure: null, muted: known(muted), solo: known(solo) });
    const next = loop && this.#fit(loop);
    if (next?.from !== loop?.from || next?.to !== loop?.to) this.#set({ loop: next });
    if (this.#place > this.#length) this.#move(0);
    if (this.#state.mode === "playing") void this.#follow(); else this.#ahead();
    if (errors) this.say("error", "status.mistakes", { errors, warnings: made.diagnostics.length - errors });
    else if (this.#state.status.key === "status.mistakes") this.say("ok", "status.ready");
  }
  /** Something goes on that must end before another song can come. */
  get busy() { return !!this.#state.recording || (this.#state.mode !== "idle" && this.#state.mode !== "playing"); }
  /** Tells why nothing changes while something is recorded. */
  held() { if (this.#state.recording) this.#refuse(new Refused("recording")); return !!this.#state.recording; }
  /** The loop in the song as it is now. */
  #fit(loop: Loop): Loop | null {
    const { made } = this.#state, s = loop.section === undefined ? undefined : made?.song.sections[loop.section];
    if (!made || (loop.section !== undefined && !s)) return null;
    const next = s ? { ...loop, from: s.start.minus(made.song.start).value, to: s.end.minus(made.song.start).value } : { ...loop, to: Math.min(loop.to, made.plan.length) };
    return next.to > next.from ? next : null;
  }

  /** Changes the song as one step. The text stays as it was when that would bring a mistake that was not there. */
  edit(operation: Operation, options: EditOptions = {}): Promise<Message | null> {
    return this.#queue(async () => {
      const { module, said, mend, agree, follow, instead, check } = options, started = performance.now();
      try {
        if (this.#state.recording && !options.recorded && !(options.mixing && !this.#state.recording.ended)) throw new Refused("recording");
        for (;;) {
          await this.#settle();
          const document = module?.document ?? this.#document, { made: now, source: song } = this.#state;
          if (!document || !now) return null;
          const written = document.text, was = instead?.made ?? now, source = instead?.source ?? written, file = module || instead ? parse(source).file : this.#state.file;
          let changes = operation(source, file, was), gone: readonly Gone[] = [];
          if (!changes.length) { this.#still(); return null; }
          const tried = (text: string) => (module ? this.#compile(song, { name: module.name, text }) : this.#compile(text));
          let text = applied(source, changes), made = await tried(text);
          const more = module ? [] : follow?.({ source, file, song: was.song }, { source: text, file: parse(text).file, song: made.song }) ?? [];
          if (more.length) { const first = changes; changes = inTurn(source, [() => first, () => more]); text = applied(source, changes); made = await tried(text); }
          if (mend && !module && fresh(was.diagnostics, made.diagnostics)) {
            const more = mend(text, parse(text).file, errorsOf(made).filter((d) => d.file === SONG));
            if (more.gone.length) {
              const first = changes;
              changes = inTurn(source, [() => first, () => more.changes]); gone = more.gone;
              text = applied(source, changes); made = await tried(text);
            }
          }
          check?.(was.song, made.song);
          // Something was typed while a plugin came.
          if (document.text !== written) continue;
          const wrong = fresh(was.diagnostics, made.diagnostics);
          if (wrong) throw new Refused("mistake", wrong.message);
          if (gone.length && agree && !agree(gone)) { this.#still(); return null; }
          if (instead) { document.undo(); if (document.text !== source) { document.redo(); throw new Refused("gone"); } }
          this.#ready = { source: module ? song : text, made };
          document.change(changes, options.choose?.(text, parse(text).file) ?? []);
          if (module) { this.#stale = false; this.#show(song, made); }
          const news = typeof said === "function" ? said(gone.length) : said;
          if (news) this.say("ok", news.key, news.values);
          this.log.add("edit", { ms: Math.round(performance.now() - started) });
          return null;
        }
      } catch (e) { this.#still(); return this.#refuse(e); }
    });
  }
  /** What a text makes, without showing it. */
  trial(source: string) { return this.#compile(source); }
  /** Lets the playing song sound as if an edit were made, some times in a second. `edit` or `calm` ends it. */
  preview(operation: Operation, mixing = false) {
    if (this.#state.mode !== "playing" || (this.#state.recording && !mixing)) return;
    if (this.#turning) { this.#turning.next = operation; return; }
    this.#turning = { timer: setTimeout(() => { const next = this.#turning?.next; this.#turning = undefined; if (next) this.preview(next, mixing); }, TURNING) };
    void this.#queue(async () => {
      const { made, source, file } = this.#state;
      if (!made || this.#text !== source) return;
      try {
        const next = await this.#compile(applied(source, operation(source, file, made)));
        if (this.#turning && !fresh(made.diagnostics, next.diagnostics)) { this.#preview = next; void this.#follow(); }
      } catch { /* The edit itself says why it cannot be done. */ }
    });
  }
  /** Goes back to what the text says. */
  calm() { this.#still(); }
  #still() {
    clearTimeout(this.#turning?.timer);
    this.#turning = undefined;
    if (this.#preview) { this.#preview = null; if (this.#state.mode === "playing") void this.#follow(); }
  }

  undo() { if (!this.held() && this.#document?.undo()) this.say("", "status.undone"); }
  redo() { if (!this.held() && this.#document?.redo()) this.say("", "status.redone"); }

  // Voices that are made before Play

  #soon: ReturnType<typeof setTimeout> | undefined;
  #early: Early | null = null;
  /** The call that waits for voices and then plays. An engine on another thread waits for nothing between the two. */
  #begins: object | null = null;
  #rate = 0;
  /** A new AudioContext tells the rate without a sound. */
  #sampleRate = () => {
    if (this.#audio.context) return this.#audio.context.sampleRate;
    if (!this.#rate) { const c = this.#services.createContext("balanced"); this.#rate = c.sampleRate; c.close().catch(() => {}); }
    return this.#rate;
  };
  /** Makes the voices of the song as it is now, once the edits pause. A song that plays makes its own. */
  #ahead() {
    clearTimeout(this.#soon);
    this.#soon = setTimeout(async () => {
      const { made, mode, cannotPlay } = this.#state, before = this.#early;
      if (!made || mode !== "idle" || cannotPlay !== null || before?.made === made || errorsOf(made).length || !made.plan.length) return;
      const now: Early = this.#early = { made, song: null };
      try {
        let turn = -1;
        const look = () => { const next = this.#early === now ? now.song?.sung(turn) : null; if (next) { turn = next.turn; this.#phonemes(made, next.phrases); } };
        now.song = await this.#services.player.ahead(made, this.#sampleRate, look);
        // What both songs need goes on, as the older one ends only now.
        void before?.song?.dispose();
        if (this.#early !== now) { void now.song?.dispose(); return; }
        look();
        await now.song?.done;
        look();
      } catch (e) { void before?.song?.dispose(); this.log.add("ahead.failed", { message: messageOf(e) }); }
      const { song } = now;
      now.song = null;
      void song?.dispose();
    }, AHEAD);
  }
  #noAhead() { clearTimeout(this.#soon); const song = this.#early?.song; this.#early = null; void song?.dispose(); }

  // Playing

  /** Ends the threads of the loaded song. The AudioContext stays open for the next one. */
  async #release() {
    const song = this.#song;
    this.#song = null;
    if (this.#state.rendering) this.#set({ rendering: null });
    if (song) this.log.add("song.release", { problems: await song.dispose() });
  }
  #move(beat: number) { this.#place = beat; this.#places.forEach((f) => f(beat)); }

  /** Must be called from within a click or key press, without a wait before. */
  async play(from = this.#place, taker?: Taker) {
    const { mode, cannotPlay, made: shown, recording } = this.#state;
    if (recording && !recording.ended) return this.pause();
    if (mode === "playing") return this.seek(from);
    if (mode !== "idle" || cannotPlay !== null || !shown) return;
    const opening = this.#audio.unlock();
    this.#quiet();
    this.#trying++;
    this.#plays++;
    this.log.add("play.request", { engine: typeof __ENGINE_ID__ === "undefined" ? null : __ENGINE_ID__ });
    const failed = (key: MessageKey, e: unknown) => { this.#audio.rest(); this.say("error", key, { message: messageOf(e) }); this.#set({ mode: "idle" }); this.#taken(); };
    this.#aim = null;
    if (taker) this.#taker = taker;
    this.#set({ mode: "starting", ...(taker && { recording: { track: taker.track, ended: false } }) });
    this.say("", "status.preparing");
    await this.#services.painted();
    await this.settle();
    const { made } = this.#state;
    if (!made || errorsOf(made).length || !made.plan.length) {
      this.#audio.rest();
      this.#set({ mode: "idle" });
      this.#taken();
      const errors = made ? errorsOf(made).length : 0;
      if (errors) this.say("error", "status.mistakes", { errors, warnings: made!.diagnostics.length - errors }); else if (made) this.say("", "status.nothing");
      return;
    }
    let context: AudioContext;
    try { context = await opening; }
    catch (e) { this.log.add("output.blocked", { message: messageOf(e) }); return failed("status.blocked", e); }
    let waited = false;
    const begins = {};
    try {
      this.#live?.end();
      this.#monitor?.end();
      await this.#endTrial();
      if (this.#song && this.#song.context !== context) await this.#release();
      // A song that is loaded already takes over the edits since then.
      if (this.#song && this.#song.made !== made) await this.#song.update(made).then(() => { this.#song!.made = made; }, () => this.#release());
      this.#song ??= Object.assign(await this.#services.player.load(made, context, this.#audible), { made, context });
      await this.#audio.again(context);
      await taker?.ready(context);
      const { loop } = this.#state;
      let beat = from >= this.#length ? 0 : from;
      if (loop && (beat < loop.from || beat >= loop.to)) beat = loop.from;
      this.#move(beat);
      this.#song.mix();
      if (this.#song.waits(beat, loop, this.#buffer)) {
        // The song can be stopped, moved and edited meanwhile, as while it plays.
        const song = this.#song, ready = song.ready(beat, loop, this.#buffer);
        waited = true;
        this.#begins = begins;
        this.#set({ mode: "playing", tail: false });
        this.#watch(song);
        void this.#follow();
        if (!await ready) return;
      }
      const song = made.song, before = this.aids.countIn && beat === from ? countIn(song, beat) : null, rate = context.sampleRate;
      let start = before ? context.currentTime + 0.15 : 0, run: Run | null = null;
      this.#metronome.reset();
      if (!taker) await this.#song.play(beat, (this.#looped = loop), before ? start + before.seconds : 0, waited ? LEAST : this.#buffer);
      // The output takes whole blocks, so the time that it waits for tells the frame of the first sound. A song that was not ready then begins again.
      else for (let lead = SOON; ; lead *= 2) {
        start = context.currentTime + lead;
        const frame = Math.ceil(((start + (before?.seconds ?? 0)) * rate) / BLOCK) * BLOCK;
        start = frame / rate - (before?.seconds ?? 0);
        await this.#song.play(beat, (this.#looped = loop), (frame - BLOCK / 2) / rate, waited ? LEAST : this.#buffer);
        if (this.#taker !== taker) return;
        if (context.currentTime < start - lead / 4) { run = { rate, start: frame, from: beat, loop: loop && { from: loop.from, to: loop.to }, end: made.plan.length, slips: [] }; break; }
        if (lead > LATEST) throw new Error("the song is not ready in time");
      }
      if (run) taker!.began(run, { sampleAt: this.#song.sampleAt, beatAt: this.#song.beatAt }, song);
      before?.clicks.forEach((c) => click(context, start + c.at, c.strong, this.aids.volume));
      if (this.#levels.size) void this.#song.measure((l) => this.#levels.forEach((f) => f(l))).catch((e) => this.log.add("loudness.failed", { message: messageOf(e) }));
    } catch (e) {
      console.error(e);
      this.#services.cancelFrame(this.#frame);
      await this.#release().catch(() => {});
      return failed("status.playFailed", e);
    } finally { if (this.#begins === begins) this.#begins = null; }
    this.log.add("play.start", { sampleRate: context.sampleRate, baseLatency: context.baseLatency, outputLatency: context.outputLatency });
    if (waited) return;
    this.#set({ mode: "playing", tail: false });
    this.say("ok", "status.playing", { title: this.#title });
    this.#watch(this.#song);
    void this.#follow();
  }

  #look(song: Playing & { context: AudioContext }) {
    const channel = [...this.#spectra].at(-1)?.channel ?? null, sound = song.kept(channel);
    if (!sound) return;
    const levels = spectrumOf(sound, song.context.sampleRate);
    for (const s of this.#spectra) if (s.channel === channel) s.listener(levels);
  }
  /** Notes where the song stood still, as blocks came too late, and ends a recording with the song. A hidden tab has no pictures, so what records asks, too. */
  count() {
    const song = this.#song;
    if (!song || this.#state.mode !== "playing") return;
    const { underruns, finished, tail } = song.status(), more = underruns - this.#missed;
    this.#missed = underruns;
    if (more > 0) { this.#taker?.slipped(Math.round(song.context.currentTime * song.context.sampleRate), more * BLOCK); this.log.add("audio.underrun", { total: underruns }); }
    if (this.#taker && (finished || tail)) this.#finish();
  }
  #finish() { void this.#end("ok", "status.finished").then(() => this.#move(0)); }
  /** Follows the playing song, once per picture. */
  #watch(song: Playing & { made: Made; context: AudioContext }) {
    let { faults } = song.status(), place = -Infinity, meters = -Infinity;
    this.#missed = song.status().underruns;
    let turn = -1, lost = "", silent = "", waiting = false, told = new Set<string>(), last = performance.now(), clock = song.context.currentTime, still = 0, day = Date.now();
    const tick = (now: number) => {
      if (this.#state.mode !== "playing") return;
      const { currentTime, state } = song.context;
      still = currentTime === clock ? still + Math.min(now - last, PICTURE) : 0;
      // A device that slept without a word stopped the clock of the sound, but not that of the day.
      const away = Date.now() - day, slept = away - Math.max(0, currentTime - clock) * 1000 > STILL + away / 10;
      [last, clock, day] = [now, currentTime, Date.now()];
      if (!this.#audio.switching && (state !== "running" || still >= STILL || slept)) { this.#audio.doubt(); void this.#cut(); return; }
      const s = song.status();
      this.#rendering(s.rendering);
      const sung = song.sung(turn);
      if (sung) { turn = sung.turn; lost = unreadIn(sung.phrases).join(", "); this.#phonemes(song.made, sung.phrases); }
      if (s.rendering && (s.rendering.waiting || this.#begins)) {
        const { ready, share, total } = s.rendering, percent = Math.round((ready + share) / total * 100);
        if (!waiting || this.#state.status.key !== "status.voices" || this.#state.status.values?.percent !== percent) this.say("", "status.voices", { percent });
        waiting = true;
        this.#frame = this.#services.frame(tick);
        return;
      }
      // What failed before the wait is told again, as the waiting took its place.
      if (waiting) { waiting = false; told.clear(); silent = ""; this.say("ok", "status.playing", { title: this.#title }); }
      if (lost !== silent) { silent = lost; if (lost) { this.log.add("render.unread", { words: lost }); this.say("error", "status.unread", { words: lost }); } }
      const failed = s.rendering?.failed ?? [], known = told;
      told = new Set(failed.map((f) => f.id + f.reason));
      for (const f of failed) if (!known.has(f.id + f.reason)) { this.log.add("render.failed", { plugin: f.plugin, reason: f.reason, stopped: f.stopped }); this.say("error", "status.voiceFailed", { plugin: f.plugin, detail: f.reason }); }
      if (now - place >= PLACE) { place = now; this.#move(within(song, s.beat)); this.#look(song); }
      if (now - meters >= METERS) {
        meters = now;
        const peaks = song.meters();
        for (const [id, peak] of Object.entries(peaks)) if (peak > 1) this.log.add("meter.CLIP", { id, peak });
        this.#meters.forEach((f) => f(peaks));
      }
      if (this.aids.click) this.#metronome.tick(song.context, song.made.song, song.beat(), this.#looped, this.aids.volume, song.timeOf); else this.#metronome.reset();
      this.count();
      if (this.#state.mode !== "playing") return;
      if (s.faults > faults) { faults = s.faults; this.log.add("plugin.fault", { plugin: s.faulty, total: faults }); this.say("error", "status.pluginFailed", { plugin: s.faulty ?? "" }); }
      if (s.broken) { void this.#release().catch(() => {}).then(() => this.#end("error", "status.engineStopped", { plugin: s.faulty ?? "?" })); return; }
      if (s.tail !== this.#state.tail) this.#set({ tail: s.tail });
      if (s.finished) { this.#finish(); return; }
      this.#frame = this.#services.frame(tick);
    };
    tick(performance.now());
  }

  #phonemes(made: Made, next: SungPhrase[]) {
    const before = this.#state.sung?.phrases ?? [];
    // What was heard before stays in sight until the new sound is there.
    this.#set({ sung: { made, phrases: next.map((p) => { const old = p.state === "ready" ? undefined : before.find((o) => o.track === p.track && Math.abs(o.from - p.from) < 1e-3 && o.phonemes.length); return old ? { ...old, state: p.state } : p; }) } });
  }
  #rendering(next: Rendering | null) {
    if (next?.speed && next.speed !== this.#state.speed) this.#set({ speed: next.speed });
    const was = this.#state.rendering, open = next && (next.failed.length || next.ready < next.total) ? next : null;
    if (JSON.stringify(was) === JSON.stringify(open)) return;
    this.#set({ rendering: open });
  }
  /** Tries again to make the sound that failed. */
  renderAgain() {
    // A song that waits, but was edited since, would ask for what is not in it any more.
    if (this.#state.mode === "idle" && this.#song && (this.#song.made !== this.#state.made || this.#text !== this.#state.source)) void this.#release().catch(() => {});
    else this.#song?.renderAgain();
    if (this.#state.mode === "idle") { this.#noAhead(); this.#ahead(); }
    const { rendering } = this.#state; if (rendering) this.#set({ rendering: this.#state.mode === "playing" ? { ...rendering, failed: [] } : null });
  }

  /** Stops where the song is. The next `play` goes on there. */
  pause() { return this.#state.mode === "playing" ? this.#end("", "status.paused") : Promise.resolve(); }
  /** The output stopped by itself. The song waits where it was heard last, for the user to go on. */
  #cut() {
    if (this.#state.mode !== "playing") return Promise.resolve();
    this.log.add("output.stopped", { state: this.#audio.context?.state ?? null });
    if (this.#song) this.#move(this.#beat(this.#song));
    return this.pause();
  }
  /** The page went out of sight. What sounds there goes on. */
  hidden() { this.#audio.doubt(); this.#live?.release(); }
  /** Stops where the song is. When nothing plays, it goes to the start of the song, and a repeated section ends. */
  async stop() { if (this.#beside) { this.#quiet(); this.#audio.rest(); return; } if (this.#state.mode !== "idle") return this.pause(); if (this.#state.loop?.section !== undefined) this.#set({ loop: null }); this.#move(0); }
  /** Plays from the start of the song, or of what repeats, also while it plays. */
  again() { return this.#state.recording ? this.pause() : this.play(this.#state.loop?.from ?? 0); }
  toggle() { return this.#state.mode === "playing" ? this.pause() : this.play(); }
  async #end(tone: Status["tone"], key: MessageKey, values?: Message["values"]) {
    const { context } = this.#audio, stopped = this.#taken(context ? Math.round(context.currentTime * context.sampleRate) : 0);
    this.#set({ mode: "stopping" });
    this.#still();
    this.#services.cancelFrame(this.#frame);
    try { await this.#song?.stop(); }
    catch (e) {
      // The engine no longer answers. The next Play starts a new one.
      this.log.add("stop.failed", { message: messageOf(e) });
      await this.#release().catch(() => {});
    }
    this.#audio.rest();
    this.#meters.forEach((f) => f(null));
    this.#spectra.forEach((s) => s.listener(null));
    const { rendering } = this.#state;
    this.#set({ mode: "idle", tail: false, rendering: rendering?.failed.length ? rendering : null });
    if (!stopped) this.say(tone, key, values);
  }
  #taker: Taker | null = null;
  /** Lets go of what records, and holds the song until its sound is there. */
  #taken(frame = 0) {
    const taker = this.#taker;
    if (!taker) return false;
    this.#taker = null;
    this.#set({ recording: { track: taker.track, ended: true } });
    void taker.ended(frame).catch((e) => { console.error(e); }).then(() => this.#set({ recording: null }));
    return true;
  }
  /** The output for an input that has to keep to its clock. Must be called from within a click or key press. */
  output() { return this.#audio.unlock(); }
  outOf(context: AudioContext) { return outOf(context); }
  /** Another output when the device has another rate now, or null. */
  async renewed(context: AudioContext): Promise<AudioContext | null> {
    if (!("audioSession" in navigator) || this.#state.mode !== "idle") return null;
    const now = this.#services.createContext("balanced"), { sampleRate } = now;
    now.close().catch(() => {});
    if (sampleRate === context.sampleRate) return null;
    await this.#endTrial();
    await this.#release().catch(() => {});
    this.#audio.close();
    this.#rate = 0;
    return this.#audio.unlock();
  }
  /** Nothing needs the output any more. */
  quiet() { if (this.#state.mode === "idle" && !this.#beside) this.#audio.rest(); }

  /** Where the song is, or where it begins when the sound for that is there. */
  #beat(song: Playing & { made: Made }) { const s = song.status(); return s.rendering?.waiting ? this.#place : within(song, s.beat); }
  /** Moves the place, also while playing. */
  async seek(beat: number) {
    const { mode, loop } = this.#state;
    if (beat < 0 || beat >= this.#length || !["idle", "playing"].includes(mode) || this.held()) return;
    if (mode === "playing" && this.#song) {
      this.log.add("seek", { beat: +beat.toFixed(3) });
      this.#metronome.reset();
      const aim = this.#aim = { beat, until: Infinity };
      // What is heard comes a little after what is computed.
      try { await this.#song.play(beat, (this.#looped = loop && beat < loop.to ? loop : null), 0, this.#buffer); }
      catch (e) { await this.#end("error", "status.seekFailed", { message: messageOf(e) }); }
      aim.until = performance.now() + 500;
    }
    this.#move(beat);
  }
  /** Repeats a part of the song, or goes on to its end. */
  async setLoop(loop: Loop | null) {
    if (this.held()) return;
    const next = loop && this.#fit(loop);
    this.#set({ loop: next });
    if (this.#state.mode !== "playing") { if (next && (this.#place < next.from || this.#place >= next.to)) this.#move(next.from); return; }
    const at = this.#beat(this.#song!);
    await this.seek(next && (at < next.from || at >= next.to) ? next.from : at);
  }

  /** Lets one thing be heard while nothing plays. `heard` gets its beat, and null when it is over. Must be called from within a click or key press. */
  async audition({ source, beat, seconds, to }: Trial, heard?: (beat: number | null) => void) {
    if (this.#state.mode !== "idle" || this.#state.cannotPlay !== null) return;
    this.#quiet();
    this.#unheard();
    this.#heard = heard ?? null;
    heard?.(beat);
    const opening = this.#audio.unlock(), turn = ++this.#trying, late = () => turn !== this.#trying || this.#state.mode !== "idle";
    try {
      const context = await opening;
      if (late()) return;
      if (this.#trial?.source !== source || this.#trial.context !== context) {
        const made = await this.#services.compile(source, this.#services.module);
        if (late()) return;
        if (errorsOf(made).length) { this.#unheard(); return; }
        await this.#dropTrial();
        const song = await this.#services.player.load(made, context, () => true);
        if (late()) { await song.dispose(); return; }
        this.#trial = { song, source, context };
      }
      const trial = this.#trial!;
      clearTimeout(trial.timer);
      await trial.song.play(beat);
      if (late()) { await trial.song.stop(); return; }
      const end = () => { clearInterval(trial.timer); void trial.song.stop().catch(() => {}); if (late()) return; this.#unheard(); this.#audio.rest(); };
      if (to === undefined) trial.timer = setTimeout(end, seconds * 1000);
      else trial.timer = setInterval(() => { const s = trial.song.status(); if (late() || s.finished || s.beat >= to) end(); else this.#heard?.(s.beat); }, PLACE);
    } catch (e) { this.log.add("audition.failed", { message: messageOf(e) }); if (!late()) this.#unheard(); await this.#dropTrial(); }
  }
  /** Gets an instrument ready that somebody may play next. `source` is a song from `liveTrial`. */
  prepare(source: string) { if (this.#playable(source)) void this.#live?.prepare(source); }
  /** The window of an instrument may open and sound. `source` is a song from `liveTrial`. Must be called from within a click or key press. */
  attend(source: string) { if (this.#playable(source)) this.#monitor?.attend(source); }
  /** Sound of such a window (spec §71.8). */
  heard(source: () => string | null, sound: WindowSound) { this.#monitor?.hear(source, sound); }
  /** Lets go of it. */
  unprepare() { this.#live?.end(); }
  /**
   * Lets a note sound until the answer is called, on an instrument that makes its sound at once. Any other one plays `trial`, which has its own length.
   * With `seconds` the note also ends by itself. Must be called from within a click or key press.
   */
  press(source: string, pitch: number, strength: number, trial: () => Trial | null, seconds?: number): () => void {
    const otherwise = () => { const t = trial(); if (t) void this.audition(t); };
    if (this.#state.mode !== "idle" || this.#state.cannotPlay !== null) return () => {};
    if (!this.#live || !this.#playable(source)) { otherwise(); return () => {}; }
    this.#quiet();
    return this.#live.press(source, pitch, strength, otherwise, seconds);
  }
  /** Only an instrument of a sound server can do it, so that nothing else has to be compiled for the answer. */
  #playable(source: string) { return /\bfrom\s+"server:/.test(source); }
  /**
   * Gives the output to a sound of the page that is not of the song, which waits meanwhile. Must be called from within a
   * click or key press. `ended` comes when something else takes the output, and `end` gives it back.
   */
  async beside(ended: () => void): Promise<{ context: AudioContext; out: AudioNode; end(): void } | null> {
    if (this.busy) return null;
    this.#quiet();
    this.#live?.end();
    this.#monitor?.end();
    this.hush();
    const opening = this.#audio.unlock();
    // The song ends first, and only then is this waited for.
    opening.catch(() => {});
    const mine = this.#beside = ended;
    try {
      await this.pause();
      const context = await opening;
      if (this.#beside !== mine) return null;
      await this.#audio.again(context);
      if (this.#beside !== mine) return null;
      return { context, out: outOf(context), end: () => { if (this.#beside !== mine) return; this.#beside = null; this.#audio.rest(); } };
    } catch (e) {
      if (this.#beside === mine) { this.#beside = null; this.#audio.rest(); this.log.add("output.blocked", { message: messageOf(e) }); this.say("error", "status.blocked", { message: messageOf(e) }); }
      return null;
    }
  }
  #quiet() { const end = this.#beside; this.#beside = null; end?.(); }
  /** Ends what `audition` lets sound. */
  hush() { this.#trying++; this.#unheard(); const t = this.#trial; if (!t || this.#state.mode !== "idle") return; clearTimeout(t.timer); void t.song.stop().catch(() => {}); this.#audio.rest(); }
  async #endTrial() { this.#unheard(); await this.#dropTrial(); }
  /** Tells who listens that it is over. */
  #unheard() { const tell = this.#heard; this.#heard = null; tell?.(null); }
  async #dropTrial() { const t = this.#trial; this.#trial = null; if (t) { clearTimeout(t.timer); await t.song.dispose().catch(() => []); } }

  toggleMute(track: string) { this.#set({ muted: toggled(this.#state.muted, track) }); this.#song?.mix(); }
  /** One track alone, or with `more` next to the others. */
  toggleSolo(track: string, more = false) { const { solo } = this.#state; this.#set({ solo: more ? toggled(solo, track) : solo.size === 1 && solo.has(track) ? new Set() : new Set([track]) }); this.#song?.mix(); }

  /** Lets the playing song go on with the edits. What has an error is silent, and the rest plays on. */
  #follow() { return (this.#following ??= this.#catchUp().finally(() => { this.#following = null; })); }
  async #catchUp() {
    for (let refused: Made | undefined; ;) {
      const song = this.#song, made = this.#preview ?? this.#state.made;
      if (this.#state.mode !== "playing" || !song || !made || song.made === made || refused === made) return;
      const errors = errorsOf(made).length, started = performance.now();
      // A mistake that leaves nothing to play would end the song.
      if (errors && !made.plan.length) { this.say("error", "status.keepsLast", { errors }); return; }
      try {
        const taking = song.update(made);
        this.#taking = taking.then(() => {}, () => {}).then(() => { this.#taking = null; });
        await taking;
        song.made = made;
        this.log.add("edit.sound", { ms: Math.round(performance.now() - started), errors });
        const now = this.#state.loop, was = this.#looped;
        if (now && was && (now.from !== was.from || now.to !== was.to) && (this.#state.mode as Mode) === "playing") { const beat = this.#beat(song); await song.play(beat >= now.from && beat < now.to ? beat : now.from, (this.#looped = now), 0, this.#buffer); }
      } catch (e) {
        refused = made;
        this.log.add("edit.failed", { message: messageOf(e) });
        this.#set({ failure: messageOf(e) });
        if ((this.#state.mode as Mode) === "playing") this.say("error", "status.notApplied");
      }
    }
  }

  // Files

  async exportMidi(garageBand = false) {
    if (this.#state.mode !== "idle") return;
    await this.#enter("exporting", garageBand ? "doing.garageBand" : "doing.midi");
    try {
      await this.settle();
      const { made } = this.#state;
      if (!made || errorsOf(made).length) return;
      const name = midiFilename(this.#state.made?.song.title ?? "", garageBand);
      this.#services.save(buildMidi(made.song, { garageBand }), name, "audio/midi");
      this.say("ok", made.song.tracks.some((t) => t.clips.length || t.comps.length) ? "status.exportedNoAudio" : "status.exported", { name });
    } catch (e) {
      if (e instanceof ExportError) {
        const { source } = this.#state, messages = e.message.split("\n");
        this.#set({ diagnostics: e.at.map(({ file, from, to }, i) => ({ code: "export", severity: "error", message: messages[i], file, from, to, ...placeOf(source, from) })) });
      }
      this.say("error", "status.exportFailed", { message: messageOf(e) });
    } finally { this.#set({ mode: "idle" }); }
  }

  /** Renders what plays to a file. `write` gives its content, the end of its name and its type. `send` takes the file somewhere else than to this device. */
  async #write(write: (made: Made, percent: (detail: string) => (share: number) => void, open: OpenWriter) => Promise<{ body: Blob; end: string; type: string }>, send?: Send) {
    if (this.#state.mode !== "idle" || this.#state.cannotPlay !== null) return;
    await this.#enter("rendering", "doing.preparing");
    const writers = this.#services.writers();
    this.#lost = "";
    try {
      await this.settle();
      const { made } = this.#state;
      if (!made || errorsOf(made).length) return;
      const { body, end, type } = await write(made, (detail) => {
        this.#set({ doing: { key: "doing.rendering", values: { detail, percent: 0 } } });
        return (share) => {
          const percent = Math.min(100, Math.round(share * 100));
          if (percent !== this.#state.doing.values?.percent) this.#set({ doing: { key: "doing.rendering", values: { detail, percent } } });
        };
      }, writers.open), name = `${this.#file}-${end}`;
      if (send) send(body, name, type);
      else { this.#services.save(body, name, type); const size = (body.size / 1024 / 1024).toFixed(1); if (this.#lost) this.say("error", "status.renderedUnread", { name, size, words: this.#lost }); else this.say("ok", "status.rendered", { name, size }); }
    } catch (e) {
      console.error(e);
      this.say("error", "status.renderFailed", { message: messageOf(e) });
    } finally { writers.close(); this.#set({ mode: "idle" }); }
  }
  /** Words that the voices of the last export could not read. */
  #lost = "";
  #sung = (phrases: SungPhrase[]) => { this.#lost = unreadIn(phrases).join(", "); };
  /** The title as the beginning of a file name. */
  get #file() { return (this.#state.made?.song.title || "soraoto").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-"); }

  /** The whole song as one file. What the reader does not choose is as the song says. `zip` puts it into a ZIP that makes it smaller. */
  render(choice: FileChoice & { zip: boolean }, send?: Send) {
    return this.#write(async (made, percent, open) => {
      const settings = checked({ ...renderSettings(made), exact: true, ...choice, ...(choice.format === "opus" && { sampleRate: OPUS_RATE, bitDepth: 32 }) }), { extension, type } = FORMATS[choice.format], detail = detailOf(settings);
      this.say("", "status.rendering", { rate: settings.sampleRate, detail });
      const progress = percent(detail);
      // The loaded song would share the processor with the rendering.
      await this.#release();
      const sound = await this.#services.player.render(made, { ...settings, sung: this.#sung }, this.#audible, progress), body = await writeSong(sound, { ...settings, tags: tagsOf(made.song, choice.tags) }, open), end = `${settings.name}.${extension}`;
      return choice.zip ? { body: await zipped(`${this.#file}-${end}`, body), end: `${settings.name}.zip`, type: "application/zip" } : { body, end, type };
    }, send);
  }
  /** Channels of the song one by one. */
  renderStems(choice: StemChoice, send?: Send) {
    return this.#write(async (made, percent, open) => {
      const settings = checked({ ...stemSettings(made), exact: true, ...choice }), files = stemFiles(`${this.#file}-${settings.name}`, settings.channels, FORMATS[settings.format].extension), progress = percent(`${files.length} × ${detailOf(settings)}`);
      if (!files.length) throw new Error("no track is chosen");
      await this.#release();
      return { body: await writeStems(files, { ...settings, tags: settings.channels.map((name) => tagsOf(made.song, choice.tags, name)) }, this.#services.player.stems(made, { ...settings, sung: this.#sung }), open, progress), end: `${settings.name}.zip`, type: "application/zip" };
    }, send);
  }

  /** Another output of this device. Only another latency ends what plays. */
  async setOutput(output: Output) {
    if (!this.#audio.set(output)) return;
    this.#quiet();
    if (this.#state.mode === "playing") await this.pause();
    this.#live?.end();
    this.#monitor?.end();
    await this.#endTrial();
    await this.#release().catch(() => {});
    this.#audio.close();
  }
  /** The page goes away. It may come back as it was, and then the next `play` goes on where the song is. */
  close() {
    this.#quiet();
    this.#noAhead();
    this.#services.cancelFrame(this.#frame);
    if (this.#state.mode === "playing") {
      if (this.#song) this.#move(this.#beat(this.#song));
      this.#set({ mode: "idle", tail: false });
      this.#still();
      this.#meters.forEach((f) => f(null));
      this.#spectra.forEach((s) => s.listener(null));
      this.say("", "status.paused");
    }
    void this.#release().catch(() => {});
    this.#live?.end();
    this.#monitor?.end();
    void this.#endTrial();
    this.#audio.close();
  }
}

/** What the first `render` of the song without `tracks` says. */
export const renderSettings = ({ song }: Pick<Made, "song">): Render =>
  song.renders.find((r) => !r.channels) ?? { name: "Main", format: "wav", sampleRate: song.sampleRate, bitDepth: song.bitDepth, normalize: "off", dither: "tpdf", ditherSeed: 0, deterministic: false, tailLimit: 10, tap: "post_fader" };
const detailOf = ({ format, bitDepth }: FileChoice) => (format === "opus" ? "Opus" : `${bitDepth}-bit ${FORMATS[format].name}`);
function checked<C extends FileChoice>(settings: C): C {
  const { format, bitDepth, sampleRate } = settings, { name, depths } = FORMATS[format];
  if (!depths.includes(bitDepth)) throw new Error(`${name} has ${depths.join(" or ")} bits here, not ${bitDepth}`);
  if (sampleRate < 8000 || sampleRate > 192000) throw new Error(`This player writes 8 to 192 kHz, not ${sampleRate / 1000} kHz`);
  return settings;
}
