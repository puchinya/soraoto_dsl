// Runs in the webview: measures how fast one thread computes each song, and plays one at volume 0.
import { createEngine, unsupported } from "../../host/engine.ts";
import type { Plan, Source } from "../../host/types.ts";

declare const said: { postMessage(m: unknown): void };
declare const FILES: Record<string, string>;
const SECONDS = 5, RATE = 48000;
const result: Record<string, unknown> = { isolated: crossOriginIsolated, unsupported: unsupported(), agent: navigator.userAgent };
const bytes = async (name: string) => (await fetch(FILES[name])).arrayBuffer(), wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A webview starts threads only from a Blob. */
const thread = async (name: string) => URL.createObjectURL(new Blob([await bytes(name)], { type: "text/javascript" }));
try {
  const engine = await createEngine({ engine: await bytes("engine-wasm.wasm"), relay: await bytes("relay.wasm"), sampleRate: RATE, sinkUrl: await thread("sink.js"), farUrl: await thread("far.worker.js") });
  const songs: { id: string; plan: Plan; sources: (Source & { module: string })[] }[] = JSON.parse(new TextDecoder().decode(await bytes("songs.json"))), modules = new Map<string, WebAssembly.Module>();
  for (const name of new Set(songs.flatMap((s) => s.sources.map((x) => x.module)))) if (FILES[name]) modules.set(name, await WebAssembly.compile(await bytes(name)));
  const sources = (s: (typeof songs)[number]) => s.sources.map((x): Source => (modules.has(x.module) ? { ...x, module: modules.get(x.module)!, memory: "shared" } : x));
  const speeds: Record<string, number> = (result.speeds = {});
  for (const s of songs) {
    const song = await engine.load(s.plan, sources(s)), at = Math.round(song.length * 0.4 / 128) * 128, frames = Math.min(SECONDS * RATE, song.length - at);
    let peak = 0, began = 0;
    // From the first block, so that the 2 s before the place, which are computed but not given, do not count.
    await song.render({ at, frames, onBlock(l) { began ||= performance.now(); for (let i = 0; i < l.length; i += 16) peak = Math.max(peak, Math.abs(l[i])); } });
    speeds[s.id] = +(frames / RATE / ((performance.now() - began) / 1000)).toFixed(1);
    said.postMessage({ part: result });
    if (!peak) throw new Error(`${s.id} is silent`);
    await song.dispose();
  }
  // The slowest one plays, with an edit and another place.
  const [id] = Object.entries(speeds).sort((a, b) => a[1] - b[1])[0], s = songs.find((x) => x.id === id)!, context = new AudioContext({ sampleRate: RATE }), none = new GainNode(context, { gain: 0 });
  // run.ts says that the user has clicked.
  for (let i = 0; i < 20 && context.state !== "running"; i++) await Promise.race([context.resume(), wait(500)]);
  if (context.state !== "running") throw new Error("the output did not start");
  const song = await engine.load(s.plan, sources(s), { mode: "realtime" });
  (await song.connect(context)).connect(none).connect(context.destination);
  await song.play();
  await wait(4000);
  const first = song.status().position;
  await song.update(s.plan, sources(s));
  await song.play({ at: Math.round(song.length / 2) });
  await wait(4000);
  const { position, underruns, broken } = song.status();
  result.played = { id, seconds: first / RATE, afterSeek: (position - Math.round(song.length / 2)) / RATE, underruns, broken, meters: song.meters(s.plan.channels.length).some((p) => p > 0) };
  await song.dispose();
} catch (e) { result.error = String((e as Error)?.stack ?? e); }
said.postMessage(result);
