// Plays songs in a real browser at volume 0, and edits one while it plays. It checks that they sound and that nothing
// fails, but not whether the computer is fast enough.
import { type Page, expect, test } from "@playwright/test";

const SONGS = ["jazz-blue-lantern", "techno-neon-relay", "anime-starforge-opening", "chopin-waltz-a-minor-b150"], SECONDS = process.env.CI ? 15 : 4;
const mode = (page: Page, value: string) => expect(page.locator("#appRoot")).toHaveAttribute("data-mode", value, { timeout: 40_000 });
const status = (page: Page, value: string) => expect(page.locator("#status")).toHaveAttribute("data-status", value, { timeout: 20_000 });
const heard = (page: Page) => expect.poll(() => page.locator(".meter-readout").evaluateAll((all) => all.some((m) => m.textContent !== "−∞")), { timeout: 20_000 }).toBe(true);
const events = async (page: Page) => (await page.locator("#debugLog").textContent())!.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { event: string; total?: number });

test.beforeEach(async ({ page }) => {
  await page.goto("./");
  await expect(page.locator("#sampleSelect option")).toHaveCount(22);
  await page.locator("#debugToggleBtn").click();
});

for (const id of SONGS) test(id, async ({ page }, info) => {
  await page.locator("#sampleSelect").selectOption(id);
  await page.locator("#loadSampleBtn").click();
  await status(page, "status.loaded");
  await page.locator("#playBtn").click();
  await mode(page, "playing");
  await heard(page);
  // Only the canvas and the meters move while a song plays.
  const changes = await page.evaluate(async (ms) => {
    const seen: string[] = [], watch = new MutationObserver((all) => { for (const { target } of all) { const e = target instanceof Element ? target : target.parentElement!; if (!e.closest(".meter, #debugLog, #debugSummary, #timeline")) seen.push(e.outerHTML.slice(0, 80)); } });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    await new Promise((r) => setTimeout(r, ms));
    watch.disconnect();
    return seen;
  }, SECONDS * 1000);
  expect(changes).toEqual([]);
  if (id === SONGS[0]) {
    await page.locator("#editor").evaluate((e) => (e as HTMLElement).focus());
    await page.keyboard.press("ControlOrMeta+Home");
    const line = page.locator(".cm-line", { hasText: /^tempo:/ });
    await line.click();
    await page.keyboard.press("Home"); await page.keyboard.press("Shift+End");
    await page.keyboard.insertText("tempo: 100");
    await status(page, "status.applied");
    await expect(page.locator("#tempo")).toHaveText("100");
    await page.locator("#timeline").click({ position: { x: 400, y: 100 } });
    await expect.poll(async () => (await events(page)).some((e) => e.event === "seek")).toBe(true);
    await page.locator("[data-track] .toggle").first().click();
    await page.waitForTimeout(1000);
  }
  await heard(page);
  await mode(page, "playing");
  const log = await events(page);
  expect(log.filter((e) => /plugin\.fault|edit\.failed|keep\.failed/.test(e.event))).toEqual([]);
  info.annotations.push({ type: "underruns", description: String(log.findLast((e) => e.event === "audio.underrun")?.total ?? 0) });
  console.log(`${info.project.name} ${id}: ${info.annotations.at(-1)!.description} underruns`);
  await page.locator("#stopBtn").click();
  await mode(page, "idle");
  await status(page, "status.stopped");
});

test("a short song plays to its end, and the page plays again", async ({ page }) => {
  await page.locator("#editor").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText('tempo: 240\ntrack A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4:4 | } }');
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("ControlOrMeta+Enter");
    await mode(page, "playing");
    await status(page, "status.finished");
  }
});
