// Long work that is begun, asked for, replaced and stopped, whatever it is.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Jobs, type Work } from "../src/core/jobs.ts";

const later = () => new Promise((r) => setTimeout(r, 2));

test("one at a time, and the next waits until the last has cleaned up", async () => {
  const jobs = new Jobs<string>(), said: string[] = [], held: (() => void)[] = [];
  const work = (name: string): Work<string> => async (progress, signal) => { said.push(`${name} begins`); progress(0.5); await new Promise<void>((r) => { held.push(r); }); said.push(`${name} ${signal.aborted ? "cleans up" : "ends"}`); return name; };
  const a = jobs.begin("a", "x", work("a")), b = jobs.begin("b", "b instead", work("b")); await later();
  // The first never came to its work, or cleans up before the second begins.
  assert.deepEqual([a.end, b.end, jobs.now], [{ cancelled: "b instead" }, null, b]); assert.deepEqual(said, ["b begins"]);
  const c = jobs.begin("c", "c instead", work("c")); await later(); assert.deepEqual(said, ["b begins"]); held[0](); await later(); assert.deepEqual(said, ["b begins", "b cleans up", "c begins"]);
  assert.deepEqual([b.end, c.share], [{ cancelled: "c instead" }, 0.5]); held[1](); await jobs.wait(c, 1000); assert.deepEqual(c.end, { result: "c" });
});

test("work that breaks, an end that is told once, and how many stay", async () => {
  const jobs = new Jobs<number>(); let runs = 0; const breaks = () => jobs.begin("k", "", async () => { runs++; throw new Error("broken"); });
  const a = breaks(); await jobs.wait(a, 1000); assert.deepEqual(a.end, { error: "broken" }); assert.equal(breaks(), a); a.told = true; const b = breaks(); assert.notEqual(b, a); await jobs.wait(b, 1000); assert.equal(runs, 2);
  // It goes on although many others that were ready came after it.
  const long = jobs.begin("long", "", () => new Promise(() => {})); for (let i = 0; i < 20; i++) jobs.ready(`r${i}`, i);
  assert.equal(jobs.get(long.id), long); assert.equal(jobs.get(), long); assert.equal(jobs.get(a.id), undefined);
  const took = long.took; await later(); assert(long.took > took); jobs.cancel("enough"); const end = long.took; await later(); assert.equal(long.took, end); assert.equal(jobs.cancel("again"), false);
  jobs.clear(""); assert.equal(jobs.get(), undefined);
  assert.notEqual(jobs.ready("x", 1).id.split("-")[0], new Jobs<number>().ready("x", 1).id.split("-")[0]);
});
