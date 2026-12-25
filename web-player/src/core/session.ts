// The state of the page and everything it does with a song. It knows nothing of the screen: a listener gets the state.
import { ExportError, buildMidi, midiFilename } from "../../../engine/compiler/midi.ts";
import type { Diagnostic } from "../../../engine/compiler/index.ts";
import type { MessageKey } from "../i18n/ja.ts";
import { AudioOutput } from "./audio.ts";
import { FIRST_SONG } from "./first-song.ts";
import { Log } from "./log.ts";
import type { Audible, Playing, Sound } from "./player.ts";
import { type Compiler, type Made, type View, errorsOf, placeOf, viewOf } from "./song.ts";

/** Exactly one of these holds. All but `idle` and `playing` keep the page busy. */
export type Mode = "idle" | "loading" | "compiling" | "starting" | "playing" | "stopping" | "rendering" | "exporting";
/** A text of the screen, without its language. */
export interface Message { key: MessageKey; values?: Record<string, string | number> }
export interface Status extends Message { tone: "" | "ok" | "error" }
export interface PublishedSong { id: string; title: string; category: string; tempo?: number; file: string }

export interface State {
  mode: Mode;
  /** What the page is doing while it is busy. */
  doing: Message;
  /** The song has ended, and its reverb still sounds. */
  tail: boolean;
  status: Status;
  /** The text of the editor. */
  source: string;
  view: View | null;
  diagnostics: Diagnostic[];
  /** A failure that has no place in the song. */
  failure: string | null;
  /** Why this page cannot play, or null. */
  cannotPlay: string | null;
  /** The published songs, or null before they are there. */
  songs: PublishedSong[] | null;
  muted: ReadonlySet<string>;
  solo: ReadonlySet<string>;
}

/** What the session needs from the browser and the engine. */
export interface Services {
  compile: Compiler;
  player: {
    unsupported(): string | null;
    load(made: Made, context: AudioContext, audible: Audible): Promise<Playing>;
    render(made: Made, sampleRate: number, audible: Audible, onProgress: (share: number) => void): Promise<Sound>;
  };
  encodeWav(sound: Sound, bitDepth: 16 | 24, normalize: boolean): Uint8Array<ArrayBuffer>;
  encodeOpus(sound: Sound, options: { normalize: boolean; title: string }): Promise<Uint8Array<ArrayBuffer>>;
  createContext(): AudioContext;
  /** Reads a file of the published songs. */
  read(file: string): Promise<string>;
  save(bytes: Uint8Array<ArrayBuffer>, name: string, type: string): void;
  storage: Pick<Storage, "getItem" | "setItem">;
  /** Resolves when the screen has shown the state. */
  painted(): Promise<void>;
  /** Calls back once with the time of the next picture. */
  frame(callback: (now: number) => void): number;
  cancelFrame(id: number): void;
}

/** The only thing that the browser keeps of a song. */
export const SOURCE_KEY = "soraotoDSL.source";
/** Milliseconds: a pause in typing before the edit sounds, and between two pictures of the place and of the meters. */
const TYPING = 400, PLACE = 66, METERS = 100;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));
const toggled = (set: ReadonlySet<string>, name: string) => { const next = new Set(set); if (!next.delete(name)) next.add(name); return next; };

export class Session {
  readonly log = new Log();
  #services: Services;
  #audio: AudioOutput;
  #state: State;
  #listeners = new Set<(state: State) => void>();
  #places = new Set<(beat: number | null) => void>();
  #meters = new Set<(peaks: Record<string, number> | null) => void>();
  #made: Made | null = null;
  #song: (Playing & { source: string; context: AudioContext }) | null = null;
  #loads = 0;
  #plays = 0;
  #frame = 0;
  #typing: ReturnType<typeof setTimeout> | undefined;
  #applying = false;

