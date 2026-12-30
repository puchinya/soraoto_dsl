// How clearly the words of a voice come through: consonants, vowels, where one syllable ends, and what the other tracks cover. Estimates from the sound, and no test with ears.
import { RATE, transform } from "./meter.ts";
import type { LineOf } from "./score.ts";
import type { Row } from "./sound.ts";
import type { NoteSung } from "./vocal.ts";
import { COLOURS, FINE_STEP, MARGIN, type Voice } from "./voice.ts";

/** What stands out. The limits of consonants were set with notes that VOICEVOX sang with and without them. */
export const LIMITS = { audible_percent: 45, vowel_length_ms: 60 } as const;
/** A change of the sound at the begin of a note, in dB, below which its consonant is not there. */
const HARD = { dip: 4, change: 14 }, SURE = { dip: 3, change: 12 }, APART = 4;
/** Smaller changes between two renders are chance. */
const MOVES = { audible: 5, length: 20 };
/** Third octaves from 160 Hz to 8 kHz, and how much each tells of speech (ANSI S3.5, table 3). */
const HZ = [160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000], TELLS = [0.0083, 0.0095, 0.015, 0.0289, 0.044, 0.0578, 0.0653, 0.0711, 0.0818, 0.0844, 0.0882, 0.0898, 0.0868, 0.0844, 0.0771, 0.0527, 0.0364, 0.0185];
export const SPEECH = HZ.length;
/** Steps of 10 ms. */
export const BESIDE_STEP = 480;
const SIZE = 1024;

/** A voice beside the whole sound that it is in: the power of both and what they have in common, `SPEECH` for each step. */
export interface Beside { voice: Float32Array<ArrayBuffer>; all: Float32Array<ArrayBuffer>; both: Float32Array<ArrayBuffer> }
let spectrum: ReturnType<typeof transform> | undefined;
const bandOf = Int8Array.from({ length: SIZE / 2 }, (_, k) => { const hz = k * RATE / SIZE, b = Math.round(10 * Math.log10(Math.max(1, hz) / 1000)) + 8; return b < 0 || b >= SPEECH ? -1 : b; });
/** Both have `MARGIN` samples before and after the stretch of `long` samples. */
export function beside(voice: Float32Array, all: Float32Array, long: number): Beside {
  spectrum ??= transform(SIZE);
  const n = Math.ceil(long / BESIDE_STEP), out: Beside = { voice: new Float32Array(n * SPEECH), all: new Float32Array(n * SPEECH), both: new Float32Array(n * SPEECH) };
  for (let i = 0; i < n; i++) spectrum(voice, all, MARGIN + i * BESIDE_STEP - SIZE / 2, (k, v, a, both) => { const b = bandOf[k]; if (b < 0) return; out.voice[i * SPEECH + b] += v; out.all[i * SPEECH + b] += a; out.both[i * SPEECH + b] += both; });
  return out;
}

const ROWS: Record<string, string> = { "": "あいうえお", k: "かきくけこ", s: "さしすせそ", t: "たちつてと", n: "なにぬねの", h: "はひふへほ", m: "まみむめも", y: "や ゆ よ", r: "らりるれろ", w: "わゐ ゑを", g: "がぎぐげご", z: "ざじずぜぞ", d: "だぢづでど", b: "ばびぶべぼ", p: "ぱぴぷぺぽ" };
const KANA = new Map(Object.entries(ROWS).flatMap(([c, all]) => [...all].map((k, i) => [k, { consonant: c, vowel: "aiueo"[i] }] as const))), SMALL: Record<string, string> = { ゃ: "a", ゅ: "u", ょ: "o", ぁ: "a", ぃ: "i", ぅ: "u", ぇ: "e", ぉ: "o", ゎ: "a" };
KANA.set("ゔ", { consonant: "b", vowel: "u" }); KANA.set("を", { consonant: "", vowel: "o" });
/** The first consonant of a reading, and its vowel when it has only one. Undefined when it is not in kana. */
export function soundsOf(reading: string): { consonant: string; vowel?: string } | undefined {
  const text = [...reading.normalize("NFC").replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)).replace(/\s/g, "")], at = KANA.get(text[0]);
  if (!at) return undefined;
  const small = SMALL[text[1]], rest = text.slice(small ? 2 : 1).filter((c) => c !== "ー");
  // う with a small vowel is a w.
  const consonant = small && !at.consonant ? "w" : at.consonant;
  return { consonant, ...(!rest.length && { vowel: small ?? at.vowel }) };
}
/** n and m stay too near to the vowels: in a song of 64 bars that sang all of them, ten seemed to be lost. */
const HARDS = "kstpgzdbh";

