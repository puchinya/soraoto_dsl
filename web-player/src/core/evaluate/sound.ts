// What the tables of a render say: numbers for any bars and channels. Nothing here renders or reads sound.
import { db, loudness, momentary } from "../../../../engine/host/loudness.ts";
import { MASTER } from "../../../../engine/compiler/mix.ts";
import type { Song } from "../../../../engine/compiler/song.ts";
import { secondsAt } from "../timing.ts";
import { BANDS, type Band, RATE, STEP, THIRDS, type Table, WIDTH, transform } from "./meter.ts";
import { type Range, barsOf, noteName, sectionName } from "./places.ts";

export const SOUND_ABOUT = ["loudness", "dynamics", "balance", "spectrum", "stereo", "effects", "masking", "faults"] as const;
export type SoundAbout = (typeof SOUND_ABOUT)[number];
/** The tables of one channel. `dry` and `wet` lie before and after its effects, where it has some. */
export interface Tables { post: Table; dry?: Table; wet?: Table; /** Behind each effect in turn, where somebody asked for them. The last one is `wet`. */ steps?: { name: string; line?: number | string; table: Table }[] }
export interface Heard {
  song: Song;
  /** The bars that were rendered, and where each begins in the tables, with the end of the last one. */
  range: Range; at: number[];
  /** Whether the end of the song and what sounds after it belong to it. */
  tail: boolean;
  /** The master is the last one. A sound that is only tried is alone. */
  channels: { name: string; kind: string; tables: Tables }[];
}
type Numbers = Record<string, number | string>;
const round = (x: number, digits = 1) => (Number.isFinite(x) ? +x.toFixed(digits) : x < 0 ? -120 : 0);
const level = (power: number) => Math.max(-120, db(power));

/** The part of the tables that some bars are: bars as places in the lists, and samples. */
interface Part { first: number; last: number; from: number; to: number }
function partOf({ range, at, tail, channels }: Heard, { from, to }: Range): Part {
  const first = from - range.from, end = to - range.from + 1, whole = tail && to === range.to;
  return { first, last: whole ? end + 1 : end, from: at[first], to: whole ? channels[0].tables.post.frames : at[end] };
}
const sum = (list: ArrayLike<number>, a: number, b: number) => { let s = 0; for (let i = a; i < b; i++) s += list[i]; return s; };
const steps = ({ from, to }: Part, t: Table) => [Math.floor(from / STEP), Math.max(Math.floor(from / STEP) + 1, Math.min(t.ear.length, Math.round(to / STEP)))] as const;

