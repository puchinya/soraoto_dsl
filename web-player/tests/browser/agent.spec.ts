// The page with the WebMCP of the browser. An agent is played by `getTools` and `executeTool`.
import { readFileSync } from "node:fs";
import { type Page, expect, test } from "@playwright/test";

const SONG = 'title: "By Agent"\ntempo: 240\ntrack Lead { sound: SuperSynth.ep_keys }\nsection X 2 { Lead { @4 c4 d e f | g4:4 | } }\n';
interface Tools { getTools(): Promise<{ name: string }[]>; executeTool(tool: object, input: object): Promise<string> }
const names = (page: Page) => page.evaluate(async () => (await (document as unknown as { modelContext: Tools }).modelContext.getTools()).map((t) => t.name).sort());
/** The page adds its tools one after the other. */
const ready = (page: Page) => expect.poll(() => names(page)).toEqual(["check_song", "create_song", "edit_song", "list_songs", "list_sounds", "open_song", "play_song", "read_plugin_guide", "read_song", "read_soraoto_skill", "run_plugin_command", "stop_song"]);
/** A text comes back as it is, and anything else as JSON. */
const read = (answer: string) => (answer.startsWith("{") ? JSON.parse(answer) : answer);
const use = async (page: Page, name: string, input: object = {}) => read(await page.evaluate(async ([name, input]) => {
  const { modelContext } = document as unknown as { modelContext: Tools };
  return modelContext.executeTool((await modelContext.getTools()).find((t) => t.name === name)!, input as object);
}, [name, input] as const));

test("an agent reads the skill, makes a song, changes it and plays it", async ({ page }) => {
  await page.goto("./");
  await ready(page);
  expect(await use(page, "read_soraoto_skill")).toContain("# soraotoDSL");
  expect(await use(page, "read_soraoto_skill", { topic: "drums" })).toContain("# Drums");
  expect((await use(page, "list_songs", { find: "Blue Lantern" })).songs).toEqual([{ id: "jazz-blue-lantern", title: "Blue Lantern", kind: "sample" }]);
  await expect(page.locator(".welcome")).toBeVisible();
  expect(await use(page, "create_song", { text: SONG })).toEqual({ created: true, title: "By Agent", ok: true });
  await expect(page.locator(".welcome")).toBeHidden();
  await expect(page.locator("[data-clip]").first()).toBeVisible();
  expect(await use(page, "edit_song", { edits: [{ old_text: "g4:4", new_text: "a4:4" }] })).toEqual({ changed: true, ok: true });
  await expect(page.locator(".cm-content")).toContainText("a4:4");
  expect((await use(page, "edit_song", { edits: [{ old_text: "a4:4", new_text: "a4:9" }] })).errors[0].line).toBe(4);
  expect(await use(page, "play_song", { section: "X" })).toEqual({ playing: true });
  expect(await use(page, "stop_song")).toEqual({ playing: false });
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-content")).toContainText("g4:4");
});

test("an agent understands an external plugin, sets its state and runs a command", async ({ page }) => {
  const body = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url)), wave = (first: string) => `[${[first, ...Array.from({ length: 31 }, () => "0.5")].join(", ")}]`;
  await page.route("**/sketch.wasm*", (r) => r.fulfill({ body, contentType: "application/wasm", headers: { "Cross-Origin-Resource-Policy": "same-origin" } }));
  await page.goto("./");
  await ready(page);
  const song = (first: string) => `import plugin Sketch from "./sketch.wasm"\ntitle: "Drawn"\ntrack Lead { sound: Sketch { state { wave: ${wave(first)} } } }\nsection A 1 { Lead { c4:4 | } }\n`;
  const wrong = await use(page, "create_song", { text: song("7.0") });
  expect(wrong).toMatchObject({ created: false, ok: false, source: "external", state_errors: [{ place: "Lead.sound" }] });
  expect(await use(page, "create_song", { text: song("0.5") })).toMatchObject({ created: true, ok: true });
  expect((await use(page, "list_sounds", { find: "faded out" })).source).toBe("external");
  expect((await use(page, "read_plugin_guide", { name: "Sketch", topic: "commands" })).commands.join()).toContain("shape(name: string)");
  const { result } = await use(page, "run_plugin_command", { place: "Lead.sound", command: "shapes" });
  expect(await use(page, "run_plugin_command", { place: "Lead.sound", command: "shape", arguments: [result[0].value] })).toMatchObject({ done: true, changed_song: true });
  await expect(page.locator(".cm-content")).not.toContainText("0.5, 0.5, 0.5");
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+z");
  await expect(page.locator(".cm-content")).toContainText("0.5, 0.5, 0.5");
  expect(await use(page, "run_plugin_command", { place: "Lead.sound", command: "hang" })).toMatchObject({ done: false, source: "external" });
});

test("the skill is there as files, too", async ({ request }) => {
  expect(await (await request.get("skills/soraoto-dsl/SKILL.md")).text()).toMatch(/^---\nname: soraoto-dsl\ndescription: /);
});
