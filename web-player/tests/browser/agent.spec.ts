// The page with the WebMCP of the browser. An agent is played by `getTools` and `executeTool`.
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { type Page, expect, test } from "@playwright/test";
import { showSource } from "./start.ts";

const SONG = 'title: "By Agent"\ntempo: 240\ntrack Lead { sound: SoraotoSynth.ep_keys }\nsection X 2 { Lead { @4 c4 d e f | g4:4 | } }\n';
interface Tools { getTools(): Promise<{ name: string }[]>; executeTool(tool: object, input: object): Promise<string> }
const names = (page: Page) => page.evaluate(async () => (await (document as unknown as { modelContext: Tools }).modelContext.getTools()).map((t) => t.name).sort());
/** The page adds its tools one after the other. */
const ready = (page: Page) => expect.poll(() => names(page)).toEqual(["ask_user", "audition_sound", "cancel_render", "check_song", "compare_renders", "create_song", "edit_song", "get_render_status", "list_songs", "list_sounds", "listen_to_song", "measure_song", "open_song", "play_song", "read_notes", "read_plugin_guide", "read_sample", "read_song", "read_soraoto_skill", "render_song", "restore_render", "run_plugin_command", "stop_song"]);
/** A text comes back as it is, and anything else as JSON. */
const read = (answer: string) => (answer.startsWith("{") ? JSON.parse(answer) : answer);
const use = async (page: Page, name: string, input: object = {}) => read(await page.evaluate(async ([name, input]) => {
  const { modelContext } = document as unknown as { modelContext: Tools };
  return modelContext.executeTool((await modelContext.getTools()).find((t) => t.name === name)!, input as object);
}, [name, input] as const));

test("an agent reads the skill, makes a song, changes it and plays it", async ({ page }) => {
  await page.goto("./");
  await ready(page);
  expect(await use(page, "read_soraoto_skill")).toContain("# Soraoto DSL");
  expect(await use(page, "read_soraoto_skill", { topic: "drums" })).toContain("# Drums");
  expect((await use(page, "read_soraoto_skill", { topic: "macros", name: "Arpeggio" })).first_bar_of_example).toMatch(/^1 c4:/);
  expect((await use(page, "read_soraoto_skill", { name: "window" })).operator).toBe("window");
  expect((await use(page, "read_sample", { find: "Blue Lantern" })).samples).toMatchObject([{ id: "jazz-blue-lantern", title: "Blue Lantern", kind: "Jazz" }]);
  expect((await use(page, "read_sample", { id: "jazz-blue-lantern", section: "Bridge", part: "chords" })).pieces[0].text).toContain("Cm7");
  expect(await use(page, "list_songs")).toEqual({ songs: [] });
  await expect(page.locator(".welcome")).toBeVisible();
  expect(await use(page, "create_song", { text: SONG })).toEqual({ created: true, title: "By Agent", revision: expect.any(String), ok: true });
  await expect(page.locator(".welcome")).toBeHidden();
  await expect(page.locator("[data-clip]").first()).toBeVisible(); await showSource(page);
  expect(await use(page, "edit_song", { edits: [{ old_text: "g4:4", new_text: "a4:4" }] })).toEqual({ changed: true, revision: expect.any(String), ok: true });
  await expect(page.locator(".cm-content")).toContainText("a4:4");
  expect((await use(page, "edit_song", { edits: [{ old_text: "a4:4", new_text: "a4:9" }] })).errors[0].line).toBe(4);
  expect(await use(page, "play_song", { section: "X" })).toEqual({ playing: true });
  expect(await use(page, "stop_song")).toEqual({ playing: false });
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-content")).toContainText("g4:4");
});