/** Mean power behind the filter of the ear, in blocks of `long` steps, one every `every` steps. */
function blocksOf(t: Table, p: Part, long: number, every: number) {
  const [a, b] = steps(p, t), out: number[] = [];
  for (let i = a; i + long <= b; i += every) out.push(sum(t.ear, i, i + long) / (long * STEP));
  // Less than a block is still a sound.
  if (!out.length) out.push(sum(t.ear, a, b) / ((b - a) * STEP));
  return out;
}
export const lufs = (t: Table, p: Part) => Math.max(-120, loudness(blocksOf(t, p, 40, 10)));
/** Loudness range after EBU Tech 3342. */
function lra(t: Table, p: Part) {
  const loud = blocksOf(t, p, 300, 10).filter((x) => momentary(x) > -70);
  if (loud.length < 2) return 0;
  const gate = db(loud.reduce((a, b) => a + b, 0) / loud.length) - 20, list = loud.map(db).filter((x) => x > gate).sort((a, b) => a - b), at = (q: number) => list[Math.round(q * (list.length - 1))];
  return at(0.95) - at(0.1);
}
const top = (t: Table, p: Part) => { const [a, b] = steps(p, t); let m = 0; for (let i = a; i < b; i++) m = Math.max(m, t.top[i]); return m; };
const rms = (t: Table, p: Part) => (sum(t.ll, p.first, p.last) + sum(t.rr, p.first, p.last)) / (2 * Math.max(1, p.to - p.from));
export const crest = (t: Table, p: Part) => { const m = top(t, p), r = rms(t, p); return r > 1e-12 ? db(m * m / r) : 0; };
/** How far the sound rises within 10 ms where it rises the most: the mean of the strongest tenth of the hits. */
function attack(t: Table, p: Part) {
  const [a, b] = steps(p, t), rises: number[] = [], at = (i: number) => level(t.power[i] / (2 * STEP));
  for (let i = Math.max(a, 5); i < b; i++) {
    const now = at(i), before = level(sum(t.power, i - 5, i) / (10 * STEP));
    if (now > -50 && now - before > 3) { rises.push(Math.min(40, now - before)); i += 4; }
  }
  if (!rises.length) return 0;
  rises.sort((x, y) => y - x);
  const n = Math.ceil(rises.length / 10);
  return rises.slice(0, n).reduce((x, y) => x + y, 0) / n;
}
const bandsOf = (t: Table, p: Part) => { const out = new Float64Array(WIDTH); for (let b = p.first; b < p.last; b++) for (let i = 0; i < WIDTH; i++) out[i] += t.left[b * WIDTH + i] + t.right[b * WIDTH + i]; for (let i = 0; i < WIDTH; i++) out[i] /= 2 * Math.max(1, p.to - p.from); return out; };
/** Levels of the wide bands in dB. */
export const wide = (t: Table, p: Part) => { const all = bandsOf(t, p); return Object.fromEntries(BANDS.map(([name], i) => [name, round(level(all[THIRDS.length + i]))])) as Record<Band, number>; };
function shape(t: Table, p: Part) {
  const all = bandsOf(t, p).subarray(0, THIRDS.length), total = sum(all, 0, all.length), most = Math.max(...all);
  if (total < 1e-12) return { centroid_hz: 0, tilt_db_per_octave: 0 };
  // Only what can be heard next to the loudest band says how the sound leans.
  const heard = THIRDS.flatMap((hz, i) => (all[i] > most * 1e-6 ? [[Math.log2(hz), db(all[i])]] : [])), mx = heard.reduce((s, h) => s + h[0], 0) / heard.length, my = heard.reduce((s, h) => s + h[1], 0) / heard.length, xx = heard.reduce((s, h) => s + (h[0] - mx) ** 2, 0);
  return { centroid_hz: Math.round(THIRDS.reduce((s, hz, i) => s + hz * all[i], 0) / total), tilt_db_per_octave: round(xx ? heard.reduce((s, h) => s + (h[0] - mx) * (h[1] - my), 0) / xx : 0) };
}
function sides(l: number, r: number, both: number) {
  const mid = (l + r + 2 * both) / 4, side = (l + r - 2 * both) / 4;
  return l + r < 1e-9 ? null : { correlation: round(l > 1e-12 && r > 1e-12 ? both / Math.sqrt(l * r) : 0, 2), side_minus_mid_db: round(Math.max(-60, Math.min(60, db(side) - db(mid)))), right_minus_left_db: round(Math.max(-60, Math.min(60, db(r) - db(l)))) };
}

