// The built page without playing: what is delivered, editing, exports, languages and the narrow screen.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../..", import.meta.url));
const ready = async (page: Page) => { await page.goto("./"); await expect(page.locator("#status")).toHaveAttribute("data-status", /^status\.(compiled|loadedSongs)$/); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle"); await expect(page.locator("#sampleSelect option")).toHaveCount(22); };
const editor = (page: Page) => page.locator("#editor");
async function write(page: Page, text: string) { await editor(page).click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(text); }

test("every file comes with the headers for shared memory", async ({ request }) => {
  const files = readdirSync(path.join(root, "dist"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(path.join(root, "dist"), path.join(e.parentPath, e.name)));
  expect(files.length).toBeGreaterThan(30);
  expect(files).toEqual(expect.arrayContaining(["licenses.md", "wasm/engine.wasm", "wasm/plugins/dsp/super-synth/plugin.wasm", "songs/index.json"]));
  for (const file of ["", ...files, "no/such/file.js"]) {
    const response = await request.get(file), headers = response.headers();
    expect(response.status(), file).toBe(file.startsWith("no/") ? 404 : 200);
    expect([headers["cross-origin-opener-policy"], headers["cross-origin-embedder-policy"], headers["cross-origin-resource-policy"]], file).toEqual(["same-origin", "require-corp", "same-origin"]);
    if (file.endsWith(".wasm")) expect(headers["content-type"], file).toBe("application/wasm");
  }
});

test("the development server gives the page and the engine, and nothing else of the disk", async ({ page, request }) => {
  const server = await createServer({ root, configFile: path.join(root, "vite.config.ts"), logLevel: "silent", server: { port: 5392 } });
  try {
    await server.listen();
    const { port } = server.httpServer!.address() as { port: number }, at = (file: string) => `http://127.0.0.1:${port}/${file}`;
    for (const file of ["", "src/main.ts", "wasm/engine.wasm", "songs/index.json", `@fs${path.join(root, "../engine/host/sink.ts")}`]) {
      const response = await request.get(at(file));
      expect(response.status(), file).toBe(200);
      expect(response.headers()["cross-origin-embedder-policy"], file).toBe("require-corp");
    }
    for (const file of [`@fs${path.join(root, "../AGENTS.md")}`, "..%2f..%2fAGENTS.md"]) expect((await request.get(at(file))).ok(), file).toBe(false);
    await page.goto(at(""));
    await expect(page.locator("#sampleSelect option")).toHaveCount(22);
    await expect(page.locator("[data-track]")).toHaveCount(3);
  } finally { await server.close(); }
});

test("a visit shows the first song, and the next one the kept text", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (m.type() === "error" || m.type() === "warning") problems.push(m.text()); });
  await ready(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await expect(page.locator("[data-track]")).toHaveCount(3);
  await expect(page.locator("#tempo")).toHaveText("124");
  await expect(page.locator("#playBtn")).toBeEnabled();
  await expect(page.locator("#stopBtn")).toBeDisabled();
  await expect(page.locator("#errors")).toHaveAttribute("data-count", "0");
  await write(page, 'title: "Mine"\ntempo: 90\ntrack A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4:4 | } }');
  await expect(page.locator("#status")).toHaveAttribute("data-status", "status.edited");
  await page.locator("#compileBtn").click();
  await expect(page.locator("#tempo")).toHaveText("90");
  await page.reload();
  await expect(page.locator("#tempo")).toHaveText("90");
  await expect(editor(page)).toContainText('title: "Mine"');
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([["soraotoDSL.source"], []]);
  expect(problems).toEqual([]);
});

test("the editor: Tab, undo, search, colors and mistakes", async ({ page }) => {
  await ready(page);
  await write(page, "track A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4 zz d4 e4 | } }");
  await page.keyboard.press("Tab");
  await expect(editor(page).locator(".cm-line").nth(1)).toHaveText(/\} {2}$/);
  await page.keyboard.press("ControlOrMeta+z");
  await page.locator("#compileBtn").click();
  await expect(page.locator("#errors")).toContainText("ERROR 2:");
  await expect(page.locator(".cm-lintRange-error").first()).toBeVisible();
  await expect(page.locator(".cm-lint-marker-error")).toHaveCount(1);
  const color = (text: string) => editor(page).locator("span", { hasText: new RegExp(`^${text}$`) }).first().evaluate((e) => getComputedStyle(e).color);
  expect(new Set([await color("track"), await color("c4"), await color("sound")]).size).toBe(3);
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator(".cm-search")).toBeVisible();
  await page.keyboard.press("Escape");
  // Loading a song begins a new history: undo does not bring the old text back.
  await page.locator("#sampleSelect").selectOption("jazz-blue-lantern");
  await page.locator("#loadSampleBtn").click();
  await expect(page.locator("#status")).toHaveAttribute("data-status", "status.loaded");
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor(page)).toContainText("Blue Lantern");
});

test("every published song loads without a mistake", async ({ page }) => {
  await ready(page);
  for (const id of await page.locator("#sampleSelect option").evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))) {
    await page.locator("#sampleSelect").selectOption(id);
    await page.locator("#loadSampleBtn").click();
    await expect(page.locator("#status")).toHaveAttribute("data-status", "status.loaded");
    await expect(page.locator("#errors")).toHaveAttribute("data-count", "0");
  }
});

