// Plays songs in a real browser at volume 0, and edits one while it plays. It checks that they sound and that nothing
// fails, but not whether the computer is fast enough.
import { type Page, expect, test } from "@playwright/test";
import { openOffline } from "./offline.ts";
import { showSource } from "./start.ts";

const SONGS = ["jazz-blue-lantern", "techno-neon-relay", "anime-starforge-opening", "chopin-waltz-a-minor-b150"], SECONDS = process.env.CI ? 15 : 4;
const mode = (page: Page, value: string) => expect(page.locator("#appRoot")).toHaveAttribute("data-mode", value, { timeout: 40_000 });
const status = (page: Page, value: string) => expect(page.locator("#status")).toHaveAttribute("data-status", value, { timeout: 20_000 });
const heard = (page: Page) => expect.poll(() => page.locator(".vu i").evaluateAll((all) => all.some((m) => parseFloat(getComputedStyle(m).getPropertyValue("--l")) > 5)), { timeout: 20_000 }).toBe(true);
const events = async (page: Page) => { await page.locator(".explorer .end .ic").click(); await page.locator("[data-page=log]").click(); const text = (await page.locator("#debugLog").textContent())!; await page.keyboard.press("Escape"); return text.split("\n").filter(Boolean).map((line) => JSON.parse(line) as { event: string; total?: number }); };
const place = async (page: Page) => Number(await page.locator("#bar").inputValue());

for (const id of SONGS) test(id, async ({ page }, info) => {
  await page.goto("./");
  await page.locator(`#samples [data-sample=${id}]`).click(); await showSource(page);
  await page.locator("#playBtn").click();
  await mode(page, "playing");
  await heard(page);
  // Only the place, the clock and the meters change while a song plays.
  const changes = await page.evaluate(async (ms) => {
    const seen: string[] = [], watch = new MutationObserver((all) => { for (const { target } of all) { const e = target instanceof Element ? target : target.parentElement!; if (!e.closest(".vu, .lcd, .loud, .roll, .chip, .row, [data-section], .cb, .lane > .roll-head")) seen.push(e.outerHTML.slice(0, 200)); } });
    watch.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    await new Promise((r) => setTimeout(r, ms));
    watch.disconnect();
    return seen;
  }, SECONDS * 1000);
  expect(changes).toEqual([]);
  await expect(page.locator(".loud output").nth(1)).toHaveText(/^-\d/);
  if (id === SONGS[0]) {
    // An edit sounds while the song goes on, and so do another place, a repeated section, mute and the metronome.
    await page.locator("#tempo").fill("100"); await page.keyboard.press("Enter");
    await expect(page.locator(".cm-content")).toContainText("tempo: 100");
    await page.locator("[data-step='2']").click();
    // The place is one of the song with the new tempo, also when the edit is still going in.
    await expect.poll(() => place(page)).toBeGreaterThan(20);
    await page.locator("#loopBtn").click();
    await expect(page.locator("#loopBtn")).toHaveAttribute("aria-pressed", "true");
    await page.locator('button[aria-label="Metronome"]').click();
    // The volumes are closed while the editors are open.
    await page.locator("#volumesBtn").click();
    await page.getByRole("button", { name: "Mute Piano", exact: true }).first().click();
    await page.waitForTimeout(1500);
    const volume = page.getByLabel("Volume of Lead").first();
    await volume.focus(); for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  }
  await heard(page);
  await mode(page, "playing");
  const log = await events(page);
  expect(log.filter((e) => /plugin\.fault|\.failed/.test(e.event))).toEqual([]);
  info.annotations.push({ type: "underruns", description: String(log.findLast((e) => e.event === "audio.underrun")?.total ?? 0) });
  console.log(`${info.project.name} ${id}: ${info.annotations.at(-1)!.description} underruns`);
  await page.locator("#stopBtn").click();
  await mode(page, "idle");
  await page.locator("#stopBtn").click();
  // A pickup is in bar 0.
  expect(await place(page)).toBeLessThan(2);
});

