// The built page without playing: what is delivered, editing, exports, languages and the narrow screen.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type Page, expect, test } from "@playwright/test";
import { covers } from "./covers.ts";
import { Codec, Decoder } from "soraoto-wasm-codecs";
import { createServer } from "vite";
import { filesIn } from "../../../engine/ui/archive.ts";
import { complains } from "./complaints.ts";
import { showSource } from "./start.ts";
import { downloaded, exportButton, exported, openExport } from "./export.ts";
import { openOffline } from "./offline.ts";

const root = fileURLToPath(new URL("../..", import.meta.url));
const opened = async (page: Page, id = "jazz-blue-lantern") => { await page.goto("./"); await page.locator(`#samples [data-sample=${id}]`).click(); await showSource(page); await expect(page.locator("[data-clip]").first()).toBeVisible(); };
/** What this device remembers on its disk. The screen changes before it is written, and a page that goes away in between loses it. */
const remembered = (page: Page, name: string) => page.evaluate((name) => new Promise<unknown>((done, failed) => {
  const opened = indexedDB.open("soraoto");
  opened.onerror = () => failed(opened.error);
  opened.onsuccess = () => { const row = opened.result.transaction("settings").objectStore("settings").get("device"); row.onerror = () => failed(row.error); row.onsuccess = () => { opened.result.close(); done(row.result?.values[name]); }; };
}), name);
const page0 = (page: Page, name: string) => page.locator(`[data-page=${name}]`).click();
const editor = (page: Page) => page.locator(".cm-content");
async function write(page: Page, text: string) { await editor(page).click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(text); }
const SHORT = 'title: "Short"\ntempo: 240\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 1 { A { c4:4 | } }';

test("every file comes with the headers for shared memory", async ({ request }) => {
  const files = readdirSync(path.join(root, "dist"), { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.relative(path.join(root, "dist"), path.join(e.parentPath, e.name)));
  expect(files.length).toBeGreaterThan(30);
  expect(files).toEqual(expect.arrayContaining(["licenses/ja/index.html", "privacy/en/index.html", "wasm/engine.wasm", "wasm/plugins/dsp/soraoto-synth/plugin.soraotoplug", "songs/index.json"]));
  for (const file of ["", ...files, "no/such/file.js"]) {
    const response = await request.get(file), headers = response.headers();
    expect(response.status(), file).toBe(file.startsWith("no/") ? 404 : 200);
    expect([headers["cross-origin-opener-policy"], headers["cross-origin-embedder-policy"], headers["cross-origin-resource-policy"]], file).toEqual(["signin.html", "pick.html"].includes(file) ? [undefined, undefined, undefined] : ["same-origin", "require-corp", "same-origin"]);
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
  await expect(page.locator(".welcome")).toContainText("Soraoto is still in development, so how it works may change without notice.");
  await page.locator(".card", { hasText: "Blue Lantern" }).first().click();
  await expect(page.locator("#tempo")).toHaveValue("90");
  // Nothing goes to another place, and only the language and the mark of the database are kept outside the database.
  expect([...asked]).toEqual([new URL(page.url()).origin]);
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)])).toEqual([["soraoto.storage"], []]);
  expect(problems).toEqual([]);
});

test("after an update the welcome screen comes once, and says why", async ({ page, context }) => {
  const { version } = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  await page.goto("./");
  await expect(page.locator("#welcomeVersion")).toHaveText(version); await expect(page.locator("#latest b")).toHaveText(version);
  await expect(page.locator("#updated")).toHaveCount(0);
  await expect(page.locator("#introduction")).toHaveAttribute("href", "https://www.soraoto.app/en/");
  const opening = context.waitForEvent("page");
  await page.getByRole("link", { name: "Past updates" }).click();
  const past = await opening;
  await expect(past).toHaveURL(/\/changelog\/en\/$/); await expect(past.locator("h2").first()).toContainText(version); expect(await past.locator("h2").count()).toBeGreaterThan(1);
  await past.close();
  await page.locator(".welcome .next input").check();
  // The screen goes only after the song is kept as the last one. `kept` comes before that.
  await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0);
  // Undefined is what 0.1.0 left.
  for (const before of ["0.0.1", undefined]) {
    // Away from the app, which would write over this what it remembers.
    await page.goto("changelog/en/");
    await page.evaluate((v) => new Promise<void>((done, failed) => {
      const opened = indexedDB.open("soraoto");
      opened.onerror = () => failed(opened.error);
      opened.onsuccess = () => { const change = opened.result.transaction("settings", "readwrite"), rows = change.objectStore("settings"), row = rows.get("device"); row.onsuccess = () => rows.put({ ...row.result, values: { ...row.result.values, version: v } }); change.oncomplete = () => { opened.result.close(); done(); }; };
    }), before);
    await page.goto("./");
    await expect(page.locator("#updated")).toContainText(`The latest version, ${version}, has been released. You chose to open the last song`);
    await page.locator(".welcome").getByRole("button", { name: "Close" }).click();
    await expect(page.locator(".welcome")).toHaveCount(0); await expect(page.locator("#tempo")).toBeVisible();
    await page.locator(".explorer .home").click(); await expect(page.locator(".welcome")).toBeVisible(); await expect(page.locator("#updated")).toHaveCount(0);
    await page.reload(); await expect(page.locator("#tempo")).toBeVisible(); await expect(page.locator(".welcome")).toHaveCount(0);
  }
});

