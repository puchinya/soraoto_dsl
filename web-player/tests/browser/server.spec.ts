// The sound server of this computer (spec §71) with the page: the real programs of the repository soraoto_sound_server. Nothing is heard.
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Page, expect, test } from "@playwright/test";
import { exported } from "./export.ts";
import { listen, runs } from "./heard.ts";

const root = new URL("../../../../soraoto_sound_server/", import.meta.url).pathname, release = path.join(root, "target/release"), tone = path.join(root, "target/debug/tone"), voices = path.join(root, "local");
test.skip(!existsSync(path.join(release, "soraoto-sound-server")) || !existsSync(tone), "there is no sound server beside this repository");
const SHOTS = process.env.SHOTS, shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

test.use({ actionTimeout: 8000, serviceWorkers: "block" });

let home = "", port = 0, server: ChildProcess | undefined;
async function start(more: string[] = []) {
  server = spawn(path.join(release, "soraoto-sound-server"), ["--port", String(port), "--home", home, "--plugin", tone, "--plugin", path.join(release, "soraoto-voicevox"), ...more], { stdio: ["ignore", "pipe", "ignore"] });
  const line = await new Promise<string>((done) => server!.stdout!.once("data", (d) => done(String(d))));
  port = Number(/:(\d+)\//.exec(line)![1]);
}
const stop = async () => { if (server?.exitCode === null && server.signalCode === null) { const over = new Promise((r) => server!.once("exit", r)); server.kill(); await over; } };
test.beforeEach(async () => { home = mkdtempSync(path.join(tmpdir(), "sound-server-")); port = 0; await start(); });
test.afterEach(async () => { await stop(); rmSync(home, { recursive: true, force: true }); });

const folder = (page: Page) => page.locator('[data-folder="server"]'), mode = (page: Page) => page.locator('[data-folder="server"] [data-server]');
async function connected(page: Page, text = "title: \"Empty\"\ntempo: 120\ntrack A { sound: SuperSynth }\nsection A 1 { A { c4 | } }\narrangement { A }\n") {
  await page.goto("./");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(text) });
  await page.locator("[data-clip]").first().waitFor();
  await page.locator('[data-shows="plugins"]').click();
  await folder(page).locator("input[type=number]").fill(String(port));
  await folder(page).locator("button.go").click();
  await expect(mode(page)).toHaveAttribute("data-server", "waiting");
  const code = await folder(page).locator(".code").innerText(), [allow] = await Promise.all([page.context().waitForEvent("page"), folder(page).locator("a.button").click()]);
  await expect(allow.getByText(code)).toBeVisible();
  await shot(page, "waiting");
  await allow.locator("button").first().click();
  await expect(mode(page)).toHaveAttribute("data-server", "on");
  await allow.close();
}

test("connects after the user allows it, and by itself from then on", async ({ page }) => {
  await connected(page);
  await expect(folder(page).locator('[data-served="voicevox"]')).toBeVisible();
  await shot(page, "on");
  await page.reload();
  await expect(mode(page)).toHaveAttribute("data-server", "on");
  await expect(page.locator("#serverState")).toHaveAttribute("data-server", "on");
  await stop();
  await expect(mode(page)).toHaveAttribute("data-server", "lost");
  await shot(page, "lost");
  await start();
  await expect(mode(page)).toHaveAttribute("data-server", "on", { timeout: 20_000 });
});

test("the dialog tells the places, and a revoked page has to ask again", async ({ page }) => {
  await connected(page);
  await page.locator("#serverState").click();
  const box = page.locator(".server-box");
  // On the same computer its group comes first. The other one tells about devices.
  await expect(box.locator("[data-group]")).toHaveCount(2);
  await expect(box.locator("[data-group]").first()).toHaveAttribute("data-group", "here");
  await expect(box.locator("[data-group=here]")).toContainText("In use");
  await expect(box.locator("[data-group=far]")).not.toContainText("In use");
  for (const more of ["sites", "storage"]) await box.locator(`[data-more=${more}] summary`).click();
  await expect(box.getByText("config.yaml", { exact: false }).last()).toBeVisible();
  await expect(box.getByText(/resources$/)).toBeVisible();
  await expect(box.getByText("this browser", { exact: false })).toBeVisible();
  await expect(box.getByRole("button", { name: "Remove permission" })).toHaveCount(1);
  await shot(page, "dialog");
  await box.getByRole("button", { name: "Remove permission" }).click();
  await expect(page.locator("#serverState")).toBeHidden();
  await page.reload();
  await expect(mode(page)).toHaveAttribute("data-server", "off");
});

