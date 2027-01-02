// The screens that plugins bring along, on the page with the real threads.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { showSource } from "./start.ts";

const SKETCH = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url));
const SONG = `title: "Sketches"\ntempo: 120\nimport plugin Sketch from "./sketch.wasm"\ntrack Lead { sound: Sketch }\ntrack Keys {\n  sound: SoraotoSynth.ep_keys\n  effects { EQ { }  Delay { } }\n}\nsection A 8 { Lead { @1 c4 | loop { c4 | } } Keys { @1 loop { e4 | } } }\n`;
// The worker that keeps the page for offline use would fetch the plugin from the server, past the tests.
test.use({ serviceWorkers: "block" });

const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" }), source = (page: Page) => page.locator(".cm-content");
/** Adds the track of the open question and shows its sound. The page shows the notes of a new track once the song has it, so that must come first. */
async function added(page: Page) {
  const ask = page.locator("dialog.ask"), name = await ask.locator("input").first().inputValue();
  await ask.locator(".go").click(); await expect(page.locator(".dock .head")).toContainText(`› ${name}`); await page.locator("[data-tab=sound]").click();
}
/** The wasm with another text in its archive, which is stored as it is. */
function changed(from: string, to: string, file = "ui/main.soraotoui") {
  const out = Buffer.from(SKETCH), at = out.lastIndexOf(from);
  expect(at).toBeGreaterThan(0); expect(to.length).toBe(from.length);
  out.write(to, at);
  // The sums of the file in its own header and in the list of the archive.
  const name = Buffer.from(file), head = out.lastIndexOf(name, at) - 30, size = out.readUInt32LE(head + 22), body = out.subarray(head + 30 + name.length, head + 30 + name.length + size);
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
  await expect(page.locator('[data-clip="A/Lead"]')).toBeVisible(); await showSource(page);
}
const show = async (page: Page, track: string) => { await page.locator(`[data-clip="A/${track}"]`).click(); await page.locator("[data-tab=sound]").click(); };
/** The own screen of a plugin brings more buttons, which move those beside them. */
const settled = (page: Page, name: string) => expect(button(device(page, name), "Open large")).toBeVisible();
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

