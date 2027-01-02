// Words and pitch on the piano roll, as a user writes them.
import { type Page, expect, test } from "@playwright/test";
import { complains } from "./complaints.ts";
import { showSource } from "./start.ts";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
/** The text of the song, as the page shows it beside the notes. */
const text = async (page: Page) => (await page.locator(".cm-content").innerText()).replace(/\s+/g, " ");
const has = (page: Page, what: RegExp) => expect.poll(() => text(page), { timeout: 5000 }).toMatch(what);
const roll = (page: Page) => page.getByRole("application", { name: "Piano roll" }), field = (page: Page) => page.getByRole("textbox", { name: "Word of the note" }), tool = (page: Page, name: string) => page.locator(`[data-tool=${name}]`).first().click();
/** Where a beat and a pitch are on the screen. The first row in view tells how far the roll has gone. */
async function spot(page: Page, beat: number, pitch: number) {
  const box = (await roll(page).boundingBox())!, [x, y, top] = await roll(page).evaluate((e) => [e.scrollLeft, e.scrollTop, (e.querySelector(".roll-over") as HTMLElement | null)?.offsetTop ?? 34]);
  return { x: box.x + 46 + beat * 44 - x, y: box.y + top + (127.5 - pitch) * 32 - y };
}
async function drag(page: Page, points: [beat: number, pitch: number][]) {
  for (const [i, [beat, pitch]] of points.entries()) { const p = await spot(page, beat, pitch); await page.mouse.move(p.x, p.y, { steps: i ? 6 : 1 }); if (!i) await page.mouse.down(); }
  await page.mouse.up();
}

test.describe.configure({ mode: "parallel" });
// Rows above and below the notes are in view.
test.use({ viewport: { width: 1280, height: 1000 } });
test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
  await page.goto("./");
  await page.locator("#newSong").click(); await showSource(page);
  await button(page, "With notes").click();
  await button(page, "Singing").click();
  // Four notes, with the keys only.
  await roll(page).focus();
  for (let i = 0; i < 4; i++) { await page.keyboard.press("Enter"); await expect(page.locator(".cm-content")).toContainText(`c4:2${" _:2 c:2".repeat(i)} _:${14 - 4 * i}`); await page.keyboard.press("Escape"); for (let k = 0; k < 4; k++) await page.keyboard.press("ArrowRight"); }
});
test.afterEach(({ page }) => { expect((page as unknown as { problems: string[] }).problems).toEqual([]); });

