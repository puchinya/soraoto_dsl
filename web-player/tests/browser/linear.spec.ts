// Tracks with audio for the whole song: their column in the table, the timeline, the editors, and how the audio follows the order.
import { type Page, expect, test } from "@playwright/test";
import { waveOf } from "../wave.ts";
import { complains } from "./complaints.ts";
import { exported } from "./export.ts";
import { showSource } from "./start.ts";

const RATE = 48000, file = async (name: string, seconds = 5) => ({ name, mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "s16", channels: 1, frames: seconds * RATE, sampleRate: RATE, value: (i) => 0.6 * Math.sin(i / 20) * Math.abs(Math.sin(i / 9000)) }).arrayBuffer()) });
const SONG = `title: "Line"\ntempo: 120\nmeter: 4/4\n\ntrack Voice {\n  audio {\n  }\n}\n\ntrack Keys {\n  sound: SoraotoSynth.concert_grand\n}\n\nsection A 2 {\n  Keys { c4 d e f | g2 c | }\n}\nsection B 2 {\n  Keys { c5 b4 a g | c1 | }\n}\narrangement { A B A }\n`;
const choose = async (page: Page, click: () => Promise<void>, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click()]); await chooser.setFiles(files); };
const status = (page: Page, text: string | RegExp) => expect(page.locator("#status")).toContainText(text, { timeout: 20_000 }), whole = (page: Page) => page.locator('[data-whole="Voice"]'), item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).click();
const text = (page: Page) => page.locator(".cm-content").innerText(), clipsIn = async (page: Page) => (await text(page)).split("\n").map((l) => l.trim()).filter((l) => /^\d+\.\d+.*\.wv/.test(l)), tool = (page: Page, name: string) => page.locator(".audio-tools").getByRole("button", { name, exact: true });
const timeline = (page: Page) => page.locator('[data-arrange="timeline"]').click(), lane = (page: Page) => page.locator('[data-lane="Voice"]');
/** Without any file in the song, the button asks for one at once. */
async function add(page: Page, name = "take.wav", first = true) { await whole(page).click(); const click = () => tool(page, "Add an audio file").click(); if (!first) await click(); await choose(page, () => (first ? click() : item(page, "Choose a file")), await file(name)); await status(page, `Placed ${name.replace("wav", "wv")}`); }

test.use({ actionTimeout: 8000 });
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
  await page.goto("./");
  await choose(page, () => page.locator(".starts button").nth(1).click(), { name: "line.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) });
  await expect(whole(page)).toBeVisible(); await showSource(page);
});
test.afterEach(({ page }) => { expect((page as unknown as { problems: string[] }).problems).toEqual([]); });

const load = async (page: Page, source: string) => { await choose(page, () => page.locator(".explorer .line").nth(1).click(), { name: "other.soraoto", mimeType: "text/plain", buffer: Buffer.from(source) }); await expect(page.locator(".cm-content")).toContainText(source.slice(0, source.indexOf("\n"))); };
const undo = (page: Page) => page.locator("#undoBtn").click(), arranged = async (page: Page) => /arrangement \{[^}]*\}/.exec(await text(page))?.[0];

test("a track of the whole song has one cell, and its editor shows all bars", async ({ page }) => {
  await expect(page.locator('[data-clip$="/Voice"]')).toHaveCount(0);
  await add(page);
  expect(await clipsIn(page)).toEqual(['1.1 "audio/take.wv"']);
  await expect(page.locator(".dock")).toContainText("Whole song › Voice");
  // The choice of a section changes nothing there.
  await page.locator(".row .name").nth(1).click(); await whole(page).click();
  await expect(page.locator(".dock")).toContainText("Whole song › Voice");
  await expect(page.getByRole("application", { name: "Audio track editor" })).toBeVisible();
});