test("the user measures the line, sees what it costs, and takes the advice", async ({ page }) => {
  await connected(page);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  const box = page.locator("dialog.settings"), row = box.locator(".so", { has: page.locator("#measure") });
  await box.locator('[data-page="audio"]').click();
  await expect(row).toContainText("It uses up to 2 MB of data each time.");
  await shot(page, "measure");
  await row.getByRole("button", { name: "Measure" }).click();
  await expect(row).toContainText(/Round trip .* ms · .* Mbps down · \d+ KB of data used\. We suggest \d+ s\./);
  const used = Number(await row.locator("#measure").getAttribute("data-used"));
  expect(used).toBeGreaterThan(256 << 10); expect(used).toBeLessThanOrEqual(2_000_000);
  await shot(page, "measured");
  const use = row.getByRole("button", { name: /^Use / }), n = /\d+/.exec(await use.innerText())![0];
  await use.click();
  await expect(box.locator(".so", { hasText: "Voices to have before playing" }).locator("select")).toHaveValue(n);
  await box.locator(".head button").click();
  await page.locator("#serverState").click();
  await page.locator("[data-more=storage] summary").click();
  await expect(page.locator("#traffic")).toContainText(/\d+ [KM]B received · \d+ KB sent/);
  await shot(page, "traffic");
});

const song = (plugin: string, id: string, words: string, state = "") => `title: "Served"\ntempo: 120\nimport plugin ${plugin} from "server:${id}"\ntrack Voice { sound: ${plugin}${state}  performance: vocal { language: "ja" } }\nsection A 2 {\n  Voice { @2 c4 d | e4 f | }\n  Voice.lyrics { "${words}" }\n}\narrangement { A }\n`;
const status = (page: Page) => page.locator("#status"), says = (page: Page, key: string) => expect(status(page)).toHaveAttribute("data-status", key, { timeout: 25_000 });
async function peakOf(page: Page) {
  const { bytes: wav } = await exported(page, {}, 20_000).catch(async (e: Error) => { throw new Error(`${e.message}: ${await page.locator("#banner, #status").allInnerTexts()}`); });
  let peak = 0;
  for (let at = 44; at + 3 <= wav.length; at += 3) peak = Math.max(peak, Math.abs(wav.readIntLE(at, 3)));
  return peak / 2 ** 23;
}

test("a song sings through the server, can be edited without it, and goes on when it is back", async ({ page }) => {
  await connected(page, song("Tone", "tone", "ら ら ら ら"));
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  expect(await peakOf(page)).toBeGreaterThan(0.05);
  await stop();
  await expect(mode(page)).toHaveAttribute("data-server", "lost");
  await page.reload();
  await page.locator(".welcome").getByRole("button", { name: /^Served/ }).click();
  await expect(page.locator('[data-clip="A/Voice"]')).toBeVisible();
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  await page.locator("#playBtn").click();
  await says(page, "status.voiceFailed");
  await expect(page.locator("#banner")).toContainText("not connected");
  await start();
  await expect(page.locator("#serverState")).toHaveAttribute("data-server", "on", { timeout: 20_000 });
  await says(page, "status.finished");
  expect(await peakOf(page)).toBeGreaterThan(0.05);
});