export interface Row { [key: string]: unknown }
/** One group of bars of one channel, as numbers. Null where nothing sounds. */
function numbers(heard: Heard, about: SoundAbout, name: string, range: Range): Numbers | null {
  const channel = heard.channels.find((c) => c.name === name)!, { post: t, dry, wet } = channel.tables, p = partOf(heard, range), silent = top(t, p) < 1e-5;
  if (silent && about !== "faults" && about !== "effects") return null;
  if (about === "loudness") return { lufs: round(lufs(t, p)), loudest_3s_lufs: round(Math.max(...blocksOf(t, p, 300, 10).map(momentary))), range_lu: round(lra(t, p)), ...(t.peak ? { true_peak_dbtp: round(db(Math.max(...t.peak.subarray(p.first, p.last)) ** 2)) } : { peak_db: round(db(top(t, p) ** 2)) }) };
  if (about === "dynamics") return { crest_db: round(crest(t, p)), peak_minus_loudness_db: round(db(top(t, p) ** 2) - lufs(t, p)), attack_db: round(attack(t, p)) };
  if (about === "balance") {
    const own = lufs(t, p), parts = heard.channels.filter((c) => c.kind === "track" || c.kind === "instrument").map((c) => 10 ** (lufs(c.tables.post, p) / 10)), all = parts.reduce((a, b) => a + b, 0);
    return { lufs: round(own), ...((channel.kind === "track" || channel.kind === "instrument") && all && { share_percent: round(100 * 10 ** (own / 10) / all) }), minus_master_db: round(own - lufs(heard.channels.at(-1)!.tables.post, p)) };
  }
  if (about === "spectrum") return { ...wide(t, p), ...shape(t, p) };
  if (about === "stereo") {
    const whole = sides(sum(t.ll, p.first, p.last), sum(t.rr, p.first, p.last), sum(t.lr, p.first, p.last)), deep = sides(sum(t.deepLeft, p.first, p.last), sum(t.deepRight, p.first, p.last), sum(t.deepBoth, p.first, p.last));
    return whole && { ...whole, ...(deep && { correlation_below_120hz: deep.correlation }) };
  }
  if (about === "effects") {
    if (!dry || !wet || top(dry, p) < 1e-5) return null;
    const a = wide(dry, p), b = wide(wet, p), s = sides(sum(dry.ll, p.first, p.last), sum(dry.rr, p.first, p.last), sum(dry.lr, p.first, p.last)), z = sides(sum(wet.ll, p.first, p.last), sum(wet.rr, p.first, p.last), sum(wet.lr, p.first, p.last));
    return { loudness_db: round(lufs(wet, p) - lufs(dry, p)), crest_db: round(crest(wet, p) - crest(dry, p)), ...Object.fromEntries(BANDS.map(([n]) => [`${n}_db`, a[n] < -90 && b[n] < -90 ? 0 : round(b[n] - a[n])])), width_db: s && z ? round((z.side_minus_mid_db as number) - (s.side_minus_mid_db as number)) : 0 };
  }
  return null;
}
/** What each effect of a channel does to the sound that comes to it, one behind the other. Everything is heard, nothing is read from its settings. */
export function perEffect(heard: Heard, name: string, range: Range): Row[] {
  const { dry, steps: chain = [] } = heard.channels.find((c) => c.name === name)!.tables, p = partOf(heard, range);
  return chain.map(({ name: effect, line, table: b }, i): Row => {
    const a = i ? chain[i - 1].table : dry!, head = { effect: i + 1, name: effect, ...(line !== undefined && { line }) };
    if (top(a, p) < 1e-5) return { ...head, silent: true };
    const [from, to] = steps(p, a), gains: number[] = [], all = [bandsOf(a, p), bandsOf(b, p)], most = Math.max(...all.flatMap((x) => [...x.subarray(0, THIRDS.length)]));
    // How loud it lets each 10 ms through. Where little comes in, what comes out may be an echo.
    let loudest = 0;
    for (let k = from; k < to; k++) loudest = Math.max(loudest, a.power[k]);
    for (let k = from; k < to; k++) if (a.power[k] > loudest * 1e-3) gains.push(level(b.power[k] / (2 * STEP)) - level(a.power[k] / (2 * STEP)));
    gains.sort((x, y) => x - y);
    const at = (q: number) => round(gains[Math.round(q * (gains.length - 1))]), before = sides(sum(a.ll, p.first, p.last), sum(a.rr, p.first, p.last), sum(a.lr, p.first, p.last)), after = sides(sum(b.ll, p.first, p.last), sum(b.rr, p.first, p.last), sum(b.lr, p.first, p.last));
    const bands = THIRDS.flatMap((hz, k) => (Math.max(all[0][k], all[1][k]) > most * 1e-5 ? [{ hz: Math.round(hz), db: round(level(all[1][k]) - level(all[0][k])) }] : [])).filter((x) => Math.abs(x.db) >= 0.5).sort((x, y) => Math.abs(y.db) - Math.abs(x.db)).slice(0, 4);
    const width = before && after ? round((after.side_minus_mid_db as number) - (before.side_minus_mid_db as number)) : 0;
    return {
      ...head, loudness_db: round(lufs(b, p) - lufs(a, p)), peak_in_db: round(level(top(a, p) ** 2)), peak_out_db: round(level(top(b, p) ** 2)), crest_db: round(crest(b, p) - crest(a, p)),
      ...(gains.length && { gain_db: { usual: at(0.5), least: at(0.02), most: at(0.98) } }), ...(bands.length && { bands: Object.fromEntries(bands.map((x) => [`${x.hz} Hz`, x.db])) }), ...(width && { width_db: width }),
    };
  });
}
/** What makes a row worth a look first. */
const badness: Partial<Record<SoundAbout, (n: Numbers) => number>> = {
  loudness: (n) => Number(n.true_peak_dbtp ?? n.peak_db), dynamics: (n) => -Number(n.crest_db), balance: (n) => Number(n.share_percent ?? 0), stereo: (n) => -Number(n.correlation),
  spectrum: (n) => { const v = BANDS.map(([b]) => Number(n[b])); return Math.max(...v) - v.reduce((a, b) => a + b, 0) / v.length; },
  effects: (n) => Math.max(...Object.values(n).map((v) => Math.abs(Number(v)))),
};
const biggest = (n: Numbers) => Math.max(...Object.entries(n).filter(([k]) => k !== "centroid_hz").map(([, v]) => Math.abs(Number(v))));

