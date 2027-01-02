// Audio files in a song: taking them in, placing, playing and exporting them, and what a saved file holds.
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { filesIn } from "../../../engine/ui/archive.ts";
import { type WaveOptions, waveOf } from "../wave.ts";
import { complains } from "./complaints.ts";
import { exported } from "./export.ts";
import { showSource } from "./start.ts";

const RATE = 48000, FRAMES = 60_000, value = (i: number, c: number) => 0.5 * Math.sin((i * (c + 1)) / 20);
const file = async (name: string, more: Partial<WaveOptions> = {}) => ({ name, mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "f32", channels: 2, frames: FRAMES, sampleRate: RATE, value, ...more }).arrayBuffer()) });
const SONG = `title: "Take"\ntempo: 120\nmeter: 4/4\n\ntrack Voice {\n}\n\ntrack Keys {\n  sound: SoraotoSynth.concert_grand\n}\n\nsection A 2 {\n}\nsection B 2 {\n}\n`;
const cell = (page: Page, name: string) => page.locator(`[data-clip="${name}"]`), item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).click();
const status = (page: Page, text: string | RegExp) => expect(page.locator("#status")).toContainText(text, { timeout: 20_000 }), wrong = (page: Page, text: string | RegExp) => expect(page.locator("#banner")).toContainText(text, { timeout: 20_000 });
async function choose(page: Page, click: () => Promise<void>, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click()]); await chooser.setFiles(files); }
const open = (page: Page, name: string, buffer: Buffer) => choose(page, () => page.locator(".explorer .line").nth(1).click(), { name, mimeType: "application/octet-stream", buffer });
async function saved(page: Page) { const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("ControlOrMeta+Shift+s")]); return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }; }
const roll = (page: Page) => page.getByRole("application", { name: "Audio track editor" }), tool = (page: Page, name: string) => page.locator(".audio-tools").getByRole("button", { name, exact: true });
/** A setting of the chosen clips, beside the waves. */
const field = (page: Page, label: string) => page.locator(".inspector label.fr", { has: page.getByText(label, { exact: true }) }).locator("input,select");
async function put(page: Page, label: string, text: string) { const f = field(page, label); await f.fill(text); await f.press("Enter"); await f.blur(); }
/** Opens the first clip with all of its settings. */
async function details(page: Page) { await roll(page).focus(); await page.keyboard.press("Escape"); await page.keyboard.press("ArrowDown"); await page.locator(".inspector summary").click(); await expect(field(page, "Transpose")).toBeVisible(); }
const clipsIn = async (page: Page) => (await page.locator(".cm-content").innerText()).split("\n").map((l) => l.trim()).filter((l) => /^\d+\.\d+.*\.wv/.test(l));
/** 44 pixels are a quarter note. The scale has 46, the ruler 34, and a row begins 8 below the last one with a line of 22 for the name. */
async function pointer(page: Page) {
  await expect(roll(page)).toBeVisible();
  const box = (await roll(page).boundingBox())!, x = (beat: number) => box.x + 46 + beat * 44, name = box.y + 34 + 8 + 11, waves = box.y + box.height - 24;
  const drag = async (from: number, to: number, y = name, key?: "Alt" | "ControlOrMeta") => { await page.mouse.move(x(from), y); await page.mouse.down(); if (key) await page.keyboard.down(key); await page.mouse.move(x((from + to) / 2), y); await page.mouse.move(x(to), y); await page.mouse.up(); if (key) await page.keyboard.up(key); };
  return { x, name, waves, drag };
}
/** The samples of a WAV with 32-bit floats, one after the other. */
function floats(bytes: Buffer) { const at = bytes.indexOf("data") + 8; return new Float32Array(new Uint8Array(bytes.subarray(at, at + bytes.readUInt32LE(at - 4))).buffer); }

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
  await page.goto("./");
  await choose(page, () => page.locator(".starts button").nth(1).click(), { name: "take.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) });
  await expect(cell(page, "A/Voice")).toBeVisible(); await showSource(page);
});
test.afterEach(({ page }) => { expect((page as unknown as { problems: string[] }).problems).toEqual([]); });

test("a WAV goes into a clip, plays, and is exported as it was", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("夏 声.wav"));
  await status(page, "Placed 夏 声.wv on Voice in A");
  await expect(page.locator(".cm-content")).toContainText('1.1 "audio/夏 声.wv"');
  await expect(page.locator("[data-asset]")).toHaveAttribute("data-asset", "audio/夏 声.wv");
  await expect(cell(page, "A/Voice").locator("path.sounds")).toHaveCount(1);
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  const all = floats((await exported(page, { "Bit depth": "32" })).bytes);
  for (let i = 0; i < FRAMES; i += 7) for (const c of [0, 1]) if (all[i * 2 + c] !== Math.fround(value(i, c))) throw new Error(`frame ${i}: ${all[i * 2 + c]} is not ${Math.fround(value(i, c))}`);
  // The song has 8 seconds, and the export waits a little for what still sounds.
  expect(all.length / 2).toBe(9.9 * RATE);
  // It sounds in the page, too.
  await page.locator("#playBtn").click();
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing", { timeout: 40_000 });
  await expect.poll(() => page.locator(".vu i").evaluateAll((l) => l.some((m) => parseFloat(getComputedStyle(m).getPropertyValue("--l")) > 5)), { timeout: 20_000 }).toBe(true);
  // A second file goes in while the song plays.
  await tool(page, "Add an audio file").click(); await choose(page, () => item(page, "Choose a file"), await file("b.wav", { kind: "s16", channels: 1, frames: 1000 }));
  await status(page, "Placed b.wv");
  await expect.poll(() => clipsIn(page)).toHaveLength(2);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await page.locator("#stopBtn").click();
});

