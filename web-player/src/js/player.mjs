// Gives app.js the engine: loads songs for playing and renders them to audio data.
import { createEngine, descriptorOf, unsupported } from "../engine/host/engine.mjs";
import { buildPlan } from "../engine/compiler/plan.mjs";
import { chooseInstrument, presetFor } from "./instruments.mjs";

/** Plugins named in a song lie relative to the folder of the songs. */
const SONGS = new URL("songs/", document.baseURI), BUNDLED = new URL("wasm/", document.baseURI).href;
const modules = new Map(), engines = new Map();

function fetchModule(path) {
  const url = new URL(path, SONGS);
  if (!modules.has(url.href)) {
    const loading = (async () => {
      const versioned = new URL(url);
      versioned.searchParams.set("v", window.SORAOTO_BUILD_ID);
      const response = await fetch(versioned);
      if (!response.ok) throw new Error(`${url.pathname}: HTTP ${response.status}`);
      return WebAssembly.compile(await response.arrayBuffer());
    })();
    modules.set(url.href, loading);
    // A failed download may succeed the next time.
    loading.catch(() => modules.delete(url.href));
  }
  return modules.get(url.href);
}

function engineAt(sampleRate) {
  if (!engines.has(sampleRate)) {
    const starting = Promise.all(["engine", "relay"].map((n) => fetchModule(`../wasm/${n}.wasm`))).then(([engine, relay]) => createEngine({ engine, relay, sampleRate }));
    engines.set(sampleRate, starting);
    starting.catch(() => engines.delete(sampleRate));
  }
  return engines.get(sampleRate);
}

/** Seconds that reverbs, delays and releases may sound after the last beat. */
function tailOf(ir) {
  let tail = 1.9;
  for (const fx of ir.audioGraph.nodes.flatMap((n) => n.effects ?? [])) {
    if (/delay/i.test(fx.name)) tail = Math.max(tail, 2.8);
    if (/reverb/i.test(fx.name)) {
      const preset = { room: 1.15, plate: 2.15, hall: 4.8, chamber: 2.7, ambience: 0.72 }[fx.props.preset?.value];
      tail = Math.max(tail, (Number(fx.props.decay?.value) || preset || 2.2) * 1.6 + 0.5);
    }
  }
  return tail;
}

async function open(ir, sampleRate, mode) {
  const reason = unsupported();
  if (reason) throw new Error(`This page cannot play: ${reason}`);
  const engine = await engineAt(sampleRate);
  const made = await buildPlan(ir, {
    choose: chooseInstrument,
    async load(path) {
      if (path.startsWith("builtin:")) return { module: path, descriptor: engine.builtins.get(path) };
      const module = await fetchModule(path);
      // Plugins of the player share the memory of the engine. Others could damage it.
      return { module, descriptor: descriptorOf(module), memory: new URL(path, SONGS).href.startsWith(BUNDLED) ? "shared" : "isolated" };
    },
  });
  const song = await engine.load(made.plan, made.sources, { mode });
  return { song, made, frames: song.length + Math.ceil(tailOf(ir) * sampleRate) };
}

/** A song that plays through `context`. `audible(name)` tells whether a track is heard. */
async function load(ir, context, audible) {
  const { song, made, frames } = await open(ir, context.sampleRate, "realtime");
  try { (await song.connect(context)).connect(context.destination); }
  catch (e) { await song.dispose(); throw e; }
  const mix = () => song.setAudible(made.tracks.map(audible));
  let mixing = 0;
  mix();
  return {
    ir, warnings: made.warnings,
    /** Plays from a beat, also while already playing. */
    play: (beat = 0) => { const at = song.sampleAt(beat); return song.play({ at, frames: frames - at }); },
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
    meters: () => Object.fromEntries(song.meters(made.channels.length).map((peak, i) => [made.channels[i], peak])),
    dispose: () => { clearTimeout(mixing); return song.dispose(); },
  };
}

/** The whole song in the shape of an AudioBuffer. Uses the threads as fast as they go. */
async function render(ir, sampleRate, audible, onProgress = () => {}) {
  const { song, made, frames } = await open(ir, sampleRate, "offline");
  try {
    const channels = [0, 1].map(() => new Float32Array(Math.ceil(frames / 128) * 128));
    let at = 0;
    song.setAudible(made.tracks.map(audible));
    await song.render({ frames, onBlock(...block) { block.forEach((b, c) => channels[c].set(b, at)); at += 128; if (at % 48000 < 128) onProgress(at / frames); } });
    const { faults, faulty } = song.status();
    if (faults) throw new Error(`${faulty} failed while rendering`);
    return { sampleRate, length: frames, numberOfChannels: 2, warnings: made.warnings, getChannelData: (c) => channels[c].subarray(0, frames) };
  } finally { await song.dispose(); }
}

window.SoraotoPlayer = { load, render, presetFor, unsupported };
