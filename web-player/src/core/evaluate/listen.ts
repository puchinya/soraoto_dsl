// Cuts some bars out of a kept sound, for an agent that can hear.
import { db } from "../../../../engine/host/loudness.ts";
import { FORMATS, type OpenWriter } from "../formats.ts";
import { quantize } from "../wav.ts";
import { PIECE } from "./bench.ts";
import type { Hands } from "./hands.ts";
import { RATE } from "./meter.ts";
import type { Kept } from "./renders.ts";
import type { Voice } from "./voice.ts";
import type { Beside } from "./words.ts";

export const MODES = ["mono", "stereo", "side"] as const;
export type Mode = (typeof MODES)[number];
export const LISTENS = ["wav", "flac", "opus"] as const;
export type Listen = (typeof LISTENS)[number];
/** Seconds that are given before and after the bars. */
const BEFORE = 0.5, AFTER = 1;
/** The highest sample after the loudness was matched: -1 dBFS. */
const TOP = 10 ** (-1 / 20);
/** Seconds that one answer may have, all in all. */
export const mostSeconds = (format: Listen, mode: Mode) => (format === "opus" ? 20 : mode === "stereo" ? 5 : 10);

export interface Cut { from: number; to: number; /** Where the bars begin in it. */ start: number }
/** The samples to give for `from` to `to`. Around a render of some bars nothing is there. */
export function around(k: Kept, from: number, to: number): Cut {
  const end = k.heard.channels[0].tables.post.frames, a = Math.max(0, Math.round(from - BEFORE * RATE)), b = Math.min(end, Math.round(to + AFTER * RATE));
  return { from: a, to: b, start: from - a };
}
/** `gain` in dB is asked for. What it lacks in the end, so that nothing distorts, is `short`. */
export async function listen(k: Kept, tap: number, cut: Cut, { mode, format, gain = 0 }: { mode: Mode; format: Listen; gain?: number }, { hands, open }: { hands: Pick<Hands, "read">; open: OpenWriter }): Promise<{ data: string; mimeType: string; short: number }> {
  const [l, r] = await hands.read(k.sound!.folder, tap, cut.from, cut.to), sound = mode === "stereo" ? [l, r] : [l.map((x, i) => (mode === "mono" ? x + r[i] : x - r[i]) / 2)];
  let peak = 0;
  for (const x of sound) for (const v of x) peak = Math.max(peak, Math.abs(v));
  const want = 10 ** (gain / 20), most = gain && peak * want > TOP ? TOP / peak : want, bitDepth = { wav: 16, flac: 24, opus: 32 }[format];
  const writer = open(format, { sampleRate: RATE, channels: sound.length, bitDepth, frames: l.length, tags: {}, ...(format === "opus" && { bitrate: mode === "stereo" ? 128_000 : 64_000 }) });
  const samples = quantize(sound, 0, { bitDepth: bitDepth as 16, dither: "none", ditherSeed: 0 }, most);
  if (format === "opus") for (let i = 0; i < samples.length; i++) samples[i] = Math.max(-1, Math.min(1, samples[i]));
  await writer.write(samples);
  return { data: await base64(await writer.end()), mimeType: format === "opus" ? "audio/ogg" : FORMATS[format].type, short: most < want ? db((want / most) ** 2) : 0 };
}
/** Parts of a length that needs no padding, as the browser turns them into text one by one. */
const PART = 3 * 8192;
async function base64(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer()), out: string[] = [];
  for (let i = 0; i < bytes.length; i += PART) out.push(btoa(String.fromCharCode(...bytes.subarray(i, i + PART))));
  return out.join("");
}
/** At most `count` places of a sound that are heard as a whole, for what needs no more than a sample of it. */
export async function pieces(hands: Pick<Hands, "read">, k: Kept, tap: number, from: number, to: number, count = 12, long = 1 << 16) {
  const all = Math.ceil((to - from) / long), n = Math.min(count, all), out: [Float32Array, Float32Array][] = [];
  for (let i = 0; i < n; i++) { const at = Math.round(from + (n < all ? i * (to - from - long) / (n - 1) : i * long)); out.push(await hands.read(k.sound!.folder, tap, at, Math.min(to, at + long))); }
  return out;
}

const known = new WeakMap<Kept, Map<string, Promise<unknown>>>();
/** What each piece of a sound gives, one after the other. What was made once is kept with the render. */
async function inPieces<T extends Record<keyof T, Float32Array<ArrayBuffer>>>(k: Kept, name: string, from: number, to: number, make: (from: number, to: number) => Promise<T>): Promise<{ all: T; start: number }> {
  let kept = known.get(k);
  if (!kept) known.set(k, kept = new Map());
  const first = Math.floor(from / PIECE), parts: Promise<T>[] = [];
  for (let i = first; i * PIECE < to; i++) {
    const key = `${name} ${i}`;
    let part = kept.get(key) as Promise<T> | undefined;
    if (!part) { kept.set(key, part = make(i * PIECE, (i + 1) * PIECE)); part.catch(() => kept.delete(key)); }
    parts.push(part);
  }
  const list = await Promise.all(parts), whole = (key: keyof T) => { const out = new Float32Array(list.reduce((n, v) => n + v[key].length, 0)); let at = 0; for (const v of list) { out.set(v[key], at); at += v[key].length; } return out; };
  return { all: Object.fromEntries((Object.keys(list[0]) as (keyof T)[]).map((key) => [key, whole(key)])) as T, start: first * PIECE };
}
/** The voice of a channel from sample `from` to `to`, and the sample where it begins. */
export async function voiceIn(hands: Pick<Hands, "voice">, k: Kept, tap: number, from: number, to: number): Promise<{ voice: Voice; start: number }> { const { all, start } = await inPieces<Voice>(k, `voice ${tap}`, from, to, (a, b) => hands.voice(k.sound!.folder, tap, a, b)); return { voice: all, start }; }
/** The same place of a channel beside the master. */
export async function besideIn(hands: Pick<Hands, "beside">, k: Kept, tap: number, master: number, from: number, to: number): Promise<{ beside: Beside; start: number }> { const { all, start } = await inPieces<Beside>(k, `beside ${tap}`, from, to, (a, b) => hands.beside(k.sound!.folder, tap, master, a, b)); return { beside: all, start }; }