test("the beats of a file follow the tempo of the song, and an edit is heard while it plays", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  // A click each half of a second is a beat at 120, and the song has 120. At 150 they come after 0.4 s.
  await choose(page, () => item(page, "Add an audio file"), await file("beat.wav", { frames: 4 * RATE, value: (i) => (i % 24000 < 300 ? 0.8 * Math.sin((i % 24000) * 0.3) * Math.exp(-(i % 24000) / 60) : 0) }));
  await status(page, "Placed"); await details(page);
  const code = page.locator(".cm-content");
  await put(page, "File tempo", "96");
  await expect(code).toContainText('"audio/beat.wv" { source_tempo: 96 }');
  const all = floats((await exported(page, { "Bit depth": "32" })).bytes), clicks: number[] = [];
  // The 4 s get 3.2 s, so 8 clicks are 0.4 s apart.
  for (let i = 0; i < 3.2 * RATE; i++) if (Math.abs(all[2 * i]) > 0.2 && (!clicks.length || i - clicks.at(-1)! > 9600)) clicks.push(i);
  expect(clicks.length).toBe(8);
  clicks.forEach((at, n) => expect(Math.abs(at - n * 0.4 * RATE)).toBeLessThan(0.006 * RATE));
  expect(all.subarray(2 * 3.25 * RATE).every((v) => Math.abs(v) < 1e-3)).toBe(true);
  await page.locator("#playBtn").click();
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing", { timeout: 40_000 });
  await put(page, "Transpose", "5"); await put(page, "Formant", "-4");
  await expect(code).toContainText("source_tempo: 96  transpose: 5st  formant: -4st }");
  await expect.poll(() => page.locator(".vu i").evaluateAll((l) => l.some((m) => parseFloat(getComputedStyle(m).getPropertyValue("--l")) > 5)), { timeout: 20_000 }).toBe(true);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await expect(page.locator("#status")).not.toContainText("could not");
  await page.locator("#stopBtn").click(); await status(page, "Stopped");
  // What is not possible stays out of the song, and the screen says why.
  await put(page, "File tempo", "40"); await wrong(page, "this gets 0.33 times as long, and 0.5 to 2 is possible"); await expect(code).toContainText("source_tempo: 96");
});

test("the details change a clip", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav"));
  await status(page, "Placed"); await details(page);
  const code = page.locator(".cm-content"), warning = page.locator(".inspector [role=status]"), slider = page.locator(".inspector input[type=range]");
  for (const [label, text] of [["Gain", "-6"], ["File start", "0.25"], ["Fade-in", "10ms"], ["Position", "1.2"]]) await put(page, label, text);
  await field(page, "Fade-in curve").selectOption("equal_power"); await field(page, "Reverse").selectOption("true");
  await expect(code).toContainText('1.2 "audio/x.wv" { gain: -6db  source_start: 0.25s  reverse: true  fade_out { duration: 0.01s  curve: equal_power } }');
  await field(page, "Reverse").selectOption(""); await field(page, "Loop").selectOption("infinite");
  // It goes on to the end of its section.
  await expect(code).toContainText('source_start: 0.25s  fade_in { duration: 0.01s  curve: equal_power }  loop { repeat: infinite }  length: 7/4 }');
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  await field(page, "Loop").selectOption(""); await expect(code).toContainText("curve: equal_power } }");
  // The slider and the number are one value, and a whole move of it is one step back.
  await expect(slider).toHaveValue("-6"); await slider.focus(); await page.keyboard.press("ArrowRight"); await expect(code).toContainText("gain: -5.5db"); await expect(field(page, "Gain")).toHaveValue("-5.5db");
  await slider.dblclick({ position: { x: 5, y: 5 } }); await expect(code).not.toContainText("gain:"); await field(page, "Mute").selectOption("true"); await expect(code).toContainText("mute: true"); await field(page, "Mute").selectOption("");
  await put(page, "Length", "0.5s"); await expect(code).toContainText("length: 1/4"); await put(page, "Length", ""); await expect(code).not.toContainText("length:");
  // Its length follows the tempo of the song or a number, and its pitch and formants change alone. One second of the file is used.
  for (const [label, text] of [["Bars in the file", "0.25"], ["Transpose", "-3"], ["Formant", "1.5st"]]) await put(page, label, text);
  await expect(code).toContainText("source_tempo: 60  transpose: -3st  formant: 1.5st }");
  await expect(field(page, "Time stretch")).toBeDisabled(); await expect(warning).toContainText("Outside of 0.75 to 1.5");
  await field(page, "File tempo").fill(""); await field(page, "File tempo").blur(); await put(page, "Time stretch", "1.25");
  await expect(code).toContainText("transpose: -3st  formant: 1.5st  stretch: 1.25 }");
  await expect(warning).toHaveCount(0); await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  for (const label of ["Time stretch", "Transpose", "Formant"]) { await field(page, label).fill(""); await field(page, label).blur(); }
  await tool(page, "Delete").click();
  await expect(code).not.toContainText("x.wv");
  // The file is still in the folder. It goes back from there, on a track of its own.
  await page.locator("[data-asset]").getByRole("button").first().click(); await item(page, "Place on a track");
  // Only a track without a sound is offered.
  expect(await page.locator("dialog.ask").getByLabel("Track").locator("option").allTextContents()).toEqual(["New audio track", "Voice"]);
  await page.locator("dialog.ask").getByLabel("Track").selectOption({ label: "New audio track" }); await page.locator("dialog.ask").getByLabel("Position").fill("2.3"); await page.locator("dialog.ask .go").click();
  await expect(code).toContainText("track Audio {"); await expect(code).toContainText('2.3 "audio/x.wv"');
  // A track with a sound keeps its notes, and the file gets a track of its own. One undo takes both back.
  const before = await code.innerText();
  await cell(page, "B/Keys").click({ button: "right" }); await choose(page, () => item(page, "Add an audio file"), await file("again.wav"));
  await status(page, "Placed x.wv on Audio2 in B");
  await expect(code).toContainText("track Audio2 {"); await expect(cell(page, "B/Audio2").locator("path.sounds")).toHaveCount(1); await expect(cell(page, "B/Keys").locator("path.sounds")).toHaveCount(0);
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  await page.keyboard.press("ControlOrMeta+z"); await expect.poll(() => code.innerText()).toBe(before);
});