export interface Asked { about: SoundAbout; range: Range; channel?: string; by: "whole" | "section" | "bar" | "channel"; compare?: Range }
interface Group { label: Row; channel: string; range: Range }
export function groupsOf(song: Song, by: Asked["by"], range: Range, channel: string, channels: readonly string[]): Group[] {
  const bars = barsOf(song).filter((b) => b.bar >= range.from && b.bar <= range.to);
  if (by === "bar") return bars.map((b) => ({ label: { bar: b.bar }, channel, range: { from: b.bar, to: b.bar } }));
  if (by === "channel") return channels.map((c) => ({ label: { channel: c }, channel: c, range }));
  if (by === "section") return [...new Set(bars.map((b) => b.section))].map((s) => { const own = bars.filter((b) => b.section === s), r = { from: own[0].bar, to: own.at(-1)!.bar }; return { label: { section: sectionName(song, s), bars: `${r.from}-${r.to}` }, channel, range: r }; });
  return [{ label: {}, channel, range }];
}
/** Rows with numbers, the worst first when `worst` is asked for. */
export function measure(heard: Heard, { about, range, channel, by, compare }: Asked, worst = false): Row[] {
  if (about === "masking") return masking(heard, range, channel);
  if (about === "faults") return faults(heard, range, channel);
  const names = heard.channels.map((c) => c.name), perChannel = about === "balance" || about === "effects", how = perChannel && by === "whole" && channel === undefined ? "channel" : by;
  const rows = groupsOf(heard.song, how, range, channel ?? names.at(-1)!, names).flatMap((g): { row: Row; n: number }[] => {
    const own = numbers(heard, about, g.channel, g.range);
    if (!own) return about === "effects" ? [] : [{ row: { ...g.label, silent: true }, n: -Infinity }];
    if (!compare) return [{ row: { ...g.label, ...own }, n: badness[about]!(own) }];
    const other = numbers(heard, about, g.channel, compare);
    if (!other) return [{ row: { ...g.label, compared_is_silent: true }, n: -Infinity }];
    const less = Object.fromEntries(Object.entries(own).map(([k, v]) => [k, round(Number(v) - Number(other[k] ?? v), 2)]));
    return [{ row: { ...g.label, ...less }, n: biggest(less) }];
  });
  return (worst ? rows.sort((a, b) => b.n - a.n) : rows).map((r) => r.row);
}

