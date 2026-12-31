// Lets a part of one track be heard without the rest of the song: some clips of an audio track, over and over if wanted.
import { buildPlan } from "../../../engine/compiler/plan.ts";
import { type Ratio } from "../../../engine/compiler/ratio.ts";
import type { CatalogEntry } from "../../../engine/compiler/index.ts";
import type { Channel, Clip, Comp } from "../../../engine/compiler/song.ts";
import type { Audible, Playing } from "./player.ts";
import type { Made } from "./song.ts";

/** What is heard: some clips of a track, or takes, between two places of the song. */
export interface Part { track: string; clips: ReadonlySet<Clip>; comp?: Comp; from: Ratio; to: Ratio; again: boolean }

/** The song with nothing in it but these clips, and what their sound goes through. */
export function onlyClips(made: Made, { track, clips, comp, to }: Pick<Part, "track" | "clips" | "comp" | "to">, entries: Iterable<CatalogEntry>): Made {
  const { song } = made, way = new Set([track]);
  for (const name of way) { const c = song.channels.find((x) => x.name === name); if (c?.to) way.add(c.to); c?.sends.forEach((s) => way.add(s.to)); }
  // The others stay as empty channels, so that every name still means something. What another track does to this one is not heard.
  const channels = song.channels.map((c): Channel => (way.has(c.name) ? { ...c, mute: false, sound: undefined, ducks: [], automation: c.automation.filter((a) => a.target.kind !== "mute"), modulation: c.modulation.filter((m) => m.lfo && m.target.kind !== "sound") } : { ...c, sound: undefined, effects: [], ducks: [], sends: [], automation: [], modulation: [] }));
  const cut = (c: Clip): Clip => { const most = to.minus(c.start); return !c.length || c.length.compare(most) > 0 ? { ...c, length: most } : c; };
  const only = { ...song, channels, tracks: song.tracks.filter((t) => t.name === track).map((t) => ({ ...t, events: [], controls: [], clips: t.clips.filter((c) => clips.has(c) && c.start.compare(to) < 0).map(cut), comps: comp ? [{ ...comp, rows: [...comp.rows.filter((r) => r.at.compare(to) < 0), { at: to, take: null, source: comp.sources[0] }] }] : [] })) };
  const { problems: _, ...built } = buildPlan(only, [...entries, ...made.plugins?.values() ?? []]);
  return { ...made, ...built, song: only, diagnostics: [] };
}

export interface AlonePorts {
  /** Gives the output to this, as `Session.beside` does. */
  beside(ended: () => void): Promise<{ context: AudioContext; end(): void } | null>;
  load(made: Made, context: AudioContext, audible: Audible): Promise<Playing>;
  entries(): Promise<Iterable<CatalogEntry>>;
  failed(e: unknown): void;
  log(event: string, values: Record<string, unknown>): void;
}
/** Why it is over: someone stopped it, it played to its end, the clips are gone, something else took the output, or it broke. */
export type End = "asked" | "finished" | "gone" | "taken" | "failed";
/** Milliseconds between two looks at the place. */
const LOOK = 33;

/** What sounds. The timer begins with the sound. */
interface Now { song: Playing; end(): void; part: Part; made: Made; timer?: ReturnType<typeof setInterval> }

export class Alone {
  #ports: AlonePorts;
  #now: Now | null = null;
  #turn = 0; #on = false;
  #listeners = new Set<(beat: number | null) => void>();
  constructor(ports: AlonePorts) { this.#ports = ports; }
  /** Whether something is heard, or about to be. */
  get on() { return this.#on; }
  /** Hears the beat of the song that sounds, and null when it is over. */
  listen(listener: (beat: number | null) => void) { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
  #tell(beat: number | null) { this.#listeners.forEach((f) => f(beat)); }
  #beats({ made }: { made: Made }, part: Part) { return { from: part.from.minus(made.song.start).value, to: part.to.minus(made.song.start).value }; }

  /** Must be called from within a click or key press. */
  async play(made: Made, part: Part) {
    this.stop("asked");
    const turn = ++this.#turn, late = () => turn !== this.#turn;
    this.#on = true;
    this.#tell(this.#beats({ made }, part).from);
    const got = await this.#ports.beside(() => { if (!late()) this.#over("taken"); });
    if (!got || late()) { got?.end(); if (!late()) this.#over("taken"); return; }
    try {
      const only = onlyClips(made, part, await this.#ports.entries()), song = await this.#ports.load(only, got.context, () => true);
      if (late()) { got.end(); await song.dispose(); return; }
      const now: Now = this.#now = { song, end: got.end, part, made: only }, { from, to } = this.#beats(now, part);
      await song.play(from, part.again ? { from, to } : null);
      this.#ports.log("listen.start", { from, to, again: part.again, sampleRate: got.context.sampleRate, outputLatency: got.context.outputLatency });
      // The state of the engine means nothing before it plays.
      if (!late()) now.timer = setInterval(() => this.#look(), LOOK);
    } catch (e) { if (!late()) { this.stop("failed"); this.#ports.failed(e); } got.end(); }
  }
  #look() {
    const now = this.#now;
    if (!now) return;
    const { beat, finished } = now.song.status(), { from, to } = this.#beats(now, now.part);
    if (finished || (!now.part.again && beat >= to)) { this.#ports.log("listen.end", { beat, finished }); this.stop("finished"); return; }
    this.#tell(Math.max(from, Math.min(to, beat)));
  }
  /** Takes over an edit while it sounds. */
  async change(made: Made, part: Part) {
    const now = this.#now;
    if (!now) return;
    try {
      const only = onlyClips(made, part, await this.#ports.entries()), was = this.#beats(now, now.part), next = this.#beats({ made }, part), beat = now.song.status().beat;
      await now.song.update(only);
      if (this.#now !== now) return;
      [now.part, now.made] = [part, only];
      if (part.again && (was.from !== next.from || was.to !== next.to)) await now.song.play(beat >= next.from && beat < next.to ? beat : next.from, next);
    } catch (e) { if (this.#now === now) { this.stop("failed"); this.#ports.failed(e); } }
  }
  stop(why: End = "asked") { const now = this.#now; this.#over(why); now?.end(); }
  #over(why: End) {
    this.#turn++;
    const now = this.#now;
    this.#now = null;
    if (now) { clearInterval(now.timer); void now.song.stop().catch(() => {}).then(() => now.song.dispose()).catch(() => []); }
    if (this.#on) { this.#ports.log("listen.stop", { why }); this.#on = false; this.#tell(null); }
  }
}