test("a second tab never overwrites the first", async ({ page, context }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page);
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
  await write(page, "track A { sound: SoraotoSynth.ep_keys }\nsection X 1 { A { c4 zz d4 e4 | } }");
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
  const song = (tempo: string, meter: string, key: string, name: string) => `title: "T"\ntempo: ${tempo}\nmeter: ${meter}\nkey: ${key}\ntrack A { sound: SoraotoSynth }\nsection ${name} 1 { A { c4 | } }\narrangement { ${name} }\n`;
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

test("what is on above the song shows it under the pointer too", async ({ page }) => {
  await opened(page);
  const color = (s: string) => page.locator(s).evaluate((e) => getComputedStyle(e).backgroundColor), away = () => page.mouse.move(640, 500);
  for (const [s, on] of [["#playBtn", /\bon\b/], ["#loopBtn", /./]] as const) {
    await away(); const off = await color(s);
    await page.locator(s).click(); await expect(page.locator(s)).toHaveClass(on); if (s === "#loopBtn") await expect(page.locator(s)).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(300); const under = await color(s);
    await away(); await page.waitForTimeout(300);
    expect(await color(s), s).not.toBe(off); expect(under, s).toBe(await color(s));
  }
});

test("the display changes the place, the tempo, the meter and the key", async ({ page }) => {
  await opened(page);
  const song = `title: "T"\ntempo: 90\nmeter: 4/4\ntrack A { sound: SoraotoSynth }\nsection X 4 { A { _ | _ | _ | _ | } }\nsection Y 2 { tempo: 70  A { _ | _ | } }\narrangement { X  Y }\n`;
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

for (const [width, height] of [[932, 430], [844, 390], [750, 272], [667, 375], [568, 320]]) test(`a phone on its side, ${width} × ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await opened(page);
  const box = async (s: string) => (await page.locator(s).boundingBox())!, inside = async (s: string) => { const b = await box(s); expect(b.x, s).toBeGreaterThanOrEqual(0); expect(b.x + b.width, s).toBeLessThanOrEqual(width + 1); expect(b.y + b.height, s).toBeLessThanOrEqual(height + 1); };
  await expect(page.locator(".dock")).toHaveCount(0);
  for (const s of ["#playBtn", "#stopBtn", "#bar", "#tempo", "#meter", "#key", "#dockBtn", "#status", "#moreBtn", "#volumesBtn"]) await inside(s);
  // Nothing of the bar is pushed out, or under something else. The wide ones have one row, and the small ones leave out the steps by a bar.
  const over = () => page.evaluate(() => [document.documentElement, document.body, document.querySelector(".top")!].map((e) => e.scrollWidth - e.clientWidth)); expect(await over()).toEqual([0, 0, 0]);
  if (width >= 660) { const [a, b, c] = [await box(".transport"), await box(".lcd"), await box("#moreBtn")]; expect(a.x + a.width).toBeLessThanOrEqual(b.x); expect(b.x + b.width).toBeLessThanOrEqual(c.x); expect((await box(".top")).height).toBeLessThan(50); }
  await expect(page.locator("#backBtn")).toBeVisible({ visible: width >= 740 }); await expect(page.locator("#helpBtn, #pluginsBtn, #fullBtn")).toHaveCount(0);
  await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Help" }).scrollIntoViewIfNeeded(); await expect(page.getByRole("menuitem", { name: "Help" })).toBeInViewport({ ratio: 1 }); await page.keyboard.press("Escape");
  // The volumes start closed, so that more than one section is seen, and how they were left does not stay.
  const volumes = page.locator("#volumesBtn"), rows = async () => (await box(".strip-head")).y - (await box(".grid .corner")).y - (await box(".grid .corner")).height, closed = await rows();
  await expect(volumes).toHaveAttribute("aria-expanded", "false"); expect(closed).toBeGreaterThan((await box(".row.on")).height);
  const under = async () => (await box(".row.on")).y - (await box(".grid .corner")).y - (await box(".grid .corner")).height; expect(await under()).toBeGreaterThanOrEqual(0);
  await volumes.click(); await expect(volumes).toHaveAttribute("aria-expanded", "true"); expect(await rows()).toBeLessThan(closed); await expect(page.locator(".strip input[type=range]").first()).toBeVisible();
  await opened(page); await expect(volumes).toHaveAttribute("aria-expanded", "false");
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

for (const [width, height] of [[390, 844], [360, 740], [320, 568]]) test(`a phone held upright, ${width} × ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await opened(page);
  const box = async (s: string) => (await page.locator(s).boundingBox())!, screen = (name: string) => page.locator(`.screens [data-screen=${name}]`);
  // One row for what is pressed, in this order, and one for the display.
  let end = 0;
  for (const s of [".top .side:first-child", ".top .group", ".top .transport", "#moreBtn"]) { const b = await box(s); expect(b.x, s).toBeGreaterThanOrEqual(end); expect(b.y + b.height, s).toBeLessThan((await box(".lcd")).y); end = b.x + b.width; }
  expect(end).toBeLessThanOrEqual(width);
  await expect(page.locator("#backBtn, #onBtn, #dockBtn, #dockClose")).toHaveCount(0);
  await expect(page.locator(".lcd .time")).toBeVisible({ visible: width > 350 });
  // Safari makes a field as high as its font wants, which pushed the pale zeros and the names out of place.
  const zeros = await box(".lcd .big i"), bar = await box("#bar"), lcd = await box(".lcd"), name = await box(".lcd .big span:first-child > small"); expect([zeros.y, zeros.height]).toEqual([bar.y, bar.height]); expect(name.y + name.height).toBeLessThanOrEqual(lcd.y + lcd.height);
  // Each screen fills the room between the two, and the button of the one that shows is pressed.
  for (const [name, shows] of [["mixer", ".mix"], ["edit", ".dock"], ["source", ".source-pane"], ["definitions", ".defs"], ["song", ".panel.song"], ["sections", ".grid"]]) {
    await screen(name).click(); await expect(page.locator(".screens [aria-pressed=true]")).toHaveAttribute("data-screen", name); await expect(page.locator(shows).first(), name).toBeVisible();
    expect(await page.evaluate(() => [document.documentElement, document.body].every((e) => e.scrollWidth <= innerWidth && e.scrollHeight <= innerHeight)), name).toBe(true);
    const b = await box(".screens"); expect(Math.round(b.y + b.height), name).toBe(height);
  }
  await expect(page.locator(".dock")).toHaveCount(0); expect((await box(".grid")).height).toBeGreaterThan(height * 0.4);
  // A clip opens the editor, whose own tabs are just above the screens.
  await page.locator("[data-clip]").first().click(); await expect(screen("edit")).toHaveAttribute("aria-pressed", "true");
  const tabs = await box(".dock > .head"); expect(Math.round(tabs.y + tabs.height)).toBe(Math.round((await box(".screens")).y));
  for (const tab of await page.locator(".dock > .head [data-tab]").all()) { await tab.click(); await expect(tab).toHaveAttribute("aria-selected", "true"); const b = (await tab.boundingBox())!; expect(b.x + b.width).toBeLessThanOrEqual(width); }
  await screen("sections").click(); await expect(page.locator(".dock")).toHaveCount(0);
  // The rest is in the menu.
  await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Plugins" }).click(); await expect(page.locator(".browser")).toBeVisible(); await screen("sections").click(); await expect(page.locator(".browser")).toBeHidden();
  const click = page.getByRole("menuitemcheckbox", { name: "Metronome" });
  await page.locator("#moreBtn").click(); await expect(click).toHaveAttribute("aria-checked", "false"); await click.click(); await page.locator("#moreBtn").click(); await expect(click).toHaveAttribute("aria-checked", "true"); await click.click();
  await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Save and export" }).click(); await expect(page.getByRole("menuitem", { name: "Export audio" })).toBeVisible(); await page.keyboard.press("Escape");
  // The row of messages comes only with something to tell.
  await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Save and export" }).click(); await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name: "Export MIDI", exact: true }).click()]); await expect(page.locator("#status")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".bottom")).toHaveClass(/quiet/, { timeout: 10_000 });
  await expect(page.locator("#problemsBtn")).toHaveCount(0);
  await screen("source").click(); await write(page, SHORT.replace("tempo", "tempoo")); await screen("sections").click(); await expect(page.locator("#banner")).toBeInViewport({ ratio: 1 });
  // An error is in the banner below the bar, and not in the row.
  const banner = await box("#banner"), top = await box(".top"); expect(banner.y).toBeGreaterThanOrEqual(top.y + top.height); expect(banner.x + banner.width).toBeLessThanOrEqual(width); expect([top.width, (await box("main")).width]).toEqual([width, width]);
  await expect(page.locator(".bottom")).toHaveClass(/quiet/); await expect(page.locator("#status")).toHaveText("");
  await page.locator("#banner").getByRole("button", { name: "Close" }).click(); await expect(page.locator("#banner")).toHaveCount(0);
  await page.locator("#playBtn").click(); await expect(page.locator("#banner")).toContainText("1 error(s)");
  await page.locator("#banner").getByRole("button", { name: "See the list" }).click(); await expect(page.locator("#banner")).toHaveCount(0); await expect(page.locator("#problems")).toBeInViewport({ ratio: 1 }); await page.locator("#problems .lines button").first().click(); await expect(screen("source")).toHaveAttribute("aria-pressed", "true");
  const row = await box(".bottom"); expect(Math.round(row.y + row.height)).toBe(Math.round((await box(".screens")).y));
});

test("the list tells the version, and how a phone reaches the sound server", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await opened(page);
  await page.getByRole("button", { name: "Show the list" }).click(); await expect(page.locator("#version")).toHaveText(JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version);
  await page.locator("[data-shows=plugins]").click(); await expect(page.locator("[data-folder=server]")).toContainText("away from home");
});

test("one group of buttons chooses what the middle shows", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 }); await opened(page);
  const all = page.locator(".order .seg button"), on = page.locator(".order .seg [aria-pressed=true]");
  await expect(page.locator(".order .seg")).toHaveCount(1); await expect(all).toHaveCount(5); await expect(on).toHaveAccessibleName("Sections");
  for (const [name, shows] of [["Timeline", ".time-lane"], ["Mixer", ".mix"], ["Variables and macros", ".defs"], ["Song settings", ".panel.song"], ["Sections", ".grid"], ["Timeline", ".time-lane"]]) {
    await page.locator(".order .seg").getByRole("button", { name, exact: true }).click(); await expect(page.locator(shows).first(), name).toBeVisible();
    await expect(on).toHaveCount(1); await expect(on).toHaveAccessibleName(name);
  }
  // A phone on its side has the same five. Held upright it has the others in the tabs below.
  await page.setViewportSize({ width: 844, height: 390 }); await expect(all).toHaveCount(5); await expect(on).toHaveAccessibleName("Timeline");
  await page.setViewportSize({ width: 390, height: 844 }); await expect(all).toHaveCount(2); await expect(on).toHaveAccessibleName("Timeline");
});

