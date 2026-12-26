// SHA-256 of what comes in parts. The browser itself only takes a whole file at once.
const K = new Uint32Array(64), START = new Uint32Array(8);
for (let n = 2, i = 0; i < 64; n++) {
  if (Array.from({ length: Math.floor(Math.sqrt(n)) - 1 }, (_, k) => k + 2).some((d) => n % d === 0)) continue;
  const part = (x: number) => { const whole = Math.floor(x); return Math.floor((x - whole) * 2 ** 32); };
  if (i < 8) START[i] = part(Math.sqrt(n));
  K[i++] = part(Math.cbrt(n));
}
export class Sha256 {
  #h = START.slice(); #w = new Uint32Array(64); #rest = new Uint8Array(64); #held = 0; #size = 0;
  add(bytes: Uint8Array) {
    this.#size += bytes.length;
    let at = 0;
    if (this.#held) {
      at = Math.min(64 - this.#held, bytes.length);
      this.#rest.set(bytes.subarray(0, at), this.#held);
      this.#held += at;
      if (this.#held < 64) return this;
      this.#block(this.#rest, 0);
      this.#held = 0;
    }
    for (; at + 64 <= bytes.length; at += 64) this.#block(bytes, at);
    this.#rest.set(bytes.subarray(at));
    this.#held = bytes.length - at;
    return this;
  }
  hex() {
    const size = this.#size, end = new Uint8Array((this.#held < 56 ? 64 : 128) - this.#held), view = new DataView(end.buffer);
    end[0] = 128;
    view.setUint32(end.length - 8, Math.floor(size / 2 ** 29));
    view.setUint32(end.length - 4, (size * 8) >>> 0);
    this.add(end);
    return [...this.#h].map((v) => v.toString(16).padStart(8, "0")).join("");
  }
  #block(b: Uint8Array, at: number) {
    const w = this.#w, h = this.#h;
    for (let i = 0; i < 16; i++, at += 4) w[i] = (b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3];
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15], y = w[i - 2];
      w[i] = w[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + w[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10));
    }
    let [a, c, d, e, f, g, i, j] = h;
    for (let n = 0; n < 64; n++) {
      const t = (j + (((f >>> 6) | (f << 26)) ^ ((f >>> 11) | (f << 21)) ^ ((f >>> 25) | (f << 7))) + ((f & g) ^ (~f & i)) + K[n] + w[n]) | 0, u = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & c) ^ (a & d) ^ (c & d))) | 0;
      [j, i, g, f, e, d, c, a] = [i, g, f, (e + t) | 0, d, c, a, (t + u) | 0];
    }
    [a, c, d, e, f, g, i, j].forEach((v, n) => { h[n] += v; });
  }
}