test("exports", async ({ page }) => {
  await ready(page);
  await write(page, 'title: "Short"\ntempo: 240\ntrack A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4:4 | } }');
  const saved = async (button: string) => { const [download] = await Promise.all([page.waitForEvent("download"), page.locator(button).click()]); return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }; };
  const midi = await saved("#exportMidiBtn"), wav = await saved("#renderWavBtn");
  expect([midi.name, midi.bytes.toString("latin1", 0, 4)]).toEqual(["Short.mid", "MThd"]);
  expect([wav.name, wav.bytes.toString("latin1", 0, 4)]).toEqual(["Short-Main.wav", "RIFF"]);
  let peak = 0;
  for (let at = 44; at + 3 <= wav.bytes.length; at += 3) peak = Math.max(peak, Math.abs(wav.bytes.readIntLE(at, 3)));
  expect(peak / 2 ** 23).toBeGreaterThan(0.01);
  await expect(page.locator("#status")).toHaveAttribute("data-status", "status.rendered");
});

test("Japanese and English", async ({ page }) => {
  await ready(page);
  await expect(page.locator("#playBtn")).toHaveText("▶ Play");
  await page.locator("#languageSelect").selectOption("ja");
  await expect(page.locator("#playBtn")).toHaveText("▶ 再生");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await page.reload();
  await expect(page.locator("#stopBtn")).toHaveText("■ 停止");
});

test("without shared memory the page says why, and still compiles", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(globalThis, "crossOriginIsolated", { value: false }); });
  await page.goto("./");
  await expect(page.locator("#errors")).toContainText("This page cannot play");
  await expect(page.locator("#playBtn")).toBeDisabled();
  await expect(page.locator("#renderWavBtn")).toBeDisabled();
  await expect(page.locator("#exportMidiBtn")).toBeEnabled();
  await expect(page.locator("[data-track]")).toHaveCount(3);
});

test("the debug log", async ({ page }) => {
  await ready(page);
  await page.locator("#debugToggleBtn").click();
  await page.locator("#loadSampleBtn").click();
  await expect(page.locator("#debugLog")).toContainText("load.request");
  await page.locator("#debugClearBtn").click();
  await expect(page.locator("#debugLog")).toBeEmpty();
});

test("a wide screen shows the editor beside the whole timeline", async ({ page }) => {
  await ready(page);
  await page.locator("#loadSampleBtn").click();
  await expect(page.locator("#status")).toHaveAttribute("data-status", "status.loaded");
  const [canvas, frame, source] = await Promise.all(["#timeline", "#timelineWrap", ".source-editor"].map(async (s) => (await page.locator(s).boundingBox())!));
  expect(canvas.y + canvas.height).toBeLessThanOrEqual(frame.y + frame.height);
  expect(source.x + source.width).toBeLessThanOrEqual(frame.x);
  expect(await page.locator("#tracks").evaluate((e) => { const box = e.parentElement!; box.scrollTop = 1e6; return box.scrollTop > 0; }), "the mixer scrolls").toBe(true);
});

for (const [width, height] of [[375, 812], [320, 568]]) test(`a narrow screen, ${width} × ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await ready(page);
  const shown = async () => Object.fromEntries(await Promise.all(["#timeline", "#editor", "#exportMidiBtn"].map(async (s) => [s, await page.locator(s).isVisible()])));
  const box = async (s: string) => (await page.locator(s).boundingBox())!;
  const still = () => page.evaluate(() => [document.documentElement, document.body].every((e) => e.scrollWidth <= innerWidth && e.scrollHeight <= innerHeight));
  expect(await shown()).toEqual({ "#timeline": true, "#editor": false, "#exportMidiBtn": false });
  for (const [view, visible] of [["source", "#editor"], ["tools", "#exportMidiBtn"], ["mixer", "#timeline"]]) {
    await page.locator(`[data-mobile-view=${view}]`).click();
    for (const [s, is] of Object.entries(await shown())) expect(is, `${s} in ${view}`).toBe(s === visible);
    // The page itself never scrolls, and what is always needed stays in place.
    expect(await still(), view).toBe(true);
    for (const s of ["#sampleSelect", "#compileBtn", "#tempo", "#playBtn", "#stopBtn"]) await expect(page.locator(s), `${s} in ${view}`).toBeInViewport({ ratio: 1 });
    const play = await box("#playBtn");
    expect(play.height).toBeGreaterThanOrEqual(52);
    expect(play.y + play.height).toBeGreaterThan(height - 30);
  }
  // iOS zooms into fields with smaller letters.
  for (const s of ["#sampleSelect", "#editor"]) expect(await page.locator(s).evaluate((e) => parseFloat(getComputedStyle(e).fontSize)), s).toBeGreaterThanOrEqual(16);
  await page.locator("#loadSampleBtn").click();
  await expect(page.locator("#status")).toHaveAttribute("data-status", "status.loaded");
  const scrolls = (s: string) => page.locator(s).evaluate((e) => { e.scrollTop = 1e6; return e.scrollTop > 0; });
  expect(await scrolls("main"), "the mixer scrolls").toBe(true);
  await page.locator("[data-mobile-view=source]").click();
  expect([await scrolls("main"), await scrolls(".cm-scroller")], "the editor scrolls, and nothing around it").toEqual([false, true]);
  // The last row and the last line are above the fixed buttons.
  expect((await box(".source-editor")).y + (await box(".source-editor")).height).toBeLessThanOrEqual((await box("#playBtn")).y);
});