test("the volumes below the table close, and keep what is on", async ({ page }) => {
  await opened(page); await write(page, `title: "Three"\ntempo: 240\ntrack Voice { audio { } }\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 1 { A { c4:4 | } }`);
  await page.locator("#dockClose").click();
  const volumes = page.locator("#volumesBtn"), strip = page.locator(".strip:has(.r)"), ms = strip.locator(".ms button"), wide = () => ms.evaluateAll((all) => Math.min(...all.map((e) => e.getBoundingClientRect().width)));
  await expect(volumes).toHaveAccessibleName("Volume"); await expect(volumes).toHaveAttribute("aria-expanded", "true"); await expect(ms).toHaveCount(3);
  // Three buttons have room for a finger, whatever the size.
  for (const [width, height] of [[1280, 800], [390, 844]]) { await page.setViewportSize({ width, height }); await expect(strip.locator(".db")).toBeVisible(); expect(await wide(), `${width}`).toBeGreaterThanOrEqual(26); }
  await strip.locator(".m").click(); await volumes.focus(); await page.keyboard.press("Enter"); await expect(volumes).toHaveAttribute("aria-expanded", "false");
  await expect(strip.locator("input").first()).toBeHidden(); await expect(strip.locator(".vu")).toBeVisible(); await expect(strip.locator(".m")).toBeVisible(); await expect(strip.locator(".s, .r").first()).toBeHidden();
  await strip.locator(".m").click(); await expect(strip.locator(".m")).toBeHidden();
  // It stays closed here. On its side a phone has its own state, and leaves this one alone.
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept"); for (const name of ["dock", "volumes"]) await expect.poll(() => remembered(page, name), name).toBe(false); await page.reload(); await page.locator(".card", { hasText: "Three" }).first().click(); await expect(page.locator(".welcome")).toHaveCount(0); await expect(volumes).toHaveAttribute("aria-expanded", "false"); await volumes.click(); await expect(volumes).toHaveAttribute("aria-expanded", "true");
  await page.setViewportSize({ width: 844, height: 390 }); await expect(volumes).toHaveAttribute("aria-expanded", "false"); await volumes.click(); await expect(strip.locator(".db")).toBeHidden(); expect(await wide()).toBeGreaterThanOrEqual(26); await volumes.click();
  await page.setViewportSize({ width: 390, height: 844 }); await expect(volumes).toHaveAttribute("aria-expanded", "true");
});

test("the column of the chords gets narrow, and still opens them", async ({ page }) => {
  await opened(page); await write(page, `title: "Two"\ntempo: 240\ntrack A { sound: SoraotoSynth.ep_keys }\ntrack B { sound: SoraotoSynth.ep_keys }\ntrack C { sound: SoraotoSynth.ep_keys }\nsection X 1 { chords { C | } A { c4:4 | } }\nsection Y 1 { A { c4:4 | } }`);
  await expect(page.locator(".chord-cell")).toHaveCount(2); await page.locator("#dockClose").click();
  const fold = page.locator("#chordsBtn"), cell = page.locator(".chord-cell").first(), wide = async () => (await page.locator(".chords-head").boundingBox())!.width;
  await expect(fold).toHaveAccessibleName("Column of chords"); await expect(fold).toHaveAttribute("aria-expanded", "true"); await expect(cell).toHaveText("C"); await expect.poll(wide).toBe(142); const high = (await page.locator(".corner").boundingBox())!.height;
  await fold.focus(); await page.keyboard.press("Enter"); await expect(fold).toHaveAttribute("aria-expanded", "false"); await expect(fold).toBeFocused(); await expect.poll(wide).toBe(40); await expect.poll(async () => (await page.locator(".corner").boundingBox())!.height).toBe(high);
  await expect(cell).toHaveText(""); await expect(cell.locator("svg")).toBeVisible(); await expect(page.locator(".chord-cell").nth(1)).toHaveText("＋");
  await cell.click(); await expect(page.getByRole("tab", { name: "Chords", exact: true })).toHaveAttribute("aria-selected", "true"); await page.locator("#dockClose").click(); await expect(page.locator(".dock"), "closed").toHaveCount(0);
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept"); for (const name of ["dock", "chords"]) await expect.poll(() => remembered(page, name), name).toBe(false); await page.reload(); await page.locator(".card", { hasText: "Two" }).first().click(); await expect(page.locator(".welcome")).toHaveCount(0); await expect(fold).toHaveAttribute("aria-expanded", "false"); await expect(page.locator(".dock"), "closed after the reload").toHaveCount(0);
  // The column goes below the names of the sections, whose corner stays on top.
  await page.setViewportSize({ width: 390, height: 844 }); const grid = page.locator(".grid"); await expect(grid).toBeVisible(); /* The list on the left is over the table until it closes by itself. */ await expect(page.locator(".explorer")).toHaveCount(0); await expect(page.locator(".dock"), "closed in the small window").toHaveCount(0);
  await expect.poll(() => grid.evaluate((e) => { e.scrollLeft = 20; return e.scrollLeft; })).toBe(20); await expect.poll(() => covers(page, ".corner", -12, 20)).toBe("");
  await grid.evaluate((e) => { e.scrollLeft = 0; }); await fold.click(); await expect(fold).toHaveAttribute("aria-expanded", "true"); await expect.poll(wide).toBe(142);
});

test("a phone names what it edits, shows all tools, and has buttons for a finger", async ({ browser, browserName }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, ...(browserName !== "firefox" && { isMobile: true }), locale: "en-US" }), page = await context.newPage();
  await opened(page); await write(page, `title: "Two"\ntempo: 240\ntrack Voice { audio { } }\ntrack A { sound: SoraotoSynth.vocal_ah }\nsection X 1 { A { c4:4 | } }`);
  await page.locator('[data-clip="X/A"]').click(); await expect(page.locator(".dock-name")).toHaveCount(0); await expect(page.locator("#allTools")).toHaveCount(0);
  const tools = page.locator(".dock > .tools"), all = page.locator("#allTools"), last = tools.getByRole("button", { name: "Other tracks" }).or(tools.locator("button").last()).first();
  const shown = () => tools.evaluate((e) => { const r = e.getBoundingClientRect(); return [...e.querySelectorAll("button, select")].every((b) => { const q = b.getBoundingClientRect(); return q.left >= r.left - 1 && q.right <= r.right + 1; }); });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".dock-name")).toContainText("A"); await expect(page.locator(".dock-name span")).toHaveText("X");
  await expect(all).toHaveText("Show all"); await expect(page.locator(".dock")).toHaveClass(/goes-on/); expect(await shown()).toBe(false);
  await all.click(); await expect(all).toHaveText("Show less"); await expect(page.locator(".dock")).not.toHaveClass(/goes-on/); await expect.poll(shown).toBe(true); await last.click({ trial: true });
  // The tools of singing are more, and a phone on its side lays them over the editor.
  await page.locator('[data-singing="true"]').click(); await expect.poll(shown).toBe(true);
  await page.setViewportSize({ width: 750, height: 340 }); await expect(page.locator(".dock-name")).toHaveCount(0); await expect.poll(shown).toBe(true);
  const box = async () => (await page.locator(".dock > .roll-row").boundingBox())!, open = await box(); await expect.poll(async () => { const head = (await page.locator(".dock > .head").boundingBox())!; return Math.round((await tools.boundingBox())!.y - head.y - head.height); }).toBe(0); expect(open.y).toBeLessThan((await tools.boundingBox())!.y + 20);
  await all.click(); await expect(all).toHaveText("Show all"); await expect.poll(async () => (await box()).y).toBeGreaterThan(open.y);
  // The notes have few enough tools.
  await page.locator('[data-singing="false"]').click(); await expect(all).toHaveCount(0);
  // Sizes
  if (await page.evaluate(() => matchMedia("(pointer:coarse)").matches)) {
    const small = (of: string, width: number, height: number) => expect.poll(() => page.locator(of).evaluateAll((list, [w, h]) => list.map((e) => e.getBoundingClientRect()).filter((r) => r.width < w - 0.5 || r.height < h - 0.5).map((r) => `${r.width}x${r.height}`), [width, height]), of).toEqual([]);
    await page.setViewportSize({ width: 390, height: 844 }); await page.locator("[data-screen=sections]").click(); await expect(page.locator(".strip input[type=range]").first()).toBeVisible();
    await small(".row :is(.repeat, .more)", 34, 34); await small(".level .ms:not(:has(.r)) button", 34, 34); await small(".level .ms:has(.r) button", 32, 34); await small(".strip > input[type=range]", 80, 32);
  }
  await context.close();
});