test("clips are chosen and moved in the timeline, with the pointer and the keyboard", async ({ page }) => {
  await add(page); await timeline(page);
  await expect(page.locator('[data-arrange="timeline"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".timeline .clip.again")).toHaveCount(1);
  // The name of the chosen track is as light as the others, also under the pointer.
  const names = page.locator(".time-name"), ink = await names.first().evaluate((e) => getComputedStyle(e).color); await names.last().click(); await names.last().hover(); await expect(names.last()).toHaveAttribute("aria-pressed", "true"); await expect(names.last()).toHaveCSS("color", ink);
  const box = (await lane(page).boundingBox())!, beat = box.width / 10, y = box.y + 20;
  await page.mouse.move(box.x + 20, y); await page.mouse.down(); await page.mouse.move(box.x + 20 + 2 * beat, y); await page.mouse.move(box.x + 20 + 5.1 * beat, y); await page.mouse.up();
  await expect.poll(() => clipsIn(page)).toEqual(['2.2 "audio/take.wv"']);
  await expect(lane(page)).toHaveAttribute("aria-pressed", "true");
  await lane(page).focus(); await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => clipsIn(page)).toEqual(['2.3 "audio/take.wv"']);
  await page.keyboard.press("ArrowDown"); await expect(page.locator('.timeline [data-clip="B/Keys"]')).toBeFocused();
  await page.keyboard.press("ArrowRight"); await expect(page.locator(".timeline .clip.again")).toBeFocused();
  await page.keyboard.press("Enter"); await expect(page.locator(".dock")).toContainText("A › Keys");
  await undo(page); await undo(page);
  await expect.poll(() => clipsIn(page)).toEqual(['1.1 "audio/take.wv"']);
  // The bars above are a way to go to a place, and the choice of the view is kept.
  const ruler = (await page.locator("#timeRuler").boundingBox())!;
  await page.mouse.click(ruler.x + 9 * beat, ruler.y + 15);
  await expect(page.locator("#bar")).toHaveValue("3");
  await page.reload(); await expect(page.locator(".timeline")).toBeVisible();
});

test("the audio goes along with the order, stays when asked to, and comes back at once", async ({ page }) => {
  await add(page);
  await put(page, 'arrangement { A B A }', async () => { await page.locator('[data-step="0"]').click(); await page.getByRole("button", { name: "Once more" }).click(); });
  // The new A is between the two parts of the clip. The first one has the 8 beats of A, and the second goes on in B.
  await expect.poll(() => clipsIn(page)).toHaveLength(2);
  const moved = await clipsIn(page);
  expect(moved[0]).toMatch(/^1\.1 "audio\/take\.wv" \{ (length: 2\/1|source_end: 4s)/); expect(moved[1]).toMatch(/^5\.1 "audio\/take\.wv" \{ source_start: 4s/);
  await expect(page.locator("#carried")).toContainText("Recordings moved along (1)");
  await undo(page);
  await expect.poll(() => clipsIn(page)).toEqual(['1.1 "audio/take.wv"']); expect(await arranged(page)).toBe("arrangement { A B A }"); await expect(page.locator("#carried")).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+Shift+z"); await expect(page.locator("#carried")).toBeVisible();
  await page.getByRole("button", { name: "Leave recordings in place" }).click();
  await expect.poll(() => clipsIn(page)).toEqual(['1.1 "audio/take.wv"']); expect(await arranged(page)).not.toBe("arrangement { A B A }"); await expect(page.locator("#carried")).toHaveCount(0);
  await undo(page);
  await expect.poll(() => arranged(page)).toBe("arrangement { A B A }"); expect(await clipsIn(page)).toEqual(['1.1 "audio/take.wv"']);
});
async function put(page: Page, _before: string, change: () => Promise<void>) { const was = await arranged(page); await change(); await expect.poll(() => arranged(page)).not.toBe(was); }

test("audio over the border of two sections is exported as it was", async ({ page }) => {
  const value = (i: number) => 0.5 * Math.sin(i / 20), frames = 5 * RATE;
  await load(page, `title: "Border"\ntempo: 120\ntrack Voice {\n  audio {\n  }\n}\nsection A 2 {\n}\nsection B 2 {\n}\n`);
  await whole(page).click();
  await choose(page, () => tool(page, "Add an audio file").click(), { name: "sine.wav", mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "f32", channels: 1, frames, sampleRate: RATE, value }).arrayBuffer()) });
  await status(page, "Placed sine.wv");
  const bytes = (await exported(page, { "Bit depth": "32" })).bytes, at = bytes.indexOf("data") + 8, all = new Float32Array(new Uint8Array(bytes.subarray(at, at + bytes.readUInt32LE(at - 4))).buffer), want = Math.fround(value(1000));
  const gain = all[2000] / want; expect(gain).toBeGreaterThan(0.5);
  let worst = 0; for (let i = 0; i < frames; i++) worst = Math.max(worst, Math.abs(all[i * 2] - gain * Math.fround(value(i))));
  expect(worst).toBeLessThan(1e-6);
});

