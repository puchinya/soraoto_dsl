// A song that took the place of another sounds as if it had been loaded, whichever plugins went on. Plays nothing.
// engine/host/update.test.ts checks edits while playing.
import assert from "node:assert";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RATE, engine, read, render } from "../scripts/songs.ts";

const file = (id: string) => fileURLToPath(new URL(`../public/songs/${id}.soraoto`, import.meta.url)), from = 20 * RATE, frames = Math.ceil(6 * RATE / 128) * 128;
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "soraoto-live-edit-"));
try {
  const edited = (change: (text: string) => string) => {
    const p = path.join(temporary, "song.soraoto"), text = fs.readFileSync(file("jazz-blue-lantern"), "utf8"), next = change(text);
    assert(next !== text, "the edit changed nothing");
    fs.writeFileSync(p, next);
    return p;
  };
  const first = await read(file("jazz-blue-lantern")), song = await engine.load(first.plan, first.sources), report: Record<string, number> = {};
  const steps: [name: string, file: () => string, exact: boolean][] = [
    ["the same song", () => file("jazz-blue-lantern"), true],
    ["another tempo", () => edited((t) => t.replace(/^tempo: .*/m, "tempo: 97")), true],
    ["other levels", () => edited((t) => t.replace(/\bgain: *-?[\d.]+db/g, "gain: -14db")), false],
    ["other effects", () => edited((t) => t.replace("comp_threshold: -22db", "comp_threshold: -14db").replace("decay: 0.9s", "decay: 1.4s")), false],
    ["another song", () => file("techno-neon-relay"), true],
    ["a third song", () => file("jpop-after-rain-5pm"), true],
    ["back again", () => file("jazz-blue-lantern"), true],
  ];
  for (const [name, place, exact] of steps) {
    const next = await read(place()), fresh = await engine.load(next.plan, next.sources);
    await song.update(next.plan, next.sources);
    const a = await render(song, from, frames), b = await render(fresh, from, frames);
    let most = 0, peak = 0;
    a.forEach((x, c) => x.forEach((v, i) => { most = Math.max(most, Math.abs(v - b[c][i])); peak = Math.max(peak, Math.abs(v)); }));
    await fresh.dispose();
    assert(peak > 0.01, `${name}: nothing sounds`);
    // A changed parameter takes another way to its value, but arrives there.
    assert(most <= (exact ? 0 : 1e-3), `${name}: differs by ${most}`);
    report[name] = most;
  }
  assert.strictEqual(song.status().faults, 0);
  assert.deepStrictEqual(await song.dispose(), []);
  console.log("PASS edited songs sound like loaded ones", report);
} finally { fs.rmSync(temporary, { recursive: true }); }