test("the table hides neither a name nor its clips, and an empty audio track tells how to place one", async ({ browser, browserName }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, ...(browserName !== "firefox" && { isMobile: true }), locale: "en-US" }), page = await context.newPage();
  await opened(page); await write(page, `title: "Six"\ntempo: 240\ntrack Voice { audio { } }\n${["A", "B", "C", "D", "E", "F"].map((n) => `track ${n} { sound: SoraotoSynth.ep_keys }`).join("\n")}\nsection X 1 { A { c4:4 | } B { c4:4 | } }`);
  await expect(page.locator('[data-clip="X/B"]')).toBeVisible(); await page.locator("#dockClose").click();
  const add = page.locator("#addTrack"), box = async (of: string) => (await page.locator(of).first().boundingBox())!;
  for (const [width, height] of [[1280, 800], [390, 844], [750, 272]]) {
    await page.setViewportSize({ width, height }); await expect(page.locator(".explorer")).toHaveCount(width < 900 ? 0 : 1);
    await expect(add).toHaveAccessibleName("Add a track"); await expect(add).toHaveText("Track"); await expect(page.locator("#addSection")).toHaveText("Section");
    // At the right edge is the name of a track, and nothing over it. So it is when the table has scrolled.
    for (const left of [0, 60]) await expect.poll(() => page.locator(".grid").evaluate((g, left) => { g.scrollLeft = left; const r = g.getBoundingClientRect(), y = g.querySelector(".column[data-channel]")!.getBoundingClientRect().y + 10; return [1, 20, 38].map((x) => document.elementFromPoint(r.left + g.clientWidth - x, y)?.closest(".column, button")?.className.split(" ")[0] ?? "the gap").filter((n) => n !== "column" && n !== "the gap"); }, left), `${width}x${height}, scrolled by ${left}`).toEqual([]);
    // Where there is room, one more button follows the last column. It has a place of its own.
    const end = page.locator("#addTrackEnd"); await expect(end).toHaveCount(width < 900 ? 0 : 1);
    if (width >= 900) {
      await page.locator(".grid").evaluate((g) => { g.scrollLeft = g.scrollWidth; }); const last = (await page.locator(".column[data-channel]").last().boundingBox())!;
      expect((await box("#addTrackEnd")).x).toBeGreaterThanOrEqual(last.x + last.width); await end.click(); await expect(page.locator("dialog[open]")).toBeVisible(); await page.keyboard.press("Escape"); await expect(page.locator("dialog[open]")).toHaveCount(0);
    }
    await page.locator(".grid").evaluate((g) => { g.scrollLeft = 0; }); await add.click({ trial: true });
  }
  // A phone on its side, with the volumes open
  const volumes = page.locator("#volumesBtn"); if (await volumes.getAttribute("aria-expanded") === "false") await volumes.click(); await expect(page.locator(".strip input[type=range]").first()).toBeVisible();
  await page.locator(".grid").evaluate((g) => { g.scrollTop = 0; });
  const name = await box(".column[data-channel]"); expect((await box(".strip-head")).y - name.y - name.height).toBeGreaterThanOrEqual(36);
  await page.locator('[data-clip="X/A"]').click({ position: { x: 20, y: 12 } }); await expect(page.locator(".dock")).toBeVisible(); await page.locator("#dockClose").click();
  // No line of its own takes the place of the clips.
  await volumes.click(); await page.locator("[data-whole=Voice]").click({ position: { x: 20, y: 12 } });
  const about = page.getByRole("complementary", { name: "Clip details" }); await expect.poll(async () => (await box(".dock .roll")).height).toBeGreaterThan(100);
  if (await page.evaluate(() => matchMedia("(pointer:coarse)").matches)) { await expect(about.locator("p")).toContainText("double-tap an empty place"); await expect(about.locator("p span:visible")).toHaveText("Tap “Add”, or double-tap an empty place, to place a clip."); }
  else await expect(about).toContainText("Double-click an empty place");
  // Two taps of a finger do what the text says, once. Only the browsers that tell a finger get a real one.
  await page.evaluate(() => { (window as unknown as { twice: number }).twice = 0; addEventListener("dblclick", () => { (window as unknown as { twice: number }).twice++; }); });
  const roll = await box(".dock .roll"), twice = () => page.evaluate(() => (window as unknown as { twice: number }).twice), at = [roll.x + 150, roll.y + 75] as const;
  await page.touchscreen.tap(...at); await page.waitForTimeout(700); await page.touchscreen.tap(...at); await page.waitForTimeout(700); expect(await twice()).toBe(0);
  // The song has no file yet, so the device asks for one.
  const asked = page.waitForEvent("filechooser"); await page.touchscreen.tap(...at); await page.touchscreen.tap(...at); await asked; await page.waitForTimeout(500); expect(await twice()).toBe(1);
  // A mouse is as quick as it likes.
  await page.locator(".inspector b").dblclick(); await page.locator(".inspector b").dblclick(); expect(await twice()).toBe(3);
  await context.close();
});

test("the mixer of a low window shows the numbers, mute and solo of every channel", async ({ page }) => {
  await opened(page); const low = ["A", "B"].map((n) => `track ${n} { sound: SoraotoSynth.ep_keys  effects { Limiter { } Limiter { } Limiter { } }  send { R: -12db  S: -9db } }`).join("\n");
  await write(page, `title: "Low"\ntempo: 240\n${low}\nbus R { }\nbus S { }\nsection X 1 { A { c4:4 | } }`); await expect(page.locator('[data-clip="X/A"]')).toBeVisible();
  await page.locator("[data-view=mixer]").first().click();
  for (const height of [800, 720]) {
    await page.setViewportSize({ width: 1280, height });
    await expect.poll(() => page.locator(".mix").evaluate((m) => { const end = m.getBoundingClientRect().top + m.clientHeight + 1; return [...m.querySelectorAll(".ch .db,.ch .ms")].filter((e) => e.getBoundingClientRect().bottom > end).length; }), `1280x${height}`).toBe(0);
    const rack = page.locator(".ch .rack").first(); await expect(rack).toHaveClass(/goes-on/);
    await rack.evaluate((e) => { e.scrollTop = e.scrollHeight; }); await expect(rack).not.toHaveClass(/goes-on/); await rack.locator(".sds button").last().click({ trial: true }); await rack.evaluate((e) => { e.scrollTop = 0; });
  }
});

test("a finger changes the place, tempo, meter and key in one dialog", async ({ browser, browserName }) => {
  test.skip(browserName === "firefox", "It cannot pretend to have a finger for a pointer.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true, locale: "en-US" }), page = await context.newPage();
  await opened(page); await write(page, `title: "Dialog"\ntempo: 120\nmeter: 4/4\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 4 { A { c4:4 | _:4 | _:4 | _:4 | } }`); await expect(page.locator('[data-clip="X/A"]')).toBeVisible();
  const dialog = page.locator("dialog.ask"), field = (name: string) => dialog.getByRole("textbox", { name, exact: true }), says = () => page.locator(".cm-content").evaluate((e) => (e as HTMLElement).innerText), button = (name: string) => dialog.getByRole("button", { name, exact: true });
  for (const [width, height] of [[390, 700], [750, 272], [768, 900]]) {
    await page.setViewportSize({ width, height });
    // The bar goes to its new place first.
    let was = ""; await expect.poll(async () => { const now = JSON.stringify(await page.locator("#lcdBtn").boundingBox()), same = now === was; was = now; return same; }, { intervals: [300] }).toBe(true);
    // Every part of the bar opens it. All of it is in view, and large enough.
    for (const part of ["#bar", "#tempo", "#key"]) {
      const r = (await page.locator(part).boundingBox())!; await page.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await expect(dialog).toBeVisible();
      expect(await dialog.evaluate((d) => [d.scrollHeight - d.clientHeight, d.scrollWidth - d.clientWidth, Math.min(...[...d.querySelectorAll("button,input,select")].map((e) => e.getBoundingClientRect().height))]), `${width}x${height}`).toEqual([0, 0, 44]);
      await button("Cancel").click(); await expect(dialog).toBeHidden();
    }
  }
  await page.locator("#lcdBtn").click(); await expect(field("Tempo")).toHaveValue("120");
  // What cannot be is said, and nothing has changed yet.
  await field("Bar").fill("9"); await button("Change").click(); await expect(dialog.getByRole("alert")).toContainText("from 1 to 4"); await field("Bar").fill("1");
  await button("More: Bar").click(); await button("More: Bar").click(); await button("More: Beat").click(); await button("More: Tempo").click(); await expect(field("Bar")).toHaveValue("3"); await expect(field("Tempo")).toHaveValue("121"); await expect(page.locator("#tempo")).toHaveValue("120");
  await dialog.getByRole("combobox", { name: "Key" }).selectOption("G.major"); await button("Change").click(); await expect(dialog).toBeHidden();
  await expect(page.locator("#tempo")).toHaveValue("121"); await expect(page.locator("#key")).toHaveValue("G.major"); await expect(page.locator("#bar")).toHaveValue("3"); await expect(page.locator("#beat")).toHaveValue("2");
  // One step back takes both away.
  await page.locator("#undoBtn").click(); await expect(page.locator("#tempo")).toHaveValue("120"); await expect(page.locator("#key")).toHaveValue("");
  await context.close();
});

test("two fingers make the editors and the timeline wider around them", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "Only this browser lets a test use two fingers.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 1000 }, hasTouch: true, isMobile: true, locale: "en-US" }), page = await context.newPage();
  await opened(page); await write(page, `title: "Pinch"\ntempo: 120\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 8 { A { c4:4 | _:4 | _:4 | _:4 | _:4 | _:4 | _:4 | _:4 | } }`); await expect(page.locator('[data-clip="X/A"]')).toBeVisible();
  const source = await page.locator(".cm-content").evaluate((e) => e.textContent);
  await page.setViewportSize({ width: 768, height: 1000 }); await page.waitForTimeout(600);
  const touch = await context.newCDPSession(page), send = (type: "touchStart" | "touchMove" | "touchEnd", ...at: [number, number][]) => touch.send("Input.dispatchTouchEvent", { type, touchPoints: at.map(([x, y], id) => ({ x, y, id })) });
  /** Puts one finger down and then the other, and spreads them. */
  const spread = async (x: number, y: number, from: number, to: number) => { await send("touchStart", [x - from, y]); await send("touchStart", [x - from, y], [x + from, y]); for (let i = 1; i <= 6; i++) { const d = from + ((to - from) * i) / 6; await send("touchMove", [x - d, y], [x + d, y]); await page.waitForTimeout(30); } await send("touchEnd"); await page.waitForTimeout(150); };
  const seen = (of: string, head: number, x: number) => page.locator(of).evaluate((e, { head, x }) => { const all = e.firstElementChild!.getBoundingClientRect().width - head, left = e.getBoundingClientRect().left; return { wide: all, part: (x - left - head + e.scrollLeft) / all }; }, { head, x });
  const check = async (of: string, head: number) => {
    await page.locator(of).evaluate((e) => { e.scrollLeft = 120; }); await page.waitForTimeout(100); const r = (await page.locator(of).boundingBox())!, x = r.x + r.width * 0.6, y = r.y + Math.min(r.height - 20, 130), was = await seen(of, head, x);
    await spread(x, y, 40, 80); const now = await seen(of, head, x); expect(now.wide / was.wide, of).toBeGreaterThan(1.8); expect(Math.abs(now.part - was.part) * now.wide, `${of} stays under the fingers`).toBeLessThan(4);
    await spread(x, y, 80, 40); const back = await seen(of, head, x); expect(back.wide / was.wide, of).toBeLessThan(1.2); expect(Math.abs(back.part - was.part) * back.wide).toBeLessThan(4);
  };
  await page.locator('[data-clip="X/A"]').click(); await check(".dock .roll", 46);
  await page.locator("[data-arrange=timeline]").first().click(); await page.locator(".timeline").evaluate((e) => { e.scrollLeft = 0; });
  const t = (await page.locator(".timeline").boundingBox())!; await spread(t.x + t.width * 0.6, t.y + 60, 30, 120); await check(".timeline", 132);
  // No note, clip or place of the song has changed.
  await page.setViewportSize({ width: 1280, height: 1000 }); await page.locator(".cm-content").waitFor(); expect(await page.locator(".cm-content").evaluate((e) => e.textContent)).toBe(source);
  await context.close();
});