test("clips move, get shorter and are copied over the bars", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav", { frames: 2 * RATE }));
  await status(page, "Placed x.wv");
  const clips = () => clipsIn(page), { x, name, drag } = await pointer(page), edge = name + 30;
  // The file has 2 s, which are 4 beats. The grid is half a beat at this zoom.
  await drag(1, 2.55); await expect.poll(clips).toEqual(['1.2+1/8 "audio/x.wv"']);
  await page.keyboard.press("ControlOrMeta+z"); await expect.poll(clips).toEqual(['1.1 "audio/x.wv"']);
  await page.keyboard.press("ControlOrMeta+Shift+z"); await expect.poll(clips).toEqual(['1.2+1/8 "audio/x.wv"']);
  // Without the grid it stands between its lines.
  await drag(2, 2.3, name, "ControlOrMeta"); await expect.poll(async () => (await clips())[0]).toMatch(/^1\.2\+(?!1\/8 )\d+\/\d+ /);
  await page.getByLabel("Snap").selectOption("beat"); await drag(3, 2.2); await expect.poll(clips).toEqual(['1.2 "audio/x.wv"']);
  // The start and the end. The rest of the sound stays where it is.
  await drag(1.05, 2.05, edge); await expect.poll(clips).toEqual(['1.3 "audio/x.wv" { source_start: 0.5s }']);
  await drag(4.95, 3.95, edge); await expect.poll(clips).toEqual(['1.3 "audio/x.wv" { source_start: 0.5s  length: 1/2 }']);
  await drag(3.95, 6, edge); await expect.poll(clips).toEqual(['1.3 "audio/x.wv" { source_start: 0.5s }']);
  await drag(2.05, 0, edge); await expect.poll(clips).toEqual(['1.2 "audio/x.wv"']);
  await drag(2, 5, name, "Alt"); await expect.poll(clips).toEqual(['1.2 "audio/x.wv"', '2.1 "audio/x.wv"']);
  // The keys
  await roll(page).focus(); await page.keyboard.press("Escape"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowLeft"); await expect.poll(clips).toEqual(['1.1 "audio/x.wv"', '2.1 "audio/x.wv"']);
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Shift+ArrowLeft"); await expect.poll(clips).toEqual(['1.1 "audio/x.wv" { length: 3/4 }', '2.1 "audio/x.wv"']);
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("Delete"); await expect.poll(clips).toEqual(['1.1 "audio/x.wv" { length: 3/4 }']);
  // Copied into another section, and a file at the place of a double click
  await page.keyboard.press("ArrowDown"); await page.keyboard.press("ControlOrMeta+c"); await cell(page, "B/Voice").click(); await roll(page).focus(); await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(clips).toHaveLength(2); await expect(cell(page, "B/Voice").locator("path.sounds")).toHaveCount(1);
  await page.mouse.dblclick(x(5.2), name); await item(page, "x.wv");
  await expect.poll(async () => (await clips()).at(-1)).toBe('2.2 "audio/x.wv"');
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
});

