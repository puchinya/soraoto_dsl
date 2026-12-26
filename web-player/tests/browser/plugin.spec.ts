// The screens that plugins bring along, on the page with the real threads.
import { readFileSync } from "node:fs";
import { type Locator, type Page, expect, test } from "@playwright/test";

const SKETCH = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url));
const SONG = `title: "Sketches"\ntempo: 120\nimport plugin Sketch from "./sketch.wasm"\ntrack Lead { sound: Sketch }\ntrack Keys {\n  sound: SuperSynth.ep_keys\n  effects { EQ { }  Delay { } }\n}\nsection A 8 { Lead { @1 c4 | loop { c4 | } } Keys { @1 loop { e4 | } } }\n`;
// The worker that keeps the page for offline use would fetch the plugin from the server, past the tests.
test.use({ serviceWorkers: "block" });

const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }), source = (page: Page) => page.locator(".cm-content");
/** The wasm with another text in its archive, which is stored as it is. */
function changed(from: string, to: string) {
  const out = Buffer.from(SKETCH), at = out.lastIndexOf(from);
  expect(at).toBeGreaterThan(0); expect(to.length).toBe(from.length);
  out.write(to, at);
  // The sums of the file in its own header and in the list of the archive.
  const name = Buffer.from("ui/main.soraotoui"), head = out.lastIndexOf(name, at) - 30, size = out.readUInt32LE(head + 22), body = out.subarray(head + 47, head + 47 + size);
  let c = ~0; for (const b of body) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; }
  out.writeUInt32LE(~c >>> 0, head + 14); out.writeUInt32LE(~c >>> 0, out.indexOf(name, at) - 30);
  return out;
}
async function open(page: Page, wasm = SKETCH, song = SONG, file?: { name: string; bytes: Buffer }) {
  await page.route("**/sketch.wasm*", (r) => r.fulfill({ body: wasm, contentType: "application/wasm", headers: { "Cross-Origin-Resource-Policy": "same-origin" } }));
  await page.goto("./");
  await expect(page.locator("#newSong")).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles(file ? { name: file.name, mimeType: "application/zip", buffer: file.bytes } : { name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(song) });
  await expect(page.locator('[data-clip="A/Lead"]')).toBeVisible();
}
const show = async (page: Page, track: string) => { await page.locator(`[data-clip="A/${track}"]`).click(); await page.locator("[data-tab=sound]").click(); };
/** The file that saving the song gives. */
async function saved(page: Page) {
  // Chromium drops a download after ten in a second.
  for (;;) { const [file] = await Promise.all([page.waitForEvent("download", { timeout: 1500 }).catch(() => null), page.keyboard.press("ControlOrMeta+Shift+s")]); if (file) return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }; }
}
const text = async (page: Page) => (await saved(page)).bytes.toString("latin1");
const device = (page: Page, name: string) => page.locator(".dev", { has: page.getByRole("heading", { name, exact: true }) });

/** The page may only complain about what a test breaks on purpose. */
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; problems.set(page, list); page.on("pageerror", (e) => list.push(e.message)); page.on("console", (m) => { if (m.type() === "error") list.push(m.text()); }); });
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });

test("the screen of an external plugin changes the song, and undo goes back", async ({ page }) => {
  await open(page); await show(page, "Lead");
  const dev = device(page, "Sketch"), level = dev.getByRole("slider", { name: "Level", exact: true }).first();
  await level.press("ArrowUp");
  await expect.poll(() => text(page)).toMatch(/Sketch \{ level: 0\.27 \}/);
  await level.click({ button: "right" }); await expect(page.getByRole("menuitem", { name: "Reset the level" })).toBeVisible(); await page.getByRole("menuitem", { name: "Back to the default" }).click();
  await expect.poll(() => text(page)).toContain("sound: Sketch }");
  // One stroke of the pointer is one step.
  const canvas = dev.locator("canvas"), wave = canvas.locator("..");
  await expect(wave.locator("[data-region]").first()).toBeAttached();
  await canvas.scrollIntoViewIfNeeded();
  const box = (await canvas.boundingBox())!, before = await text(page);
  await page.mouse.move(box.x + 20, box.y + 20); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2, box.y + box.height - 30, { steps: 8 }); await page.mouse.move(box.x + box.width - 20, box.y + 20, { steps: 8 });
  expect(await text(page)).toBe(before);
  await page.mouse.up();
  await expect.poll(() => text(page)).toMatch(/state \{\s*wave: \[/);
  const drawn = await canvas.screenshot();
  await page.locator("#undoBtn").click();
  await expect.poll(() => text(page)).toBe(before);
  await expect.poll(async () => (await canvas.screenshot()).equals(drawn)).toBe(false);
  // The keyboard reaches the places of the drawing.
  await wave.locator('[data-region="level"]').focus(); await page.keyboard.press("ArrowUp");
  await expect.poll(() => text(page)).toMatch(/level: /);
});

test("the text of the state is what the screen shows", async ({ page }) => {
  await open(page); await show(page, "Lead");
  const canvas = device(page, "Sketch").locator("canvas"); await expect(page.locator("[data-region]").first()).toBeAttached(); await canvas.scrollIntoViewIfNeeded();
  const first = await canvas.screenshot();
  await source(page).getByText("track Lead { sound: Sketch }").click(); await page.keyboard.press("End"); await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowLeft");
  await page.keyboard.insertText(` { state { wave: [${Array.from({ length: 32 }, (_, i) => (i % 2 ? "0.9" : "-0.9")).join(", ")}] } }`);
  await expect.poll(async () => (await canvas.screenshot()).equals(first)).toBe(false);
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
});

test("files, presets and the page of the screen come back, and a song with files goes to another place", async ({ page, browser }) => {
  await open(page); await show(page, "Lead");
  const dev = device(page, "Sketch");
  await button(dev, "Record").click();
  await expect.poll(async () => (await saved(page)).name).toBe("Sketches.soraoto.zip");
  const zip = (await saved(page)).bytes; expect(zip.includes("Sketches.soraoto.files/take.bin")).toBe(true); expect(zip.length).toBeGreaterThan(192_000);
  await button(dev, "Manage presets").click(); await page.getByRole("menuitem", { name: "Save as my preset" }).click(); await page.locator("dialog.ask input").fill("Warm"); await page.locator("dialog.ask .go").click();
  await expect(dev.locator("select option", { hasText: "Warm" })).toBeAttached();
  await dev.getByRole("tab", { name: "More" }).click(); await expect(dev.getByText("Add a model to read it")).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), button(dev, /^Add a file/).click()]);
  await chooser.setFiles({ name: "m.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(64, 200) });
  await expect(dev.getByText("m.bin")).toBeVisible();
  await expect(page.locator("#syncBtn, .status, footer").last()).toBeVisible(); await expect.poll(() => page.getByText("Saved", { exact: true }).count()).toBeGreaterThan(0);
  await page.reload(); await page.getByRole("dialog").getByText("Sketches", { exact: true }).click(); await expect(page.locator('[data-clip="A/Lead"]')).toBeVisible(); await show(page, "Lead");
  await expect(dev.getByRole("tab", { name: "More" })).toHaveAttribute("aria-selected", "true"); await expect(dev.getByText("m.bin")).toBeVisible();
  await button(dev, "Read").click(); await expect.poll(async () => (await saved(page)).name).toBe("Sketches.soraoto");
  await dev.locator("header select").first().selectOption({ label: "Warm" }); await expect.poll(async () => (await saved(page)).name).toBe("Sketches.soraoto.zip");
  // Another browser knows nothing of the first one.
  const other = await (await browser.newContext({ locale: "en-US" })).newPage();
  await open(other, SKETCH, SONG, { name: "s.zip", bytes: zip }); await show(other, "Lead");
  await expect(device(other, "Sketch").getByRole("tab", { name: "Wave" })).toHaveAttribute("aria-selected", "true"); await expect(other.getByText(/files are missing/)).toHaveCount(0);
  expect((await saved(other)).bytes.length).toBe(zip.length);
  await other.context().close();
});

test("a slow command can be cancelled, and one that never ends costs only the screen", async ({ page }) => {
  await open(page); await show(page, "Lead");
  const dev = device(page, "Sketch");
  await dev.getByRole("tab", { name: "More" }).click();
  await button(dev, "Wait").click(); await expect(dev.getByRole("progressbar")).toBeVisible(); await button(dev, "Cancel").click(); await expect(dev.getByRole("progressbar")).toHaveCount(0);
  await expect(dev.getByText(/cannot be used/)).toHaveCount(0);
  const before = await text(page);
  await button(dev, "Hang").click(); await expect(dev.getByRole("alert")).toContainText("no answer", { timeout: 15_000 });
  // The usual screen has the same settings.
  await dev.getByRole("slider", { name: "Level", exact: true }).press("ArrowUp"); await expect.poll(() => text(page)).toMatch(/level: /); await page.locator("#undoBtn").click(); await expect.poll(() => text(page)).toBe(before);
  await button(dev, "Try again").click();
  await button(dev, "Crash").click(); await expect(dev.getByRole("alert")).toBeVisible();
});

