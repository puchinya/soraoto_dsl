// Speaks with a sound server (spec §71): one line for all of its instruments.
import { Encoded, Float, decode, encode } from "./cbor.ts";
import { configuration, usualBuses } from "./descriptor.ts";
import type { FromRenderer, Named, ToRenderer } from "./renderer.worker.ts";
import { type Unpack, soundOf } from "./sound.ts";
import type { Descriptor, RenderRequest, Rendered } from "./types.ts";

export const VERSION = 1, PORT = 47810;
const HEAD = 16, PART = 16 << 10, WINDOW = 1 << 20, LAST = 1, PACKED = 2, MOST = 512 << 20;
const KIND = { CALL: 1, RETURN: 2, PART: 3, CANCEL: 4, CREDIT: 5, EVENT: 6 };
/** Functions of the server itself, and from 32 on those of an instance. */
export const DO = {
  HELLO: 1, LIST_PLUGINS: 2, GET_ARCHIVE: 3, RESTART: 4, LIST_FILES: 5, READ_FILE: 6, WRITE_FILE: 7, RENAME_FILE: 8, REMOVE_FILE: 9, DOWNLOAD: 10, LIST_GRANTS: 11, REVOKE_GRANT: 12, CREATE: 13, DESTROY: 14, PING: 15, RESCAN: 16, CONFIRM: 17, RENEW_ICE: 18, RESTART_ICE: 19, MEASURE: 20, RELAY_STATUS: 21, ROUTE: 22,
  CONTROL: 32, ACTIVATE: 33, DEACTIVATE: 34, START_PROCESSING: 35, STOP_PROCESSING: 36, PROCESS: 37, RESET: 38, LATENCY: 39, TAIL: 40, RENDER: 41, RENDER_SMALL: 42, PROCESS_SMALL: 43,
};
const EVENT = { PROGRESS: 1, FILES: 2, PLUGINS: 3, WAITING: 4, SOUND: 5 };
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
export interface Server { version: number; abi: number; server: string; /** The computer. */ name: string; key?: string | null; settings: string; resources: string; /** Forms of sound that are not exact. */ codecs?: string[]; /** For a new device, and how the other devices of the user come in (spec §71.9). */ grant?: { device: Uint8Array; key: Uint8Array } | null; registration?: { room: Uint8Array; key: Uint8Array; generation: number; name: string } | null }
export interface RemotePlugin { id: string; name: string; state: "ready" | "running" | "stopped" | "broken"; reason: string | null; descriptor: Uint8Array; archive_sha256: string }
export interface Consent { at: number; url: string; sha256: string; terms: { title: string; url: string; text: string }[]; credits: string[] }
export interface RemoteFile { path: string; size: number; sha256: string; consent: Consent | null }
export interface Said { files?(plugin: string): void; plugins?(): void; ended?(reason: string): void; /** Now and then, as long as the line is there. */ alive?(): void }
export interface Asked { signal?: AbortSignal; progress?(share: number, title: string): void }

/** Sound of the window of an instrument (spec §71.5). `at` counts the samples since the window opened, with those that did not come. */
export interface WindowSound { at: number; rate: number; audio: Float32Array[] }
/** Null for what has another form. */
export function windowSound(body: Uint8Array): WindowSound | null {
  if (body.length < 24 || body.length > PART) return null;
  const v = new DataView(body.buffer, body.byteOffset, body.length), at = Number(v.getBigUint64(0, true)), rate = v.getFloat64(8, true), channels = v.getUint32(16, true), frames = v.getUint32(20, true);
  if (!Number.isSafeInteger(at) || !(rate >= 8000 && rate <= 192000) || (channels !== 1 && channels !== 2) || !frames || body.length !== 24 + channels * frames * 4) return null;
  const audio = Array.from({ length: channels }, (_, c) => Float32Array.from({ length: frames }, (_, i) => v.getFloat32(24 + (c * frames + i) * 4, true)));
  return audio.every((c) => c.every(Number.isFinite)) ? { at, rate, audio } : null;
}

interface Waiting extends Asked { done(body: Uint8Array): void; failed(e: Error): void; parts: Uint8Array[]; size: number; status: number; packed: boolean }
/** A call that goes out. It keeps its place while its content is not `ready`. */
interface Going { m: Message; sent: number; ready: boolean }
interface Queue { list: Going[]; credit: number }

