// Songs whose voice a renderer makes before it is heard (spec §31.16). Plays nothing.
import { readFileSync } from "node:fs";
import { crcOf, filesOf, openPackage, pack } from "../ui/archive.ts";
import { encode } from "./cbor.ts";
import { checkRenderer } from "./descriptor.ts";
import { type Loop, type Plan, type Source, type Words, createEngine, descriptorOf } from "./engine.ts";
import { ALONE, CI, output } from "./heard.ts";
import { phonemesOf } from "./phonemes.ts";
import { phrasesOf } from "./phrases.ts";
import { Kept, Pace, Renderer } from "./renderer.ts";

const dir = new URL("../../build/engine/", import.meta.url), read = (name: string) => readFileSync(new URL(name, dir));
const [engine, relay, tone] = ["engine-wasm", "relay", "tone"].map((n) => new WebAssembly.Module(read(`${n}.wasm`)));
const singer = await openPackage(new Blob([read("singer.soraotoplug")])), code = new WebAssembly.Module(await singer.code.arrayBuffer());
const files = new Map([...singer.renderer].map(([p, b]) => [`renderer/${p}`, b])), renderer = { id: "singer", files };
let failed = 0;
const check = (name: string, pass: unknown, detail: unknown = "") => { if (!pass) failed++; console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail !== "" ? ` (${detail})` : ""}`); };
const words = (text: string, flags = 0, group = 1, index = 0, count = 1): Words => [group, index, count, flags, text, text, "en"];

/** One track sings phrases of two notes, `[beat, readings]`, next to one with tones. 120 bpm. */
interface Made { plan: Plan; sources: Source[] }
function song(phrases: [beat: number, said: [string, string]][], { params = {}, level = 0.2, more = {} }: { params?: Record<string, number | boolean>; level?: number; more?: Partial<Source> } = {}): Made {
  const notes = phrases.flatMap(([beat, said], k): any[] => said.map((text, i) => [beat + i, 0.98, 60 + 2 * i, 0.8, 0xffff, 0, [], words(text, i ? 4 : 2, 2 * k + i + 1)]));
  return {
    plan: {
      tempo: [[0, null, 120, 120, 0]], length: 16, master: 2, channels: [{ id: "voice", source: 0 }, { id: "tones", source: 1 }, { id: "master" }], edges: [{ id: "a", from: 0, to: 2 }, { id: "b", from: 1, to: 2 }], plugins: [{}, {}],
      tracks: [{ id: "voice", instrument: 0, channel: 0, notes }, { id: "tones", instrument: 1, channel: 1, notes: Array.from({ length: 8 }, (_, k): any => [k * 2, 1.5, 48 + k, 0.5, 0xffff, 0, []]) }],
    } as Plan,
    sources: [{ id: "voice", module: code, params, renderer, ...more }, { id: "tones", module: tone, params: { level } }],
  };
}
{
  const pace = new Pace();
  pace.add(6, 5, true);
  const began = pace.mean;
  pace.add(6, 1.5);
  const next = pace.mean;
  pace.add(6, 5, true);
  check("a phrase that waited for the model tells the pace only until there is another", began === 5 / 6 && next === 0.25 && pace.mean === 0.25 && Math.abs(pace.careful - 0.3125) < 1e-9, [began, next, pace.mean, pace.careful]);
}
{
  // A renderer somewhere else: it has the next request while it makes a phrase. This one takes 80 ms for each.
  const { port1, port2 } = new MessageChannel(), asked: string[] = [], cancelled: number[] = [], done: string[] = [], ids = new Map<number, string>();
  let most = 0, open = 0, work = Promise.resolve();
  port1.onmessage = ({ data }: MessageEvent) => {
    if ("begin" in data) port1.postMessage({ ready: true });
    else if ("cancel" in data) cancelled.push(data.cancel);
    else if ("request" in data) {
      asked.push(data.request.name);
      ids.set(data.id, data.request.name);
      most = Math.max(most, ++open);
      work = work.then(async () => {
        if (!cancelled.includes(data.id)) await new Promise((f) => setTimeout(f, 80));
        open--;
        port1.postMessage(cancelled.includes(data.id) ? { id: data.id, failed: "not needed" } : { id: data.id, done: { audio: [new Float32Array(1)], lead: 0 } });
      });
    }
  };
  const own = new Renderer({ files: async () => ({ port: port2, files: [], sampleRate: 48000 }), timeout: 5000, kept: new Kept(), ended() {} }), leave = own.use(), backs = new Map<string, () => void>();
  const all = new Promise<void>((over) => { for (const name of ["d", "a", "c", "b"]) backs.set(name, own.want(name, { name, sample_rate: 48000, length: 48000 } as any, { place: () => "abcd".indexOf(name), done: () => { done.push(name); if (name === "d") over(); }, failed() {} })); });
  while (asked.length < 2) await new Promise((f) => setTimeout(f, 1));
  const first = own.asked.join();
  backs.get("b")!();
  await all;
  check("a renderer somewhere else has one request ahead, the nearest first", most === 2 && first === "a,b" && asked.join() === "a,b,c,d" && done.join() === "a,c,d", [most, first, asked.join(" "), done.join(" ")]);
  check("a request that waits there can be taken back", cancelled.length === 1 && ids.get(cancelled[0]) === "b");
  check("the time behind another phrase does not count for the pace", own.pace.mean! > 0.06 && own.pace.mean! < 0.14, own.pace.mean);
  leave();
  port1.close();
}
const four: [number, [string, string]][] = [[0, ["sa", "ku"]], [4, ["ra", "ku"]], [8, ["so", "ra"]], [12, ["ne", "ko"]]];

const e = await createEngine({ alone: ALONE, engine, relay, workers: 4 });
async function rendered(made: Made, { memory = "shared", on = e, ...options }: { memory?: "shared" | "isolated"; on?: typeof e; at?: number; loop?: Loop; frames?: number } = {}) {
  const s = await on.load(made.plan, made.sources.map((x) => ({ memory, ...x }))), out = [new Float32Array(1 << 20), new Float32Array(1 << 20)];
  let at = 0;
  try { await s.render({ ...options, onBlock(...c) { c.forEach((x, i) => out[i].set(x, at)); at += 128; } }); return out.map((c) => c.slice(0, at)); }
  finally { await s.dispose(); }
}
const same = (a: Float32Array[], b: Float32Array[]) => a.every((c, i) => c.length === b[i].length && c.every((v, k) => v === b[i][k]));
const peak = (c: Float32Array | number[], from = 0, to = c.length) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(c[i])); return m; };
const wait = async (done: () => unknown, what = "the song") => { for (const end = performance.now() + 20_000; !done(); await new Promise((r) => setTimeout(r, 2))) if (performance.now() > end) throw new Error(`${what} did not go on`); };

const base = song(four), silent = song(four, { level: 0 }), whole = await rendered(base);
{
  const voice = (await rendered(silent))[0];
  check("the voice lies under its notes", peak(voice, 0, 24000) > 0.1 && peak(voice, 50000, 93500) === 0 && peak(voice, 96100, 143000) > 0.1, peak(voice));
  check("what sounds before the note begins earlier", peak(voice, 192000 - 2400, 192000) > 0.03 && peak(voice, 192000 - 9000, 192000 - 2401) === 0);
  for (const workers of [1, 2, 4]) for (const memory of ["shared", "isolated"] as const) {
    const on = await createEngine({ alone: ALONE, engine, relay, workers });
    check(`identical samples: ${workers} workers, ${memory}`, same(whole, await rendered(base, { memory, on })));
  }
  const loop: Loop = [90_000, 200_000], [one, two] = [await rendered(base, { at: 80_000, loop, frames: 400_000 }), await rendered(base, { at: 80_000, loop, frames: 400_000, memory: "isolated" })];
  check("identical samples: a loop", same(one, two) && peak(one[0].map((v, i) => (i >= 120_000 && i < 230_000 ? v - one[0][i + 110_000] : 0))) < 0.2);
  // Two channels that differ in nothing but the words.
  const clicks = (await rendered(song([[0, ["ab", "abcd"]]], { params: { marks: true, level: 0 }, level: 0 })))[0];
  check("the words arrive with their notes", Math.abs(clicks[0] - 0.02) < 1e-6 && Math.abs(clicks[24000] - 0.04) < 1e-6 && clicks.filter((v) => v !== 0).length === 2);
}
{
  // The phrases of a plan.
  const d = descriptorOf(code), clock = (bpm: number) => ({ sampleRate: 48000, sample: (b: number) => b * 60 / bpm * 48000, beat: (s: number) => s * bpm / 60 / 48000 });
  const cut = (made: Made, bpm = 120) => phrasesOf(made.plan, 0, d, { params: { tension: 0.25 } }, clock(bpm)), notes = (list: any[]) => { const made = song(four); made.plan.tracks[0].notes = list; return made; };
  const n = (beat: number, length: number, w?: Words) => [beat, length, 60, 0.8, 0xffff, 0, [], ...(w ? [w] : [])];
  const sizes = (list: any[]) => cut(notes(list)).map((p) => p.request.notes.length).join();
  check("a phrase ends after |, and at a rest of 0.2 s", sizes([n(0, 1), n(1, 1, words("a", 4)), n(2, 1), n(3, 0.6), n(4, 0.61), n(5, 1)]) === "2,2,2", sizes([n(0, 1), n(1, 1, words("a", 4)), n(2, 1), n(3, 0.6), n(4, 0.61), n(5, 1)]));
  check("a long word and a chord stay together", sizes([n(0, 1, words("a", 0, 1, 0, 2)), n(1, 1, words("a", 4, 1, 1, 2)), n(1, 1, words("a", 4, 1, 1, 2)), n(2, 1)]) === "3,1");
  const moved = [0, 1, 4.5, 100.25].map((by) => JSON.stringify(cut(song(four.map(([b, w]) => [b + by, w])), 133.7).map((p) => p.request)));
  check("a request does not tell where the phrase lies", moved.every((m) => m === moved[0]));
  {
    const asks = (kind: "none" | "tempo" | "position" | undefined, plan: Partial<Plan>, at: number[]) => {
      const made = song(at.map((b) => [b, ["sa", "ku"]])), tempo = plan.tempo ?? [[0, null, 120, 120, 0]];
      // Beats to samples, by small steps, and back.
      const bpm = (b: number) => { const [from, to, x, y] = tempo.findLast((s) => s[0] <= b)!; return to === null ? x : x + (y - x) * (b - from) / (to - from); }, table = [0];
      for (let i = 0; i < 64 * 256; i++) table.push(table[i] + 60 / bpm((i + 0.5) / 256) / 256 * 48000);
      const mix = (list: number[], x: number) => { const i = Math.min(list.length - 2, Math.floor(x)); return list[i] + (list[i + 1] - list[i]) * (x - i); };
      const c = { sampleRate: 48000, sample: (b: number) => mix(table, b * 256), beat: (s: number) => { const i = Math.max(0, table.findLastIndex((v) => v <= s)); return (i + (s - table[i]) / (table[i + 1] - table[i])) / 256; } };
      return phrasesOf({ ...made.plan, ...plan, tempo }, 0, { ...d, renderer: { ...d.renderer!, timeline: kind } }, { params: {} }, c).map((p) => p.request);
    };
    const steps: Partial<Plan> = { tempo: [[0, 4, 120, 120, 0], [4, 5, 120, 60, 1], [5, null, 60, 60, 0]], meter: [[0, 4, 4], [13, 3, 4]] }, where = (r: ReturnType<typeof asks>[number]) => JSON.stringify([r.timeline!.meters.map((m) => [m.at, m.numerator]), r.timeline!.position]);
    check("without need a request has no tempo", asks("none", steps, [0, 12]).every((r) => r.timeline === null) && JSON.stringify(asks(undefined, steps, [0, 12])) === JSON.stringify(asks("none", steps, [0, 12])));
    const [flat, ramp, late] = asks("position", steps, [0, 4, 12]), v = ramp.timeline!.tempo.values;
    check("a renderer gets the tempo over time", v.length === ramp.parameters[0].values.length && v[0] === 120 && v[10] < 120 && v[10] > 60 && v.at(-1) === 60 && flat.timeline!.tempo.values.every((x) => x === 120), v.join());
    check("and the meters and its position", where(flat) === '[[[0,4]],{"beat":0,"bar_beat":0}]' && where(late) === '[[[0,4],[48000,3]],{"beat":12,"bar_beat":12}]', where(late));
    const pickup: Partial<Plan> = { meter: [[0, 3, 4], [1, 3, 4]] }, [up, , far] = asks("position", pickup, [0, 5, 9]);
    check("a pickup lies before the first bar", where(up) === '[[[0,3],[24000,3]],{"beat":-1,"bar_beat":-1}]' && where(far) === '[[[0,3]],{"beat":8,"bar_beat":6}]', where(up) + where(far));
    const same = asks("tempo", pickup, [0, 5, 9]).map((r) => JSON.stringify(r));
    check("a renderer that needs only the tempo does not get its position", same.every((s) => s === same[0]) && JSON.parse(same[0]).timeline.position === null);
    const [slow, more] = [100, 101].map((b) => asks("tempo", { tempo: [[0, null, b, b, 0]] }, [0])[0].timeline!.tempo.values[0]);
    check("another tempo asks again", slow === 100 && more === 101);
  }
  const swept = song(four);
  swept.plan.plugins[0].automation = { tension: { curves: [[[0, 0, 1], [2, 1, 0]]] } };
  const [first] = cut(swept), { values, control_hz } = first.request.parameters[0];
  check("a renderer gets its parameters as values over time", control_hz === 50 && values.length === Math.floor(first.request.length / 48000 * 50) + 1 && values[0] === 0 && Math.abs(values[25] - 0.5) < 1e-3 && cut(base)[1].request.parameters[0].values.every((v) => v === 0.25), values.length);
  const bent = notes([[0, 1, 60, 0.8, 0xffff, 0, [[0, 1, 0], [0.5, 1, 0.75], [0, 2, 0.5]]]]);
  check("a renderer gets the curves of a note", JSON.stringify(cut(bent)[0].request.notes[0].curves) === '[{"expression":1,"points":[[0,0],[12000,0.75]]},{"expression":2,"points":[[0,0.5]]}]');
  const kept = new Kept(100), sound = (bytes: number) => ({ audio: [new Float32Array(bytes / 4)], lead: 0 });
  kept.set("a", sound(40)); kept.set("b", sound(40)); kept.get("a"); kept.set("c", sound(40));
  check("the sound that was used last is kept", kept.bytes === 80 && kept.get("a") && !kept.get("b") && kept.get("c"));
}
{
  // Phrases of a quarter of a second, each half a second after the other, that take 0.6 s: slower than they are heard.
  const quick = (tag: string) => { const made = song(Array.from({ length: 10 }, (_, k): [number, [string, string]] => [k * 4, ["slow", `${tag}${k}`]])); Object.assign(made.plan, { tempo: [[0, null, 480, 480, 0]], length: 40 }); return made; };
  const played = async (name: string, buffer?: number, at = 0) => {
    const on = await createEngine({ alone: ALONE, engine, relay, workers: 2 }), { plan, sources } = quick(name), s = await on.load(plan, sources, { mode: "realtime" });
    await s.connect(output());
    let began = -1, late = false, told = false;
    const playing = s.play({ at, buffer });
    await wait(() => { const r = s.status().rendering!; if (r.waiting && r.left! > 0) told = true; if (r.waiting || (began < 0 && s.status().position <= at)) return false; if (began < 0) began = r.ready; late ||= r.late; return r.ready === r.total && s.status().position > at + 48_000; });
    await playing;
    const { speed } = s.status().rendering!;
    await s.dispose();
    return { began, late, told, speed };
  };
  const [auto, one, three] = await Promise.all([played("a"), played("b", 1), played("c", 3)]);
  check("a song with a slow voice waits until nothing will be missing", auto.began >= 3 && auto.began < 10 && !auto.late && auto.told, `began with ${auto.began} of 10`);
  check("the user can choose how much is there first", one.began >= 2 && one.began < auto.began + 1 && three.began >= 6 && three.began < 10, `${one.began} and ${three.began} of 10`);
  check("the pace of the voice is known", auto.speed! > 0.2 && auto.speed! < 0.45, auto.speed);
}
/** The sum of the parts, to see what an edit asks for. */
async function edited(name: string, next: Made, count: number, memory: "shared" | "isolated" = "shared") {
  const on = await createEngine({ alone: ALONE, engine, relay, workers: 2 }), s = await on.load(base.plan, base.sources.map((x) => ({ memory, ...x })), { mode: "realtime" }), node: any = await s.connect(output());
  await s.play();
  await wait(() => s.status().rendering!.ready === 4, "the phrases");
  const before = on.renderers.requests;
  await s.update(next.plan, next.sources.map((x) => ({ memory, ...x })));
  await wait(() => { const r = s.status().rendering; return !r || r.ready === r.total; }, "the phrases");
  await wait(() => s.status().position > 60_000);
  const jump = Math.max(...node.heard.slice(1).map((v: number, i: number) => Math.abs(v - node.heard[i])));
  check(`${name}: ${count} new phrases`, on.renderers.requests - before === count && !s.status().faults && (CI || jump < 0.15), `${on.renderers.requests - before} requests, step ${jump.toFixed(3)}`);
  const traps = await s.dispose();
  if (traps.length) check(`${name}: no trap`, false, traps);
}
{
  // Phonemes that move (spec §31.16).
  const d = descriptorOf(code), clock = { sampleRate: 48000, sample: (b: number) => b * 24000, beat: (s: number) => s / 24000 };
  const moved = (offsets: number[], at = 0) => { const made = song(four, { level: 0 }); made.plan.tracks[0].notes[at][8] = offsets; return made; }, asks = (made: Made, own = d) => phrasesOf(made.plan, 0, own, { params: {} }, clock).map((p) => p.request);
  check("a request says how far phonemes move", JSON.stringify(asks(moved([-0.03, 0, 0.01]))[0].notes.map((n) => n.phonemes)) === '[[{"index":0,"offset":-1440},{"index":2,"offset":480}],[]]');
  check("nothing changes without that", JSON.stringify(asks(moved([0, 0]))) === JSON.stringify(asks(song(four, { level: 0 }))) && JSON.stringify(asks(moved([-0.03]), { ...d, renderer: { ...d.renderer!, phonemes: false } })) === JSON.stringify(asks(song(four, { level: 0 }))));
  const places = async (made: Made, on = e) => { const s = await on.load(made.plan, made.sources.map((x) => ({ memory: "isolated" as const, ...x }))); await s.ahead(); const { turn, phrases } = s.sung()!, none = s.sung(turn); await s.dispose(); return { phrases, none }; };
  const seen = ({ phrases: [p] }: Awaited<ReturnType<typeof places>>) => p.phonemes.map((x) => `${x.note}${x.phoneme} ${+x.start.toFixed(3)} ${+x.end.toFixed(3)} ${+x.baseStart.toFixed(3)}${x.last ? " last" : ""}`).join();
  const plain = await places(song(four, { level: 0 })), early = await places(moved([-0.03, 0.02])), ends = await places(moved([0, 0, -0.2], 1)), far = await places(moved([5, -5]));
  check("the page knows the phonemes", plain.none === null && plain.phrases.length === 4 && plain.phrases.every((p) => p.track === "voice" && p.state === "ready" && p.peaks!.values.length > 100) && seen(plain) === "0s -0.1 0 -0.1,0a 0 0.9 0,1k 0.9 1 0.9,1u 1 1.98 1 last", seen(plain));
  check("a phoneme begins where it is moved to", seen(early) === "0s -0.16 0.04 -0.1,0a 0.04 0.9 0,1k 0.9 1 0.9,1u 1 1.98 1 last", seen(early));
  check("the last one ends where it is moved to", seen(ends).endsWith("1u 1 1.58 1 last"), seen(ends));
  check("the phonemes keep their order", far.phrases[0].phonemes.every((p, i, all) => p.end > p.start && (!i || p.start >= all[i - 1].end - 1e-9)), seen(far));
  // A rest that is too short to end the phrase, and a word that goes on.
  const short = song([[0, ["la", "a"]]], { level: 0 }), [first, second] = short.plan.tracks[0].notes;
  first[1] = 0.7; first[7][3] = 2; first[8] = [0, 0, -0.1];
  const rest = await places(short), [one] = rest.phrases;
  check("the end before a short rest moves, too", rest.phrases.length === 1 && second[0] === 1 && one.phonemes.map((p) => `${p.phoneme} ${p.end.toFixed(3)} ${p.baseEnd.toFixed(3)} ${p.last}`).join() === "l 0.000 0.000 false,a 0.500 0.700 true,a 1.980 1.980 true", seen(rest));
  const [a, b, c] = [await rendered(song(four, { level: 0 })), await rendered(moved([-0.03, 0.02])), await rendered(moved([-0.03, 0.02]), { memory: "isolated" })];
  check("it sounds so, and the same each time", same(b, c) && !same(a, b) && a[0].subarray(90_000).every((v, i) => v === b[0][90_000 + i]));
  {
    const lost = song([[0, ["愛", "ku"]]], { level: 0 }), { phrases: [p] } = await places(lost), [sound] = await rendered(lost), loud = (from: number, to: number) => sound.subarray(from, to).reduce((a, v) => Math.max(a, Math.abs(v)), 0);
    check("only the note of words that cannot be read is silent", p.state === "ready" && p.phonemes.map((x) => `${x.note}${x.phoneme}${x.unread ? "!" : ""}`).join() === "0愛!,1k,1u" && loud(2000, 18_000) < 1e-6 && loud(26_000, 40_000) > 0.01, `${seen({ phrases: [p], none: null })} ${loud(2000, 18_000)} ${loud(26_000, 40_000)}`);
    const one = { note: 0, index: 0, phoneme: "愛", start: 0, end: 10, base_start: 0, base_end: 10 }, refused = (list: unknown[]) => { try { phonemesOf(list, 2, 100, 0); return false; } catch { return true; } };
    check("words that were not read stand alone", !refused([{ ...one, unread: true }, { ...one, note: 1 }]) && !("unread" in phonemesOf([{ ...one, unread: false }], 2, 100, 0)[0]) && refused([{ ...one, unread: 1 }]) && refused([{ ...one, unread: true }, { ...one, index: 1, start: 10, base_start: 10 }]) && refused([{ ...one, end: 5, base_end: 5 }, { ...one, index: 1, start: 5, base_start: 5, unread: true }]));
  }
  check("so is it when there are none", /did not say where/.test(await rendered(song([[0, ["unplaced", "a"]]])).then(() => "", (x) => String(x.message))));
  check("places that cannot be are the reason of a phrase that failed", /places of phonemes/.test(await rendered(song([[0, ["misplaced", "a"]]])).then(() => "", (x) => String(x.message))));
}
await Promise.all([
  edited("a moved phoneme", (() => { const made = song(four); made.plan.tracks[0].notes[7][8] = [-0.02]; return made; })(), 1),
  edited("a changed word", song([...four.slice(0, 3), [12, ["ne", "ro"]]]), 1), edited("a word in the phrase that sounds", song([[0, ["ta", "ku"]], ...four.slice(1)]), 1, "isolated"),
  edited("phrases that moved", song(four.map(([b, w], i) => [b + (i > 1 ? 1 : 0), w])), 0), edited("a removed phrase", song(four.slice(0, 2)), 0),
  edited("a parameter of the renderer", song(four, { params: { tension: 0.9 } }), 4), edited("a parameter of the plugin alone", song(four, { params: { level: 0.5 } }), 0, "isolated"),
  edited("another file of the user", song(four, { more: { state: encode({ voice: "a.voice" }), files: [{ slot: "voices", name: "a.voice", size: 1, sha256: "a", body: async () => new Blob([new Uint8Array([100])]) }] } }), 4),
]);
{
  // The old sound stays until the new one is there.
  const on = await createEngine({ alone: ALONE, engine, relay, workers: 2 }), from = song([[0, ["la", "la"]], [2, ["la", "la"]], [8, ["la", "la"]]], { level: 0 }), to = song([[0, ["la", "la"]], [2, ["slow", "la"]]], { level: 0 });
  from.plan.tracks[0].notes[0][7]![3] = to.plan.tracks[0].notes[0][7]![3] = 6;
  const s = await on.load(from.plan, from.sources, { mode: "realtime" }), node: any = await s.connect(output());
  await s.play();
  await wait(() => s.status().rendering!.ready === s.status().rendering!.total, "the phrases");
  await s.play({ at: 48_000 });
  await wait(() => s.status().position > 52_000);
  await s.update(to.plan, to.sources);
  const state = s.status().rendering!, begun = node.heard.length;
  await wait(() => node.heard.length > begun + 4_000);
  const during = s.status().rendering!, loud = peak(node.heard.slice(begun + 2_000, begun + 4_000));
  check("the old sound stays until the new one is there", state.ready === state.total - 1 && during.ready === during.total - 1 && !during.late && loud > 0.05, `${during.ready} of ${during.total}, ${loud.toFixed(3)}`);
  await wait(() => s.status().rendering!.ready === s.status().rendering!.total, "the new phrase");
  await wait(() => s.status().position > 100_000);
  const jump = Math.max(...node.heard.slice(1).map((v: number, i: number) => Math.abs(v - node.heard[i])));
  check("the new sound takes its place without a click", CI || jump < 0.15, jump.toFixed(3));
  const failing = song([[0, ["la", "la"]], [2, ["fail", "la"]]], { level: 0 });
  await s.update(failing.plan, failing.sources);
  await wait(() => s.status().rendering!.failed.length === 1, "the failure");
  await s.dispose();
}
{
  // A semitone higher through the file, as the renderer reads it.
  const tuned = await rendered(song([[0, ["la", "la"]]], { level: 0, more: { state: encode({ voice: "a.voice" }), files: [{ slot: "voices", name: "a.voice", size: 1, sha256: "a", body: async () => new Blob([new Uint8Array([100])]) }] } }));
  let turns = 0;
  for (let i = 4801; i < 19201; i++) if (tuned[0][i - 1] < 0 && tuned[0][i] >= 0) turns++;
  check("a renderer reads the files of the user", Math.abs(turns / 0.3 - 277.18) < 4, turns / 0.3);
}
{
  // What fails is silent, and nothing else changes.
  const only = song([]), tones = await rendered(only);
  const failure = async (word: string) => {
    const on = await createEngine({ alone: ALONE, engine, relay, workers: 2 }), made = song([[0, [word, "a"]], [4, ["ra", "ku"]]]), s = await on.load(made.plan, made.sources.map((x) => ({ memory: "isolated" as const, ...x })), { mode: "realtime" }), node: any = await s.connect(output());
    await s.play();
    const { rendering } = s.status();
    await wait(() => s.status().position > 30_000);
    const first = node.heard.findIndex((v: number) => v), begun = tones[0].findIndex((v) => v !== 0), quiet = CI || Array.from({ length: 20_000 }, (_, i) => node.heard[first + i] === tones[0][begun + i]).every(Boolean);
    return { s, on, rendering, quiet };
  };
  const [fail, noise] = await Promise.all(["fail", "noise"].map(failure));
  check("a phrase that fails is silent, and says why", /cannot be sung/.test(fail.rendering!.failed[0]?.reason) && !fail.rendering!.failed[0].stopped && fail.quiet, fail.rendering!.failed[0]?.reason);
  check("sound that is no number is refused", /not a number/.test(noise.rendering!.failed[0]?.reason) && noise.quiet);
  await wait(() => fail.s.status().rendering!.ready === 1, "the other phrase");
  await Promise.all([fail, noise].map((f) => f.s.dispose()));
  const stopping = await Promise.all(["crash", "hang", "spin"].map(failure));
  for (const [i, f] of stopping.entries()) check(`${["a crash", "no answer", "an endless loop"][i]} ends the renderer after a second try, and the song plays on`, f.rendering!.failed[0]?.stopped && f.on.renderers.requests >= 2 && f.quiet && !f.s.status().broken, f.rendering!.failed[0]?.reason);
  // Without the word it works again, once it is asked to.
  const [{ s, on }] = stopping, good = song([[0, ["la", "la"]], [4, ["ra", "ku"]]]);
  await s.update(good.plan, good.sources.map((x) => ({ memory: "isolated" as const, ...x })));
  const asked = on.renderers.requests, still = s.status().rendering!.ready;
  s.renderAgain();
  await wait(() => s.status().rendering!.ready === 2, "the renderer");
  check("a stopped renderer works again when it is asked to", still === 0 && on.renderers.requests === asked + 2 && !s.status().rendering!.failed.length);
  await Promise.all(stopping.map((f) => f.s.dispose()));
  const messages: string[] = [];
  for (const w of ["fail", "crash"]) messages.push(await rendered(song([[8, [w, "a"]]])).then(() => "", (x) => String(x.message)));
  check("an export with a phrase that failed is an error", /Example Singer: this word cannot be sung/.test(messages[0]) && /Example Singer: \w/.test(messages[1]), messages.join("; "));
  check("the next export tries again", peak((await rendered(song([[0, ["la", "a"]]], { level: 0 })))[0]) > 0.1);
}
{
  // Waiting for the first phrase.
  const on = await createEngine({ alone: ALONE, engine, relay, workers: 2 }), made = song([[0, ["slow", "a"]], [4, ["ra", "ku"]]]), s = await on.load(made.plan, made.sources, { mode: "realtime" });
  await s.connect(output());
  const played = s.play();
  await wait(() => s.status().rendering!.waiting && s.status().rendering!.share > 0, "the waiting");
  check("the song waits for the phrase it begins with", s.status().position === 0);
  const next = song([[0, ["slow", "a"]], [4, ["ra", "ku"]]], { params: { level: 0.7 } });
  await s.update(next.plan, next.sources);
  await played;
  check("an edit does not end the waiting", !s.status().rendering!.waiting && s.status().rendering!.ready >= 1 && on.renderers.requests <= 2);
  await s.stop();
  const late = song([[0, ["slow", "b"]], [8, ["slow", "c"]]]);
  await s.update(late.plan, late.sources);
  const again = s.play();
  await wait(() => s.status().rendering!.waiting, "the waiting");
  const before = performance.now();
  await s.stop();
  await again;
  const { position } = s.status();
  await new Promise((r) => setTimeout(r, 60));
  check("stop ends the waiting", performance.now() - before < 1000 && s.status().position === position);
  await s.play({ at: 180_000 });
  check("what is near comes first", s.status().rendering!.ready < 2 || on.renderers.requests <= 6, s.status().rendering!.ready);
  await s.dispose();
  const memory = await on.load(base.plan, base.sources, { mode: "realtime" });
  await memory.connect(output());
  await memory.play();
  await wait(() => memory.status().rendering!.ready === 4, "the phrases");
  // The sound of phrases that are gone makes room for others.
  for (let i = 0; i < 12; i++) {
    const other = song(four.map(([b, [x, y]]) => [b, [x + i, y]])); await memory.update(other.plan, other.sources); await wait(() => memory.status().rendering!.ready === 4, "the phrases");
    if (i === 3) var used = memory.memoryUse[0];
    await new Promise((r) => setTimeout(r, 30));
  }
  check("edits do not fill the memory", memory.memoryUse[0] - used! < 2_000_000, memory.memoryUse[0] - used!);
  await memory.dispose();
}
{
  // A module sounds and looks the same alone and in a package.
  const alone = new Blob([read("sketch.wasm")]), packed = await openPackage(await pack([{ path: "plugin.wasm", body: alone, crc: await crcOf(alone) }])), forms = await Promise.all([alone, packed.code].map(async (b) => new WebAssembly.Module(await b.arrayBuffer())));
  const [a, b] = await Promise.all(forms.map(async (module) => { const made = song([[0, ["la", "la"]]], { level: 0 }); made.sources[0] = { id: "voice", module }; return { sound: await rendered(made), screen: String((await filesOf(module)).get("ui/main.soraotoui")) }; }));
  check("a module sounds and looks the same alone and in a package", same(a.sound, b.sound) && peak(a.sound[0]) > 0.01 && a.screen === b.screen && a.screen.length > 100);
}
{
  // The hiss of the voice goes to a channel of its own.
  const split = (made: Made, gain = 0): Made => ({ ...made, plan: { ...made.plan, master: 3, channels: [...made.plan.channels.slice(0, 2), { id: "hiss" }, { id: "master" }], edges: [{ id: "a", from: 0, to: 3 }, { id: "b", from: 1, to: 3 }, { id: "c", from: 0, output: 4, to: 2 }, { id: "d", from: 2, to: 3, gain }], plugins: [{ outputs: [4] }, {}] } as Plan });
  const together = (await rendered(silent))[0], open = (await rendered(split(silent)))[0], closed = (await rendered(split(silent, -200)))[0], apart = (a: Float32Array, b: Float32Array) => peak(a.map((v, i) => v - b[i]));
  check("an output of a renderer goes its own way", apart(together, open) < 1e-6 && peak(closed, 192000 - 2400, 192000) < 1e-6 && peak(open, 192000 - 2400, 192000) > 0.03, apart(together, open));
  check("identical samples: an output of its own", (await Promise.all((["shared", "isolated"] as const).map((memory) => rendered(split(base), { memory })))).every((x, _, all) => same(x, all[0])));
  const on = await createEngine({ alone: ALONE, engine, relay, workers: 4 }), s = await on.load(silent.plan, silent.sources), next = split(silent), asked = [0];
  try {
    await s.ahead();
    asked[0] = on.renderers.requests;
    for (const { plan, sources } of [next, silent]) { await s.update(plan, sources); await s.ahead(); asked.push(on.renderers.requests); }
    check("a phrase is made again for other outputs, and not for ones that it had", asked.join() === "4,8,8", asked);
  } finally { await s.dispose(); }
  const wrong = await rendered(split(song([[0, ["elsewhere", "a"]]]))).then(() => "", (x) => String(x.message));
  check("an output that nobody asked for is a failure", /the output 9, which nobody asked for/.test(wrong), wrong);
  const own = descriptorOf(code), told = (change: (d: any) => void) => { const d = structuredClone(own); change(d); try { checkRenderer(d, files); return true; } catch { return false; } }, aux = (d: any) => d.audio_buses.find((b: any) => b.id === 4);
  check("outputs that are not described well are refused", told(() => {}) && ![(d: any) => { delete aux(d).path; }, (d: any) => { aux(d).path = "main"; }, (d: any) => { aux(d).default_active = true; }, (d: any) => { delete d.renderer.outputs; }, (d: any) => { d.renderer.outputs[0].rendered_id = 3; }].some(told));
}
{
  // Nothing runs that was not allowed, and broken packages are refused.
  const refused = async (source: Partial<Source>) => { const made = song(four); Object.assign(made.sources[0], source); return e.load(made.plan, made.sources).then(() => "", (x) => String(x.message)); };
  { const own = descriptorOf(code), told = (timeline: any) => { try { checkRenderer({ ...own, renderer: { ...own.renderer!, timeline } }, files); return true; } catch { return false; } }; check("a renderer says what it needs of the tempo", [undefined, null, "none", "tempo", "position"].every(told) && !told("bar")); }
  const messages = [await refused({ renderer: undefined }), await refused({ renderer: { id: "x", files: new Map() } }), await refused({ module: tone })];
  check("a renderer and its descriptor belong together", messages.every((m, i) => [/no renderer\/main\.js/, /no renderer\/main\.js/, /does not name/][i].test(m)), messages.join("; "));
  const broken = await rendered(song(four, { more: { renderer: { id: "y", files: new Map([["renderer/main.js", new Blob(["export default 3"])]]) } } })).then(() => "", (x) => String(x.message));
  check("a renderer without its function is an error", /no default function/.test(broken), broken);
}
process.exit(failed ? 1 : 0);
