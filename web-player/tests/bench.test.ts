// The benchmark without an AI: the tasks, the server that an AI speaks to, the marks and the report. No music is judged here.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { counted } from "../bench/blind.ts";
import { callsIn, grade, unmet } from "../bench/grade.ts";
import { report, spreadOf } from "../bench/report.ts";
import type { Conditions, Result } from "../bench/run.ts";
import { TASKS } from "../bench/tasks.ts";

const GOOD = `title: "T"
tempo: 96
key: A.minor
track Lead { sound: SoraotoSynth.soft_lead }
track Keys { sound: SoraotoSynth.ep_keys  gain: -6db }
track Bass { sound: SoraotoSynth.pluck_bass }
track Drums { sound: SoraotoDrums.pop }
section Verse 4 { chords { Am | F | C | G | } Lead { a4:4 | c5:4 | g4:4 | b4:4 | } Bass { a1:4 | f1:4 | c2:4 | g1:4 | } }
section Chorus 4 { chords { F | G | Am | Am | } Lead { c5:4 | d5:4 | c5:4 | a4:4 | } Keys { [f3 a3 c4]:4 | [g3 b3 d4]:4 | [a3 c4 e4]:4 | % | } Drums { @4 Kick: x.x. | % | % | % | } }
arrangement { Verse Chorus Verse }
`;
const task = (id: string) => TASKS.find((t) => t.id === id)!;

test("the tasks cover short, long, sung, edited and broken songs, and what is given is as it says", async () => {
  assert.deepEqual(new Set(TASKS.map((t) => t.kind)), new Set(["instrumental", "vocal", "long", "edit", "repair"])); assert.equal(new Set(TASKS.map((t) => t.id)).size, TASKS.length);
  assert.deepEqual(await unmet(task("repair"), task("repair").text!), ["it does not compile"]); assert.deepEqual(await unmet(task("repair"), GOOD), []);
  const sample = readFileSync(new URL("../public/songs/jazz-blue-lantern.soraoto", import.meta.url), "utf8"); assert.deepEqual(await unmet(task("edit-section"), sample, sample), ["not changed: PianoSolo"]);
  assert.deepEqual(await unmet(task("jpop-vocal"), GOOD), ["bars: 12", "sections: 2", "lyrics: 0"]);
});

test("a client of the server mends a song, and its work is written down and graded", async () => {
  const out = mkdtempSync(path.join(tmpdir(), "bench-test-")), child = spawn(process.execPath, [new URL("../bench/server.ts", import.meta.url).pathname, "--out", out, "--task", "repair"], { stdio: ["pipe", "pipe", "inherit"] }), waits = new Map<number, (m: any) => void>();
  createInterface({ input: child.stdout }).on("line", (l) => { const m = JSON.parse(l); waits.get(m.id)?.(m); });
  let id = 0;
  const ask = (method: string, params: object = {}): Promise<any> => new Promise((r) => { waits.set(++id, r); child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`); }), use = async (name: string, args: object = {}) => { const { result } = await ask("tools/call", { name, arguments: args }); return JSON.parse(result.content[0].text); };
  try {
    assert.equal((await ask("initialize", { protocolVersion: "2025-06-18" })).result.serverInfo.name, "soraoto");
    const names = (await ask("tools/list")).result.tools.map((t: any) => t.name); assert(names.includes("edit_song") && names.includes("measure_song") && !names.includes("ask_user") && !names.includes("play_song"));
    assert.equal((await ask("tools/bake")).error.code, -32601);
    const checked = await use("check_song"); assert.equal(checked.ok, false); assert.equal((await use("create_song", { text: GOOD })).created, true); assert.equal((await use("no_such_tool")).error, "No tool no_such_tool");
  } finally { child.stdin.end(); await new Promise((r) => child.on("close", r)); }
  assert(existsSync(path.join(out, "before.soraoto"))); assert.deepEqual(callsIn(out).map((c) => [c.tool, c.wrong, c.changed]), [["check_song", "song_has_mistakes", undefined], ["create_song", undefined, true], ["no_such_tool", "error", undefined]]);
  const g = await grade(task("repair"), out); assert.deepEqual([g.done, g.compiles, g.calls, g.wrong_calls, g.checks_with_mistakes, g.edits, g.song.bars, g.song.tracks], [true, true, 3, 2, 1, 1, 12, 4]); assert(g.song.lufs < 0 && g.song.lufs > -60 && g.song.clashes_per_100_notes === 0, JSON.stringify(g.song));
  writeFileSync(path.join(out, "song.soraoto"), "nothing"); const bad = await grade(task("repair"), out); assert.deepEqual([bad.done, bad.compiles, bad.song], [false, false, {}]);
});

test("the report tells what differs more than the runs do by themselves, and other conditions", () => {
  const run = (label: string, seconds: number[], model = "m") => ({ conditions: { label, model } as Conditions, results: seconds.map((s, i): Result => ({ task: "repair", kind: "repair", run: i + 1, agent: { ended: "done", seconds: s }, grade: { done: true, compiles: true, unmet: [], calls: 5, wrong_calls: 0, edits: 1, checks_with_mistakes: 0, tool_seconds: 1, chars_out: 10, song: { lufs: -14 } } })) });
  const { mean, sd } = spreadOf([1, 2, 3, undefined])!; assert.deepEqual([mean, sd], [2, 1]); assert.equal(spreadOf([undefined]), null);
  const clear = report(run("old", [100, 102, 98]), run("new", [50, 51, 49])), unclear = report(run("old", [100, 200]), run("new", [90, 210], "other")), row = (r: string) => r.split("\n").find((l) => l.startsWith("| seconds |"))!;
  assert.match(row(clear), /\| -50 \|$/); assert.match(row(unclear), /by itself/); assert.match(unclear, /Not under the same conditions: model/); assert.doesNotMatch(clear, /Not under/); assert.match(clear, /song: lufs/);
  const pair = (better: "X" | "Y" | "same") => ({ better, fits: "" as const, words: "" as const, comment: "" });
  assert.deepEqual(counted({ p1: "a", p2: "b" }, [{ listener: "1", pairs: { p1: pair("X"), p2: pair("X") } }, { listener: "2", pairs: { p1: pair("Y"), p2: pair("same") } }]).better, { a: 1, b: 2, same: 1 });
});
