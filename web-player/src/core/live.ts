// Notes that the user plays on an instrument that makes its sound at once (spec §71.7). A song without notes plays meanwhile, so that they go through the effects of their track.
import type { LiveNotes, Out, Voicing } from "../../../engine/host/live.ts";
import type { Source } from "../../../engine/host/types.ts";
import { type Made, errorsOf } from "./song.ts";

/** A song whose instrument sounds as `pour` says. */
export interface LiveSong extends Out {
  /** What its instrument needs. */
  readonly voice: Pick<Source, "params" | "state" | "files">;
  /** Seconds that its effects may sound on. */
  readonly tail: number;
  connect(context: AudioContext): Promise<void>;
  play(): Promise<void>;
  stop(): Promise<void>;
  /** Computes further ahead where that is needed. */
  steady(): void;
  update(made: Made): Promise<void>;
  dispose(): Promise<unknown>;
}
/** Hears about the notes of one instrument. */
export interface LiveEars { failed(reason: string): void; idle(): void }
export interface LivePorts {
  compile(source: string): Promise<Made>;
  load(made: Made, sampleRate: number): Promise<LiveSong>;
  /** Null for an instrument that makes its sound in another way. */
  notes(module: string, voicing: Voicing, sampleRate: number, ears: LiveEars): Promise<LiveNotes | null>;
  unlock(): Promise<AudioContext>;
  rest(): void;
  sampleRate(): number;
  /** Nothing else needs the output. */
  free(): boolean;
  log(what: string, values?: Record<string, unknown>): void;
}
interface Now { source: string; module: string; rate: number; song: LiveSong; notes: LiveNotes; context: AudioContext | null; playing: boolean; ending?: ReturnType<typeof setTimeout> }

/** Milliseconds without a note after which the instrument is let go of. */
const UNUSED = 60_000;
/** The instrument of a song from `liveTrial`. */
const instrumentOf = (made: Made) => made.sources[made.plan.tracks[0]?.instrument ?? -1];
const voicingOf = ({ voice: { params = {}, state, files = [] } }: LiveSong): Voicing => {
  const own = files.map(({ slot, name, size, sha256 }) => ({ slot: slot!, name, size, sha256 }));
  return { id: JSON.stringify([own, state && Array.from(state, (b) => String.fromCharCode(b)).join("")]), params, state, files: own };
};

/** One instrument at a time. */
export class LivePlayer {
  #ports: LivePorts; #now: Now | null = null; #turn: Promise<unknown> = Promise.resolve(); #unused?: ReturnType<typeof setTimeout>; #ends = 0; #releases = 0;
  /** Songs whose instruments make their sound in another way. */
  #others = new Set<string>();
  constructor(ports: LivePorts) { this.#ports = ports; }

  /** One after the other. Null when the instrument cannot do it, or something ended all of it meanwhile. */
  #ready(source: string, rate: number): Promise<Now | null> {
    const ends = this.#ends, late = () => ends !== this.#ends, next = this.#turn.catch(() => {}).then(async () => {
      if (late() || this.#others.has(source)) return null;
      const was = this.#now;
      if (was?.source === source && was.rate === rate) return was;
      const made = await this.#ports.compile(source), instrument = instrumentOf(made);
      if (late()) return null;
      if (!instrument || errorsOf(made).length) { this.#others.add(source); return null; }
      if (was && was.module === instrument.module && was.rate === rate) {
        await was.song.update(made);
        was.notes.voicing = voicingOf(was.song);
        was.source = source;
        return was;
      }
      const song = await this.#ports.load(made, rate);
      let notes: LiveNotes | null = null;
      try {
        const now = { source, module: instrument.module, rate, song, context: null, playing: false } as Omit<Now, "notes"> as Now;
        notes = late() ? null : await this.#ports.notes(instrument.module, voicingOf(song), rate, { failed: (reason) => this.#ports.log("live.failed", { reason }), idle: () => this.#fade(now) });
        if (!notes || late()) { if (!late()) this.#others.add(source); notes?.end(); void song.dispose(); return null; }
        now.notes = notes;
        if (was) this.#drop(was);
        return this.#now = now;
      } catch (e) { void song.dispose(); throw e; }
    });
    this.#turn = next;
    return next;
  }
  /** Gets everything ready for the first note. Nothing sounds, and what is wrong shows with the first note. */
  async prepare(source: string) {
    if (!this.#ports.free()) return;
    try { const now = await this.#ready(source, this.#ports.sampleRate()); this.#rest(); if (now) await now.notes.prepare(); }
    catch (e) { this.#ports.log("live.prepare", { reason: (e as Error).message }); }
  }
  /**
   * Lets a note sound until the answer is called. Must be called from within a click or key press.
   * `otherwise` lets it be heard when the instrument makes its sound in another way.
   * With `seconds` the note also ends by itself, that long after the instrument was ready for it.
   */
  press(source: string, pitch: number, strength: number, otherwise: () => void, seconds?: number): () => void {
    const ends = this.#ends, releases = this.#releases, late = () => ends !== this.#ends || !this.#ports.free(), opening = this.#ports.unlock();
    opening.catch(() => {});
    let up = false, release = () => { up = true; };
    void (async () => {
      const context = await opening, now = await this.#ready(source, context.sampleRate);
      if (late()) return;
      if (!now) { otherwise(); return; }
      this.#rest();
      // An instrument that takes long to load would use up the time of the note.
      if (seconds !== undefined) { await now.notes.prepare(); if (late()) return; }
      if (now.context !== context) { now.playing = false; await now.song.connect(context); now.context = context; }
      clearTimeout(now.ending);
      if (!now.playing) { now.playing = true; await now.song.play(); }
      if (late()) return;
      const id = now.notes.press(now.song, pitch, strength);
      release = () => now.notes.release(id);
      if (up || releases !== this.#releases) release(); else if (seconds !== undefined) setTimeout(release, seconds * 1000);
    })().catch((e) => { this.#ports.log("live.failed", { reason: (e as Error).message }); });
    return () => release();
  }
  /** The effects sound on after the last note. */
  #fade(now: Now) {
    this.#ports.log("live.end", { delay: now.notes.delay === null ? null : Math.round(now.notes.delay) });
    clearTimeout(now.ending);
    now.ending = setTimeout(() => { if (now.notes.busy) return; now.playing = false; void now.song.stop().catch(() => {}); if (this.#ports.free()) this.#ports.rest(); }, now.song.tail * 1000);
  }
  #rest() { clearTimeout(this.#unused); this.#unused = setTimeout(() => { if (this.#now?.notes.busy) this.#rest(); else this.end(); }, UNUSED); }
  /** Ends the notes, whose sound dies away. */
  release() { this.#releases++; this.#now?.notes.releaseAll(); }
  #drop(now: Now) { clearTimeout(now.ending); now.notes.end(); void now.song.dispose().catch(() => {}); }
  /** Ends all of it, also what sounds. */
  end() {
    this.#ends++;
    clearTimeout(this.#unused);
    this.#others.clear();
    const now = this.#now;
    this.#now = null;
    if (now) this.#drop(now);
  }
}