test("an instrument that ends is made again, and one that ends twice can be restarted", async ({ page }) => {
  await connected(page, song("Tone", "tone", "crash crash crash crash"));
  await page.locator("#playBtn").click();
  await says(page, "status.voiceFailed");
  await expect(folder(page).locator('.stopped[data-served="tone"]')).toBeVisible();
  await shot(page, "stopped");
  await expect(page.locator("#serverState")).toHaveAttribute("data-server", "on");
  // The song still ends it, so another one first.
  await page.locator("#stopBtn").click(); await page.locator("#stopBtn").click();
  await page.locator(".cm-content").fill(song("Tone", "tone", "ら ら ら ら"));
  await page.locator(".cm-content").press("ControlOrMeta+Enter");
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  await folder(page).locator(".stopped button").click();
  await expect(folder(page).locator('.plug[data-served="tone"]')).toBeVisible();
});

test("the sound of a window comes by itself, whole and soon", async ({ page }) => {
  await listen(page);
  await connected(page, song("Tone", "tone", "ら ら ら ら"));
  await page.locator('[data-clip="A/Voice"]').click(); await page.locator("[data-tab=sound]").click();
  const button = page.locator(".dock").getByRole("button", { name: "Window", exact: true });
  await expect(button).toBeVisible();
  await page.evaluate(() => addEventListener("click", () => { (window as any).clicked = performance.timeOrigin + performance.now(); }, true));
  await button.click();
  await page.waitForTimeout(3600);
  // One second, and half a second two seconds after the window opened. The steepest step of its tone at 48 kHz is 0.0007.
  const from = await page.evaluate(() => (window as any).clicked as number), all = await runs(page, 0.01), second = all.filter((r) => r.at - from > 1500);
  console.log("runs", JSON.stringify(all.map((r) => ({ ...r, at: Math.round(r.at - from) }))));
  // A computer that is busy may be late once, and then more lies ready. Nothing is lost by it.
  expect(all.length - 2).toBeLessThanOrEqual(1);
  expect(second.length).toBeGreaterThan(0);
  expect(Math.abs(second.reduce((n, r) => n + r.length, 0) - 0.5)).toBeLessThan(0.01);
  expect(all.reduce((n, r) => n + r.length, 0)).toBeGreaterThan(1.2);
  expect(second[0].at - from - 2000).toBeLessThan(250);
});

test("the browser of plugins has them, and a track can use one", async ({ page }) => {
  await connected(page, song("Tone", "tone", "ら ら ら ら"));
  await page.locator("#pluginsBtn, [aria-controls=plugins]").first().click();
  const list = page.locator("aside.browser");
  await expect(list.locator('[data-group="server"]')).toBeVisible();
  await list.locator('[data-plugin="+server:voicevox"]').click();
  await shot(page, "browser");
  await list.getByRole("button", { name: "Use in a new track" }).click();
  await page.locator("dialog.ask button.go").click();
  await expect(folder(page).locator('[data-served="voicevox"]')).toContainText("used by 1");
});

