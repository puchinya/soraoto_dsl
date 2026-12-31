// Reaches a sound server on another computer (spec §71.9): the handshake through a broker that nobody has to trust, and the WebRTC line.
import { decode, encode } from "./cbor.ts";
import { DO, type Line } from "./remote.ts";

export const BROKER = "wss://link.soraoto.app";
export type Kind = "pair" | "registration" | "device";
export interface Grant { device: Uint8Array; key: Uint8Array }
export interface Registration { room: Uint8Array; key: Uint8Array; generation: number; name: string }
/** `reason`: why there is no relay. */
export interface Relay { servers: { urls: string[]; username: string | null; credential: string | null }[]; until: number | null; reason: string | null }
/** `relay`: why it cannot be used. `usage` is an estimate for this month, in bytes. */
export interface RelayStatus { relay: string | null; usage: { used: number; cap: number; until: number; checked: number | null } | null }

/** `away`: the computer is not there. `noWay`: the two found no way to each other. `unknown`: it does not know the key. */
export type Why = "away" | "unknown" | "busy" | "full" | "version" | "many" | "noWay" | "broker" | "broken" | "cancelled";
export class LinkError extends Error { why: Why; relay: string | null; constructor(why: Why, relay: string | null = null) { super(`no link: ${why}`); this.why = why; this.relay = relay; } }

/** Milliseconds that everything until the line is open may take, and before its end that a credential is renewed. */
const SHAKES = 30_000, EARLY = 15 * 60_000, GATHERS = 10_000, AGAIN = 60_000;
type Bytes = Uint8Array<ArrayBuffer>;
const text = (t: string) => new TextEncoder().encode(t);
const join = (...parts: Uint8Array[]): Bytes => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
export const base64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const unbase = (t: string): Bytes => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
/** What a QR code says: the part of its address after the site. */
export function pairIn(address: string): { room: string; secret: Uint8Array } | undefined {
  const found = /#pair=1\.([\w-]{43})\.([\w-]{22})$/.exec(address.trim());
  return found ? { room: found[1], secret: unbase(found[2]) } : undefined;
}

