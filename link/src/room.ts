import { DurableObject } from "cloudflare:workers";
import { decode, encode } from "../../engine/host/cbor.ts";
import { hashCode, readCode } from "./code.ts";
import type { Env } from "./env.ts";
import { issue, standing, STUN, type Relay, type Standing } from "./relay.ts";

const LARGEST = 64 * 1024, DEVICES = 8, STRANGERS = 8, OWN_MS = 10_000;
const DEVICE_MESSAGES = 200, DEVICE_BYTES = 1024 * 1024, OWNER_MESSAGES = 600;
const WRONG = 5, WRONG_MS = 15 * 60_000, ISSUES = 30, HOUR = 3_600_000;

/** What a line has to remember while the object sleeps. */
type Owner = { is: "owner"; room: string; net: string; since: number; seen: number; state: "new" | "asked" | "ready" | "gone"; next: number };
type Device = { is: "device"; since: number; n: number; messages: number; bytes: number; gone: boolean };
type Line = Owner | Device;
type Count = { n: number; since: number };

const line = (ws: WebSocket) => ws.deserializeAttachment() as Line;
const room = async (secret: Uint8Array) => {
  const head = new TextEncoder().encode("soraoto link room"), all = new Uint8Array(head.length + secret.length);
  all.set(head); all.set(secret, head.length);
  const b = new Uint8Array(await crypto.subtle.digest("SHA-256", all));
  return btoa(String.fromCharCode(...b)).replaceAll("+", "-").replaceAll("/", "_").replace("=", "");
};

/** A refusal has to be a WebSocket that closes: a browser cannot see the status of a failed one. */
export function reject(code: number) {
  const { 0: client, 1: server } = new WebSocketPair();
  server.accept();
  server.close(code);
  return new Response(null, { status: 101, webSocket: client });
}

/** One room: the line of its owner, and those of the devices that want to talk to it. Sleeps between messages. */
export class Room extends DurableObject<Env> {
  /** The messages of the owner in this minute. Forgotten in sleep, which only a quiet owner allows. */
  heard: Count = { n: 0, since: 0 };

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  async fetch(request: Request) {
    const [, , , id, owner] = new URL(request.url).pathname.split("/"), now = Date.now();
    if (!owner) {
      const host = this.owner();
      if (host && Math.max((line(host) as Owner).seen, this.ctx.getWebSocketAutoResponseTimestamp(host)?.getTime() ?? 0) < now - Number(this.env.SILENT_SECONDS) * 1000) this.lose(host, 1001);
      if (!this.owner()) return reject(4404);
      if (this.devices().length >= DEVICES) return reject(4429);
    } else {
      // The oldest goes, not the newest, or strangers could keep the owner out.
      const strangers = this.open("owner").filter(ws => (line(ws) as Owner).state !== "ready");
      if (strangers.length >= STRANGERS) this.lose(strangers.reduce((a, c) => line(a).since <= line(c).since ? a : c), 4429);
    }
    const { 0: client, 1: server } = new WebSocketPair();
    if (owner) {
      this.ctx.acceptWebSocket(server, ["owner"]);
      this.keep(server, { is: "owner", room: id, net: request.headers.get("x-network") ?? "", since: now, seen: now, state: "new", next: 1 });
    } else {
      const host = this.owner()!, o = line(host) as Owner, n = o.next;
      this.ctx.acceptWebSocket(server, ["device"]);
      this.keep(server, { is: "device", since: now, n, messages: 0, bytes: 0, gone: false });
      this.keep(host, { ...o, next: n + 1 });
      this.tell(host, { joined: n });
    }
    await this.watch();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    const l = line(ws);
    if (l.is === "device" ? l.gone : l.state === "gone") return;
    if (typeof message === "string") return this.lose(ws, 1008);
    if (message.byteLength > LARGEST) return this.lose(ws, 4429);
    if (l.is === "device") return this.fromDevice(ws, l, new Uint8Array(message));
    const now = Date.now();
    if (now - this.heard.since > 60_000) this.heard = { n: 0, since: now };
    if (++this.heard.n > OWNER_MESSAGES) return this.lose(ws, 4429);
    let v: Record<string, unknown>;
    try { v = decode(new Uint8Array(message)); } catch { return this.lose(ws, 1008); }
    if (typeof v !== "object" || v === null) return this.lose(ws, 1008);
    if (l.state !== "ready") {
      if (l.state === "new" && v.own instanceof Uint8Array && v.own.length === 32) return this.own(ws, l, v.own);
      return this.lose(ws, 4401);
    }
    this.keep(ws, { ...l, seen: now });
    if (Number.isInteger(v.peer) && v.data instanceof Uint8Array) this.device(v.peer)?.send(v.data);
    else if (Number.isInteger(v.left)) { const d = this.device(v.left); if (d) this.lose(d, 4403, false); }
    else if (Number.isInteger(v.relay)) this.tell(ws, { relay: v.relay, value: await this.relay(l) });
    else if (v.status === true) this.tell(ws, { status: await this.status(l.room) });
    else if (typeof v.code === "string") {
      let reason: string | null;
      // The owner cannot know what became of its code, so it has to ask again.
      try { reason = await this.register(l, v.code); } catch { return this.lose(ws, 1011); }
      this.tell(ws, reason ? { code: false, reason } : { code: true, reason: null });
    } else this.lose(ws, 1008);
  }