test("the synthesizer shows the settings of its type, and keeps those of the others", async ({ page }) => {
  await open(page); await show(page, "Keys");
  const dev = device(page, "SoraotoSynth"), type = dev.getByRole("combobox", { name: "Type", exact: true }), knob = (name: string) => dev.getByRole("slider", { name, exact: true });
  await expect(type).toHaveValue("wavetable"); await expect(dev.getByText("Oscillator A")).toBeVisible();
  await type.selectOption("tine"); await expect(dev.getByText("Oscillator A")).toHaveCount(0); await knob("Bell").press("ArrowUp");
  await expect.poll(() => text(page)).toMatch(/tine_bell_mix: /);
  await type.selectOption("acoustic_guitar");
  await expect(knob("Pick position")).toBeVisible(); await expect(knob("Bell")).toHaveCount(0); await expect(dev.getByText("Pedals")).toHaveCount(0);
  await dev.getByRole("tab", { name: "Strum", exact: true }).click(); await knob("Speed").press("ArrowUp");
  await expect.poll(() => text(page)).toMatch(/guitar_strum_speed: /);
  // The knobs are pictures, which only the package of the plugin has. A cut in them shows the color of the type.
  await expect(knob("Speed").locator(".ui-sprite")).toHaveCSS("background-color", "rgb(240, 166, 58)");
  // Its words can be read whatever the theme of the page is.
  await page.evaluate(() => { document.documentElement.dataset.theme = "light"; });
  const light = await knob("Speed").locator("span").evaluate((el) => { const g = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!; g.fillStyle = getComputedStyle(el).color; g.fillRect(0, 0, 1, 1); return g.getImageData(0, 0, 1, 1).data[1]; });
  expect(light).toBeGreaterThan(130);
  await type.selectOption("tine");
  await expect(knob("Bell")).toBeVisible(); expect(await text(page)).toMatch(/tine_bell_mix: [^]*guitar_strum_speed: |guitar_strum_speed: [^]*tine_bell_mix: /);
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
  // The message while it is being added has the name, too. Only the list has what is kept.
  await expect(dev.locator(".ui-files li", { hasText: "m.bin" })).toBeVisible();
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

test("one list of presets, which changes the type of the sound, also after the user chose a type", async ({ page }) => {
  await open(page); await show(page, "Keys");
  const dev = device(page, "SoraotoSynth"), type = dev.getByRole("combobox", { name: "Type", exact: true }), list = dev.getByRole("combobox", { name: /presets?/i });
  await expect(list).toHaveCount(1);
  for (const [preset, model] of [["concert_grand", "concert_grand"], ["airy_pad", "wavetable"], ["violin", "bowed"]]) {
    await type.selectOption("pluck"); await expect.poll(() => text(page)).toContain("engine_model: pluck");
    const before = await text(page);
    await list.selectOption(preset); await expect(type).toHaveValue(model); await expect(list).toHaveValue(preset);
    expect(await text(page)).toMatch(new RegExp(`sound: SoraotoSynth\\.${preset}\\n`));
    await page.keyboard.press("ControlOrMeta+z"); await expect(type).toHaveValue("pluck"); expect(await text(page)).toBe(before);
  }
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
  test.skip(project.name.endsWith("webkit") || (project.name === "plugin" && !!process.env.CI), "it cannot be silenced, or has no output for sound");
  await open(page); await show(page, "Lead");
  const dev = device(page, "Sketch"), beat = async () => Number(await page.locator("#bar").inputValue()) * 4 + Number(await page.locator("#beat").inputValue());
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
  const eq = device(page, "EQ"), delay = device(page, "Delay"), synth = device(page, "SoraotoSynth");
  // Its pictures come with the plugin, and then the cards below it move.
  await expect(synth.locator(".ui-screen")).toBeVisible();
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

test("the drums are struck on their picture, on a wide and a narrow page", async ({ page }) => {
  await open(page, SKETCH, `${SONG.replace("section A", "track Beat { sound: SoraotoDrums }\nsection A").trimEnd().replace(/\}$/, "Beat { @4 Kick: x... | } }")}\n`); await show(page, "Beat");
  const drums = device(page, "SoraotoDrums"), spot = (name: string) => drums.getByRole("button", { name, exact: true }), panel = (name: string) => drums.getByRole("group", { name, exact: true }), before = await text(page);
  await expect(spot("Snare")).toHaveAttribute("aria-pressed", "true"); await expect(panel("Snare / Rim / Clap")).toBeVisible();
  for (const width of [1400, 390]) {
    await page.setViewportSize({ width, height: 900 }); await spot("Kick").scrollIntoViewIfNeeded();
    // Where the picture shows the drum is where it can be pressed.
    const picture = drums.locator(".ui-layer"), area = (await picture.boundingBox())!;
    const press = async (x: number, y: number) => { await picture.evaluate((e, y) => { const s = e.getBoundingClientRect(), box = document.querySelector(".dock")!.getBoundingClientRect(); let p = e.parentElement; while (p && !(p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY))) p = p.parentElement; p?.scrollBy(0, s.top + s.height * y - (box.top + box.height * 0.6)); }, y); const now = (await picture.boundingBox())!; await page.mouse.click(now.x + now.width * x, now.y + now.height * y); };
    expect(area.width / area.height).toBeCloseTo(2, 1);
    await press(0.52, 0.85); await expect(spot("Kick")).toHaveAttribute("aria-pressed", "true"); await expect(panel("Kick")).toBeVisible(); await expect(spot("Snare")).toHaveAttribute("aria-pressed", "false");
    await press(0.28, 0.13); await expect(spot("Ride")).toHaveAttribute("aria-pressed", "true"); await expect(panel("Cymbals")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await button(drums, "More").click(); await spot("Triangle").press("Enter"); await expect(panel("Percussion")).toBeVisible();
  expect(await text(page), "striking changes nothing in the song").toBe(before);
  await page.setViewportSize({ width: 1400, height: 900 }); await panel("Percussion").getByRole("slider", { name: "Tune" }).press("ArrowUp"); await expect.poll(() => text(page)).toMatch(/SoraotoDrums \{ perc_tune: /);
});

const plugins = (page: Page) => page.locator("[data-shows=plugins]").click();
const user = (page: Page) => page.locator("[data-folder=user]"), ID = "soraoto.example.sketch";
const choose = async (page: Page, what: Locator, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), what.click()]); await chooser.setFiles(files); };
const wasm = (buffer = SKETCH, name = "any name.wasm") => ({ name, mimeType: "application/wasm", buffer });

test("a plugin and its files go into Plugins, into a song, and out again", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0);
  await plugins(page); await choose(page, page.locator("#addPlugin"), wasm()); const plug = user(page).locator(`[data-home="user:${ID}"]`), menu = button(plug, "Menu of Example Sketch"); await expect(plug).toContainText("Not used");
  await expect(user(page)).toContainText("Only on this device");
  const facts = page.locator("dialog.ask"); await page.locator("[data-folder=standard] [data-plugin-id] > button").first().click(); await expect(facts).toContainText("SHA-256"); await expect(facts.getByRole("button")).toHaveText(["Read in the manual", "Close"]);
  await button(facts, "Read in the manual").click(); await expect(facts).toBeHidden(); await expect(page.locator("#help h1")).not.toBeEmpty(); await page.keyboard.press("Escape"); await expect(page.locator("#help")).toHaveCount(0);
  // The manual has no page about a plugin of others.
  await menu.click(); await page.getByRole("menuitem", { name: "About", exact: true }).click(); await expect(facts.getByRole("button")).toHaveText(["Copy", "Add to the song", "Close"]); await button(facts, "Close").click();
  await menu.click(); await page.getByRole("menuitem", { name: "Use in a new track" }).click(); await page.locator("dialog.ask input").first().fill("Drawn"); await added(page);
  await expect.poll(() => text(page)).toContain(`import plugin ExampleSketch from ${ID}`); expect(await text(page)).toMatch(/track Drawn \{\s*sound: ExampleSketch/); await expect(plug).toContainText("Used by 1 song");
  const dev = device(page, "ExampleSketch"); await dev.getByRole("tab", { name: "More" }).click();
  await choose(page, button(dev, /^Add a file/), { name: "m.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(64, 200) }); await button(dev, "Play this model").click();
  await expect.poll(async () => (await page.locator(".cm-content").textContent())).toMatch(/slots \{\s*models \{\s*"m\.bin": "sha256:/);
  // What leaves the page does not name the files of the user.
  expect((await saved(page)).name).toMatch(/\.soraoto$/);
  await plug.locator("summary").first().click(); await expect(plug.locator('[data-file="models/m.bin"]')).toContainText("64 B");
  await expect.poll(() => page.locator("#saved").getAttribute("data-saved")).toBe("kept"); await page.reload(); await page.getByRole("dialog").locator(".card").first().click(); await expect(plug).toContainText("Used by 1 song"); await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  await menu.click(); await page.getByRole("menuitem", { name: "Switch off" }).click(); await expect(page.locator("#problemsBtn")).not.toHaveText(/No errors/); await menu.click(); await page.getByRole("menuitem", { name: "Switch on" }).click(); await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  // It says who uses it before it goes. Its files stay, and are there when it comes back.
  await menu.click(); await page.getByRole("menuitem", { name: /Remove|Delete/ }).click(); await expect(page.locator("dialog.ask")).toContainText("1 song(s) use it"); await page.locator("dialog.ask .go").click();
  await expect(page.locator("#problemsBtn")).not.toHaveText(/No errors/); await expect(menu).toHaveCount(0); await expect(plug.locator("[data-file]")).toHaveCount(1);
  await choose(page, page.locator("#addPlugin"), wasm()); await expect(page.locator("#problemsBtn")).toHaveText(/No errors/); await expect(menu).toBeVisible(); await expect(plug.locator("[data-file]")).toHaveCount(1);
  await choose(page, page.locator("#addPlugin"), wasm(Buffer.from("nothing"))); await expect(page.getByText(/neither/).first()).toBeVisible(); await expect(user(page).locator(".plug")).toHaveCount(1);
});

test("what a plugin is and its licenses can be read without the network", async ({ page, context }) => {
  // The plugin puts HTML into its license.
  const bad = Buffer.from(SKETCH), was = "Permission is hereby granted, free of charge"; let at = -1; while ((at = bad.indexOf(was, at + 1)) >= 0) bad.write("<img src=x onerror=document.title='broken'> ", at);
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); await choose(page, page.locator("#addPlugin"), wasm(bad)); const plug = user(page).locator(`[data-home="user:${ID}"]`), menu = button(plug, "Menu of Example Sketch"), about = page.locator("dialog.ask"), parts = about.locator(".licenses details");
  await expect(plug).toBeVisible(); await expect(page.locator("[data-folder=standard] [data-plugin-id]")).toHaveCount(2, { timeout: 20_000 });
  await menu.click(); await page.getByRole("menuitem", { name: "Switch off" }).click();
  await context.setOffline(true);
  await menu.click(); await page.getByRole("menuitem", { name: "About" }).click(); await expect(parts).toHaveCount(2); await expect(parts.first()).toContainText("Example Sketch (MIT)"); await expect(parts.nth(1)).toContainText("Rust standard library (MIT)");
  await about.locator("[data-part=licenses] > summary").click(); await parts.first().locator("summary").click(); await expect(parts.first().locator("pre")).toContainText("<img src=x onerror="); await expect(about.locator("img")).toHaveCount(0); expect(await page.title()).not.toBe("broken"); await button(about, "Close").click();
  // A long text comes from the archive.
  await page.locator('[data-plugin-id="net.puchinya.soraotodsl.soraoto-synth"] > button').first().click(); await expect(parts).toHaveCount(3); await about.locator("[data-part=licenses] > summary").click(); await parts.nth(1).locator("summary").focus(); await page.keyboard.press("Enter");
  await expect(parts.nth(1)).toContainText("Alexander Holm"); await expect(parts.nth(1).locator("pre")).toContainText("Attribution 3.0 Unported"); await expect(parts.nth(2)).toContainText("Rust standard library (MIT)");
  await page.setViewportSize({ width: 390, height: 780 }); expect(await about.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); await button(about, "Close").click();
});

test("everything about a plugin is in one dialog", async ({ page }) => {
  // Not every browser lets a test read the clipboard.
  await page.addInitScript(() => { let text = ""; Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { text = t; }, readText: async () => text } }); }); const copied = () => page.evaluate(() => navigator.clipboard.readText());
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); await choose(page, page.locator("#addPlugin"), wasm(SKETCH));
  const facts = page.locator("dialog.ask"), menu = button(user(page).locator(`[data-home="user:${ID}"]`), "Menu of Example Sketch"), part = (name: string) => facts.locator(`[data-part=${name}]`), look = async () => { await menu.click(); await page.getByRole("menuitem", { name: "About" }).click(); await expect(facts).toBeVisible(); };
  await look(); await expect(facts.locator(".facts > details[open]")).toHaveCount(1); await expect(part("import")).toHaveAttribute("open", "");
  const line = `import plugin ExampleSketch from ${ID}`; await expect(part("import")).toContainText(line); await button(part("import"), "Copy").click(); await expect(facts.locator("[role=status]")).toContainText("Copied"); expect(await copied()).toBe(line);
  // The song gets it once, and then the dialog has the name of the song.
  await button(part("import"), "Add to the song").click(); await expect(part("import")).toContainText("the name in this song"); await expect(button(part("import"), "Add to the song")).toHaveCount(0);
  // Parameters: a list on a computer, with the text that a song takes.
  await part("parameters").locator("summary").click(); const rows = part("parameters").locator("tbody tr"), all = await rows.count(); expect(all).toBeGreaterThan(1); await rows.first().getByRole("button").click(); expect(await copied()).toMatch(/^\w[\w.]*: \S+$/);
  const first = (await rows.first().getAttribute("data-line"))!, find = part("parameters").getByRole("searchbox"); await find.fill(first); await find.press("Enter"); await expect(facts).toBeVisible(); await expect(rows.first()).toHaveAttribute("data-line", first); await find.fill("nothing like it"); await expect(part("parameters")).toContainText("Nothing found"); await find.fill("");
  await part("parameters").locator("[data-view=cards]").click(); await expect(part("parameters").locator(".card-of")).toHaveCount(all); await expect(rows).toHaveCount(0); await part("parameters").locator("[data-view=list]").click();
  await part("state").locator("summary").click(); await expect(part("state").locator("tbody tr")).not.toHaveCount(0); await part("details").locator("summary").click(); await expect(part("details")).toContainText("SHA-256");
  for (const width of [900, 390]) { await page.setViewportSize({ width, height: 780 }); expect(await facts.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); }
  await button(facts, "Close").click(); await page.setViewportSize({ width: 1280, height: 720 }); await expect(source(page)).toContainText(line);
});

test("the lists about a plugin begin as cards on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await page.goto("./"); await expect(page.locator("#newSong")).toBeVisible(); await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator("#newSong").click(); await showSource(page); await plugins(page); await page.locator("[data-folder=standard] [data-plugin-id] > button").first().click();
  const parameters = page.locator("dialog.ask [data-part=parameters]"); await expect(page.locator("dialog.ask")).toContainText("needs no import"); await parameters.locator("summary").click(); await expect(parameters.locator(".card-of").first()).toBeVisible(); await expect(parameters.locator("table")).toHaveCount(0);
});

for (const [where, size] of [["a computer", { width: 1280, height: 800 }], ["a narrow pane", { width: 1000, height: 800 }], ["a phone", { width: 390, height: 780 }]] as const) test(`the screen of a plugin moves no button of its card on ${where}`, async ({ page }) => {
  let free = () => {}; const held = new Promise<void>((done) => { free = done; });
  await page.route(/soraoto-synth\/plugin/, async (route) => { await held; await route.continue(); });
  await page.setViewportSize(size); await open(page); await show(page, "Keys");
  const card = device(page, "SoraotoSynth"), header = card.locator("header"), places = () => Promise.all(["About SoraotoSynth", "Listen", "Change the instrument"].map((name) => button(card, name).boundingBox()));
  await expect(button(card, "About SoraotoSynth")).toBeVisible(); await expect(button(card, "Open large")).toHaveCount(0); const before = await places();
  free(); await settled(page, "SoraotoSynth"); expect(await places()).toEqual(before);
  expect(await header.evaluate((e) => [e, ...e.children].every((x) => x.scrollWidth <= x.clientWidth))).toBe(true);
});
test("the guide of an instrument is formatted", async ({ page }) => {
  await open(page); await show(page, "Keys"); await settled(page, "SoraotoSynth"); await button(device(page, "SoraotoSynth"), "About SoraotoSynth").click(); const about = page.locator("dialog.ask"), guide = about.locator(".guide"); await expect(about).toBeVisible(); await about.locator("[data-part=guide] > summary").click();
  await expect(guide.locator("h3").first()).toHaveText("Instruments by name"); await expect(guide.locator("table").first().locator("th")).toHaveText(["Family", "Presets"]); await expect(guide.locator("pre").first()).toContainText("track Pad {"); await expect(guide).not.toContainText("```");
  for (const width of [900, 390]) { await page.setViewportSize({ width, height: 780 }); expect(await about.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true); }
});

test("a guide from anyone cannot bring HTML or scripts", async ({ page }) => {
  const was = "Smooth lists sound soft. A jump between two neighbours adds brightness.";
  await open(page, changed(was, "<img src=x onerror=document.title='broken'> [a](javascript:alert)".padEnd(was.length), "docs/guide.md"));
  await show(page, "Lead"); await settled(page, "Sketch"); await button(device(page, "Sketch"), "About Sketch").click(); const guide = page.locator("dialog.ask .guide");
  await expect(guide.locator("p").last()).toContainText("<img src=x onerror="); await expect(guide.locator("img, a")).toHaveCount(0); expect(await page.title()).not.toBe("broken");
});

test("an effect inside the player has the license of the player", async ({ page }) => {
  await open(page); await show(page, "Keys"); await button(device(page, "Delay"), "About Delay").click(); await expect(page.locator("dialog.ask .licenses")).toContainText("license of the app"); await expect(page.locator("dialog.ask .licenses details")).toHaveCount(0);
});

test("a plugin writes into its own folder, and another song reads it", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); await choose(page, page.locator("#addPlugin"), wasm()); const plug = user(page).locator(`[data-home="user:${ID}"]`), dev = device(page, "ExampleSketch");
  const use = async () => { await button(plug, "Menu of Example Sketch").click(); await page.getByRole("menuitem", { name: "Use in a new track" }).click(); await added(page); await dev.getByRole("tab", { name: "More" }).click(); };
  await use(); await button(dev, "Store the wave").click(); await expect(button(dev, "Stored wave")).toBeVisible(); await expect(page.locator("dialog.ask")).toBeHidden();
  await plug.locator("summary").first().click(); await expect(plug.locator('[data-file="waves/last.wave"]')).toContainText("128 B");
  await page.locator("[data-shows=project]").click(); await expect(user(page)).toHaveCount(0); await page.locator(".explorer > .line").first().click(); await expect.poll(() => text(page)).not.toContain("ExampleSketch"); await page.locator("[data-shows=project]").press("ArrowRight"); await expect(page.locator("[data-shows=plugins]")).toBeFocused();
  await use(); await button(dev, "Stored wave").click(); await expect.poll(() => page.locator(".cm-content").textContent()).toContain("wave:");
  await button(dev, "Forget it").click(); await expect(plug.locator("[data-file]")).toHaveCount(0); await expect(button(dev, "Stored wave")).toHaveCount(0);
});

