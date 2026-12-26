// Speaks with a sound server on this computer (spec §71): one WebSocket for all of its instruments.
import { Encoded, Float, decode, encode } from "./cbor.ts";
import { configuration, usualBuses } from "./descriptor.ts";
import type { FromRenderer, Named, ToRenderer } from "./renderer.worker.ts";
import type { Descriptor, RenderRequest, Rendered } from "./types.ts";

export const VERSION = 1, PORT = 47810;
const HEAD = 16, PART = 64 << 10, WINDOW = 1 << 20, LAST = 1, MOST = 512 << 20;
const KIND = { CALL: 1, RETURN: 2, PART: 3, CANCEL: 4, CREDIT: 5, EVENT: 6 };
/** Functions of the server itself, and from 32 on those of an instance. */
export const DO = {
  HELLO: 1, LIST_PLUGINS: 2, GET_ARCHIVE: 3, RESTART: 4, LIST_FILES: 5, READ_FILE: 6, WRITE_FILE: 7, RENAME_FILE: 8, REMOVE_FILE: 9, DOWNLOAD: 10, LIST_GRANTS: 11, REVOKE_GRANT: 12, CREATE: 13, DESTROY: 14, PING: 15, RESCAN: 16,
  CONTROL: 32, ACTIVATE: 33, DEACTIVATE: 34, START_PROCESSING: 35, STOP_PROCESSING: 36, PROCESS: 37, RESET: 38, LATENCY: 39, TAIL: 40, RENDER: 41,
};
const EVENT = { PROGRESS: 1, FILES: 2, PLUGINS: 3, WAITING: 4 };
export const STATUS = { badState: -2, unsupported: -3, cancelled: -10 };

interface Message { kind: number; flags: number; fn: number; instance: number; call: number; status: number; body: Uint8Array }
const NONE = new Uint8Array(0);
function write({ kind, flags, fn, instance, call, status, body }: Message) {
  const out = new Uint8Array(HEAD + body.length), v = new DataView(out.buffer);
  out[0] = kind; out[1] = flags;
  v.setUint16(2, fn, true); v.setUint32(4, instance, true); v.setUint32(8, call, true); v.setInt32(12, status, true);
  out.set(body, HEAD);
  return out;
}
function read(bytes: ArrayBuffer): Message {
  if (bytes.byteLength < HEAD) throw new TypeError("the server sent a broken message");
  const v = new DataView(bytes);
  return { kind: v.getUint8(0), flags: v.getUint8(1), fn: v.getUint16(2, true), instance: v.getUint32(4, true), call: v.getUint32(8, true), status: v.getInt32(12, true), body: new Uint8Array(bytes, HEAD) };
}

/** Why a call did not work. `lost`: the line is gone, or the program of the instance. */
export class RemoteError extends Error { status: number; lost: boolean; constructor(message: string, status: number, lost = false) { super(message); this.status = status; this.lost = lost; } }
/** What the server says about itself. `settings` and `resources` are places on its computer, for people. */
export interface Server { version: number; abi: number; server: string; key?: string | null; settings: string; resources: string }
export interface RemotePlugin { id: string; name: string; state: "ready" | "running" | "stopped" | "broken"; reason: string | null; descriptor: Uint8Array; archive_sha256: string }
export interface Consent { at: number; url: string; sha256: string; terms: { title: string; url: string; text: string }[]; credits: string[] }
export interface RemoteFile { path: string; size: number; sha256: string; consent: Consent | null }
export interface Said { files?(plugin: string): void; plugins?(): void; ended?(reason: string): void }
export interface Asked { signal?: AbortSignal; progress?(share: number, title: string): void }

interface Waiting extends Asked { done(body: Uint8Array): void; failed(e: Error): void; parts: Uint8Array[]; size: number; status: number }
interface Queue { list: { m: Message; sent: number }[]; credit: number }

/** Milliseconds: until the browser probably asks, that the user may take to decide, and that a server may take for its first answer. */
const ASKS = 1500, DECIDES = 120_000, ANSWERS = 10_000;

