// Recording. What the song lets out goes straight back into the input, so the recording has to be the song again, at the same places. Nobody hears it.
import { type Page, expect, test } from "@playwright/test";
import { catalog } from "../../scripts/songs.ts";
import { compile } from "../../../engine/compiler/index.ts";
import { parse } from "../../../engine/compiler/parser.ts";
import { filesOf } from "../../src/core/recording/place.ts";
import { applied } from "../../src/edit/check.ts";
import { addRecording } from "../../src/edit/record.ts";
import { waveOf } from "../wave.ts";
import { complains } from "./complaints.ts";
import { exported } from "./export.ts";
import { showSource } from "./start.ts";

const SONG = `title: "Take one"\ntempo: 120\nmeter: 4/4\n\ntrack Voice {\n  audio {\n  }\n}\n\ntrack Keys {\n  sound: SoraotoSynth.concert_grand\n}\n\nsection A 2 {\n  Keys { c4 d e f | g2 c | }\n}\nsection B 2 {\n  Keys { c5 b4 a g | c1 | }\n}\narrangement { A B A }\n`;
/** Takes the place of the microphone. */
const rig = (page: Page) => page.addInitScript(() => {
  const w = window as any, connect = AudioNode.prototype.connect as any, taps = new WeakMap<BaseAudioContext, GainNode>(), songs = new WeakSet<AudioNode>(), Real = AudioWorkletNode, tap = (c: BaseAudioContext) => { let t = taps.get(c); if (!t) { t = c.createGain(); taps.set(c, t); } return t; };
  w.rig = { mode: "ok", tracks: [], asked: [], opened: 0 };
  w.AudioWorkletNode = class extends Real { constructor(c: BaseAudioContext, name: string, o?: AudioWorkletNodeOptions) { super(c, name, o); w.rig.rate = c.sampleRate; if (/^soraoto-(sink|feed)$/.test(name)) songs.add(this); } };
  AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) { if (songs.has(this)) connect.call(this, tap(this.context)); return connect.call(this, to, ...more); } as any;
  AudioContext.prototype.createMediaStreamSource = function (this: AudioContext) { return tap(this) as any; };
  (MediaDevices.prototype as any).getUserMedia = async (asks: any) => {
    w.rig.asked.push(asks);
    if (w.rig.mode !== "ok") throw new DOMException("no", w.rig.mode);
    const track = Object.assign(new EventTarget(), { stop() { w.rig.opened--; this.readyState = "ended"; }, readyState: "live", onended: null, getSettings: () => ({ channelCount: 2, echoCancellation: false }), getCapabilities: () => ({ channelCount: { max: 2 } }), applyConstraints: async () => {} });
    w.rig.opened++; w.rig.tracks.push(track);
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  MediaDevices.prototype.enumerateDevices = async () => [{ kind: "audioinput", deviceId: "mic", label: "Test microphone", groupId: "" }] as any;
});
const text = async (page: Page) => (await page.locator(".cm-content").innerText()).replaceAll("\u00a0", " "), says = (page: Page, key: string) => expect(page.locator("#status")).toHaveAttribute("data-status", key, { timeout: 20_000 }), arm = (page: Page) => page.locator('[aria-label="Record enable Voice"]').first(), record = (page: Page) => page.locator("#recordBtn"), opened = (page: Page) => page.evaluate(() => (window as any).rig.opened as number);
const open = async (page: Page, song = SONG) => { const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]); await chooser.setFiles({ name: "take.soraoto", mimeType: "text/plain", buffer: Buffer.from(song) }); await expect(page.locator('[data-whole="Voice"]')).toBeVisible(); await showSource(page); };
/** The recording is in the song. A busy computer may leave a gap in the song, and then the recording has a cut there. */
const kept = (page: Page) => expect(page.locator("#status")).toHaveAttribute("data-status", /^record\.(done|broken)$/, { timeout: 20_000 });
/** What arrives is not late at all here. */
async function ready(page: Page) { await arm(page).click(); await expect(arm(page)).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("#nextLate")).toBeEnabled(); await page.locator("#nextLate").fill("0"); await page.locator("#nextLate").press("Tab"); await expect(page.locator("#nextLate")).toHaveValue("0"); }
const seconds = async (page: Page, n: number) => expect.poll(async () => { const m = /(\d+):(\d\d)/.exec(await page.locator("#recordState").innerText().catch(() => "")); return m ? +m[1] * 60 + +m[2] : -1; }, { timeout: 30_000 }).toBeGreaterThanOrEqual(n);
/** The samples of a file of 32 bits, one channel. */
const samples = (bytes: Buffer) => { let at = 12; while (bytes.toString("latin1", at, at + 4) !== "data") at += 8 + bytes.readUInt32LE(at + 4); const channels = bytes.readUInt16LE(22), n = Math.floor((bytes.length - at - 8) / 4 / channels); return { rate: bytes.readUInt32LE(24), data: Float32Array.from({ length: n }, (_, i) => bytes.readFloatLE(at + 8 + 4 * channels * i)) }; };
/** How many samples one sound is behind another, and how much is left when they are put over each other. */
function against(a: Float32Array, b: Float32Array, from: number, to: number, reach = 300) {
  let best = { by: 0, rest: Infinity };
  for (let by = -reach; by <= reach; by++) { let d = 0, p = 0; for (let i = from; i < to; i += 3) { d += (a[i] - b[i + by]) ** 2; p += a[i] ** 2; } if (d / p < best.rest) best = { by, rest: d / p }; }
  return best;
}
/** Seconds of the last clip of the recording. It begins later where a busy computer left a gap in the song. */
const lastCut = (text: string) => Math.max(...[...text.matchAll(/^ {4}(\d+)\.(\d+)(?:\+(\d+)\/(\d+))? "audio/gm)].map(([, bar, beat, n, d]) => (+bar - 1) * 2 + (+beat - 1) / 2 + (n ? (+n / +d) * 2 : 0)));

let problems: string[], calls: string[];
test.use({ actionTimeout: 8000 });
test.beforeEach(async ({ page }) => {
  problems = []; calls = [];
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  page.on("request", (r) => { if (/^(http|ws)/.test(r.url())) calls.push(`${r.method()} ${r.url()}`); });
  await rig(page);
  await page.goto("./");
  await open(page);
  // R, M and S are below the table. The volumes there are closed while the editors are open.
  await page.locator("#volumesBtn").click();
});
test.afterEach(() => { expect(problems).toEqual([]); });

test("a recording is the song again at the same place, one step to undo, and nothing leaves the browser", async ({ page }) => {
  await ready(page);
  const before = await text(page);
  await page.waitForLoadState("networkidle"); calls = [];
  await record(page).click();
  await expect(record(page)).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("#recordState")).toContainText("Recording 0:0"); await expect(page.locator(".record-wave").first()).toBeVisible();
  await seconds(page, 5);
  // The song stays as it is, but its levels may change.
  await page.locator(".cm-content").click(); await page.keyboard.type("x"); expect(await text(page)).toBe(before);
  await page.keyboard.press("ControlOrMeta+z"); expect(await text(page)).toBe(before);
  await record(page).click();
  await kept(page);
  expect(calls.filter((c) => !/\.(wasm|js|json)(\?|$)/.test(c))).toEqual([]); expect(calls.filter((c) => !c.startsWith("GET "))).toEqual([]);
  expect(await text(page)).toMatch(/1\.1 "audio\/Voice\.wv" \{ source_start: 1s {2}length: \d+\/\d+/);
  // The click in the text has chosen another track.
  await page.locator('[data-whole="Voice"]').click(); await expect(page.locator(".late-strip #late")).toHaveValue("0");
  const rate = await page.evaluate(() => (window as any).rig.rate as number), whole = { "Bit depth": "32", "Sample rate": String(rate) };
  await page.locator('[aria-label="Solo Voice"]').first().click();
  const voice = samples((await exported(page, whole, 30_000)).bytes);
  await page.locator('[aria-label="Solo Keys"]').first().click();
  const keys = samples((await exported(page, whole, 30_000)).bytes), from = lastCut(await text(page)) + 0.1;
  expect(voice.rate).toBe(rate); expect(from).toBeLessThan(4.2);
  expect(against(keys.data, voice.data, Math.round(rate * from), Math.round(rate * 4.8)).by).toBe(0);
  // Sample for sample the same. A browser that has too much to do may lose one block of the input.
  let other = 0, all = 0;
  for (let t = from; t < 4.75; t += 0.05, all++) if (against(keys.data, voice.data, Math.round(rate * t), Math.round(rate * (t + 0.05)), 0).rest > 1e-6) other++;
  expect(all).toBeGreaterThan(12); expect(other).toBeLessThanOrEqual(1);
  await page.locator("#undoBtn").click(); expect(await text(page)).toBe(before);
  await page.locator("#redoBtn").click(); await expect.poll(() => text(page)).toContain("audio/Voice.wv");
});

// The places of the takes tell only without a gap in the song.
test.describe("a cycle", () => { test.describe.configure({ retries: 2 });
test("each time through a cycle is a take, and all of them move together", async ({ page }) => {
  await ready(page);
  await page.locator("#loopBtn").click();
  await record(page).click();
  await seconds(page, 10);
  await page.keyboard.press("Escape");
  await says(page, "record.takes");
  const now = await text(page);
  expect(now).toMatch(/take A \{ 1\.1 "audio\/Voice\.wv" \{ source_start: 1s {2}length: 2\/1 \} \}/); expect(now).toMatch(/take B \{ 1\.1 "audio\/Voice 2\.wv" \{ source_start: 1s {2}length: 2\/1 \} \}/); expect(now).toMatch(/take C \{ 1\.1 "audio\/Voice 3\.wv"/); expect(now).toMatch(/comp \{ 1\.1 C {2}\S+ B {2}3\.1 _ \}/);
  await expect(page.locator(".late-strip")).toContainText("Takes recorded together: 3");
  await page.getByRole("button", { name: "10 ms earlier" }).click();
  await expect.poll(async () => (await text(page)).match(/source_start: 1\.01s/g)?.length).toBe(3);
  await expect(page.locator("#late")).toHaveValue("10");
  await page.getByRole("button", { name: "This take only" }).click(); await page.locator("#late").fill("25"); await page.locator("#late").press("Tab");
  await expect.poll(async () => [...(await text(page)).matchAll(/source_start: (\S+)s/g)].map((m) => m[1]).sort()).toEqual(["1.01", "1.01", "1.025"]);
  await page.locator("#undoBtn").click(); await expect(page.locator("#late")).toHaveValue("10");
  // The next one begins with what was found.
  await page.locator('[data-tab="record"]').click(); await expect(page.locator("#nextLate")).toHaveValue("25");
  // The second pass is as exact as the first one.
  await page.locator('[data-tab="notes"]').click(); await page.locator("#undoBtn").click();
  await page.locator('[data-take="B"] .name').click();
  await expect.poll(() => text(page)).toMatch(/comp \{ 1\.1 B/);
  const rate = await page.evaluate(() => (window as any).rig.rate as number), whole = { "Bit depth": "32", "Sample rate": String(rate) };
  await page.locator('[aria-label="Solo Voice"]').first().click(); const voice = samples((await exported(page, whole, 30_000)).bytes);
  await page.locator('[aria-label="Solo Keys"]').first().click(); const keys = samples((await exported(page, whole, 30_000)).bytes);
  expect(against(keys.data, voice.data, Math.round(rate * 0.5), Math.round(rate * 1.8)).by).toBe(0);
});
});

test("what was recorded is still there after the tab was closed", async ({ page, context }) => {
  await ready(page);
  await record(page).click(); await seconds(page, 3);
  // Another tab does not offer what is being recorded.
  const other = await context.newPage(); await other.goto("./"); await other.waitForTimeout(1500); await expect(other.locator("#leftTitle")).toHaveCount(0); await other.close();
  await page.reload();
  await expect(page.locator("#leftTitle")).toHaveText("A recording was left behind", { timeout: 15_000 });
  await expect(page.locator("dialog[open]")).toContainText("“Take one”");
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Save as a file" }).click()]);
  expect(file.suggestedFilename()).toBe("Take one - Voice.wav");
  await page.getByRole("button", { name: "Add to the song" }).click();
  await kept(page);
  await expect.poll(() => text(page)).toMatch(/1\.1 "audio\/Voice\.wv" \{ source_start: 1s {2}length: \d+\/\d+ \}/);
  await page.reload(); await page.waitForTimeout(1500); await expect(page.locator("#leftTitle")).toHaveCount(0);
});

test("without the microphone it tells why, and the input is open no longer than needed", async ({ page }) => {
  for (const [name, title] of [["NotAllowedError", "The microphone cannot be used"], ["NotFoundError", "No input device was found"], ["NotReadableError", "The input device could not be opened"]]) {
    await page.evaluate((n) => { (window as any).rig.mode = n; }, name);
    if (await arm(page).getAttribute("aria-pressed") === "true") await page.getByRole("button", { name: "Try again" }).click(); else await arm(page).click();
    await expect(page.locator(".record-note").filter({ hasText: title })).toBeVisible();
  }
  await expect(page.locator("#playBtn")).toBeEnabled();
  await page.evaluate(() => { (window as any).rig.mode = "ok"; });
  await page.getByRole("button", { name: "Try again" }).click(); await expect(page.locator("#nextLate")).toBeEnabled();
  // The input is open only as long as a track is ready to record.
  expect(await opened(page)).toBe(1);
  const asks = await page.evaluate(() => (window as any).rig.asked.at(-1).audio); expect(asks).toMatchObject({ echoCancellation: false, noiseSuppression: false, autoGainControl: false });
  await arm(page).click(); await expect(arm(page)).toHaveAttribute("aria-pressed", "false"); expect(await opened(page)).toBe(0);
});

test("a device that goes away ends the recording, and its sound stays", async ({ page }) => {
  await ready(page);
  await record(page).click(); await seconds(page, 2);
  await page.evaluate(() => { const t = (window as any).rig.tracks.at(-1); t.onended?.(new Event("ended")); });
  await says(page, "record.unpluggedKept");
  expect(await text(page)).toContain("audio/Voice.wv");
  // The furthest that it goes leaves nothing to hear at the end, and the song still plays.
  await page.locator("#late").fill("900"); await page.locator("#late").press("Tab");
  await expect.poll(() => text(page)).toContain("source_start: 1.8s"); await expect(page.locator("#late")).toHaveValue("800");
  await page.locator("#playBtn").click(); await says(page, "status.playing"); await page.keyboard.press("Escape"); await says(page, "status.paused");
  await page.locator('[data-tab="record"]').click(); await expect(page.locator(".record-note").filter({ hasText: "The input device was disconnected" })).toBeVisible();
});

test("the key R gets a track ready, records with a count-in and stops, also over a recording", async ({ page }) => {
  await page.getByRole("button", { name: "Count-in of one bar" }).click();
  await page.locator('[data-whole="Voice"]').click(); await page.keyboard.press("r");
  await expect(arm(page)).toHaveAttribute("aria-pressed", "true"); await expect(page.locator("#nextLate")).toBeEnabled();
  expect(await opened(page)).toBe(1); await expect(record(page)).toHaveAttribute("aria-pressed", "false");
  await page.locator(".dock .head").click({ position: { x: 5, y: 5 } }).catch(() => {});
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("Home");
    await page.keyboard.press("r"); await expect(page.locator("#recordState")).toContainText("begins"); await seconds(page, 2 - i); await page.keyboard.press("r");
    await kept(page);
  }
  expect(await text(page)).toMatch(/comp \{ 1\.1 B {2}\S+ A \}/);
  // A press of play ends it, too.
  await page.locator('[data-tab="record"]').click();
  await record(page).click(); await seconds(page, 0); await page.waitForTimeout(700); await page.locator("#playBtn").click();
  await kept(page);
});

test("when the browser keeps no more, the recording ends and what came before stays", async ({ page }) => {
  await ready(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put; let rows = 0;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...a: any) { if (this.name === "recorded" && ++rows > 2) throw new DOMException("full", "QuotaExceededError"); return put.apply(this, a); } as any;
  });
  await record(page).click();
  await says(page, "record.unwritten");
  // Nothing of the last second is missing, as it was still in memory.
  const [, n, d] = /1\.1 "audio\/Voice\.wv" \{ source_start: 1s {2}length: (\d+)\/(\d+)/.exec(await text(page))!; expect(+n / +d * 2).toBeGreaterThan(1.5);
  await expect(record(page)).toHaveAttribute("aria-pressed", "false"); await expect(page.locator("#leftTitle")).toHaveCount(0);
});

test("monitoring and measuring ask first, and a measure that hears nothing changes nothing", async ({ page }) => {
  await ready(page);
  const box = page.locator("#monitor"), ask = page.locator("dialog[open]");
  await box.click(); await ask.getByRole("button", { name: "Cancel" }).click(); await expect(box).not.toBeChecked();
  await box.click(); await ask.getByRole("button", { name: "Turn on" }).click(); await expect(box).toBeChecked(); await expect(page.locator(".record-panel")).toContainText("Use headphones");
  await box.click(); await expect(box).not.toBeChecked();
  await page.locator("#nextLate").fill("33"); await page.locator("#nextLate").press("Tab");
  await page.locator("#measureLate").click(); await ask.getByRole("button", { name: "Cancel" }).click(); await expect(page.locator("#measureLate")).toBeEnabled();
  await page.locator("#measureLate").click(); await ask.getByRole("button", { name: "Play the sounds" }).click();
  await says(page, "record.heardNone"); await expect(page.locator("#nextLate")).toHaveValue("33");
});

test("a long recording sounds the same over the files that it is cut into", async ({ page }) => {
  const rate = 48000, base = 1_000_064, clock = { sampleAt: (b: number) => b * 24000, beatAt: (n: number) => n / 24000 };
  /** A song of one file, cut as if each part of it were a file of its own. */
  const song = (most: number) => {
    const text = `title: "Long"\ntempo: 120\ntrack Voice {\n  audio {\n  }\n}\nsection A 4 {\n}\n`, cuts = filesOf([{ at: 0, to: 16, from: base }], rate, clock, most * rate, [0, 4, 8, 12]), read = compile(text, { catalog }).song;
    return { files: cuts.length, text: applied(text, addRecording(text, parse(text).file, read, "Voice", [cuts.flatMap((c) => c.clips.map((x) => ({ path: "audio/long.wv", at: x.at, beats: x.beats, start: x.zero + (c.from - base) / rate + 1, rise: x.rise, fall: x.fall })))])) };
  };
  await page.locator('[data-whole="Voice"]').click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Add an audio file" }).first().click()]);
  await chooser.setFiles({ name: "long.wav", mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "f32", channels: 1, frames: 10 * rate, sampleRate: rate, value: (i) => 0.4 * Math.sin(i / 20) + 0.2 * Math.sin(i / 3.1) }).arrayBuffer()) });
  await expect(page.locator("#status")).toContainText("Placed long.wv", { timeout: 20_000 });
  const sounds: Float32Array[] = [];
  for (const [most, files] of [[20, 1], [4, 4]]) {
    const next = song(most); expect(next.files).toBe(files);
    await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(next.text); await page.waitForTimeout(900);
    sounds.push(samples((await exported(page, { "Bit depth": "32" }, 30_000)).bytes).data);
  }
  const [one, cut] = sounds; let worst = 0, loud = 0;
  for (let i = 0; i < 7.9 * rate; i++) { worst = Math.max(worst, Math.abs(one[i] - cut[i])); loud = Math.max(loud, Math.abs(one[i])); }
  expect(loud).toBeGreaterThan(0.2); expect(worst).toBeLessThan(1e-6);
});
