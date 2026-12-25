// Gives app.js the engine: loads songs for playing and renders them to audio data.
import { createEngine, unsupported } from "../engine/host/engine.js";
import { fetchModule } from "./modules.mjs";

const BUNDLED = new URL("wasm/", document.baseURI).href, engines = new Map();

function engineAt(sampleRate) {
  if (!engines.has(sampleRate)) {
    const starting = Promise.all(["engine", "relay"].map((n) => fetchModule(`wasm/${n}.wasm`))).then(([engine, relay]) => createEngine({ engine, relay, sampleRate }));
    engines.set(sampleRate, starting);
    starting.catch(() => engines.delete(sampleRate));
  }
  return engines.get(sampleRate);
}

/** Seconds that reverbs, delays and releases may sound after the last beat. */
function tailOf({ song }) {
  let tail = 1.9;
  for (const { name, values } of song.channels.flatMap((c) => c.effects)) {
    if (/delay/i.test(name)) tail = Math.max(tail, 2.8);
    if (/reverb/i.test(name)) tail = Math.max(tail, (Number(values.decay) || 2.2) * 1.6 + 0.5);
  }
  return tail;
}

/** The plugins of a plan with their modules. The catalog names the instruments of the player, and a song its own files. */
const sourcesOf = (made) => Promise.all(made.sources.map(async (source) => {
  if (source.module.startsWith("builtin:")) return source;
  const path = source.module.endsWith(".wasm") ? source.module : `wasm/plugins/dsp/${source.module}/plugin.wasm`;
  // Plugins of the player share the memory of the engine. Others could damage it.
  return { ...source, module: await fetchModule(path), memory: new URL(path, document.baseURI).href.startsWith(BUNDLED) ? "shared" : "isolated" };
}));

async function open(made, sampleRate, mode) {
  const reason = unsupported();
  if (reason) throw new Error(`This page cannot play: ${reason}`);
  const [engine, sources] = await Promise.all([engineAt(sampleRate), sourcesOf(made)]);
  return { song: await engine.load(made.plan, sources, { mode }), tail: Math.ceil(tailOf(made) * sampleRate) };
}

/** A compiled song that plays through `context`. `audible(name)` tells whether a track is heard. */
async function load(made, context, audible) {
  const opened = await open(made, context.sampleRate, "realtime"), { song } = opened;
  let { tail } = opened;
  try { (await song.connect(context)).connect(context.destination); }
  catch (e) { await song.dispose(); throw e; }
  const mix = () => song.setAudible(made.tracks.map(audible));
  let mixing = 0;
  mix();
  return {
    /** Plays from a beat, also while already playing. */
    play: (beat = 0) => { const at = song.sampleAt(beat); return song.play({ at, frames: song.length + tail - at }); },
    /** Puts an edited song in place of this one. What did not change plays on. Keeps this one when the new one has an error. */
    async update(next) {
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
      mixing = setTimeout(() => { mixing = 0; song.setInteractive(false); }, 4000);
    },
    /** The beat that is heard now, and what went wrong so far. */
    status() {
      if (mixing) song.steady();
      const { position, ...rest } = song.status(), latency = (context.outputLatency || context.baseLatency || 0) * context.sampleRate;
      return { ...rest, beat: song.beatAt(Math.max(0, position - latency)), tail: position > song.length };
    },
    /** Highest sample of each channel since the last call. */
    meters: () => Object.fromEntries(song.meters(made.plan.channels.length).map((peak, i) => [made.plan.channels[i].id, peak])),
    dispose: () => { clearTimeout(mixing); return song.dispose(); },
  };
}

/** The whole song in the shape of an AudioBuffer. Uses the threads as fast as they go. */
async function render(made, sampleRate, audible, onProgress = () => {}) {
  const { song, tail } = await open(made, sampleRate, "offline"), frames = song.length + tail;
  try {
    const channels = [0, 1].map(() => new Float32Array(Math.ceil(frames / 128) * 128));
    let at = 0;
    song.setAudible(made.tracks.map(audible));
    await song.render({ frames, onBlock(...block) { block.forEach((b, c) => channels[c].set(b, at)); at += 128; if (at % 48000 < 128) onProgress(at / frames); } });
    const { faults, faulty } = song.status();
    if (faults) throw new Error(`${faulty} failed while rendering`);
    return { sampleRate, length: frames, numberOfChannels: 2, getChannelData: (c) => channels[c].subarray(0, frames) };
  } finally { await song.dispose(); }
}

window.SoraotoPlayer = { load, render, unsupported };