test("a track of the sections becomes a linear one, and back with one step", async ({ page }) => {
  await load(page, `title: "Turn"\ntempo: 120\ntrack Voice {\n}\nsection A 2 {\n}\nsection B 2 {\n}\narrangement { A B A }\n`);
  await page.locator('[data-clip="A/Voice"]').click(); await choose(page, () => tool(page, "Add an audio file").click(), await file("v.wav", 1)); await status(page, "Placed v.wv");
  await page.locator('[data-channel="Voice"]').first().click({ button: "right" }); await item(page, "Turn into a linear track");
  await status(page, "Voice is a linear track now"); await expect(whole(page)).toBeVisible();
  expect(await clipsIn(page)).toEqual(['1.1 "audio/v.wv"', '5.1 "audio/v.wv"']);
  await undo(page); await expect(page.locator('[data-clip="A/Voice"]')).toBeVisible(); expect(await clipsIn(page)).toEqual(['1.1 "audio/v.wv"']);
});

const BIG = `title: "Big"\ntempo: 120\ntrack Voice {\n  audio {\n    1.1 "audio/take.wv"\n    9.1 "audio/take.wv"\n    170.1 "audio/take.wv"\n  }\n}\n${Array.from({ length: 9 }, (_, i) => `track T${i} {\n  sound: SoraotoSynth.concert_grand\n}\n`).join("")}${["Intro", "Verse", "Pre", "Chorus", "Bridge", "Solo", "Outro"].map((n) => `section ${n} 8 {\n${Array.from({ length: 9 }, (_, i) => `  T${i} { ${"c4 d e f | ".repeat(8)}}\n`).join("")}}\n`).join("")}arrangement { Intro Verse Pre Chorus Verse Pre Chorus Bridge Solo Chorus Chorus Verse Pre Chorus Solo Verse Pre Chorus Chorus Outro }\n`;
for (const [name, width, height] of [["desktop", 1280, 800], ["phone", 390, 844]] as const) for (const theme of ["dark", "light"]) test(`a big song fits a ${name}, ${theme}`, async ({ page }) => {
  await add(page);
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(BIG);
  await expect(page.locator(".row")).toHaveCount(7, { timeout: 15_000 });
  await page.keyboard.press("ControlOrMeta+,"); await page.locator('dialog [data-page="display"]').click(); await page.getByRole("combobox", { name: "Colors" }).selectOption(theme); await page.keyboard.press("Escape");
  if (name === "phone") await page.keyboard.press("ControlOrMeta+b");
  await page.setViewportSize({ width, height });
  if (name === "phone") await page.locator('[data-screen="sections"]').click();
  const shot = async (what: string) => { if (process.env.SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.SHOTS}/${name}-${what}-${theme}.png` }); } };
  await expect(whole(page)).toBeVisible(); await shot("table");
  await timeline(page); await expect(page.locator(".time-lane")).toHaveCount(10); await shot("timeline");
  await page.locator("#timeAll").click(); await expect(page.locator("#timeAll")).toHaveAttribute("aria-pressed", "true");
  // Nothing sticks out of the page, and the whole song is in view.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await page.locator(".timeline").evaluate((b) => b.scrollWidth <= b.clientWidth + 1)).toBe(true);
  await expect(page.locator(".time-name").first()).toBeVisible(); await shot("whole");
  await lane(page).first().click(); await expect(page.getByRole("application", { name: "Audio track editor" })).toBeVisible(); await shot("editor");
});

test("one finger scrolls the audio editor, and chooses a range with the tool for it", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Only this browser lets a test use a finger that scrolls.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, locale: "en-US" }), page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto("./"); await choose(page, () => page.locator(".starts button").nth(1).click(), { name: "line.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) }); await expect(whole(page)).toBeVisible(); await showSource(page); await add(page);
  const source = () => page.locator(".cm-content").evaluate((e) => e.textContent), before = await source(), roll = page.getByRole("application", { name: "Audio track editor" }), /** Where it has come to rest. */ side = async () => { let last = -1, now = await roll.evaluate((e) => Math.round(e.scrollLeft)); while (last !== now) { await page.waitForTimeout(250); last = now; now = await roll.evaluate((e) => Math.round(e.scrollLeft)); } return now; }, range = tool(page, "Duplicate");
  const touch = await context.newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const swipe = async (x: number, y: number, by: number, fingers = 1) => { const r = (await roll.boundingBox())!, at = (d: number): [number, number][] => Array.from({ length: fingers }, (_, i) => [r.x + x + d + i * 60, r.y + y]); await send("touchStart", ...at(0)); for (let i = 1; i <= 8; i++) { await send("touchMove", ...at((by * i) / 8)); await page.waitForTimeout(20); } await send("touchEnd"); await page.waitForTimeout(150); };
  for (let i = 0; i < 4; i++) await tool(page, "Zoom in").click(); await roll.evaluate((e) => { e.scrollLeft = 0; });
  const WAVE = 110, NAME = 48;
  // The clip stays chosen and where it is, and no range comes.
  await swipe(300, WAVE, -200); const far = await side(); expect(far).toBeGreaterThan(100); await expect(range).toBeVisible(); expect(await source()).toBe(before);
  await tool(page, "Marquee").click(); await swipe(120, WAVE, 120); expect(await side(), "the tool takes the finger").toBe(far); await expect(range, "a range is chosen").toBeHidden();
  await swipe(120, WAVE, 100, 2); expect(await side(), "two fingers scroll").toBeLessThan(far); expect(await source()).toBe(before);
  await tool(page, "Pointer").click(); await expect(range).toBeVisible(); const now = await side(); await swipe(100, NAME, 150); expect(await side(), "the name is held").toBe(now); await expect.poll(source, "the clip moves").not.toBe(before);
  await context.close();
});

test("one finger scrolls the timeline over a clip, and moves only a chosen one", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Only this browser lets a test use a finger that scrolls.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, locale: "en-US" }), page = await context.newPage(); page.setDefaultTimeout(8000);
  await page.goto("./"); await choose(page, () => page.locator(".starts button").nth(1).click(), { name: "line.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) }); await expect(whole(page)).toBeVisible(); await showSource(page); await add(page);
  await page.locator("[data-arrange=timeline]").first().click(); const clip = page.locator(".time-clip"), line = page.locator(".timeline"); await expect(clip).toHaveCount(1);
  for (let i = 0; i < 4; i++) await page.locator("#timeIn").click(); await line.evaluate((e) => { e.scrollLeft = 0; });
  const source = () => page.locator(".cm-content").evaluate((e) => e.textContent), before = await source(), side = async () => { let last = -1, now = await line.evaluate((e) => Math.round(e.scrollLeft)); while (last !== now) { await page.waitForTimeout(250); last = now; now = await line.evaluate((e) => Math.round(e.scrollLeft)); } return now; };
  const touch = await context.newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  /** From a place on the clip that is in view. */
  const swipe = async (by: number) => { const c = (await clip.boundingBox())!, l = (await line.boundingBox())!, x = Math.max(c.x, l.x + 140) + 40 + Math.max(0, -by), y = c.y + c.height / 2; await send("touchStart", [x, y]); for (let i = 1; i <= 8 && by; i++) { await send("touchMove", [x + (by * i) / 8, y]); await page.waitForTimeout(20); } await send("touchEnd"); await page.waitForTimeout(150); };
  // The new clip is chosen. Another track takes that away.
  await page.locator(".time-name", { hasText: "Keys" }).click(); await expect(clip).toHaveAttribute("aria-pressed", "false");
  await swipe(-120); expect(await side(), "the timeline scrolls").toBeGreaterThan(40); await expect(clip).toHaveAttribute("aria-pressed", "false"); expect(await source()).toBe(before);
  await swipe(0); await expect(clip).toHaveAttribute("aria-pressed", "true"); await expect(page.getByRole("application", { name: "Audio track editor" })).toBeVisible(); expect(await source()).toBe(before);
  const now = await side(); await swipe(160); expect(await side(), "the chosen clip is held").toBe(now); await expect.poll(source, "the clip moves").not.toBe(before);
  await context.close();
});
