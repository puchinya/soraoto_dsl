// The engine: loads songs for playing and renders them to audio data.
import { type Source, createEngine, unsupported } from "../../../engine/host/engine.ts";
import sinkUrl from "../../../engine/host/sink.ts?worker&url";
import workerUrl from "../../../engine/host/worker.ts?worker&url";
import { filesOf } from "../../../engine/ui/archive.ts";
import { outOf } from "./audio.ts";
import { type Levels, type LoudnessMeter, loudnessMeter } from "./loudness.ts";
import { fetchModule } from "./modules.ts";
import { resourcesOf } from "./plugin/packages.ts";
import type { Made } from "./song.ts";

export { unsupported };
/** Tells whether a track is heard. */
export type Audible = (track: string) => boolean;
/** The part of an AudioBuffer that the exports read. */
export type Sound = Pick<AudioBuffer, "sampleRate" | "length" | "numberOfChannels" | "getChannelData">;

const BUNDLED = new URL("wasm/", document.baseURI).href, engines = new Map<number, ReturnType<typeof createEngine>>();

function engineAt(sampleRate: number) {
  let starting = engines.get(sampleRate);
  if (!starting) {
    starting = Promise.all(["engine", "relay"].map((n) => fetchModule(`wasm/${n}.wasm`))).then(([engine, relay]) => createEngine({ engine, relay, sampleRate, workerUrl: new URL(workerUrl, document.baseURI), sinkUrl: new URL(sinkUrl, document.baseURI) }));
    engines.set(sampleRate, starting);
    starting.catch(() => engines.delete(sampleRate));
  }
  return starting;
}

/** Seconds that reverbs, delays and releases may sound after the last beat. */
function tailOf({ song }: Made) {
  let tail = 1.9;
  for (const { name, values } of song.channels.flatMap((c) => c.effects)) {
    if (/delay/i.test(name)) tail = Math.max(tail, 2.8);
    if (/reverb/i.test(name)) tail = Math.max(tail, (Number(values.decay) || 2.2) * 1.6 + 0.5);
  }
  return tail;
}

/** The file of a plugin that is not inside the engine. */
export const pathOf = (module: string) => (module.endsWith(".wasm") ? module : `wasm/plugins/dsp/${module}/plugin.wasm`);
/** Where the player gets the files of a song, and whom it tells that one is missing. The page sets them. */
export const files = { body: async (_sha256: string): Promise<Blob | undefined> => undefined, missing(_plugin: string, _names: string[]) {} };
/** The state and the files of a plugin. Without all of its files it sounds as without a state (spec §70.6). */
async function keptOf({ id, state, files: names }: Made["sources"][number]): Promise<Pick<Source, "state" | "files">> {
  const list = await Promise.all(Object.entries(names ?? {}).map(async ([name, sha256]) => ({ name, sha256, body: await files.body(sha256) }))), gone = list.filter((f) => !f.body).map((f) => f.name);
  if (gone.length) { files.missing(id, gone); return {}; }
  return { ...(state && { state }), ...(list.length && { files: list.map(({ name, sha256, body }) => ({ name, sha256, size: body!.size, load: async () => new Uint8Array(await body!.arrayBuffer()) })) }) };
}

/** The plugins of a plan with their modules. The catalog names the instruments of the player, and a song its own files. */
const sourcesOf = (made: Made) => Promise.all(made.sources.map(async (source): Promise<Source> => {
  const { files: _, state: __, ...plain } = source;
  if (source.module.startsWith("builtin:")) return plain;
  const path = pathOf(source.module);
  // Plugins of the player share the memory of the engine. Others could damage it.
  const module = await fetchModule(path), reads = WebAssembly.Module.imports(module).some((i) => i.name === "asset_open");
  return { ...plain, ...await keptOf(source), ...(reads && { resources: async () => resourcesOf(await filesOf(module)) }), module, memory: new URL(path, document.baseURI).href.startsWith(BUNDLED) ? "shared" : "isolated" };
}));

