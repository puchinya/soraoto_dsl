// The built page without playing: what is delivered, editing, exports, languages and the narrow screen.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { createServer } from "vite";
import { complains } from "./complaints.ts";
import { openOffline } from "./offline.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const opened = async (page: Page, id = "jazz-blue-lantern") => { await page.goto("./"); await page.locator(`#samples [data-sample=${id}]`).click(); await expect(page.locator("[data-clip]").first()).toBeVisible(); };
const page0 = (page: Page, name: string) => page.locator(`[data-page=${name}]`).click();
const editor = (page: Page) => page.locator(".cm-content");
async function write(page: Page, text: string) { await editor(page).click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(text); }
const SHORT = 'title: "Short"\ntempo: 240\ntrack A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4:4 | } }';

test("every file comes with the headers for shared memory", async ({ request }) => {
  const files = readdirSync(path.join(root, "dist"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(path.join(root, "dist"), path.join(e.parentPath, e.name)));
  expect(files.length).toBeGreaterThan(30);
  expect(files).toEqual(expect.arrayContaining(["licenses/ja/index.html", "privacy/en/index.html", "wasm/engine.wasm", "wasm/plugins/dsp/super-synth/plugin.soraotoplug", "songs/index.json"]));
  for (const file of ["", ...files, "no/such/file.js"]) {
    const response = await request.get(file), headers = response.headers();
    expect(response.status(), file).toBe(file.startsWith("no/") ? 404 : 200);
    expect([headers["cross-origin-opener-policy"], headers["cross-origin-embedder-policy"], headers["cross-origin-resource-policy"]], file).toEqual(file === "signin.html" ? [undefined, undefined, undefined] : ["same-origin", "require-corp", "same-origin"]);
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
    await expect(page.locator("#samples [data-sample]")).toHaveCount(22);
  } finally { await server.close(); }
});

test("the welcome screen, a sample that becomes a song, and the next visit", async ({ page }) => {
  const problems: string[] = [], asked = new Set<string>();
  // WebKit reports each file that the old page was still reading when it goes. In the page that stays it is a mistake.
  let leaving = false;
  page.on("pageerror", (e) => { if (!leaving || !e.message.endsWith("due to access control checks.")) problems.push(e.message); }); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); }); page.on("request", (r) => asked.add(new URL(r.url()).origin));
  await opened(page);
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
  await expect(page.locator("#tempo")).toHaveValue("124");
  await expect(page.locator("#playBtn")).toBeEnabled();
  await expect(page.locator("#problemsBtn")).toHaveText("No errors");
  await expect(page.locator("[data-song]")).toHaveCount(0);
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await expect(page.locator("[data-song]")).toHaveCount(1);
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  leaving = true; await page.reload(); leaving = false;
  await page.locator(".card", { hasText: "Blue Lantern" }).first().click();
  await expect(page.locator("#tempo")).toHaveValue("90");
  // Nothing goes to another place, and only the language is kept outside the database.
  expect([...asked]).toEqual([new URL(page.url()).origin]);
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([[], []]);
  expect(problems).toEqual([]);
});

test("a second tab never overwrites the first", async ({ page, context }) => {
  await page.goto("./"); await page.locator("#newSong").click();
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  const other = await context.newPage();
  await other.goto("./"); await other.locator(".card", { hasText: "Untitled" }).first().click();
  for (const [p, bpm] of [[page, "91"], [other, "92"]] as const) await p.locator("#tempo").fill(bpm);
  // Both at once, before one tab hears of the other.
  await Promise.all([page.keyboard.press("Enter"), other.keyboard.press("Enter")]);
  await expect(page.locator("[data-song]")).toHaveCount(2);
  await expect(other.locator("[data-song]")).toHaveCount(2);
});

