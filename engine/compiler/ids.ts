// Stable identities and random numbers. Both come from SHA-256 of a deterministic encoding (spec §19.1, §19.6).
// The browser only has an asynchronous SHA-256, so this file has its own.
import { encode } from "../host/cbor.ts";

const K = new Uint32Array(64), H = new Uint32Array(8);
{
  // Fractional parts of the cube and square roots of the first primes.
  const root = (p: number, k: bigint) => { const n = BigInt(p) << (32n * k); let x = BigInt(Math.floor(p ** (1 / Number(k)) * 2 ** 32)); while (x ** k > n) x--; while ((x + 1n) ** k <= n) x++; return Number(x & 0xffffffffn); };
  for (let p = 2, i = 0; i < 64; p++) {
    let prime = true;
    for (let q = 2; q * q <= p; q++) if (p % q === 0) prime = false;
    if (!prime) continue;
    if (i < 8) H[i] = root(p, 2n);
    K[i++] = root(p, 3n);
  }
}
const w = new Uint32Array(64);
export function sha256(bytes: Uint8Array): Uint8Array {
  const length = bytes.length, blocks = new Uint8Array(((length + 72) >> 6) << 6), view = new DataView(blocks.buffer), h = Uint32Array.from(H);
  blocks.set(bytes);
  blocks[length] = 0x80;
  view.setUint32(blocks.length - 8, Math.floor(length / 2 ** 29));
  view.setUint32(blocks.length - 4, length << 3);
  for (let at = 0; at < blocks.length; at += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(at + i * 4);
    for (let i = 16; i < 64; i++) {
      const a = w[i - 15], b = w[i - 2];
      w[i] = w[i - 16] + w[i - 7] + (((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3)) + (((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10));
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let i = 0; i < 64; i++) {
      const t = (k + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
      const u = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g; g = f; f = e; e = (d + t) | 0; d = c; c = b; b = a; a = (t + u) | 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += k;
  }
  const out = new Uint8Array(32), words = new DataView(out.buffer);
  h.forEach((x, i) => words.setUint32(i * 4, x));
  return out;
}

/** Identity of an event. The hash is only made when something needs it. */
export class EventId {
  /** What is hashed. The same text means the same identity. */
  readonly text: string;
  #payload: () => unknown[];
  #bytes: Uint8Array | undefined;
  constructor(text: string, payload: () => unknown[]) { this.text = text; this.#payload = payload; }
  get bytes() { return (this.#bytes ??= sha256(encode(this.#payload())).slice(0, 16)); }
  get hex() { return [...this.bytes].map((b) => b.toString(16).padStart(2, "0")).join(""); }

  /** An event of the text: section, occurrence, part, voice, region, lane, bar, index, tone. */
  static written(...place: [string, number, string, string, string, string, number, number, number]) { return new EventId(place.join("\x00"), () => ["soraoto-event-id-v1", ...place]); }
  /** An event that a macro makes from another one, or from none. */
  static derived(macro: string, stage: number, from: EventId | null, ordinal: number) {
    return new EventId(`${from?.text ?? ""}\x01${macro}\x00${stage}\x00${ordinal}`, () => ["soraoto-derived-event-id-v1", macro, stage, from?.bytes ?? null, ordinal]);
  }
  static lyric(first: EventId, verse: number) { return new EventId(`${first.text}\x02${verse}`, () => ["soraoto-lyric-unit-id-v1", first.bytes, verse]); }
}

/** What a random number may depend on. A tuple stands for the tuples of the specification's own formulas. */
export type Key = boolean | number | string | EventId | Key[] | { tuple: Key[] };
const wire = (k: Key): unknown => typeof k === "boolean" ? { t: "bool", v: k } : typeof k === "number" ? { t: "int", v: k } : typeof k === "string" ? { t: "string", v: k }
  : k instanceof EventId ? { t: "event_id", v: k.bytes } : Array.isArray(k) ? { t: "list", v: k.map(wire) } : { t: "tuple", v: k.tuple.map(wire) };
/** The same text means the same key. */
const textOf = (k: Key): string => typeof k === "string" ? `s${k.length}:${k}` : typeof k === "number" ? `n${k};` : typeof k === "boolean" ? `b${k};` : k instanceof EventId ? `e${k.text.length}:${k.text}` : Array.isArray(k) ? `[${k.map(textOf).join("")}]` : `(${k.tuple.map(textOf).join("")})`;
/** While a song is edited, nearly all numbers are those of the time before. Two halves, so that what is not used goes away. */
let known = new Map<string, number>(), older = new Map<string, number>();
const KNOWN = 60_000;
/** A number in 0..1, without 1. The same seed and key always give the same number. */
export function random(seed: number, key: Key): number {
  const text = `${seed}\x00${textOf(key)}`;
  let v = known.get(text);
  if (v === undefined) {
    if (known.size >= KNOWN) { older = known; known = new Map(); }
    known.set(text, (v = older.get(text) ?? drawn(seed, key)));
  }
  return v;
}
function drawn(seed: number, key: Key): number {
  const v = new DataView(sha256(encode(["soraoto-rand-v1", seed, wire(key)])).buffer);
  return Number(v.getBigUint64(0) >> 11n) / 2 ** 53;
}