async function open(made: Made, sampleRate: number, mode: "realtime" | "offline") {
  const reason = unsupported();
  if (reason) throw new Error(`This page cannot play: ${reason}`);
  const [engine, sources] = await Promise.all([engineAt(sampleRate), sourcesOf(made)]);
  return { song: await engine.load(made.plan, sources, { mode }), tail: Math.ceil(tailOf(made) * sampleRate) };
}

/** A compiled song that plays through `context`. */
export async function load(made: Made, context: AudioContext, audible: Audible) {
  const opened = await open(made, context.sampleRate, "realtime"), { song } = opened;
  let { tail } = opened;
  let meter: LoudnessMeter | undefined, node: AudioWorkletNode;
  try { (node = await song.connect(context)).connect(outOf(context)); }
  catch (e) { await song.dispose(); throw e; }
  const mix = () => song.setAudible(made.tracks.map(audible));
  let mixing: ReturnType<typeof setTimeout> | undefined;
  mix();
  return {
    /** Plays from a beat, also while already playing. With a loop it goes on until it is stopped. With `from` it waits for that time of the context. */
    play(beat = 0, loop: { from: number; to: number } | null = null, from = 0) {
      const at = song.sampleAt(beat);
      return loop ? song.play({ at, loop: [song.sampleAt(loop.from), song.sampleAt(loop.to)], from }) : song.play({ at, frames: song.length + tail - at, from });
    },
    /** The beat that leaves the engine now. */
    beat: () => song.beatAt(song.status().position),
    /** The time of the context when a beat that comes soon leaves the engine. */
    timeOf: (beat: number) => context.currentTime + (song.sampleAt(beat) - song.status().position) / context.sampleRate,
    /** Measures what is played from now on. */
    async measure(listener: (levels: Levels) => void) { meter ??= await loudnessMeter(context, node); meter.start(listener); },
    /** Puts an edited song in place of this one. What did not change plays on. Keeps this one when the new one has an error. */
    async update(next: Made) {
      const rest = Math.ceil(tailOf(next) * context.sampleRate);
      await song.update(next.plan, await sourcesOf(next), { tail: rest });
      [made, tail] = [next, rest];
      mix();
    },
    stop: () => song.stop(),
    /** Applies the mute and solo buttons. */
    mix() {
      mix();
      if (mixing) clearTimeout(mixing); else song.setInteractive(true);
      mixing = setTimeout(() => { mixing = undefined; song.setInteractive(false); }, 4000);
    },
    /** The beat that is heard now, and what went wrong so far. */
    status() {
      if (mixing) song.steady();
      const { position, ...rest } = song.status(), latency = (context.outputLatency || context.baseLatency || 0) * context.sampleRate;
      return { ...rest, beat: song.beatAt(Math.max(0, position - latency)), tail: position > song.length };
    },
    /** Highest sample of each channel since the last call. */
    meters: (): Record<string, number> => Object.fromEntries(song.meters(made.plan.channels.length).map((peak, i) => [made.plan.channels[i].id!, peak])),
    dispose: () => { clearTimeout(mixing); meter?.close(); return song.dispose(); },
  };
}

export type Playing = Awaited<ReturnType<typeof load>>;

/** The whole song. Uses the threads as fast as they go. */
export async function render(made: Made, sampleRate: number, audible: Audible, onProgress: (share: number) => void = () => {}): Promise<Sound> {
  const { song, tail } = await open(made, sampleRate, "offline"), frames = song.length + tail;
  try {
    const channels = [0, 1].map(() => new Float32Array(Math.ceil(frames / 128) * 128));
    let at = 0;
    song.setAudible(made.tracks.map(audible));
    await song.render({ frames, onBlock(...block) { block.forEach((b, c) => channels[c].set(b, at)); at += 128; if (at % 48000 < 128) onProgress(at / frames); } });
    const { faults, faulty } = song.status();
    if (faults) throw new Error(`${faulty} failed while rendering`);
    return { sampleRate, length: frames, numberOfChannels: 2, getChannelData: (c: number) => channels[c].subarray(0, frames) };
  } finally { await song.dispose(); }
}