test("an agent chooses an effect, puts it into the song and sets it", async ({ page }) => {
  await page.goto("./"); await ready(page); await use(page, "create_song", { text: SONG }); await showSource(page);
  const rows: string[] = []; let from: number | undefined;
  do { const part = await use(page, "read_soraoto_skill", { topic: "effects", ...(from && { from }) }); rows.push(...part.wanted_and_effect); from = part.next_from; } while (from);
  expect(rows.join("\n")).toMatch(/^warmth, .*: Distortion \(.*warmth/m);
  expect((await use(page, "list_sounds", { find: "overdrive" })).found.join("\n")).toContain("Distortion mode = overdrive: ");
  expect((await use(page, "list_sounds", { name: "Distortion", find: "drive" })).found.join("\n")).toMatch(/^drive: 0db\.\./m);
  const put = (from: string, to: string) => use(page, "edit_song", { edits: [{ old_text: from, new_text: to }] });
  expect(await put("SoraotoSynth.ep_keys }", "SoraotoSynth.ep_keys  effects { NoiseGate.vocal Distortion.warmth Chorus.classic } }")).toEqual({ changed: true, revision: expect.any(String), ok: true });
  expect(await put("Distortion.warmth", "Distortion.warmth { drive: 9db }")).toEqual({ changed: true, revision: expect.any(String), ok: true });
  expect(await put("drive: 9db", "drve: 9db")).toMatchObject({ changed: false });
  await expect(page.locator(".cm-content")).toContainText("drive: 9db");
});

test("an agent understands an external plugin, sets its state and runs a command", async ({ page }) => {
  const body = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url)), wave = (first: string) => `[${[first, ...Array.from({ length: 31 }, () => "0.5")].join(", ")}]`;
  await page.route("**/sketch.wasm*", (r) => r.fulfill({ body, contentType: "application/wasm", headers: { "Cross-Origin-Resource-Policy": "same-origin" } }));
  await page.goto("./");
  await ready(page);
  const song = (first: string) => `import plugin Sketch from "./sketch.wasm"\ntitle: "Drawn"\ntrack Lead { sound: Sketch { state { wave: ${wave(first)} } } }\nsection A 1 { Lead { c4:4 | } }\n`;
  const wrong = await use(page, "create_song", { text: song("7.0") });
  expect(wrong).toMatchObject({ created: false, ok: false, source: "external", state_errors: [{ place: "Lead.sound" }] });
  expect(await use(page, "create_song", { text: song("0.5") })).toMatchObject({ created: true, ok: true }); await showSource(page);
  expect((await use(page, "list_sounds", { find: "faded out" })).source).toBe("external");
  expect((await use(page, "read_plugin_guide", { name: "Sketch", topic: "commands" })).commands.join()).toContain("shape(name: string)");
  const { result } = await use(page, "run_plugin_command", { place: "Lead.sound", command: "shapes" });
  expect(await use(page, "run_plugin_command", { place: "Lead.sound", command: "shape", arguments: [result[0].value] })).toMatchObject({ done: true, changed_song: true });
  await expect(page.locator(".cm-content")).not.toContainText("0.5, 0.5, 0.5");
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-content")).toContainText("0.5, 0.5, 0.5");
  expect(await use(page, "run_plugin_command", { place: "Lead.sound", command: "hang" })).toMatchObject({ done: false, source: "external" });
});

test("an agent uses a plugin that the user installed, as long as it is switched on", async ({ page }) => {
  await page.goto("./"); await ready(page); await use(page, "create_song", { text: SONG }); await showSource(page);
  await page.locator('[data-shows="plugins"]').click(); const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator("#addPlugin").click()]);
  await chooser.setFiles({ name: "x.wasm", mimeType: "application/wasm", buffer: readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url)) });
  const menu = page.getByRole("button", { name: "Menu of Example Sketch" }), found = async () => (await use(page, "list_sounds", { find: "sketch" })).not_in_song; await expect(menu).toBeVisible();
  const [line] = await found(); expect(line).toMatch(/^import plugin ExampleSketch from soraoto\.example\.sketch$/);
  await menu.click(); await page.getByRole("menuitem", { name: "Switch off" }).click(); await expect.poll(found).toBeUndefined();
  await menu.click(); await page.getByRole("menuitem", { name: "Switch on" }).click(); await expect.poll(found).toEqual([line]);
  const { sound } = await use(page, "run_plugin_command", { name: "ExampleSketch", command: "shape", arguments: ["square"] });
  expect(await use(page, "create_song", { text: `${line}\n${SONG.replace("SoraotoSynth.ep_keys", sound)}` })).toMatchObject({ created: true, ok: true });
});

