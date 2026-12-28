// Turns a compiled song into a Standard MIDI File of type 1 (spec §52.6 to §52.8).
import type { Curve } from "../host/types.ts";
import { between } from "./automation.ts";
import type { Source } from "./events.ts";
import { beatsOf, drumKey, joined, loud, placed, valueOf } from "./plan.ts";
import type { Channel, Performance, Song, Track } from "./song.ts";

/** What GarageBand imports at most. */
const GARAGEBAND_TRACKS = 32;
const DRUMS = 9, BEND = 48;
/** Seconds that a tempo ramp may be away from its place, a little below the 0.5 ms of the specification. */
const NEAR = 0.0004;
const PEDALS: Record<string, number> = { "pedal.sustain": 64, "pedal.sostenuto": 66, "pedal.una_corda": 67 };

/** A song that cannot be written, with all reasons in the message. */
export class ExportError extends Error {
  readonly at: Source[];
  constructor(reasons: Map<string, Source>) { super([...reasons.keys()].join("\n")); this.name = "ExportError"; this.at = [...reasons.values()]; }
}

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v));
const even = (x: number) => { const n = Math.floor(x), rest = x - n; return rest < 0.5 || (rest === 0.5 && n % 2 === 0) ? n : n + 1; };
const seven = (v: number) => clamp(Math.round(v * 127), 0, 127);
const utf8 = (text: string) => [...new TextEncoder().encode(text)];
/** A number in groups of seven bits. */
function sized(value: number): number[] {
  const out = [value & 127];
  for (let v = value >>> 7; v; v >>>= 7) out.unshift((v & 127) | 128);
  return out;
}
const meta = (type: number, data: number[]) => [0xff, type, ...sized(data.length), ...data];
const bytes = (n: number, count: number) => Array.from({ length: count }, (_, i) => (n >>> (8 * (count - 1 - i))) & 255);
const chunk = (id: string, data: number[]) => [...utf8(id), ...bytes(data.length, 4), ...data];