/** Milliseconds: until the browser probably asks, that the user may take to decide, and that a server may take for its first answer. */
const ASKS = 1500, DECIDES = 120_000, ANSWERS = 10_000;

/** What is packed is deflate after the size. A small content is not worth it, and one that does not get smaller goes as it is. */
const LEAST = 1 << 10;
async function pack(body: Uint8Array): Promise<Uint8Array | null> {
  const parts = await through(body, new CompressionStream("deflate-raw"), body.length - 5);
  if (!parts) return null;
  const size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, body.length, true);
  return join([size, ...parts], parts.reduce((n, p) => n + p.length, 4));
}
async function unpack(body: Uint8Array): Promise<Uint8Array> {
  const size = body.length < 4 ? Infinity : new DataView(body.buffer, body.byteOffset).getUint32(0, true), parts = size <= MOST && await through(body.subarray(4), new DecompressionStream("deflate-raw"), size).catch(() => null);
  if (!parts || parts.reduce((n, p) => n + p.length, 0) !== size) throw new RemoteError("the server sent a broken content", 0);
  return join(parts, size);
}
/** Null when more than `most` bytes come out. */
async function through(body: Uint8Array, stream: GenericTransformStream, most: number): Promise<Uint8Array[] | null> {
  const parts: Uint8Array[] = [], from = (new Blob([body as Uint8Array<ArrayBuffer>]).stream().pipeThrough(stream) as ReadableStream<Uint8Array>).getReader();
  for (let n = 0; ;) {
    const { done, value } = await from.read();
    if (done) return parts;
    if ((n += value.length) > most) { void from.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
}

/** What carries the messages: a WebSocket on this computer, or a channel of WebRTC to another one. */
type Wire = WebSocket | RTCDataChannel;
/** Bytes that may wait in a channel, so that a cancel does not wait behind them. While somebody plays, the notes must not either. */
const ROOM = 256 << 10, SMALL_ROOM = 32 << 10;
const plays = (fn: number) => fn === DO.PROCESS || fn === DO.PROCESS_SMALL;
const far = (w: Wire): w is RTCDataChannel => "bufferedAmountLowThreshold" in w;

/** A line to the server. It opens once, and after its end somebody has to open another one. */
export class Line {
  server!: Server;
  over: string | null = null;
  /** Bytes of the messages of this line. */
  sent = 0; received = 0;
  #socket: Wire; #over?: () => void; #said: Said; #compress: boolean; #call = 0; #waiting = new Map<number, Waiting>(); #ping?: ReturnType<typeof setInterval>;
  #queues = new Map<number, Queue>(); #turns: number[] = []; #owed = new Map<number, number>();
  /** Instances that somebody plays. */
  #live = new Set<number>();
  /** Who hears the windows, by the instance. */
  #windows = new Map<number, (sound: WindowSound) => void>();
  #hello: ((m: Message) => void) | null = null;
  private constructor(socket: Wire, said: Said) { this.#socket = socket; this.#said = said; this.#compress = far(socket); }

  /**
   * `waiting` tells the number that the user has to compare. Without it, a site that the server does not know is refused at once.
   * `to` is an address, or a channel that is open already. `over` lets go of what belongs to the channel.
   * What goes to another computer is packed. `asks` tells that the browser probably asks the user first, as this computer itself answers at once.
   */
  static open(to: string | RTCDataChannel, { key, over, waiting, asks, signal, said = {} }: { key?: string; over?(): void; waiting?(code: string, url: string): void; asks?(): void; signal?: AbortSignal; said?: Said }): Promise<Line> {
    return new Promise((done, failed) => {
      let socket: Wire;
      try { socket = typeof to === "string" ? new WebSocket(to) : to; } catch (e) { failed(new RemoteError(String((e as Error).message), 0, true)); return; }
      const line = new Line(socket, said), compress = line.#compress;
      line.#over = over;
      const stop = (e: Error) => { signal?.removeEventListener("abort", left); clearTimeout(timer); clearTimeout(asking); line.end(e.message); line.#hello = null; failed(e); }, left = () => stop(new RemoteError("cancelled", STATUS.cancelled, true));
      const none = () => stop(new RemoteError("no answer", 0, true)), asking = setTimeout(() => asks?.(), ASKS);
      let timer = setTimeout(none, DECIDES);
      signal?.addEventListener("abort", left);
      if (signal?.aborted) { left(); return; }
      socket.binaryType = "arraybuffer";
      const begin = socket.onopen = () => {
        clearTimeout(asking); clearTimeout(timer);
        // A program that throws the first message away would let the page wait for ever.
        timer = setTimeout(none, ANSWERS);
        line.#send({ kind: KIND.CALL, flags: LAST, fn: DO.HELLO, instance: 0, call: 1, status: 0, body: encode({ version: VERSION, compress, ...(key && { key }) }) });
      };
      if (far(socket)) { line.#widen(); socket.onbufferedamountlow = () => line.#flow(); }
      socket.onclose = () => { clearTimeout(timer); if (line.#hello) stop(new RemoteError("there is no server", 0, true)); else line.end("the server is gone"); };
      // Safari does not close what it blocks.
      socket.onerror = () => { if (line.#hello) stop(new RemoteError("there is no server", 0, true)); };
      socket.onmessage = ({ data }) => { line.received += data.byteLength; try { line.#hear(read(data)); } catch (e) { line.end(String((e as Error).message)); } };
      line.#hello = (m) => {
        clearTimeout(timer);
        if (m.kind === KIND.EVENT && m.fn === EVENT.WAITING) { const w = decode(m.body); if (waiting) waiting(w.code, w.url); else stop(new RemoteError("the user has to allow this site", STATUS.cancelled)); return; }
        if (m.kind !== KIND.RETURN) return;
        if (m.status < 0) { stop(new RemoteError(new TextDecoder().decode(m.body), m.status)); return; }
        const server = decode(m.body);
        // A server from before its first complete version.
        if (typeof server.name !== "string") { stop(new RemoteError("the server is too old", STATUS.unsupported)); return; }
        signal?.removeEventListener("abort", left);
        line.#hello = null;
        line.#call = 1;
        line.server = server;
        line.#ping = setInterval(() => { void line.#alive(); said.alive?.(); }, 15_000);
        (line.#ping as any).unref?.();
        done(line);
      };
      if (far(socket) && socket.readyState === "open") begin();
    });
  }
  /** A line that hangs is as good as none. */
  async #alive(ms = 12_000) { const timer = setTimeout(() => this.end("the server does not answer"), ms); await this.call(0, DO.PING).catch(() => {}); clearTimeout(timer); }

  /** Asks at once whether the server is there, when the line may have broken off unseen. */
  look() { void this.#alive(4000); }

  end(reason = "closed") {
    if (this.over !== null) return;
    this.over = reason;
    clearInterval(this.#ping);
    this.#socket.close();
    this.#over?.();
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
      const going: Going = { m: { kind: KIND.CALL, flags: 0, fn, instance, call, status: 0, body }, sent: 0, ready: true };
      const left = () => {
        const list = this.#queues.get(instance)?.list ?? [], at = list.indexOf(going);
        // The server has not heard of it yet.
        if (at >= 0 && !going.sent) { list.splice(at, 1); const w = this.#waiting.get(call); this.#waiting.delete(call); w?.failed(new RemoteError("cancelled", STATUS.cancelled)); this.#flow(); return; }
        this.#send({ kind: KIND.CANCEL, flags: LAST, fn: 0, instance, call, status: 0, body: NONE });
      }, over = () => signal?.removeEventListener("abort", left);
      this.#waiting.set(call, { progress, parts: [], size: 0, status: 0, packed: false, done: (b) => { over(); done(b); }, failed: (e) => { over(); failed(e); } });
      if (fn === DO.START_PROCESSING) this.#live.add(instance); else if (fn === DO.STOP_PROCESSING) this.#live.delete(instance);
      this.#widen();
      const q = this.#queue(instance);
      if (!q.list.length) this.#turns.push(instance);
      q.list.push(going);
      if (this.#compress && body.length >= LEAST) {
        going.ready = false;
        void pack(body).catch(() => null).then((packed) => { if (packed) going.m = { ...going.m, flags: PACKED, body: packed }; going.ready = true; this.#flow(); });
      }
      this.#flow();
      signal?.addEventListener("abort", left);
      if (signal?.aborted) left();
    });
  }
  /** A function of the server with a map, and its answer. */
  async ask(fn: number, request: object = {}, asked?: Asked): Promise<any> { const body = await this.call(0, fn, encode(request), asked); return body.length ? decode(body) : null; }

  #queue(instance: number) { let q = this.#queues.get(instance); if (!q) this.#queues.set(instance, (q = { list: [], credit: WINDOW })); return q; }
  #send(m: Message) { if (this.over !== null || (this.#socket.readyState !== 1 && this.#socket.readyState !== "open")) return; const bytes = write(m) as Uint8Array<ArrayBuffer>; this.sent += bytes.length; this.#socket.send(bytes); }
  /** Whether the server can send sound that is not exact. */
  get small() { return this.#compress && !!this.server.codecs?.includes("opus"); }
  get #room() { return this.#live.size ? SMALL_ROOM : ROOM; }
  #widen() { if (far(this.#socket)) this.#socket.bufferedAmountLowThreshold = this.#room / 4; }
  /** Sends what the credit lets through, one message of each instance in turn. What somebody plays goes first. */
  #flow() {
    for (let idle = 0; idle < this.#turns.length;) {
      if (far(this.#socket) && this.#socket.bufferedAmount > this.#room - PART) return;
      const now = this.#turns.findIndex((i) => { const q = this.#queues.get(i), g = q?.list[0]; return g && g.ready && plays(g.m.fn) && q.credit > 0; });
      if (now > 0) this.#turns.unshift(...this.#turns.splice(now, 1));
      const instance = this.#turns.shift()!, q = this.#queues.get(instance), first = q?.list[0];
      if (!q || !first) continue;
      const { m } = first, n = Math.min(PART, m.body.length - first.sent, q.credit);
      if (!first.ready || (!n && m.body.length > first.sent)) { this.#turns.push(instance); idle++; continue; }
      idle = 0;
      q.credit -= n;
      const last = first.sent + n === m.body.length;
      this.#send({ ...m, ...(first.sent && { kind: KIND.PART, fn: 0 }), flags: (last ? LAST : 0) | (first.sent ? 0 : m.flags), body: m.body.subarray(first.sent, first.sent + n) });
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
      // A window opens only for a page on the same computer.
      else if (m.fn === EVENT.SOUND && !far(this.#socket)) { const heard = this.#windows.get(m.instance), sound = heard && windowSound(m.body); if (sound) heard(sound); }
      return;
    }
    if (m.kind !== KIND.RETURN && !(m.kind === KIND.PART && m.fn === 1)) return;
    if (m.body.length) this.#owe(m.instance, m.body.length);
    const w = this.#waiting.get(m.call);
    if (!w) return;
    if (m.kind === KIND.RETURN) { w.status = m.status; w.packed = !!(m.flags & PACKED); }
    w.parts.push(m.body);
    w.size += m.body.length;
    if (w.size > MOST) throw new RangeError("the server sent too much");
    if (!(m.flags & LAST)) return;
    this.#waiting.delete(m.call);
    const body = w.parts.length === 1 ? m.body : join(w.parts, w.size);
    if (w.status < 0) w.failed(new RemoteError(new TextDecoder().decode(body) || `the server says ${w.status}`, w.status, w.status === STATUS.badState));
    else if (!w.packed) w.done(body);
    else if (this.#compress) unpack(body).then(w.done, w.failed);
    else w.failed(new RemoteError("the server packs what nobody asked it to pack", 0));
  }
  #owe(instance: number, bytes: number) {
    const n = (this.#owed.get(instance) ?? 0) + bytes;
    this.#owed.set(instance, n < WINDOW / 2 ? n : 0);
    if (n < WINDOW / 2) return;
    const body = new Uint8Array(4);
    new DataView(body.buffer).setUint32(0, n, true);
    this.#send({ kind: KIND.CREDIT, flags: LAST, fn: 0, instance, call: 0, status: 0, body });
  }
  /** Hears the sound of the window of an instance, until that ends. */
  window(instance: number, heard: (sound: WindowSound) => void) { this.#windows.set(instance, heard); }
  forget(instance: number) { this.#windows.delete(instance); this.#live.delete(instance); this.#widen(); this.#queues.delete(instance); this.#owed.delete(instance); this.#turns = this.#turns.filter((i) => i !== instance); }
}
const join = (parts: Uint8Array[], size: number) => { const out = new Uint8Array(size); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };

/** What a measuring of the line may send and receive (spec §71.4), and what it takes at least. */
export const MOST_MEASURED = 2_000_000, LEAST_MEASURED = 256 << 10;
/** Bytes of one answer, the most answers on their way, milliseconds of the whole and of a time that tells the speed, and bytes per second that nobody needs to know better. */
const NOISE = 16 << 10, ALONG = 16, TAKES = 3000, TELLS = 500, FAST = 2_500_000;
/** Times are in milliseconds and `speed` in bytes per second, null when too little came. `used` counts both ways, with what was asked for and may still come. */
export interface Measured { trip: number; speed: number | null; used: number }
/** Measures the line. `signal` ends it early; what was found until then is the answer. */
export async function measure(line: Line, { signal, used: tell }: { signal?: AbortSignal; used?(bytes: number): void } = {}): Promise<Measured> {
  const begin = performance.now(), request = encode({ size: NOISE }), one = 2 * HEAD + request.length + NOISE;
  let used = 0;
  const over = () => signal?.aborted || performance.now() - begin >= TAKES, uses = (n: number) => { used += n; tell?.(used); };
  let first = 0, last = 0, came = 0, asked = 0, along = 0, most = 4;
  const speed = () => (came > NOISE && last > first ? (came - NOISE) / (last - first) * 1000 : null), known = () => came >= LEAST_MEASURED && (last - first >= TELLS || (speed() ?? Infinity) >= FAST);
  // A line that hangs ends as any other.
  let end = () => {};
  const ended = new Promise<void>((done) => { end = done; }), timer = setTimeout(end, TAKES), trips: number[] = [];
  signal?.addEventListener("abort", end);
  try {
    while (trips.length < 5 && !over()) { const t = performance.now(); uses(2 * HEAD); if (await Promise.race([line.call(0, DO.PING), ended])) trips.push(performance.now() - t); }
    await Promise.race([ended, new Promise<void>((done, failed) => {
      const more = () => {
        if (over() || known() || (!along && used + one + CREDITS > MOST_MEASURED)) { done(); return; }
        while (along < most && used + one + CREDITS <= MOST_MEASURED) {
          // What comes first tells no speed, and until enough came the rest is not asked for.
          if (asked >= LEAST_MEASURED && came < LEAST_MEASURED) break;
          along++; asked += NOISE; uses(one);
          line.call(0, DO.MEASURE, request).then((body) => {
            along--; last = performance.now(); first ||= last; came += body.length; most = Math.min(ALONG, most + 1);
            more();
          }, failed);
        }
      };
      more();
    })]);
  } finally { clearTimeout(timer); signal?.removeEventListener("abort", end); }
  trips.sort((a, b) => a - b);
  return { trip: trips[trips.length >> 1] ?? 0, speed: speed(), used };
}
/** All credits that one measuring can send. */
const CREDITS = Math.ceil(MOST_MEASURED / (WINDOW / 2)) * (HEAD + 4);

/** Seconds of sound to have before a song plays that a user can choose. */
export const BUFFERS = [1, 2, 3, 5, 10, 15, 20, 30, 60];
/** A long phrase in seconds. */
const PHRASE = 8;
/** Of exact sound, and of sound with this many bits per second. The bit rate is a mean. */
export const soundBytes = (bitrate?: number) => (bitrate ? bitrate / 8 * 1.25 : 100_000);
/** What to choose on a line like this: enough for two long phrases on their way. Null when sound comes slower than it is heard, so that no fixed time suffices. */
export function bufferFor({ trip, speed }: Pick<Measured, "trip" | "speed">, sound = soundBytes()): number | null {
  if (speed === null || speed <= sound) return null;
  const needs = 1 + 2 * (trip / 1000 + PHRASE * sound / speed);
  return BUFFERS.find((b) => b >= needs) ?? BUFFERS.at(-1)!;
}

const OP = { CONFIGURE: 2, SET_FILE: 41 };
export const fileOf = ({ slot, name, size, sha256 }: Named) => ({ slot, name, size, uri: `asset://${sha256}` });

/** How sound comes that is not exact: bits per second, and what reads it. */
export interface Small { bitrate: number; unpack: Unpack }
const withRate = (bitrate: number, body: Uint8Array) => { const out = new Uint8Array(4 + body.length); new DataView(out.buffer).setUint32(0, bitrate, true); out.set(body, 4); return out; };

/** An instance in the program of an instrument. */
export class Remote {
  readonly line: Line; readonly id: number;
  private constructor(line: Line, id: number) { this.line = line; this.id = id; }
  static async make(line: Line, plugin: string, d: Descriptor, files: readonly Named[], { sampleRate, role, mode = d.process_modes[0], frames }: { sampleRate: number; role: "processor" | "editor"; mode?: string; /** The most of one block. */ frames?: number }) {
    const made = new Remote(line, (await line.ask(DO.CREATE, { plugin })).instance);
    try {
      await made.control(OP.CONFIGURE, { ...configuration(d, usualBuses(d), undefined, files, { sampleRate, mode, events: 64, points: 64 }), ...(frames && { max_frames: frames }), role, host_capabilities: role === "editor" ? ["progress"] : [] });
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
  async render(request: RenderRequest, asked?: Asked, small?: Small): Promise<Rendered> {
    const body = encode(exact(request)), answer = await (small && this.line.small ? this.line.call(this.id, DO.RENDER_SMALL, withRate(small.bitrate, body), asked) : this.line.call(this.id, DO.RENDER, body, asked));
    return soundOf(answer, request.sample_rate, request.length + 30 * request.sample_rate, small?.unpack, request.notes.length, request.outputs);
  }
  /** Makes the next blocks (spec §71.5). Without a bit rate the answer has the blocks as they went out, with their sound. */
  process(blocks: Uint8Array, bitrate?: number) { return bitrate ? this.line.call(this.id, DO.PROCESS_SMALL, withRate(bitrate, blocks)) : this.line.call(this.id, DO.PROCESS, blocks); }
  /** Begins and ends a row of blocks. */
  start() { return this.#both(DO.ACTIVATE, DO.START_PROCESSING); }
  stop() { return this.#both(DO.STOP_PROCESSING, DO.DEACTIVATE); }
  /** They keep their order, so what comes next need not wait for the answers. */
  #both(...calls: number[]) { return Promise.all(calls.map((fn) => this.line.call(this.id, fn))); }
  end() { if (this.line.over === null) { void this.line.ask(DO.DESTROY, { instance: this.id }).catch(() => {}); this.line.forget(this.id); } }
}
/** Numbers of a phrase that may be fractions go as such, so that equal phrases have equal bytes. */
const exact = (r: RenderRequest) => ({
  ...r, sample_rate: new Float(r.sample_rate),
  notes: r.notes.map((n) => ({ ...n, pitch: new Float(n.pitch), velocity: new Float(n.velocity), curves: n.curves.map((c) => ({ ...c, points: c.points.map(([at, v]) => [at, new Float(v)]) })) })),
  parameters: r.parameters.map((p) => ({ ...p, values: p.values.map((v) => new Float(v)) })),
  timeline: r.timeline && {
    ...r.timeline, tempo: { ...r.timeline.tempo, values: r.timeline.tempo.values.map((v) => new Float(v)) },
    position: r.timeline.position && { beat: new Float(r.timeline.position.beat), bar_beat: new Float(r.timeline.position.bar_beat) },
  },
});

/** Lets a renderer of the engine work through the server. The port speaks as `renderer.worker.ts` does. `line` gives the one that is open now. */
export function serveRenderer(port: MessagePort, plugin: string, d: Descriptor, line: () => Line, hooks: { began?(): void; share?(share: number): void; ended?(): void; stopped?(): string | null; /** Sound need not be exact. */ small?: Small } = {}): { /** Ends what runs now. */ stop(): void } {
  let made: Remote | undefined, ended = false;
  const { small } = hooks, running = new Map<number, AbortController>(), send = (m: FromRenderer, transfer: Transferable[] = []) => { if (!ended) port.postMessage(m, transfer); }, text = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 500);
  async function render(id: number, request: RenderRequest) {
    const off = hooks.stopped?.(), stop = new AbortController();
    if (off) { send({ id, failed: off }); return; }
    running.set(id, stop);
    hooks.began?.();
    try {
      const done = await made!.render(request, { signal: stop.signal, progress(share) { hooks.share?.(share); send({ id, share }); } }, small);
      send({ id, done }, [done, ...(done.outputs ?? [])].flatMap(({ audio }) => audio.map((c) => c.buffer)));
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