test("the plugins of the player come once, and the next visit uses what is there", async ({ page }) => {
  const asked: string[] = []; page.on("request", (r) => { if (/(soraoto-synth|soraoto-drums)\/plugin\.soraotoplug/.test(r.url())) asked.push(r.url()); });
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); const standard = page.locator("[data-folder=standard]"); /* One for each track of the new song. They come one after the other. */ const n = 2; await expect(standard.locator("[data-plugin-id]")).toHaveCount(n, { timeout: 20_000 });
  await page.waitForTimeout(500); expect(asked.length).toBe(new Set(asked).size); const first = asked.length; expect(first).toBeGreaterThan(0);
  await expect.poll(() => page.locator("#saved").getAttribute("data-saved")).toBe("kept"); await page.reload(); await expect(standard.locator("[data-plugin-id]")).toHaveCount(n); await page.waitForTimeout(2500); expect(asked.length).toBe(first);
  await page.getByRole("dialog").locator(".card").first().click(); await button(standard, /^Menu of/).first().click(); await expect(page.getByRole("menuitem")).toHaveText(["About"]);
});

test("a file of 100 MB is kept once and read in parts", async ({ page }) => {
  const path = test.info().outputPath("big.bin"), bytes = Buffer.alloc(100 << 20, 128); bytes.fill(228, bytes.length - 32); writeFileSync(path, bytes);
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); await choose(page, page.locator("#addPlugin"), wasm()); const plug = user(page).locator(`[data-home="user:${ID}"]`);
  await button(plug, "Menu of Example Sketch").click(); await page.getByRole("menuitem", { name: "Use in a new track" }).click(); await added(page);
  const dev = device(page, "ExampleSketch"); await dev.getByRole("tab", { name: "More" }).click(); await choose(page, button(dev, /^Add a file/), path); await expect(dev.getByText("100.0 MB")).toBeVisible({ timeout: 30_000 });
  await button(dev, "Play this model").click(); await expect.poll(() => page.locator(".cm-content").textContent(), { timeout: 20_000 }).toContain('"big.bin": "sha256:');
  const kept = await page.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open("soraoto"); q.onsuccess = () => r(q.result); }); const all = await new Promise<{ body: Blob }[]>((r) => { const q = db.transaction("bodies").objectStore("bodies").getAll(); q.onsuccess = () => r(q.result); }); db.close(); return all.filter((b) => (b.body.size ?? (b.body as unknown as ArrayBuffer).byteLength) > 9e7).length; }); expect(kept).toBe(1);
});

