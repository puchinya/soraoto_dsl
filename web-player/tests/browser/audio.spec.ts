// Audio files in a song: taking them in, placing, playing and exporting them, and what a saved file holds.
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";
import { filesIn } from "../../../engine/ui/archive.ts";
import { type WaveOptions, waveOf } from "../wave.ts";
import { complains } from "./complaints.ts";
import { exported } from "./export.ts";

const RATE = 48000, FRAMES = 60_000, value = (i: number, c: number) => 0.5 * Math.sin((i * (c + 1)) / 20);
const file = async (name: string, more: Partial<WaveOptions> = {}) => ({ name, mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "f32", channels: 2, frames: FRAMES, sampleRate: RATE, value, ...more }).arrayBuffer()) });
const SONG = `title: "Take"\ntempo: 120\nmeter: 4/4\n\ntrack Voice {\n}\n\ntrack Keys {\n  sound: SuperSynth.concert_grand\n}\n\nsection A 2 {\n}\nsection B 2 {\n}\n`;
const cell = (page: Page, name: string) => page.locator(`[data-clip="${name}"]`), item = (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).click();
const status = (page: Page, text: string | RegExp) => expect(page.locator("#status")).toContainText(text, { timeout: 20_000 }), wrong = (page: Page, text: string | RegExp) => expect(page.locator("#banner")).toContainText(text, { timeout: 20_000 });
async function choose(page: Page, click: () => Promise<void>, files: Parameters<import("@playwright/test").FileChooser["setFiles"]>[0]) { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), click()]); await chooser.setFiles(files); }
const open = (page: Page, name: string, buffer: Buffer) => choose(page, () => page.locator(".explorer .line").nth(1).click(), { name, mimeType: "application/octet-stream", buffer });
async function saved(page: Page) { const [file] = await Promise.all([page.waitForEvent("download"), page.keyboard.press("ControlOrMeta+Shift+s")]); return { name: file.suggestedFilename(), bytes: readFileSync(await file.path()) }; }
/** The samples of a WAV with 32-bit floats, one after the other. */
function floats(bytes: Buffer) { const at = bytes.indexOf("data") + 8; return new Float32Array(new Uint8Array(bytes.subarray(at, at + bytes.readUInt32LE(at - 4))).buffer); }

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
  await page.goto("./");
  await choose(page, () => page.locator(".starts button").nth(1).click(), { name: "take.soraoto", mimeType: "text/plain", buffer: Buffer.from(SONG) });
  await expect(cell(page, "A/Voice")).toBeVisible();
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
  await choose(page, () => page.locator(".audio-clips > button").click(), await file("b.wav", { kind: "s16", channels: 1, frames: 1000 }));
  await status(page, "Placed b.wv");
  await expect(page.locator(".audio-clip")).toHaveCount(2);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await page.locator("#stopBtn").click();
});

test("the beats of a file follow the tempo of the song, and an edit is heard while it plays", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  // A click each half of a second is a beat at 120, and the song has 120. At 150 they come after 0.4 s.
  await choose(page, () => item(page, "Add an audio file"), await file("beat.wav", { frames: 4 * RATE, value: (i) => (i % 24000 < 300 ? 0.8 * Math.sin((i % 24000) * 0.3) * Math.exp(-(i % 24000) / 60) : 0) }));
  const code = page.locator(".cm-content"), field = (label: string) => page.locator(".audio-clip label.fr", { has: page.getByText(label, { exact: true }) }).locator("input");
  const put = async (label: string, text: string) => { await field(label).fill(text); await field(label).press("Enter"); await field(label).blur(); };
  await put("File tempo", "96");
  await expect(code).toContainText('"audio/beat.wv" { source_tempo: 96 }');
  const all = floats((await exported(page, { "Bit depth": "32" })).bytes), clicks: number[] = [];
  // The 4 s get 3.2 s, so 8 clicks are 0.4 s apart.
  for (let i = 0; i < 3.2 * RATE; i++) if (Math.abs(all[2 * i]) > 0.2 && (!clicks.length || i - clicks.at(-1)! > 9600)) clicks.push(i);
  expect(clicks.length).toBe(8);
  clicks.forEach((at, n) => expect(Math.abs(at - n * 0.4 * RATE)).toBeLessThan(0.006 * RATE));
  expect(all.subarray(2 * 3.25 * RATE).every((v) => Math.abs(v) < 1e-3)).toBe(true);
  await page.locator("#playBtn").click();
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing", { timeout: 40_000 });
  await put("Transpose", "5"); await put("Formant", "-4");
  await expect(code).toContainText("source_tempo: 96  transpose: 5st  formant: -4st }");
  await expect.poll(() => page.locator(".vu i").evaluateAll((l) => l.some((m) => parseFloat(getComputedStyle(m).getPropertyValue("--l")) > 5)), { timeout: 20_000 }).toBe(true);
  await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await expect(page.locator("#status")).not.toContainText("could not");
  await page.locator("#stopBtn").click(); await status(page, "Stopped");
  // What is not possible stays out of the song, and the screen says why.
  await put("File tempo", "40"); await wrong(page, "this gets 0.33 times as long, and 0.5 to 2 is possible"); await expect(code).toContainText("source_tempo: 96");
});

