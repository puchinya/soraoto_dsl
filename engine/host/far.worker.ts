// The thread that computes every song of an engine, for a page whose threads cannot share memory.
import { type EngineOptions, engineHere } from "./engine.ts";
import type { SentAudio, SentSource, Sung, Told } from "./far.ts";
import type { AudioFile, Mode, Plan, Source } from "./types.ts";

export type Ask = { ping: true } | { got: number; value?: unknown; error?: string } | { id?: number; song?: number; do: string; args: unknown[] };
export type Said = { pong: true } | { want: number; body: string } | { id: number; part: { audio?: Float32Array; share?: number; taps?: number } } | { id: number; value?: unknown; error?: string; name?: string } | { song: number; told: Told; peaks?: number[]; /** Of the channel that was asked for with this number. */ sound?: { look: number; parts: Float32Array[] }; /** Only when it is new. */ sung?: Sung; requests: number };

type Song = Awaited<ReturnType<Awaited<ReturnType<typeof engineHere>>["load"]>>;
const node = typeof process !== "undefined" && process.versions?.node, port: any = node ? (await import("node:worker_threads")).parentPort : globalThis;
const say = (m: Said, transfer: Transferable[] = []) => port.postMessage(m, transfer);
/** Blocks of an export that go in one message. */
const PART = 96 * 256;

let engine: Awaited<ReturnType<typeof engineHere>>, wants = 0;
const waiting = new Map<number, { done(v: any): void; failed(e: Error): void }>();
/** Gets a file from the page. */
const fetched = <T>(body: string) => new Promise<T>((done, failed) => { waiting.set(++wants, { done, failed }); say({ want: wants, body }); });
const modules = new Map<number, WebAssembly.Module | BufferSource>();
const sourcesOf = (list: SentSource[]) => list.map(({ resources, files, module, renderer, ...plain }): Source => ({ ...plain, ...(renderer && { renderer: "port" in renderer ? { id: renderer.id, also: renderer.also, port: () => fetched<MessagePort>(renderer.port) } : renderer }), module: typeof module === "number" ? modules.get(module)! : module, ...(resources && { resources: () => fetched(resources) }), ...(files && { files: files.map((f) => ({ ...f, body: () => fetched<Blob>(f.body) })) }) }));
const audioOf = (list: SentAudio[]) => list.map((a): AudioFile => ({ ...a, body: () => fetched<Blob>(a.body) }));

/** A song with what the page knows about it. */
class Kept {
  song: Song; id: number; version = 0; look = 0; /** Taps of the plan. */ taps: number; output: ReturnType<Song["feed"]> | null = null;
  #last = ""; #turn = -1; #timer: ReturnType<typeof setInterval>;
  constructor(id: number, song: Song, taps = 0) { [this.id, this.song, this.taps] = [id, song, taps]; this.#timer = setInterval(() => this.tell(), 50); this.tell(); }
  tell(peaks?: number[], parts: Float32Array[] = []) {
    const { frame, loop } = this.song.place, status = this.song.status(), told: Told = { status, ahead: this.song.edge - status.position, length: this.song.length, use: this.song.memoryUse, version: this.version, frame, loop }, text = JSON.stringify(told) + engine.renderers.requests;
    const sung = this.song.sung(this.#turn);
    if (!peaks && !sung && text === this.#last) return;
    this.#last = text;
    if (sung) this.#turn = sung.turn;
    say({ song: this.id, told, requests: engine.renderers.requests, ...(peaks && { peaks }), ...(parts.length && { sound: { look: this.look, parts } }), ...(sung && { sung }) }, parts.map((p) => p.buffer as ArrayBuffer));
  }
  end() { clearInterval(this.#timer); }
}
const songs = new Map<number, Kept>();

async function answer(id: number | undefined, song: number | undefined, name: string, args: any[]): Promise<unknown> {
  if (name === "start") { engine = await engineHere({ ...(args[0] as EngineOptions), alone: true }); return; }
  if (name === "module") { modules.set(args[0], args[1]); return; }
  if (name === "load") { const [plan, sources, mode, audio] = args as [Plan, SentSource[], Mode, SentAudio[]]; songs.set(song!, new Kept(song!, await engine.load(plan, sourcesOf(sources), { mode, audio: audioOf(audio) }), plan.taps?.length)); return; }
  const kept = songs.get(song!);
  if (!kept) throw new Error("the song has ended");
  const s = kept.song;
  switch (name) {
    case "connect": kept.output = s.feed(args[0], (peaks, sound) => { if (songs.has(song!)) kept.tell(peaks, sound); }); return;
    case "look": s.look(args[0]); kept.look = args[1]; return;
    case "running": if (kept.output) kept.output.running = args[0]; return;
    case "update": await s.update(args[0], sourcesOf(args[1]), { ...args[2], audio: audioOf(args[2].audio) }); kept.version++; return;
    case "render": {
      // The blocks of the taps lie before that of the song.
      const taps = args[1] ? kept.taps : 0, part = new Float32Array(Math.ceil(PART / 256 / (taps + 1)) * 256 * (taps + 1));
      let at = 0;
      const add = (block: Float32Array[]) => { for (const c of block) { part.set(c, at); at += c.length; } };
      const send = () => { if (at) { const audio = part.slice(0, at); say({ id: id!, part: { audio, taps } }, [audio.buffer]); at = 0; } };
      await s.render({ ...args[0], onRendered: (share) => say({ id: id!, part: { share } }), ...(taps && { onTap: (_: number, ...block: Float32Array[]) => add(block) }), onBlock(...block) { add(block); if (at === part.length) send(); } });
      send();
      return;
    }
    case "ahead": return s.ahead((share) => { kept.tell(); say({ id: id!, part: { share } }); });
    case "dispose": { kept.end(); const traps = await s.dispose(); songs.delete(song!); return traps; }
    case "play": case "stop": case "ready": case "renderAgain": case "setAudible": case "setInteractive": case "steady": case "pour": return (s[name] as (...a: any[]) => unknown)(...args);
    default: throw new Error(`no ${name}`);
  }
}
const receive = (m: Ask) => {
  if ("ping" in m) say({ pong: true });
  else if ("got" in m) { const w = waiting.get(m.got)!; waiting.delete(m.got); if (m.error === undefined) w.done(m.value); else w.failed(new Error(m.error)); }
  else {
    const { id, song } = m;
    // The page knows the state after a call before it hears that the call is over.
    answer(id, song, m.do, m.args).then((value) => { if (m.do !== "dispose") songs.get(song!)?.tell(); if (id !== undefined) say({ id, value }); }, (e) => { if (id !== undefined) say({ id, error: String(e?.message ?? e), name: e?.name }); else console.error(e); });
  }
};
if (node) port.on("message", receive); else port.onmessage = (e: MessageEvent) => receive(e.data);