test("a song plays on while its plugin changes, hangs and crashes on the screen", async ({ page }, { project }) => {
  test.skip(project.name === "plugin-webkit" || (project.name === "plugin" && !!process.env.CI), "it cannot be silenced, or has no output for sound");
  await open(page); await show(page, "Lead");
  const dev = device(page, "Sketch"), beat = async () => { const [bar, b] = (await page.locator(".lcd output").first().textContent())!.split(".").map(Number); return bar * 4 + b; };
  const heard = () => expect.poll(() => page.locator(".vu i").evaluateAll((all) => all.some((m) => parseFloat(getComputedStyle(m).getPropertyValue("--l")) > 5)), { timeout: 20_000 }).toBe(true);
  const goesOn = async () => { const at = await beat(); await expect.poll(beat).not.toBe(at); await heard(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing"); };
  await page.locator("#loopBtn").click(); await page.locator("#playBtn").click(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing", { timeout: 40_000 }); await heard();
  // Another state is another instance of the plugin that sounds.
  await button(dev, "Record").click(); await expect.poll(async () => (await saved(page)).name).toBe("Sketches.soraoto.zip"); await goesOn();
  await dev.getByRole("tab", { name: "More" }).click();
  await button(dev, "Hang").click(); await goesOn(); await expect(dev.getByRole("alert")).toContainText("no answer", { timeout: 15_000 }); await goesOn();
  await button(dev, "Try again").click(); await button(dev, "Crash").click(); await expect(dev.getByRole("alert")).toBeVisible(); await goesOn();
  await page.locator(".explorer .end .ic").click(); await page.locator("[data-page=log]").click();
  expect((await page.locator("#debugLog").textContent())!).not.toMatch(/plugin\.fault|play\.failed/);
});

test("a broken screen gives the usual one and the reason", async ({ page }) => {
  await open(page, changed("knob release", "knob releese")); await show(page, "Lead");
  const dev = device(page, "Sketch");
  await expect(dev.getByRole("alert")).toContainText(/main\.soraotoui:\d+:\d+: .*releese/); await expect(dev.getByRole("slider", { name: "Release" })).toBeVisible();
  await dev.getByRole("slider", { name: "Level" }).press("ArrowUp"); await expect.poll(() => text(page)).toMatch(/level: 0\.27/);
});

test("the bundled screens work with the pointer, the keyboard, and a narrow page", async ({ page }) => {
  await open(page); await show(page, "Keys");
  const eq = device(page, "EQ"), delay = device(page, "Delay"), synth = device(page, "SuperSynth");
  const band = eq.getByRole("button", { name: /^Band 3/ });
  await band.scrollIntoViewIfNeeded();
  const b = (await band.locator("circle").boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 20, y - 25, { steps: 5 }); await page.mouse.up();
  await expect.poll(() => text(page)).toMatch(/band3_enabled: true\s+band3_frequency: [\d.]+hz\s+band3_gain: [\d.]+db/);
  await band.press("ArrowDown"); await expect(eq.getByRole("slider", { name: /Q/ })).toBeVisible();
  await button(delay, "Set by note").or(delay.locator(".lk")).first().click(); await expect.poll(() => text(page)).toMatch(/Delay \{ time: 1\/8 \}/);
  const attack = synth.locator('[data-stage="attack"]'); await attack.scrollIntoViewIfNeeded(); const a = (await attack.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await page.mouse.down(); await page.mouse.move(a.x + a.width / 2 + 30, a.y + a.height / 2, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => text(page)).toMatch(/amp_attack: /);
  await synth.getByRole("tab", { name: "Filter" }).press("Enter"); await expect(synth.getByRole("group", { name: "Filter envelope" })).toBeVisible();
  await button(synth, "All settings").click(); expect(await synth.locator(".ks > *").count()).toBeGreaterThan(100);
  await page.setViewportSize({ width: 390, height: 780 }); await button(synth, "All settings").click(); await expect(synth.getByRole("tab", { name: "Filter" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test("a plugin screen speaks Japanese", async ({ browser }) => {
  const page = await (await browser.newContext({ locale: "ja-JP" })).newPage();
  await open(page); await show(page, "Lead");
  await expect(button(device(page, "Sketch"), "録音する")).toBeVisible(); await expect(device(page, "Sketch").getByRole("tab", { name: "波形" })).toBeVisible();
  await page.context().close();
});