test("VOICEVOX: terms, files, a voice in its screen, and a song", async ({ page }) => {
  test.skip(!existsSync(path.join(voices, "voices/s0.vvm")), "the voice is not here");
  await connected(page, song("Voicevox", "voicevox", "ど れ み ふぁ"));
  await folder(page).locator('[data-served="voicevox"] summary button').first().click();
  const screen = page.locator(".dock");
  // Without a voice the page says what to do, and leads there.
  await page.locator('.dock .head [role="tab"]').first().click();
  await page.locator("#playBtn").click();
  await expect(page.locator("#banner")).toContainText("まだ声がありません", { timeout: 20_000 });
  await page.locator("#stopBtn").click(); await page.locator("#stopBtn").click();
  await page.locator("#openFailed").click();
  await expect(page.locator(".dock").getByRole("tab", { name: "Voices and terms" })).toBeVisible();
  await shot(page, "first");
  await screen.getByRole("tab", { name: "Voices and terms" }).click();
  await screen.locator('[data-offer="s0.vvm"] button').click();
  const ask = page.locator("dialog.ask");
  await expect(ask.locator("pre")).toContainText("利用規約");
  await shot(page, "terms");
  await ask.getByRole("button", { name: "Cancel" }).click();
  if (process.env.REAL_DOWNLOAD) { await screen.locator('[data-offer="libvoicevox_onnxruntime.dylib"] button').click(); await ask.locator("button.go").click(); }
  for (const [slot, file] of [["歌を作る部品", "runtime/lib/libvoicevox_onnxruntime.dylib"], ["音声モデル", "voices/s0.vvm"]] as const) {
    if (process.env.REAL_DOWNLOAD && slot === "歌を作る部品") continue;
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), screen.locator(".ui-files", { hasText: slot }).getByRole("button", { name: /Add/ }).first().click()]);
    await chooser.setFiles(path.join(voices, file));
  }
  for (const f of ["models/s0.vvm", "runtime/libvoicevox_onnxruntime.dylib"]) await expect(folder(page).locator(`[data-file="${f}"]`)).toBeVisible({ timeout: 30_000 });
  // Without the network, the terms can still be read.
  await page.context().setOffline(true);
  await screen.locator(".ui-files", { hasText: "音声モデル" }).getByRole("button", { name: "Read the terms" }).click();
  await expect(ask.locator("pre")).toContainText("利用規約");
  await ask.locator("button").last().click();
  await page.context().setOffline(false);
  await shot(page, "files");
  await screen.getByRole("tab", { name: "Singing" }).click();
  const canvas = screen.locator(".ui-canvas canvas").first();
  await expect(canvas).toBeVisible();
  await page.waitForTimeout(600);
  await canvas.click({ position: { x: 60, y: 30 } });
  await expect(page.locator(".menu")).toBeVisible();
  await shot(page, "menu");
  await page.locator(".menu button").nth(3).click();
  await expect(page.locator(".cm-content")).toContainText("s0.vvm");
  await expect(page.locator(".cm-content")).toContainText(/slots|models/);
  await shot(page, "chosen");
  await page.locator("#playBtn").click();
  await says(page, "status.finished");
  expect(await peakOf(page)).toBeGreaterThan(0.05);
});