type Sure = "high" | "medium" | "low";
export interface Clear {
  /** How far the sound goes from both vowels around the begin of the note, and how much softer it gets. */
  change_db?: number; dip_db?: number;
  consonant?: string; consonant_state?: "heard" | "not heard"; no_consonant?: string; sure?: Sure;
  vowel_length_ms?: number; no_vowel_length?: string;
  /** The vowel of the words, and the other one of this voice that it is much nearer to. */
  vowel?: string; sounds_like?: string; no_vowel?: string;
  /** Nothing tells it from the note before. */
  joined?: boolean;
  /** Of what tells about speech, how much is above the rest of the sound. */
  audible?: number; consonant_audible?: number; no_audible?: string; covered_hz?: number; covered_by?: string;
}
export interface NoteClear { note: NoteSung; clear: Clear }
const middle = (list: number[]) => { const s = list.toSorted((a, b) => a - b); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const round = (x: number, digits = 0) => +x.toFixed(digits) || 0, DB = 10 / Math.LN10;

/** Which other channel is the strongest in a bar, in a band of `HZ`. */
export type Cover = (bar: number, band: number) => string | undefined;
/** `voice` is followed from the sample `start`, best before its effects. `near` is the voice as it is heard, beside the master. */
export function clearly(notes: readonly NoteSung[], voice: Voice, start: number, near?: { beside: Beside; start: number; cover?: Cover }): NoteClear[] {
  const steps = voice.level.length, at = (sample: number) => Math.max(0, Math.min(steps, Math.round((sample - start) / FINE_STEP)));
  const mean = (a: number, b: number) => Float64Array.from({ length: COLOURS }, (_, c) => { let s = 0; for (let i = a; i < b; i++) s += voice.colour[i * COLOURS + c]; return s / Math.max(1, b - a); });
  const far = (i: number, m: Float64Array) => { let s = 0; for (let c = 0; c < COLOURS; c++) s += (voice.colour[i * COLOURS + c] - m[c]) ** 2; return DB * Math.sqrt(s / COLOURS); };
  const cores = notes.map(({ from, to }) => { const long = to - from, a = at(from + long * 0.3), b = Math.max(a + 1, at(from + long * 0.6)); return { mean: mean(a, b), level: middle([...voice.level.slice(a, b)]) }; });
  const out = notes.map((n, k): NoteClear => {
    const { from, to, sung, event } = n, long = to - from, clear: Clear = {}, own = cores[k], before = notes[k - 1], lyric = event.lyric, held = !!lyric?.index, sounds = lyric && !held && lyric.language.startsWith("ja") ? soundsOf(lyric.reading) : undefined;
    const why = sung.no_pitch === "silent" || sung.no_pitch === "a closed mouth" || sung.no_pitch === "notes overlap" ? sung.no_pitch : !lyric ? "no words" : held ? "goes on from the note before" : long < 0.1 * RATE ? "too short" : undefined;
    const kana = lyric && !lyric.language.startsWith("ja") ? "only in Japanese" : !sounds ? "no reading in kana" : undefined;
    // What tells a consonant is how the sound leaves both vowels.
    if (!why && before && from - before.to < 0.03 * RATE && cores[k - 1].level > -60) {
      const prev = cores[k - 1], a = at(from - Math.min(0.13 * RATE, long * 0.4, (before.to - before.from) * 0.4)), b = at(from + Math.min(0.06 * RATE, long * 0.2)), quiet = Math.min(own.level, prev.level);
      let change = 0, dip = 0;
      for (let i = a; i < b; i++) { change = Math.max(change, Math.min(far(i, own.mean), far(i, prev.mean))); dip = Math.max(dip, quiet - voice.level[i]); }
      clear.change_db = round(change, 1); clear.dip_db = round(dip, 1);
      let apart = 0; for (let c = 0; c < COLOURS; c++) apart += (own.mean[c] - prev.mean[c]) ** 2;
      if (Math.max(DB * Math.sqrt(apart / COLOURS), change, dip) < APART && before.pitch === n.pitch) clear.joined = true;
    }
    if (why || kana) clear.no_consonant = why ?? kana!;
    else if (sounds!.consonant) {
      clear.consonant = sounds!.consonant;
      const { change_db: change, dip_db: dip } = clear, less = (l: { dip: number; change: number }) => dip! < l.dip && change! < l.change;
      if (change === undefined) clear.no_consonant = "begins after silence";
      else if (HARDS.includes(clear.consonant)) { const gone = less(HARD); clear.consonant_state = gone ? "not heard" : "heard"; clear.sure = /^[はへハヘ]$/.test(lyric!.reading) ? "low" : gone && less(SURE) ? "high" : "medium"; }
      else clear.no_consonant = "n, m, r, y and w change the sound too little";
    }
    if (why || sung.vowel_ms === undefined) clear.no_vowel_length = why ?? sung.no_vowel ?? "no clear change of the sound";
    else {
      // The next consonant takes the end of the note. Then the sound leaves this vowel.
      const a = at(from + sung.vowel_ms * RATE / 1000), b = at(to); let i = Math.max(a, at(from + long * 0.3));
      while (i < b && voice.level[i] > own.level - 15 && far(i, own.mean) < 10) i++;
      clear.vowel_length_ms = round(Math.max(0, i - a) * 1000 * FINE_STEP / RATE);
    }
    if (why || kana) clear.no_vowel = why ?? kana!; else if (sounds!.vowel) clear.vowel = sounds!.vowel; else clear.no_vowel = "more than one syllable";
    if (sung.no_pitch === "silent" || !near) clear.no_audible = near ? "silent" : "the sound is not kept";
    else {
      const { beside: x } = near, long10 = x.all.length / SPEECH, step = (s: number) => Math.max(0, Math.min(long10, Math.round((s - near.start) / BESIDE_STEP))), sum = (list: Float32Array, a: number, b: number, band: number) => { let s = 0; for (let i = a; i < b; i++) s += list[i * SPEECH + band]; return s; };
      const n0 = step(from - 0.08 * RATE), n1 = Math.max(n0 + 1, step(to)), v0 = step(from + 0.02 * RATE), lead = Math.min(v0, step(from - 0.1 * RATE));
      let worst = 0, top = -1;
      const index = (a: number, b: number, tell: boolean) => {
        let heard = 0, all = 0;
        for (let band = 0; band < SPEECH; band++) {
          const vv = sum(x.voice, n0, n1, band), way = vv > 1e-12 ? sum(x.both, n0, n1, band) / vv : 0, v = way * way * sum(x.voice, a, b, band), rest = Math.max(sum(x.all, a, b, band) - v, 1e-3 * v, 1e-10), share = Math.max(0, Math.min(1, (10 * Math.log10(v / rest + 1e-12) + 15) / 30));
          heard += TELLS[band] * share; all += TELLS[band];
          if (tell && TELLS[band] * (1 - share) > worst) { worst = TELLS[band] * (1 - share); top = band; }
        }
        return round(100 * heard / all);
      };
      clear.audible = index(Math.min(v0, n1 - 1), n1, true);
      if (top >= 0 && clear.audible < LIMITS.audible_percent) { clear.covered_hz = HZ[top]; const by = near.cover?.(n.bar, top); if (by !== undefined) clear.covered_by = by; }
      if (clear.consonant && v0 > lead) clear.consonant_audible = index(lead, v0, false);
    }
    return { note: n, clear };
  });
  // A vowel is compared with the others of the same voice, as every voice has its own.
  const shape = cores.map(({ mean: m }) => { const all = m.reduce((a, b) => a + b, 0) / COLOURS; return m.map((v) => v - all); }), groups = Map.groupBy(out.flatMap((o, i) => (o.clear.vowel && (o.note.to - o.note.from) > 0.15 * RATE ? [i] : [])), (i) => out[i].clear.vowel!);
  const centre = (list: number[], but: number) => { const own = list.filter((i) => i !== but); return own.length < 3 ? undefined : Float64Array.from({ length: COLOURS }, (_, c) => middle(own.map((i) => shape[i][c]))); }, apart = (a: Float64Array, b: Float64Array) => { let s = 0; for (let c = 0; c < 15; c++) s += (a[c] - b[c]) ** 2; return DB * Math.sqrt(s / 15); };
  for (const [v, list] of groups) for (const i of list) {
    const mine = centre(list, i), { clear } = out[i];
    if (!mine) { clear.no_vowel = "too few notes with this vowel"; delete clear.vowel; continue; }
    const others = [...groups].flatMap(([o, l]) => { const c = o === v ? undefined : centre(l, -1); return c ? [{ o, d: apart(shape[i], c) }] : []; }).sort((a, b) => a.d - b.d), d = apart(shape[i], mine);
    if (others.length && others[0].d < d * NEARER) clear.sounds_like = others[0].o;
  }
  return out;
}
/** How much nearer another vowel must be. */
export const NEARER = 0.35;

const placeOf = ({ note: n }: NoteClear, line: LineOf): Row => ({ bar: n.bar, beat: n.beat, note: n.note, ...(n.words !== undefined && { words: n.words }), line: line(n.event) });
interface Found { found: string; sure: Sure; n: number; more: Row }
function foundIn({ clear: c, note }: NoteClear): Found[] {
  const out: Found[] = [];
  if (c.consonant_state === "not heard") out.push({ found: "consonant not heard", sure: c.sure!, n: { high: 5, medium: 3.5, low: 1.5 }[c.sure!], more: { consonant: c.consonant, change_db: c.change_db } });
  if (c.audible !== undefined && c.audible < LIMITS.audible_percent) out.push({ found: "covered by the other tracks", sure: "medium", n: 2 + 4 * (1 - c.audible / LIMITS.audible_percent), more: { audible_percent: c.audible, covered_hz: c.covered_hz, ...(c.covered_by !== undefined && { covered_by: c.covered_by }) } });
  else if (c.consonant_audible !== undefined && c.consonant_state === "heard" && c.consonant_audible < LIMITS.audible_percent / 2) out.push({ found: "consonant covered by the other tracks", sure: "low", n: 1 + 2 * (1 - 2 * c.consonant_audible / LIMITS.audible_percent), more: { consonant_audible_percent: c.consonant_audible } });
  if (c.vowel_length_ms !== undefined && c.vowel_length_ms < LIMITS.vowel_length_ms) out.push({ found: "vowel is short", sure: "medium", n: 3 * (1 - c.vowel_length_ms / LIMITS.vowel_length_ms) + 1, more: { vowel_length_ms: c.vowel_length_ms } });
  if (c.joined && note.event.lyric && !note.event.lyric.index) out.push({ found: "runs into the note before", sure: "medium", n: 2, more: { change_db: c.change_db } });
  if (c.sounds_like) out.push({ found: "vowel sounds like another one", sure: "low", n: 1, more: { vowel: c.vowel, like: c.sounds_like } });
  return out;
}
/** What is beyond the limits, the largest first. */
export const unclear = (notes: readonly NoteClear[], line: LineOf): Row[] => notes.flatMap((x) => foundIn(x).map((f) => ({ n: f.n, row: { found: f.found, sure: f.sure, ...placeOf(x, line), ...f.more } }))).sort((a, b) => b.n - a.n).map((r) => r.row);
const reasons = (notes: readonly NoteClear[], key: "no_consonant" | "no_vowel_length" | "no_vowel" | "no_audible") => { const why: Record<string, number> = {}; for (const { clear } of notes) if (clear[key]) why[clear[key]] = (why[clear[key]] ?? 0) + 1; return why; };
/** Everything together: of how many notes each was told, and why not of the others. */
export function allClear(notes: readonly NoteClear[]): Row {
  const of = <T>(f: (c: Clear) => T | undefined) => notes.flatMap(({ clear }) => { const v = f(clear); return v === undefined ? [] : [v]; }), consonants = of((c) => c.consonant_state), lengths = of((c) => c.vowel_length_ms), heard = of((c) => c.audible), not = { consonant: reasons(notes, "no_consonant"), vowel_length: reasons(notes, "no_vowel_length"), audible: reasons(notes, "no_audible") };
  const found: Record<string, number> = {};
  for (const x of notes) for (const f of foundIn(x)) found[f.found] = (found[f.found] ?? 0) + 1;
  return {
    notes: notes.length, ...(Object.keys(found).length && { found }), consonants: { measured: consonants.length, not_heard: consonants.filter((s) => s === "not heard").length },
    ...(lengths.length && { vowel_length_ms: { measured: lengths.length, shortest: Math.min(...lengths), middle: round(middle(lengths)) } }),
    ...(heard.length && { audible_percent: { measured: heard.length, least: Math.min(...heard), middle: round(middle(heard)) } }),
    not_measured: Object.fromEntries(Object.entries(not).filter(([, why]) => Object.keys(why).length)),
  };
}
export const CLEAR_COLUMNS = ["bar", "beat", "note", "words", "line", "consonant", "sure", "change_db", "vowel_length_ms", "sounds_like", "audible_percent", "consonant_audible_percent"] as const;
/** One list for each note. In place of what cannot be told, it says why. */
export const clearRows = (notes: readonly NoteClear[], line: LineOf) => notes.map(({ note: n, clear: c }) => [n.bar, n.beat, n.note, n.words ?? "", line(n.event) ?? "", c.consonant_state ? `${c.consonant} ${c.consonant_state}` : c.no_consonant ?? "none", c.sure ?? "", c.change_db ?? "", c.vowel_length_ms ?? c.no_vowel_length ?? "", c.sounds_like ?? "", c.audible ?? c.no_audible ?? "", c.consonant_audible ?? ""]);

/** The same notes in two renders: what is clearer now, and what is less clear. */
export function clearCompared(before: readonly NoteClear[], after: readonly NoteClear[], line: LineOf): Row {
  const key = ({ note: n }: NoteClear) => `${n.bar} ${n.beat}`, old = new Map(before.map((n) => [key(n), n])), rows: { n: number; row: Row }[] = [], count = { clearer: 0, less_clear: 0, only_after: 0 }, middles = (list: readonly NoteClear[]) => round(middle(list.flatMap((x) => x.clear.audible ?? [])));
  for (const x of after) {
    const was = old.get(key(x));
    if (!was) { count.only_after++; continue; }
    old.delete(key(x));
    const a = was.clear, b = x.clear, row: Row = {}, ways: number[] = [];
    let n = 0;
    for (const [name, p, q, most] of [["audible_percent", a.audible, b.audible, MOVES.audible], ["consonant_audible_percent", a.consonant_audible, b.consonant_audible, 2 * MOVES.audible], ["vowel_length_ms", a.vowel_length_ms, b.vowel_length_ms, MOVES.length]] as const) {
      if (p === undefined || q === undefined || Math.abs(q - p) < most) continue;
      row[name] = [p, q]; n = Math.max(n, Math.abs(q - p) / most); ways.push(Math.sign(q - p));
    }
    if (a.consonant_state !== b.consonant_state) { row.consonant = [a.consonant_state ?? a.no_consonant ?? "none", b.consonant_state ?? b.no_consonant ?? "none"]; n = Math.max(n, 5); if (a.consonant_state && b.consonant_state) ways.push(b.consonant_state === "heard" ? 1 : -1); }
    if (!a.joined !== !b.joined) { row.runs_into_the_note_before = [!!a.joined, !!b.joined]; n = Math.max(n, 3); ways.push(a.joined ? 1 : -1); }
    if (!n) continue;
    const up = ways.length > 0 && ways.every((w) => w > 0), down = ways.length > 0 && ways.every((w) => w < 0);
    if (up) count.clearer++; else if (down) count.less_clear++;
    rows.push({ n, row: { ...placeOf(x, line), ...row, ...((up || down) && { words_are: up ? "clearer" : "less clear" }) } });
  }
  const p = middles(before), q = middles(after);
  return { notes: after.length, clearer: count.clearer, less_clear: count.less_clear, ...(old.size && { only_before: old.size }), ...(count.only_after && { only_after: count.only_after }), ...(p && q && { audible_percent: [p, q] }), rows: rows.sort((a, b) => b.n - a.n).map((r) => r.row) };
}