/** How much two channels need the same bands: 0 to 50 % of what both have. */
export function masking(heard: Heard, range: Range, only?: string): Row[] {
  const master = heard.channels.at(-1)!.tables.post, list = heard.channels.filter((c) => c.kind === "track" || c.kind === "instrument"), p = partOf(heard, range), out: { row: Row; n: number }[] = [];
  const floor = Array.from({ length: p.last - p.first }, (_, k) => { let m = 0; for (let i = 0; i < THIRDS.length; i++) m = Math.max(m, master.left[(p.first + k) * WIDTH + i] + master.right[(p.first + k) * WIDTH + i]); return m * 10 ** -2.4; });
  for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) {
    if (only && a.name !== only && b.name !== only) continue;
    const less = new Float64Array(THIRDS.length), x = a.tables.post, y = b.tables.post;
    let all = 0, shared = 0, top = 0, topBar = p.first;
    for (let bar = p.first; bar < p.last; bar++) {
      let here = 0;
      for (let k = 0; k < THIRDS.length; k++) {
        const o = bar * WIDTH + k, u = x.left[o] + x.right[o], v = y.left[o] + y.right[o];
        all += u + v;
        if (Math.max(u, v) < floor[bar - p.first]) continue;
        here += Math.min(u, v); less[k] += Math.min(u, v);
      }
      shared += here;
      if (here > top) { top = here; topBar = bar; }
    }
    if (all < 1e-9 || shared / all < 0.01) continue;
    const at = less.indexOf(Math.max(...less));
    out.push({ n: shared, row: { channels: `${a.name} + ${b.name}`, shared_percent: round(100 * shared / all), mostly_at_hz: Math.round(THIRDS[at]), most_in_bar: Math.min(topBar, heard.at.length - 2) + heard.range.from } });
  }
  return out.sort((a, b) => b.n - a.n).map((o) => o.row);
}

const listBars = (bars: number[]) => { const out: string[] = []; for (let i = 0; i < bars.length; i++) { const from = bars[i]; while (bars[i + 1] === bars[i] + 1) i++; out.push(from === bars[i] ? `${from}` : `${from}-${bars[i]}`); } return out.length > 12 ? `${out.slice(0, 12).join(", ")}, … (${bars.length} bars)` : out.join(", "); };
/** What is broken: overs, clicks, an offset, silence, and notes that nobody hears. */
export function faults(heard: Heard, range: Range, only?: string): Row[] {
  const out: Row[] = [], p = partOf(heard, range), bar = (i: number) => Math.min(i, heard.at.length - 2) + heard.range.from, master = heard.channels.at(-1)!;
  for (const c of heard.channels) {
    if (only ? c.name !== only : c !== master && c.kind !== "track" && c.kind !== "instrument") continue;
    const t = c.tables.post, bars = Array.from({ length: p.last - p.first }, (_, i) => p.first + i), length = (i: number) => (heard.at[i + 1] ?? t.frames) - heard.at[i];
    if (c === master || only) {
      const over = [...new Set(bars.filter((i) => t.over[i]).map(bar))], quiet = bars.filter((i) => i < heard.at.length - 1 && t.ll[i] + t.rr[i] < 1e-9 * length(i)).map(bar);
      if (over.length) out.push({ fault: "above 0 dBFS", channel: c.name, bars: listBars(over), peak_db: round(db(top(t, p) ** 2)) });
      if (quiet.length) out.push({ fault: "silent", channel: c.name, bars: listBars(quiet) });
    }
    if (c !== master && top(t, p) < 1e-5) out.push({ fault: "never sounds", channel: c.name });
    const off = bars.filter((i) => length(i) > 0 && Math.max(Math.abs(t.sumLeft[i]), Math.abs(t.sumRight[i])) / length(i) > 0.005).map(bar);
    if (off.length) out.push({ fault: "offset from zero", channel: c.name, bars: listBars([...new Set(off)]) });
    // A click is one jump that stands alone. In a sawtooth or a cymbal its neighbours are as large, and where a note begins it is the hit of the note.
    const begins = startsOf(heard, c.name);
    const [a, b] = steps(p, t), clicks: number[] = [];
    for (let i = Math.max(a, 4); i < Math.min(b, t.jump.length - 4); i++) if (t.jump[i] > 0.1 && !begins.has(i)) { let near = 0; for (const d of [-4, -3, -2, 2, 3, 4]) near = Math.max(near, t.jump[i + d]); if (t.jump[i] > 8 * near) clicks.push(i); }
    if (clicks.length) out.push({ fault: "click", channel: c.name, count: clicks.length, bars: listBars([...new Set(clicks.map((i) => bar(Math.max(0, heard.at.findLastIndex((s) => s <= i * STEP)))))]) });
  }
  return out;
}

