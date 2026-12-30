// The thread of a renderer (spec §31.16). It loads `renderer/main.js` of the package and answers one request at a time.
// The module gets files and requests. It never gets the memory of the engine.
import { phonemesOf } from "./phonemes.ts";
import type { RenderRequest, Rendered } from "./types.ts";

export interface Files { package: Map<string, Blob>; own: Map<string, Blob> }
/** A file that a renderer behind a port gets by itself. */
export interface Named { slot: string; name: string; size: number; sha256: string }
/** Only one behind a port hears `begin` and `end`. */
export type ToRenderer = { files: Files } | { begin: { files: Named[]; sampleRate: number } } | { end: true } | { id: number; request: RenderRequest } | { cancel: number };
export type FromRenderer = { ready: true } | { broken: string } | { id: number; done: Rendered } | { id: number; failed: string } | { id: number; share: number };

const node = typeof process !== "undefined" && process.versions?.node, port: any = node ? (await import("node:worker_threads")).parentPort : globalThis;
const send = (m: FromRenderer, transfer: Transferable[] = []) => port.postMessage(m, transfer), text = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 500);
let made: { render(request: RenderRequest, tools: { signal: AbortSignal; progress(share: number): void }): Promise<Rendered> | Rendered };
const running = new Map<number, AbortController>();

async function begin({ package: all, own }: Files) {
  const code = all.get("renderer/main.js")!;
  // Node cannot import a Blob.
  const url = node ? `data:text/javascript;base64,${Buffer.from(await code.arrayBuffer()).toString("base64")}` : URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
  const { default: create } = await import(/* @vite-ignore */ url);
  if (typeof create !== "function") throw new TypeError("renderer/main.js has no default function");
  made = await create({
    async read(path: string) { const body = all.get(path); if (!body) throw new Error(`the package has no ${path}`); return new Uint8Array(await body.arrayBuffer()); },
    async file(slot: string, name: string) { const body = own.get(`${slot}/${name}`); if (!body) throw new Error(`the song uses no file ${slot}/${name}`); return body; },
  });
  if (typeof made?.render !== "function") throw new TypeError("the renderer has no render function");
}

async function render(id: number, request: RenderRequest) {
  const stop = new AbortController();
  running.set(id, stop);
  try {
    const { audio, lead, phonemes } = await made.render(request, { signal: stop.signal, progress: (share) => send({ id, share: Number(share) || 0 }) });
    const length = audio?.[0]?.length ?? 0, right = Array.isArray(audio) && [1, 2].includes(audio.length) && audio.every((c) => c instanceof Float32Array && c.length === length);
    if (!right || !Number.isInteger(lead) || lead < 0) throw new TypeError("the renderer gave no audio of one or two channels with a lead");
    if (length > lead + request.length + 30 * request.sample_rate || lead > 10 * request.sample_rate) throw new RangeError("the renderer gave too much audio");
    if (!audio.every((c) => c.every(Number.isFinite))) throw new RangeError("the renderer gave a sample that is not a number");
    // Copies, as the renderer may use its own buffers again.
    const own = audio.map((c) => c.slice());
    send({ id, done: { audio: own, lead, ...(phonemes !== undefined && { phonemes: phonemesOf(phonemes, request.notes.length, request.length + 30 * request.sample_rate, lead) }) } }, own.map((c) => c.buffer));
  } catch (e) { send({ id, failed: text(e) }); }
  running.delete(id);
}

const receive = (m: ToRenderer) => {
  if ("files" in m) begin(m.files).then(() => send({ ready: true }), (e) => send({ broken: text(e) }));
  else if ("cancel" in m) running.get(m.cancel)?.abort(new Error("not needed any more"));
  else if ("request" in m) void render(m.id, m.request);
};
if (node) port.on("message", receive); else port.onmessage = (e: MessageEvent) => receive(e.data);