test("a part of a clip is kept, taken out and carried away", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  // Loud in each half of a second for 0.2 s.
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav", { frames: 2 * RATE, value: (i) => (i % 24000 < 9600 ? 0.25 * Math.cos(i / 20) : 0) }));
  await status(page, "Placed x.wv");
  const clips = () => clipsIn(page), { x, name, waves, drag } = await pointer(page), WHOLE = ['1.1 "audio/x.wv"'], state = page.locator(".audio-tools .state"), undo = async (want = WHOLE) => { await page.keyboard.press("ControlOrMeta+z"); await expect.poll(clips).toEqual(want); };
  const PARTS = ['1.1 "audio/x.wv" { length: 1/4 }', '1.2 "audio/x.wv" { source_start: 0.5s  length: 1/4 }', '1.3 "audio/x.wv" { source_start: 1s }'], does = async (what: string) => { await tool(page, "Functions").click(); await item(page, what); };
  // A tool asks for its place when nothing is chosen, and Esc takes that back.
  await tool(page, "Trim").click(); await expect(state).toHaveText("Drag over the part of the waveform to keep"); await page.keyboard.press("Escape"); await expect(state).not.toHaveText(/Drag/);
  await tool(page, "Trim").click(); await drag(1, 2, waves); await expect.poll(clips).toEqual([PARTS[1]]); await undo();
  // Split and joined again
  await drag(1, 2, waves); await tool(page, "Split").click(); await expect.poll(clips).toEqual(PARTS);
  await tool(page, "Join").click(); await expect.poll(clips).toEqual(WHOLE); await undo(PARTS); await undo();
  // Only the range changes.
  await drag(1, 2, waves); await does("Delete and move"); await expect.poll(clips).toEqual([PARTS[0], '1.2 "audio/x.wv" { source_start: 1s }']); await undo();
  await drag(1, 2, waves); await does("Normalize"); await expect.poll(clips).toEqual([PARTS[0], '1.2 "audio/x.wv" { source_start: 0.5s  length: 1/4  gain: 12db }', PARTS[2]]); await undo();
  await drag(1, 2, waves); await does("Reverse"); await expect.poll(clips).toEqual([PARTS[0], '1.2 "audio/x.wv" { source_start: 0.5s  reverse: true  source_end: 1s }', PARTS[2]]); await undo();
  await drag(1, 2, waves); await does("Mute"); await expect.poll(clips).toEqual([PARTS[0], '1.2 "audio/x.wv" { source_start: 0.5s  length: 1/4  mute: true }', PARTS[2]]); await undo();
  await drag(1, 2, waves); await drag(1.5, 5.5, waves); await expect.poll(clips).toEqual([PARTS[0], '2.2 "audio/x.wv" { source_start: 0.5s  length: 1/4 }', PARTS[2]]); await undo();
  await drag(1, 2, waves); await drag(1.5, 5.5, waves, "Alt"); await expect.poll(clips).toEqual([...WHOLE, '2.2 "audio/x.wv" { source_start: 0.5s  length: 1/4 }']); await undo();
  // The scissors, the place of the song, a fade and the silence
  await tool(page, "Scissors").click(); await page.mouse.click(x(2), waves); await expect.poll(clips).toEqual(['1.1 "audio/x.wv" { length: 1/2 }', PARTS[2]]); await undo(); await tool(page, "Pointer").click();
  await page.mouse.click(x(5), name); await expect(page.locator(".inspector")).toContainText("Choose a clip"); await page.keyboard.press("Home"); await page.mouse.click(x(2), name);
  await expect(state).toHaveCSS("display", "none"); await page.mouse.move(x(0) + 7, name + 11 + 7); await page.mouse.down(); await page.mouse.move(x(0.6), name + 18); await page.mouse.move(x(1), name + 18); await page.mouse.up(); await expect.poll(async () => (await clips())[0]).toMatch(/fade_in \{ duration: 0\.4\d*s \} \}$/); await undo();
  await does("Remove silence"); await expect(page.locator(".silence")).toContainText("Becomes 4 clip(s)"); await page.locator(".silence").getByRole("button", { name: "Apply" }).click(); await expect.poll(clips).toHaveLength(4);
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/); await undo();
});

test("a cut does not click, and two halves sound as one", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav", { frames: 2 * RATE, value: () => 0.5 }));
  await status(page, "Placed x.wv");
  const { drag, waves } = await pointer(page), sound = async () => floats((await exported(page, { "Bit depth": "32" })).bytes);
  await drag(1, 2, waves); await tool(page, "Split").click(); await expect.poll(() => clipsIn(page)).toHaveLength(3);
  expect((await sound()).subarray(0, 4 * RATE).every((v) => v === 0.5)).toBe(true);
  // The middle goes away: 3 ms down before the gap, and 3 ms up after it.
  await page.keyboard.press("ControlOrMeta+z"); await expect.poll(() => clipsIn(page)).toHaveLength(1); await drag(1, 2, waves); await tool(page, "Delete").click(); await expect.poll(() => clipsIn(page)).toHaveLength(2);
  const all = await sound(), at = (seconds: number) => all[2 * Math.round(seconds * RATE)];
  expect([at(0), at(0.4965), at(0.6), at(0.9), at(1.0035), at(1.9)]).toEqual([0.5, 0.5, 0, 0, 0.5, 0.5]);
  for (const t of [0.4985, 1.0015]) expect(Math.abs(at(t) - 0.25)).toBeLessThan(0.02);
});

