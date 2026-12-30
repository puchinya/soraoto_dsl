// What can be said about a result without ears. The same version grades all of them, whichever version they were made with.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { compileSong } from "../scripts/songs.ts";
import { errorsOf } from "../src/core/song.ts";
import { barsOf } from "../src/core/evaluate/places.ts";
import { notesOf } from "../src/core/evaluate/score.ts";
import { readNumbers } from "../src/core/evaluate/notes.ts";
import { type App, appOf } from "./app.ts";
import type { Task } from "./tasks.ts";

export interface Call { at: number; ms: number; tool: string; wrong?: string; changed?: boolean; chars_in: number; chars_out: number }
export interface Grade {
  /** A song that compiles and has all that was asked for. */
  done: boolean; compiles: boolean; unmet: string[];
  calls: number; wrong_calls: number; edits: number; checks_with_mistakes: number; tool_seconds: number; chars_out: number;
  song: Record<string, number>;
}
const round = (x: number, digits = 1) => +x.toFixed(digits);

export function callsIn(folder: string): Call[] { const file = path.join(folder, "calls.jsonl"); return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []; }
/** The notes of the played sections by name, as one text for each. */
function played(song: Awaited<ReturnType<typeof compileSong>>["song"]) {
  const bars = barsOf(song), notes = notesOf(song, { from: bars[0].bar, to: bars.at(-1)!.bar }), out = new Map<string, string>();
  for (const [i, s] of song.sections.entries()) {
    const from = bars.find((b) => b.section === i)?.from ?? 0, own = notes.filter((n) => n.bar.section === i).map((n) => `${n.track} ${round(n.at - from, 3)} ${round(n.to - n.at, 3)} ${n.pitch ?? n.drum}`).sort().join("\n");
    out.set(s.name, `${out.get(s.name) ?? ""}|${own}`);
  }
  return out;
}
export async function unmet({ wanted }: Task, text: string, before?: string): Promise<string[]> {
  const made = await compileSong(text), { song } = made, bars = barsOf(song).filter((b) => b.bar > 0).length, tempo = song.tempo[0]?.a ?? 120, out: string[] = [], within = (n: number, [a, b]: [number, number]) => n >= a && n <= b;
  if (errorsOf(made).length) return ["it does not compile"];
  if (wanted.bars && !within(bars, wanted.bars)) out.push(`bars: ${bars}`);
  if (wanted.tempo && !within(tempo, wanted.tempo)) out.push(`tempo: ${tempo}`);
  const tracks = song.tracks.filter((t) => t.events.length || t.clips.length);
  if (wanted.tracks && tracks.length < wanted.tracks) out.push(`tracks: ${tracks.length}`);
  if (wanted.sections && new Set(song.sections.map((s) => s.name)).size < wanted.sections) out.push(`sections: ${new Set(song.sections.map((s) => s.name)).size}`);
  if (wanted.chords && !song.chords.length) out.push("chords: none");
  const sung = Math.max(0, ...tracks.map((t) => t.events.filter((e) => e.lyric).length));
  if (wanted.lyrics && sung < wanted.lyrics) out.push(`lyrics: ${sung}`);
  if (before && (wanted.keeps || wanted.changes)) {
    const was = played((await compileSong(before)).song), is = played(song);
    for (const s of wanted.keeps ?? []) if (was.get(s) !== is.get(s)) out.push(`changed: ${s}`);
    for (const s of wanted.changes ?? []) if (was.get(s) === is.get(s)) out.push(`not changed: ${s}`);
  }
  return out;
}
let app: Promise<App> | undefined;
/** Numbers of the song as measure_song gives them. They describe it, and are no marks. */
async function numbers(text: string): Promise<Record<string, number>> {
  const { song } = await compileSong(text), bars = barsOf(song), range = { from: bars[0].bar, to: bars.at(-1)!.bar }, line = () => undefined, notes = notesOf(song, range).filter((n) => n.pitch !== undefined).length;
  const harmony = readNumbers(song, { about: "harmony", range, by: "whole" }, line).rows, structure = readNumbers(song, { about: "structure", range, by: "whole" }, line).rows, lean = readNumbers(song, { about: "tension", range, by: "whole" }, line).top;
  const { tools, open } = await (app ??= appOf(path.join(import.meta.dirname, ".."))), use = async (name: string, input: object = {}) => { let out = await tools.find((t) => t.name === name)!.run(input as never); while (out.state === "running") out = await tools.find((t) => t.name === "get_render_status")!.run({ job: out.job, wait_seconds: 8 }); return out; };
  await open(text);
  const r = await use("render_song"), faults = await use("measure_song", { about: "faults" }), loud = await use("measure_song", { about: "loudness", by: "section" }), masking = await use("measure_song", { about: "masking" }), heard = (loud.rows ?? []).filter((x: any) => x.lufs !== undefined).map((x: any) => x.lufs);
  if (r.lufs === undefined) throw new Error(`The song could not be rendered: ${JSON.stringify(r)}`);
  return {
    bars: bars.length, tracks: song.tracks.filter((t) => t.events.length).length, notes, lufs: r.lufs, true_peak_dbtp: r.true_peak_dbtp, clips: Number(r.bars_above_0_dbfs !== undefined),
    faults: (faults.rows ?? []).length + Number(faults.more ?? 0), sections_differ_lu: heard.length > 1 ? round(Math.max(...heard) - Math.min(...heard)) : 0, most_masked_percent: Number(masking.rows?.[0]?.shared_percent ?? 0),
    clashes_per_100_notes: round(100 * harmony.filter((x) => x.found === "a semitone apart").length / Math.max(1, notes)), outside_per_100_notes: round(100 * harmony.filter((x) => x.found === "not in the key").length / Math.max(1, notes)),
    ...(lean?.in_the_chord_percent !== undefined && { strong_notes_in_the_chord_percent: Number(lean.in_the_chord_percent) }), most_alike_sections_percent: Math.max(0, ...structure.map((s) => Number(s.same_notes_percent ?? 0))),
  };
}
export async function grade(task: Task, folder: string): Promise<Grade> {
  const calls = callsIn(folder), read = (name: string) => { const file = path.join(folder, name); return existsSync(file) ? readFileSync(file, "utf8") : undefined; }, before = read("before.soraoto"), text = read("song.soraoto") ?? before;
  const missing = text ? await unmet(task, text, before) : ["there is no song"], compiles = !!text && !missing.includes("it does not compile");
  return {
    done: !missing.length, compiles, unmet: missing, calls: calls.length, wrong_calls: calls.filter((c) => c.wrong).length, edits: calls.filter((c) => c.changed).length, checks_with_mistakes: calls.filter((c) => c.wrong === "song_has_mistakes").length,
    tool_seconds: round(calls.reduce((s, c) => s + c.ms, 0) / 1000), chars_out: calls.reduce((s, c) => s + c.chars_out, 0), song: compiles ? await numbers(text) : {},
  };
}
