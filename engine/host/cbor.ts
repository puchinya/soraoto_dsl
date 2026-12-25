// Soraoto Deterministic CBOR Profile 1 (spec §61.1).
const text = new TextEncoder(), utf8 = new TextDecoder("utf-8", { fatal: true });

/** Marks a number that has to be encoded as Float64 even when it is whole. */
export class Float { value: number; constructor(value: number) { this.value = value; } }

class Writer {
  bytes = new Uint8Array(1024); view = new DataView(this.bytes.buffer); at = 0;
  room(n: number) {
    if (this.at + n <= this.bytes.length) return;
    const next = new Uint8Array(Math.max(this.bytes.length * 2, this.at + n));
    next.set(this.bytes); this.bytes = next; this.view = new DataView(next.buffer);
  }
  head(major: number, n: number) {
    this.room(9);
    const m = major << 5, v = this.view, at = this.at;
    if (n < 24) { v.setUint8(at, m | n); this.at += 1; }
    else if (n < 0x100) { v.setUint8(at, m | 24); v.setUint8(at + 1, n); this.at += 2; }
    else if (n < 0x10000) { v.setUint8(at, m | 25); v.setUint16(at + 1, n); this.at += 3; }
    else if (n < 2 ** 32) { v.setUint8(at, m | 26); v.setUint32(at + 1, n); this.at += 5; }
    else { v.setUint8(at, m | 27); v.setBigUint64(at + 1, BigInt(n)); this.at += 9; }
  }
  raw(b: Uint8Array) { this.room(b.length); this.bytes.set(b, this.at); this.at += b.length; }
  float(x: number) {
    if (!Number.isFinite(x)) throw new TypeError("CBOR: a number is not finite");
    this.room(9); this.view.setUint8(this.at, 0xfb); this.view.setFloat64(this.at + 1, x === 0 ? 0 : x); this.at += 9;
  }
  item(v: unknown) {
    if (v === null || typeof v === "boolean") { this.room(1); this.bytes[this.at++] = v === null ? 0xf6 : v ? 0xf5 : 0xf4; }
    else if (v instanceof Float) this.float(v.value);
    else if (typeof v === "number") {
      if (!Number.isSafeInteger(v)) this.float(v);
      else if (v >= 0) this.head(0, v);
      else this.head(1, -1 - v);
    } else if (typeof v === "string") { const b = text.encode(v.normalize("NFC")); this.head(3, b.length); this.raw(b); }
    else if (v instanceof Uint8Array) { this.head(2, v.length); this.raw(v); }
    else if (Array.isArray(v)) { this.head(4, v.length); for (const x of v) this.item(x); }
    else if (typeof v === "object") {
      const keys = Object.entries(v).filter(([, x]) => x !== undefined).map(([k, x]): [Uint8Array, unknown] => [text.encode(k.normalize("NFC")), x]).sort(([a], [b]) => {
        const n = Math.min(a.length, b.length);
        for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i];
        return a.length - b.length;
      });
      this.head(5, keys.length);
      for (const [k, x] of keys) { this.head(3, k.length); this.raw(k); this.item(x); }
    } else throw new TypeError(`CBOR: ${typeof v} has no encoding`);
  }
}

export function encode(value: unknown) { const w = new Writer(); w.item(value); return w.bytes.slice(0, w.at); }

/** Decodes a descriptor. The ABI checker is what validates it. */
export function decode(bytes: Uint8Array): any {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const take = (n: number) => { const p = at; at += n; if (at > bytes.length) throw new RangeError("CBOR: truncated"); return p; };
  const count = (i: number) => i < 24 ? i : i === 24 ? v.getUint8(take(1)) : i === 25 ? v.getUint16(take(2)) : i === 26 ? v.getUint32(take(4)) : Number(v.getBigUint64(take(8)));
  const item = (): any => {
    const b = v.getUint8(take(1)), major = b >> 5, info = b & 31;
    if (major === 7) {
      if (info === 27) return v.getFloat64(take(8));
      if (info >= 20 && info <= 22) return [false, true, null][info - 20];
      throw new TypeError("CBOR: unknown simple value");
    }
    const n = count(info);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { const p = take(n); return bytes.slice(p, p + n); }
    if (major === 3) { const p = take(n); return utf8.decode(bytes.slice(p, p + n)); }
    if (major === 4) return Array.from({ length: n }, item);
    if (major === 5) return Object.fromEntries(Array.from({ length: n }, () => [item(), item()]));
    throw new TypeError("CBOR: tags are not used");
  };
  const out = item();
  if (at !== bytes.length) throw new RangeError("CBOR: trailing bytes");
  return out;
}
