// The help beside the song, the public pages of the manual, and the first song made by its own steps.
import { readFileSync, readdirSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { complains } from "./complaints.ts";
import { showSource } from "./start.ts";
import { exported } from "./export.ts";
import { openOffline } from "./offline.ts";

const help = (page: Page) => page.locator("#help"), field = (page: Page) => page.getByRole("searchbox", { name: "Search the help" }), editor = (page: Page) => page.locator(".cm-content");
const sample = async (page: Page) => { await page.goto("./"); await page.locator("#samples [data-sample=jazz-blue-lantern]").click(); await showSource(page); await expect(page.locator("[data-clip]").first()).toBeVisible(); };
const { parts } = JSON.parse(readFileSync(new URL("../../manual/contents.json", import.meta.url), "utf8")) as { parts: { pages: { id: string }[] }[] }, ids = parts.flatMap((p) => p.pages.map((x) => x.id));
const kept = (page: Page) => page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage), location.href]);
/** The page itself never scrolls sideways, and neither does the help. */
const fits = (page: Page, s = "#help .page") => page.evaluate((s) => [document.documentElement, document.querySelector(s)!].every((e) => e.scrollWidth <= e.clientWidth), s);

test("the help opens, finds and closes without touching the song", async ({ page }) => {
  const problems: string[] = [], sent: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); }); page.on("request", (r) => sent.push(r.url() + (r.postData() ?? "")));
  await sample(page);
  const source = await editor(page).innerText(), asked = sent.length;
  await page.locator("#helpBtn").click();
  await expect(field(page)).toBeFocused();
  await field(page).fill("bluetooth crackle");
  await help(page).locator("[data-found]").first().click();
  await expect(help(page).locator("h1")).toHaveText("The sound breaks up");
  // Keys inside the help are not for the song.
  for (const key of ["l", "Home", "Delete", "ControlOrMeta+z", " "]) await page.keyboard.press(key);
  await expect(page.locator("#loopBtn")).toHaveAttribute("aria-pressed", "false"); await expect(page.locator("#undoBtn")).toBeDisabled(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle");
  await page.keyboard.press("Escape");
  await expect(help(page)).toHaveCount(0); await expect(page.locator("#helpBtn")).toBeFocused();
  expect(await editor(page).innerText()).toBe(source);
  await expect(page.locator("[data-song]")).toHaveCount(0);
  // Words that somebody looks for stay in the page.
  expect(sent.slice(asked).filter((u) => /crackle|bluetooth/i.test(u))).toEqual([]);
  expect(sent.slice(asked).filter((u) => !/^\/(manual|wasm)\//.test(new URL(u).pathname))).toEqual([]);
  expect((await kept(page)).slice(0, 2)).toEqual([["soraoto.storage"], []]); expect((await kept(page))[2]).not.toContain("crackle");
  await page.keyboard.press("ControlOrMeta+,"); await page.locator("[data-page=log]").click();
  await expect(page.locator("dialog[open]")).not.toContainText("crackle"); await page.keyboard.press("Escape");
  expect(problems).toEqual([]);
});

test("every page of the help can be read", async ({ page }) => {
  test.slow();
  await sample(page); await page.locator("#helpBtn").click();
  for (const id of ids) {
    await help(page).locator(`[data-help=${id}]`).click();
    await expect(help(page).locator("h1")).not.toBeEmpty();
    await expect.poll(() => help(page).locator("article img").evaluateAll((all) => all.every((i) => i.getAttribute("alt")))).toBe(true);
    expect(await fits(page), id).toBe(true);
    await help(page).getByRole("button", { name: "Back", exact: true }).click();
  }
});

test("the information of an instrument and an effect leads to its chapter", async ({ page }) => {
  await sample(page);
  const source = await editor(page).innerText();
  await page.locator("[data-channel].column, .column").first().click(); await page.getByRole("tab", { name: "Sound and effects", exact: true }).click();
  const card = page.locator(".dock .dev").first(), name = (await card.getAttribute("aria-label"))!;
  await page.locator("#playBtn").click(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await card.locator("header button[aria-label^='About']").click();
  await page.locator("dialog[open] .read").click();
  await expect(page.locator("dialog[open]")).toHaveCount(0);
  await expect(help(page).locator("h1")).toHaveText(name);
  expect(await help(page).evaluate((e) => e.contains(document.activeElement))).toBe(true);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing"); await expect(page.locator("#undoBtn")).toBeDisabled();
  await page.keyboard.press("Escape"); expect(await editor(page).innerText()).toBe(source);
  // A narrow screen shows the wide tables inside their own frame.
  await page.locator("#stopBtn").click(); await page.setViewportSize({ width: 390, height: 844 });
  await page.locator("#moreBtn").click(); await page.getByRole("menuitem", { name: "Help" }).click();
  for (const id of ["soraotosynth-controls", "standard-macros", "settings", "dsl-notes", "eq", "lang-functions", "lang-macro", "lang-channels", "lang-performance", "lang-grammar", "lang-index"]) { await help(page).locator(`[data-help=${id}]`).click(); expect(await fits(page), id).toBe(true); await help(page).getByRole("button", { name: "Back", exact: true }).click(); }
});

test("the list of plugins leads to how to install the sound server", async ({ page }) => {
  for (const size of [{ width: 1280, height: 800 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size); await sample(page);
    if (size.width < 901) await page.getByRole("button", { name: "Show the list" }).click();
    await page.locator(".explorer").getByRole("tab", { name: "Plugins" }).click();
    await page.locator("[data-folder=server]").getByRole("button", { name: "How to install the server" }).click();
    await expect(help(page).locator("h1")).toHaveText("Connect the sound server"); await expect(help(page).locator("#install")).toBeInViewport();
    expect(page.context().pages()).toHaveLength(1); expect(await fits(page)).toBe(true);
    await page.getByRole("button", { name: "Close the help" }).click(); await expect(page.locator("[data-folder=server]")).toBeInViewport();
    await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle"); await expect(page.locator("[data-song]")).toHaveCount(0);
  }
});

test("the help beside, over and in place of the song", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await sample(page);
  const width = () => page.locator(".top").evaluate((e) => e.getBoundingClientRect().right), before = await width();
  await page.locator("#helpBtn").click();
  expect(await width()).toBe(before - 400);
  for (const s of ["#playBtn", "#tempo", "#helpBtn", "#pluginsBtn", "#undoBtn"]) await expect(page.locator(s), s).toBeInViewport({ ratio: 1 });
  const covered = () => page.evaluate(() => { const top = document.querySelector(".top")!, end = top.getBoundingClientRect().right; return [...top.querySelectorAll("button,input")].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > end + 0.5; }); });
  expect(await covered()).toBe(false);
  await page.setViewportSize({ width: 1300, height: 800 }); expect(await covered()).toBe(false); expect(await width()).toBe(900);
  await page.setViewportSize({ width: 1280, height: 800 });
  expect(await width()).toBe(1280); expect((await help(page).boundingBox())!.width).toBe(400);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await help(page).boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });
  await help(page).locator("[data-help=screen]").click(); expect(await fits(page)).toBe(true);
  await page.getByRole("button", { name: "Close the help" }).click();
  await expect(page.locator("#playBtn")).toBeInViewport({ ratio: 1 }); expect(await covered()).toBe(false);
});