test("the clips alone are heard while they are edited: it plays", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav", { frames: 3 * RATE }));
  await status(page, "Placed x.wv");
  const { x, name, waves, drag } = await pointer(page), line = page.locator(".roll .heard"), mode = page.locator("#appRoot");
  await tool(page, "Repeat what is listened to").click(); await drag(1, 3, waves); await page.keyboard.press("Shift+Space");
  await expect(tool(page, "Stop listening")).toBeVisible(); await expect(line).toBeVisible({ timeout: 20_000 }); await expect(mode).toHaveAttribute("data-mode", "idle");
  // It goes round in the range.
  const seen: number[] = [], round = () => seen.some((v, i) => i > 0 && v < seen[i - 1] - 0.5), until = Date.now() + 20_000;
  while (!round() && Date.now() < until) { seen.push(await line.evaluate((e) => (parseFloat(e.style.transform.slice(11)) - 46) / 44)); await page.waitForTimeout(60); }
  // The log of the app tells why it ended.
  if (!round() || Math.min(...seen) < 0.95) { await page.locator(".explorer .end .ic").click(); await page.locator("[data-page=log]").click(); throw new Error(`It did not go round: ${seen.map((v) => v.toFixed(2))}\n${await page.locator("#debugLog").textContent()}`); }
  expect(Math.max(...seen)).toBeLessThan(3.05);
  await tool(page, "Functions").click(); await item(page, "Reverse"); await expect.poll(() => clipsIn(page)).toHaveLength(3); await page.waitForTimeout(400); await expect(tool(page, "Stop listening")).toBeVisible();
  // The song takes the output, and the other way round.
  await page.locator("#playBtn").click(); await expect(mode).toHaveAttribute("data-mode", "playing", { timeout: 40_000 }); await expect(tool(page, "Listen")).toBeVisible();
  await tool(page, "Listen").click(); await expect(mode).toHaveAttribute("data-mode", "idle"); await expect(line).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape"); await expect(tool(page, "Listen")).toBeVisible(); await expect(line).toBeHidden();
  await page.mouse.click(x(7), name);
});

test("a clip is split at its transients", async ({ page }) => {
  // Eight hits, a half beat apart. Every second one is weak.
  const hit = (i: number) => Math.floor((i - 4800) / 12000), beat = (i: number) => { const n = hit(i), t = (i - 4800 - n * 12000) / RATE; return n < 0 || n > 7 ? 0 : (n % 2 ? 0.05 : 0.7) * Math.sin(2 * Math.PI * (n % 2 ? 3000 : 200) * t) * Math.exp(-30 * t); };
  const bar = page.locator(".silence"), makes = (n: number) => expect(bar).toContainText(`Becomes ${n} clip(s)`), state = page.locator(".audio-tools .state"), clips = () => clipsIn(page), does = async (name: string) => { await tool(page, "Functions").click(); await item(page, name); };
  await page.setViewportSize({ width: 1680, height: 1150 });
  await cell(page, "A/Voice").click({ button: "right" }); await choose(page, () => item(page, "Add an audio file"), await file("beat.wav", { channels: 1, frames: 108_000, value: beat })); await status(page, "Placed beat.wv");
  const { x, name, waves: low, drag } = await pointer(page), /** Above the band. */ waves = low - 80, sense = bar.getByRole("slider"), at = (n: number) => 0.2 + n / 2, before = floats((await exported(page, { "Bit depth": "32" })).bytes);
  await roll(page).focus(); await page.keyboard.press("ArrowDown"); await does("Split at transients"); await makes(5);
  // The first one is too near to the start only when it is under 50 ms.
  await sense.fill("100"); await makes(9); await sense.fill("0"); await expect(bar).toContainText("Nowhere to split"); await expect(bar.getByRole("button", { name: "Split" })).toBeDisabled(); await sense.fill("50"); await makes(5); expect(await clips()).toHaveLength(1);
  await page.screenshot({ path: "node_modules/.cache/transients.png" });
  // Markers are added, moved, and taken away.
  await page.mouse.dblclick(x(0.8), waves); await makes(6); await expect(state).toHaveText(/^Marker 1\.1\+/); await drag(0.8, 1, waves); await expect(state).toHaveText(/^Marker 1\.(1\+2[34]\d\/960|1\+\d\d\/\d\d|2(\+.*)?)$/); await sense.fill("40"); await sense.fill("50"); await makes(6);
  await bar.getByRole("button", { name: "Delete the marker" }).click(); await makes(5); await page.mouse.dblclick(x(at(2)), waves); await makes(4);
  await page.mouse.click(x(0.7), waves, { button: "right" }); await item(page, "Add a marker"); await makes(5); await roll(page).focus(); await page.keyboard.press("Delete"); await makes(4);
  // A slice is heard alone.
  await page.mouse.click(x(0.8), waves); await expect(state).toHaveText(/^Slice 2: 0\.99\d* s$|^Slice 2: 1(\.0\d*)? s$/); await tool(page, "Listen").click(); await expect(tool(page, "Stop listening")).toBeVisible(); await expect(tool(page, "Listen")).toBeVisible({ timeout: 20_000 });
  await roll(page).focus(); await page.keyboard.press("ArrowRight"); await expect(state).toHaveText(/^Marker 1\.3\+/); await page.keyboard.press("Alt+ArrowRight"); await page.keyboard.press("Escape"); await expect(bar).toBeHidden(); expect(await clips()).toHaveLength(1);
  // The menu puts one where the song is.
  await page.mouse.click(x(0.7), name - 16); await roll(page).focus(); await page.keyboard.press("ArrowDown"); await does("Split at transients"); await does("Add a marker at the playhead"); await makes(6); await bar.getByRole("button", { name: "Cancel" }).click();
  // The split changes nothing that is heard, and one step takes it back.
  await does("Split at transients"); await sense.fill("100"); await makes(9); await bar.getByRole("button", { name: "Split" }).click(); await expect.poll(clips).toHaveLength(9); await expect(bar).toBeHidden(); await expect(state).toHaveText("9 clip(s)");
  const after = floats((await exported(page, { "Bit depth": "32" })).bytes);
  expect(after.length).toBe(before.length); expect(before.reduce((m, v, i) => Math.max(m, Math.abs(v - after[i])), 0)).toBeLessThan(1e-6);
  await roll(page).focus(); await page.keyboard.press("ControlOrMeta+z"); await expect.poll(clips).toHaveLength(1);
  // Only a part of the clip.
  await page.keyboard.press("Escape"); await drag(1, 3, waves); await does("Split at transients"); await makes(3); await roll(page).focus(); await page.keyboard.press("Enter"); await expect.poll(clips).toHaveLength(3);
});