test("the buttons while the song plays", async ({ page }) => {
  await page.goto("./");
  await page.locator(`#samples [data-sample=${SONGS[0]}]`).click(); await showSource(page);
  const play = page.locator("#playBtn"), stop = page.locator("#stopBtn"), now = page.locator(".chip[aria-current=step]");
  await page.locator("[data-step='2']").click(); const from = await place(page);
  await play.click(); await mode(page, "playing"); await heard(page);
  await expect(play).toHaveClass(/\bon\b/); await expect(play).toHaveAccessibleName("Play from the start"); await expect(stop).toHaveAccessibleName("Stop"); await expect(now).toHaveAttribute("data-step", "2");
  // It moves by bars and plays on.
  for (let i = 0; i < 4; i++) await page.locator("#onBtn").click();
  await expect.poll(() => place(page)).toBeGreaterThanOrEqual(from + 4); await mode(page, "playing");
  await play.click(); await expect.poll(() => place(page)).toBeLessThan(4); await mode(page, "playing"); await expect(now).toHaveAttribute("data-step", "0");
  await expect.poll(() => place(page)).toBeGreaterThan(1);
  await stop.click(); await mode(page, "idle"); expect(await place(page)).toBeGreaterThan(1);
  await expect(stop).toHaveAccessibleName("To the start"); await expect(play).not.toHaveClass(/\bon\b/);
  await stop.click(); expect(await place(page)).toBe(1);
});

test("nothing is exported while the song plays", async ({ page }) => {
  await page.goto("./");
  await page.locator(`#samples [data-sample=${SONGS[0]}]`).click(); await showSource(page);
  const files = page.getByRole("button", { name: "Save and export" }), entries = page.getByRole("menuitem", { name: /MIDI|audio/ }), off = (n: number) => expect.poll(() => entries.evaluateAll((all) => [all.length, all.filter((e) => (e as HTMLButtonElement).disabled).length])).toEqual([4, n]);
  await expect(page.locator("#playBtn")).toBeEnabled();
  await files.click(); await off(0); await page.keyboard.press("Escape");
  await page.locator("#playBtn").click(); await mode(page, "playing");
  await files.click(); await off(4);
  await expect(page.getByRole("menuitem", { name: /^Save to a file/ })).toBeEnabled();
  await page.keyboard.press("Escape"); await page.locator("#stopBtn").click(); await mode(page, "idle");
  await files.click(); await off(0);
});

test("the page has the memory that its server allows", async ({ page }, { project }) => {
  await page.goto("./");
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(!project.name.startsWith("unshared"));
});

test("one press plays on after the system took the output away", async ({ page }) => {
  await page.addInitScript(() => {
    const outputs: AudioContext[] = [];
    Object.assign(window, { outputs, AudioContext: class extends AudioContext { constructor(options?: AudioContextOptions) { super(options); outputs.push(this); } } });
  });
  const outputs = () => page.evaluate(() => (window as unknown as { outputs: AudioContext[] }).outputs.map((c) => c.state));
  /** Without `back`, `resume` never answers. */
  const lose = (back: boolean) => page.evaluate(async (back) => { const c = (window as unknown as { outputs: AudioContext[] }).outputs.find((x) => x.state === "running")!; if (!back) c.resume = () => new Promise(() => {}); await c.suspend(); }, back);
  /** Beats from the start of a song in 4/4. */
  const beats = async () => Number(await page.locator("#bar").inputValue()) * 4 + Number(await page.locator("#beat").inputValue());
  await page.goto("./");
  await page.locator(`#samples [data-sample=${SONGS[0]}]`).click(); await showSource(page);
  await page.locator("#playBtn").click();
  await mode(page, "playing"); await heard(page);
  for (const back of [true, false]) {
    await expect.poll(() => place(page)).toBeGreaterThan(back ? 1 : 2);
    await lose(back);
    await mode(page, "idle"); await status(page, "status.paused");
    const at = await beats();
    await page.waitForTimeout(300);
    expect(await beats()).toBe(at);
    await page.locator("#playBtn").click();
    await mode(page, "playing"); await heard(page);
    // The place is what is heard, so it begins earlier by the delay of the output, which is less than a beat.
    expect(await beats()).toBeGreaterThanOrEqual(at - 1);
    await expect.poll(beats).toBeGreaterThan(at + 1);
    // One output is left. A slow computer may need the spare one also where the first would come back.
    await expect.poll(async () => (await outputs()).sort()).toEqual(back ? ["closed", "running"] : ["closed", "closed", "running"]);
  }
  await page.locator("#stopBtn").click();
  await mode(page, "idle");
});