test("the welcome screen and the list of keys lead to the help", async ({ page }) => {
  await page.goto("./");
  await page.locator("#welcomeHelp").click();
  await expect(help(page).locator("h1")).toHaveText("Hear something in 5 minutes");
  // The welcome screen can still be used below it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator("#newSong").click(); await showSource(page); await expect(page.locator("[data-clip]").first()).toBeVisible(); await expect(help(page)).toBeVisible();
  await page.getByRole("button", { name: "Close the help" }).click();
  await page.locator(".strip-head + .strip").click(); await page.keyboard.press("?");
  await page.getByRole("button", { name: "Open the keys in the manual" }).click();
  await expect(help(page).locator("h1")).toHaveText("Keys"); await expect(help(page).locator("kbd").filter({ hasText: " / " })).toHaveCount(0);
});

test("an example becomes a song of its own", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(page.locator("[data-song]")).toHaveCount(1);
  await page.locator("#tempo").fill("77"); await page.keyboard.press("Enter"); await expect(page.locator("#saved")).toHaveAttribute("data-saved", "kept");
  await page.locator("#helpBtn").click(); await help(page).locator("[data-help=source]").click(); await help(page).locator("[data-example=first-beat]").click();
  await expect(page.locator("[data-song]")).toHaveCount(2); await expect(page.locator("#tempo")).toHaveValue("100"); await expect(page.locator("#problemsBtn")).toHaveText("No errors");
  await page.locator("[data-song]", { hasText: "Untitled" }).locator("button").first().click(); await expect(page.locator("#tempo")).toHaveValue("77");
  // From a public page. Loading again makes no other one.
  await page.goto("about:blank"); await page.goto("./#example=first-song");
  await expect(page.locator("[data-song]")).toHaveCount(3); await expect(page.locator('[data-clip="A/Lead"]')).toBeVisible(); expect(page.url()).not.toContain("#");
  await page.reload(); await expect(page.locator(".welcome")).toBeVisible(); await expect(page.locator("[data-song]")).toHaveCount(3);
  await page.goto("about:blank"); await page.goto("./#example=no-such-song");
  await expect(page.locator("body")).toContainText("There is no such example"); await expect(page.locator("[data-song]")).toHaveCount(3);
});