test("words go from note to note", async ({ page }) => {
  await tool(page, "arrow");
  const twice = async () => { const first = await spot(page, 0.2, 60); await page.mouse.dblclick(first.x, first.y); };
  await twice();
  await expect(field(page)).toBeFocused();
  await field(page).fill("sa"); await page.keyboard.press("Tab");
  await expect(field(page)).toHaveValue("la"); await page.keyboard.type("i"); await page.keyboard.press("Tab");
  await page.keyboard.type("-"); await page.keyboard.press("Shift+Tab");
  await expect(field(page)).toHaveValue("i"); await page.keyboard.press("Tab"); await expect(field(page)).toHaveValue("-");
  await page.keyboard.press("Tab"); await page.keyboard.type("ta"); await page.keyboard.press("Enter");
  await expect(field(page)).toHaveCount(0); await expect(roll(page)).toBeFocused();
  await has(page, /Keys\.lyrics \{ "sa i _ ta" \}/);
  // Esc keeps what was there. One step back takes one word.
  await page.keyboard.press("Enter"); await field(page).fill("no"); await page.keyboard.press("Escape"); await expect(field(page)).toHaveCount(0);
  await has(page, /"sa i _ ta"/);
  await page.keyboard.press("ControlOrMeta+z"); await has(page, /"sa i _ la"/); await page.keyboard.press("Shift+ControlOrMeta+z");
  // Several at once, and more than there are notes.
  await twice(); await field(page).fill("きょうは"); await page.keyboard.press("Enter");
  await has(page, /"きょ ?う ?は ?ta"/);
  await twice(); await field(page).fill("a b c d e f"); await page.keyboard.press("Enter");
  await expect(field(page)).toHaveAttribute("aria-invalid", "true"); await expect(page.locator("#banner")).toContainText("2"); await page.keyboard.press("Escape");
  // The words go along when the first note is taken away.
  await page.keyboard.press("Delete"); await has(page, /lyrics \{ "う ?は ?ta"/);
});

test("the details take the text and the reading apart", async ({ page }) => {
  await tool(page, "arrow");
  const first = await spot(page, 0.2, 60); await page.mouse.click(first.x, first.y);
  const side = page.locator(".inspector"), shown = side.getByLabel("Shown as"), read = side.getByLabel("Reading", { exact: true });
  /* Nothing has been entered yet. */ await expect(shown).toHaveValue("");
  await shown.fill("空"); await shown.press("Enter"); await has(page, /"空/);
  await read.fill("そら"); await read.press("Enter"); await has(page, /"空\{そら\}/); await expect(read).toHaveValue("そら");
  // Two letters need a reading, and wait for it.
  await read.fill(""); await read.press("Enter"); await has(page, /"空 ?la/);
  await shown.fill("青空"); await shown.press("Enter"); await expect(page.locator("#banner")).toContainText("reading"); await has(page, /"空 ?la/);
  await read.fill("あお"); await read.press("Enter"); await has(page, /"青空\{あお\}/);
  // One step back takes one change.
  await roll(page).focus(); await page.keyboard.press("ControlOrMeta+z"); await has(page, /"空 ?la/); await expect(shown).toHaveValue("空");
});
test("the notes stay in view when the rows become higher", async ({ page }) => {
  const middle = (row: number) => roll(page).evaluate((e, row) => { const top = (e.querySelector(".roll-over") as HTMLElement | null)?.offsetTop ?? 34; return 127 - (e.scrollTop + (e.clientHeight - top) / 2) / row; }, row);
  const before = await middle(32);
  await page.locator('[data-singing="false"]').click(); await expect.poll(async () => Math.abs(await middle(13) - before)).toBeLessThan(0.5);
  await page.locator('[data-singing="true"]').click(); await expect.poll(async () => Math.abs(await middle(32) - before)).toBeLessThan(0.5);
});
test("an input method keeps its keys", async ({ page }) => {
  const at = await spot(page, 0.2, 60);
  await page.mouse.dblclick(at.x, at.y); await field(page).fill("か");
  for (const key of ["Enter", "Tab"]) await field(page).evaluate((e, key) => { e.dispatchEvent(new KeyboardEvent("keydown", { key, isComposing: true, bubbles: true, cancelable: true })); e.dispatchEvent(new KeyboardEvent("keydown", { key, keyCode: 229, bubbles: true, cancelable: true })); }, key);
  await expect(field(page)).toHaveValue("か"); await expect(field(page)).toBeFocused();
  await page.keyboard.press("Enter"); await has(page, /lyrics \{ "か ?la/);
});

test("pitch is drawn, wiped out and taken back", async ({ page }) => {
  await page.keyboard.press("4");
  await drag(page, [[0.1, 60], [0.4, 62], [1.4, 62], [1.9, 60]]);
  const curves = /c4:2 ?\{ pitch_curve: curve \{[^}]*2[.\d]*st[^}]*\} \} _:2 c:2 ?\{ pitch_curve: curve \{[^}]*2[.\d]*st/;
  await has(page, curves);
  // Nothing else reaches the notes while pitch is drawn.
  const kept = await text(page); await page.keyboard.press("ControlOrMeta+a"); for (const k of ["Delete", "ArrowUp", "ArrowRight", "ControlOrMeta+d", "ControlOrMeta+x"]) await page.keyboard.press(k); await page.waitForTimeout(300); expect(await text(page)).toBe(kept);
  await page.keyboard.press("5");
  await drag(page, [[0.02, 60], [2, 60]]);
  await expect.poll(() => text(page)).not.toMatch(/pitch_curve/);
  await page.keyboard.press("ControlOrMeta+z"); await has(page, curves);
  await page.keyboard.press("ControlOrMeta+z"); await expect.poll(() => text(page)).not.toMatch(/pitch_curve/);
});

test("the pencil writes, and the scissors cut", async ({ page }) => {
  await page.keyboard.press("2"); await drag(page, [[4.05, 64], [5.9, 64]]);
  await has(page, /\| e4:8 _:8/);
  const notes = await text(page);
  await page.keyboard.press("3"); const p = await spot(page, 5, 64); await page.mouse.click(p.x, p.y);
  await expect.poll(() => text(page)).not.toBe(notes); await has(page, /\| e4:4 e4:4 _:8/);
  // The arrow puts nothing down.
  await page.keyboard.press("1"); const before = await text(page), free = await spot(page, 6.5, 62); await page.mouse.click(free.x, free.y);
  expect(await text(page)).toBe(before);
});

test("on a narrow screen", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+a"); await page.setViewportSize({ width: 375, height: 760 });
  await tool(page, "arrow"); await roll(page).focus();
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByRole("button", { name: "Next note" }).click(); await expect(field(page)).toBeFocused();
  await page.keyboard.type("ka"); await page.keyboard.press("Enter"); await expect(field(page)).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 1000 }); await has(page, /lyrics \{ "la ka la la"/);
});

test("one finger draws", async ({ page }) => {
  await tool(page, "pitch"); const c = await spot(page, 0.05, 60), d = await spot(page, 0.48, 62);
  const finger = (kind: string, x: number, y: number) => roll(page).evaluate((e, [kind, x, y]) => { e.dispatchEvent(new PointerEvent(`pointer${kind}`, { pointerId: 13, pointerType: "touch", clientX: x as number, clientY: y as number, bubbles: true, cancelable: true })); }, [kind, x, y] as const);
  await finger("down", c.x, c.y); await finger("move", d.x, d.y); await finger("up", d.x, d.y);
  await has(page, /c4:2 ?\{ pitch_curve: curve/);
});

test("a second finger ends the drawing and scrolls", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Only this browser lets a test use two fingers.");
  await tool(page, "pitch");
  const touch = await page.context().newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  const top = () => roll(page).evaluate((e) => e.scrollTop), before = await top(), a = await spot(page, 0.1, 60), b = await spot(page, 0.4, 62), source = await text(page);
  await send("touchStart", [a.x, a.y]); await send("touchMove", [b.x, b.y]); await send("touchStart", [b.x, b.y], [b.x + 60, b.y]);
  await send("touchMove", [b.x, b.y - 40], [b.x + 60, b.y - 40]); await send("touchEnd");
  expect(await top()).toBe(before + 40); expect(await text(page)).toBe(source);
  // The next finger draws again.
  const c = await spot(page, 0.05, 60), d = await spot(page, 0.48, 62);
  await send("touchStart", [c.x, c.y]); await send("touchMove", [d.x, d.y]); await send("touchEnd");
  await has(page, /c4:2 ?\{ pitch_curve: curve/);
});

test("words are copied with their notes, in the other mode as well", async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("Enter"); await field(page).fill("do re mi fa"); await page.keyboard.press("Enter"); await has(page, /lyrics \{ "do re mi fa"/);
  await button(page, "Notes").last().click(); await roll(page).focus();
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("ControlOrMeta+d");
  await has(page, /lyrics \{ "do re mi fa"?[ |]*"?do re mi fa"/);
});