/** The files of the renders in the private folder of the browser, by the folder of their tab. Read anew when one goes away meanwhile. */
const kept = (page: Page) => page.evaluate(async () => {
  const root = await navigator.storage.getDirectory();
  for (let i = 0; ; i++) {
    try {
      const out: Record<string, number> = {}, all = await root.getDirectoryHandle("renders").catch(() => null) as any;
      if (all) for await (const tab of all.values()) { out[tab.name] = 0; for await (const render of tab.values()) for await (const _ of render.values()) out[tab.name]++; }
      return out;
    } catch (e) { if ((e as Error).name !== "NotFoundError" || i > 50) throw e; await new Promise((r) => setTimeout(r, 50)); }
  }
});
/** Asks for a job until its end. */
const over = async (page: Page, out: any) => { while (out.state === "running") out = await use(page, "get_render_status", { job: out.job, wait_seconds: 2 }); return out; };
const done = async (page: Page, name: string, input: object = {}) => over(page, await use(page, name, input));
/** What an audio file has in it, by the decoder of the browser. */
const decoded = (page: Page, data: string) => page.evaluate(async (data) => {
  const x = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer);
  return { channels: x.numberOfChannels, seconds: x.duration, peak: x.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
}, data);
const LONG = SONG.replace("tempo: 240", "tempo: 120").replace("SoraotoSynth.ep_keys }", "SoraotoSynth.ep_keys  effects { Reverb.room { mix: 0.2 } } }").replace("section X 2 { Lead { @4 c4 d e f | g4:4 | } }", "section X 4 { Lead { @4 c4 d e f | g4:4 | c5 b4 a g | c4:4 | } }");

test("an agent renders, measures, hears, compares and goes back, without a sound", async ({ page }) => {
  await page.goto("./"); await ready(page);
  await page.evaluate(() => { const w = window as any, connect = AudioNode.prototype.connect; w.sounded = 0; AudioNode.prototype.connect = function (this: AudioNode, ...a: any[]) { if (!(this.context instanceof OfflineAudioContext)) w.sounded++; return (connect as any).apply(this, a); } as any; });
  await use(page, "create_song", { text: LONG }); await showSource(page);
  const r = await done(page, "render_song", { before_effects: "Lead" });
  expect(r).toMatchObject({ render: "r1", bars: "1-4", sections: "X", before_effects: "Lead" }); expect(r.sound_not_kept).toBeUndefined(); expect(r.lufs).toBeLessThan(0);
  expect(Object.values(await kept(page))).toEqual([expect.any(Number)]); expect(Object.values(await kept(page))[0]).toBeGreaterThan(3);
  expect((await use(page, "measure_song", { about: "spectrum" })).stands_out.length).toBeGreaterThan(0);
  for (const [input, mimeType, seconds, channels] of [[{}, "audio/wav", 3.5, 1], [{ format: "flac", mode: "stereo" }, "audio/flac", 3.5, 2], [{ format: "opus", mode: "stereo" }, "audio/ogg", 3.5, 2], [{ channel: "Lead", before_effects: true }, "audio/wav", 3.5, 1]] as const) {
    const { content } = await use(page, "listen_to_song", { from_bar: 2, to_bar: 2, ...input }), about = JSON.parse(content[0].text), sound = await decoded(page, content[1].data);
    expect([content[1].type, content[1].mimeType, about.length_seconds]).toEqual(["audio", mimeType, seconds]); expect(sound.channels).toBe(channels); expect(Math.abs(sound.seconds - seconds)).toBeLessThan(0.02); expect(sound.peak).toBeGreaterThan(0.01);
  }
  const tried = await done(page, "audition_sound", { sounds: ["SoraotoSynth.warm_pad", "SoraotoSynth.pluck_bass"] }); expect(tried.sounds.map((s: unknown[]) => s[0])).toEqual(["t1", "t2"]);
  await use(page, "edit_song", { edits: [{ old_text: "g4:4", new_text: "a4:4" }] }); expect((await done(page, "render_song")).render).toBe("r2");
  expect((await use(page, "compare_renders", { before: "r1" })).different_lines).toEqual([{ line: 4, was: expect.stringContaining("g4:4"), now: expect.stringContaining("a4:4") }]);
  expect(await use(page, "restore_render", { render: "r1" })).toMatchObject({ restored: true }); await expect(page.locator(".cm-content")).toContainText("g4:4"); await expect(page.locator("#status")).toHaveAttribute("data-status", "said.agentRestored");
  const c = await done(page, "render_song", { edits: [{ old_text: "g4:4", new_text: "b4:4" }] }); expect(c.candidate).toBe(true); await expect(page.locator(".cm-content")).toContainText("g4:4");
  expect(await use(page, "restore_render", { render: c.render })).toMatchObject({ restored: true, revision: c.revision }); await expect(page.locator(".cm-content")).toContainText("b4:4"); await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+z"); await expect(page.locator(".cm-content")).toContainText("g4:4");
  expect(await page.evaluate(() => (window as any).sounded)).toBe(0);
  // Another song: nothing of this one stays.
  await use(page, "open_song", { id: "jazz-blue-lantern" }); await showSource(page); await expect.poll(async () => Object.values(await kept(page))).toEqual([0]);
  expect((await use(page, "measure_song", { about: "loudness" })).error).toContain("render_song first");
});