/** The sample of a beat in the tables. */
export const clockOf = ({ song, range, at }: Heard) => { const zero = at[0] - secondsAt(song, barsOf(song).find((b) => b.bar === range.from)!.from) * RATE; return (beat: number) => zero + secondsAt(song, beat) * RATE; };
/** The steps where a note of a channel begins, or any note for what mixes many of them. */
function startsOf(heard: Heard, channel: string) {
  const own = heard.song.tracks.filter((t) => t.channel === channel), clock = clockOf(heard), out = new Set<number>();
  for (const t of own.length ? own : heard.song.tracks) for (const e of t.events) { const i = Math.floor(clock(e.start.value - heard.song.start.value) / STEP); for (let k = i - 1; k <= i + 2; k++) out.add(k); }
  return out;
}

/** Notes in the song whose channel stays below -60 dB while they last. */
export function unheard(heard: Heard, asked: Range, only?: string): { track: string; bar: number; beat: number; pitch?: number; drum?: string; event: Song["tracks"][number]["events"][number] }[] {
  const { song, channels } = heard, bars = barsOf(song), clock = clockOf(heard), out: ReturnType<typeof unheard> = [];
  for (const track of song.tracks) {
    const t = channels.find((c) => c.name === track.channel)?.tables.post;
    if (!t || (only && track.name !== only)) continue;
    for (const event of track.events) {
      const beat = event.start.value - song.start.value, b = bars.find((x) => beat >= x.from - 1e-6 && beat < x.to - 1e-6);
      if (!b || b.bar < asked.from || b.bar > asked.to) continue;
      const from = Math.max(0, Math.floor(clock(beat) / STEP)), to = Math.min(t.top.length, Math.ceil(clock(beat + event.duration.value) / STEP) + 10);
      let m = 0;
      for (let i = from; i < to; i++) m = Math.max(m, t.top[i]);
      if (m < 0.001) out.push({ track: track.name, bar: b.bar, beat: beat - b.from + 1, pitch: event.pitch, drum: event.drum, event });
    }
  }
  return out;
}