test("a short song plays to its end, also after a bar of counting, and a note sounds alone", async ({ page }) => {
  const problems: string[] = [];
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page);
  await page.locator(".cm-content").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText('tempo: 240\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 1 { A { c4:4 | } }');
  for (let i = 0; i < 2; i++) {
    await page.keyboard.press("ControlOrMeta+Enter");
    await mode(page, "playing");
    await status(page, "status.finished");
    if (!i) await page.locator('button[aria-label^="Count"]').click();
    await page.locator(".cm-content").click();
  }
  // The button of a section stops what it started, and only shows that while it plays.
  const section = page.locator('[data-play="X"]');
  await expect(section).toHaveAccessibleName("Cycle X");
  await page.locator("[data-tab=notes]").click();
  await section.click();
  await mode(page, "playing");
  await expect(section).toHaveAccessibleName("Stop X");
  // A line runs over the notes, only while the song plays.
  const line = page.locator(".roll .roll-head"), at = async () => (await line.boundingBox())?.x ?? 0;
  await expect(line).toBeVisible();
  const from = await at();
  await expect.poll(at).not.toBe(from);
  // The lane below has the same line at the same place.
  expect(await page.locator(".roll-head").evaluateAll((all) => all.map((e) => e.getBoundingClientRect().x)).then(([a, b, ...more]) => [Math.abs(a - b) < 1, more.length])).toEqual([true, 0]);
  await section.click();
  await mode(page, "idle");
  await expect(section).toHaveAccessibleName("Cycle X");
  await expect(line).toBeHidden();
  await expect(page.locator("#loopBtn")).toHaveAttribute("aria-pressed", "false");
  await page.locator("[data-tab=sound]").click();
  await page.getByRole("button", { name: "Listen" }).click();
  await page.waitForTimeout(1500);
  expect((await events(page)).filter((e) => /failed/.test(e.event))).toEqual([]);
  expect(problems).toEqual([]);
});

test.describe("without a network", () => {
  test("a song plays", async ({ page, browserName }) => {
    test.skip(browserName !== "chromium", "Playwright takes the network from a service worker only in Chromium.");
    await openOffline(page);
    await page.locator(`#samples [data-sample=${SONGS[0]}]`).click(); await showSource(page);
    await page.locator("#playBtn").click();
    await mode(page, "playing");
    await heard(page);
  });
});

