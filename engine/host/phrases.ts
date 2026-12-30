// Cuts what a voice sings into phrases, and says what the renderer needs for each (spec §31.16).
import { decode } from "./cbor.ts";
import { numeric, parameter } from "./descriptor.ts";
import type { Automation, Curve, Descriptor, Plan, RenderNote, RenderRequest, Value } from "./types.ts";

/** Seconds of silence that end a phrase. */
export const REST = 0.2;
/** Flags of the words in the plan (spec §29.6). */
export const WORDS = { wordAfter: 1, phraseStart: 2, phraseEnd: 4 };
/** `at` is the project sample where the first note begins, and `beat` its beat. */
export interface Phrase { track: number; beat: number; at: number; request: RenderRequest; /** Beat and offsets of each note of the request. */ notes: { beat: number; pitch: number; offsets: number[] }[] }
/** Places of the song that will play. `sample` is not rounded. */
export interface Clock { sampleRate: number; sample(beat: number): number; beat(sample: number): number }

const EASE = [() => 0, (t: number) => t, (t: number) => t * t, (t: number) => 1 - (1 - t) * (1 - t), (t: number) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2)];
const WAVES = [(p: number) => Math.sin(p * 2 * Math.PI), (p: number) => (p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4), (p: number) => (p < 0.5 ? 1 : -1), (p: number) => 2 * p - 1];
/** Numbers that differ only by the errors of floating point become equal, wherever the phrase lies. */
const even = (v: number) => Number(v.toPrecision(7)), whole = (v: number) => Math.round(Math.round(v * 1000) / 1000);

/** The value of a parameter by project sample, as the engine computes it for the plugin. */
function lane(d: Descriptor, path: string, constant: Value | undefined, automation: Automation | undefined, clock: Clock) {
  const q = parameter(d, path), number = (v: number | string) => numeric(q, v), limit = (v: number) => Math.min(q.max, Math.max(q.min, v)), fixed = limit(numeric(q, constant ?? q.p.default));
  if (!automation) return () => fixed;
  const curves = automation.curves.map((c: Curve) => (Array.isArray(c) ? c : [[0, c, 0] as [number, number | string, number]]).map(([beat, value, shape]) => ({ at: Math.round(clock.sample(beat)), value: number(value), shape })));
  const at = (keys: (typeof curves)[number], t: number) => {
    const i = keys.findLastIndex((k) => k.at <= t), k = keys[Math.max(0, i)], next = keys[i + 1];
    return i < 0 || !next || next.value === k.value ? k.value : k.value + (next.value - k.value) * EASE[k.shape]((t - k.at) / (next.at - k.at));
  };
  return (t: number) => {
    let v = Math.max(...curves.map((c) => at(c, t)));
    if (automation.lfo) {
      const [wave, beats, amount, relative] = automation.lfo, phase = clock.beat(t) / beats, w = WAVES[wave](phase - Math.floor(phase)) * amount;
      v = relative ? v * (1 + w) : v + w;
    }
    return limit(v);
  };
}

/** The phrases of every track that sings through plugin `index`. Nothing in a request tells where it lies in the song. */
export function phrasesOf(plan: Plan, index: number, d: Descriptor, { params, state }: { params: Record<string, Value>; state?: Uint8Array }, clock: Clock): Phrase[] {
  const r = d.renderer!, out: Phrase[] = [], kept = state ? decode(state) : null, { sampleRate } = clock;
  const lanes = r.parameters.map((id) => { const { path } = d.parameters.find((p) => p.id === id)!; return { id, at: lane(d, path, params[path], plan.plugins[index].automation?.[path], clock) }; });
  for (const [number, track] of plan.tracks.entries()) {
    if (track.instrument !== index) continue;
    let group: { from: number; to: number; note: Plan["tracks"][number]["notes"][number] }[] = [];
    const end = () => {
      if (!group.length) return;
      const start = group[0].from, length = Math.max(...group.map((n) => whole(n.to - start)));
      const notes = group.map(({ from, to, note: [beat, , pitch, velocity, , , expressions = [], words, offsets = []] }): RenderNote => {
        const place = (b: number) => whole(clock.sample(b) - start), curves = new Map<number, [number, number][]>();
        for (const [offset, id, value] of expressions as [number, number, number][]) { if (!curves.has(id)) curves.set(id, []); curves.get(id)!.push([place(beat + offset), even(value)]); }
        const [, i, count, flags, surface, reading, language] = words ?? [];
        return {
          start: whole(from - start), end: Math.max(whole(from - start) + 1, whole(to - start)), pitch: even(pitch), velocity: even(velocity),
          ...(words && { lyric: { surface, reading, language, index: i, count, word_after: !!(flags & WORDS.wordAfter), phrase_start: !!(flags & WORDS.phraseStart), phrase_end: !!(flags & WORDS.phraseEnd) } }),
          phonemes: r.phonemes ? (offsets as number[]).flatMap((s, index) => { const offset = Math.round(s * sampleRate); return offset ? [{ index, offset }] : []; }) : [], curves: [...curves].map(([expression, points]) => ({ expression, points })),
        };
      });
      const steps = Math.floor(length / sampleRate * r.control_hz) + 1;
      out.push({ track: number, beat: group[0].note[0], at: Math.round(start), notes: group.map(({ note }) => ({ beat: note[0], pitch: note[2], offsets: note[8] ?? [] })), request: {
        sample_rate: sampleRate, length, notes, state: kept,
        parameters: lanes.map(({ id, at }) => ({ id, control_hz: r.control_hz, values: Array.from({ length: steps }, (_, i) => even(at(Math.round(start + i * sampleRate / r.control_hz)))) })),
      } });
      group = [];
    };
    let last = -Infinity;
    for (const note of [...track.notes].sort((a, b) => a[0] - b[0])) {
      const from = clock.sample(note[0]), to = clock.sample(note[0] + note[1]), before = group.at(-1)?.note;
      // Notes that begin together sing the same word.
      const ended = before && note[0] > before[0] && before[7] && (before[7][3] & WORDS.phraseEnd) && before[7][1] === before[7][2] - 1;
      if (group.length && (ended || from - last >= REST * sampleRate)) end();
      if (!group.length) last = -Infinity;
      last = Math.max(last, to);
      group.push({ from, to, note });
    }
    end();
  }
  return out;
}