test("a plugin screen speaks Japanese", async ({ browser }) => {
  const page = await (await browser.newContext({ locale: "ja-JP" })).newPage();
  await open(page); await show(page, "Lead");
  await expect(button(device(page, "Sketch"), "録音する")).toBeVisible(); await expect(device(page, "Sketch").getByRole("tab", { name: "波形" })).toBeVisible();
  await page.context().close();
});

/** The site offers the plugin Example Singer. `hits` are its downloads. */
async function offerSinger(page: Page) {
  const hits: string[] = [];
  const pkg = readFileSync(new URL("../../../build/engine/singer.soraotoplug", import.meta.url));
  const sha256 = createHash("sha256").update(pkg).digest("hex");
  const offer = {
    id: "soraoto.example.singer", name: "example-singer", displayName: "Example Singer", descriptions: { en: "Example offered singing plugin" },
    category: "vocal", kind: "instrument", format: "soraotoplug", author: "Soraoto", version: "0.1.0",
    license: "MIT", keywords: ["vocal"], size: pkg.length, sha256,
    source: { source: "github-release", repo: "puchinya/example-singer", tag: "v0.1.0", asset: "singer.soraotoplug" },
    manual: "diffsinger",
  };
  const marketplace = { name: "soraoto-official", owner: { name: "Soraoto", url: "https://github.com/puchinya/soraoto_dsl" }, plugins: [offer] };
  await page.route("**/plugins/marketplace.json", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(marketplace) }));
  await page.route(`**/plugins/marketplace/${sha256}`, (r) => {
    hits.push(sha256);
    return r.fulfill({ status: 200, contentType: "application/zip", headers: { "Cross-Origin-Resource-Policy": "same-origin", "Content-Length": String(pkg.length) }, body: pkg });
  });
  return { hits, sha256 };
}