test("the source is closed at the first visit, and stays as it was left", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); const button = page.locator("#sourceBtn");
  await expect(page.locator(".explorer")).toBeVisible(); await expect(page.locator(".dock")).toBeVisible(); await expect(editor(page)).toHaveCount(0); await expect(button).toHaveAttribute("aria-pressed", "false");
  await button.click(); await expect(editor(page)).toBeVisible(); await expect.poll(() => remembered(page, "source")).toBe(true); await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  await page.reload(); await page.locator("#newSong").click(); await expect(editor(page)).toBeVisible();
});

test("the list on the left goes with a narrow window, and comes back with a wide one", async ({ page }) => {
  await opened(page); const list = page.locator(".explorer"); await expect(list).toBeVisible();
  // It is never over the table, not even for one picture.
  await page.evaluate(() => { const w = window as unknown as { over: number }; w.over = 0; const look = () => { if (innerWidth <= 900 && document.querySelector(".explorer")) w.over++; requestAnimationFrame(() => setTimeout(look)); }; look(); });
  await page.setViewportSize({ width: 800, height: 800 }); await expect(list).toHaveCount(0); await page.waitForTimeout(300); expect(await page.evaluate(() => (window as unknown as { over: number }).over)).toBe(0);
  await page.getByRole("button", { name: "Show the list" }).click(); await expect(list).toBeVisible(); await page.locator(".shade").click({ position: { x: 700, y: 400 } }); await expect(list).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 800 }); await expect(list).toBeVisible();
});

test("one of several has the same colour everywhere when it is chosen", async ({ page }) => {
  await opened(page); await page.locator("[data-tab=chords]").click(); const colour = (of: string) => page.locator(of).first().evaluate((e) => getComputedStyle(e).backgroundColor), view = "rgb(56, 60, 65)"; await expect.poll(() => colour(".order .seg button[aria-pressed=true]")).toBe(view);
  for (const of of [".dock [role=tab][aria-selected=true]", ".shows [role=tab][aria-selected=true]", ".dock .seg.words button[aria-pressed=true]"]) await expect.poll(() => colour(of), of).toBe(view);
});

for (const touch of [false, true]) test(`the heads and the line of the timeline${touch ? ", with a finger" : ""}`, async ({ browser, browserName }) => {
  test.skip(touch && browserName === "firefox", "It cannot pretend to have a finger for a pointer.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US", ...(touch && { hasTouch: true, isMobile: true }) }), page = await context.newPage(), names = Array.from({ length: 16 }, (_, i) => `T${i}`);
  await opened(page); await write(page, `title: "Lanes"\ntempo: 120\n${names.map((n) => `track ${n} { sound: SoraotoSynth.ep_keys }`).join("\n")}\nsection X 8 { ${names.map((n) => `${n} { c4:1 | _:1 | _:1 | _:1 | _:1 | _:1 | _:1 | _:1 | }`).join(" ")} }`);
  page.setDefaultTimeout(8000); await page.getByRole("button", { name: "Timeline", exact: true }).first().click(); const clip = page.locator('[data-clip="X/T0"]'), box = page.locator(".timeline"); await clip.click(); await page.locator("#dockClose").click();
  for (const [width, height] of touch ? [[390, 700], [844, 390]] : [[1280, 800]]) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(400); await box.evaluate((e) => { e.scrollTop = e.scrollLeft = 0; });
    expect(await page.locator(".time-head").first().evaluate((h) => { const r = h.getBoundingClientRect(); return [...h.querySelectorAll(".ms button")].every((b) => { const q = b.getBoundingClientRect(); return q.bottom <= r.bottom && q.left >= r.left && q.right <= r.right; }); }), `mute and solo, ${width}`).toBe(true);
    // The names end where the clips begin, so the whole frame of the first clip is seen.
    expect(await page.locator(".time-head").first().evaluate((h) => { const c = document.querySelector('[data-clip="X/T0"]')!.getBoundingClientRect(), s = getComputedStyle(h); return [Math.round(c.left - h.getBoundingClientRect().right), s.boxShadow.split(/,(?![^(]*\))/).some((x) => !x.includes("inset") && / [1-9]\d*px 0px 0px/.test(x.replace(/^[^)]*\)/, "")))]; })).toEqual([0, false]);
    for (const top of [0, 9999]) { await box.evaluate((e, top) => { e.scrollTop = top; }, top); expect(await page.evaluate(() => { const l = document.querySelector(".time-line")!.getBoundingClientRect(), b = document.querySelector(".timeline")!.getBoundingClientRect(); return l.top <= b.top + 1 && l.bottom >= b.top + document.querySelector(".timeline")!.clientHeight - 1; }), `the line, ${width}, ${top}`).toBe(true); }
    for (let i = 0; i < 4; i++) await page.locator("#timeIn").click(); const line = page.locator(".time-line"); await box.evaluate((e) => { e.scrollLeft = 0; }); await expect(line).toHaveCSS("visibility", "visible"); await box.evaluate((e) => { e.scrollLeft = 60; }); await expect(line, "under the names").toHaveCSS("visibility", "hidden");
  }
  if (touch) { await page.setViewportSize({ width: 390, height: 700 }); await page.locator("[data-screen=mixer]").click(); expect(await page.locator(".mix").evaluate((m) => { const end = m.getBoundingClientRect().top + m.clientHeight; return [...m.querySelectorAll(".ch .ms button")].filter((e) => e.getBoundingClientRect().bottom > end + 1 || e.getBoundingClientRect().bottom > e.closest(".ch")!.getBoundingClientRect().bottom + 1).length; })).toBe(0); }
  await context.close();
});