  async webSocketClose(ws: WebSocket) { this.left(ws); }
  async webSocketError(ws: WebSocket) { this.left(ws); }

  async alarm() {
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) if (this.due(ws) <= now) this.lose(ws, line(ws).is === "device" ? 4429 : 4401);
    await this.watch();
  }

  /** The secret of the room makes a line its owner, and only then does the last owner go. */
  async own(ws: WebSocket, l: Owner, secret: Uint8Array) {
    this.keep(ws, { ...l, state: "asked" });
    const mine = await room(secret) === l.room, status = mine ? await this.status(l.room) : null;
    // It may have broken off, or spoken out of turn, in the meantime.
    if (ws.readyState !== WebSocket.OPEN || (line(ws) as Owner).state !== "asked") return;
    if (!mine) return this.lose(ws, 4401);
    const last = this.owner();
    if (last) this.lose(last, 4409);
    this.keep(ws, { ...l, state: "ready", seen: Date.now() });
    this.tell(ws, { ready: status });
  }

  async status(room: string): Promise<Standing> {
    try { const { relay, usage } = await standing(this.env, room); return { relay, usage }; } catch { return { relay: "unknown", usage: null }; }
  }

  fromDevice(ws: WebSocket, l: Device, data: Uint8Array) {
    const next = { ...l, messages: l.messages + 1, bytes: l.bytes + data.length }, host = this.owner();
    if (next.messages > DEVICE_MESSAGES || next.bytes > DEVICE_BYTES) return this.lose(ws, 4429);
    if (!host) return this.lose(ws, 4404);
    this.keep(ws, next);
    this.tell(host, { peer: l.n, data });
  }

  async relay(l: Owner): Promise<Relay> {
    const none = (reason: string): Relay => ({ servers: STUN, until: null, reason });
    try {
      const { relay, code } = await standing(this.env, l.room);
      if (relay || !code) return none(relay ?? "none");
      if (!this.count("issues", ISSUES, HOUR) || !(await this.env.ISSUES.limit({ key: l.net })).success) return none("many");
      return await issue(this.env, code, l.room) ?? none("unreachable");
    } catch { return none("unknown"); }
  }

  /** `null` when the room is registered now, or why it is not. */
  async register(l: Owner, typed: string) {
    const { DB } = this.env, mine = () => DB.prepare("SELECT 1 FROM codes WHERE room = ?").bind(l.room).first();
    // The answer may have been lost on the way, so asking again is not a mistake.
    if (await mine()) return null;
    // Counted before it is known to be wrong, or many could be tried at once.
    if (!this.count("wrong", WRONG, WRONG_MS) || !(await this.env.CODES.limit({ key: l.net })).success) return "many";
    if (!readCode(typed)) return "wrong";
    const hash = await hashCode(typed), now = Date.now();
    // A code is for one sound server at a time. The newest has it, and the credentials of the last are taken back.
    const [was, moved] = await DB.batch<{ room: string | null }>([
      DB.prepare("SELECT room FROM codes WHERE hash = ?").bind(hash),
      DB.prepare("UPDATE OR IGNORE codes SET room = ?, used = ? WHERE hash = ? AND revoked IS NULL AND (room IS NOT NULL OR expires > ?)").bind(l.room, now, hash, now),
      DB.prepare("UPDATE credentials SET ended = ? WHERE ended IS NULL AND code = (SELECT id FROM codes WHERE hash = ? AND room = ?)").bind(now, hash, l.room),
    ]);
    if (!was.results.length) return "wrong";
    // It may have moved on already, but then this room is told so in its turn.
    if (!moved.meta.changes && !await mine()) return "expired";
    this.ctx.storage.kv.delete("wrong");
    const last = was.results[0].room;
    // It has lost the relay already, so a failure here undoes nothing.
    if (last && last !== l.room) try { await this.env.ROOMS.getByName(last).replaced(); } catch { /* As above. */ }
    return null;
  }

  /** Another sound server uses the code of this one now. */
  replaced() { const ws = this.owner(); if (ws) this.lose(ws, 4410); }

  /** Whether one more is allowed. The window begins with its first. */
  count(what: string, most: number, ms: number) {
    const { kv } = this.ctx.storage, now = Date.now(), was = kv.get<Count>(what), c = was && now - was.since < ms ? was : { n: 0, since: now };
    if (c.n >= most) return false;
    kv.put(what, { ...c, n: c.n + 1 });
    return true;
  }

  open(tag: "owner" | "device") { return this.ctx.getWebSockets(tag).filter(ws => ws.readyState === WebSocket.OPEN); }
  owner() { return this.open("owner").find(ws => (line(ws) as Owner).state === "ready"); }
  devices() { return this.open("device").filter(ws => !(line(ws) as Device).gone); }
  device(n: unknown) { return this.devices().find(ws => (line(ws) as Device).n === n); }
  keep(ws: WebSocket, l: Line) { ws.serializeAttachment(l); }
  tell(ws: WebSocket, v: unknown) { if (ws.readyState === WebSocket.OPEN) ws.send(encode(v)); }

  /** Closes a line, and tells whoever was on the other side unless they asked for it. */
  lose(ws: WebSocket, code: number, tell = true) {
    this.left(ws, tell);
    try { ws.close(code); } catch { /* It is closed already. */ }
  }

  left(ws: WebSocket, tell = true) {
    const l = line(ws);
    if (l.is === "device") {
      if (l.gone) return;
      this.keep(ws, { ...l, gone: true });
      const host = this.owner();
      if (tell && host) this.tell(host, { left: l.n });
    } else {
      this.keep(ws, { ...l, state: "gone" });
      // Whoever waits for an answer will not get one from the next owner.
      if (l.state === "ready") for (const d of this.devices()) this.lose(d, 4404);
    }
  }

  /** When a line has had its time. An owner has as long as it likes. */
  due(ws: WebSocket) {
    const l = line(ws);
    if (ws.readyState !== WebSocket.OPEN) return Infinity;
    if (l.is === "device") return l.gone ? Infinity : l.since + Number(this.env.DEVICE_SECONDS) * 1000;
    return l.state === "new" || l.state === "asked" ? l.since + OWN_MS : Infinity;
  }

  /** An alarm lets the object sleep, which a timer would not. */
  async watch() {
    const at = Math.min(...this.ctx.getWebSockets().map(ws => this.due(ws)));
    if (at === Infinity) return;
    const was = await this.ctx.storage.getAlarm();
    if (was === null || was > at) await this.ctx.storage.setAlarm(at);
  }
}