test("the panel changes a file in its clip", async ({ page }) => {
  await cell(page, "A/Voice").click({ button: "right" });
  await choose(page, () => item(page, "Add an audio file"), await file("x.wav"));
  const box = page.locator(".audio-clip"), code = page.locator(".cm-content"), field = (label: string) => box.locator("label.fr", { has: page.getByText(label, { exact: true }) }).locator("input,select");
  await expect(box).toHaveCount(1);
  for (const [label, text] of [["Gain", "-6"], ["Start in the file", "0.25"], ["Fade-in", "10ms"], ["Position (bar.beat)", "1.2"]]) { await field(label).fill(text); await field(label).press("Enter"); await field(label).blur(); }
  await field("Fade-in curve").selectOption("equal_power"); await field("Reverse").selectOption("true"); await field("Loop").selectOption("infinite");
  await expect(code).toContainText('1.2 "audio/x.wv" { gain: -6db  source_start: 0.25s  fade_in { duration: 10ms  curve: equal_power }  reverse: true  loop { repeat: infinite }  length: 2bars }');
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  await field("Loop").selectOption(""); await field("Reverse").selectOption("");
  await expect(code).toContainText("curve: equal_power }  length: 2bars }");
  // Its length follows the tempo of the song or a number, and its pitch and formants change alone. One second of the file is used.
  for (const [label, text] of [["Bars in the file", "0.25"], ["Transpose", "-3"], ["Formant", "1.5st"]]) { await field(label).fill(text); await field(label).press("Enter"); await field(label).blur(); }
  await expect(code).toContainText("source_tempo: 60  transpose: -3st  formant: 1.5st }");
  await expect(field("Time stretch")).toBeDisabled();
  await expect(box.locator("[role=status]")).toContainText("Outside of 0.75 to 1.5");
  await field("File tempo").fill(""); await field("File tempo").blur();
  await field("Time stretch").fill("1.25"); await field("Time stretch").press("Enter"); await field("Time stretch").blur();
  await expect(code).toContainText("transpose: -3st  formant: 1.5st  stretch: 1.25 }");
  await expect(box.locator("[role=status]")).toHaveCount(0); await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
  for (const label of ["Time stretch", "Transpose", "Formant"]) { await field(label).fill(""); await field(label).blur(); }
  // The notes tab says what is there, and a track without a sound has none.
  await page.locator("[data-tab=notes]").click();
  await expect(page.locator(".dock .empty")).toContainText("Voice has only audio in A");
  await page.getByRole("button", { name: "Edit the audio" }).click();
  await box.getByRole("button", { name: /^Remove/ }).click();
  await expect(code).not.toContainText("x.wv");
  // The file is still in the folder. It goes back from there, on a track of its own.
  await page.locator("[data-asset]").getByRole("button").first().click(); await item(page, "Place on a track");
  await page.locator("dialog.ask").getByLabel("Track").selectOption({ label: "New audio track" }); await page.locator("dialog.ask").getByLabel("Position (bar.beat)").fill("2.3"); await page.locator("dialog.ask .go").click();
  await expect(code).toContainText("track Audio {"); await expect(code).toContainText('2.3 "audio/x.wv"');
  // Notes and audio stand in one clip.
  await cell(page, "B/Keys").click({ button: "right" }); await choose(page, () => item(page, "Add an audio file"), await file("again.wav"));
  await status(page, "Placed x.wv on Keys in B");
  await page.locator("[data-tab=notes]").click(); await page.getByRole("button", { name: "Add notes, too" }).click();
  await expect(page.getByRole("application", { name: "Piano roll" })).toBeVisible();
  await expect(cell(page, "B/Keys").locator("path.sounds")).toHaveCount(1);
  await expect(page.locator("#problemsBtn")).not.toHaveText(/Error/);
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