for (const touch of [false, true]) test(`the knob of the timeline moves the place${touch ? ", with a finger" : ""}`, async ({ browser, browserName }) => {
  test.skip(touch && browserName === "firefox", "It cannot pretend to have a finger for a pointer.");
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: "en-US", ...(touch && { hasTouch: true, isMobile: true }) }), page = await context.newPage();
  await opened(page); await write(page, `title: "Knob"\ntempo: 120\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 8 { A { c4:1 | _:1 | _:1 | _:1 | _:1 | _:1 | _:1 | _:1 | } }`);
  page.setDefaultTimeout(8000); await page.getByRole("button", { name: "Timeline", exact: true }).first().click(); await page.locator("#dockClose").click(); const knob = page.locator(".time-knob"), box = page.locator(".timeline");
  for (const [width, height] of touch ? [[390, 700], [844, 390]] : [[1280, 800]]) {
    await page.setViewportSize({ width, height }); await page.locator("#timeAll").click(); await page.waitForTimeout(400);
    const look = () => page.evaluate(() => { const r = (q: string) => document.querySelector(q)!.getBoundingClientRect(), k = r(".time-knob"), l = r(".time-line"), m = r("#timeRuler"), c = r(".time-corner"), b = document.querySelector<HTMLElement>(".timeline")!, beat = parseFloat(getComputedStyle(b).getPropertyValue("--wide")) / 32; return { line: l.width, off: Math.abs(k.x + k.width / 2 - l.x - l.width / 2), inside: k.top >= m.top && Math.abs(k.bottom - m.bottom) < 1, beat, at: (l.x + b.scrollLeft - m.x) / beat, left: document.elementFromPoint(c.right - 5, k.y + 8)?.closest(".time-corner") !== null }; });
    /** Drags the knob by so many beats. */
    const drag = async (beats: number) => { const r = (await knob.boundingBox())!, { beat } = await look(), x = r.x + r.width / 2 + 1, y = r.y + 8, to = Math.max(1, Math.min(page.viewportSize()!.width - 2, x + beats * beat)); await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move((x + to) / 2, y); await page.mouse.move(to, y); await page.mouse.up(); };
    const first = await look(); expect(first.line, `the line, ${width}`).toBe(touch ? 2 : 1); expect(first.off, "over the line").toBeLessThan(0.6); expect(first.inside, "in the ruler").toBe(true);
    const from = Math.round(first.at); await drag(6.3 - from); await expect.poll(async () => (await look()).at, "the next beat").toBeCloseTo(6, 0); await page.waitForTimeout(200); expect(Math.abs((await look()).at - 6)).toBeLessThan(0.2);
    await drag(-20); await expect.poll(async () => Math.round((await look()).at)).toBe(0); expect((await look()).left, "under the names").toBe(true);
    await drag(99); await expect.poll(async () => Math.round((await look()).at), "the last beat").toBe(31);
    expect(await box.evaluate((b) => b.scrollWidth <= b.clientWidth + 1), "nothing more to scroll").toBe(true);
    await drag(-29); await expect.poll(async () => Math.round((await look()).at)).toBe(2);
    // A press alone is one of the ruler.
    const r = (await knob.boundingBox())!; await page.mouse.click(r.x + r.width / 2, r.y + 8); await expect.poll(async () => Math.round((await look()).at), "the bar").toBe(0);
  }
  if (!touch && browserName === "chromium") {
    const at = () => page.evaluate(() => { const b = document.querySelector<HTMLElement>(".timeline")!; return (document.querySelector(".time-line")!.getBoundingClientRect().x - document.querySelector("#timeRuler")!.getBoundingClientRect().x) / (parseFloat(getComputedStyle(b).getPropertyValue("--wide")) / 32); });
    await page.locator("#playBtn").click(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing", { timeout: 20_000 }); await expect.poll(at).toBeGreaterThan(0.5);
    const k = (await knob.boundingBox())!, m = (await page.locator("#timeRuler").boundingBox())!; await page.mouse.move(k.x + 7, k.y + 8); await page.mouse.down(); await page.mouse.move(m.x + m.width / 2, k.y + 8, { steps: 4 }); const held = await at(); await page.waitForTimeout(400); expect(await at(), "it waits while it is held").toBe(held); await page.mouse.up();
    await expect.poll(at, "it goes on from there").toBeGreaterThan(held + 0.5); expect(await at()).toBeLessThan(held + 8);
  }
  await context.close();
});

test("the menu of a track adds one right after it", async ({ page }) => {
  await opened(page); await write(page, `title: "After"\ntempo: 240\n${["A", "B", "C"].map((n) => `track ${n} { sound: SoraotoSynth.ep_keys }`).join("\n")}\nsection X 1 { A { c4:4 | } }`);
  const names = () => page.locator(".column[data-channel]").evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset.channel)); await expect.poll(names).toEqual(expect.arrayContaining(["A", "B", "C"]));
  await page.locator('.column[data-channel="A"]').click({ button: "right" }); await page.getByRole("menuitem", { name: "Add a track after this" }).click();
  await page.locator("dialog.ask input").first().fill("New"); await page.keyboard.press("Enter");
  await expect.poll(async () => (await names()).slice(0, 4)).toEqual(["A", "New", "B", "C"]);
});

test("only the sections of the arrangement scroll", async ({ page }) => {
  await opened(page);
  for (const width of [1280, 700, 390]) {
    await page.setViewportSize({ width, height: 800 });
    // The page takes its new shape a moment after the window.
    await expect.poll(() => page.evaluate(() => { const row = document.querySelector(".order")!, chips = document.querySelector(".order > .chips")!; const at = () => [...row.children].map((e) => Math.round(e.getBoundingClientRect().x)); chips.scrollLeft = 0; const before = at(); row.scrollLeft = 999; chips.scrollLeft = 999; return { row: row.scrollLeft, over: row.scrollWidth - row.clientWidth, same: `${at()}` === `${before}`, moved: chips.scrollLeft > 0 === chips.scrollWidth > chips.clientWidth }; }), `${width}`).toEqual({ row: 0, over: 0, same: true, moved: true });
    if (width === 390) expect(await page.locator(".order > .chips").evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
  }
});

test("the full screen is there for fingers, and leaves the way the device is held", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium plays a phone here");
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, locale: "en-US" });
  try {
    const page = await context.newPage(); await page.addInitScript(() => { (screen.orientation as any).lock = (to: string) => { (window as any).turned = to; return Promise.resolve(); }; });
    await opened(page); const more = page.locator("#moreBtn"), item = (name: string) => page.getByRole("menuitem", { name, exact: true }), full = () => page.evaluate(() => !!document.fullscreenElement);
    await more.tap(); await item("Full screen").tap(); await expect.poll(full).toBe(true);
    await more.tap(); await expect(item("Leave full screen")).toBeVisible(); expect(await page.evaluate(() => (window as any).turned)).toBeUndefined();
    await item("Leave full screen").tap(); await expect.poll(full).toBe(false);
    // A phone without it has no button.
    await page.addInitScript(() => Object.defineProperty(document, "fullscreenEnabled", { value: undefined })); await opened(page); await more.tap(); await expect(item("Help")).toBeVisible(); await expect(item("Full screen")).toHaveCount(0);
  } finally { await context.close(); }
});