test("the steps of the first song lead to a WAV file", async ({ page }) => {
  const button = (name: string) => page.getByRole("button", { name, exact: true }), tab = (name: string) => page.getByRole("tab", { name, exact: true }).click(), clip = (track: string) => page.locator(`[data-clip="A/${track}"]`), dialog = page.locator("dialog[open]");
  const repeat = async (to: string) => { await button("Loop bars").click(); await dialog.getByLabel("First bar").fill("1"); await dialog.getByLabel("Last bar").fill(to); await dialog.getByLabel("How often").selectOption({ label: "To the end of the section" }); await dialog.getByRole("button", { name: "Loop", exact: true }).click(); await expect(dialog).toHaveCount(0); };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("./"); await button("New song Begin with eight empty bars").click(); await showSource(page);
  await page.getByLabel("Tempo").fill("100"); await page.keyboard.press("Enter");
  // Drums
  await clip("Drums").click(); await button("With drums").click();
  const grid = page.getByRole("application", { name: "Drum grid" }), box = (await grid.boundingBox())!;
  for (const [row, steps] of [[1, 9], [5, 13], [1, 3, 5, 7, 9, 11, 13, 15]].entries()) for (const step of steps) await page.mouse.click(box.x + 116 + (step - 0.5) * 14, box.y + 34 + (row + 0.5) * 26);
  await expect(editor(page)).toContainText(/Kick: x\.{7}x\.{7} /); await expect(editor(page)).toContainText(/Snare: \.{4}x\.{7}x\.{3} /); await expect(editor(page)).toContainText(/Hat: (x\.){8} /);
  await repeat("1");
  // Chords and bass
  await button("Chords of A").click();
  for (const [bar, chord] of ["C", "G", "Am", "F"].entries()) { await page.locator(`[data-bar="${bar}"]`).click(); await page.locator(".words", { hasText: "In the key" }).getByRole("button", { name: chord, exact: true }).click(); }
  await page.locator('[data-bar="4"]').click(); await button("Loop the four bars before").click();
  await expect(editor(page)).toContainText("C | G | Am | F | C | G | Am | F |");
  const add = async (name: string, sound: string) => { await page.locator("#addTrack").click(); await dialog.getByLabel("Name").fill(name); await dialog.getByRole("radio", { name: sound, exact: true }).click(); await dialog.getByRole("button", { name: "Add", exact: true }).click(); await expect(clip(name)).toBeVisible(); };
  const fromChords = async (track: string, card: string, macro: string) => { await clip(track).click(); await page.getByRole("menuitem", { name: "From the chords…" }).click(); await page.getByRole("radio", { name: card }).click(); await button("Make the accompaniment").click(); await expect(editor(page)).toContainText(new RegExp(`${track} = chords \\|> ${macro}`)); };
  await fromChords("Keys", "Piano, held", "ChordVoicing"); await add("Bass", "round bass"); await fromChords("Bass", "Bass, held", "BassLine");
  // Melody
  await add("Lead", "soft lead"); await clip("Lead").click(); await tab("Notes"); await button("With notes").click();
  await page.getByRole("combobox", { name: "Length", exact: true }).selectOption("1/2");
  const roll = page.getByRole("application", { name: "Piano roll" }), key = { c4: 60, d4: 62, e4: 64, f4: 65, g4: 67, a4: 69 }, at = (await roll.boundingBox())!;
  for (const [i, note] of (["e4", "g4", "d4", "g4", "c4", "e4", "f4", "a4"] as const).entries()) await page.mouse.click(at.x + 46 + i * 88 + 4, at.y + 34 + (127 - key[note] + 0.5) * 13 - await roll.evaluate((e) => e.scrollTop));
  await repeat("4");
  // Sound
  await page.locator("#volumesBtn").click();
  for (const [name, level] of [["Keys", "-6"], ["Bass", "-3"], ["Lead", "-4"]]) { const db = page.getByRole("spinbutton", { name: `Decibels of ${name}` }); await db.fill(level); await db.press("Enter"); }
  await page.locator('.column[data-channel="Lead"]').click(); await tab("Routing"); await button("Connect Lead to Hall").click();
  await expect(editor(page)).toContainText(/send \{ Hall: /);
  await expect(page.locator("#problemsBtn")).toHaveText("No errors");
  // WAV
  await page.locator("[data-song]").first().getByRole("button", { name: /^Menu of/ }).click(); await page.getByRole("menuitem", { name: "Rename the song" }).click(); await dialog.getByLabel("Name").fill("My song"); await page.keyboard.press("Enter"); await expect(dialog).toHaveCount(0);
  const { name, bytes: wav } = await exported(page);
  expect(name).toBe("My-song-Main.wav");
  let peak = 0;
  for (let i = 44; i + 3 <= wav.length; i += 3) peak = Math.max(peak, Math.abs(wav.readIntLE(i, 3)));
  expect(wav.toString("latin1", 0, 4)).toBe("RIFF"); expect(peak / 2 ** 23).toBeGreaterThan(0.05);
});

test("the public pages", async ({ page, request, browserName }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  await page.goto("manual/"); await expect(page).toHaveURL(/\/manual\/en\/$/);
  await expect(page.locator(".series li")).toHaveCount(5);
  await page.getByRole("link", { name: "日本語" }).click(); await expect(page.locator("html")).toHaveAttribute("lang", "ja");
  for (const l of ["ja", "en"]) for (const id of ids) expect((await request.get(`manual/${l}/${id}/`)).status(), `${l}/${id}`).toBe(200);
  await page.goto("manual/en/first-drums/");
  // Safari goes past links.
  await page.getByRole("button", { name: "Contents", exact: true }).focus(); if (browserName !== "webkit") { await page.keyboard.press("Tab"); await expect(page.locator(".brand")).toBeFocused(); } await page.keyboard.press("Tab"); await expect(page.getByRole("searchbox")).toBeFocused();
  await page.keyboard.type("no sound"); await expect(page.locator("#found a").first()).toHaveAttribute("href", /\/manual\/en\/no-sound\//);
  await page.keyboard.press("Enter"); await expect(page.locator("#found a").first()).toBeFocused(); await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("There is no sound"); expect(page.url()).not.toContain("?");
  await expect.poll(() => page.locator("article img").first().evaluate((i: HTMLImageElement) => { i.scrollIntoView(); return i.naturalWidth; })).toBeGreaterThan(0);
  const ground = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  await page.emulateMedia({ colorScheme: "light" }); expect(await ground()).toBe("rgb(255, 255, 255)");
  await page.emulateMedia({ colorScheme: "dark" }); expect(await ground()).toBe("rgb(12, 34, 51)");
  for (const width of [1280, 390]) { await page.setViewportSize({ width, height: 800 }); for (const at of ["", ...ids.map((id) => `${id}/`)]) { await page.goto(`manual/ja/${at}`); expect(await fits(page, "main"), `${at} at ${width}`).toBe(true); } }
  expect(problems).toEqual([]);
});

test("the contents of the public pages open and close at the left", async ({ page }) => {
  const side = page.locator("#contents"), toggle = page.getByRole("button", { name: "Contents", exact: true }), close = page.getByRole("button", { name: "Close the contents" }), now = side.locator("[aria-current]");
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const at of ["", "reverb/"]) { await page.goto(`manual/en/${at}`); await expect(side).toBeVisible(); await expect(toggle).toHaveAttribute("aria-expanded", "true"); await expect(side.locator("li a")).toHaveCount(ids.length); }
  // The page that is read is in sight, far down the list.
  await expect(now).toHaveText("Reverb"); await expect(now).toBeInViewport(); expect(await page.evaluate(() => scrollY)).toBe(0);
  await toggle.click(); await expect(side).toBeHidden(); await expect(toggle).toHaveAttribute("aria-expanded", "false"); await expect(toggle).toBeFocused();
  // The choice goes on to the next page.
  await page.goto("manual/en/eq/"); await expect(toggle).toHaveAttribute("aria-expanded", "false"); await expect(side).toBeHidden(); await toggle.click(); await expect(side).toBeVisible();
  // On a narrow window it lies over the text, and begins closed.
  await page.setViewportSize({ width: 390, height: 800 }); await expect(side).toBeHidden();
  await page.goto("manual/en/eq/"); await expect(side).toBeHidden(); await toggle.click(); await expect(now).toBeFocused(); await expect(now).toBeInViewport(); expect(await page.locator("main").evaluate((m: HTMLElement) => m.inert)).toBe(true);
  await page.keyboard.press("Escape"); await expect(side).toBeHidden(); await expect(toggle).toBeFocused();
  await toggle.click();
  // Nothing of the list is under the button that closes it.
  await side.evaluate((s) => { s.scrollTop = 0; }); const x = (await close.boundingBox())!, first = (await side.locator("li a").first().boundingBox())!; expect(first.y).toBeGreaterThanOrEqual(x.y + x.height);
  await close.click(); await expect(side).toBeHidden(); await toggle.click(); await page.locator(".veil").click({ position: { x: 370, y: 400 } }); await expect(side).toBeHidden();
  await toggle.click(); await side.getByRole("link", { name: "Reverb", exact: true }).click(); await expect(page.locator("h1")).toHaveText("Reverb"); await expect(side).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 800 }); await expect(side).toBeVisible(); expect(await page.locator("main").evaluate((m: HTMLElement) => m.inert)).toBe(false);
});
test("the top bar of the public pages stays one row", async ({ page }) => {
  for (const [language, find, leave] of [["en", "Search the manual", "Close the search"], ["ja", "マニュアルを検索", "検索を閉じる"]]) {
    await page.goto(`manual/${language}/eq/`); const bar = page.locator(".bar"), seek = page.getByRole("button", { name: find }), field = page.getByRole("searchbox", { name: find });
    for (const width of [1280, 901, 900, 768, 721, 720, 390, 360, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const { height, out, over } = await bar.evaluate((b) => { const r = [...b.querySelectorAll<HTMLElement>(":scope>:not(nav),nav a")].map((e) => e.getBoundingClientRect()).filter((x) => x.width).sort((x, y) => x.left - y.left); return { height: b.clientHeight, out: r.at(-1)!.right > innerWidth, over: r.some((x, i) => i > 0 && x.left < r[i - 1].right - 0.5) }; });
      expect(height, `${language} ${width}`).toBeLessThanOrEqual(64); expect(out || over, `${language} ${width}`).toBe(false);
      await expect(width > 720 ? field : seek).toBeVisible(); if (width > 720) expect((await field.boundingBox())!.width, `${width}`).toBeGreaterThan(120);
    }
    await page.setViewportSize({ width: 390, height: 700 });
    await expect(field).toBeHidden(); await seek.click(); await expect(field).toBeFocused(); await page.keyboard.type("Reverb"); await expect(page.locator("#found a").first()).toBeVisible(); expect(await fits(page, "main")).toBe(true);
    await page.keyboard.press("Escape"); await expect(page.locator("#found")).toBeHidden(); await expect(field).toBeFocused(); await page.keyboard.press("Escape"); await expect(field).toBeHidden(); await expect(seek).toBeFocused();
    await seek.click(); await page.getByRole("button", { name: leave }).click(); await expect(field).toBeHidden();
  }
});
test("the public pages can be read without scripts", async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL }), page = await context.newPage();
  await page.goto("manual/en/quick-start/");
  await expect(page.locator("h1")).toHaveText("Hear something in 5 minutes"); await expect(page.locator("#find")).toBeHidden();
  await page.locator(".beside .after").click(); await expect(page.locator("h1")).toHaveText("Your first song 1: Drums");
  // The contents open by a link where they have no room of their own.
  const side = page.locator("#contents"); await expect(side).toBeVisible(); await page.setViewportSize({ width: 390, height: 800 }); await expect(side).toBeHidden();
  await page.locator("a.menu").click(); await expect(side).toBeVisible(); await page.locator("a.shut").click(); await expect(side).toBeHidden();
  await context.close();
});

