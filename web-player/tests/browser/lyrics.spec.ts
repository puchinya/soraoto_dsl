// The words of a song under every screen, and on a screen of their own.
import { type Page, expect, test } from "@playwright/test";
import { complains } from "./complaints.ts";

const SONG = `title: "Duo"
tempo: 120
track Vocal { sound: SoraotoSynth.vocal_ah }
track Harmony { sound: SoraotoSynth.vocal_ah }
track Keys { sound: SoraotoSynth.ep_keys }
section Intro 2 { Keys { c4:1 | c4:1 | } }
section Verse 2 {
  Vocal { @4 c4 d e f | g4 a g _ | }
  Vocal.lyrics { "今{きょ}{う} の 空{そら}|" "ど こ へ|" }
}
section Chorus 2 {
  Vocal { @4 c4 d e f | g4 a g _ | }
  Harmony { @4 e4 f g a | b4 c5 b4 _ | }
  Keys { c4:1 | c4:1 | }
  Vocal.lyrics { "歌{うた} お う よ|" "君{きみ} と も|" }
  Harmony.lyrics { "Sing / it / loud / now|" "you / and / I|" }
}
arrangement { Intro Verse Chorus }
`;
const strip = (page: Page) => page.locator(".words-strip"), view = (page: Page) => page.locator("#lyricsView"), now = (page: Page, where: string) => page.locator(`${where} .line-of.now`), device = (page: Page) => page.locator("#lyricsBtn");
const button = (page: Page, name: string) => view(page).getByRole("button", { name, exact: true });
/** How far each piece of the line is filled. */
const filled = (page: Page, where: string) => now(page, where).locator(".piece").evaluateAll((all) => all.map((e) => Number((e as HTMLElement).style.getPropertyValue("--p"))));
async function open(page: Page) {
  await page.goto("./");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "duo.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) });
  await expect(page.locator(".chip").nth(2)).toHaveText("Chorus");
}
test.describe.configure({ mode: "parallel" });
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
});
test.afterEach(({ page }) => { expect((page as unknown as { problems: string[] }).problems).toEqual([]); });

test("the strip stays under every screen and can be hidden", async ({ page }) => {
  await open(page);
  await expect(strip(page)).toHaveCount(0);
  await device(page).click(); await expect(strip(page)).toBeVisible(); await expect(device(page)).toHaveAttribute("aria-pressed", "true");
  // Nobody sings yet, so the dots wait for the first line.
  await expect(strip(page).locator(".waits")).toBeVisible(); await expect(strip(page).locator(".line-of")).toContainText("今");
  for (const one of ["[data-view=mixer]", "[data-arrange=timeline]", "[data-arrange=table]"]) { await page.locator(one).click(); await expect(strip(page)).toBeVisible(); }
  await strip(page).locator(".line-of").first().click();
  await expect(now(page, ".words-strip")).toContainText("空"); await expect(now(page, ".words-strip").locator("i").first()).toHaveText("きょう");
  await strip(page).getByRole("button", { name: "Hide the lyrics" }).click(); await expect(strip(page)).toHaveCount(0); await expect(device(page)).toBeFocused();
});
test("the lyrics view shows, fills and seeks", async ({ page }) => {
  await open(page);
  await device(page).click(); await strip(page).getByRole("button", { name: "Open the lyrics view" }).click();
  await expect(view(page)).toBeVisible(); await expect(strip(page)).toHaveCount(0);
  await expect(view(page).locator(".line-of")).toHaveCount(4);
  await view(page).locator(".line-of").nth(2).click();
  await expect(now(page, "#lyricsView")).toContainText("Sing it loud now"); await expect(now(page, "#lyricsView").locator("em")).toHaveText(["Vocal", "Harmony"]);
  await expect.poll(() => filled(page, "#lyricsView")).toEqual(Array(8).fill(0));
  // Lines never lie over each other, also where there is little room.
  const boxes = await view(page).locator(".line-of").evaluateAll((all) => all.map((e) => { const b = e.getBoundingClientRect(); return [b.top, b.bottom]; }));
  for (let i = 1; i < boxes.length; i++) expect(boxes[i][0]).toBeGreaterThanOrEqual(boxes[i - 1][1] - 1);
  await button(page, "Show track names").click(); await expect(view(page).locator("em")).toHaveCount(0);
  await button(page, "Readings").click(); await expect(view(page).locator("i")).toHaveCount(0);
  await view(page).getByRole("combobox", { name: "Track" }).selectOption("Harmony");
  await expect(view(page).locator(".line-of")).toHaveCount(2); await expect(button(page, "Show track names")).toHaveCount(0);
  await view(page).getByRole("combobox", { name: "Track" }).selectOption("");
  await button(page, "Two lines at a time").click(); await expect(view(page).locator(".line-of")).toHaveCount(2);
  await expect(view(page).locator("canvas")).toHaveAttribute("data-mood", "sparks");
  await button(page, "Visual effects").click(); await expect(view(page).locator("canvas")).toHaveCount(0);
  await button(page, "Close the lyrics view").click(); await expect(view(page)).toHaveCount(0); await expect(strip(page)).toBeVisible();
});
test("the lyrics take the whole screen and give it back", async ({ page }) => {
  await open(page);
  await device(page).click(); await strip(page).getByRole("button", { name: "Open the lyrics view" }).click();
  await button(page, "Full screen").click();
  const size = page.viewportSize()!;
  await expect.poll(async () => { const b = (await view(page).boundingBox())!; return [b.x, b.y, b.width >= size.width, b.height >= size.height]; }).toEqual([0, 0, true, true]);
  await expect(page.locator(".top")).toHaveAttribute("inert", "");
  await button(page, "Leave full screen").click(); await expect(page.locator(".top")).not.toHaveAttribute("inert", "");
  await expect(view(page)).toBeVisible(); await expect.poll(() => page.evaluate(() => !!document.fullscreenElement)).toBe(false);
});
test("a phone has the lyrics in the menu, and no strip", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page);
  await expect(device(page)).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click(); await page.getByRole("menuitem", { name: "Open the lyrics view" }).click();
  await expect(view(page)).toBeVisible();
  const tools = view(page).locator(".tools"); expect(await tools.evaluate((e) => e.scrollWidth - e.clientWidth)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await button(page, "Close the lyrics view").click(); await expect(view(page)).toHaveCount(0);
});
test("plays and fills the words", async ({ page }) => {
  await open(page);
  await device(page).click(); await strip(page).locator(".line-of").first().click();
  await page.getByRole("button", { name: "Play", exact: true }).first().click();
  // It fills from left to right, and then the next line comes.
  await expect.poll(async () => { const f = await filled(page, ".words-strip"); return f.length === 3 && f[0] === 1 && f[2] < 1; }, { timeout: 20000, intervals: [50] }).toBe(true);
  await expect(now(page, ".words-strip")).toContainText("どこへ", { timeout: 10000 });
  await strip(page).getByRole("button", { name: "Open the lyrics view" }).click(); await button(page, "Full screen").click();
  await expect(now(page, "#lyricsView")).toContainText("Sing", { timeout: 10000 });
  await page.keyboard.press("Space"); await expect(view(page).getByRole("button", { name: "Play", exact: true })).toBeVisible();
});