test("an agent finds VOICEVOX before a song has it, chooses a voice and makes a song that sings", async ({ page, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium has WebMCP"); test.skip(!existsSync(path.join(voices, "voices/s0.vvm")), "the voice is not here");
  await stop();
  // The files that the user put there before.
  for (const [to, from] of [["runtime", "runtime/lib/libvoicevox_onnxruntime.dylib"], ["models", "voices/s0.vvm"]]) { const at = path.join(home, "resources/plugins/voicevox", to); mkdirSync(at, { recursive: true }); cpSync(path.join(voices, from), path.join(at, path.basename(from))); }
  await start(); await connected(page);
  const use = async (name: string, input: object = {}): Promise<any> => JSON.parse(await page.evaluate(async ([name, input]) => { const { modelContext } = document as any; return modelContext.executeTool((await modelContext.getTools()).find((t: { name: string }) => t.name === name), input); }, [name, input] as const));
  const found = await use("list_sounds", { find: "voicevox" }), [line] = found.not_in_song;
  expect(line).toBe('import plugin VOICEVOX from "server:voicevox"');
  expect((await use("read_plugin_guide", { name: "VOICEVOX" })).text).toContain("歌詞"); expect(JSON.stringify(await use("read_plugin_guide", { name: "VOICEVOX", topic: "commands" }))).toContain("models/s0.vvm");
  const models = ["models/s0.vvm"], all = async (command: string) => { const out: { value: string | number; label: string }[] = []; for (let from: number | undefined = 1; from;) { const part = await use("run_plugin_command", { name: "VOICEVOX", command, arguments: [models], from }); expect(part.done, JSON.stringify(part)).toBe(true); out.push(...part.result); from = part.next_from; } return out; };
  const singers = await all("voices"), teachers = await all("teachers"); expect(singers.length).toBeGreaterThan(20); expect(new Set(singers.map((v) => v.value)).size).toBe(singers.length);
  const { sound, changed_song } = await use("run_plugin_command", { name: "VOICEVOX", command: "choose", arguments: [models, Number(singers[0].value), Number(teachers[0].value)] });
  expect(changed_song).toBe(false); expect(sound).toContain("slots"); await expect(page.locator(".cm-content")).not.toContainText("VOICEVOX");
  expect(await use("create_song", { text: `${line}\ntitle: "Sung"\ntempo: 120\ntrack Vocal { sound: ${sound}  performance: vocal { language: "ja-JP" } }\nsection A 1 { Vocal { @4 c4 d e f | }  Vocal.lyrics { "ど れ み ふぁ" } }\n` })).toMatchObject({ created: true, ok: true });
  const over = async () => { let r = await use("render_song"); while (r.state === "running") r = await use("get_render_status", { job: r.job, wait_seconds: 2 }); return r; }, out = await over();
  expect(out.error).toBeUndefined(); expect(out.lufs).toBeGreaterThan(-50);
  // The song is the same, but nobody can know whether the server is. Each render is a new one, and says why.
  const anew = await over(); expect(anew).toMatchObject({ revision: out.revision, may_vary: "Vocal: VOICEVOX", processing: { kind: "new_render", why: "sound_server", same_request_as: out.render, instrument_cache: "unknown" } }); expect(anew.render).not.toBe(out.render);
  // This teacher cannot sing so low. The numbers tell it, the range of the teacher mends it, and the numbers tell that, too.
  const low = singers.find((v) => v.label.startsWith("青山龍星 (ノーマル)"))!, { sound: deep } = await use("run_plugin_command", { name: "VOICEVOX", command: "choose", arguments: [models, Number(low.value), Number(teachers[0].value)] });
  const rendered = async () => { const r = await over(); expect(r.error).toBeUndefined(); return r.render as string; }, vocal = { about: "vocal", channel: "Vocal" };
  const text = `${line}\ntitle: "Low"\ntempo: 100\ntrack Vocal {\n  sound: ${deep}\n  performance: vocal { language: "ja-JP" }\n}\nsection A 2 {\n  Vocal { @4 c3 e g a | g3:2 e:2 | }\n  Vocal.lyrics { "と お い そ ら の" }\n}\n`;
  expect(await use("create_song", { text })).toMatchObject({ ok: true });
  const first = await rendered(), before = await use("measure_song", vocal); expect(before.notes).toBe(6); expect(before.rows[0]).toMatchObject({ found: expect.stringMatching(/above the written pitch|not steady/), bar: 1, beat: 1, note: "c3", words: "と", line: text.split("\n").findIndex((l) => l.includes("c3 e g a")) + 1 });
  expect(await use("edit_song", { edits: [{ old_text: deep, new_text: deep.replace("{", "{ key_range: -12st ") }] })).toMatchObject({ ok: true });
  const second = await rendered(), after = await use("measure_song", { ...vocal, by: "note" }), sung = after.rows.map((r: unknown[]) => r[after.columns.indexOf("cents")]); expect(sung.length).toBe(6); expect(Math.abs(sung[0]), JSON.stringify(sung)).toBeLessThan(40);
  const change = await use("compare_renders", { before: first, after: second, ...vocal }); expect(change.rows[0]).toMatchObject({ bar: 1, beat: 1 }); expect(Math.abs(change.rows[0].cents[1])).toBeLessThan(40);
  // Every consonant that can be told is there, and nothing covers a voice that is alone.
  const words = await use("measure_song", { ...vocal, about: "words" }); expect(words.consonants, JSON.stringify(words)).toEqual({ measured: 1, not_heard: 0 }); expect(words.audible_percent.least).toBeGreaterThan(90);
  await stop(); await expect(mode(page)).toHaveAttribute("data-server", "lost"); await use("open_song", { id: "jazz-blue-lantern" });
  expect((await use("run_plugin_command", { name: "VOICEVOX", command: "voices", arguments: [models] })).unavailable).toContain("not connected");
});
