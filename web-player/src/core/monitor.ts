// The sound of the window that an instrument of the sound server opens by itself (spec §71.8). It comes from the server without being asked for,
// and only while there is something to hear. A song without notes plays meanwhile, so that it goes through the effects of its track.
import type { WindowSound } from "../../../engine/host/remote.ts";
import { Resampler } from "../../../engine/host/sound.ts";
import type { LivePorts, LiveSong } from "./live.ts";
import { type Made, errorsOf } from "./song.ts";

export type MonitorPorts = Pick<LivePorts, "compile" | "load" | "unlock" | "rest" | "free" | "log">;
/** A song that is there, and the text that it was made from. */
interface Now { source: string; song: LiveSong; rate: number; context: AudioContext }
/** Sound that follows without a break: the next sample that should come, and where it goes. */
interface Row { next: number; rate: number; channels: number; at: number; from?: Resampler[] }

/** Seconds of sound that lie ready at first and at most, how they grow, and what may lie ready beyond them before some is left out. */
const FIRST = 0.02, MOST = 0.2, STEP = 0.02, BEYOND = 0.15;
/** Seconds: a pause that belongs to the sound, what may wait for the song, and how long the song goes on without any sound. */
const PAUSE = 0.5, WAITS = 0.5, LINGER = 30;
/** Milliseconds between two looks at the song of the user, and until another try after a failure. */
const LOOKS = 500, AGAIN = 2000;

export class Monitor {
  #ports: MonitorPorts; #now: Now | null = null; #starting: Promise<void> | null = null; #row: Row | null = null;
  /** Sound that came before the song could play it. */
  #waiting: WindowSound[] = []; #cushion = FIRST; #turn = 0; #looked = -Infinity; #refused = -Infinity; #updating = false; #linger?: ReturnType<typeof setTimeout>;
  constructor(ports: MonitorPorts) { this.#ports = ports; }

  /** Gets the song and the output ready, as the window probably opens now. Must be called from within a click or key press. */
  attend(source: string) { if (this.#ports.free() && !this.#now && !this.#starting) { this.#start(source); this.#stay(); } }

  /** Sound that has come. `source` gives the song from `liveTrial`. Nothing is kept for later while something else needs the output. */
  hear(source: () => string | null, sound: WindowSound) {
    if (!this.#ports.free()) return;
    // The output of the page can take another context.
    if (this.#now?.context.state === "closed") this.end();
    if (this.#now) { this.#stay(); this.#look(source); this.#pour(this.#now, sound); return; }
    if (!this.#starting) {
      if (performance.now() - this.#refused < AGAIN) return;
      const text = source();
      if (text === null) return;
      this.#start(text);
    }
    this.#waiting.push(sound);
    for (let s = this.#waiting.reduce((n, w) => n + lasts(w), 0); s > WAITS;) s -= lasts(this.#waiting.shift()!);
    this.#stay();
  }
  #start(source: string) {
    const turn = this.#turn, late = () => turn !== this.#turn, opening = this.#ports.unlock();
    opening.catch(() => {});
    const starting = this.#starting = (async () => {
      const context = await opening, made = await this.#ports.compile(source);
      if (late()) return;
      if (!playable(made)) throw new Error("the track has an error");
      const song = await this.#ports.load(made, context.sampleRate);
      try {
        if (!late()) await song.connect(context);
        if (!late()) await song.play();
      } catch (e) { void song.dispose().catch(() => {}); throw e; }
      if (late()) { void song.dispose().catch(() => {}); return; }
      const now = this.#now = { source, song, rate: context.sampleRate, context };
      for (const s of this.#waiting.splice(0)) this.#pour(now, s);
    })().catch((e) => {
      if (late()) return;
      this.#refused = performance.now();
      this.#waiting = [];
      this.#ports.log("monitor.failed", { reason: (e as Error).message });
    }).finally(() => { if (this.#starting === starting) this.#starting = null; });
  }
  /** The user may change the effects and the level while it sounds. */
  #look(source: () => string | null) {
    const now = this.#now!, time = performance.now();
    if (this.#updating || time - this.#looked < LOOKS) return;
    this.#looked = time;
    const text = source();
    if (text === null || text === now.source) return;
    now.source = text;
    this.#updating = true;
    void this.#ports.compile(text).then(async (made) => { if (this.#now === now && playable(made)) await now.song.update(made); })
      .catch((e) => { if (this.#now === now) this.#ports.log("monitor.failed", { reason: (e as Error).message }); }).finally(() => { this.#updating = false; });
  }
  #pour({ song, rate }: Now, s: WindowSound) {
    const n = s.audio[0].length, { edge } = song, ready = edge + Math.round(this.#cushion * rate);
    let row = this.#row;
    const pause = row && row.rate === s.rate && row.channels === s.audio.length ? (s.at - row.next) / s.rate : -1;
    if (!row || pause < 0 || pause >= PAUSE) row = this.#row = { next: s.at, rate: s.rate, channels: s.audio.length, at: ready };
    else if (pause > 0) { row.at += Math.round(pause * rate); row.from = undefined; }
    row.next = s.at + n;
    // The clock of the server goes a little faster, or much came at once. Without this, everything after it would stay late.
    if (row.at > ready + BEYOND * rate) return;
    if (row.at < edge) { this.#cushion = Math.min(MOST, this.#cushion + STEP); row.at = edge + Math.round(this.#cushion * rate); }
    let { audio } = s;
    if (s.rate !== rate) { row.from ??= audio.map(() => new Resampler(s.rate, rate)); audio = audio.map((c, i) => row.from![i].take(c)); }
    if (!audio[0].length) return;
    song.pour(row.at, audio);
    row.at += audio[0].length;
  }
  #stay() {
    clearTimeout(this.#linger);
    this.#linger = setTimeout(() => { this.end(); if (this.#ports.free()) this.#ports.rest(); }, Math.max(LINGER, this.#now?.song.tail ?? 0) * 1000);
    (this.#linger as any).unref?.();
  }
  /** Ends what sounds. What comes later begins anew. */
  end() {
    this.#turn++;
    clearTimeout(this.#linger);
    const now = this.#now;
    [this.#now, this.#starting, this.#row, this.#waiting, this.#cushion, this.#refused] = [null, null, null, [], FIRST, -Infinity];
    if (now) void now.song.dispose().catch(() => {});
  }
}
const lasts = (s: WindowSound) => s.audio[0].length / s.rate;
const playable = (made: Made) => !errorsOf(made).length && made.plan.tracks[0]?.instrument !== undefined;