test("the user sees the render of an agent, stops it, and their own play ends it", async ({ page }) => {
  await page.goto("./"); await ready(page); await use(page, "open_song", { id: "jazz-blue-lantern" }); await showSource(page);
  const first = await use(page, "render_song"); await expect(page.locator("#agentRender")).toBeVisible(); await page.locator("#agentRender button").click();
  expect(await use(page, "get_render_status", { job: first.job })).toEqual({ job: first.job, state: "cancelled", reason: "The user stopped it." }); await expect(page.locator("#agentRender")).toBeHidden();
  const second = await use(page, "render_song"); await expect(page.locator("#agentRender")).toBeVisible(); await page.locator("#playBtn").click();
  expect((await over(page, second)).reason).toContain("began to play"); expect((await use(page, "render_song")).error).toContain("playing"); await expect(page.locator("#status")).toHaveAttribute("data-status", "status.playing"); await use(page, "stop_song");
});

test("a render outlives the calls that ask for it, and answers at once", async ({ page }) => {
  await page.goto("./"); await ready(page); await use(page, "open_song", { id: "jazz-blue-lantern" }); await showSource(page);
  // An agent that gives up its call as soon as it has begun.
  const bars = { from_bar: 1, to_bar: 8 };
  const gaveUp = await page.evaluate(async (bars) => { const { modelContext } = document as any, tool = (await modelContext.getTools()).find((t: any) => t.name === "render_song"), end = new AbortController(); setTimeout(() => end.abort()); return modelContext.executeTool(tool, bars, { signal: end.signal }).then((a: string) => a, (e: Error) => `${e.name} ${e.message}`); }, bars);
  await expect(page.locator("#agentRender")).toBeVisible(); test.info().annotations.push({ type: "gave up", description: gaveUp });
  const calls: number[] = [], timed = async (name: string, input: object = {}) => { const from = Date.now(), out = await use(page, name, input); calls.push(Date.now() - from); return out; };
  // It has lost the number, too.
  const { job } = await timed("get_render_status"); expect((await timed("render_song", bars)).job).toBe(job);
  for (let i = 0; i < 20; i++) { const out = await timed("get_render_status", { job }); expect(out.job).toBe(job); if (out.state !== "running") break; await page.waitForTimeout(50); }
  expect(Math.max(...calls), String(calls)).toBeLessThan(1000);
  expect(await over(page, await use(page, "get_render_status", { job }))).toMatchObject({ job, state: "done", render: "r1" }); expect((await use(page, "measure_song", { about: "loudness" })).render).toBe("r1");
  await use(page, "edit_song", { edits: [{ old_text: "tempo: ", new_text: "tempo:  " }] });
  const other = await use(page, "render_song", bars); expect(await use(page, "cancel_render", { job: other.job })).toMatchObject({ state: "cancelled", reason: "The agent stopped it." }); await expect(page.locator("#agentRender")).toBeHidden();
  // A page that was loaded anew knows nothing of it, and takes it for no other.
  await page.reload(); await ready(page); await use(page, "create_song", { text: LONG }); await showSource(page); await done(page, "render_song"); expect((await use(page, "get_render_status", { job })).error).toContain("loaded anew");
});