/** A line to the server. It opens once, and after its end somebody has to open another one. */
export class Line {
  server!: Server;
  over: string | null = null;
  #socket: WebSocket; #said: Said; #call = 0; #waiting = new Map<number, Waiting>(); #ping?: ReturnType<typeof setInterval>;
  #queues = new Map<number, Queue>(); #turns: number[] = []; #owed = new Map<number, number>();
  #hello: ((m: Message) => void) | null = null;
  private constructor(socket: WebSocket, said: Said) { this.#socket = socket; this.#said = said; }

  /**
   * `waiting` tells the number that the user has to compare. Without it, a site that the server does not know is refused at once.
   * `asks` tells that the browser probably asks the user first, as this computer itself answers at once.
   */
  static open(url: string, { key, waiting, asks, signal, said = {} }: { key?: string; waiting?(code: string, url: string): void; asks?(): void; signal?: AbortSignal; said?: Said }): Promise<Line> {
    return new Promise((done, failed) => {
      let socket: WebSocket;
      try { socket = new WebSocket(url); } catch (e) { failed(new RemoteError(String((e as Error).message), 0, true)); return; }
      const line = new Line(socket, said), stop = (e: Error) => { signal?.removeEventListener("abort", left); clearTimeout(timer); clearTimeout(asking); line.end(e.message); line.#hello = null; failed(e); }, left = () => stop(new RemoteError("cancelled", STATUS.cancelled, true));
      const none = () => stop(new RemoteError("no answer", 0, true)), asking = setTimeout(() => asks?.(), ASKS);
      let timer = setTimeout(none, DECIDES);
      signal?.addEventListener("abort", left);
      if (signal?.aborted) { left(); return; }
      socket.binaryType = "arraybuffer";
      socket.onopen = () => {
        clearTimeout(asking); clearTimeout(timer);
        // A program that throws the first message away would let the page wait for ever.
        timer = setTimeout(none, ANSWERS);
        socket.send(write({ kind: KIND.CALL, flags: LAST, fn: DO.HELLO, instance: 0, call: 1, status: 0, body: encode({ version: VERSION, ...(key && { key }) }) }));
      };
      socket.onclose = () => { clearTimeout(timer); if (line.#hello) stop(new RemoteError("there is no server", 0, true)); else line.end("the server is gone"); };
      // Safari does not close what it blocks.
      socket.onerror = () => { if (line.#hello) stop(new RemoteError("there is no server", 0, true)); };
      socket.onmessage = ({ data }) => { try { line.#hear(read(data)); } catch (e) { line.end(String((e as Error).message)); } };
      line.#hello = (m) => {
        clearTimeout(timer);
        if (m.kind === KIND.EVENT && m.fn === EVENT.WAITING) { const w = decode(m.body); if (waiting) waiting(w.code, w.url); else stop(new RemoteError("the user has to allow this site", STATUS.cancelled)); return; }
        if (m.kind !== KIND.RETURN) return;
        if (m.status < 0) { stop(new RemoteError(new TextDecoder().decode(m.body), m.status)); return; }
        signal?.removeEventListener("abort", left);
        line.#hello = null;
        line.#call = 1;
        line.server = decode(m.body);
        line.#ping = setInterval(() => void line.#alive(), 15_000);
        (line.#ping as any).unref?.();
        done(line);
      };
    });
  }
  /** A line that hangs is as good as none. */
  async #alive() { const timer = setTimeout(() => this.end("the server does not answer"), 12_000); await this.call(0, DO.PING).catch(() => {}); clearTimeout(timer); }

  end(reason = "closed") {
    if (this.over !== null) return;
    this.over = reason;
    clearInterval(this.#ping);
    this.#socket.close();
    for (const w of this.#waiting.values()) w.failed(new RemoteError(reason, 0, true));
    this.#waiting.clear();
    this.#queues.clear();
    if (!this.#hello) this.#said.ended?.(reason);
  }

  /** Calls keep their order for one instance. Those of others do not wait for them. */
  call(instance: number, fn: number, body: Uint8Array = NONE, { signal, progress }: Asked = {}): Promise<Uint8Array> {
    if (this.over !== null) return Promise.reject(new RemoteError(this.over, 0, true));
    const call = this.#call = (this.#call + 1) >>> 0;
    return new Promise<Uint8Array>((done, failed) => {
      const left = () => this.#send({ kind: KIND.CANCEL, flags: LAST, fn: 0, instance, call, status: 0, body: NONE }), over = () => signal?.removeEventListener("abort", left);
      this.#waiting.set(call, { progress, parts: [], size: 0, status: 0, done: (b) => { over(); done(b); }, failed: (e) => { over(); failed(e); } });
      const q = this.#queue(instance);
      if (!q.list.length) this.#turns.push(instance);
      q.list.push({ m: { kind: KIND.CALL, flags: 0, fn, instance, call, status: 0, body }, sent: 0 });
      this.#flow();
      signal?.addEventListener("abort", left);
      if (signal?.aborted) left();
    });
  }
  /** A function of the server with a map, and its answer. */
  async ask(fn: number, request: object = {}, asked?: Asked): Promise<any> { const body = await this.call(0, fn, encode(request), asked); return body.length ? decode(body) : null; }

  #queue(instance: number) { let q = this.#queues.get(instance); if (!q) this.#queues.set(instance, (q = { list: [], credit: WINDOW })); return q; }
  #send(m: Message) { if (this.over === null && this.#socket.readyState === 1) this.#socket.send(write(m) as Uint8Array<ArrayBuffer>); }
  /** Sends what the credit lets through, one message of each instance in turn. */
  #flow() {
    for (let idle = 0; idle < this.#turns.length;) {
      const instance = this.#turns.shift()!, q = this.#queues.get(instance), first = q?.list[0];
      if (!q || !first) continue;
      const { m } = first, n = Math.min(PART, m.body.length - first.sent, q.credit);
      if (!n && m.body.length > first.sent) { this.#turns.push(instance); idle++; continue; }
      idle = 0;
      q.credit -= n;
      const last = first.sent + n === m.body.length;
      this.#send({ ...m, ...(first.sent && { kind: KIND.PART, fn: 0 }), flags: last ? LAST : 0, body: m.body.subarray(first.sent, first.sent + n) });
      first.sent += n;
      if (last) q.list.shift();
      if (q.list.length) this.#turns.push(instance);
    }
  }
  #hear(m: Message) {
    if (this.#hello) { this.#hello(m); return; }
    if (m.kind === KIND.CREDIT) { this.#queue(m.instance).credit += new DataView(m.body.buffer, m.body.byteOffset).getUint32(0, true); this.#flow(); return; }
    if (m.kind === KIND.EVENT) {
      if (m.fn === EVENT.PROGRESS) { const { share, title } = decode(m.body); this.#waiting.get(m.call)?.progress?.(share, title ?? ""); }
      else if (m.fn === EVENT.FILES) this.#said.files?.(decode(m.body).plugin);
      else if (m.fn === EVENT.PLUGINS) this.#said.plugins?.();
      return;
    }
    if (m.kind !== KIND.RETURN && !(m.kind === KIND.PART && m.fn === 1)) return;
    if (m.body.length) this.#owe(m.instance, m.body.length);
    const w = this.#waiting.get(m.call);
    if (!w) return;
    if (m.kind === KIND.RETURN) w.status = m.status;
    w.parts.push(m.body);
    w.size += m.body.length;
    if (w.size > MOST) throw new RangeError("the server sent too much");
    if (!(m.flags & LAST)) return;
    this.#waiting.delete(m.call);
    const body = w.parts.length === 1 ? m.body : join(w.parts, w.size);
    if (w.status < 0) w.failed(new RemoteError(new TextDecoder().decode(body) || `the server says ${w.status}`, w.status, w.status === STATUS.badState)); else w.done(body);
  }
  #owe(instance: number, bytes: number) {
    const n = (this.#owed.get(instance) ?? 0) + bytes;
    this.#owed.set(instance, n < WINDOW / 2 ? n : 0);
    if (n < WINDOW / 2) return;
    const body = new Uint8Array(4);
    new DataView(body.buffer).setUint32(0, n, true);
    this.#send({ kind: KIND.CREDIT, flags: LAST, fn: 0, instance, call: 0, status: 0, body });
  }
  forget(instance: number) { this.#queues.delete(instance); this.#owed.delete(instance); this.#turns = this.#turns.filter((i) => i !== instance); }
}
const join = (parts: Uint8Array[], size: number) => { const out = new Uint8Array(size); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

const OP = { CONFIGURE: 2, SET_FILE: 41 };
export const fileOf = ({ slot, name, size, sha256 }: Named) => ({ slot, name, size, uri: `asset://${sha256}` });

/** An instance in the program of an instrument. */
export class Remote {
  readonly line: Line; readonly id: number;
  private constructor(line: Line, id: number) { this.line = line; this.id = id; }
  static async make(line: Line, plugin: string, d: Descriptor, files: readonly Named[], { sampleRate, role }: { sampleRate: number; role: "processor" | "editor" }) {
    const made = new Remote(line, (await line.ask(DO.CREATE, { plugin })).instance);
    try {
      await made.control(OP.CONFIGURE, { ...configuration(d, usualBuses(d), undefined, files, { sampleRate, mode: d.process_modes[0], events: 64, points: 64 }), role, host_capabilities: role === "editor" ? ["progress"] : [] });
      for (const f of files) await made.control(OP.SET_FILE, fileOf(f));
      return made;
    } catch (e) { made.end(); throw e; }
  }
  /** The answer of an opcode as CBOR. A request may be encoded already. */
  async control(op: number, request: unknown, asked?: Asked): Promise<Uint8Array> {
    const body = request instanceof Encoded ? request.bytes : encode(request), whole = new Uint8Array(4 + body.length);
    new DataView(whole.buffer).setInt32(0, op, true);
    whole.set(body, 4);
    return this.line.call(this.id, DO.CONTROL, whole, asked);
  }
  /** Makes the sound of a phrase (spec §31.16). */
  async render(request: RenderRequest, asked?: Asked): Promise<Rendered> {
    const body = await this.line.call(this.id, DO.RENDER, encode(exact(request)), asked), v = new DataView(body.buffer, body.byteOffset, body.length);
    if (body.length < 16) throw new TypeError("the server gave no audio");
    const [lead, channels, length] = [0, 4, 8].map((at) => v.getUint32(at, true)), { sample_rate: rate } = request;
    if (![1, 2].includes(channels) || body.length !== 16 + channels * length * 4) throw new TypeError("the server gave no audio of one or two channels");
    if (length > lead + request.length + 30 * rate || lead > 10 * rate) throw new RangeError("the server gave too much audio");
    const audio = Array.from({ length: channels }, (_, c) => new Float32Array(body.slice(16 + c * length * 4, 16 + (c + 1) * length * 4).buffer));
    if (!audio.every((c) => c.every(Number.isFinite))) throw new RangeError("the server gave a sample that is not a number");
    return { audio, lead };
  }
  end() { if (this.line.over === null) { void this.line.ask(DO.DESTROY, { instance: this.id }).catch(() => {}); this.line.forget(this.id); } }
}
/** Numbers of a phrase that may be fractions go as such, so that equal phrases have equal bytes. */
const exact = (r: RenderRequest) => ({
  ...r, sample_rate: new Float(r.sample_rate),
  notes: r.notes.map((n) => ({ ...n, pitch: new Float(n.pitch), velocity: new Float(n.velocity), curves: n.curves.map((c) => ({ ...c, points: c.points.map(([at, v]) => [at, new Float(v)]) })) })),
  parameters: r.parameters.map((p) => ({ ...p, values: p.values.map((v) => new Float(v)) })),
});

/** Lets a renderer of the engine work through the server. The port speaks as `renderer.worker.ts` does. `line` gives the one that is open now. */
export function serveRenderer(port: MessagePort, plugin: string, d: Descriptor, line: () => Line, hooks: { began?(): void; share?(share: number): void; ended?(): void; stopped?(): string | null } = {}): { /** Ends what runs now. */ stop(): void } {
  let made: Remote | undefined, ended = false;
  const running = new Map<number, AbortController>(), send = (m: FromRenderer, transfer: Transferable[] = []) => { if (!ended) port.postMessage(m, transfer); }, text = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 500);
  async function render(id: number, request: RenderRequest) {
    const off = hooks.stopped?.(), stop = new AbortController();
    if (off) { send({ id, failed: off }); return; }
    running.set(id, stop);
    hooks.began?.();
    try {
      const done = await made!.render(request, { signal: stop.signal, progress(share) { hooks.share?.(share); send({ id, share }); } });
      send({ id, done }, done.audio.map((c) => c.buffer));
    } catch (e) { if ((e as RemoteError).lost) send({ broken: text(e) }); else send({ id, failed: text(e) }); }
    running.delete(id);
    hooks.ended?.();
  }
  port.onmessage = ({ data }: MessageEvent<ToRenderer>) => {
    if ("end" in data) { ended = true; running.forEach((r) => r.abort()); made?.end(); port.close(); }
    else if ("begin" in data) (async () => { made = await Remote.make(line(), plugin, d, data.begin.files, { sampleRate: data.begin.sampleRate, role: "processor" }); if (ended) made.end(); else send({ ready: true }); })().catch((e) => send({ broken: text(e) }));
    else if ("cancel" in data) running.get(data.cancel)?.abort();
    else if ("request" in data) void render(data.id, data.request);
  };
  return { stop: () => running.forEach((r) => r.abort()) };
}

const leb = (n: number) => { const out: number[] = []; do { out.push((n & 127) | (n > 127 ? 128 : 0)); n >>>= 7; } while (n); return out; };
/** The module that sounds in the engine for an instrument of a server. `remote` is `remote.wasm`, and the rest is what the instrument brings along. */
export function moduleFor(remote: Uint8Array, descriptor: Uint8Array, archive: Uint8Array): Uint8Array<ArrayBuffer> {
  const section = (name: string, body: Uint8Array) => { const own = new TextEncoder().encode(name), head = leb(own.length); return [Uint8Array.of(0, ...leb(head.length + own.length + body.length), ...head), own, body]; };
  const parts = [remote, ...section("soraoto.plugin.v1", descriptor), ...(archive.length ? section("soraoto.archive", archive) : [])];
  return join(parts, parts.reduce((n, p) => n + p.length, 0)) as Uint8Array<ArrayBuffer>;
}
