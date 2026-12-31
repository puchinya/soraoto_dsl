// Voices that are made here, so that their mistakes are known. Plays nothing.
import assert from "node:assert/strict";
import { compileSong } from "../scripts/songs.ts";
import { Meter, RATE } from "../src/core/evaluate/meter.ts";
import { barsOf } from "../src/core/evaluate/places.ts";
import type { Heard } from "../src/core/evaluate/sound.ts";
import { type NoteSung, vocal } from "../src/core/evaluate/vocal.ts";
import { MARGIN, type Voice, follow } from "../src/core/evaluate/voice.ts";
import { secondsAt } from "../src/core/timing.ts";

let seed = 1;
const noise = () => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed / 2 ** 30 - 1; };
/** Formants of the vowels, in Hz. */
export const VOWELS: Record<string, number[]> = { a: [800, 1300, 2800], i: [300, 2300, 3100], u: [330, 1300, 2400], e: [500, 1900, 2700], o: [480, 850, 2700] };
/** How a note is sung, apart from what is written. `cents` and `gain` get the seconds in the note. */
export interface Way { vowel?: string; cents?: (t: number) => number; gain?: (t: number) => number; late?: number; whisper?: boolean; hiss?: number; click?: number; /** Without the noise before the vowel. */ open?: boolean }
export const LINE = `@4 c4 e g a | f4:2 g:2 | c5:4 | a4 g e c |`, WORDS = "さ い た ま ね の ゆ か し み と";
export const songOf = (line = LINE, words = WORDS, more = "", sound = "SoraotoSynth.vocal_ah", bars = line.split("|").length - 1, language = "ja-JP") => compileSong(`tempo: 120\ntrack Vocal { sound: ${sound}  performance: vocal { language: "${language}" } ${more} }\nsection A ${bars} { Vocal { ${line} }${words && `  Vocal.lyrics { "${words}" }`} }`);
/** A voice for the notes of a song, with a short noise before each vowel, as in さ. */
export async function sings(ways: Record<number, Way> = {}, { line, words, language, pitch = 0, dirt = 0 }: { line?: string; words?: string; language?: string; pitch?: number; dirt?: number } = {}): Promise<{ heard: Heard; notes: NoteSung[]; made: Awaited<ReturnType<typeof songOf>>; voice: Voice; x: Float32Array }> {
  const made = await songOf(line, words, undefined, undefined, undefined, language), { song } = made;
  assert.deepEqual(made.diagnostics.filter((d) => d.severity === "error"), []);
  const bars = barsOf(song), at = [...bars.map((b) => b.from), bars.at(-1)!.to].map((b) => Math.round(secondsAt(song, b) * RATE)), x = new Float32Array(at.at(-1)! + RATE), events = song.tracks[0].events, begin = (k: number) => (events[k] ? secondsAt(song, events[k].start.value - song.start.value) + (ways[k]?.late ?? 0) / 1000 : Infinity);
  for (const [k, e] of events.entries()) {
    const way = ways[k] ?? {}, from = begin(k), written = secondsAt(song, e.start.value - song.start.value), to = Math.min(secondsAt(song, e.start.value + e.duration.value - song.start.value) + (ways[k + 1]?.open ? 0.01 : 0), begin(k + 1) + (ways[k + 1]?.open ? 0.01 : -0.06)), formants = VOWELS[way.vowel ?? "aiueo"[k % 5]];
    if (!way.open) for (let i = Math.max(0, Math.round((from - 0.06) * RATE)); i < Math.round((from - 0.005) * RATE); i++) x[i] += 0.03 * noise();
    let turn = 0;
    for (let i = Math.round(from * RATE), n = 0; i < Math.round(to * RATE); i++, n++) {
      const t = i / RATE - written, hz = 440 * 2 ** ((e.pitch! + pitch - 69 + (way.cents?.(t) ?? 0) / 100) / 12), edge = Math.min(1, n / RATE / 0.01, (to - i / RATE) / 0.01) * (way.gain?.(t) ?? 1);
      turn += 2 * Math.PI * hz / RATE;
      let v = 0;
      if (way.whisper) v = 0.08 * noise(); else for (let h = 1; h * hz < 8000 && h < 40; h++) v += Math.sin(h * turn) / h * formants.reduce((s, f) => s + 1 / (1 + ((h * hz - f) / 150) ** 2), 0) * 0.25;
      x[i] += edge * (v + (way.hiss ?? 0) * noise());
    }
  }
  if (dirt) for (let i = 0; i < x.length; i++) x[i] += dirt * noise();
  const meter = new Meter(at, x.length, false), range = { from: 1, to: bars.length };
  meter.write(x, x);
  const post = meter.end(), heard: Heard = { song, range, at, tail: true, channels: [{ name: "Vocal", kind: "track", tables: { post } }, { name: "master", kind: "master", tables: { post } }] };
  const wide = new Float32Array(x.length + 2 * MARGIN); wide.set(x, MARGIN);
  const voice = follow(wide, x.length);
  return { heard, made, voice, x, notes: vocal(heard, "Vocal", range, voice, 0) };
}