test("the editor: Tab, search, colors and mistakes", async ({ page }) => {
  await opened(page);
  await write(page, "track A { sound: SuperSynth.ep_keys }\nsection X 1 { A { c4 zz d4 e4 | } }");
  await page.keyboard.press("Tab");
  await expect(editor(page).locator(".cm-line").nth(1)).toHaveText(/\} {2}$/);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator("#problemsBtn")).toHaveText(/Errors: \d/);
  await expect(page.locator(".cm-lintRange-error").first()).toBeVisible();
  await expect(page.locator(".cm-lint-marker-error")).toHaveCount(1);
  const color = (text: string) => editor(page).locator("span", { hasText: new RegExp(`^${text}$`) }).first().evaluate((e) => getComputedStyle(e).color);
  expect(new Set([await color("track"), await color("c4"), await color("sound")]).size).toBe(3);
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator(".cm-search")).toBeVisible();
});

test("every published song opens without a mistake", async ({ page }) => {
  await opened(page);
  for (const id of await page.locator(".explorer [data-sample]").evaluateAll((all) => all.map((o) => (o as HTMLElement).dataset.sample!))) {
    await page.locator(`.explorer [data-sample=${id}]`).click();
    await expect(page.locator(`.explorer [data-sample=${id}]`)).toHaveAttribute("aria-current", "true");
    await expect(page.locator("#problemsBtn")).toHaveText("No errors");
  }
});