test("the help works without a network", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright takes the network from a service worker only in Chromium.");
  await openOffline(page);
  if (await page.locator(".welcome").isVisible()) await page.locator("#samples .card").first().click(); await showSource(page);
  await page.locator("#helpBtn").click(); await help(page).locator("[data-help=first-drums]").click();
  await expect(help(page).locator("h1")).toHaveText("Your first song 1: Drums");
  await expect.poll(() => help(page).locator("article img").first().evaluate((i: HTMLImageElement) => { i.scrollIntoView(); return i.naturalWidth; })).toBeGreaterThan(0);
});

test("each area and each mistake has a way to its page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await sample(page);
  const heading = help(page).locator("h1"), about = async (name: string, to: string) => { const area = page.locator(`[data-about="${name}"]`); await area.click(); await expect(heading, name).toHaveText(to); await page.getByRole("button", { name: "Close the help" }).click(); await expect(area).toBeFocused(); };
  await page.locator('[data-clip$="/Bass"]').first().click();
  const source = await editor(page).innerText();
  for (const [tab, name, to] of [["Notes", "notes", "Write and edit notes"], ["Clip", "clip", "Make and copy clips"], ["Sound and effects", "sound", "Choose an instrument and shape its sound"], ["Routing", "route", "Share reverb and echo with a bus"], ["Automation", "automation", "Change a sound over time"], ["Track settings", "track", "Add and organize tracks"], ["Section settings", "section", "Build a song from sections"], ["Chords", "chords", "Enter chords and build a backing"]]) { await page.getByRole("tab", { name: tab, exact: true }).click(); await about(name, to); }
  for (const [view, to] of [["sections", "Build a song from sections"], ["mixer", "Balance volume and pan"], ["definitions", "Reuse phrases with variables"], ["song", "Set the tempo, meter and key"]]) { await page.locator(view === "sections" ? "[data-arrange=table]" : `[data-view=${view}]`).click(); await about(view, to); }
  expect(await editor(page).innerText()).toBe(source); await expect(page.locator("#undoBtn")).toBeDisabled(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle"); await expect(page.locator("[data-song]")).toHaveCount(0);
  // A mistake leads to its own part of the page, and its line still leads to the source.
  await editor(page).click(); await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("track Lead { sound: SoraotoSynth.soft_lead }\nsection A 1 { Lead { @4 c4 d4 e4 | } }\n");
  await page.locator("#problemsBtn").click(); await page.locator('[data-fix="mistakes#beats"]').click();
  await expect(heading).toHaveText("Correct errors and warnings"); await expect(help(page).locator("#beats")).toBeInViewport();
});

test("a picture that is not kept says so without a network", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "Playwright takes the network from a service worker only in Chromium.");
  await openOffline(page);
  if (await page.locator(".welcome").isVisible()) await page.locator("#samples .card").first().click(); await showSource(page);
  await page.locator("#helpBtn").click(); await help(page).locator("[data-help=mix]").click();
  await expect(help(page).locator("h1")).toHaveText("Balance volume and pan"); await expect(help(page).locator("article")).toContainText("Find the balance");
  // The heading above the picture stays, while the picture may go at any moment.
  await help(page).locator("article h2").first().scrollIntoViewIfNeeded();
  await expect(help(page).locator("article .gone")).toContainText("The mixer with tracks"); await expect(help(page).locator("article img")).toHaveCount(0);
});

test("every figure is there in both languages", () => {
  const figures = (l: string) => readdirSync(new URL(`../../manual/figures/${l}/`, import.meta.url)).sort();
  expect(figures("en")).toEqual(figures("ja")); expect(figures("ja").length).toBeGreaterThan(10);
});