test("the sounds of a clip are warped to the beat", async ({ page }) => {
  // Eight hits that are a half beat apart, 40 ms late from the second one on.
  const hit = (i: number) => Math.floor((i - 960) / 12000), beat = (i: number) => { const n = hit(i), t = (i - 960 - n * 12000) / RATE; return n < 0 || n > 7 ? 0 : 0.7 * Math.sin(2 * Math.PI * 200 * t) * Math.exp(-30 * t); };
  const bar = page.getByRole("group", { name: "Warp" }), state = page.locator(".audio-tools .state"), written = async () => /warp \{([^}]*)\}/.exec((await page.locator(".cm-content").innerText()).replaceAll("\u00a0", " "))?.[1].trim().split(/\s{2,}|\n\s*/) ?? [], undo = async () => { await roll(page).focus(); await page.keyboard.press("ControlOrMeta+z"); };
  await page.setViewportSize({ width: 1680, height: 1150 });
  await cell(page, "A/Voice").click({ button: "right" }); await choose(page, () => item(page, "Add an audio file"), await file("beat.wav", { channels: 1, frames: 96_000, value: (i) => beat(i - 1920) })); await status(page, "Placed beat.wv");
  const at = (n: number) => 0.12 + n / 2, sound = async () => floats((await exported(page, { "Bit depth": "32" })).bytes), before = await sound();
  await tool(page, "Warp").click(); await expect(bar).toContainText("No markers");
  const { x, name, waves: low, drag } = await pointer(page), high = name + 30;
  // One marker, on the sound that is next to the press. It moves nothing.
  await page.mouse.click(x(at(2)), high); await expect(bar).toContainText("1 marker(s)"); await expect(state).toHaveText(/^Marker 1\.2\+\S+$/); await expect.poll(async () => (await written()).length).toBe(2);
  const plain = await sound(); expect(before.reduce((m, v, i) => Math.max(m, Math.abs(v - plain[i])), 0)).toBeLessThan(1e-6);
  await undo(); await expect.poll(written).toEqual([]);
  // Below, its neighbours are held too. The end of the clip stays.
  await drag(at(2), 1.02, low); await expect(bar).toContainText("3 marker(s)"); await expect(state).toHaveText(/^Marker 1\.2 {2}[+−]\d+ms$/); await expect.poll(written).toContainEqual(expect.stringMatching(/: 1\/4$/)); expect((await written()).at(-1)).toMatch(/: 1\/1$/);
  await page.screenshot({ path: "node_modules/.cache/warp.png" });
  const made = await written(); await drag(1, 3.5, high); await expect.poll(written).not.toEqual(made); await expect(state).toHaveText(/^Marker/); await undo(); await expect.poll(written).toEqual(made); await expect(bar).toContainText("3 marker(s)");
  await page.waitForTimeout(700); await page.mouse.dblclick(x(1), high); await expect(bar).toContainText("2 marker(s)"); await undo(); await expect.poll(written).toEqual(made);
  await page.mouse.click(x(1), high, { button: "right" }); await item(page, "Back to its own timing"); await expect.poll(written).not.toEqual(made); await expect(bar).toContainText("3 marker(s)");
  await bar.getByRole("button", { name: "Remove the warp" }).click(); await expect.poll(written).toEqual([]);
  // By keys alone.
  await roll(page).focus(); await page.keyboard.press("ArrowRight"); await expect(state).toHaveText(/^Sound at/); await page.keyboard.press("Enter"); await expect(bar).toContainText("1 marker(s)"); await page.keyboard.press("Alt+ArrowRight"); await expect(state).toHaveText(/\+\d+ms$/); await page.keyboard.press("Delete"); await expect.poll(written).toEqual([]);
  // The field of the marker.
  await page.mouse.click(x(at(4)), high); await put(page, "Marker", "1.3"); await expect.poll(written).toContainEqual(expect.stringMatching(/: 1\/2$/)); await bar.getByRole("button", { name: "Delete the marker" }).click(); await expect.poll(written).toEqual([]);
  // All at once, from the file. A second time changes nothing.
  await bar.getByRole("combobox").selectOption("1/8"); await bar.getByRole("button", { name: "Quantize" }).click(); await expect(bar).toContainText(/Quantized [78] sound/); const even = await written(); await page.screenshot({ path: "node_modules/.cache/warp-even.png" });
  await bar.getByRole("button", { name: "Quantize" }).click(); expect(await written()).toEqual(even);
  // The hits are on the beats now.
  const after = await sound(), loud = (l: Float32Array, second: number) => { const i = Math.round(second * RATE) * 2; return Math.max(...l.subarray(i, i + 960).map(Math.abs)); };
  for (const n of [1, 2, 3, 5]) { expect(loud(before, n / 4)).toBeLessThan(0.2); expect(loud(after, n / 4)).toBeGreaterThan(0.2); }
  // A split changes nothing that is heard.
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await tool(page, "Scissors").click(); await page.mouse.click(x(2), high); await expect.poll(() => clipsIn(page)).toHaveLength(2);
  const apart = await sound(); expect(apart.length).toBe(after.length); expect(after.reduce((m, v, i) => Math.max(m, Math.abs(v - apart[i])), 0)).toBeLessThan(0.01);
});