test("the display above the song keeps its width, whatever it shows", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await opened(page);
  const song = (tempo: string, meter: string, key: string, name: string) => `title: "T"\ntempo: ${tempo}\nmeter: ${meter}\nkey: ${key}\ntrack A { sound: SuperSynth }\nsection ${name} 1 { A { c4 | } }\narrangement { ${name} }\n`;
  const cells = () => page.locator(".lcd > *").evaluateAll((all) => all.map((e) => { const { x, width } = e.getBoundingClientRect(); return [Math.round(x), Math.round(width)]; }));
  await write(page, song("90", "4/4", "C.major", "A"));
  await expect(page.locator("#tempo")).toHaveValue("90"); await expect(page.locator("#meter")).toHaveValue("4/4");
  const short = await cells();
  await write(page, song("102.5", "12/8", "C.mixolydian", "TheLastChorusOfTheSong"));
  await expect(page.locator("#tempo")).toHaveValue("102.5"); await expect(page.locator("#meter")).toHaveValue("12/8"); await expect(page.locator("#key")).toHaveValue("C.mixolydian");
  expect(await cells()).toEqual(short);
  await page.locator("#loopBtn").click(); await expect(page.locator("#loopBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await cells()).toEqual(short); await expect(page.locator("#pluginsBtn")).toBeInViewport({ ratio: 1 });
});

test("the display changes the place, the tempo, the meter and the key", async ({ page }) => {
  await opened(page);
  const song = `title: "T"\ntempo: 90\nmeter: 4/4\ntrack A { sound: SuperSynth }\nsection X 4 { A { _ | _ | _ | _ | } }\nsection Y 2 { tempo: 70  A { _ | _ | } }\narrangement { X  Y }\n`;
  await write(page, song); await expect(page.locator("#tempo")).toHaveValue("90");
  const at = async () => `${await page.locator("#bar").inputValue()}.${await page.locator("#beat").inputValue()}`, now = page.locator(".chip[aria-current=step]"), drag = async (id: string, up: number, right = 0) => { const b = (await page.locator(id).boundingBox())!, x = b.x + b.width / 2, y = b.y + b.height / 2; await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + right, y - up, { steps: 5 }); await page.mouse.up(); };
  await page.locator("#stopBtn").click(); expect(await at()).toBe("1.1"); await expect(now).toHaveText("X");
  // By one bar, first to the start of the one it is in, and not out of the song.
  await page.locator("#onBtn").click(); expect(await at()).toBe("2.1");
  await drag("#beat", 16); expect(await at()).toBe("2.3");
  await page.locator("#backBtn").click(); expect(await at()).toBe("2.1");
  await page.locator("#backBtn").click(); await page.locator("#backBtn").click(); expect(await at()).toBe("1.1");
  await page.locator("#bar").click(); await page.keyboard.type("99"); await page.keyboard.press("Enter"); expect(await at()).toBe("6.1");
  await page.locator("#onBtn").click(); expect(await at()).toBe("6.1");
  // The tempo of a section stays its own. One drag is one step back.
  await expect(now).toHaveText("Y"); await expect(page.locator("#tempo")).toHaveValue("70");
  await drag("#tempo", 0, 30); await expect(editor(page)).toContainText("section Y 2 { tempo: 80"); await expect(editor(page)).toContainText("tempo: 90");
  await page.locator("#undoBtn").click(); await expect(page.locator("#tempo")).toHaveValue("70");
  await drag("#bar", 16); await drag("#bar", -200); expect(await at()).toBe("1.1"); await expect(page.locator("#tempo")).toHaveValue("90");
  await page.locator("#tempo").focus(); await page.keyboard.press("ArrowUp"); await expect(editor(page)).toContainText("tempo: 91"); await page.keyboard.press("Escape");
  // The meters and keys are in groups, and any other meter can be entered.
  expect(await page.locator("#meter").evaluate((e) => [...e.children].map((c) => (c.tagName === "HR" ? "-" : c.textContent)))).toEqual(["3/4", "4/4", "5/4", "6/8", "7/8", "12/8", "-", "2/2", "-", "Custom…"]);
  await page.locator("#meter").selectOption("3/4"); await expect(editor(page)).toContainText("meter: 3/4");
  await page.locator("#meter").selectOption("custom"); await page.getByLabel("Beats in a bar").fill("0"); await page.keyboard.press("Enter"); await expect(page.locator("dialog.ask")).toBeVisible();
  await page.getByLabel("Beats in a bar").fill("11"); await page.getByLabel("Length of a beat").selectOption("8"); await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("meter: 11/8"); await expect(page.locator("#meter")).toHaveValue("11/8");
  expect(await page.locator("#key").evaluate((e) => [...e.children].map((c) => (c.tagName === "HR" ? "-" : (c as HTMLOptionElement).value)).join(" "))).toMatch(/^ - C#\.major .* Cb\.major - A#\.minor .* Ab\.minor$/);
  await page.locator("#key").selectOption("A.minor"); await expect(editor(page)).toContainText("key: A.minor");
  await page.locator("#key").selectOption(""); await expect(editor(page)).not.toContainText("key:");
});

test("the editors close, and stay closed on the next visit", async ({ page }) => {
  await opened(page); await write(page, SHORT); await expect(page.locator('[data-clip="X/A"]')).toBeVisible();
  await expect(page.locator(".dock")).toBeVisible(); const grid = page.locator(".grid"), low = (await grid.boundingBox())!.height;
  await page.locator("#dockClose").click();
  await expect(page.locator(".dock")).toHaveCount(0); await expect(page.locator("#dockBtn")).toBeFocused(); await expect(page.locator("#dockBtn")).toHaveAttribute("aria-pressed", "false");
  expect((await grid.boundingBox())!.height).toBeGreaterThan(low * 1.5);
  // A click into the source does not bring them back, what needs them does.
  await editor(page).locator(".cm-line").nth(3).click(); await expect(page.locator(".dock")).toHaveCount(0);
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept"); await page.reload(); await page.locator(".card", { hasText: "Short" }).first().click(); await expect(page.locator("[data-clip]").first()).toBeVisible(); await expect(page.locator(".dock")).toHaveCount(0);
  await page.locator("[data-clip]").first().click(); await expect(page.locator(".dock")).toBeVisible();
  await page.locator("#dockBtn").click(); await expect(page.locator(".dock")).toHaveCount(0);
});

for (const [width, height] of [[844, 390], [667, 375], [390, 844], [320, 568]]) test(`a phone, ${width} × ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await opened(page);
  const box = async (s: string) => (await page.locator(s).boundingBox())!, inside = async (s: string) => { const b = await box(s); expect(b.x, s).toBeGreaterThanOrEqual(0); expect(b.x + b.width, s).toBeLessThanOrEqual(width + 1); expect(b.y + b.height, s).toBeLessThanOrEqual(height + 1); };
  await expect(page.locator(".dock")).toHaveCount(0);
  for (const s of ["#playBtn", "#stopBtn", "#bar", "#tempo", "#meter", "#key", "#dockBtn", "#status"]) await inside(s);
  expect((await box(".grid")).height).toBeGreaterThan(height * 0.4);
  // The editors cover the table, and the song can still be played.
  await page.locator("[data-clip]").first().click(); await expect(page.locator(".dock")).toBeVisible();
  const dock = await box(".dock"), work = await box(".work"); expect([dock.y, dock.height]).toEqual([work.y, work.height]);
  await inside("#dockClose"); await page.locator("#playBtn").click({ trial: true });
  expect(await page.locator(".order").evaluate((e) => e.matches("[inert]"))).toBe(true);
  await page.locator("#dockClose").click(); await expect(page.locator(".dock")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 }); await expect(page.locator(".dock")).toBeVisible();
  await page.setViewportSize({ width, height }); await expect(page.locator(".dock")).toBeVisible();
});

test("the full screen is there for fingers, also when the device does not turn", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium plays a phone here");
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, locale: "en-US" });
  try {
    const page = await context.newPage(); await page.addInitScript(() => { (screen.orientation as any).lock = (to: string) => { (window as any).turned = to; return Promise.reject(new DOMException("no", "NotSupportedError")); }; });
    await opened(page); const button = page.locator("#fullBtn"), full = () => page.evaluate(() => !!document.fullscreenElement);
    await expect(button).toHaveAccessibleName("Full screen"); await button.tap(); await expect.poll(full).toBe(true);
    await expect(button).toHaveAccessibleName("Leave full screen"); expect(await page.evaluate(() => (window as any).turned)).toBe("landscape");
    await button.tap(); await expect.poll(full).toBe(false);
    // A phone without it has no button.
    await page.addInitScript(() => Object.defineProperty(document, "fullscreenEnabled", { value: undefined })); await page.reload(); await expect(page.locator("#playBtn")).toBeVisible(); await expect(button).toHaveCount(0);
  } finally { await context.close(); }
});

test("exports", async ({ page }) => {
  await opened(page);
  await write(page, SHORT);
  await expect(page.locator("#tempo")).toHaveValue("240");
  const saved = async (name: RegExp) => { await page.getByRole("button", { name: "Save and export" }).click(); const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name }).click()]); return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }; };
  const midi = await saved(/^Export MIDI$/), wav = await saved(/WAV/), text = await saved(/^Save to a file/);
  expect([midi.name, midi.bytes.toString("latin1", 0, 4)]).toEqual(["Short.mid", "MThd"]);
  expect([wav.name, wav.bytes.toString("latin1", 0, 4)]).toEqual(["Short-Main.wav", "RIFF"]);
  expect([text.name, text.bytes.toString()]).toEqual(["Short.soraoto", SHORT]);
  let peak = 0;
  for (let at = 44; at + 3 <= wav.bytes.length; at += 3) peak = Math.max(peak, Math.abs(wav.bytes.readIntLE(at, 3)));
  expect(peak / 2 ** 23).toBeGreaterThan(0.01);
});

test("a file comes in as a song", async ({ page }) => {
  await page.goto("./");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "short.soraoto", mimeType: "text/plain", buffer: Buffer.from(SHORT) });
  await expect(page.locator("#tempo")).toHaveValue("240");
  await expect(page.locator("[data-song]")).toContainText("Short");
});

test("Japanese and English, and settings that stay", async ({ page }) => {
  await opened(page);
  await expect(page.locator("#playBtn")).toHaveAttribute("aria-label", "Play");
  await page.keyboard.press("ControlOrMeta+,");
  await page0(page, "start");
  await page.getByRole("combobox", { name: "Language" }).selectOption("ja");
  await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  await page0(page, "display");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("combobox", { name: "配色" }).selectOption("light");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page0(page, "audio");
  await page.getByRole("combobox", { name: "最大音量" }).selectOption("-6");
  await page.getByRole("combobox", { name: "音の遅れ" }).selectOption("playback");
  await page0(page, "editing");
  await page.getByRole("switch", { name: "音符の詳細を出す" }).uncheck();
  await page.keyboard.press("Escape");
  await expect(page.locator("#playBtn")).toHaveAttribute("aria-label", "再生");
  // What was just changed is still being written.
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator("#newSong")).toContainText("新しい曲");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("#samples [data-sample=jazz-blue-lantern]").click();
  await page.locator('[data-clip="Head/Lead"]').click();
  await expect(page.locator(".inspector")).toHaveCount(0);
});

test("earlier versions, copies and the trash", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click();
  const more = async (what: string | RegExp) => { await page.locator("[data-song] .sm").first().click(); await page.getByRole("menuitem", { name: what }).click(); };
  await more(/^Keep a named/); await page.locator("dialog.ask input").fill("First"); await page.keyboard.press("Enter");
  await page.locator("#tempo").fill("150"); await page.keyboard.press("Enter");
  await more(/history/);
  await expect(page.locator("dialog.history")).toContainText("First");
  await page.locator("dialog.history .item button", { hasText: "First" }).click();
  await page.getByRole("button", { name: "Go back to this" }).click();
  await expect(page.locator("#tempo")).toHaveValue("120");
  await more("Duplicate");
  await expect(page.locator("[data-song]")).toHaveCount(2);
  await more(/trash/);
  await expect(page.locator("[data-song]")).toHaveCount(1);
  await page.locator(".bin summary").click(); await page.locator(".bin .item button").click(); await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(page.locator("[data-song]")).toHaveCount(2);
});

test("where nothing can play the page says why, and still edits", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(globalThis, "isSecureContext", { value: false }); });
  await opened(page);
  await expect(page.locator("#status")).toContainText("This page cannot play");
  await expect(page.locator("#playBtn")).toBeDisabled();
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("tempo: 90");
});

test("without a database the page says so, and works", async ({ page }) => {
  await page.addInitScript(() => { Object.defineProperty(globalThis, "indexedDB", { value: { open() { throw new Error("no"); } } }); });
  await page.goto("./");
  await expect(page.getByRole("alert").first()).toContainText("cannot keep songs");
  await page.locator("#newSong").click();
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("tempo: 90");
});

test("the log", async ({ page }) => {
  await opened(page);
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.locator(".explorer .end .ic").click(); await page0(page, "log");
  await expect(page.locator("#debugLog")).toContainText('"edit"');
  await page.getByRole("button", { name: "Clear" }).click();
  await expect(page.locator("#debugLog")).toBeEmpty();
});

test("the borders of the areas, and what stays visible", async ({ page }) => {
  await opened(page);
  const box = async (s: string) => (await page.locator(s).boundingBox())!, code = page.locator(".split.upright");
  const before = await box(".source-pane");
  await code.focus(); await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowRight");
  await expect.poll(async () => Math.round((await box(".source-pane")).width - before.width)).toBe(40);
  const at = await box(".split.upright");
  await page.mouse.move(at.x + 3, at.y + 300); await page.mouse.down(); await page.mouse.move(at.x + 203, at.y + 300, { steps: 4 }); await page.mouse.up();
  await expect.poll(async () => Math.round((await box(".source-pane")).width - before.width)).toBeGreaterThan(200);
  expect(await page.evaluate(() => [document.documentElement, document.body].every((e) => e.scrollWidth <= innerWidth && e.scrollHeight <= innerHeight))).toBe(true);
  // The names of the tracks and the sections stay while the table scrolls.
  const corner = await box(".grid .corner");
  await page.locator(".grid").evaluate((e) => { e.scrollTop = 200; e.scrollLeft = 300; });
  expect(await box(".grid .corner")).toEqual(corner);
});

test("the icons at both ends stay at every width", async ({ page }) => {
  await opened(page);
  for (const width of [1440, 1200, 1151, 1100, 1091, 1000, 901, 900, 720, 600, 400]) {
    await page.setViewportSize({ width, height: 800 });
    const box = (await page.locator("#pluginsBtn").boundingBox())!;
    expect(width - box.x - box.width, `${width}`).toBeGreaterThanOrEqual(0);
    expect(width - box.x - box.width, `${width}`).toBeLessThan(20);
    await expect(page.locator("#sourceBtn"), `${width}`).toBeInViewport({ ratio: 1 });
    expect(await page.locator(".top").evaluate((e) => e.scrollWidth - e.clientWidth), `${width}`).toBe(0);
  }
});

for (const [width, height] of [[375, 812], [320, 568]]) test(`a narrow screen, ${width} × ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height });
  await opened(page);
  const parts = { work: ".work", source: ".source-pane", plugins: ".browser" };
  for (const area of ["source", "plugins", "work"] as const) {
    // The icons are where a wide screen has them. The same one leads back.
    if (area === "work") await page.locator("#pluginsBtn").click(); else await page.locator(`#${area}Btn`).click();
    for (const name of ["source", "plugins"]) await expect(page.locator(`#${name}Btn`)).toHaveAttribute("aria-pressed", String(name === area));
    const left = (await page.locator("#sourceBtn").boundingBox())!, right = (await page.locator("#pluginsBtn").boundingBox())!;
    expect([left.x < 60, left.y < 20, right.x + right.width > width - 20, right.y < 20], area).toEqual([true, true, true, true]);
    for (const [name, s] of Object.entries(parts)) await expect(page.locator(s).first(), `${name} in ${area}`).toBeVisible({ visible: name === area });
    // The page itself never scrolls, and what is always needed stays in place.
    expect(await page.evaluate(() => [document.documentElement, document.body].every((e) => e.scrollWidth <= innerWidth && e.scrollHeight <= innerHeight)), area).toBe(true);
    for (const s of ["#tempo", "#playBtn", "#stopBtn", "#undoBtn"]) await expect(page.locator(s), `${s} in ${area}`).toBeInViewport({ ratio: 1 });
  }
  await page.locator("#sourceBtn").click();
  expect(await page.locator(".cm-scroller").evaluate((e) => { e.scrollTop = 1e6; return e.scrollTop > 0; })).toBe(true);
});

