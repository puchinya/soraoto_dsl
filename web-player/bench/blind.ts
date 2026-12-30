// Pairs of songs for people who do not know which version made which. The loudness of both is the same.
//   node bench/blind.ts <run> <newer run> <empty folder>     writes the sounds, a sheet and, in a folder of its own, the key
//   node bench/blind.ts --count <folder>                     sums up the sheets
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { blocks, loudness } from "../../engine/host/loudness.ts";
import { RATE, engine, read, render } from "../scripts/songs.ts";
import { quantize, wavWriter } from "../src/core/wav.ts";
import { TASKS } from "./tasks.ts";

export const QUESTIONS = { better: "Which one is the better music? X, Y or same", fits: "Which one fits what was asked for better? X, Y or same", words: "Only with a voice: whose words are clearer? X, Y or same" };
type Answer = "X" | "Y" | "same" | "";
export interface Sheet { listener: string; pairs: Record<string, Record<keyof typeof QUESTIONS, Answer> & { comment: string }> }
/** Who won how often. `key` names the version behind X. */
export function counted(key: Record<string, "a" | "b">, sheets: readonly Sheet[]) {
  return Object.fromEntries(Object.keys(QUESTIONS).map((q) => {
    const n = { a: 0, b: 0, same: 0 };
    for (const { pairs } of sheets) for (const [pair, answers] of Object.entries(pairs)) { const said = answers[q as "better"]; if (said === "same") n.same++; else if (said === "X" || said === "Y") n[(said === "X") === (key[pair] === "a") ? "a" : "b"]++; }
    return [q, n];
  }));
}
async function soundOf(file: string) { const made = await read(file), song = await engine.load(made.plan, made.sources, { mode: "offline" }); try { return await render(song); } finally { await song.dispose(); } }
async function wav(x: Float32Array[], gain: number) {
  const w = wavWriter({ sampleRate: RATE, channels: 2, frames: x[0].length, bitDepth: 24, tags: {} });
  await w.write(quantize(x, 0, { bitDepth: 24, dither: "none", ditherSeed: 0 }, gain));
  return Buffer.from(await (await w.end()).arrayBuffer());
}

async function write(a: string, b: string, out: string) {
  if (existsSync(out) && readdirSync(out).length) throw new Error(`${out} is not empty`);
  const folders = readdirSync(a, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).filter((n) => [a, b].every((r) => existsSync(path.join(r, n, "song.soraoto")))), key: Record<string, "a" | "b"> = {}, sheet: Sheet = { listener: "", pairs: {} }, asked: string[] = [];
  for (const [i, name] of folders.entries()) {
    let sounds: Float32Array[][];
    try { sounds = [await soundOf(path.join(a, name, "song.soraoto")), await soundOf(path.join(b, name, "song.soraoto"))]; } catch (e) { console.error(`${name} is left out: ${e instanceof Error ? e.message : e}`); continue; }
    const pair = `pair-${i + 1}`, x = Math.random() < 0.5 ? "a" : "b", loud = sounds.map((s) => loudness(blocks(s))), goal = Math.min(...loud), order = x === "a" ? [0, 1] : [1, 0];
    mkdirSync(path.join(out, pair), { recursive: true });
    for (const [k, letter] of ["X", "Y"].entries()) writeFileSync(path.join(out, pair, `${letter}.wav`), await wav(sounds[order[k]], 10 ** ((goal - loud[order[k]]) / 20)));
    key[pair] = x; sheet.pairs[pair] = { better: "", fits: "", words: "", comment: "" }; asked.push(`${pair}: ${TASKS.find((t) => name.startsWith(t.id))?.prompt}`);
  }
  mkdirSync(path.join(out, "key"), { recursive: true });
  writeFileSync(path.join(out, "sheet.json"), JSON.stringify(sheet, null, 1)); writeFileSync(path.join(out, "key/key.json"), JSON.stringify({ a, b, x: key }, null, 1));
  writeFileSync(path.join(out, "README.txt"), `Copy sheet.json for each listener as sheet-<name>.json and fill it in. Do not open the folder key before.\n\n${Object.values(QUESTIONS).join("\n")}\n\n${asked.join("\n\n")}\n`);
}
if (import.meta.main) {
  const [a, b, out] = process.argv.slice(2);
  try {
    if (a === "--count") {
      const { x, ...of } = JSON.parse(readFileSync(path.join(b, "key/key.json"), "utf8")), sheets = readdirSync(b).filter((f) => /^sheet-.+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(path.join(b, f), "utf8")));
      console.log(JSON.stringify({ ...of, listeners: sheets.length, ...counted(x, sheets) }, null, 1));
    } else if (out) await write(a, b, out); else throw new Error("node bench/blind.ts <run> <newer run> <empty folder>, or --count <folder>");
    process.exit(0);
  } catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }
}
