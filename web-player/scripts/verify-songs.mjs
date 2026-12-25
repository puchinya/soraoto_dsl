// Renders whole songs with 1, 2 and 4 workers and with isolated plugins, and compares every sample. Plays nothing.
// node scripts/verify-songs.mjs [id… | part/parts]  One song takes some minutes.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { RATE, engineWith, read } from "./songs.mjs";

const folder = new URL("../public/songs/", import.meta.url), { songs } = JSON.parse(readFileSync(new URL("index.json", folder)));
const [first, ...rest] = process.argv.slice(2), part = /^(\d+)\/(\d+)$/.exec(first ?? "");
const wanted = part ? songs.filter((_, i) => i % part[2] === part[1] - 1).map((s) => s.id) : [first, ...rest].filter(Boolean);
const chosen = songs.filter((s) => !wanted.length || wanted.includes(s.id));
if (!chosen.length || wanted.some((id) => !songs.some((s) => s.id === id))) throw new RangeError("there is no such song");
const engines = new Map([[1, await engineWith(1)], [2, await engineWith(2)], [4, await engineWith(4)]]);
let failed = 0;
for (const { id, file } of chosen) {
  const { plan, sources } = await read(fileURLToPath(new URL(file, folder))), hashes = new Set(), speeds = [];
  let faults = 0;
  for (const [workers, memory] of [[1], [2], [4], [4, "isolated"]]) {
    const song = await engines.get(workers).load(plan, sources.map((s) => (memory && typeof s.module !== "string" ? { ...s, memory } : s))), hash = createHash("sha256");
    const frames = Math.ceil((song.length + 3 * RATE) / 128) * 128, start = performance.now();
    await song.render({ frames, onBlock(...block) { for (const x of block) hash.update(x); } });
    speeds.push(`${(frames / RATE / (performance.now() - start) * 1000).toFixed(1)}x`);
    hashes.add(hash.digest("hex"));
    faults += song.status().faults;
    faults += (await song.dispose()).length;
  }
  const pass = hashes.size === 1 && !faults;
  if (!pass) failed++;
  console.log(`${pass ? "PASS" : "FAIL"} ${id}: 1, 2, 4 workers and isolated at ${speeds.join(", ")} real time${faults ? `, ${faults} faults` : ""}`);
}
process.exitCode = failed ? 1 : 0;