const FINE = 32768;
let fine: ReturnType<typeof transform> | undefined;
/** Frequencies that stand out of what is around them, in some pieces of a sound. */
export function resonances(pieces: readonly (readonly [Float32Array, Float32Array])[], most = 5): Row[] {
  fine ??= transform(FINE);
  const power = new Float64Array(FINE / 2), hz = (k: number) => k * RATE / FINE;
  let windows = 0;
  for (let [l, r] of pieces) {
    if (l.length < FINE) { const long = [l, r].map((x) => { const y = new Float32Array(FINE); y.set(x); return y; }); [l, r] = long; }
    for (let from = 0; from + FINE <= l.length; from += FINE / 2) { fine(l, r, from, (k, a, b) => { power[k] += a + b; }); windows++; }
  }
  const loudest = Math.max(...power), found: { hz: number; out: number; power: number }[] = [];
  if (!windows || loudest / windows < 1e-10) return [];
  for (let k = Math.ceil(25 / hz(1)); k < FINE / 2 - 2; k++) {
    if (power[k] < loudest * 1e-5 || power[k] < power[k - 1] || power[k] <= power[k + 1]) continue;
    // About 60 of them tell the middle as well as all.
    const near: number[] = [], low = Math.max(1, Math.floor(k * 2 ** (-1 / 6)) - 3), high = Math.min(FINE / 2, Math.ceil(k * 2 ** (1 / 6)) + 4), step = Math.max(1, Math.floor((high - low) / 60));
    for (let i = low; i < high; i += step) near.push(power[i]);
    near.sort((a, b) => a - b);
    const middle = near[near.length >> 1], out = db(power[k] / Math.max(middle, 1e-30));
    if (out < 6) continue;
    // Between two bins, from the shape of the top.
    const [a, b, c] = [k - 1, k, k + 1].map((i) => Math.log(power[i] + 1e-30)), at = k + (a === c ? 0 : (a - c) / (2 * (a - 2 * b + c)));
    found.push({ hz: hz(at), out, power: power[k] });
  }
  // What stands out counts as much as how loud it is.
  found.sort((a, b) => db(b.power) + b.out / 2 - db(a.power) - a.out / 2);
  const kept: typeof found = [];
  for (const f of found) if (kept.length < most && kept.every((o) => Math.abs(Math.log2(o.hz / f.hz)) > 1 / 24)) kept.push(f);
  return kept.map((f) => { const pitch = 69 + 12 * Math.log2(f.hz / 440); return { hz: round(f.hz), note: noteName(pitch), cents: Math.round(100 * (pitch - Math.round(pitch))), stands_out_db: round(Math.min(f.out, 99)) }; });
}

/** Differences between two renders, the largest first. `floor`: smaller ones do not count. */
export function compared(before: Heard, after: Heard, range: Range, floor: number, only?: string): { rows: Row[]; master_db: number } {
  const pa = partOf(before, range), pb = partOf(after, range), rows: { row: Row; n: number }[] = [], pairs = (h: Heard) => new Map(masking(h, range, only).map((r) => [String(r.channels), Number(r.shared_percent)]));
  // What sounds after the song is only in one of the two when the other ends earlier.
  if (before.tail !== after.tail) { for (const [h, p] of [[before, pa], [after, pb]] as const) { p.last = Math.min(p.last, range.to - h.range.from + 1); p.to = h.at[p.last]; } }
  let master = 0;
  for (const name of [...new Set([...after.channels, ...before.channels].map((c) => c.name))]) {
    if (only && name !== only && name !== MASTER) continue;
    const a = before.channels.find((c) => c.name === name)?.tables.post, b = after.channels.find((c) => c.name === name)?.tables.post, quiet = (t: Table | undefined, p: Part) => !t || top(t, p) < 1e-5;
    if (quiet(a, pa) || quiet(b, pb)) { if (quiet(a, pa) !== quiet(b, pb)) rows.push({ n: 1000, row: { channel: name, ...(quiet(a, pa) ? { now_sounds: true } : { now_silent: true }) } }); continue; }
    const la = lufs(a!, pa), lb = lufs(b!, pb), more = lb - la, wa = wide(a!, pa), wb = wide(b!, pb), row: Row = { channel: name }, sizes: number[] = [], put = (key: string, d: number) => { if (Math.abs(d) >= floor) { row[key] = round(d); sizes.push(Math.abs(d)); } };
    if (name === MASTER) master = more;
    if (only && name !== only) continue;
    put("loudness_db", more);
    for (const [band] of BANDS) if (wa[band] > -90 || wb[band] > -90) put(`${band}_db`, wb[band] - wa[band] - more);
    put("crest_db", crest(b!, pb) - crest(a!, pa));
    const s = [[a!, pa], [b!, pb]].map(([t, p]) => { const u = t as Table, q = p as Part; return sides(sum(u.ll, q.first, q.last), sum(u.rr, q.first, q.last), sum(u.lr, q.first, q.last)); });
    if (s[0] && s[1] && Math.abs((s[1].correlation as number) - (s[0].correlation as number)) >= Math.max(0.05, floor / 10)) { row.correlation = round((s[1].correlation as number) - (s[0].correlation as number), 2); sizes.push(1); }
    if (sizes.length) rows.push({ row, n: Math.max(...sizes) });
  }
  const a = pairs(before), b = pairs(after);
  for (const key of new Set([...a.keys(), ...b.keys()])) { const d = (b.get(key) ?? 0) - (a.get(key) ?? 0); if (Math.abs(d) >= 3) rows.push({ row: { masking: key, shared_percent: round(d) }, n: Math.abs(d) / 3 }); }
  return { rows: rows.sort((x, y) => y.n - x.n).map((r) => r.row), master_db: round(master) };
}