test("two tabs keep their own sound, a closed one leaves none, and a full browser still gives numbers", async ({ page, context }) => {
  const other = await context.newPage();
  for (const p of [page, other]) { await p.goto("./"); await ready(p); await use(p, "create_song", { text: LONG }); await done(p, "render_song"); }
  expect(Object.keys(await kept(page))).toHaveLength(2); await other.close();
  // What the closed tab left goes when a page has been open for a while.
  await page.reload(); await expect.poll(async () => Object.keys(await kept(page)).length, { timeout: 20_000 }).toBe(0);
  await page.evaluate(() => { navigator.storage.estimate = async () => ({ quota: 1000, usage: 900 }); });
  await ready(page); await use(page, "create_song", { text: LONG }); await showSource(page); const out = await done(page, "render_song");
  expect(out.sound_not_kept).toContain("too little room"); expect((await use(page, "measure_song", { about: "loudness" })).rows[0].lufs).toBe(out.lufs); expect((await use(page, "listen_to_song", { from_bar: 1, to_bar: 1 })).error).toContain("too little room");
});

test("an agent that looks early is told that tools will come", async ({ page }) => {
  // The browser of the tests may not have `waitForToolsUntil` yet, so it is put there, before the page begins.
  await page.addInitScript(() => {
    const w = window as any, context = (document as any).modelContext, register = context.registerTool.bind(context); w.steps = [];
    context.registerTool = (...a: unknown[]) => { w.steps.push("tool"); return register(...a); };
    context.waitForToolsUntil = (p: Promise<unknown>) => { w.steps.push(document.querySelector("#appRoot") ? "late" : "wait"); void p.then(() => w.steps.push("done")); };
  });
  await page.goto("./"); await ready(page);
  await expect.poll(() => page.evaluate(() => (window as any).steps)).toEqual(["wait", ...Array(23).fill("tool"), "done"]);
});

test("the skill is there as files, too", async ({ request }) => {
  expect(await (await request.get("skills/soraoto-dsl/SKILL.md")).text()).toMatch(/^---\nname: soraoto-dsl\ndescription: /);
});

const PAIR = { question: "Which <b>ending</b>?", renders: ["r1", "r2"], from_bar: 1, to_bar: 2 };
/** A song with two renders. The second is different in its second bar. */
async function rendered(page: Page) {
  await page.goto("./"); await ready(page); await use(page, "create_song", { text: LONG }); await showSource(page); await done(page, "render_song");
  await use(page, "edit_song", { edits: [{ old_text: "g4:4", new_text: "a4:4" }] }); await done(page, "render_song");
}

test("the user compares two renders and answers, while the song goes on being there", async ({ page }) => {
  await rendered(page);
  const editor = page.locator(".cm-content"), panel = page.locator("#agentAsk"), play = page.locator("#agentAskPlay"), send = page.locator("#agentAskSend"), side = (s: string) => panel.locator(`[data-side=${s}]`), place = async () => Number(await page.locator("#agentAskPlace").inputValue());
  await editor.click(); await page.keyboard.press("ControlOrMeta+End");
  const answer = use(page, "ask_user", PAIR); await expect(panel).toBeVisible();
  // It takes no key from the user, sounds not by itself, and shows what the agent wrote as text.
  await page.keyboard.type("// mine"); await expect(editor).toContainText("// mine"); await expect(play).toHaveAttribute("aria-label", "Play"); await expect(panel.locator(".says")).toHaveText("Which <b>ending</b>?"); await expect(panel).toContainText("X · Bars 1–2 · Master"); await expect(send).toBeDisabled();
  await side("B").click(); await expect(play).toHaveAttribute("aria-label", "Stop"); await expect.poll(place).toBeGreaterThan(0.3); await side("A").click(); await expect(side("A")).toHaveAttribute("aria-pressed", "true"); expect(await place()).toBeGreaterThan(0.3);
  // To hear a sound is no answer.
  await expect(send).toBeDisabled();
  // The song and the question never sound together.
  await page.locator("#playBtn").click(); await expect(play).toHaveAttribute("aria-label", "Play"); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "playing");
  await play.click(); await expect(page.locator("#appRoot")).toHaveAttribute("data-mode", "idle"); await expect(play).toHaveAttribute("aria-label", "Stop");
  await page.locator("#agentAskComment").fill("softer end"); await page.locator("#agentAskFold").click(); await expect(panel).toBeHidden(); await page.locator("#agentAskFolded button").click();
  await expect(page.locator("#agentAskComment")).toHaveValue("softer end"); await expect(play).toHaveAttribute("aria-label", "Play");
  await panel.getByRole("radio", { name: "B", exact: true }).check(); await send.click(); await expect(panel).toBeHidden();
  let out = await answer; if (out.waiting) { await expect(page.locator("#status")).toHaveAttribute("data-status", "said.agentKept"); out = await use(page, "ask_user", PAIR); }
  expect(out).toMatchObject({ answered: true, chose: "B", render: "r2", comment: "softer end", listened: ["A", "B"], outdated: true });
});