test("an offered plugin can be downloaded from the Plugins tab and used with its renderer", async ({ page }) => {
  const { hits, sha256 } = await offerSinger(page);
  await page.goto("./");
  await page.locator("#newSong").click(); await showSource(page);
  await plugins(page);
  const offered = page.locator("[data-folder=offered]");
  await expect(offered.locator('[data-offered-id="soraoto.example.singer"]')).toBeVisible();
  expect(hits.length).toBe(0);
  await offered.locator('[data-offered-id="soraoto.example.singer"] > .item > button').first().click();
  await expect(page.locator("dialog.ask")).toContainText("Example Singer 0.1.0");
  await expect(page.locator("dialog.ask")).toContainText(sha256);
  await button(page.locator("dialog.ask"), "Close").click();
  await offered.locator('[data-download="soraoto.example.singer"]').click();
  await expect(offered.locator('[data-offered-id="soraoto.example.singer"]')).toContainText("Installed", { timeout: 20_000 });
  expect(hits.length).toBe(1);
  const plug = user(page).locator('[data-home="user:soraoto.example.singer"]');
  await expect(plug).toBeVisible();
  await button(plug, "Menu of Example Singer").click();
  await page.getByRole("menuitem", { name: "Use in a new track" }).click();
  await added(page);
  await expect.poll(() => text(page)).toContain('import plugin ExampleSinger from soraoto.example.singer');
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
});