/** What a render tells at once. */
export function summary(heard: Heard): Row {
  const master = heard.channels.at(-1)!.tables.post, { range } = heard, p = partOf(heard, range), at = (i: number) => Math.min(i, heard.at.length - 2) + range.from, bars = Array.from({ length: heard.at.length - 1 }, (_, i) => i);
  const over = [...new Set(Array.from(master.over, (n, i) => (n ? at(i) : -1)).filter((n) => n >= 0))], quiet = bars.filter((i) => master.ll[i] + master.rr[i] < 1e-9 * (heard.at[i + 1] - heard.at[i])).map(at), dead = heard.channels.slice(0, -1).filter((c) => top(c.tables.post, p) < 1e-5).map((c) => c.name);
  return { lufs: round(lufs(master, p)), true_peak_dbtp: round(level(Math.max(...master.peak!) ** 2)), ...(over.length && { bars_above_0_dbfs: listBars(over) }), ...(quiet.length && { silent_bars: listBars(quiet) }), ...(dead.length && { channels_without_sound: dead.join(", ").slice(0, 300) }) };
}
/** One short sound: how fast it comes and how long it stays. `end`: the sample where its last note ends. */
export function character(heard: Heard, end: number): Row {
  const t = heard.channels.at(-1)!.tables.post, p = partOf(heard, heard.range), m = top(t, p), first = t.top.findIndex((v) => v > m * 0.01), full = t.top.findIndex((v) => v >= m * 0.9), from = Math.floor(end / STEP);
  if (m < 1e-5) return { silent: true };
  let last = from;
  for (let i = from; i < t.top.length; i++) if (t.top[i] > m * 0.001) last = i;
  const w = numbers(heard, "stereo", heard.channels.at(-1)!.name, heard.range);
  return { lufs: round(lufs(t, p)), attack_ms: Math.max(0, full - first) * 10, rings_ms: Math.max(0, last - from) * 10, ...(last >= t.top.length - 2 && { rings_longer: true }), ...wide(t, p), ...shape(t, p), ...(w && { correlation: w.correlation }) };
}

/** Loudness and highest sample of some bars. `dry`: before the effects. */
export function levelOf(heard: Heard, name: string, range: Range, dry = false) {
  const { post, dry: before } = heard.channels.find((c) => c.name === name)!.tables, t = (dry && before) || post, p = partOf(heard, range);
  return { lufs: round(lufs(t, p), 2), peak_db: round(level(top(t, p) ** 2)) };
}