test("takes are swiped into a comp, edited and flattened", async ({ page }) => {
  const code = page.locator(".cm-content"), comp = async () => /comp \{.*\}/.exec((await code.innerText()).replaceAll("\u00a0", " "))?.[0], takes = page.getByRole("application", { name: "Take editor" });
  await page.setViewportSize({ width: 1680, height: 1150 });
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("one.wav", { frames: 4 * RATE, value: (i) => 0.4 * Math.sin(i / 20) * Math.abs(Math.sin(i / 9000)) }));
  await status(page, "Placed one.wv");
  for (const [n, name] of ["two", "three"].entries()) {
    await tool(page, "Add an audio file").click();
    await choose(page, () => item(page, "Choose a file…"), await file(`${name}.wav`, { frames: (4 - n) * RATE, value: (i) => (0.6 - 0.2 * n) * Math.sin(i / (30 + 9 * n)) * Math.abs(Math.sin(i / (5000 + 3000 * n))) }));
    await status(page, `Placed ${name}.wv`);
  }
  await roll(page).focus(); await page.keyboard.press("ControlOrMeta+a"); await tool(page, "Functions").click(); await item(page, "Pack into a take folder");
  await status(page, "Packed the clips into 3 take(s)"); await expect(takes).toBeVisible();
  expect(await comp()).toBe("comp { 1.1 A }");
  // 44 pixels are a quarter note. The ruler takes 34, the comp 104 and each take 78.
  const box = (await takes.boundingBox())!, names = (await page.locator(".take-heads").boundingBox())!, x = (beat: number) => names.x + names.width + 1 + beat * 44, y = (lane: number) => box.y + 34 + 104 + lane * 78 + 39, above = box.y + 34 + 60;
  const drag = async (from: number, to: number, at: number, key?: "ControlOrMeta") => { await page.mouse.move(x(from), at); await page.mouse.down(); if (key) await page.keyboard.down(key); await page.mouse.move(x((from + to) / 2), at); await page.mouse.move(x(to), at); await page.mouse.up(); if (key) await page.keyboard.up(key); };
  await drag(2, 4, y(1)); await expect.poll(comp).toBe("comp { 1.1 A  1.3 B  2.1 A }");
  await drag(5, 6, y(0)); await expect.poll(comp).toBe("comp { 1.1 A  1.3 B  2.1 A }");
  await drag(2, 1, above); await expect.poll(comp).toBe("comp { 1.1 A  1.2 B  2.1 A }");
  // A press changes the whole part, and the keys do the same.
  await page.mouse.click(x(5), y(2)); await expect.poll(comp).toBe("comp { 1.1 A  1.2 B  2.1 C }"); await page.keyboard.press("ControlOrMeta+z"); await expect.poll(comp).toBe("comp { 1.1 A  1.2 B  2.1 A }");
  await page.mouse.click(x(5), above); await page.keyboard.press("ArrowUp"); await expect.poll(comp).toBe("comp { 1.1 A  1.2 B  2.1 C }");
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("Shift+ArrowRight"); await expect.poll(comp).toMatch(/1\.1 A {2}1\.3 B|1\.1 A {2}1\.2\+1\/8 B/);
  await page.keyboard.press("Delete"); await expect.poll(comp).toMatch(/_ {2}2\.1 C \}$/);
  await page.keyboard.press("ControlOrMeta+z"); await expect.poll(comp).toMatch(/B {2}2\.1 C \}$/);
  await page.screenshot({ path: "node_modules/.cache/takes.png" });
  // The details of the part.
  await put(page, "Take gain", "-3"); await expect(code).toContainText(/two\.wv" \{ gain: -3db \}/); await put(page, "Crossfade", "20"); await expect(code).toContainText("crossfade: 20ms");
  await field(page, "Take").selectOption("_"); await expect.poll(comp).toContain("_"); await page.keyboard.press("ControlOrMeta+z");
  // A take has a name and a menu of its own, and moves when the swipe is off.
  await page.getByRole("button", { name: "Menu of take B" }).click(); await item(page, "Rename…"); await page.getByRole("dialog").getByRole("textbox").fill("Best"); await page.keyboard.press("Enter"); await expect.poll(comp).toContain("Best");
  await tool(page, "Quick swipe comping").click(); await drag(3, 4, y(0)); await expect(code).toContainText('take A { 1.2 "audio/one.wv" }');
  // Alone, one take or the comp is heard.
  const line = page.locator(".roll .heard"), mode = page.locator("#appRoot");
  await page.getByRole("button", { name: "Listen to take A" }).click(); await expect(line).toBeVisible({ timeout: 20_000 }); await expect(mode).toHaveAttribute("data-mode", "idle");
  await page.keyboard.press("Escape"); await expect(line).toBeHidden(); await takes.focus(); await page.keyboard.press("Shift+Space"); await expect(line).toBeVisible({ timeout: 20_000 }); await page.keyboard.press("Escape");
  const before = floats((await exported(page, { "Bit depth": "32" })).bytes);
  await tool(page, "Functions").click(); await item(page, "Flatten"); await status(page, "Flattened the takes"); await expect(roll(page)).toBeVisible(); await expect.poll(() => clipsIn(page)).toHaveLength(3);
  const after = floats((await exported(page, { "Bit depth": "32" })).bytes);
  expect(after.length).toBe(before.length); expect(before.some((v) => Math.abs(v) > 0.1)).toBe(true);
  let most = 0; for (let i = 0; i < before.length; i++) most = Math.max(most, Math.abs(before[i] - after[i]));
  expect(most).toBeLessThan(0.01);
});
test("a song is saved with its files, and comes back from a ZIP", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("声.wav"));
  await status(page, "Placed");
  const { name, bytes } = await saved(page), inside = await filesIn(new Blob([new Uint8Array(bytes)]));
  expect([name, ...inside.map((f) => f.path)]).toEqual(["Take.soraoto.zip", "Take.soraoto", "audio/声.wv"]);
  // The song is made again from the file, and the first one goes.
  await open(page, name, bytes);
  await expect(page.locator(".explorer [data-song]")).toHaveCount(2);
  await expect(page.locator("[data-asset]")).toHaveAttribute("data-asset", "audio/声.wv");
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  // It is all there after a reload.
  await page.reload(); await page.getByRole("button", { name: /^Take 2/ }).last().click();
  await expect(page.locator("[data-asset]")).toHaveCount(1);
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  // Deleting asks first, and the song then says what it misses.
  await page.locator("[data-asset]").getByRole("button").first().click(); await item(page, "Delete from the song");
  await expect(page.locator("dialog.ask")).toContainText("It plays in 1 place(s)"); await page.locator("dialog.ask .go").click();
  await expect(page.locator("[data-asset]")).toHaveCount(0);
  await expect(page.locator("#problemsBtn")).toHaveText(/Error/);
});