test("exports of single tracks", async ({ page }) => {
  await opened(page);
  await write(page, `tempo: 240\ntrack A { sound: SoraotoSynth.ep_keys gain: -6db pan: 0.5 send { Room: -6db } }\ntrack B { sound: SoraotoSynth.soft_lead }\ngroup G { track C { sound: SoraotoSynth.finger_bass mute: true } }\nbus Room { effects { StereoDelay { } } }\nmaster { gain: -3db }\nsection S 1 { A { c4:4 | } B { e4:4 | } C { c2:4 | } }\nrender Main { bit_depth: 32bit  tail_limit: 500ms }\nrender Parts { tracks: [A, B, Room]  bit_depth: 32bit  tail_limit: 500ms }`);
  await expect(page.locator(".cm-content")).toContainText("Parts");
  const menu = async (name: string) => { await page.getByRole("button", { name: "Save and export" }).click(); await page.getByRole("menuitem", { name, exact: true }).click(); }, box = page.getByRole("dialog", { name: "Export tracks as audio" });
  const taken = async (click: () => Promise<void>) => { const [download] = await Promise.all([page.waitForEvent("download"), click()]); return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }; };
  const samples = (b: Buffer) => { expect([b.toString("latin1", 0, 4), b.readUInt16LE(20), b.readUInt16LE(34)]).toEqual(["RIFF", 3, 32]); return new Float32Array(Uint8Array.from(b.subarray(58)).buffer); };
  /** The app compresses nothing, so the files lie in the ZIP one after the other. */
  const files = (zip: Buffer) => { const out = new Map<string, Float32Array>(); for (let at = 0; zip.readUInt32LE(at) === 0x04034b50;) { const size = zip.readUInt32LE(at + 18), from = at + 30 + zip.readUInt16LE(at + 26); out.set(zip.toString("utf8", at + 30, from), samples(zip.subarray(from, from + size))); at = from + size; } return out; };
  await menu("Export tracks as audio");
  await expect(box.getByRole("checkbox")).toHaveCount(5); for (const [name, on] of [["A", true], ["B", true], ["C", false], ["G Group", false], ["Room Bus", true]] as const) await expect(box.getByRole("checkbox", { name, exact: true })).toBeChecked({ checked: on });
  const mix = await (async () => { await page.keyboard.press("Escape"); await expect(box).toBeHidden(); return samples((await exported(page)).bytes); })();
  await menu("Export tracks as audio"); const post = await taken(() => box.getByRole("button", { name: "Export", exact: true }).click()), stems = files(post.bytes);
  expect(post.name).toMatch(/-Parts\.zip$/); expect([...stems.keys()].map((n) => n.replace(/^.*-Parts-/, ""))).toEqual(["A.wav", "B.wav", "Room.wav"]);
  const all = [...stems.values()], gain = 10 ** (-3 / 20); let worst = 0, loud = 0;
  expect(new Set([mix.length, ...all.map((s) => s.length)])).toEqual(new Set([2 * 72000]));
  mix.forEach((v, i) => { loud = Math.max(loud, Math.abs(v)); worst = Math.max(worst, Math.abs(v - gain * all.reduce((s, x) => s + x[i], 0))); });
  expect(loud).toBeGreaterThan(0.01); expect(worst).toBeLessThan(1e-5);
  // A muted track is silent wherever its sound is taken.
  await menu("Export tracks as audio"); await box.getByRole("button", { name: "Select none" }).click(); await expect(box.getByRole("button", { name: "Export", exact: true })).toBeDisabled();
  await box.getByRole("checkbox", { name: "A", exact: true }).check(); await box.getByRole("checkbox", { name: "C", exact: true }).check(); await box.getByLabel("Take the sound").selectOption("pre_effects");
  const [a, c] = files((await taken(() => box.getByRole("button", { name: "Export", exact: true }).click())).bytes).values(), top = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  expect(top(a)).toBeGreaterThan(1.3 * top(all[0])); expect(top(c)).toBe(0);
  // On a phone nothing of the dialog is missing.
  await page.setViewportSize({ width: 390, height: 780 }); await page.locator("#moreBtn").click(); for (const name of ["Save and export", "Export tracks as audio"]) await page.getByRole("menuitem", { name, exact: true }).click(); await expect(box.getByLabel("Take the sound")).toBeVisible();
});

test("exports", async ({ page }) => {
  await opened(page);
  await write(page, SHORT);
  await expect(page.locator("#tempo")).toHaveValue("240");
  const saved = async (name: RegExp) => { await page.getByRole("button", { name: "Save and export" }).click(); const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("menuitem", { name }).click()]); return { name: download.suggestedFilename(), bytes: readFileSync(await download.path()) }; };
  const midi = await saved(/^Export MIDI$/), wav = await exported(page), text = await saved(/^Save to a file/);
  expect([midi.name, midi.bytes.toString("latin1", 0, 4)]).toEqual(["Short.mid", "MThd"]);
  expect([wav.name, wav.bytes.toString("latin1", 0, 4)]).toEqual(["Short-Main.wav", "RIFF"]);
  expect([text.name, text.bytes.toString()]).toEqual(["Short.soraoto", SHORT]);
  const peak = (bytes: Buffer) => { let top = 0; for (let at = 44; at + 3 <= bytes.length; at += 3) top = Math.max(top, Math.abs(bytes.readIntLE(at, 3))); return top / 2 ** 23; };
  expect(peak(wav.bytes)).toBeGreaterThan(0.01);
  // The song lasts a second. What sounds after it is as long as the player waits, or as `tail_limit` says.
  const seconds = (bytes: Buffer) => (bytes.length - 44) / 6 / 48000;
  expect(seconds(wav.bytes)).toBeCloseTo(1 + 1.9, 3);
  await write(page, `${SHORT}\nrender Main { tail_limit: 500ms }`); await expect(page.locator(".cm-content")).toContainText("tail_limit");
  expect(seconds((await exported(page)).bytes)).toBeCloseTo(1.5, 3);
  await write(page, `${SHORT}\nrender Main { normalize: on  deterministic_dsp: true }`); await expect(page.locator(".cm-content")).toContainText("normalize");
  const loud = (await exported(page)).bytes; expect(peak(loud)).toBeCloseTo(10 ** (-1 / 20), 4); expect((await exported(page)).bytes.equals(loud)).toBe(true);
});

test("the whole song in every format", async ({ page }) => {
  await opened(page);
  await write(page, `${SHORT}\nrender Main { sample_rate: 44.1khz  bit_depth: 32bit  tail_limit: 500ms }`); await expect(page.locator(".cm-content")).toContainText("tail_limit");
  const read = (format: "flac" | "wavpack" | "opus", file: Uint8Array) => { const decoder = new Decoder(new Codec(new WebAssembly.Module(readFileSync(path.join(root, `node_modules/soraoto-wasm-codecs/dist/${format}.wasm`)))), Uint8Array.from(file)), all: number[] = []; for (let part; (part = decoder.read());) for (const v of part) all.push(v); return { ...decoder.info, all }; };
  const integers = (wav: Buffer) => Array.from({ length: (wav.length - 44) / 3 }, (_, i) => wav.readIntLE(44 + 3 * i, 3));
  // The song decides what is chosen first, and FLAC has no 32 bits.
  const box = await openExport(page);
  await expect(box.getByLabel("Format")).toHaveValue("wav"); await expect(box.getByLabel("Sample rate")).toHaveValue("44100"); await expect(box.getByLabel("Bit depth")).toHaveValue("32");
  await box.getByLabel("Format").selectOption("flac"); await expect(box.getByLabel("Bit depth")).toHaveValue("24"); await expect(box.getByLabel("Compress as ZIP")).toHaveCount(0);
  await box.getByLabel("Format").selectOption("opus"); await expect(box.getByLabel("Sample rate")).toHaveCount(0); await expect(box.getByLabel("Bit depth")).toHaveCount(0);
  await page.keyboard.press("Escape"); await expect(box).toBeHidden();
  const wav = integers((await exported(page, { "Bit depth": "24" })).bytes); expect(wav.some((v) => Math.abs(v) > 1000)).toBe(true);
  for (const [format, end] of [["flac", "flac"], ["wavpack", "wv"]] as const) {
    const { name, bytes } = await exported(page, { Format: format, "Bit depth": "24" }), { sampleRate, bitDepth, all } = read(format, bytes);
    expect([name, sampleRate, bitDepth]).toEqual([`Short-Main.${end}`, 44100, 24]); expect(Buffer.from(Int32Array.from(all).buffer).equals(Buffer.from(Int32Array.from(wav).buffer))).toBe(true); expect(bytes.length).toBeLessThan(0.9 * 3 * wav.length);
  }
  const zipBox = await openExport(page); await zipBox.getByLabel("Bit depth").selectOption("24"); await zipBox.getByLabel("Compress as ZIP").check();
  const zip = await downloaded(page, () => exportButton(page).click()), [file, ...others] = await filesIn(new Blob([zip.bytes]));
  expect([zip.name, file.path, others.length]).toEqual(["Short-Main.zip", "Short-Main.wav", 0]); expect(integers(Buffer.from(await file.body.arrayBuffer()))).toEqual(wav); expect(zip.bytes.length).toBeLessThan(3 * wav.length);
  // With and without the encoder of the browser.
  const opus = async () => { const { name, bytes } = await exported(page, { Format: "opus" }), { sampleRate, frames, all } = read("opus", bytes); expect([name, sampleRate, frames]).toEqual(["Short-Main.opus", 48000, 72000]); return Math.sqrt(all.reduce((s, v) => s + v * v, 0) / all.length); };
  const own = await opus(); expect(own).toBeGreaterThan(0.001);
  await page.evaluate(() => { delete (globalThis as { AudioEncoder?: unknown }).AudioEncoder; });
  expect((await opus()) / own).toBeCloseTo(1, 1);
});

