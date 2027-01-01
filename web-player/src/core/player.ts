// The engine: loads songs for playing and renders them to audio data.
import { type AudioFile, type Source, createEngine, descriptorOf, unsupported } from "../../../engine/host/engine.ts";
import type { Render, Tap } from "../../../engine/compiler/song.ts";
import farUrl from "../../../engine/host/far.worker.ts?worker&url";
import rendererUrl from "../../../engine/host/renderer.worker.ts?worker&url";
import sinkUrl from "../../../engine/host/sink.ts?worker&url";
import workerUrl from "../../../engine/host/worker.ts?worker&url";
import { sameEachTime } from "../../../engine/host/descriptor.ts";
import { filesOf } from "../../../engine/ui/archive.ts";
import { withTaps, withTapsAt } from "../../../engine/compiler/plan.ts";
import { outOf } from "./audio.ts";
import { type Levels, type LoudnessMeter, loudnessMeter } from "./loudness.ts";
import type { LiveSong } from "./live.ts";
import { fetchModule } from "./modules.ts";
import { type Hearer, type Hearing, hear } from "./evaluate/hear.ts";
import { RATE } from "./evaluate/meter.ts";
import type { SungPhrase } from "../../../engine/host/types.ts";
import type { Missing } from "./plugin/bodies.ts";
import { resourcesOf } from "./plugin/packages.ts";
import { type Opened, homeOf } from "./plugin/plugins.ts";
import type { Made } from "./song.ts";
import type { StemSource } from "./stems.ts";

export { unsupported };
/** Tells whether a track is heard. */
export type Audible = (track: string) => boolean;
/** The part of an AudioBuffer that the exports read. */
export type Sound = Pick<AudioBuffer, "sampleRate" | "length" | "numberOfChannels" | "getChannelData">;

const engines = new Map<number, ReturnType<typeof createEngine>>();

function engineAt(sampleRate: number) {
  let starting = engines.get(sampleRate);
  if (!starting) {
    starting = Promise.all(["engine", "relay"].map((n) => fetchModule(`wasm/${n}.wasm`))).then(([engine, relay]) => createEngine({ engine, relay, sampleRate, workerUrl: new URL(workerUrl, document.baseURI), sinkUrl: new URL(sinkUrl, document.baseURI), rendererUrl: new URL(rendererUrl, document.baseURI), farUrl: new URL(farUrl, document.baseURI) }));
    engines.set(sampleRate, starting);
    starting.catch(() => engines.delete(sampleRate));
  }
  return starting;
}

/** Seconds that reverbs, delays and releases may sound after the last beat. */
function tailOf(made: Made) {
  const { song } = made;
  let tail = 1.9;
  for (const { name, values } of song.channels.flatMap((c) => c.effects)) {
    if (/delay/i.test(name)) tail = Math.max(tail, 2.8);
    if (/reverb/i.test(name)) tail = Math.max(tail, (Number(values.decay) || 2.2) * 1.6 + 0.5);
  }
  // What a clip has left when the song is over still sounds.
  return tail + made.rest;
}

/** Where the player gets the plugins and the files of a song, and whom it tells that files are missing. The page sets them. */
export const files = {
  /** `exact`: made sound comes as it was made, whatever the user chose for playing. */
  open: async (_module: string, _exact?: boolean): Promise<Opened> => { throw new Error("there are no plugins"); },
  body: async (_sha256: string, _home: string): Promise<Blob | undefined> => undefined,
  absent: async (_home: string, _source: Pick<Made["sources"][number], "files" | "slots">): Promise<Missing[]> => [],
  sounds: (_audio: Made["audio"], _rate: number): AudioFile[] => { throw new Error("there are no audio files"); },
  missing(_plugin: string, _files: Missing[]) {},
};
/** The state and the files of a plugin. Without all of its files it sounds as without a state (spec §70.6). */
async function keptOf({ id, module, state, files: own, slots }: Made["sources"][number], plugin: string): Promise<Pick<Source, "state" | "files">> {
  const home = homeOf({ id: plugin, module }), gone = own || slots ? await files.absent(home, { files: own, slots }) : [];
  if (gone.length) { files.missing(id, gone); return {}; }
  const named = [...Object.entries(own ?? {}).map(([name, sha256]) => ({ name, sha256 })), ...Object.entries(slots ?? {}).flatMap(([slot, f]) => Object.entries(f).map(([name, sha256]) => ({ slot, name, sha256 })))];
  const list = await Promise.all(named.map(async (f) => { const body = (await files.body(f.sha256, home))!; return { ...f, size: body.size, body: async () => body }; }));
  return { ...(state && { state }), ...(list.length && { files: list }) };
}