const LAYERS = `title: "Layers"\ntempo: 120\nbus Hall { effects { Reverb { } } }\ngroup Band { track Keys {\n  sound: SoraotoSynth.ep_keys\n  send { Hall: -6db }\n  effects { EQ { band1_enabled: true  band1_frequency: 200hz  band1_gain: 3db } }\n} }\ntrack Bass { sound: SoraotoSynth.finger_bass }\nsection A 8 { Keys { @1 loop { a4 | } } Bass { @1 loop { a1 | } } }\n`;
test("the analyzer shows the channel that is open", async ({ page }) => {
  await page.goto("./");
  await page.locator("#newSong").click(); await showSource(page);
  await page.locator(".cm-content").fill(LAYERS);
  const curve = (channel: string, inside = ".an") => page.locator(`${inside} [data-spectrum="${channel}"]`), open = async (channel: string) => { await page.locator("[data-view=mixer]").click(); await page.locator(`[data-channel="${channel}"] .nm`).click(); };
  /** The frequency of the highest point. */
  const top = (channel: string) => curve(channel).evaluate((e) => { const all = [...(e.getAttribute("d") ?? "").matchAll(/L(\S+) ([\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]); if (!all.length) return 0; const [x] = all.reduce((a, b) => (b[1] < a[1] ? b : a)); return 20 * 1000 ** (x / 1000); });
  await open("Keys");
  await expect(curve("Keys")).toHaveCount(1); await expect(curve("Keys")).not.toHaveAttribute("d");
  await page.locator("#playBtn").click(); await mode(page, "playing"); await heard(page);
  await expect.poll(() => top("Keys"), { timeout: 20_000 }).toBeGreaterThan(420); expect(await top("Keys")).toBeLessThan(460);
  await expect(curve("Keys", ".eq")).toHaveAttribute("d", /^M0 220L/);
  for (const channel of ["Band", "Hall", "master"]) { await open(channel); await expect(curve(channel), channel).toHaveAttribute("d", /^M0 96L/, { timeout: 15_000 }); }
  await open("Bass");
  await expect.poll(() => top("Bass"), { timeout: 15_000 }).toBeGreaterThan(50); expect(await top("Bass")).toBeLessThan(230);
  await page.locator("#stopBtn").click(); await mode(page, "idle");
  await expect(curve("Bass")).not.toHaveAttribute("d");
  // Without the editors nothing asks for the sound.
  await page.locator("#dockClose").click(); await expect(page.locator("[data-spectrum]")).toHaveCount(0);
});

/** Sixteen sections of a second each, of which the table shows a few. */
async function rows(page: Page) {
  await page.setViewportSize({ width: 1280, height: 700 }); await page.goto("./"); await page.locator("#newSong").click(); await showSource(page);
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+a");
  const names = Array.from({ length: 16 }, (_, i) => `S${i + 1}`);
  await page.keyboard.insertText(`tempo: 240\ntrack A { sound: SoraotoSynth.ep_keys }\n${names.map((n) => `section ${n} 1 { A { c4:4 | } }`).join("\n")}`);
  await expect(page.locator(".row")).toHaveCount(16);
  const grid = page.locator(".grid"), now = page.locator(".row.now"), top = () => grid.evaluate((e) => e.scrollTop);
  /** The row that plays is whole between the names above and the volumes below. */
  const seen = () => grid.evaluate((e) => { const at = (s: string) => e.querySelector(s)!.getBoundingClientRect(), row = e.querySelector(".row.now")?.getBoundingClientRect(); return !!row && row.top >= at(".corner").bottom - 1 && row.bottom <= at(".strip-head").top + 1; });
  return { grid, now, top, seen };
}

test("the table shows the section that plays and goes along with it", async ({ page }) => {
  const { grid, now, top, seen } = await rows(page);
  await expect(now).toHaveCount(0); expect(await top()).toBe(0);
  await page.locator("#playBtn").click(); await mode(page, "playing"); await expect(now).toHaveCount(1); await expect(now.locator("b")).toHaveText("S3", { timeout: 20_000 });
  expect(await now.evaluate((e) => parseFloat(e.style.getPropertyValue("--p")))).toBeGreaterThanOrEqual(0);
  await expect(now.locator("b")).toHaveText("S11", { timeout: 20_000 }); expect(await top()).toBeGreaterThan(0); expect(await seen()).toBe(true);
  // Who scrolls stays there, until the song starts again.
  await grid.hover(); await page.mouse.wheel(0, -3000); await expect.poll(top).toBe(0); await expect(now.locator("b")).toHaveText("S14", { timeout: 20_000 }); expect(await top()).toBe(0);
  await page.locator("#stopBtn").click(); await mode(page, "idle"); await expect(now).toHaveCount(0);
  await page.locator("[data-step='12']").click(); await page.mouse.move(5, 5); await page.locator("#playBtn").click(); await mode(page, "playing"); await expect.poll(seen).toBe(true);
  await page.locator("#stopBtn").click(); await mode(page, "idle");
});

test("the table stays where it is without the setting", async ({ page }) => {
  const { now, top } = await rows(page);
  await page.locator(".explorer .end .ic").click(); await page.locator("[data-page=display]").click(); await page.getByRole("switch", { name: "Follow the song while it plays" }).click(); await page.keyboard.press("Escape");
  await page.locator("#playBtn").click(); await expect(now.locator("b")).toHaveText("S12", { timeout: 20_000 }); expect(await top()).toBe(0);
  await page.locator("#stopBtn").click(); await mode(page, "idle");
});