test("what a file says of the song", async ({ page }) => {
  await opened(page);
  await write(page, SHORT); await page.getByRole("button", { name: "Song settings" }).first().click();
  const field = (name: string) => page.locator(".song").getByLabel(name, { exact: true });
  for (const [name, text] of [["Artist", "作者"], ["Copyright", "© 2026"], ["Comment", 'a "b"']]) { await field(name).fill(text); await field(name).press("Enter"); }
  await expect(field("Comment")).toHaveValue('a "b"');
  const box = await openExport(page), list = box.getByRole("group", { name: "About the song, for the file" });
  await expect(list).toHaveCount(0); await box.getByLabel("Format").selectOption("flac");
  await expect(list.getByRole("checkbox")).toHaveCount(4); for (const c of await list.getByRole("checkbox").all()) await expect(c).toBeChecked();
  await list.getByLabel("Comment").uncheck();
  const has = (bytes: Buffer, ...texts: string[]) => texts.map((t) => bytes.includes(t)), all = ["Short", "作者", "© 2026", 'a "b"'];
  const flac = await downloaded(page, () => exportButton(page).click()); expect(has(flac.bytes, ...all, "GENRE")).toEqual([true, true, true, false, false]);
  // What was left out is there again, and nothing of it is in a WAV.
  expect(has((await exported(page, { Format: "wavpack" })).bytes, ...all)).toEqual([true, true, true, true]); expect(has((await exported(page)).bytes, ...all)).toEqual([false, false, false, false]);
  expect(has((await exported(page, { Format: "opus" })).bytes, "TITLE=Short", "ARTIST=作者", 'COMMENT=a "b"')).toEqual([true, true, true]);
  await page.evaluate(() => { delete (globalThis as { AudioEncoder?: unknown }).AudioEncoder; });
  expect(has((await exported(page, { Format: "opus" })).bytes, "TITLE=Short", "ARTIST=作者", 'COMMENT=a "b"')).toEqual([true, true, true]);
  const stems = await openExport(page, "Export tracks as audio"); await stems.getByLabel("Format").selectOption("flac");
  const [track] = await filesIn(new Blob([(await downloaded(page, () => exportButton(page).click())).bytes])); expect(has(Buffer.from(await track.body.arrayBuffer()), "TITLE=Short - A", "ARTIST=作者")).toEqual([true, true]);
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
  await page.getByRole("combobox", { name: "レイテンシー" }).selectOption("playback");
  await page0(page, "editing");
  await page.getByRole("switch", { name: "ノートの詳細を出す" }).uncheck();
  await page.keyboard.press("Escape");
  await expect(page.locator("#playBtn")).toHaveAttribute("aria-label", "再生");
  // What was just changed is still being written.
  await page.waitForTimeout(300);
  await page.reload();
  await expect(page.locator("#newSong")).toContainText("新しい曲");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("#samples [data-sample=jazz-blue-lantern]").click(); await showSource(page);
  await page.locator('[data-clip="Head/Lead"]').click();
  await expect(page.locator(".inspector")).toHaveClass(/folded/);
});

test("earlier versions, copies and the trash", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page);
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
  await page.locator("#newSong").click(); await showSource(page);
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await expect(editor(page)).toContainText("tempo: 90");
});

test("a database that opens but cannot be read: the page says so, and leaves it as it is", async ({ page }) => {
  await opened(page);
  await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  const broken = await page.context().newPage();
  await broken.addInitScript(() => { IDBObjectStore.prototype.getAll = () => { throw new DOMException("Internal error", "UnknownError"); }; });
  await broken.goto("./");
  await expect(broken.getByRole("alert").first()).toContainText("cannot keep songs");
  await broken.locator("#newSong").click(); await showSource(broken);
  await expect(editor(broken)).toContainText("tempo:");
  await page.reload();
  await expect(page.locator(".welcome")).toBeVisible();
  await expect(page.locator(".welcome")).not.toContainText("cannot keep songs");
  await expect.poll(() => page.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open("soraoto"); q.onsuccess = () => r(q.result); }); return new Promise((r) => { const q = db.transaction("songs").objectStore("songs").count(); q.onsuccess = () => { db.close(); r(q.result); }; }); })).toBe(1);
});

test("a browser that lost its database: the page says so until there is a song, and not the first time", async ({ page }) => {
  await page.addInitScript(() => { const w = window as unknown as { asked: number }; w.asked = 0; if (globalThis.StorageManager) StorageManager.prototype.persist = async () => { w.asked++; return false; }; });
  const gone = page.getByText("kept in this browser are gone").first(), asked = () => page.evaluate(() => (window as unknown as { asked: number }).asked);
  await page.goto("./");
  await expect(page.locator("#newSong")).toBeVisible(); await expect(gone).toHaveCount(0);
  // Another page of the site empties it, as the app itself holds the database open.
  await page.goto("./signin.html");
  await page.evaluate(() => new Promise<void>((done, fail) => { const q = indexedDB.deleteDatabase("soraoto"); q.onsuccess = () => done(); q.onerror = () => fail(q.error); }));
  await page.goto("./"); await expect(gone).toBeVisible();
  await page.reload(); await expect(gone).toBeVisible();
  expect(await asked()).toBe(0);
  await page.locator("#newSong").click(); await showSource(page);
  await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  await expect(gone).toHaveCount(0); await expect.poll(asked).toBe(1);
  await page.reload(); await expect(page.locator("#newSong")).toBeVisible(); await expect(gone).toHaveCount(0);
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
  for (const width of [1440, 1200, 1151, 1100, 1091, 1000, 901, 900, 720, 641]) {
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
    if (area === "plugins") { await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Plugins" }).click(); } else await page.locator(`[data-screen=${area === "work" ? "sections" : area}]`).click();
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
  await expect(page.locator(".welcome .links a")).toHaveText(["Release history", "License", "Third-party licenses", "Terms of Service", "Privacy Policy", "Source code (GitHub)"]);
  await page.locator("#newSong").click(); await showSource(page); await page.locator(".explorer .end .ic").click(); await page0(page, "app");
  for (const [name, title] of [["Release history", "Release history"], ["License", "License"], ["Third-party licenses", "Third-party licenses"], ["Terms of Service", "Terms of Service"], ["Privacy Policy", "Privacy Policy"]]) {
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
    await page.locator("#samples [data-sample=jazz-blue-lantern]").click(); await showSource(page);
    await expect(page.locator("[data-clip]").first()).toBeVisible();
    await page.locator("#tempo").fill("90"); await page.keyboard.press("Enter");
    await expect(editor(page)).toContainText("tempo: 90");
    // Signing in is left to the browser, which has no network.
    expect(await page.evaluate(() => fetch("signin.html").then(() => "answered", () => "no network"))).toBe("no network");
  });
});

test("the table shows whole names, and the chords of a section in two lines", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 }); await opened(page);
  await write(page, `title: "Names"\ntempo: 120\ntrack A { sound: SoraotoSynth.ep_keys }\nsection PianoSolo 2 { chords { C | G | } A { c4:4 | _:4 | } }\nsection Long 8 { chords { ${Array.from({ length: 8 }, (_, i) => (i % 2 ? "Dm7b5:2 G7b9:2" : "Cmaj7:2 A7b13:2")).join(" | ")} | } }\narrangement { PianoSolo Long PianoSolo PianoSolo }`);
  const names = page.locator(".row .name b"), cells = page.locator(".chord-cell .bars-of"); await expect(names).toHaveText(["PianoSolo", "Long"], { timeout: 20_000 });
  await expect(cells.first()).toHaveText("C|G");
  const over = (e: Element) => [e.scrollWidth > e.clientWidth, e.scrollHeight > e.clientHeight + 1];
  // The letters of other systems are wider.
  await page.addStyleTag({ content: ".row :is(b,small){font-family:Verdana,'DejaVu Sans',sans-serif}" });
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 }); await page.waitForTimeout(500); if (width === 390) await page.locator("[data-screen=sections]").click();
    await expect(names.first()).toBeVisible(); expect((await names.first().evaluate(over))[0], `the name at ${width}`).toBe(false);
    // So is how often it plays.
    expect((await page.locator(".row .name small").first().evaluate(over))[0], `the bars at ${width}`).toBe(false);
    // Only the long one is cut, after its second line.
    expect((await cells.first().evaluate(over))[1]).toBe(false); expect((await cells.nth(1).evaluate(over))[1]).toBe(true); expect((await cells.nth(1).boundingBox())!.height).toBeLessThan(40);
    // The menu is pressed anywhere at the end of the row.
    const row = (await page.locator(".row").first().boundingBox())!; await page.mouse.click(row.x + row.width - 12, row.y + 10); await expect(page.getByRole("menuitem").first()).toBeVisible(); await page.keyboard.press("Escape");
  }
});