/** The plugins of a plan with their modules. The catalog names the instruments of the player, and a song its own files. */
const sourcesOf = (made: Made, exact = false) => Promise.all(made.sources.map(async (source): Promise<Source> => {
  const { files: _, state: __, slots: ___, ...plain } = source;
  if (source.module.startsWith("builtin:")) return plain;
  const { module, resources, shared, renderer } = await files.open(source.module, exact), reads = WebAssembly.Module.imports(module).some((i) => i.name === "asset_open");
  // Plugins of the player share the memory of the engine. Others could damage it.
  return { ...plain, ...await keptOf(source, descriptorOf(module).id), ...(reads && { resources: async () => new Map<string, Uint8Array | Blob>([...resourcesOf(await filesOf(module)), ...resources]) }), ...(renderer && { renderer }), module, memory: shared ? "shared" : "isolated" };
}));

/** Bytes of decoded audio that one song may have in the memory of the engine. */
export const MOST_SOUND = 384 << 20;
/** The audio files of the clips. */
function audioOf(made: Made, sampleRate: number): AudioFile[] {
  if (!made.audio.length) return [];
  const list = files.sounds(made.audio, sampleRate), size = list.reduce((n, a) => n + a.channels * a.frames * 4, 0);
  if (size > MOST_SOUND) throw new Error(`The audio files of this song need ${Math.ceil(size / 2 ** 20)} MiB of memory, and ${MOST_SOUND / 2 ** 20} MiB is the most`);
  return list;
}

async function open(made: Made, sampleRate: number, mode: "realtime" | "offline", exact = false) {
  const reason = unsupported();
  if (reason) throw new Error(`This page cannot play: ${reason}`);
  const [engine, sources] = await Promise.all([engineAt(sampleRate), sourcesOf(made, exact)]);
  return { song: await engine.load(made.plan, sources, { mode, audio: audioOf(made, sampleRate) }), tail: Math.ceil(tailOf(made) * sampleRate) };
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
  /** The edit that goes in. A beat means a place in the song after it, so what starts or stops waits for it, in the order of the calls. */
  let changed: Promise<void> = Promise.resolve();
  return {
    /** Plays from a beat, also while already playing. With a loop it goes on until it is stopped. With `from` it waits for that time of the context. `buffer`: seconds of made sound to have first; else the engine decides. */
    play: (beat = 0, loop: { from: number; to: number } | null = null, from = 0, buffer?: number) => changed.then(() => {
      const at = song.sampleAt(beat);
      return loop ? song.play({ at, loop: [song.sampleAt(loop.from), song.sampleAt(loop.to)], from, buffer }) : song.play({ at, frames: song.length + tail - at, from, buffer });
    }),
    /** Whether sound that is made ahead of time is not there yet (spec §31.16). `ready` waits for it, and is false when something else came. */
    waits: (beat: number, loop: { from: number; to: number } | null, buffer?: number) => song.waits({ at: song.sampleAt(beat), loop: loop && [song.sampleAt(loop.from), song.sampleAt(loop.to)], buffer }),
    ready: (beat: number, loop: { from: number; to: number } | null, buffer?: number) => song.ready({ at: song.sampleAt(beat), loop: loop && [song.sampleAt(loop.from), song.sampleAt(loop.to)], buffer }),
    /** Tries again to make what failed. */
    renderAgain: () => song.renderAgain(),
    sung: (turn?: number) => song.sung(turn),
    /** The sample of a beat, and the beat of a sample. Both count from the first sound. */
    sampleAt: (beat: number) => song.sampleAt(beat), beatAt: (sample: number) => song.beatAt(sample),
    /** The beat that leaves the engine now. */
    beat: () => song.beatAt(song.status().position),
    /** The time of the context when a beat that comes soon leaves the engine. */
    timeOf: (beat: number) => context.currentTime + (song.sampleAt(beat) - song.status().position) / context.sampleRate,
    /** Measures what is played from now on. */
    async measure(listener: (levels: Levels) => void) { meter ??= await loudnessMeter(context, node); meter.start(listener); },
    /** Puts an edited song in place of this one. What did not change plays on. Keeps this one when the new one has an error. */
    update(next: Made) {
      const taking = changed.then(async () => {
        const rest = Math.ceil(tailOf(next) * context.sampleRate);
        await song.update(next.plan, await sourcesOf(next), { tail: rest, audio: audioOf(next, context.sampleRate) });
        [made, tail] = [next, rest];
        mix();
      });
      changed = taking.catch(() => {});
      return taking;
    },
    stop: () => changed.then(() => song.stop()),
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
    /** The last sound of a channel after its fader, as `spectrumOf` takes it. The engine keeps it only while it is asked for, so the end is a call with null. */
    kept(channel: string | null) { song.look(channel); return song.kept(); },
    dispose: () => { clearTimeout(mixing); meter?.close(); return song.dispose(); },
  };
}