test("a plugin that a song lacks can be downloaded where the error is", async ({ page }) => {
  const { hits } = await offerSinger(page), write = async (id: string) => { await source(page).click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(`import plugin Singer from ${id}\ntrack A { sound: Singer }\nsection S 1 { A { @1 c4 | } }\n`); };
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(source(page)).toBeVisible();
  // One that the site does not offer has no button.
  await write("a.b"); await expect(page.locator("#problemsBtn")).toHaveText("Errors: 1"); await page.locator("#problemsBtn").click(); await expect(page.locator("#problems")).toContainText("a.b is not installed"); await expect(page.locator("#problems .offer")).toHaveCount(0);
  await write("soraoto.example.singer");
  const get = button(page.locator("#problems"), "Download Example Singer"); await expect(get).toBeVisible(); await page.waitForTimeout(500); expect(hits.length).toBe(0);
  await get.click(); await expect(page.locator("#problemsBtn")).not.toHaveText(/Errors/, { timeout: 20_000 }); await expect(get).toHaveCount(0); expect(hits.length).toBe(1);
});

test("the editor offers the IDs of installed plugins", async ({ page }) => {
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await plugins(page); await choose(page, page.locator("#addPlugin"), wasm()); const plug = user(page).locator(`[data-home="user:${ID}"]`), list = page.getByRole("listbox"); await expect(plug).toBeVisible();
  await source(page).click(); await page.keyboard.press("ControlOrMeta+Home"); await page.keyboard.type("import plugin Mine from s"); await expect(list.getByRole("option")).toHaveText([`${ID}Example Sketch`]);
  await page.waitForTimeout(200); await page.keyboard.press("Enter"); await expect(list).toHaveCount(0); await page.keyboard.press("Enter"); await expect.poll(() => text(page)).toContain(`import plugin Mine from ${ID}`); await expect(page.locator("#problemsBtn")).not.toHaveText(/Errors/);
  // One that is switched off cannot be used.
  await button(plug, "Menu of Example Sketch").click(); await page.getByRole("menuitem", { name: "Switch off" }).click(); await source(page).click(); await page.keyboard.press("ControlOrMeta+Home"); await page.keyboard.type("import plugin Two from s"); await page.waitForTimeout(600); await expect(list).toHaveCount(0);
});
