// A plugin of the player whose sound a renderer makes ahead of time, on the page with the real threads.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { exportButton, exported, openExport } from "./export.ts";
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import { descriptorOf } from "../../../engine/host/descriptor.ts";

const built = (name: string) => readFileSync(new URL(`../../../build/engine/${name}`, import.meta.url)), PACKAGE = built("singer.soraotoplug"), entry = catalogEntry(descriptorOf(new WebAssembly.Module(built("singer.wasm"))), "singer");
const song = (first: string) => `title: "Voices"\ntempo: 120\ntrack Voice { sound: Singer  performance: vocal { language: "en-US" } }\nsection A 4 {\n  Voice { @2 c4 d | e4 f | g4 f | e4 c | }\n  Voice.lyrics { "${first} la | la la | la la | la la" }\n}\narrangement { A }\n`;
// The worker that keeps the page for offline use would fetch the files from the server, past the tests.
test.use({ serviceWorkers: "block" });

async function open(page: Page, first: string) {
  await page.route("**/wasm/catalog.json*", async (r) => { const list = await (await r.fetch()).json(); await r.fulfill({ json: { ...list, Singer: { ...entry, file: { form: "soraotoplug", size: PACKAGE.length, sha256: createHash("sha256").update(PACKAGE).digest("hex") } } }, headers: { "Cross-Origin-Resource-Policy": "same-origin" } }); });
  await page.route("**/singer/plugin.soraotoplug*", (r) => r.fulfill({ body: PACKAGE, contentType: "application/zip", headers: { "Cross-Origin-Resource-Policy": "same-origin" } }));
  await page.goto("./");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "v.soraoto", mimeType: "text/plain", buffer: Buffer.from(song(first)) });
  await expect(page.locator('[data-clip="A/Voice"]')).toBeVisible();
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
}
const status = (page: Page) => page.locator("#status"), says = (page: Page, key: string) => expect(status(page)).toHaveAttribute("data-status", key, { timeout: 15_000 });

test("a song waits for its voices, and plays", async ({ page }) => {
  await open(page, "slow");
  // The waiting is too short to be sure to see it from here.
  await page.evaluate(() => { const o = document.querySelector<HTMLElement>("#status")!, seen = ((window as any).seen = [] as string[]); new MutationObserver(() => { if (seen.at(-1) !== o.dataset.status) seen.push(o.dataset.status!); }).observe(o, { attributes: true }); });
  await page.locator("#playBtn").click();
  await says(page, "status.finished");
  expect(await page.evaluate(() => (window as any).seen)).toEqual(["status.preparing", "status.voices", "status.playing", "status.finished"]);
  await expect(page.locator("#rendering")).toHaveCount(0); await expect(page.locator("#renderAgain")).toHaveCount(0);
});

test("a song plays without a voice that fails, which can be tried again", async ({ page }) => {
  await open(page, "fail");
  await page.locator("#playBtn").click(); await says(page, "status.voiceFailed");
  await expect(status(page)).toContainText("this word cannot be sung"); await expect(page.locator("#renderAgain")).toHaveAttribute("title", /Example Singer/);
  await page.locator("#renderAgain").click(); await expect(page.locator("#renderAgain")).toBeVisible();
  await page.locator("#stopBtn").click();
});

test("a phone held upright tells in the banner what failed, and stays awake while it plays", async ({ page }) => {
  await page.addInitScript(() => {
    const held = ((window as any).held = [] as boolean[]);
    Object.defineProperty(navigator, "wakeLock", { value: { async request() { const i = held.push(true) - 1; return { released: false, async release() { this.released = true; held[i] = false; } }; } } });
  });
  await open(page, "fail"); await page.setViewportSize({ width: 390, height: 844 });
  const held = () => page.evaluate(() => (window as any).held as boolean[]), banner = page.locator("#banner");
  expect(await held()).toEqual([]);
  await page.locator("#playBtn").click(); await says(page, "status.voiceFailed"); expect(await held()).toEqual([true]);
  await expect(banner).toContainText("this word cannot be sung"); await expect(page.locator(".bottom")).toHaveClass(/quiet/); await expect(page.locator("#failed, #renderAgain")).toHaveCount(0);
  await banner.getByRole("button", { name: "Close" }).click(); await expect(banner).toHaveCount(0);
  // The song ends by itself. Its reverb and releases sound on, but the display stays in the last bar.
  const bars = await page.evaluate(async () => { let most = 0; const app = document.querySelector<HTMLElement>("#appRoot")!; let tail = false; while (app.dataset.mode !== "idle") { most = Math.max(most, Number(document.querySelector<HTMLInputElement>("#bar")!.value)); tail ||= app.dataset.tail === "true"; await new Promise(requestAnimationFrame); } return { most, tail }; });
  expect(bars).toEqual({ most: 4, tail: true }); await expect.poll(held).toEqual([false]);
  await page.locator("#playBtn").click(); await expect(banner).toContainText("this word cannot be sung"); await page.locator("#stopBtn").click(); await expect.poll(held).toEqual([false, false]);
});

test("an export has the voices", async ({ page }) => {
  await open(page, "la");
  const { bytes: wav } = await exported(page);
  let peak = 0;
  for (let at = 44; at + 3 <= wav.length; at += 3) peak = Math.max(peak, Math.abs(wav.readIntLE(at, 3)));
  expect(peak / 2 ** 23).toBeGreaterThan(0.03);
});

test("an export with a voice that fails says why", async ({ page }) => {
  await open(page, "fail"); await openExport(page); await exportButton(page).click(); await says(page, "status.renderFailed"); await expect(status(page)).toContainText("this word cannot be sung");
});

test("a package with a renderer cannot be added", async ({ page }) => {
  await open(page, "la");
  await page.locator("[data-shows=plugins]").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#addPlugin").click()]);
  await chooser.setFiles({ name: "s.soraotoplug", mimeType: "application/zip", buffer: PACKAGE });
  await expect(page.getByText(/only plugins of the player may run one/).first()).toBeVisible();
  await expect(page.locator("[data-folder=user] .plug")).toHaveCount(0);
});