/** Messages of one MIDI track. `order` is for one tick: settings, note ends, and then what begins. */
class Lines {
  readonly #list: { tick: number; order: number; data: number[] }[] = [];
  add(tick: number, order: number, data: number[]) { this.#list.push({ tick, order, data }); }
  get chunk() {
    let before = 0;
    // Stable: messages of one tick and order stay as they were added.
    const out = this.#list.sort((a, b) => a.tick - b.tick || a.order - b.order).flatMap(({ tick, data }) => { const wait = sized(tick - before); before = tick; return [...wait, ...data]; });
    return chunk("MTrk", [...out, 0, ...meta(0x2f, [])]);
  }
}
const SETUP = 0, CONTROL = 1, OFF = 2, WORDS = 3, ON = 4;

interface Struck { on: number; off: number; key: number; velocity: number; event: Performance; tuned: number; expressive: boolean; gone?: boolean }

export function buildMidi(song: Song, options: { garageBand?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const { ppq, mpe, tracks: wanted } = { ppq: 960, mpe: "auto" as const, ...song.midi }, reasons = new Map<string, Source>(), refuse = (at: Source, message: string) => { if (!reasons.has(message)) reasons.set(message, at); };
  const tickOf = (beat: number) => even(beat * ppq), beat = (e: { start: Performance["start"] }) => e.start.minus(song.start).value;
  const channels = new Map(song.channels.map((c) => [c.name, c])), tracks = song.tracks.filter((t) => t.events.length && (!wanted || wanted.includes(t.name)));
  if (options.garageBand && tracks.length > GARAGEBAND_TRACKS) throw new Error(`GarageBand imports at most ${GARAGEBAND_TRACKS} tracks, and this song has ${tracks.length}`);

  // Notes with their ticks
  const struck = new Map(tracks.map((t) => [t, t.events.filter((e) => e.type !== "Drum").map((e): Struck => {
    const on = tickOf(beat(e)), key = Math.round(e.pitch!), bent = !!e.curve?.some((k) => k.value), tuned = e.pitch! - key;
    if (e.expression !== 1 || e.pan) refuse(e.sources[0], `${t.name}: MIDI has no ${e.pan ? "pan" : "expression"} for a single note`);
    if (key < 0 || key > 127) refuse(e.sources[0], `${t.name}: MIDI does not have this pitch`);
    return { on, off: Math.max(on + 1, tickOf(beat(e) + e.duration.value)), key, velocity: clamp(Math.round(e.velocity * 127), 1, 127), event: e, tuned, expressive: bent || tuned !== 0 || e.pressure !== undefined || e.timbre !== undefined };
  })]));
  const spread = (t: Track) => mpe === "on" || (mpe === "auto" && struck.get(t)!.some((n) => n.expressive));
  if (mpe === "off") for (const [t, notes] of struck) for (const n of notes) if (n.expressive) refuse(n.event.sources[0], `${t.name}: notes with their own pitch, pressure or timbre need mpe: auto`);

  // Channels. When one port is full, the next one begins.
  let port = 0, free: number[] = [];
  const single = [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15], zones: number[] = [];
  const places = new Map<Track, { port: number; channel: number; first: boolean; spread: boolean }>(), shared = new Map<Channel, { port: number; channel: number }>();
  for (const t of tracks) {
    if (!struck.get(t)!.length) { places.set(t, { port: 0, channel: DRUMS, first: true, spread: false }); continue; }
    if (spread(t)) { places.set(t, { port: -1, channel: 0, first: true, spread: true }); continue; }
    const c = channels.get(t.channel!)!, known = shared.get(c);
    if (known) { places.set(t, { ...known, first: false, spread: false }); continue; }
    if (!free.length) { free = [...single]; port = zones.push(0) - 1; }
    const place = { port, channel: free.shift()! };
    places.set(t, { ...place, first: true, spread: false });
    if (t.shared && c.sameKey === "merge") shared.set(c, place);
  }
  let zone = Math.max(1, zones.length);
  for (const p of places.values()) if (p.port < 0) p.port = zone++;

  // One physical key for each pitch: notes struck together are one, and a held note ends before its key is struck again.
  for (const c of new Set(tracks.filter((t) => t.shared && channels.get(t.channel!)!.sameKey === "merge").map((t) => t.channel!))) {
    const held = new Map<number, Struck>();
    for (const n of tracks.filter((t) => t.channel === c && !places.get(t)!.spread).flatMap((t) => struck.get(t)!).sort((a, b) => a.on - b.on)) {
      const h = held.get(n.key);
      if (h && h.on === n.on) { h.velocity = Math.max(h.velocity, n.velocity); h.off = Math.max(h.off, n.off); n.gone = true; continue; }
      if (h && n.on <= h.off) { n.off = Math.max(n.off, h.off); h.off = Math.max(h.on + 1, n.on - 1); }
      held.set(n.key, n);
    }
  }

  const written = tracks.map((t) => {
    const lines = new Lines(), { port, channel, first, spread } = places.get(t)!, notes = struck.get(t)!.filter((n) => !n.gone), c = channels.get(t.channel!)!, members = spread ? Array.from({ length: 15 }, (_, i) => i + 1) : [channel];
    lines.add(0, SETUP, meta(0x03, utf8(t.name)));
    if (port) lines.add(0, SETUP, meta(0x21, [port]));
    if (notes.length || channel !== DRUMS) {
      const cc = (tick: number, number: number, value: number, on = channel, order = CONTROL) => lines.add(tick, order, [0xb0 | on, number, value]);
      const parameter = (on: number, number: number, value: number) => { for (const [a, b] of [[101, 0], [100, number], [6, value], [38, 0], [101, 127], [100, 127]]) cc(0, a, b, on, SETUP); };
      if (spread) { parameter(channel, 6, members.length); for (const m of members) parameter(m, 0, BEND); }
      if (first) {
        const curve = (kind: string, rest: number) => { const a = c.automation.find((a) => a.target.kind === kind); return a ? joined(a.segments, rest, song) : rest; };
        // General MIDI hears a controller of volume as 40 log10(v / 127) decibels.
        const volume = loud(curve("gain", c.gain), curve("mute", Number(c.mute)));
        sampled(volume, (tick, v) => cc(tick, 7, clamp(Math.round(127 * 10 ** (v / 40)), 0, 127)));
        sampled(placed(curve("pan", c.pan), curve("balance", c.balance ?? 0)), (tick, v) => cc(tick, 10, clamp(Math.round(64 + v * (v < 0 ? 64 : 63)), 0, 127)));
        const players = song.tracks.filter((x) => x.channel === t.channel);
        for (const [target, number] of Object.entries(PEDALS)) {
          const own = players.map((x) => x.controls.filter((c) => c.target === target)), now = own.map(() => 0);
          let last = 0;
          for (const at of [...new Set(own.flat().map((c) => c.at.value))].sort((a, b) => a - b)) {
            own.forEach((list, i) => { for (const c of list) if (c.at.value === at) now[i] = Number(c.value); });
            const value = seven(Math.max(...now));
            if (value !== last) cc(tickOf(at - song.start.value), number, value);
            last = value;
          }
        }
      }
      const busy = members.map(() => -1);
      for (const n of [...notes].sort((a, b) => a.on - b.on)) {
        let on = channel;
        if (spread) {
          // The channel that is silent the longest, so that a release keeps its own pitch.
          const i = busy.reduce((best, off, k) => (off <= n.on && (best < 0 || off < busy[best]) ? k : best), -1);
          if (i < 0) { refuse(n.event.sources[0], `${t.name}: MPE has only ${members.length} notes at once`); continue; }
          busy[i] = n.off;
          on = members[i];
          const { curve, duration, pressure, timbre } = n.event, bend = (tick: number, steps: number) => { const v = clamp(Math.round(8192 + ((steps + n.tuned) / BEND) * 8192), 0, 16383); lines.add(tick, WORDS, [0xe0 | on, v & 127, v >> 7]); };
          bend(n.on, curve?.[0] && curve[0].at === 0 ? curve[0].value : 0);
          curve?.forEach((k, i) => {
            const next = curve[i + 1], span = next ? (next.at - k.at) * duration.value : 0, parts = next && k.ease !== "step" ? Math.min(1024, Math.ceil(span * 64)) : 1;
            for (let j = 0; j < parts; j++) { const tick = n.on + tickOf(k.at * duration.value + (span * j) / parts); if (tick > n.on && tick < n.off) bend(tick, parts === 1 ? k.value : between(k.value, next.value, j / parts, k.ease)); }
          });
          lines.add(n.on, WORDS, [0xd0 | on, seven(pressure ?? 0)]);
          cc(n.on, 74, seven(timbre ?? 0.5), on, WORDS);
        }
        lines.add(n.off, OFF, [0x80 | on, n.key, 0]);
        lines.add(n.on, ON, [0x90 | on, n.key, n.velocity]);
      }
    }
    for (const e of t.events) if (e.type === "Drum") {
      const on = tickOf(beat(e)), key = drumKey(e);
      if (key === undefined) { refuse(e.sources[0], `${t.name}: General MIDI has no drum sound ${e.drum}`); continue; }
      lines.add(on, ON, [0x90 | DRUMS, key, clamp(Math.round(e.velocity * 127), 1, 127)]);
      lines.add(Math.max(on + 1, tickOf(beat(e) + e.duration.value)), OFF, [0x80 | DRUMS, key, 0]);
    }
    const said = new Set<string>();
    for (const e of t.events) if (e.lyric && !e.lyric.index && !said.has(e.lyric.unit.hex)) {
      const { surface, wordAfter, phraseEnd, unit } = e.lyric, text = surface + (wordAfter ? " " : "") + (phraseEnd ? "\n" : "");
      said.add(unit.hex);
      if (text) lines.add(tickOf(beat(e)), WORDS, meta(0x05, utf8(text)));
    }
    return lines;
  });
  /** A curve as steps. A controller has only 128 values, so a finer one says nothing new. */
  function sampled(c: Curve, put: (tick: number, value: number) => void) {
    if (typeof c !== "object") { put(0, Number(c)); return; }
    const marks = beatsOf(c);
    let last: number | undefined;
    for (const [i, from] of marks.entries()) {
      const to = marks[i + 1] ?? from, a = valueOf(c, from), b = valueOf(c, to, true), parts = a === b || to === from ? 1 : Math.ceil((to - from) * 16);
      for (let k = 0; k < parts; k++) { const at = from + ((to - from) * k) / parts, v = valueOf(c, at); if (v !== last) put(tickOf(at), v); last = v; }
    }
  }
  if (reasons.size) throw new ExportError(reasons);

  // Tempo, meter and key
  const first = new Lines();
  if (song.info.copyright) first.add(0, SETUP, meta(0x02, utf8(song.info.copyright)));
  first.add(0, SETUP, meta(0x03, utf8(song.title)));
  let now = song.tempo[0]?.a ?? 120, said = 0;
  const say = (tick: number, micros: number) => { const n = Math.round(micros); if (n > 0xffffff) reasons.set(`MIDI has no tempo as slow as ${now}`, song.sections[0].sources[0]); if (n !== said) first.add(tick, SETUP, meta(0x51, bytes(n, 3))); said = n; };
  if (song.tempo[0]?.from.compare(song.start) !== 0) say(0, 60e6 / now);
  for (const s of song.tempo) {
    const from = s.from.minus(song.start).value, long = s.to.minus(s.from).value;
    if (s.a === s.b || s.ease === "step") { now = s.a; say(tickOf(from), 60e6 / s.a); }
    else {
      const pace = (u: number) => 60 / between(s.a, s.b, u, s.ease), steepest = (2 * 60 * Math.abs(s.b - s.a)) / Math.min(s.a, s.b) ** 2;
      const parts = Math.max(1, Math.min(Math.ceil(long * ppq), Math.ceil(Math.sqrt((long * steepest) / (8 * NEAR)))));
      // Each step takes exactly as long as its part of the ramp.
      for (let i = 0, tick = tickOf(from); i < parts; i++) {
        const next = tickOf(from + (long * (i + 1)) / parts), a = (tick / ppq - from) / long, b = (next / ppq - from) / long;
        if (next > tick) say(tick, (1e6 * Array.from({ length: 9 }, (_, k) => pace(clamp(a + ((b - a) * k) / 8, 0, 1)) * (k % 8 ? (k % 2 ? 4 : 2) : 1)).reduce((x, y) => x + y)) / 24);
        tick = next;
      }
    }
    if (s.a !== s.b) { now = s.b; say(tickOf(from + long), 60e6 / s.b); }
  }
  const meter = (tick: number, numerator: number, denominator: number) => first.add(tick, SETUP, meta(0x58, [numerator, Math.log2(denominator), 24, 8]));
  // A pickup is a short bar of its own, so that bar 1 begins where it should.
  const { n, d } = song.start;
  if (n && 16 % d === 0) { let a = (-n * 16) / d, b = 64; while (a % 2 === 0 && b > 4) { a /= 2; b /= 2; } if (a < 256) meter(0, a, b); }
  for (const m of song.meters) if (m.numerator < 256) meter(tickOf(m.at.minus(song.start).value), m.numerator, m.denominator);
  for (const { at, key } of song.keys) {
    // Files have no signature for the other scales.
    if (key.name !== "major" && !/^(natural_|harmonic_|melodic_)?minor$/.test(key.name)) continue;
    const minor = key.name !== "major", fifths = ((key.tonic + (minor ? 3 : 0)) * 7) % 12;
    first.add(tickOf(at.minus(song.start).value), SETUP, meta(0x59, [(fifths > 6 ? fifths - 12 : fifths) & 255, Number(minor)]));
  }
  if (reasons.size) throw new ExportError(reasons);
  const all = [first, ...written];
  return new Uint8Array([...chunk("MThd", [...bytes(1, 2), ...bytes(all.length, 2), ...bytes(ppq, 2)]), ...all.flatMap((l) => l.chunk)]);
}

/** Name for a song's MIDI file. */
export function midiFilename(title: string, garageBand = false): string {
  const name = title.trim().replace(/[\\/:*?"<>|\s]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "") || "soraotoDSL";
  return `${name}${garageBand ? "-garageband" : ""}.mid`;
}