test("a song that needs too much memory says so", async ({ page }) => {
  // 40 minutes become 440 MiB at 48 kHz, and 404 MiB for an output with 44.1 kHz.
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("long.wav", { kind: "u8", channels: 1, sampleRate: 8000, frames: 40 * 60 * 8000, value: () => 0 }));
  await status(page, "Placed long.wv");
  await page.locator("#playBtn").click();
  await wrong(page, /The audio files of this song need (440|404) MiB of memory, and 384 MiB is the most/);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle");
  // The app writes why it could not play to the console, too, and nothing else. Firefox gives only the kind of an error here.
  const { problems } = page as unknown as { problems: string[] }, said = problems.splice(0);
  expect(said).toHaveLength(1); expect(said[0]).toMatch(/need (440|404) MiB of memory|^Error$/);
});

test("what cannot be taken says why", async ({ page }) => {
  const add = async (f: Awaited<ReturnType<typeof file>>) => { await cell(page, "A/Voice").click({ button: "right" }); await choose(page, () => item(page, "Add an audio file"), f); };
  await add({ name: "x.wav", mimeType: "audio/wav", buffer: Buffer.from("ID3 is no wave") }); await wrong(page, "WAV, FLAC and WavPack files can be read");
  await add(await file("six.wav", { channels: 6, frames: 10 })); await wrong(page, "A file with 6 channels cannot be used");
  await expect(page.locator("[data-asset]")).toHaveCount(0);
});
