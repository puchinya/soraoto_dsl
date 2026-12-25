// Every published song through the engine: three passages of each, as whole songs take minutes. Plays nothing.
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { blocks, loudness } from "../../engine/host/loudness.ts";
import type { PublishedSong } from "../src/core/session.ts";
import { RATE, engine, read, render } from "../scripts/songs.ts";

const folder = new URL("../public/songs/", import.meta.url), { songs }: { songs: PublishedSong[] } = JSON.parse(readFileSync(new URL("index.json", folder), "utf8"));
const FRAMES = Math.ceil(3 * RATE / 128) * 128, report: Record<string, number> = {}, left = [...songs];

async function check({ id, file, category }: PublishedSong) {
  const { plan, sources } = await read(fileURLToPath(new URL(file, folder))), { channels } = plan;
  const song = await engine.load(plan, sources), power: number[] = [], tops = channels.map(() => 0);
  let peak = 0;
  for (const part of [0.1, 0.5, 0.9]) {
    const x = await render(song, Math.round(song.length * part / 128) * 128, FRAMES, (n) => { if (n % 32 === 0) tops.forEach((top, i) => { tops[i] = Math.max(top, ...song.meter(i, 32)); }); }), list = blocks(x);
    for (const c of x) for (const v of c) { if (!Number.isFinite(v)) assert.fail(`${id}: a sample is not a number`); peak = Math.max(peak, Math.abs(v)); }
    assert(loudness(list) > -45, `${id}: nothing sounds at ${100 * part} %`);
    power.push(...list);
  }
  // The mixer marks a channel above full scale with CLIP.
  tops.forEach((top, i) => assert(top <= 1, `${id}: channel ${channels[i].id} peaks at ${top.toFixed(2)}`));
  assert.strictEqual(song.status().faults, 0, `${id}: ${song.status().faulty} failed`);
  await song.dispose();
  const level = loudness(power);
  assert(peak <= 0.9, `${id}: peak ${peak}`);
  // The piano pieces keep the range of a recital. The others are mixed to similar levels.
  assert(category === "Chopin" ? level > -36 && level < -14 : level > -18 && level < -10, `${id}: ${level.toFixed(1)} LUFS`);
  report[id] = +level.toFixed(1);
}
await Promise.all([0, 1].map(async () => { while (left.length) await check(left.shift()!); }));
console.log("PASS published songs sound", report);
