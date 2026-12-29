// The screen stays on while a song plays, on a stand-in for the browser.
import assert from "node:assert";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { Awake } from "../src/core/wake.ts";

function setUp({ refuses = false } = {}) {
  const locks: { released: boolean; release(): Promise<void> }[] = [], page = { visible: true, changed: () => {}, refused: 0, refuses };
  const awake = new Awake({
    wakeLock: { async request() { await null; if (page.refuses) throw new Error("low battery"); const lock = { released: false, async release() { lock.released = true; } }; locks.push(lock); return lock as unknown as WakeLockSentinel; } },
    visible: () => page.visible, onSight: (changed) => { page.changed = changed; }, refused: () => { page.refused++; },
  });
  return { awake, page, held: () => locks.map((l) => !l.released), locks };
}

test("it holds one lock while it is wanted", async () => {
  const { awake, held } = setUp();
  await wait(1); assert.deepStrictEqual(held(), []);
  awake.set(true); awake.set(true); await wait(1); assert.deepStrictEqual(held(), [true]);
  awake.set(false); await wait(1); assert.deepStrictEqual(held(), [false]);
});
test("a stop before the answer keeps nothing", async () => {
  const { awake, held } = setUp();
  awake.set(true); awake.set(false); await wait(1); assert.deepStrictEqual(held(), [false]);
});
test("it asks again when the page comes back, and only while it is wanted", async () => {
  const { awake, page, held, locks } = setUp();
  awake.set(true); await wait(1);
  page.visible = false; locks[0].released = true; page.changed(); await wait(1); assert.deepStrictEqual(held(), [false]);
  page.visible = true; page.changed(); await wait(1); assert.deepStrictEqual(held(), [false, true]);
  awake.set(false); page.changed(); await wait(1); assert.deepStrictEqual(held(), [false, false]);
});
test("a refusal or a browser without it does no harm", async () => {
  const { awake, page, held } = setUp({ refuses: true });
  awake.set(true); await wait(1); assert.deepStrictEqual([held(), page.refused], [[], 1]);
  page.refuses = false; page.changed(); await wait(1); assert.deepStrictEqual(held(), [true]);
  new Awake({ visible: () => true, onSight() {}, refused() { assert.fail(); } }).set(true); await wait(1);
});