export type Playing = Awaited<ReturnType<typeof load>>;

/** Seconds that a song without notes plays. */
const LASTS = 3600;
/** A song whose instrument gets its sound while it plays. It can be made before there is an output. */
export async function live(made: Made, sampleRate: number): Promise<LiveSong> {
  const sourcesFor = async (made: Made) => (await sourcesOf(made)).map((s) => (s.renderer ? { ...s, live: true } : s)), index = (made: Made) => made.plan.tracks[0].instrument!, reason = unsupported();
  if (reason) throw new Error(`This page cannot play: ${reason}`);
  const engine = await engineAt(sampleRate);
  let sources = await sourcesFor(made), tail = tailOf(made);
  const song = await engine.load(made.plan, sources, { mode: "realtime" });
  return {
    get edge() { return song.edge; }, get tail() { return tail; }, get voice() { return sources[index(made)]; },
    pour: (at, audio) => song.pour(at, audio),
    async connect(context) { (await song.connect(context)).connect(outOf(context)); },
    async play() { song.setInteractive(true); await song.play({ frames: LASTS * sampleRate }); },
    stop: () => song.stop(), steady: () => song.steady(), dispose: () => song.dispose(),
    async update(next) { const own = await sourcesFor(next); await song.update(next.plan, own, { tail: LASTS * sampleRate }); [made, sources, tail] = [next, own, tailOf(next)]; },
  };
}

/** Voices that are made while nothing plays. */
export interface Ahead { done: Promise<void>; /** Where the phonemes are, or null when that is as it was at `turn`. */ sung(turn?: number): ReturnType<Playing["sung"]>; dispose(): Promise<unknown> }
/**
 * Makes the voices of a song before someone plays it, so that Play need not wait for them. Null for a song without any.
 * `done` never fails: Play tells what is wrong. `sampleRate` is only asked when it is needed.
 */
export async function ahead(made: Made, sampleRate: () => number, onRendered: () => void = () => {}): Promise<Ahead | null> {
  const opened = await Promise.all(made.sources.filter((s) => !s.module.startsWith("builtin:")).map((s) => files.open(s.module)));
  if (unsupported() || !opened.some((o) => o.renderer)) return null;
  const { song } = await open(made, sampleRate(), "offline");
  return { done: song.ahead(onRendered).catch(() => {}), sung: (turn) => song.sung(turn), dispose: () => song.dispose() };
}

