// A plugin of the player whose sound a renderer makes ahead of time, on the page with the real threads.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { exportButton, exported, openExport } from "./export.ts";
import { catalogEntry } from "../../../engine/compiler/catalog.ts";
import { descriptorOf } from "../../../engine/host/descriptor.ts";
import { showSource } from "./start.ts";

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
  await expect(page.locator('[data-clip="A/Voice"]')).toBeVisible(); await showSource(page);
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
  await expect(page.locator("#banner")).toContainText("this word cannot be sung"); await expect(status(page)).toHaveText(""); await expect(page.locator("#renderAgain")).toHaveAttribute("title", /Example Singer/);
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
  await expect(banner).toContainText("this word cannot be sung"); await expect(page.locator(".bottom")).toHaveClass(/quiet/); 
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
  await open(page, "fail"); await openExport(page); await exportButton(page).click(); await says(page, "status.renderFailed"); await expect(page.locator("#banner")).toContainText("this word cannot be sung");
});

test("a package with a renderer cannot be added", async ({ page }) => {
  await open(page, "la");
  await page.locator("[data-shows=plugins]").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#addPlugin").click()]);
  await chooser.setFiles({ name: "s.soraotoplug", mimeType: "application/zip", buffer: PACKAGE });
  await expect(page.getByText(/only plugins of the player may run one/).first()).toBeVisible();
  await expect(page.locator("[data-folder=user] .plug")).toHaveCount(0);
});

test("phonemes move below the piano roll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, "sa");
  await page.locator('[data-clip="A/Voice"]').click();
  const lane = page.locator("canvas.phoneme-lane"), head = page.locator(".lane-head .dim").first(), has = (what: RegExp) => expect.poll(async () => (await page.locator(".cm-content").innerText()).replace(/\s+/g, " "), { timeout: 5000 }).toMatch(what);
  await page.getByRole("combobox", { name: "Parameter to show" }).selectOption({ label: "Phoneme timing" });
  await expect(head).toHaveText(/Drag a boundary/, { timeout: 15_000 });
  await lane.focus();
  await page.keyboard.press("ArrowRight"); await expect(head).toHaveText("Start of s 0 ms, note at bar 1, beat 1");
  await page.keyboard.press("ArrowRight"); await expect(head).toHaveText("Start of a 0 ms, note at bar 1, beat 1");
  await page.keyboard.press("Shift+ArrowRight");
  await has(/@2 c4\{ phoneme_offsets: \[0ms, 5ms\] \} d \|/); await expect(head).toHaveText("Start of a +5 ms, note at bar 1, beat 1");
  // Each step is one that the undo takes back.
  const undo = page.locator("#undoBtn"), redo = page.locator("#redoBtn");
  await undo.click(); await has(/@2 c4 d \|/); await redo.click(); await has(/\[0ms, 5ms\]/); await lane.focus();
  await page.keyboard.press("Delete"); await has(/@2 c4 d \|/); await expect(head).toHaveText("Start of a 0 ms, note at bar 1, beat 1");
  // The song has 120 bpm, so 44 pixels are half a second. The first consonant stands before the first bar.
  const box = (await lane.boundingBox())!, at = (beat: number) => box.x + 46 + beat * 44, y = box.y + box.height / 2, drag = async (from: number, to: number) => { await page.mouse.move(at(from), y); await page.mouse.down(); await page.mouse.move(at(to), y, { steps: 5 }); await page.mouse.up(); };
  await drag(-0.1, -0.5); await has(/@2 c4\{ phoneme_offsets: \[-(19|20)\dms\] \} d \|/);
  await undo.click(); await has(/@2 c4 d \|/); await redo.click(); await has(/\[-(19|20)\dms\]/);
  await expect(head).toHaveText(/^Start of s −(19|20)\d ms/);
  await page.locator(".lane-head").getByRole("button", { name: "Back to the default place" }).click(); await has(/@2 c4 d \|/);
  await undo.click(); await has(/\[-(19|20)\dms\]/); await redo.click(); await has(/@2 c4 d \|/);
  // The last sound of a phrase has an end, too.
  await lane.focus(); for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
  await expect(head).toHaveText(/^End of a 0 ms, note at bar 4, beat 3/);
  const roll = page.getByRole("application", { name: "Piano roll" }), gone = await roll.evaluate((e) => e.scrollLeft) / 44;
  expect(gone).toBeGreaterThan(5);
  await drag(15.9 - gone, 15 - gone); await has(/e4 c\{ phoneme_offsets: \[0ms, 0ms, -\d+ms\] \} \|/);
  await expect(head).toHaveText(/^End of a −\d+ ms, note at bar 4, beat 3/);
  await undo.click(); await has(/e4 c \| \}/);
});