/** Closes and opens what goes through the broker. Each side has its own key and counts by itself. */
export class Seal {
  #own: CryptoKey; #other: CryptoKey; #sent = 0; #came = 0;
  private constructor(own: CryptoKey, other: CryptoKey) { this.#own = own; this.#other = other; }
  static async of({ key, kind, room, device, own, other }: { key: Uint8Array; kind: Kind; room: Uint8Array; device?: Uint8Array; own: Uint8Array; other: Uint8Array }) {
    const base = await crypto.subtle.importKey("raw", key as Bytes, "HKDF", false, ["deriveBits"]);
    const bits = await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: join(own, other), info: join(text("soraoto link 1 "), text(kind), room, device ?? new Uint8Array()) }, base, 512);
    const [a, b] = await Promise.all([0, 32].map((at) => crypto.subtle.importKey("raw", bits.slice(at, at + 32), "AES-GCM", false, at ? ["decrypt"] : ["encrypt"])));
    return new Seal(a, b);
  }
  async close(body: Uint8Array) { return new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: count(this.#sent++) }, this.#own, body as Bytes)); }
  async open(body: Uint8Array) { return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: count(this.#came++) }, this.#other, body as Bytes)); }
}
const count = (n: number) => { const out = new Uint8Array(12); new DataView(out.buffer).setBigUint64(4, BigInt(n), true); return out; };

const serversOf = (r: Relay): RTCIceServer[] => r.servers.map(({ urls, username, credential }) => ({ urls, ...(username && credential && { username, credential }) }));
const whyOf = (refusal: unknown): Why => (refusal === "unknown" || refusal === "busy" || refusal === "full" || refusal === "version" ? refusal : "broken");

export interface Dialed { pc: RTCPeerConnection; channel: RTCDataChannel; relay: Relay }
/** Opens a line to the owner of a room. The key shows who this is, and nobody on the way can read or change what the two say. */
export async function dial({ broker = BROKER, room, kind, key, device, name, signal }: { broker?: string; room: string; kind: Kind; key: Uint8Array; device?: Uint8Array; name: string; signal?: AbortSignal }): Promise<Dialed> {
  let over: LinkError | null = null, wake = () => {}, pc: RTCPeerConnection | undefined, refused: Why = "busy", relay: Relay | undefined;
  const got: Uint8Array[] = [], socket = new WebSocket(`${broker}/v1/rooms/${room}`), end = (e: LinkError) => { over ??= e; wake(); };
  socket.binaryType = "arraybuffer";
  socket.onmessage = ({ data }) => { got.push(new Uint8Array(data)); wake(); };
  socket.onclose = ({ code }) => end(new LinkError(code === 4404 ? "away" : code === 4403 ? refused : code === 4429 ? "many" : "broker"));
  socket.onopen = () => wake();
  const left = () => end(new LinkError("cancelled")), timer = setTimeout(() => end(new LinkError(pc ? "noWay" : "broker", relay?.reason)), SHAKES);
  signal?.addEventListener("abort", left);
  if (signal?.aborted) left();
  const until = async (ready: () => boolean) => { while (!ready()) { if (over) throw over; await new Promise<void>((done) => { wake = done; }); } if (over) throw over; };
  const next = async () => { await until(() => got.length > 0); return got.shift()!; };
  try {
    await until(() => socket.readyState === 1);
    const own = crypto.getRandomValues(new Uint8Array(16));
    socket.send(encode({ version: 1, kind, device: device ?? null, nonce: own }) as Bytes);
    const hello = decode(await next());
    if (hello.refuse) throw new LinkError(whyOf(hello.refuse));
    // From here on a wrong key is the reason to end it.
    refused = "unknown";
    const seal = await Seal.of({ key, kind, room: unbase(room), device, own, other: hello.nonce });
    const hear = async () => { const b = await next(); try { return decode(await seal.open(b)); } catch { throw new LinkError("broken"); } };
    // The numbers have to go out in their order.
    let last = Promise.resolve();
    const say = (value: object) => { last = last.then(async () => { const b = await seal.close(encode(value)); if (socket.readyState === 1) socket.send(b); }); };
    say({ name: name.slice(0, 60) });
    const first = await hear();
    if (first.refuse) throw new LinkError(whyOf(first.refuse));
    const servers: Relay = relay = first.relay, made = pc = new RTCPeerConnection({ iceServers: serversOf(servers) }), channel = made.createDataChannel("line", { ordered: true });
    let open = false;
    channel.binaryType = "arraybuffer";
    channel.onopen = () => { open = true; wake(); };
    made.onicecandidate = ({ candidate }) => { if (!candidate) say({ candidate: null }); else if (candidate.candidate) say({ candidate: candidate.candidate }); };
    made.onconnectionstatechange = () => { if (made.connectionState === "failed") end(new LinkError("noWay", servers.reason)); };
    const offer = await made.createOffer();
    say({ offer: offer.sdp! });
    await made.setLocalDescription(offer);
    // The broker may go as soon as the line is there.
    while (true) {
      try { await until(() => open || got.length > 0); } catch (e) { if (open) break; throw e; }
      if (open) break;
      const said = await hear();
      if (said.answer) await made.setRemoteDescription({ type: "answer", sdp: said.answer });
      else if (said.candidate) await made.addIceCandidate({ candidate: said.candidate, sdpMid: "0", sdpMLineIndex: 0 }).catch(() => {});
    }
    made.onicecandidate = made.onconnectionstatechange = null;
    return { pc: made, channel, relay: servers };
  } catch (e) { pc?.close(); throw e instanceof LinkError ? e : new LinkError("broken"); }
  finally { clearTimeout(timer); signal?.removeEventListener("abort", left); socket.onclose = null; socket.close(); }
}

/** How much of the relay the computer of a room has used. The broker counts it, so the sound server is not asked. */
export function relayStatus(room: string, broker = BROKER): Promise<RelayStatus> {
  return new Promise((done) => {
    const socket = new WebSocket(`${broker}/v1/rooms/${room}/usage`), end = (s: RelayStatus) => { clearTimeout(timer); socket.onclose = null; socket.close(); done(s); };
    const none = () => end({ relay: "unreachable", usage: null }), timer = setTimeout(none, GATHERS);
    socket.binaryType = "arraybuffer";
    socket.onmessage = ({ data }) => { try { end(decode(new Uint8Array(data))); } catch { none(); } };
    socket.onclose = none;
  });
}

/** The way that a line takes, as the server says (spec §71.9). */
export type Route = "lan" | "direct" | "relay";

/** Gets new credentials before the old ones end, and looks for the ways again with them. The line stays. Returns what stops it. */
export function keepRelay(line: Line, { pc, relay }: Dialed, told: (reason: string | null, ends: number | null) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined, over = false;
  const plan = (until: number | null, wait = until === null ? 0 : until - EARLY - Date.now()) => { if (!over && until !== null) timer = setTimeout(() => void renew(until), Math.max(1000, wait)); };
  async function renew(ends: number) {
    try {
      const next = decode(await line.call(0, DO.RENEW_ICE)) as Relay;
      // A way without the relay goes on without them.
      if (next.until === null) { told(next.reason, ends); if (Date.now() < ends) plan(ends, AGAIN); return; }
      pc.setConfiguration({ iceServers: serversOf(next) });
      const gathered = new Promise<void>((done) => { const look = () => { if (pc.iceGatheringState === "complete") done(); }; pc.addEventListener("icegatheringstatechange", look); setTimeout(done, GATHERS); });
      await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
      await gathered;
      const { answer } = await line.ask(DO.RESTART_ICE, { offer: pc.localDescription!.sdp });
      await pc.setRemoteDescription({ type: "answer", sdp: answer });
      told(null, null);
      plan(next.until);
    } catch { if (line.over === null && Date.now() < ends) plan(ends, AGAIN); }
  }
  plan(relay.until);
  return () => { over = true; clearTimeout(timer); };
}