/** `deterministic_dsp` allows only plugins that make the same bits each time. The effects of the engine do. */
async function onlySame(made: Made) {
  for (const { id, module } of made.sources) if (!module.startsWith("builtin:") && !sameEachTime(descriptorOf((await files.open(module)).module))) throw new Error(`${id} cannot make the same sound each time, which deterministic_dsp asks for`);
}

/** Whether sound of a sound server is as it was made (spec §71.7), not as it is while the song plays. */
export interface Exact { exact?: boolean; /** Gets what the voices said, once all of it is there. */ sung?(phrases: SungPhrase[]): void }

/** The whole song, and at most `tailLimit` seconds of what sounds after it (spec §52.1). Uses the threads as fast as they go. */
export async function render(made: Made, { sampleRate, tailLimit, deterministic, exact, sung }: Pick<Render, "sampleRate" | "tailLimit" | "deterministic"> & Exact, audible: Audible, onProgress: (share: number) => void = () => {}): Promise<Sound> {
  if (deterministic) await onlySame(made);
  const { song, tail } = await open(made, sampleRate, "offline", exact), frames = song.length + Math.min(tail, Math.ceil(tailLimit * sampleRate));
  try {
    const channels = [0, 1].map(() => new Float32Array(Math.ceil(frames / 128) * 128));
    let at = 0, first = 0;
    song.setAudible(made.tracks.map(audible));
    // Making the sound of a voice takes longer than all the rest.
    await song.render({ frames, onRendered: (share) => { first = 0.9; onProgress(share * first); }, onBlock(...block) { block.forEach((b, c) => channels[c].set(b, at)); at += 128; if (at % 48000 < 128) onProgress(first + (1 - first) * at / frames); } });
    const { faults, faulty } = song.status();
    if (faults) throw new Error(`${faulty} failed while rendering`);
    sung?.(song.sung()?.phrases ?? []);
    return { sampleRate, length: frames, numberOfChannels: 2, getChannelData: (c: number) => channels[c].subarray(0, frames) };
  } finally { await song.dispose(); }
}

/** Frames of a stem that are given on at once. */
const PIECE = 1 << 16;
/** Renders channels of the song one by one, but all in one go (spec §52.5). The mute and solo buttons are not heard. */
export const stems = (made: Made, { sampleRate, tailLimit, deterministic, channels, tap, exact, sung }: Pick<Render, "sampleRate" | "tailLimit" | "deterministic" | "tap"> & Exact & { channels: string[] }): StemSource => async ({ begin, block, progress }) => {
  if (deterministic) await onlySame(made);
  const { song, tail } = await open({ ...made, plan: withTaps(made, channels, tap) }, sampleRate, "offline", exact), frames = song.length + Math.min(tail, Math.ceil(tailLimit * sampleRate));
  try {
    begin(frames);
    const pieces = channels.map(() => [0, 1].map(() => new Float32Array(PIECE)));
    let at = 0, first = 0;
    await song.render({
      frames, onRendered: (share) => { first = 0.9; progress(share * first); },
      onTap(stem, ...sound) { sound.forEach((x, c) => pieces[stem][c].set(x, at % PIECE)); },
      onBlock() {
        const from = at - at % PIECE;
        at += 128;
        if (at % PIECE && at < frames) return;
        const length = Math.min(at, frames) - from;
        pieces.forEach((p, stem) => block(stem, p.map((x) => x.subarray(0, length)), from));
        progress(first + (1 - first) * Math.min(1, at / frames));
      },
    });
    const { faults, faulty } = song.status();
    if (faults) throw new Error(`${faulty} failed while rendering`);
    sung?.(song.sung()?.phrases ?? []);
  } finally { await song.dispose(); }
};

/** Renders for whoever measures the song. The mute and solo buttons are not heard. */
export async function listening(made: Made, { taps, ...what }: Hearing & { taps: { name: string; tap: Tap | number }[] }, hearer: Hearer, signal: AbortSignal) {
  const { song, tail } = await open({ ...made, plan: withTapsAt(made, taps) }, RATE, "offline", true);
  try { await hear(song, tail, taps.length, what, hearer, signal); hearer.sung?.(song.sung()?.phrases ?? []); } finally { await song.dispose(); }
}
