// The page with the WebMCP of the browser. An agent is played by `getTools` and `executeTool`.
import { type Page, expect, test } from "@playwright/test";

const SONG = 'title: "By Agent"\ntempo: 240\ntrack Lead { sound: SuperSynth.ep_keys }\nsection X 2 { Lead { @4 c4 d e f | g4:4 | } }\n';
interface Tools { getTools(): Promise<{ name: string }[]>; executeTool(tool: object, input: object): Promise<string> }
const names = (page: Page) => page.evaluate(async () => (await (document as unknown as { modelContext: Tools }).modelContext.getTools()).map((t) => t.name).sort());
/** A text comes back as it is, and anything else as JSON. */
const read = (answer: string) => (answer.startsWith("{") ? JSON.parse(answer) : answer);
const use = async (page: Page, name: string, input: object = {}) => read(await page.evaluate(async ([name, input]) => {
  const { modelContext } = document as unknown as { modelContext: Tools };
  return modelContext.executeTool((await modelContext.getTools()).find((t) => t.name === name)!, input as object);
}, [name, input] as const));

test("an agent reads the skill, makes a song, changes it and plays it", async ({ page }) => {
  await page.goto("./");
  await expect.poll(() => names(page)).toEqual(["check_song", "create_song", "edit_song", "list_songs", "list_sounds", "open_song", "play_song", "read_song", "read_soraoto_skill", "stop_song"]);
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

test("the skill is there as files, too", async ({ request }) => {
  expect(await (await request.get("skills/soraoto-dsl/SKILL.md")).text()).toMatch(/^---\nname: soraoto-dsl\ndescription: /);
});
