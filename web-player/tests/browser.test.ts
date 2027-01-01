// Only Safari itself is told of its 7 days.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isSafari } from "../src/components/browser.ts";

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)", PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";

test("Safari is told from the others, and from an app on the Home Screen", () => {
  for (const agent of [`${MAC} Version/26.0 Safari/605.1.15`, `${PHONE} Version/18.5 Mobile/15E148 Safari/604.1`]) { assert.equal(isSafari(agent, false), true, agent); assert.equal(isSafari(agent, true), false, agent); }
  for (const agent of [
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0",
    "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36",
    `${PHONE} CriOS/140.0.0.0 Mobile/15E148 Safari/604.1`, `${PHONE} FxiOS/140.0 Mobile/15E148 Safari/605.1.15`, `${PHONE} Version/18.0 EdgiOS/140.0.0.0 Mobile/15E148 Safari/604.1`,
  ]) assert.equal(isSafari(agent, false), false, agent);
});