test("the pages about licenses, terms and privacy", async ({ page, context }) => {
  await page.goto("./");
  await expect(page.locator(".welcome .links a")).toHaveText(["License", "Third-party licenses", "Terms of Service", "Privacy Policy", "Source code (GitHub)"]);
  await page.locator("#newSong").click(); await page.locator(".explorer .end .ic").click(); await page0(page, "app");
  for (const [name, title] of [["License", "License"], ["Third-party licenses", "Third-party licenses"], ["Terms of Service", "Terms of Service"], ["Privacy Policy", "Privacy Policy"]]) {
    const opening = context.waitForEvent("page");
    await page.locator(".settings .links").getByRole("link", { name, exact: true }).click();
    const tab = await opening;
    await expect(tab.locator("h1")).toHaveText(title);
    await tab.getByRole("link", { name: "日本語" }).click();
    await expect(tab.locator("html")).toHaveAttribute("lang", "ja");
    await expect.poll(() => tab.locator("header img").evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await tab.close();
  }
  // Everything of others that the app has is named with its license.
  await page.goto("third-party-licenses/");
  await expect(page).toHaveURL(/\/en\/$/);
  const { dependencies } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const names = await page.locator("h3").allTextContents();
  for (const name of [...Object.keys(dependencies).filter((n) => n !== "vue"), "@vue/runtime-dom", "Rust standard library"]) expect(names.some((n) => n.startsWith(`${name} `)), name).toBe(true);
  expect(await page.locator("pre").count()).toBe(names.length);
  await expect(page.locator("article")).toContainText("Salamander Grand Piano V3, Alexander Holm, FreePats");
});

test.describe("as an app", () => {
  test("it can be installed", async ({ page, request }) => {
    await page.goto("./");
    const manifest = await (await request.get((await page.locator("link[rel=manifest]").getAttribute("href"))!)).json();
    expect([manifest.display, manifest.start_url]).toEqual(["standalone", "./"]);
    for (const { src, sizes } of [...manifest.icons, { src: await page.locator("link[rel=apple-touch-icon]").getAttribute("href"), sizes: "180x180" }]) {
      const size = await page.evaluate(async (url) => { const image = new Image(); image.src = url; await image.decode(); return `${image.naturalWidth}x${image.naturalHeight}`; }, src);
      expect(size, src).toBe(sizes);
    }
  });

  test("it opens a published song and edits it without a network", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Playwright takes the network from a service worker only in Chromium.");
    await openOffline(page);
    await page.locator("#samples [data-sample=jazz-blue-lantern]").click();
    await expect(page.locator("[data-clip]").first()).toBeVisible();
    await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
    await expect(editor(page)).toContainText("tempo: 90");
    // Signing in is left to the browser, which has no network.
    expect(await page.evaluate(() => fetch("signin.html").then(() => "answered", () => "no network"))).toBe("no network");
  });
});