test("an instrument without phonemes that move has no lane for them", async ({ page }) => {
  await open(page, "sa");
  await page.locator(".cm-content").fill(song("sa").replace("sound: Singer", "sound: SoraotoSynth.vocal_ah").replace("c4 d", "c4{ phoneme_offsets: [-30ms] } d"));
  await page.locator('[data-clip="A/Voice"]').click();
  const shown = page.getByRole("combobox", { name: "Parameter to show" });
  await expect(shown.locator("option", { hasText: "Volume" }).first()).toBeAttached();
  await expect(shown.locator("option", { hasText: "Phoneme timing" })).toHaveCount(0);
  await expect(page.locator("#problemsBtn")).toHaveText(/1/); await page.locator("#problemsBtn").click();
  await expect(page.getByText(/has no phonemes that can move/).first()).toBeVisible();
});

test("phonemes that a word has no more", async ({ page }) => {
  await open(page, "sa");
  await page.locator('[data-clip="A/Voice"]').click();
  await page.getByRole("combobox", { name: "Parameter to show" }).selectOption({ label: "Phoneme timing" });
  const editor = page.locator(".cm-content"), text = async () => (await editor.innerText()).replace(/\s+/g, " ");
  await editor.fill(song("sa").replace("c4 d", "c4{ phoneme_offsets: [-30ms, 0ms, 0ms, 20ms] } d"));
  const tidy = page.getByRole("button", { name: "Remove unused offsets" });
  await expect(tidy).toBeVisible({ timeout: 15_000 });
  await tidy.click(); await expect.poll(text).toMatch(/c4\{ phoneme_offsets: \[-30ms\] \} d/); await expect(tidy).toHaveCount(0);
  // Another word has other phonemes.
  await page.getByRole("button", { name: "Singing", exact: true }).click();
  await page.getByRole("application", { name: "Piano roll" }).focus(); await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Word of the note" }).fill("ta"); await page.keyboard.press("Enter");
  await expect.poll(text).toMatch(/@2 c4 d \|.*"ta la/);
  await page.locator("#undoBtn").click(); await expect.poll(text).toMatch(/\[-30ms\].*"sa la/);
});

test("words that the voice cannot read are told, and the rest sounds", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 1000 });
  await open(page, "愛");
  await page.locator('[data-clip="A/Voice"]').click();
  await page.getByRole("combobox", { name: "Parameter to show" }).selectOption({ label: "Phoneme timing" });
  await expect(page.locator(".lane-head .dim").first()).toHaveText(/could not be read.*愛/, { timeout: 15_000 });
  const { bytes: wav } = await exported(page), peak = (from: number, to: number) => { let most = 0; for (let at = 44 + Math.round(from * 48000) * 6; at < 44 + Math.round(to * 48000) * 6; at += 3) most = Math.max(most, Math.abs(wav.readIntLE(at, 3))); return most / 2 ** 23; };
  expect(peak(0.1, 0.8)).toBeLessThan(0.001); expect(peak(1.2, 1.8)).toBeGreaterThan(0.01);
  await says(page, "status.renderedUnread"); await expect(page.locator("#banner")).toContainText("愛");
});

test("an agent reads what the voice said, and when", async ({ page }) => {
  await open(page, "sa");
  test.skip(!(await page.evaluate(() => "modelContext" in document)), "the browser has no WebMCP");
  const use = (name: string, input: object) => page.evaluate(async ([name, input]) => { const { modelContext } = document as any; return JSON.parse(await modelContext.executeTool((await modelContext.getTools()).find((t: any) => t.name === name), input)); }, [name, input] as const);
  const done = async (input: object) => { let out = await use("render_song", input); while (out.state === "running") out = await use("get_render_status", { job: out.job, wait_seconds: 5 }); return out; };
  expect((await done({})).state).toBe("done");
  const { columns, rows } = await use("measure_song", { about: "phonemes", channel: "Voice", by: "note" });
  expect(columns.at(-1)).toBe("phonemes"); expect(rows).toHaveLength(8);
  expect(rows[0]).toEqual([1, 1, "c4", "sa", "sa", expect.any(Number), "s -50..0, a 0..950"]);
  expect((await done({ edits: [{ old_text: '"sa la', new_text: '"愛 la' }] })).state).toBe("done");
  expect((await use("measure_song", { about: "phonemes", channel: "Voice" })).rows).toEqual([{ found: "not read, silent", bar: 1, beat: 1, note: "c4", words: "愛", line: expect.any(Number) }]);
  expect((await use("compare_renders", { about: "phonemes", before: "r1", channel: "Voice" })).rows[0]).toMatchObject({ changed: "phonemes", beat: 1, phonemes: ["s -50..0, a 0..950", "not read, silent"] });
});