  constructor(services: Services) {
    this.#services = services;
    this.#audio = new AudioOutput(() => services.createContext());
    this.#state = {
      mode: "idle", doing: { key: "doing.compiling" }, tail: false, status: { key: "status.ready", tone: "" },
      source: services.storage.getItem(SOURCE_KEY) || FIRST_SONG, view: null, diagnostics: [], failure: null, cannotPlay: null, songs: null, muted: new Set(), solo: new Set(),
    };
    this.log.context = () => { const time = this.#audio.context?.currentTime; return { audioTime: time === undefined ? null : +time.toFixed(6), load: this.#loads, play: this.#plays }; };
  }

  get state(): Readonly<State> { return this.#state; }
  listen(listener: (state: State) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  /** The heard beat while playing, and null at the end. It comes so often that it is not part of the state. */
  listenPlace(listener: (beat: number | null) => void) { this.#places.add(listener); return () => { this.#places.delete(listener); }; }
  /** The highest sample of each channel since the last call, and null at the end. */
  listenMeters(listener: (peaks: Record<string, number> | null) => void) { this.#meters.add(listener); return () => { this.#meters.delete(listener); }; }

  #set(change: Partial<State>) {
    this.#state = { ...this.#state, ...change };
    this.#listeners.forEach((f) => f(this.#state));
  }
  #say(tone: Status["tone"], key: MessageKey, values?: Message["values"]) { this.#set({ status: { tone, key, values } }); }
  /** Changes the mode before any wait, so that two actions never overlap, and lets the screen show it. */
  async #enter(mode: Mode, doing: MessageKey, values?: Message["values"]) {
    this.#set({ mode, doing: { key: doing, values } });
    await this.#services.painted();
  }
  get #title() { return this.#state.view?.title || "soraotoDSL"; }
  #audible = (track: string) => (this.#state.solo.size ? this.#state.solo.has(track) : !this.#state.muted.has(track));

  /** Compiles the kept song and gets the list of songs. */
  async start() {
    await Promise.all([this.compile().then(() => {
      const cannotPlay = this.#services.player.unsupported();
      this.#set({ cannotPlay });
      if (cannotPlay) console.error("soraotoDSL cannot play here", cannotPlay);
    }), this.refreshSongs()]);
  }

  async refreshSongs() {
    this.#say("", "status.loadingSongs");
    try {
      const songs: PublishedSong[] = JSON.parse(await this.#services.read("index.json")).songs ?? [];
      this.#set({ songs });
      this.#say("ok", "status.loadedSongs", { count: songs.length, categories: new Set(songs.map((s) => s.category)).size });
    } catch (e) {
      this.#set({ songs: [] });
      this.#say("error", "status.songsFailed", { message: messageOf(e) });
    }
  }

  async loadPublished(id: string) {
    const song = this.#state.songs?.find((s) => s.id === id);
    if (this.#state.mode !== "idle" || !song) return;
    this.#loads++;
    this.log.add("load.request", { song: song.id, title: song.title });
    this.#say("", "status.loading", { title: song.title });
    const shown = this.#enter("loading", "doing.loading");
    try {
      await this.#release();
      await shown;
      const source = await this.#services.read(song.file);
      if (/^\s*<(?:!doctype\s+)?html\b/i.test(source)) throw new Error(`${song.file} is a page, not a song`);
      this.#set({ source });
      await this.#enter("compiling", "doing.compiling");
      if (!errorsOf(await this.#compileNow()).length) this.#say("ok", "status.loaded", { title: song.title });
    } catch (e) { this.#say("error", "status.loadFailed", { message: messageOf(e) }); }
    finally { this.#set({ mode: "idle" }); }
  }

  /** The user has changed the text. */
  edit(source: string) {
    if (source === this.#state.source) return;
    this.#set({ source });
    if (this.#state.mode === "idle") this.#say("", "status.edited");
    else if (this.#state.mode === "playing") { clearTimeout(this.#typing); this.#typing = setTimeout(() => this.#apply(), TYPING); }
  }

  /** The Compile button: also lets a playing song go on with the edit at once. */
  async compile() {
    if (this.#state.mode === "playing") return this.#apply();
    if (this.#state.mode !== "idle") return;
    this.#say("", "status.compiling");
    await this.#enter("compiling", "doing.compiling");
    try { await this.#compileNow(); }
    catch (e) { this.#say("error", "status.compileFailed", { message: messageOf(e) }); }
    finally { this.#set({ mode: "idle" }); }
  }

  /** The keyboard shortcut of the editor. */
  playOrApply() { return this.#state.mode === "idle" ? this.play() : this.#apply(); }

  #keep(source: string) {
    // A full or forbidden storage loses the copy, not the song on the screen.
    try { this.#services.storage.setItem(SOURCE_KEY, source); } catch (e) { this.log.add("keep.failed", { message: messageOf(e) }); }
  }
  async #compileNow() {
    const { source } = this.#state;
    this.#keep(source);
    const made = await this.#services.compile(source);
    this.#show(made);
    return made;
  }
  #show(made: Made) {
    const view = viewOf(made), errors = errorsOf(made).length, warnings = made.diagnostics.length - errors;
    this.#made = made;
    this.#set({ view, diagnostics: made.diagnostics, failure: null });
    if (errors) this.#say("error", "status.mistakes", { errors, warnings });
    else this.#say("ok", warnings ? "status.compiledWarnings" : "status.compiled", { events: view.tracks.reduce((n, t) => n + t.events.length, 0), tracks: view.tracks.length, sections: view.sections.length, warnings });
  }

  /** Ends the threads of the loaded song. The AudioContext stays open for the next one. */
  async #release() {
    const song = this.#song;
    this.#song = null;
    if (song) this.log.add("song.release", { problems: await song.dispose() });
  }

  /** Must be called from within a click or key press, without a wait before. */
  async play() {
    if (this.#state.mode !== "idle" || this.#state.cannotPlay !== null) return;
    const { context, resumed } = this.#audio.unlock();
    this.#plays++;
    this.log.add("play.request", { engine: typeof __ENGINE_ID__ === "undefined" ? null : __ENGINE_ID__ });
    const failed = (key: MessageKey, e: unknown) => { this.#audio.rest(); this.#say("error", key, { message: messageOf(e) }); this.#set({ mode: "idle" }); };

    this.#say("", "status.compiling");
    await this.#enter("compiling", "doing.compilingToPlay");
    let made: Made;
    try { made = await this.#compileNow(); }
    catch (e) { return failed("status.compileFailed", e); }
    if (errorsOf(made).length) { this.#audio.rest(); this.#set({ mode: "idle" }); return; }

    this.#say("", "status.preparing");
    await this.#enter("starting", "doing.preparing");
    try {
      await resumed;
      if (context.state !== "running") await context.resume();
    } catch (e) { return failed("status.blocked", e); }

    try {
      const { source } = this.#state;
      // An unchanged song keeps its engine.
      if (this.#song && (this.#song.source !== source || this.#song.context !== context)) await this.#release();
      this.#song ??= Object.assign(await this.#services.player.load(made, context, this.#audible), { source, context });
      // WebKit may have suspended the context while the song was loading.
      if (context.state !== "running") await context.resume();
      if ((context.state as string) !== "running") throw new Error(`AudioContext is ${context.state}`);
      await this.#song.play(0);
    } catch (e) {
      console.error(e);
      await this.#release().catch(() => {});
      return failed("status.playFailed", e);
    }
    this.log.add("play.start", { sampleRate: context.sampleRate, baseLatency: context.baseLatency, outputLatency: context.outputLatency });
    this.#set({ mode: "playing", tail: false });
    this.#say("ok", "status.playing", { title: this.#title });
    this.#watch(this.#song);
  }

  /** Follows the playing song, once per picture. */
  #watch(song: Playing) {
    let { underruns, faults } = song.status(), place = -Infinity, meters = -Infinity;
    const tick = (now: number) => {
      if (this.#state.mode !== "playing") return;
      const s = song.status();
      if (now - place >= PLACE) { place = now; this.#places.forEach((f) => f(s.beat)); }
      if (now - meters >= METERS) {
        meters = now;
        const peaks = song.meters();
        for (const [id, peak] of Object.entries(peaks)) if (peak > 1) this.log.add("meter.CLIP", { id, peak });
        this.#meters.forEach((f) => f(peaks));
      }
      if (s.underruns > underruns) { underruns = s.underruns; this.log.add("audio.underrun", { total: underruns }); }
      if (s.faults > faults) { faults = s.faults; this.log.add("plugin.fault", { plugin: s.faulty, total: faults }); this.#say("error", "status.pluginFailed", { plugin: s.faulty ?? "" }); }
      if (s.broken) { void this.#release().catch(() => {}).then(() => this.#end("error", "status.engineStopped", { plugin: s.faulty ?? "?" })); return; }
      if (s.tail !== this.#state.tail) this.#set({ tail: s.tail });
      if (s.finished) { void this.#end("ok", "status.finished"); return; }
      this.#frame = this.#services.frame(tick);
    };
    tick(performance.now());
  }

  stop() { return this.#state.mode === "playing" ? this.#end("ok", "status.stopped") : Promise.resolve(); }
  async #end(tone: Status["tone"], key: MessageKey, values?: Message["values"]) {
    clearTimeout(this.#typing);
    this.#set({ mode: "stopping", doing: { key: "doing.stopping" } });
    this.#services.cancelFrame(this.#frame);
    try { await this.#song?.stop(); }
    catch (e) {
      // The engine no longer answers. The next Play starts a new one.
      this.log.add("stop.failed", { message: messageOf(e) });
      await this.#release().catch(() => {});
    }
    this.#audio.rest();
    this.#places.forEach((f) => f(null));
    this.#meters.forEach((f) => f(null));
    this.#set({ mode: "idle", tail: false });
    this.#say(tone, key, values);
  }

  /** Moves the playing song to a beat. */
  async seek(beat: number) {
    if (this.#state.mode !== "playing" || !this.#state.view || !this.#song || beat < 0 || beat >= this.#state.view.length) return;
    this.log.add("seek", { beat: +beat.toFixed(3) });
    try { await this.#song.play(beat); }
    catch (e) { await this.#end("error", "status.seekFailed", { message: messageOf(e) }); }
  }

  toggleMute(track: string) { this.#set({ muted: toggled(this.#state.muted, track) }); this.#song?.mix(); }
  toggleSolo(track: string) { this.#set({ solo: toggled(this.#state.solo, track) }); this.#song?.mix(); }

  /** Lets the playing song go on with what the editor holds. What has an error is silent, and the rest plays on. */
  async #apply() {
    clearTimeout(this.#typing);
    this.#typing = undefined;
    // The edit that is being applied looks at the editor again when it is done.
    if (this.#state.mode !== "playing" || this.#applying || !this.#song) return;
    const song = this.#song, { source } = this.#state;
    this.#keep(source);
    this.#applying = true;
    try {
      if (source === song.source) {
        this.#show(this.#made!);
        if (!errorsOf(this.#made!).length) this.#say("ok", "status.playing", { title: this.#title });
        return;
      }
      const started = performance.now(), made = await this.#services.compile(source), errors = errorsOf(made).length;
      // A mistake that leaves nothing to play would end the song.
      if (errors && !made.plan.length) {
        this.#set({ diagnostics: made.diagnostics, failure: null });
        this.#say("error", "status.keepsLast", { errors });
        return;
      }
      await song.update(made);
      song.source = source;
      this.log.add("edit.apply", { ms: Math.round(performance.now() - started), errors });
      if (this.#song !== song) return;
      this.#show(made);
      if (this.#state.mode === "playing") this.#say(errors ? "error" : "ok", errors ? "status.restPlays" : "status.applied", { errors, title: this.#title });
    } catch (e) {
      this.log.add("edit.failed", { message: messageOf(e) });
      this.#set({ failure: messageOf(e) });
      if (this.#state.mode === "playing") this.#say("error", "status.notApplied");
    } finally {
      this.#applying = false;
      if (this.#state.mode === "playing" && this.#state.source !== source && !this.#typing) void this.#apply();
    }
  }

  async exportMidi(garageBand = false) {
    if (this.#state.mode !== "idle") return;
    await this.#enter("exporting", garageBand ? "doing.garageBand" : "doing.midi");
    try {
      const made = await this.#compileNow();
      if (errorsOf(made).length) return;
      const name = midiFilename(this.#title, garageBand);
      this.#services.save(buildMidi(made.song, { garageBand }), name, "audio/midi");
      this.#say("ok", "status.exported", { name });
    } catch (e) {
      if (e instanceof ExportError) {
        const { source } = this.#state, messages = e.message.split("\n");
        this.#set({ diagnostics: e.at.map(({ file, from, to }, i) => ({ code: "export", severity: "error", message: messages[i], file, from, to, ...placeOf(source, from) })) });
      }
      this.#say("error", "status.exportFailed", { message: messageOf(e) });
    } finally { this.#set({ mode: "idle" }); }
  }

  async render(format: "wav" | "opus") {
    if (this.#state.mode !== "idle" || this.#state.cannotPlay !== null) return;
    const opus = format === "opus";
    await this.#enter("rendering", "doing.compilingToRender");
    try {
      const made = await this.#compileNow();
      if (errorsOf(made).length) return;
      const settings = renderSettings(made), sampleRate = opus ? 48000 : settings.sampleRate, detail = opus ? "Opus" : `${settings.bitDepth}-bit WAV`;
      this.#say("", "status.rendering", { rate: sampleRate, detail });
      this.#set({ doing: { key: "doing.rendering", values: { detail, percent: 0 } } });
      // The loaded song would share the processor with the rendering.
      await this.#release();
      const sound = await this.#services.player.render(made, sampleRate, this.#audible, (share) => {
        const percent = Math.min(100, Math.round(share * 100));
        if (percent !== this.#state.doing.values?.percent) this.#set({ doing: { key: "doing.rendering", values: { detail, percent } } });
      });
      const { normalize } = settings, title = this.#title;
      const bytes = opus ? await this.#services.encodeOpus(sound, { normalize, title }) : this.#services.encodeWav(sound, settings.bitDepth, normalize);
      const name = `${title.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, "-")}-${settings.name}.${format}`;
      this.#services.save(bytes, name, opus ? "audio/ogg" : "audio/wav");
      this.#say("ok", "status.rendered", { name, size: (bytes.byteLength / 1024 / 1024).toFixed(1) });
    } catch (e) {
      console.error(e);
      this.#say("error", "status.renderFailed", { message: messageOf(e) });
    } finally { this.#set({ mode: "idle" }); }
  }

  /** The page goes away. */
  close() {
    this.#services.cancelFrame(this.#frame);
    void this.#release().catch(() => {});
    this.#audio.close();
  }
}

/** What this player can write of the first `render` of a song. */
export function renderSettings({ song }: Pick<Made, "song">): { name: string; sampleRate: number; bitDepth: 16 | 24; normalize: boolean } {
  const { name, sampleRate, bitDepth, normalize, channels } = song.renders[0] ?? { name: "Main", sampleRate: song.sampleRate, bitDepth: song.bitDepth, normalize: false };
  if (channels) throw new Error(`render ${name} asks for single tracks, which this player cannot write`);
  if (bitDepth !== 16 && bitDepth !== 24) throw new Error(`This player writes 16 or 24 bits, not ${bitDepth}`);
  if (sampleRate < 8000 || sampleRate > 192000) throw new Error(`This player writes 8 to 192 kHz, not ${sampleRate / 1000} kHz`);
  return { name, sampleRate, bitDepth, normalize };
}
