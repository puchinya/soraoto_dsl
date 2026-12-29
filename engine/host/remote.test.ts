// Songs whose voice a sound server makes (spec §71). Needs the programs of the repository soraoto_sound_server, and plays nothing.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { decode, encode } from "./cbor.ts";
import { type Plan, type Source, type Words, createEngine, engineHere } from "./engine.ts";
import { BUFFERS, DO, LEAST_MEASURED, Line, MOST_MEASURED, Remote, type RemotePlugin, bufferFor, measure, moduleFor, serveRenderer } from "./remote.ts";
import { configuration, descriptorOf, usualBuses } from "./descriptor.ts";
import { LiveNotes } from "./live.ts";
import { dylink } from "./thread.ts";
import type { Descriptor } from "./types.ts";

const programs = process.env.SOUND_SERVER ?? new URL("../../../soraoto_sound_server/target/release", import.meta.url).pathname, tone = path.join(programs, "../debug/tone");
if (!existsSync(path.join(programs, "soraoto-sound-server")) || !existsSync(tone)) { console.log("NOT RUN: there is no sound server beside this repository"); process.exit(0); }
let failed = 0;
const check = (name: string, pass: unknown, detail: unknown = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail !== "" ? ` (${detail})` : ""}`); };
/** Two seconds of blocks with chords, their ends and moving parameters. The level stays, as only the modules make it smooth. The pointers count from `base` (spec §29.12). */
function blocks(base = 0) {
  const FRAMES = 128, SIZE = 176 + 32 + 16 + 4 * 64 + 2 * 24 + 2 * FRAMES * 4, list: { bytes: Uint8Array; sound: number }[] = [];
  for (let n = 0; n < 750; n++) {
    const bytes = new Uint8Array(SIZE), v = new DataView(bytes.buffer), bus = 176, table = bus + 32, events = table + 16, points = events + 4 * 64, sound = points + 2 * 24, u = (at: number, value: number) => v.setUint32(at, value, true);
    const said = [...(n % 40 === 0 ? [[1, 10, n + 1, 60 + n % 7, 0.8], [1, 100, n + 2, 64.5, 0.4]] : []), ...(n % 40 === 20 ? [[2, 33, n - 19], [2, 127, n - 18]] : [])], moved = n % 25 === 5 ? [[2, 0, (n % 100) / 100], [3, 64, n % 2]] : [];
    u(0, 176); u(4, 1 << 16); u(8, FRAMES); u(24, base + bus); u(28, 1); u(32, base + events); u(36, said.length); u(56, base + points); u(60, moved.length);
    u(bus, 2); u(bus + 4, 2); u(bus + 8, base + table); u(table, base + sound); u(table + 4, base + sound + FRAMES * 4);
    said.forEach(([kind, frame, id, pitch, velocity], i) => { const at = events + i * 64; v.setUint16(at, kind, true); u(at + 4, 64); u(at + 8, 1); u(at + 12, frame); v.setBigUint64(at + 16, BigInt(id), true); if (kind === 1) { v.setFloat64(at + 24, pitch, true); v.setFloat32(at + 32, velocity, true); } });
    moved.forEach(([id, frame, value], i) => { const at = points + i * 24; u(at, id); u(at + 4, frame); v.setFloat64(at + 8, value, true); });
    list.push({ bytes, sound });
  }
  return { list, FRAMES };
}
/** The same blocks through the module of Example Tone. */
function inModule(module: WebAssembly.Module): Float32Array {
  const memory = new WebAssembly.Memory({ initial: 64, maximum: 16384, shared: true }), { size, align, table } = dylink(module), d = descriptorOf(module), word = (value: number, mutable = false) => new WebAssembly.Global({ value: "i32", mutable }, value);
  let top = 1024;
  const alloc = (n: number, k = 16) => { const at = Math.ceil(top / k) * k; top = at + n; return at; }, base = alloc(size, Math.max(16, align)), stack = alloc(1 << 18) + (1 << 18);
  const x = new WebAssembly.Instance(module, { env: { memory, __memory_base: word(base), __table_base: word(1), __stack_pointer: word(stack, true), __indirect_function_table: new WebAssembly.Table({ element: "anyfunc", initial: 1 + table }) } }).exports as Record<string, any>;
  x.__wasm_apply_data_relocs?.(); x.__wasm_call_ctors?.();
  const config = encode(configuration(d, usualBuses(d), undefined, [], { sampleRate: 48000, mode: d.process_modes[0], events: 64, points: 64 })), at = alloc(config.length), out = alloc(8), bytes = new Uint8Array(memory.buffer);
  bytes.set(config, at);
  const good = (status: number) => { if (status < 0) throw new Error(`Example Tone answered ${status}`); };
  good(x.soraoto_plugin_layout(at, config.length, out));
  const [need, unit] = new Uint32Array(memory.buffer, out, 2), it = alloc(need, unit), room = alloc(8192);
  good(x.soraoto_plugin_create(it, at, config.length)); good(x.soraoto_plugin_control(it, 2, at, config.length, 0, 0)); good(x.soraoto_plugin_activate(it)); good(x.soraoto_plugin_start_processing(it));
  const { list, FRAMES } = blocks(room), all = new Float32Array(list.length * FRAMES * 2);
  list.forEach((b, n) => { bytes.set(b.bytes, room); good(x.soraoto_plugin_process(it, room)); all.set(new Float32Array(memory.buffer, room + b.sound, FRAMES * 2), n * FRAMES * 2); });
  return all;
}
// A browser names the site by itself.
const SITE = "https://soraoto.app", Socket = globalThis.WebSocket as any;
/** Bytes that came from the server. */
let came = 0;
globalThis.WebSocket = class extends Socket { constructor(url: string) { super(url, { headers: { origin: SITE } }); (this as any).addEventListener("message", (e: any) => (came += e.data.byteLength)); } } as any;

/** What the page has to another computer: it packs. `away` gives the milliseconds of one way, which keeps the order. */
async function channel(url: string, away?: () => number): Promise<RTCDataChannel> {
  const socket = new WebSocket(url) as any, ways = [0, 0];
  await new Promise((done) => socket.addEventListener("open", done, { once: true }));
  const later = (way: number, run: () => void) => { if (!away) { run(); return; } const now = performance.now(); ways[way] = Math.max(ways[way], now + away()); setTimeout(run, ways[way] - now); };
  const hears = (f: any) => (e: any) => later(1, () => f(e));
  const more: Record<PropertyKey, unknown> = { bufferedAmountLowThreshold: 0, bufferedAmount: 0, readyState: "open", onopen: null,
    send: (data: Uint8Array) => { const copy = new Uint8Array(data); later(0, () => { if (socket.readyState === 1) socket.send(copy); }); },
    addEventListener: (kind: string, f: any, o?: any) => socket.addEventListener(kind, kind === "message" ? hears(f) : f, o) };
  return new Proxy(socket, { has: (_, k) => k in more || k in socket, get: (_, k) => (k in more ? more[k] : typeof socket[k] === "function" ? socket[k].bind(socket) : socket[k]), set: (_, k, v) => { if (k in more) more[k] = v; else socket[k] = k === "onmessage" ? hears(v) : v; return true; } });
}

const home = mkdtempSync(path.join(tmpdir(), "sound-server-")), server = spawn(path.join(programs, "soraoto-sound-server"), ["--port", "0", "--home", home, "--plugin", tone, "--plugin", path.join(programs, "soraoto-voicevox")], { stdio: ["ignore", "pipe", "inherit"] });
const url = await new Promise<string>((done) => server.stdout.once("data", (d) => done(String(d).trim())));
try {
  check("a site that nobody allowed is refused", await Line.open(url, {}).then(() => false, (e) => /allow/.test(e.message)));
  const line = await Line.open(url, { async waiting(code, page) {
    const text = await (await fetch(page)).text(), nonce = /name="nonce" value="([^"]+)"/.exec(text)![1];
    check("the page of the server shows the same number", text.includes(code));
    await fetch(page, { method: "POST", headers: { origin: new URL(page).origin, "content-type": "application/x-www-form-urlencoded" }, body: `nonce=${encodeURIComponent(nonce)}&answer=yes` });
  } });
  check("the server says where it keeps everything", line.server.settings.endsWith("config.yaml") && line.server.resources.endsWith("resources"));
  const again = await Line.open(url, { key: line.server.key! });
  check("with its key the site comes in at once", !again.server.key);
  again.end();
  const small = await Line.open(await channel(url), { key: line.server.key! }), { grants } = await small.ask(DO.LIST_GRANTS);
  check("the server knows its computer and who may use it", line.server.name && grants.length === 1 && grants[0].name === SITE && grants[0].kind === "site" && grants[0].own === true && grants[0].used >= grants[0].added);
  {
    const went = () => small.sent + small.received, tells: number[] = [];
    const at = went();
    const m = await measure(small, { used: (n) => tells.push(n) }), real = went() - at;
    check("the line is measured with what it says", m.trip > 0 && m.speed! > 1e6 && m.used <= MOST_MEASURED && m.used >= LEAST_MEASURED && Math.abs(real - m.used) <= 200 && tells.at(-1) === m.used, `${m.trip.toFixed(2)} ms, ${(m.speed! / 1e6).toFixed(0)} MB/s, says ${m.used}, was ${real} bytes`);
    // A line that is too fast to stop early, and one where every answer comes late.
    const slowly = (ms: number, each: number) => { let free = 0; return { async call(_: number, fn: number) { const now = performance.now(); if (fn === DO.PING) { await new Promise((r) => setTimeout(r, ms)); return new Uint8Array(0); } free = Math.max(free, now + ms) + each; await new Promise((r) => setTimeout(r, free - now)); return new Uint8Array(16 << 10); } } as unknown as Line; };
    const [phone, weak, dead] = await Promise.all([measure(slowly(40, 12)), measure(slowly(200, 300)), measure(slowly(1000, 2500))]);
    check("a slower line tells its speed with less", Math.abs(phone.speed! / 1.36e6 - 1) < 0.35 && phone.used <= MOST_MEASURED && Math.abs(phone.trip - 41) < 12, `${(phone.speed! / 1e6).toFixed(2)} MB/s, ${phone.used} bytes`);
    check("a weak one ends in time", weak.speed! < 7e4 && weak.used <= LEAST_MEASURED * 1.02 && dead.speed === null, `${(weak.speed! / 1e3).toFixed(0)} KB/s, ${weak.used} bytes`);
    const stop = new AbortController(), t = performance.now();
    setTimeout(() => stop.abort(), 300);
    const early = await measure(slowly(20, 50), { signal: stop.signal });
    check("the user can end it", performance.now() - t < 600 && early.used > 16 << 10 && early.used < LEAST_MEASURED * 1.02, `${early.used} bytes`);
    const hung = { call: () => new Promise(() => {}) } as unknown as Line, leave = new AbortController(), from = performance.now();
    setTimeout(() => leave.abort(), 100);
    const [left, none] = await Promise.all([measure(hung, { signal: leave.signal }).then(() => performance.now() - from), measure(hung).then((m) => ({ ...m, took: performance.now() - from }))]);
    check("a line that hangs ends in time", left < 400 && none.took < 3400 && none.speed === null && none.used === 32, `${left.toFixed(0)} and ${none.took.toFixed(0)} ms`);
    check("a slower line asks for more", bufferFor(phone)! >= 2 && bufferFor(phone)! <= 5 && bufferFor(weak) === null && bufferFor({ trip: 50, speed: 2e5 })! >= 10 && BUFFERS.includes(bufferFor(m)!), [m, phone, { trip: 50, speed: 2e5 }].map(bufferFor).join());
  }
  let via = line;

  const { plugins } = await line.ask(DO.LIST_PLUGINS) as { plugins: RemotePlugin[] }, remote = readFileSync(new URL("../../build/engine/remote.wasm", import.meta.url));
  const [engine, relay] = ["engine-wasm", "relay"].map((n) => new WebAssembly.Module(readFileSync(new URL(`../../build/engine/${n}.wasm`, import.meta.url))));
  const words = (text: string, i: number, flags = 0): Words => [i + 1, 0, 1, flags, text, text, "ja"];
  const made = async (id: string, said: string[], more: Partial<Source> = {}, params = {}) => {
    const p = plugins.find((x) => x.id === id)!, d = decode(p.descriptor) as Descriptor, archive = await line.call(0, DO.GET_ARCHIVE, encode({ plugin: id }));
    check(`the archive of ${p.name} came whole`, createHash("sha256").update(archive).digest("hex") === p.archive_sha256, `${archive.length} bytes`);
    const module = new WebAssembly.Module(moduleFor(remote, p.descriptor, archive));
    const plan = { tempo: [[0, null, 120, 120, 0]], length: said.length, master: 1, channels: [{ id: "voice", source: 0 }, { id: "master" }], edges: [{ id: "a", from: 0, to: 1 }], plugins: [{}],
      tracks: [{ id: "voice", instrument: 0, channel: 0, notes: said.map((t, i) => [i, 1, 60 + [0, 2, 4, 5, 7, 9, 11, 12][i % 8], 0.8, 0xffff, 0, [], words(t, i, i ? 0 : 2)]) }] } as unknown as Plan;
    const source: Source = { id: "voice", module, memory: "shared", params, renderer: { id: `server:${id}`, async port() { const { port1, port2 } = new MessageChannel(); serveRenderer(port1, id, d, () => via); (port1 as any).unref?.(); return port2; } }, ...more };
    return { plan, source };
  };
  const sing = async (alone: boolean, { plan, source }: Awaited<ReturnType<typeof made>>) => {
    const e = await createEngine({ alone, engine, relay, workers: 2 }), s = await e.load(plan, [source]), out: number[] = [];
    try { await s.render({ onBlock: (l) => { for (const v of l) out.push(v); } }); return out; } finally { await s.dispose(); }
  };
  const peak = (c: number[], from = 0, to = c.length) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(c[i])); return m; };
  const simple = await made("tone", ["la", "la", "la", "la"]), one = await sing(false, simple), two = await sing(true, simple);
  check("a song sings through the server", peak(one) > 0.15, peak(one));
  check("the same without shared memory", one.length === two.length && one.every((v, i) => v === two[i]));
  for (const [word, about] of [["small", "16 bits at 24 kHz"], ["fine", "24 bits"], ["la", "f32"]]) {
    const song = await made("tone", [word]), at = came, a = await sing(false, song), plain = came - at;
    via = small;
    const b = await sing(false, song), packed = came - at - plain;
    via = line;
    check(`${about} sounds the same with packing`, peak(a) > 0.02 && a.every((v, i) => v === b[i]) && packed < plain, `${packed} of ${plain} bytes`);
  }
  check("the reason of a phrase that failed arrives", await sing(false, await made("tone", ["fail"])).then(() => false, (e) => /cannot be sung/.test(e.message)));

  {
    const own = inModule(new WebAssembly.Module(readFileSync(new URL("../../build/engine/tone.wasm", import.meta.url)))), d = decode(plugins.find((p) => p.id === "tone")!.descriptor) as Descriptor, it = await Remote.make(line, "tone", d, [], { sampleRate: 48000, role: "processor" }), { list, FRAMES } = blocks();
    const body = new Uint8Array(list.reduce((n, b) => n + 16 + b.bytes.length, 0)), all = new Float32Array(own.length);
    let at = 0;
    for (const { bytes } of list) { new DataView(body.buffer).setUint32(at, bytes.length, true); body.set(bytes, at + 16); at += 16 + bytes.length; }
    // `render` needs neither of these, so `Remote.make` leaves them out.
    await line.call(it.id, 33);
    await line.call(it.id, 35);
    const answer = await line.call(it.id, 37, body);
    at = 0;
    list.forEach((b, n) => { all.set(new Float32Array(answer.slice(at + 16 + b.sound, at + 16 + b.sound + FRAMES * 8).buffer), n * FRAMES * 2); at += 16 + b.bytes.length; });
    const most = own.reduce((m, v) => Math.max(m, Math.abs(v)), 0), away = own.reduce((m, v, i) => Math.max(m, Math.abs(v - all[i])), 0);
    check("`process` sounds as the same instrument in WebAssembly", most > 0.1 && away <= 1e-6, `peak ${most.toFixed(3)}, at most ${away.toExponential(1)} away`);
    it.end();
  }

  {
    // Somebody plays Example Tone: the song has no notes of its own, and its sound comes block by block.
    const d = decode(plugins.find((p) => p.id === "tone")!.descriptor) as Descriptor, RATE = 48000, away = await Line.open(await channel(url, () => 30 + Math.random() * 10), { key: line.server.key! });
    for (const [about, over, alone, rate] of [["", line, false, RATE], [", on one thread", line, true, RATE], [", at 44.1 kHz and packed", small, false, 44100], [", 60 to 80 ms away", away, false, RATE]] as const) {
      const song = await made("tone", []), e = await engineHere({ alone, engine, relay, workers: 2, sampleRate: rate }), s = await e.load({ ...song.plan, length: 4 }, [{ ...song.source, live: true }]), failed: string[] = [];
      const notes = new LiveNotes({ line: () => over, plugin: "tone", descriptor: d, voicing: { id: "a", params: {}, files: [] }, sampleRate: rate, small: () => undefined, failed: (why) => failed.push(why) });
      // The song goes on as fast as somebody listens.
      const heard: number[] = [], start = performance.now();
      let came = 0;
      const poured: [number, number][] = [], out = { get edge() { return s.edge; }, pour(at: number, audio: Float32Array[]) { poured.push([at, audio[0].length]); s.pour(at, audio); } };
      await notes.prepare();
      const playing = s.render({ frames: Math.ceil(rate * 6 / 128) * 128, async onBlock(l) { heard.push(...l); came++; const ahead = came * 128 / rate * 1000 - (performance.now() - start); if (ahead > 5) await new Promise((r) => setTimeout(r, ahead)); } }).catch((e: Error) => { failed.push(e.message); });
      const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
      await wait(200);
      const id = notes.press(out, 69, 0.8);
      await wait(700); notes.release(id);
      for (let i = 0; i < 60 && notes.busy; i++) await wait(100);
      const silent = !notes.busy;
      await playing;
      const loud = (from: number, to: number) => { let m = 0; for (let i = Math.max(0, from); i < Math.min(heard.length, to); i++) m = Math.max(m, Math.abs(heard[i])); return m; }, first = heard.findIndex((x) => Math.abs(x) > 1e-4), middle = first + 0.2 * rate | 0;
      let ups = 0;
      for (let i = middle; i < middle + rate * 0.3; i++) if (heard[i - 1] < 0 && heard[i] >= 0) ups++;
      const gaps = poured.slice(1).filter(([at], i) => at !== poured[i][0] + poured[i][1]).length;
      check(`a note that somebody plays sounds${about}`, !failed.length && Math.abs(ups / 0.3 - 440) < 8, failed.join() || `${(ups / 0.3).toFixed(0)} Hz, ${notes.delay?.toFixed(0)} ms, ${gaps} gaps in ${poured.length} pieces`);
      if (over === away) check("and without a gap, soon after the way there and back", gaps <= 1 && notes.delay! < 200, `${notes.delay?.toFixed(0)} ms, ${gaps} gaps`);
      check(`and dies away, and nothing sounds again${about}`, silent && loud(heard.length - 1.5 * rate, heard.length) === 0);
      notes.end(); await s.dispose();
    }
  }

  const voices = new URL("../../../soraoto_sound_server/local/", import.meta.url).pathname, model = path.join(voices, "voices/s0.vvm"), runtime = path.join(voices, "runtime/lib/libvoicevox_onnxruntime.dylib");
  if (!existsSync(model) || !existsSync(runtime)) console.log("NOT RUN VOICEVOX: its voice and its engine are not here");
  else {
    const put = async (file: string, to: string) => { const all = readFileSync(file); for (let at = 0; at < all.length; at += 1 << 20) await line.ask(DO.WRITE_FILE, { plugin: "voicevox", path: to, offset: at, size: all.length, data: new Uint8Array(all.subarray(at, at + (1 << 20))) }); };
    let t = performance.now();
    await put(runtime, "runtime/libvoicevox_onnxruntime.dylib");
    await put(model, "models/s0.vvm");
    console.log(`     ${((performance.now() - t) / 1000).toFixed(1)} s for 145 MB to the server`);
    const { files } = await line.ask(DO.LIST_FILES, { plugin: "voicevox" }), f = files.find((x: any) => x.path === "models/s0.vvm"), kept = { slot: "models", name: "s0.vvm", size: f.size, sha256: f.sha256, body: async () => { throw new Error("nobody needs the content"); } };
    const state = (style: number) => encode({ model: "s0.vvm", style, teacher: 6000 }), song = await made("voicevox", ["ど", "れ", "み", "ふぁ", "そ", "ら", "し", "ど"], { state: state(3003), files: [kept] });
    t = performance.now();
    const first = await sing(false, song), took = (performance.now() - t) / 1000;
    check("VOICEVOX sings", peak(first) > 0.05 && first.every(Number.isFinite), `peak ${peak(first).toFixed(3)}, ${(first.length / 48000).toFixed(1)} s in ${took.toFixed(1)} s with the start of the engine`);
    t = performance.now();
    const second = await sing(false, song);
    check("the same again is there at once", first.every((v, i) => v === second[i]), `${(performance.now() - t).toFixed(0)} ms`);
    {
      let at = came;
      await sing(false, song);
      const plain = came - at;
      via = small;
      at = came;
      t = performance.now();
      const third = await sing(false, song), packed = came - at;
      via = line;
      check("the same with packing", first.every((v, i) => v === third[i]) && packed < plain, `${packed} of ${plain} bytes, ${(performance.now() - t).toFixed(0)} ms`);
    }
    // The pitch of the middle of each note.
    const pitch = (from: number) => { const part = first.slice(from, from + 6000); let best = 0, lag = 0; for (let l = 60; l < 600; l++) { let c = 0, a = 0, b = 0; for (let i = 0; i + l < part.length; i++) { c += part[i] * part[i + l]; a += part[i] ** 2; b += part[i + l] ** 2; } c /= Math.sqrt(a * b) || 1; if (c > best + 0.02) { best = c; lag = l; } } return 12 * Math.log2(48000 / lag / 440) + 69; };
    const heard = [0, 2, 4, 7].map((i) => pitch(i * 24000 + 11000)), wanted = [60, 64, 67, 72];
    check("in the pitch of the song", heard.every((h, i) => Math.abs(h - wanted[i]) < 0.7), heard.map((h) => h.toFixed(2)).join(" "));
    t = performance.now();
    const quiet = await sing(false, { plan: song.plan, source: { ...song.source, params: { volume: -12 } } });
    check("another volume does not sing again", performance.now() - t < 1000 && Math.abs(peak(quiet) / peak(first) - 0.251) < 0.01, `${(performance.now() - t).toFixed(0)} ms, ${(peak(quiet) / peak(first)).toFixed(3)}`);
    writeFileSync(path.join(tmpdir(), "voicevox-check.f32"), new Uint8Array(Float32Array.from(first).buffer));

    // Its screen, as the browser asks for it.
    const d = decode(plugins.find((p) => p.id === "voicevox")!.descriptor) as Descriptor, editor = await Remote.make(line, "voicevox", d, [], { sampleRate: 48000, role: "editor" }), out = async () => decode(await editor.control(44, null)), slot = [{ slot: "models", name: "s0.vvm", size: f.size, uri: `asset://${f.sha256}` }];
    await editor.control(42, { id: "voices", arguments: [slot] });
    check("the screen lists the voices", (await out()).result.length > 40, (await out()).result.length);
    await editor.control(42, { id: "choose", arguments: [slot, 3003, 6000] });
    const said = await out();
    check("a chosen voice goes into the song", said.actions[0]?.kind === "state_changed" && decode(await editor.control(36, { target: "song" })).state.style === 3003);
    await editor.control(43, { events: [{ canvas: "voice", kind: "open", width: 560, height: 64, theme: {}, language: "ja", time_ms: 0 }, { canvas: "voice", kind: "pointer_up", x: 10, y: 30, time_ms: 1 }] });
    check("a press on the voice opens a menu", (await out()).actions[0]?.kind === "show_menu");
    editor.end();
  }
  server.kill();
  check("the end of the server is told", await line.call(0, DO.PING).then(() => new Promise<boolean>((r) => setTimeout(() => r(line.over !== null), 500)), () => true));
} finally { server.kill(); rmSync(home, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