test("a question fits every screen, and the keyboard is enough for it", async ({ page }) => {
  await rendered(page); const first = use(page, "ask_user", PAIR); const panel = page.locator("#agentAsk"); await expect(panel).toBeVisible();
  for (const [width, height] of [[1280, 800], [800, 700], [390, 844], [320, 568], [844, 390], [667, 375]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(() => page.evaluate(() => {
      const box = document.querySelector("#agentAsk")!.getBoundingClientRect(), top = document.querySelector(".top")!.getBoundingClientRect(), below = [...document.querySelectorAll(".bottom:not(.quiet),.screens")].map((e) => e.getBoundingClientRect().top), form = document.querySelector("#agentAsk form")!;
      return { inside: box.left >= 0 && box.right <= innerWidth && box.top >= top.bottom - 1 && box.bottom <= Math.min(innerHeight, ...below) + 1, tall: box.height <= innerHeight * 0.6 + 1, wide: form.scrollWidth <= form.clientWidth };
    }), `${width}x${height}`).toEqual({ inside: true, tall: true, wide: true });
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator("#agentAskFold").focus(); const press = async (...keys: string[]) => { for (const k of keys) await page.keyboard.press(k); };
  await press("Tab", "Tab"); await expect(page.locator("#agentAskPlay")).toBeFocused(); await press("Space"); await expect(page.locator("#agentAskPlay")).toHaveAttribute("aria-label", "Stop"); await press("Escape"); await expect(page.locator("#agentAskPlay")).toHaveAttribute("aria-label", "Play");
  await press("Tab", "ArrowRight"); expect(Number(await page.locator("#agentAskPlace").inputValue())).toBeGreaterThan(0); await press("Tab", "Tab", "Tab", "Space", "Tab"); await page.keyboard.type("ok"); await press("Tab", "Tab", "Enter");
  await expect(panel).toBeHidden();
  let out = await first; if (out.waiting) out = await use(page, "ask_user", PAIR); expect(out).toMatchObject({ answered: true, chose: "A", comment: "ok" });
  // A question without a sound, which the user closes.
  const closed = use(page, "ask_user", { question: "Bright or calm?", choices: ["Bright", "Calm"] }); await expect(panel).toBeVisible(); await expect(page.locator("#agentAskPlay")).toHaveCount(0); await page.locator("#agentAskClose").click(); out = await closed; expect(out.answered).toBe(false); expect(out.reason).toContain("user closed");
});

test("two sounds change places without a step, and repeat without a click", async ({ page }) => {
  await page.goto("./");
  const code = stripTypeScriptTypes(readFileSync(new URL("../../src/core/evaluate/pair.ts", import.meta.url), "utf8"));
  const out = await page.evaluate(async (code) => {
    const { Pair } = await import(URL.createObjectURL(new Blob([code], { type: "text/javascript" }))), rate = 48000, n = rate / 2;
    // The same slow wave twice, once at half its height, with nothing at both ends as `trimmed` leaves it.
    const wave = (g: number) => { const x = Float32Array.from({ length: n }, (_, i) => g * Math.sin(2 * Math.PI * 100 * i / rate) * Math.min(1, i / 240, (n - 1 - i) / 240)); return [x, x.slice()]; };
    const context = new OfflineAudioContext(2, 2 * rate, rate), pair = new Pair([wave(0.8), wave(0.4)], rate), places: number[] = [], at = (t: number, f: () => void) => void context.suspend(t).then(() => { f(); return context.resume(); });
    pair.play(context, context.destination);
    at(0.704, () => { places.push(pair.place); pair.choose(1); places.push(pair.place); }); at(1.504, () => { pair.stop(); places.push(pair.place); });
    const x = (await context.startRendering()).getChannelData(0), top = (a: number, b: number) => x.slice(a * rate, b * rate).reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    let step = 0; for (let i = 1; i < x.length; i++) step = Math.max(step, Math.abs(x[i] - x[i - 1]));
    return { step, places, first: top(0.55, 0.7), second: top(0.73, 0.95), end: top(1.6, 2) };
  }, code);
  // The wave itself goes up by 0.0105 from one sample to the next.
  expect(out.step).toBeLessThan(0.0125); expect(out.first).toBeCloseTo(0.8, 2); expect(out.second).toBeCloseTo(0.4, 2); expect(out.end).toBe(0);
  expect(out.places[0]).toBeCloseTo(0.204, 1); expect(out.places[1]).toBe(out.places[0]); expect(out.places[2]).toBeCloseTo(0.004, 1);
});

test("an agent measures a voice on the threads of the browser, mends a note and compares", async ({ page }) => {
  await page.goto("./"); await ready(page);
  const song = (curve: string) => `title: "Sung"\ntempo: 240\ntrack Vocal { sound: SoraotoSynth.vocal_ah  performance: vocal { language: "ja-JP" } }\nsection A 8 {\n  Vocal {\n    @2 c4 e | g4 a${curve} | g4 e | f4 d | g4 e | f4 d | g4 e | f4 d |\n  }\n}\n`;
  const render = () => done(page, "render_song"), vocal = { about: "vocal", channel: "Vocal" };
  const made = await use(page, "create_song", { text: song("{ pitch_curve: curve { 0.7st 0.7st } }") }); expect(made).toMatchObject({ ok: true }); expect(await render()).toMatchObject({ render: "r1" });
  const whole = await use(page, "measure_song", vocal); expect(whole).toMatchObject({ render: "r1", notes: 16, pitch_measured: 16 });
  // The curve is a wish of the song, so the voice that follows it is right.
  expect(whole.rows.filter((r: { cents?: number }) => r.cents)).toEqual([]);
  expect(await use(page, "edit_song", { edits: [{ old_text: "{ pitch_curve: curve { 0.7st 0.7st } }", new_text: "" }] })).toMatchObject({ ok: true }); await render();
  // The threads that follow the voice also set it beside the whole sound.
  const many = await done(page, "measure_song", { ...vocal, about: ["vocal", "words", "loudness"] }); expect(many).toMatchObject({ state: "done", render: "r2", results: { vocal: { notes: 16 }, words: { notes: 16 } } }); expect(many.failed).toBeUndefined();
  expect((await use(page, "measure_song", { ...vocal, about: "words" })).audible_percent.measured).toBe(16);
  const rows = await use(page, "measure_song", { ...vocal, by: "note" }), cents = rows.columns.indexOf("cents"); for (const r of rows.rows) expect(Math.abs(r[cents])).toBeLessThan(20);
  expect(await use(page, "compare_renders", { before: "r1", ...vocal })).toMatchObject({ before: "r1", after: "r2", notes: 16 });
});

test("a public sample: something of every topic of a list, a difference apart from the values, and a kept render", async ({ page }) => {
  await page.goto("./"); await ready(page); await use(page, "open_song", { id: "anime-starforge-opening" }); await showSource(page);
  const about = ["phrases", "motifs", "tension", "arrangement", "melody", "structure"], all = await done(page, "measure_song", { about, section: "Hook" });
  for (const topic of about) expect(all.results[topic].rows.length, topic).toBeGreaterThan(0);
  const m = await use(page, "measure_song", { about: "melody", channel: "Lead", section: "Hook", compare_to: "A" });
  expect(m).toMatchObject({ comparison: { current: "33-48 Hook", reference: "9-24 A", delta: "current - reference" }, rows: [{ track: "Lead", current: { range: "b4..c6", semitones: 13, highest: { note: "c6", bar: 45, beat: 3.5 } }, delta: { semitones: -6, rest_percentage_points: -4, notes_per_bar: -0.1 } }] });
  const bars = { from_bar: 33, to_bar: 33 }, first = await done(page, "render_song", bars), second = await done(page, "render_song", bars), third = await done(page, "render_song", { ...bars, again: true });
  expect(first.processing).toEqual({ kind: "new_render", why: "none_kept", instrument_cache: "unknown" }); expect([second.render, second.processing]).toEqual([first.render, { kind: "kept_render", made_by_job: first.job }]);
  expect(third.processing).toMatchObject({ kind: "new_render", why: "asked_again", same_request_as: first.render });
});
