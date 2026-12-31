// The form of the sound of a sound server (spec §71.5), its conversion, and how contents are packed on the line (§71.3). Needs no server.
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { decode, encode } from "./cbor.ts";
import { DO, Line } from "./remote.ts";
import { Resampler, soundOf } from "./sound.ts";

let failed = 0;
const check = (name: string, pass: unknown, detail: unknown = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail !== "" ? ` (${detail})` : ""}`); };
const throws = (f: () => Promise<unknown>) => f().then(() => false, () => true);

interface Form { lead?: number; format: 1 | 2 | 3; rate: number; hz?: number; gain?: number[]; channels: number[][]; filter?: boolean }
/** As the server writes it. The arranged form is made as the specification says it, with whole numbers of any size. */
function write({ lead = 0, format, rate, hz = 0, gain = [], channels, filter }: Form) {
  const width = format + 1, length = channels[0].length, at = 32 + gain.length * 4, out = new Uint8Array(at + channels.length * length * width), v = new DataView(out.buffer), bits = BigInt(8 * width), one = new DataView(new ArrayBuffer(4));
  v.setUint32(0, lead, true); v.setUint32(4, channels.length, true); v.setUint32(8, length, true); out[12] = format; out[13] = filter ? 1 : 0; v.setFloat64(16, rate, true); v.setFloat32(24, hz, true); v.setUint32(28, gain.length, true);
  gain.forEach((g, i) => v.setFloat32(32 + i * 4, g, true));
  channels.forEach((c, n) => c.forEach((x, i) => {
    let z: bigint;
    if (format === 3) { one.setFloat32(0, x); z = BigInt(one.getUint32(0)); }
    else if (filter) { const d = BigInt.asIntN(Number(bits), BigInt(x) - 2n * BigInt(c[i - 1] ?? 0) + BigInt(c[i - 2] ?? 0)); z = d >= 0n ? 2n * d : -2n * d - 1n; }
    else z = BigInt.asUintN(Number(bits), BigInt(x));
    for (let b = 0; b < width; b++) out[at + n * length * width + (filter ? b * length + i : i * width + b)] = Number((z >> BigInt(8 * b)) & 255n);
  }));
  return out;
}
/** The words of the specification, without any shortcut. */
function plain({ format, rate: from, hz = 0, gain = [], channels }: Form, to: number) {
  const step = from / to, cut = Math.min(1, to / from) * 0.97, wide = Math.ceil(16 / cut), whole = [0, 32768, 8388608, 1][format];
  return channels.map((c) => {
    const x = c.map((s) => s / whole), n = Math.floor(c.length / step);
    return Array.from({ length: n }, (_, j) => {
      let y = 0;
      const at = j * step;
      if (from === to) y = x[j]; else for (let k = Math.floor(at) - wide + 1; k <= Math.floor(at) + wide; k++) if (k >= 0 && k < x.length) { const d = at - k; y += x[k] * (d === 0 ? cut : Math.sin(Math.PI * d * cut) / (Math.PI * d)) * (0.5 + 0.5 * Math.cos((Math.PI * d) / wide)); }
      if (!gain.length) return Math.fround(y);
      const g = (j / to) * hz, i = Math.floor(g), db = i >= gain.length - 1 ? gain[gain.length - 1] : gain[i] + (gain[i + 1] - gain[i]) * (g - i);
      return Math.fround(y * 10 ** (db / 20));
    });
  });
}
const wave = (n: number, most: number, up: number) => Array.from({ length: n }, (_, i) => Math.round(most * 0.9 * Math.sin(i * up) * Math.sin(i / 300)));
const s16 = wave(4800, 32767, 0.11), s24 = wave(4410, 8388607, 0.07), wild = Array.from({ length: 1200 }, (_, i) => [32767, -32768, 0, (i * 7919) % 32767, -((i * 104729) % 32767)][i % 5]), fine = wild.map((x) => (x === 32767 ? 8388607 : x === -32768 ? -8388608 : x * 201));
const forms: [string, Form, number][] = [
  ["16 bits, 24 to 48 kHz, two channels, a volume", { format: 1, rate: 24000, hz: 20, gain: [-6, 0, -12, 3], channels: [s16, s16.map((x) => -x >> 1)], lead: 77 }, 48000],
  ["16 bits, 24 to 44.1 kHz", { format: 1, rate: 24000, channels: [s16] }, 44100],
  ["24 bits, 44.1 to 48 kHz", { format: 2, rate: 44100, channels: [s24] }, 48000],
  ["24 bits, 96 to 44.1 kHz", { format: 2, rate: 96000, channels: [s24] }, 44100],
  ["a rate that is no whole number", { format: 1, rate: 22050.5, channels: [s16] }, 48000],
  ["the largest steps, 16 bits", { format: 1, rate: 48000, channels: [wild] }, 48000],
  ["the largest steps, 24 bits", { format: 2, rate: 48000, channels: [fine] }, 48000],
  ["f32", { format: 3, rate: 48000, channels: [s16.map((x) => Math.fround(x / 40000))] }, 48000],
];
for (const [name, form, to] of forms) {
  const wanted = plain(form, to), [a, b] = await Promise.all([false, true].map((filter) => soundOf(write({ ...form, filter }), to, to * 30)));
  let most = 0;
  wanted.forEach((c, n) => c.forEach((x, i) => (most = Math.max(most, Math.abs(x - a.audio[n][i])))));
  check(name, a.audio.length === wanted.length && a.audio.every((c, n) => c.length === wanted[n].length && c.every((x, i) => x === b.audio[n][i])) && a.lead === (form.lead ?? 0) && most < 2e-7, `at most ${most.toExponential(1)} away`);
}
{
  const good = write({ format: 1, rate: 24000, channels: [s16] }), bad = (at: number, value: number) => { const b = good.slice(); b[at] = value; return throws(() => soundOf(b, 48000, 1e6)); }, far = good.slice();
  new DataView(far.buffer).setFloat64(16, NaN, true);
  check("a sound that breaks the rules is refused", (await Promise.all([bad(4, 3), bad(4, 0), bad(8, 1), bad(12, 0), bad(12, 4), bad(13, 2), bad(28, 1), throws(() => soundOf(far, 48000, 1e6)), throws(() => soundOf(good.slice(0, 31), 48000, 1e6)), throws(() => soundOf(good, 48000, 9599)), throws(() => soundOf(write({ format: 3, rate: 48000, channels: [[0, Infinity]] }), 48000, 1e6)), throws(() => soundOf(write({ format: 1, rate: 48000, lead: 480001, channels: [[0]] }), 48000, 1e6))])).every(Boolean));
  check("the longest that is allowed", (await soundOf(good, 48000, 9600)).audio[0].length === 9600);
  const long = { format: 1 as const, rate: 24000, hz: 50, gain: Array.from({ length: 500 }, (_, i) => -i / 50), channels: [wave(240000, 32767, 0.11)], filter: true }, bytes = write(long);
  // Against the words of the specification on the same computer, as a time alone would depend on what else it does. The best of some turns counts.
  const best = async (f: () => unknown) => { let least = Infinity; for (let i = 0; i < 5; i++) { const t = performance.now(); await f(); least = Math.min(least, performance.now() - t); } return least; }, quick = await best(() => soundOf(bytes, 48000, 1e6)), slow = await best(() => plain(long, 48000));
  check("the filters of a rate are made only once", quick < slow / 2, `${quick.toFixed(0)} ms for ten seconds, ${slow.toFixed(0)} ms without that`);
}

{
  // Opus is a file of its own in place of the samples, and only its reader knows it.
  const file = new Uint8Array([1, 2, 3]), head = write({ format: 3, rate: 48000, hz: 50, gain: [-6], channels: [new Array(960).fill(0), new Array(960).fill(0)], lead: 12 }).slice(0, 36), body = new Uint8Array([...head, ...file]), asked: number[][] = [];
  body[12] = 4;
  const unpack = async (f: Uint8Array) => { asked.push([...f]); return [new Float32Array(960).fill(0.5), new Float32Array(960).fill(-0.5)]; }, { audio, lead } = await soundOf(body, 48000, 1e6, unpack), of = (at: number, value: number) => { const b = body.slice(); b[at] = value; return throws(() => soundOf(b, 48000, 1e6, unpack)); };
  check("a sound that is not exact", lead === 12 && asked.join() === "1,2,3" && audio.length === 2 && audio[0].length === 960 && Math.abs(audio[0][500] - 0.5 * 10 ** -0.3) < 1e-6 && audio[1][500] === -audio[0][500]);
  check("one that breaks the rules is refused", (await Promise.all([throws(() => soundOf(body, 48000, 1e6)), of(13, 1), of(21, 0), throws(() => soundOf(body.slice(0, 36), 48000, 1e6, unpack)), throws(() => soundOf(body, 48000, 1e6, async () => [new Float32Array(960)])), throws(() => soundOf(body, 48000, 1e6, async () => [new Float32Array(959), new Float32Array(959)]))])).every(Boolean));
}
{
  // The places of phonemes stand between the volume and the samples.
  const one = { note: 0, index: 0, phoneme: "s", start: -60, end: 10, base_start: -50, base_end: 0 }, two = { ...one, index: 1, phoneme: "a", start: 10, end: 900, base_start: 0, base_end: 900 }, plain = write({ format: 1, rate: 24000, hz: 20, gain: [-6], channels: [s16], lead: 100, filter: true });
  const named = (list: unknown, body = plain) => { const cbor = encode(list as any), out = new Uint8Array(body.length + 4 + cbor.length); out.set(body.subarray(0, 36)); out[14] = 1; new DataView(out.buffer).setUint32(36, cbor.length, true); out.set(cbor, 40); out.set(body.subarray(36), 40 + cbor.length); return out; };
  const of = (list: unknown) => soundOf(named(list), 48000, 9600, undefined, 2), before = await soundOf(plain, 48000, 9600, undefined, 2), after = await of([{ ...one, more: 1 }, two]);
  check("phonemes come with a sound", before.phonemes === undefined && JSON.stringify(after.phonemes) === JSON.stringify([one, two]) && after.lead === 100 && after.audio[0].every((v, i) => v === before.audio[0][i]));
  check("a phrase may have no phonemes", (await of([])).phonemes?.length === 0);
  const wrong = [null, {}, [two], [one, one], [{ ...one, note: 2 }], [{ ...one, note: -1 }], [{ ...one, phoneme: "" }], [{ ...one, start: -101 }], [{ ...one, start: 11 }], [{ ...one, base_end: -51 }], [{ ...one, end: 9601 }], [{ ...one, end: 0.5 }], [one, { ...two, start: 9 }], [one, { ...two, base_start: -1 }]];
  check("places that cannot be are refused", (await Promise.all(wrong.map((w) => throws(() => of(w))))).every(Boolean), wrong.length);
  const cut = named([one]), far = cut.slice();
  new DataView(far.buffer).setUint32(36, 1e9, true);
  check("phonemes that are cut off are refused", (await Promise.all([cut.slice(0, 38), cut.slice(0, 50), far].map((b) => throws(() => soundOf(b, 48000, 9600, undefined, 2))))).every(Boolean));
  const head = named([one, two], write({ format: 3, rate: 48000, hz: 50, gain: [-6], channels: [new Array(960).fill(0)] })), start = 40 + encode([one, two]).length, small = new Uint8Array([...head.slice(0, start), 7]);
  small[12] = 4; new DataView(small.buffer).setUint32(0, 100, true);
  const asked: number[][] = [], got = await soundOf(small, 48000, 9600, async (f) => { asked.push([...f]); return [new Float32Array(960)]; }, 2);
  check("phonemes come with a sound that is not exact", asked.join() === "7" && got.phonemes?.length === 2);
}
{
  // The other outputs stand before the samples, behind the phonemes.
  const one = { note: 0, index: 0, phoneme: "a", start: 0, end: 900, base_start: 0, base_end: 900 }, side = write({ format: 2, rate: 48000, hz: 20, gain: [-6], channels: [s24], lead: 100 }), main = write({ format: 1, rate: 24000, channels: [s16], lead: 100, filter: true });
  const small = side.slice(0, 40); small[12] = 4; new DataView(small.buffer).setFloat32(24, 0, true); new DataView(small.buffer).setUint32(28, 0, true); new DataView(small.buffer).setUint32(8, 960, true);
  const join = (parts: Uint8Array[]) => new Uint8Array(parts.flatMap((p) => [...p])), word = (n: number) => new Uint8Array(new Uint32Array([n]).buffer), list = (outputs: [number, Uint8Array][]) => join(outputs.flatMap(([bus, body]) => [word(bus), word(body.length), body]));
  const of = (outputs: Uint8Array, flags = 2) => { const named = flags & 1 ? encode([one] as any) : null, head = main.slice(0, 32); head[14] = flags; return join([head, ...(named ? [word(named.length), named] : []), word(outputs.length), outputs, main.subarray(32)]); };
  const read = (body: Uint8Array, unpack?: (f: Uint8Array) => Promise<Float32Array[]>) => soundOf(body, 48000, 9600, unpack, 1, [4, 7]), alone = await soundOf(side, 48000, 9600), plain = await soundOf(main, 48000, 9600), both = await read(of(list([[4, side], [7, main]]), 3));
  const equal = (a: Float32Array[], b: Float32Array[]) => a.length === b.length && a.every((c, i) => c.length === b[i].length && c.every((x, k) => x === b[i][k]));
  check("other outputs come with a sound", equal(both.audio, plain.audio) && both.phonemes?.length === 1 && both.outputs?.map((o) => o.bus_id).join() === "4,7" && equal(both.outputs[0].audio, alone.audio) && equal(both.outputs[1].audio, plain.audio));
  check("a silent output may be missing", (await read(of(list([[7, side]])))).outputs?.length === 1 && (await read(of(list([])))).outputs === undefined);
  check("an output may be one that is not exact", (await read(of(list([[4, small]])), async () => [new Float32Array(960).fill(0.5)])).outputs?.[0].audio[0][3] === 0.5);
  const late = write({ format: 1, rate: 48000, channels: [s16], lead: 99 }), nested = side.slice(), cut = list([[4, side]]);
  nested[14] = 2;
  check("outputs that cannot be are refused", (await Promise.all([list([[5, side]]), list([[4, side], [4, side]]), list([[4, late]]), list([[4, nested]]), cut.slice(0, 5), cut.slice(0, 20), cut.slice(0, -1)].map((b) => throws(() => read(of(b)))))).every(Boolean));
}
for (const [from, to] of [[48000, 44100], [48000, 96000], [44100, 48000]]) {
  const all = Float32Array.from({ length: from }, (_, i) => Math.sin(i * 0.05) * Math.sin(i / 700)), { audio: [whole] } = await soundOf(write({ format: 3, rate: from, channels: [[...all]] }), to, 1e6), one = new Resampler(from, to), out: number[] = [];
  for (let at = 0, n = 1; at < all.length; at += n, n = (n * 7) % 1931 + 1) out.push(...one.take(all.subarray(at, at + n)));
  check(`pieces from ${from} to ${to} Hz sound as the whole`, out.length > whole.length - 40 && out.every((x, i) => Math.abs(x - whole[i]) < 1e-6), `${whole.length - out.length} samples later`);
}

// A server of our own, which says what we want.
type Said = { kind: number; flags: number; fn: number; call: number; body: Uint8Array };
let hear: (m: Said, say: (m: Partial<Said>) => void) => void = () => {}, name: unknown = "PC", said: Said[] = [];
class Socket {
  readyState = 1; binaryType = ""; onopen?: () => void; onmessage?: (e: { data: ArrayBuffer }) => void; onclose?: () => void;
  constructor() { setTimeout(() => this.onopen?.(), 0); }
  close() {}
  send(b: Uint8Array) {
    const v = new DataView(b.buffer, b.byteOffset), m = { kind: b[0], flags: b[1], fn: v.getUint16(2, true), call: v.getUint32(8, true), body: b.slice(16) };
    const say = ({ kind = 2, flags = 1, fn = 0, call = m.call, body = new Uint8Array() }: Partial<Said>) => { const o = new Uint8Array(16 + body.length), w = new DataView(o.buffer); o[0] = kind; o[1] = flags; w.setUint16(2, fn, true); w.setUint32(8, call, true); o.set(body, 16); setTimeout(() => this.onmessage?.({ data: o.buffer }), 0); };
    if (m.fn === DO.HELLO && m.kind === 1) { said = []; hello = decode(m.body); say({ body: encode({ version: 1, abi: 1, server: "0", codecs, name, settings: "", resources: "" }) }); return; }
    said.push(m); hear(m, say);
  }
}
let hello: any, codecs: string[] | undefined;
(globalThis as any).WebSocket = Socket;
/** A channel to another computer, which is open already. */
class Channel extends Socket { bufferedAmountLowThreshold = 0; bufferedAmount = 0; constructor() { super(); (this as any).readyState = "open"; } }
// It does not say again that it is open.
const channel = () => Object.defineProperty(new Channel(), "onopen", { set() {}, get() { return undefined; } }) as any;
const packed = (b: Uint8Array, size = b.length) => { const d = deflateRawSync(b), o = new Uint8Array(4 + d.length); new DataView(o.buffer).setUint32(0, size, true); o.set(d, 4); return o; };
const text = new TextEncoder().encode("again and again ".repeat(9000)), noise = new Uint8Array(40000);
crypto.getRandomValues(noise);
const refused = (p: Promise<unknown>) => p.then(() => false, (e) => e.lost === false);
{
  const line = await Line.open(channel(), {});
  check("what goes to another computer is packed", hello.compress === true);
  hear = (m, say) => { if (m.flags & 1) say({ body: new Uint8Array([m.call]) }); };
  const calls = [line.call(5, 32, text), line.call(5, 32, new Uint8Array([1])), line.call(5, 32, noise), line.call(5, 32, text.slice(0, 1023))];
  await Promise.all(calls);
  const [a, b, c1, c2, c3, d] = said;
  check("what gets smaller is packed", a.flags === 3 && new DataView(a.body.buffer).getUint32(0, true) === text.length && Buffer.from(inflateRawSync(a.body.subarray(4))).equals(Buffer.from(text)), `${a.body.length} of ${text.length} bytes`);
  check("the calls of an instance keep their order", said.length === 6 && b.body.length === 1 && b.flags === 1 && d.body.length === 1023 && d.flags === 1);
  check("what does not get smaller goes as it is, in pieces of 16 KiB", c1.flags === 0 && c1.body.length === 16384 && c2.kind === 3 && c2.flags === 0 && c3.flags === 1 && Buffer.concat([c1.body, c2.body, c3.body]).equals(Buffer.from(noise)));
  const get = (body: Uint8Array, flags = 3) => { hear = (_, say) => say({ body, flags }); return line.call(0, 2); };
  check("a packed answer comes back", Buffer.from(await get(packed(text))).equals(Buffer.from(text)));
  const good = packed(text), broken = [packed(text, text.length + 1), packed(text, text.length - 1), good.slice(0, -1), Uint8Array.from([...good, 0]), new Uint8Array(3), packed(text, 0xffffffff)];
  for (const [i, b] of broken.entries()) check(`a broken answer only fails its call, ${i + 1}`, await refused(get(b)));
  hear = (_, say) => say({});
  check("the line goes on", (await line.call(0, DO.PING)).length === 0);
  said = [];
  const stop = new AbortController(), left = line.call(7, 41, text, { signal: stop.signal });
  stop.abort();
  check("a call that has not gone yet never goes", await left.then(() => false, (e) => e.status === -10) && (await new Promise((r) => setTimeout(r, 50)), said.length === 0));
  line.end();
}
{
  const line = await Line.open("ws://x", {});
  hear = (_, say) => say({});
  await line.call(0, 2, text);
  check("on the same computer nothing is packed", hello.compress === false && said.length === 9 && said.every((m) => !(m.flags & 2)));
  hear = (_, say) => say({ flags: 3, body: packed(text) });
  check("nor taken", await refused(line.call(0, 2)));
  line.end();
  {
    // Somebody plays instance 9 while others make phrases.
    const c = channel(), line = await Line.open(c, {});
    check("only a server that knows Opus sends it", line.small === false);
    hear = (_, say) => say({});
    c.bufferedAmount = 1 << 20;
    const wide = c.bufferedAmountLowThreshold, calls = [line.call(5, 32, noise), line.call(6, 32, noise), line.call(9, DO.START_PROCESSING), line.call(9, DO.PROCESS, new Uint8Array(900))];
    said = [];
    c.bufferedAmount = 0; c.onbufferedamountlow(); await Promise.all(calls);
    const at = said.findIndex((m) => m.fn === DO.PROCESS), start = said.findIndex((m) => m.fn === DO.START_PROCESSING);
    check("what somebody plays goes before the rest", at === start + 1 && at < said.length - 1, `${at} of ${said.length}`);
    check("and little waits before it", c.bufferedAmountLowThreshold < wide);
    await line.call(9, DO.STOP_PROCESSING);
    check("until nobody plays", c.bufferedAmountLowThreshold === wide);
    line.end();
    codecs = ["opus"];
    const [there, here] = [await Line.open(channel(), {}), await Line.open("ws://x", {})];
    check("a server that knows Opus sends it to another computer only", there.small && !here.small);
    there.end(); here.end(); codecs = undefined;
  }
  name = undefined;
  check("a server that is too old is told apart", await Line.open("ws://x", {}).then(() => false, (e) => e.status === -3));
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
