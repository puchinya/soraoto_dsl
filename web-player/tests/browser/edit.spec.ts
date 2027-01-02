// Changes songs on the screen as a user does, and checks what stands in their text.
import { readFileSync } from "node:fs";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { complains } from "./complaints.ts";
import { listen as tap, peak } from "./heard.ts";
import { showSource } from "./start.ts";

const button = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });
const sound = (page: Page) => expect(page.locator("#problemsBtn")).not.toHaveText(/Errors/);
/** The text of the song, as it is saved to a file. */
async function text(page: Page) {
  // Chromium drops a download after ten in a second.
  for (;;) { const [file] = await Promise.all([page.waitForEvent("download", { timeout: 1100 }).catch(() => null), page.keyboard.press("ControlOrMeta+Shift+s")]); if (file) return readFileSync(await file.path(), "utf8"); }
}
const has = async (page: Page, ...all: (string | RegExp)[]) => { for (const one of all) await expect.poll(() => text(page), { timeout: 5000 }).toMatch(one instanceof RegExp ? one : new RegExp(one.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))); await sound(page); };
const tab = (page: Page, name: string) => page.locator(`[data-tab=${name}]`).click(), view = (page: Page, name: string) => page.locator(name === "sections" ? "[data-arrange=table]" : `[data-view=${name}]`).click();
const clip = (page: Page, name: string) => page.locator(`[data-clip="${name}"]`);
const answer = async (page: Page, values: string[], ok = "Add") => { const ask = page.locator("dialog.ask"); for (const [i, v] of values.entries()) await ask.locator("input,textarea").nth(i).fill(v); await button(ask, ok).click(); await expect(ask).toBeHidden(); };
const item = async (page: Page, name: string | RegExp) => page.getByRole("menuitem", { name }).click();
const field = async (page: Page | Locator, label: string, value: string) => { const at = page.locator("label.fr", { has: ("page" in page ? page.page() : page).getByText(label, { exact: true }) }).locator("input,select").first(); if (await at.evaluate((e) => e.tagName) === "SELECT") await at.selectOption(value); else { await at.fill(value); await at.press("Enter"); } };
const write = async (page: Page, song: string) => { await page.locator(".cm-content").first().click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(song); await expect.poll(() => text(page)).toBe(song); /* The screen follows after a short rest. */ await page.waitForTimeout(600); await sound(page); };

test.beforeEach(async ({ page }) => {
  const problems: string[] = [];
  // Firefox gives this advice about speed to any page that draws while it scrolls. It is no mistake.
  page.on("pageerror", (e) => problems.push(e.message)); page.on("console", (m) => { if (complains(m)) problems.push(m.text()); });
  (page as unknown as { problems: string[] }).problems = problems;
  await page.goto("./");
  await page.locator("#newSong").click(); await showSource(page);
  await expect(clip(page, "A/Keys")).toBeVisible();
});
test.afterEach(({ page }) => { expect((page as unknown as { problems: string[] }).problems).toEqual([]); });

test("notes: place, choose, move, stretch, copy, erase, and back", async ({ page }) => {
  await button(page, "With notes").click();
  const roll = page.getByRole("application", { name: "Piano roll" });
  await roll.focus();
  // The cursor begins at C4. The keyboard places a note and moves on.
  await page.keyboard.press("Enter");
  await has(page, /Keys \{[^}]*c4/);
  await page.keyboard.press("ArrowUp"); await page.keyboard.press("ArrowUp");
  await has(page, /Keys \{[^}]*d4/);
  await page.keyboard.press("ControlOrMeta+d");
  await has(page, /Keys \{[^}]*d4[^}|]*\|[^}|]*d/);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await text(page)).match(/d4?:2/g)?.length).toBe(1);
  await page.locator("#undoBtn").click();
  await expect.poll(async () => (await text(page)).match(/d4?:2/g)?.length).toBe(2);
  // With the mouse, one click places a note, and a drag of a note moves it.
  await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.press("Delete");
  await expect.poll(async () => /[a-g]4/.test((await text(page)).split("section A")[1])).toBe(false);
  const box = (await roll.boundingBox())!, x = box.x + 46 + 3, y = box.y + box.height / 2;
  await page.mouse.click(x, y);
  await expect.poll(async () => (await text(page)).split("section A")[1]).toMatch(/[a-g][#b]?\d/);
  const first = (await text(page)).split("section A")[1].match(/[a-g][#b]?\d/)![0];
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 2, y - 30, { steps: 4 }); await page.mouse.move(x + 2, y - 39, { steps: 4 }); await page.mouse.up();
  await expect.poll(async () => (await text(page)).split("section A")[1].match(/[a-g][#b]?\d/)![0]).not.toBe(first);
  // Strength and more of the chosen note
  await field(page.locator(".inspector"), "Velocity", "!f");
  await has(page, "!f");
  // The bar under the note
  const lane = page.locator("canvas.strength"), low = (await lane.boundingBox())!, foot = low.y + low.height - 5, high = low.height - 11;
  await page.mouse.move(low.x + 46 + 3, foot - high * 0.85); await page.mouse.down(); await page.mouse.move(low.x + 46 + 3, foot - high * 0.4, { steps: 3 }); await page.mouse.up();
  await has(page, /[a-g][#b]?\d[^ |]*!0\.(3[89]|4\d?)/);
  await page.locator("#undoBtn").click();
  await has(page, /[a-g][#b]?\d[^ |]*!f/);
  // Closed, the choice stays, and the piano roll gets the room.
  const fold = button(page, "Automation/MIDI area"), tall = async () => (await page.locator(".roll").boundingBox())!.height, was = await tall();
  await fold.focus(); await page.keyboard.press("Enter");
  await expect(lane).toHaveCount(0); await expect(fold).toHaveAttribute("aria-expanded", "false"); await expect(fold).toBeFocused(); await expect(page.getByLabel("Parameter to show")).toBeVisible(); await expect.poll(tall).toBeGreaterThan(was + 50);
  await fold.click(); await expect(lane).toBeVisible(); await expect.poll(tall).toBe(was);
});

test("the lane below the piano roll: any parameter as a curve on the time of the notes", async ({ page }) => {
  await button(page, "With notes").click();
  const roll = page.getByRole("application", { name: "Piano roll" }), shown = page.getByLabel("Parameter to show"), lane = page.locator("canvas.curve-lane");
  await roll.focus(); await page.keyboard.press("Enter");
  await has(page, /Keys \{[^}]*c4/);
  // A parameter has the name that its plugin gives it.
  await expect(shown.locator("option", { hasText: /^Instrument › Filter Cutoff$/ })).toHaveCount(1);
  await expect(page.locator("canvas.strength")).toBeVisible();
  await shown.selectOption("Keys.pan");
  await expect(page.locator("canvas.strength")).toHaveCount(0);
  // One press makes a point and carries it on. Its time follows the grid, which is a quarter of a beat of 44 pixels.
  let box = (await lane.boundingBox())!;
  const at = (beat: number, value: number) => [box.x + 46 + beat * 44, box.y + box.height - 9 - ((value + 1) / 2) * (box.height - 18)] as const;
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => { await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(...to, { steps: 4 }); await page.mouse.up(); };
  await drag(at(2, 0), at(4.05, 1));
  await has(page, /Keys\.pan \{ 0 -> 1(:\d+)? {2}1 -> 0(:\d+)? \}/);
  // The whole drag goes back at once.
  await page.locator("#undoBtn").click();
  await expect.poll(() => text(page)).not.toContain("Keys.pan");
  await drag(at(2, 0), at(4.05, 1));
  // The ends keep their time.
  await drag(at(0, 0), at(1, -1));
  await has(page, /Keys\.pan \{ -1 -> 1(:\d+)? {2}1 -> 0(:\d+)? \}/);
  // The keys choose, move, shape, add and take away. The notes stay, although they are chosen.
  await roll.focus(); await page.keyboard.press("ControlOrMeta+a"); await lane.focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("ArrowDown");
  await has(page, /-1 -> 0\.96/);
  await page.getByLabel("Curve", { exact: true }).selectOption("ease_in");
  await has(page, /0\.96 -> 0(:\d+)? ease_in/);
  await page.keyboard.press("Tab"); await lane.focus(); await page.keyboard.press("Enter");
  await expect.poll(async () => (await text(page)).match(/Keys\.pan.*/)![0].split("->").length).toBe(4);
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await text(page)).match(/Keys\.pan.*/)![0].split("->").length).toBe(3);
  await has(page, /Keys \{[^}]*c4/);
  // Two presses take a point away. The tools of the chosen notes have made the lane lower.
  box = (await lane.boundingBox())!;
  await page.mouse.dblclick(...at(4, 0.96));
  await has(page, /Keys\.pan \{ -1 -> 0( ease_in)? \}/);
  // The curve starts where the notes start, also when the roll has gone on.
  await roll.evaluate((e) => { e.scrollLeft = 88; });
  await page.waitForTimeout(100);
  await page.mouse.click(...at(2, 1));
  await has(page, /Keys\.pan \{ -1 -> /);
  await expect(lane).toHaveAttribute("aria-valuetext", /bar 2, beat 1$/);
  // The other tab shows the same curve. A curve of a variable only opens there.
  await tab(page, "automation");
  await expect(page.locator(".curve [role=slider]")).toHaveCount(1);
  await tab(page, "notes");
  await expect(lane).toBeVisible();
  await button(page, "Delete automation").click();
  await expect.poll(() => text(page)).not.toContain("Keys.pan");
  await shown.selectOption("");
  await expect(page.locator("canvas.strength")).toBeVisible();
  // The details fold away and come back at the same place.
  const details = page.locator(".inspector"), wide = (await roll.boundingBox())!.width;
  await button(details, "Note details").click();
  await expect(details.locator("p")).toHaveCount(0);
  await expect.poll(async () => (await roll.boundingBox())!.width).toBe(wide + 200);
  await button(details, "Note details").click();
  await expect(details.locator("p")).toBeVisible();
});

test("drums: hits, how they sound, and lanes", async ({ page }) => {
  await clip(page, "A/Drums").click();
  await button(page, "With drums").click();
  const grid = page.getByRole("application", { name: "Drum grid" });
  await expect(grid).toBeVisible();
  await grid.focus();
  await page.keyboard.press("Enter");
  await has(page, /Kick: x\.\.\./);
  await button(page, "Loud").click(); await grid.focus();
  await page.keyboard.press("ArrowRight"); await page.keyboard.press("Enter");
  await has(page, /Kick: xX/);
  await page.getByLabel("Add a drum").selectOption("Clap");
  await has(page, /Clap: _/);
});

test("the table: sections, clips and tracks", async ({ page }) => {
  await page.locator("#addSection").click(); await answer(page, ["Chorus", "8"]);
  await has(page, /section Chorus 8/);
  await page.locator("#addTrack").click(); await answer(page, ["Bass"]);
  await has(page, /track Bass/);
  await clip(page, "A/Bass").click();
  await button(page, /^(With notes|Make a clip)$/).first().click();
  await page.getByRole("application", { name: "Piano roll" }).focus(); await page.keyboard.press("Enter");
  await has(page, /Bass \{[^}]*c4/);
  // A clip goes to another section by keyboard and by drag.
  await clip(page, "A/Bass").focus(); await page.keyboard.press("ControlOrMeta+c");
  await clip(page, "Chorus/Bass").focus(); await page.keyboard.press("ControlOrMeta+v");
  await expect.poll(async () => (await text(page)).split("section Chorus")[1]).toMatch(/Bass[^}]*c4/);
  await clip(page, "Chorus/Bass").focus(); await page.keyboard.press("Delete");
  await expect.poll(async () => (await text(page)).split("section Chorus")[1]).not.toContain("Bass");
  await clip(page, "A/Bass").dragTo(clip(page, "Chorus/Bass"));
  await expect.poll(async () => (await text(page)).split("section Chorus")[1]).toMatch(/Bass[^}]*c4/);
  await expect(clip(page, "A/Bass")).toHaveClass(/none/);
  // Names change everywhere.
  await page.locator('[data-channel="Bass"]').click({ button: "right" });
  await item(page, "Rename"); await answer(page, ["Low"], "OK");
  await has(page, /track Low/, /Low \{[^}]*c4/);
  await page.locator('[data-channel="Low"]').click({ button: "right" });
  await item(page, /^Delete/);
  await expect.poll(() => text(page)).not.toMatch(/Low/);
  await sound(page);
});

test("another sound asks before it deletes the curves that it cannot use", async ({ page }) => {
  const ask = page.locator("dialog.ask"), swap = async (name: string) => { await page.locator(".browser input[type=search]").fill(name.split(".")[1].replaceAll("_", " ")); await page.locator(`.browser [data-plugin="${name}"]`).click(); await page.locator(".browser button.go").click(); };
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\nsection Z 1 { Keys { c4:4 | } Keys.sound.filter_cutoff { 1khz -> 2khz | } Keys.gain { -6db -> 0db | } }\n");
  await has(page, "Keys.sound.filter_cutoff"); await page.locator('[data-channel="Keys"]').first().click(); await button(page, "Change the instrument").click();
  // Nothing is lost, so nothing is asked.
  await swap("SoraotoSynth.warm_pad"); await has(page, "SoraotoSynth.warm_pad", "Keys.sound.filter_cutoff"); await expect(ask).toBeHidden();
  await swap("SoraotoDrums.pop"); await expect(ask).toContainText("Automation: Keys.sound.filter_cutoff"); await button(ask, "Cancel").click(); await expect(ask).toBeHidden(); await has(page, "SoraotoSynth.warm_pad", "Keys.sound.filter_cutoff");
  await swap("SoraotoDrums.pop"); await button(ask, "Delete and change").click(); await expect(ask).toBeHidden(); await has(page, "Keys.gain"); expect(await text(page)).not.toMatch(/filter_cutoff|warm_pad/);
  await button(page, "Undo").click(); await has(page, "SoraotoSynth.warm_pad", "Keys.sound.filter_cutoff");
});

test("the arrangement", async ({ page }) => {
  await page.locator("#addSection").click(); await answer(page, ["B", "2"]);
  await expect(page.locator("[data-step]")).toHaveText(["A", "B"]);
  await page.locator("[data-step='0']").click(); await button(page, "Once more").click();
  await expect(page.locator("[data-step]")).toHaveCount(3);
  await page.locator("[data-step='2']").dragTo(page.locator("[data-step='0']"), { targetPosition: { x: 2, y: 10 } });
  await expect(page.locator("[data-step]").first()).toHaveText("B");
  await button(page, "Take out").click();
  await expect(page.locator("[data-step]")).toHaveCount(2);
  await has(page, /arrangement/);
});

test("chords: several in a bar, by hand and by button", async ({ page }) => {
  await tab(page, "chords");
  await page.locator("[data-bar='0']").click();
  await page.locator(".chord-edit input").fill("F:3 G:1"); await page.keyboard.press("Enter");
  await has(page, /F:3 +G:1/);
  await page.locator(".chord-edit input").fill("C Am"); await page.keyboard.press("Enter");
  await has(page, /C +Am/);
  // A button replaces the chosen chord, and adds one only when it is asked to.
  await page.locator("[data-bar='1']").click();
  await button(page, "Dm").click();
  await has(page, /Dm +Am/);
  await page.locator(".lengths").getByRole("button", { name: "Am", exact: true }).click(); await button(page, "G").first().click();
  await has(page, /Dm +G \|/);
  await button(page, "Add a chord").click(); await button(page, "Em").click(); await button(page, "Add a chord").click(); await button(page, "F").first().click();
  await has(page, /Dm G Em F \|/); await expect(button(page, "Add a chord")).toHaveCount(0);
  // One beat more for the first of two, a chord out, and a chord that goes on.
  await page.locator("[data-bar='1']").click(); await page.locator(".chord-edit input").fill("C Am"); await page.locator(".chord-edit input").blur();
  await has(page, /\| C Am/);
  await button(page, "C one beat longer").click();
  await has(page, /C:3 Am:1/);
  await button(page, "Delete Am").click();
  await has(page, /\| C \|/);
  await button(page, "Go on with the chord before").click();
  await has(page, /\| ~/);
  await page.locator(".chord-edit input").fill("Xy"); await page.keyboard.press("Enter");
  await expect(page.locator("#status")).toHaveClass(/error/);
  await sound(page);
});

const CHORDED = 'title: "Chorded"\ntempo: 240\nkey: C.major\ntrack Keys { sound: SoraotoSynth.concert_grand }\ntrack Low { sound: SoraotoSynth.round_bass }\ntrack Kit { sound: SoraotoDrums.pop }\nsection A 4 {\n  chords { C | G | Am | F G | }\n  Keys { @4 c4:4 | _ | _ | _ | }\n  Kit { @4\n    Kick: x... | x... | x... | x... |\n  }\n}\nsection B = A {\n}\nsection Bare 2 {\n  Kit { @4\n    Kick: x... | x... |\n  }\n}\n';
test("chords: heard by themselves, with the sound of the settings or of a track", async ({ page }) => {
  await write(page, CHORDED); await button(page, "Chords of A").click();
  const listen = page.locator("#hearChords"), now = page.locator(".cb.now"), track = page.locator("#chordTrack");
  await listen.click(); await expect(listen).toHaveText("Stop listening"); await expect(page.locator("[data-bar='1']")).toHaveClass(/now/); await listen.click(); await expect(listen).toHaveText("Listen to the chords"); await expect(now).toHaveCount(0);
  // It ends by itself, and when the song begins.
  await listen.click(); await expect(listen).toHaveText("Listen to the chords", { timeout: 15_000 });
  await listen.click(); await expect(listen).toHaveText("Stop listening"); await page.locator("#playBtn").click(); await expect(listen).toHaveText("Listen to the chords"); await page.locator("#stopBtn").click();
  // Drums have no chords to play. The choice stays with the song on this device and is not in its text.
  await expect(track.locator("option")).toHaveText(["As in the settings (concert grand)", "Keys", "Low"]);
  const before = await text(page); await track.selectOption("Low"); expect(await text(page)).toBe(before);
  await page.locator(".column[data-channel=Low]").click({ button: "right" }); await item(page, /^Rename/); await answer(page, ["Deep"], "OK"); await button(page, "Chords of A").click(); await expect(track).toHaveValue("Deep");
  await page.locator(".column[data-channel=Deep]").click({ button: "right" }); await item(page, "Delete Deep"); await button(page, "Chords of A").click(); await expect(track).toHaveValue("");
  await button(page, "Chords of Bare").click(); await expect(listen).toBeDisabled(); await expect(page.locator("#accompany")).toBeDisabled();
});

test("chords are heard when they are chosen, but not when the setting is off or the song plays", async ({ page }) => {
  await tap(page); await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(clip(page, "A/Keys")).toBeVisible();
  await write(page, CHORDED.replace("Kick: x... | x... | x... | x... |", "Kick: .... | .... | .... | .... |").replace("c4:4 | _", "_ | _")); await button(page, "Chords of A").click();
  const heard = () => expect.poll(() => peak(page), { timeout: 10_000 }).toBeGreaterThan(0.01), silent = async () => { await page.waitForTimeout(1500); expect(await peak(page)).toBeLessThan(0.001); }, over = async () => { await page.waitForTimeout(2500); await peak(page); };
  await page.locator("[data-bar='1']").click(); await heard(); await over();
  await button(page, "Dm").click(); await heard(); await over();
  await page.locator(".lengths").getByRole("button", { name: "Dm", exact: true }).click(); await heard(); await over();
  // Writing makes no sound, and neither does a chord while the song plays.
  await page.locator(".chord-edit input").first().fill("Em"); await page.keyboard.press("Enter"); await silent();
  await page.locator("#playBtn").click(); await expect(page.locator("[data-mode]").first()).toHaveAttribute("data-mode", "playing"); await page.locator("[data-bar='2']").click(); await silent(); await page.locator("#stopBtn").click(); await over();
  // The setting counts for the chords, not for what the user asks to hear.
  await page.keyboard.press("ControlOrMeta+,"); const settings = page.locator("dialog.settings"); await settings.locator("[data-page=audio]").click();
  await settings.getByRole("switch", { name: "Play what you choose" }).click(); await settings.locator("#chordSound").selectOption("SoraotoSynth.ep_keys"); await page.keyboard.press("Escape"); await expect(settings).toBeHidden();
  await expect(page.locator("#chordTrack option").first()).toContainText("ep keys");
  await page.locator("[data-bar='3']").click(); await silent(); await page.locator("#hearChords").click(); await heard();
});

test("an accompaniment from the chords, from both places, in one step", async ({ page }) => {
  await write(page, CHORDED); await button(page, "Chords of A").click();
  const before = await text(page), ask = page.locator("dialog.accompany"), card = (key: string) => ask.locator(`[data-card=${key}]`), written = ask.locator(".written"), make = async () => { await ask.locator(".go").click(); await expect(ask).toHaveCount(0); };
  await page.locator("#accompany").click(); await expect(ask.locator(".picture svg")).toHaveCount(8);
  // A track that is good for it and has nothing here comes first, else a new one.
  await expect(written).toHaveText("Piano = chords |> ChordVoicing()");
  await card("bass").click(); await expect(card("bass")).toHaveClass(/sounds/); await expect(written).toHaveText("Low = chords |> BassLine()"); await card("bass").click(); await expect(card("bass")).not.toHaveClass(/sounds/);
  await page.keyboard.press("ArrowRight"); await expect(card("eighths")).toBeFocused(); await expect(written).toContainText('BassLine("11111111")'); await expect(ask.getByLabel("Voicing")).toBeDisabled(); await expect(ask.getByLabel("Track").locator("option", { hasText: "Keys" })).toContainText("replaces its clip");
  await card("strum").click(); await make(); await has(page, /Guitar = chords \|> GuitarVoicing\(\) \|> GuitarStrum\(\)/, /track Guitar \{/); await expect(page.locator(".makers button").first()).toHaveText(/Guitar\s*Guitar strumming/);
  await page.locator("#undoBtn").click(); expect(await text(page)).toBe(before);
  for (const key of ["piano", "pulse", "pad", "strum", "arpeggio", "bass", "eighths", "walking"]) { await page.locator("#accompany").click(); await card(key).click(); await make(); await sound(page); }
  await expect(page.locator(".makers button")).toHaveCount(9);
  // The other place: a cell without a clip, also where the chords are those of another section.
  await clip(page, "B/Low").click({ button: "right" }); await item(page, "From the chords…"); await expect(written).toContainText("Low = chords |>"); await make(); await has(page, /section B = A \{\s*Low = chords/);
  await clip(page, "Bare/Keys").click(); await expect(page.locator(".menu")).toHaveCount(0); await has(page, /section Bare 2 \{[^]*Keys \{/); await clip(page, "Bare/Low").click(); await expect(page.getByRole("menuitem", { name: /^From the chords/ })).toBeDisabled(); await expect(page.locator(".menu")).toContainText("No chords");
  await page.keyboard.press("Escape"); await sound(page);
});

test("the kind and the voicing of an accompaniment, before and after it is made", async ({ page }) => {
  await write(page, CHORDED.replace(/^(?=track )/m, "macro Wide($input: Chords) -> Notes { return $input |> ChordVoicing(style: open) |> Transpose(12st) }\n")); await button(page, "Chords of A").click();
  const ask = page.locator("dialog.accompany"), written = ask.locator(".written"), kind = page.locator("#clipKind select"), place = page.locator("#clipPlace select");
  await page.locator("#accompany").click(); await expect(ask.locator(".picture svg")).toHaveCount(9); await expect(ask.locator("[data-card='own:Wide']")).toContainText("Yours");
  // The picture follows the voicing, and choosing one makes no sound of its own.
  const picture = ask.locator("[data-card=piano] .picture path"), was = await picture.getAttribute("d");
  await ask.locator("[data-card=piano]").click(); await ask.locator("[data-card=piano]").click(); await ask.getByLabel("Voicing").selectOption("drop2"); await expect(written).toContainText("ChordVoicing(style: drop2)"); await expect(picture).not.toHaveAttribute("d", was!); await expect(ask.locator(".sounds")).toHaveCount(0);
  await ask.getByLabel("Track").selectOption("Keys"); await ask.locator(".go").click(); await expect(ask).toHaveCount(0); await has(page, /Keys = chords \|> ChordVoicing\(style: drop2\)/);
  await clip(page, "A/Keys").click(); await tab(page, "clip"); await expect(kind).toHaveValue("held"); await expect(place).toHaveValue("drop2");
  await page.locator(".panel").getByLabel("Add a macro").selectOption({ label: "Swing — Delays the offbeats" }); await has(page, /drop2\) \|> Swing/);
  const before = await text(page);
  await kind.selectOption("pulse"); await has(page, /Keys = chords \|> ChordVoicing\(style: drop2\) \|> Rhythm\("a~a~a~a~"\) \|> Swing/); await page.locator("#undoBtn").click(); expect(await text(page)).toBe(before);
  await place.selectOption("shell"); await has(page, /ChordVoicing\(tones: shell\) \|> Swing/); await page.locator("#undoBtn").click(); expect(await text(page)).toBe(before);
  await kind.selectOption("strum"); await has(page, /GuitarVoicing\(\) \|> GuitarStrum\(\) \|> Swing/); await place.selectOption({ label: "Movable shape" }); await has(page, /GuitarVoicing\(style: compact\) \|> GuitarStrum/);
  await kind.selectOption({ label: "Wide (yours)" }); await has(page, /Keys = chords \|> Wide\(\) \|> Swing/); await expect(place).toBeDisabled(); await sound(page);
});

test("the table has low rows while the editors are open", async ({ page }) => {
  await write(page, CHORDED); await page.setViewportSize({ width: 1280, height: 800 });
  const volumes = page.locator("#volumesBtn"), high = async () => (await clip(page, "A/Keys").boundingBox())!.height;
  await expect(page.locator(".dock")).toBeVisible(); expect(await high()).toBe(30); await expect(volumes).toHaveAttribute("aria-expanded", "false");
  await volumes.click(); await expect(volumes).toHaveAttribute("aria-expanded", "true"); await page.locator("#dockClose").click(); expect(await high()).toBe(46); await expect(volumes).toHaveAttribute("aria-expanded", "true");
  await page.locator("#dockBtn").click(); await expect(volumes).toHaveAttribute("aria-expanded", "false");
  await button(page, "Chords of A").click(); await page.setViewportSize({ width: 390, height: 800 }); await expect(page.locator("#hearChords")).toBeVisible();
  const wide = () => page.evaluate(() => [...document.querySelectorAll(".panel,dialog[open]"), document.documentElement].every((e) => e.scrollWidth <= e.clientWidth)); expect(await wide()).toBe(true);
  await page.locator("#accompany").click(); await expect(page.locator(".accompany .go")).toBeInViewport(); expect(await wide()).toBe(true); await page.keyboard.press("Escape"); await expect(page.locator(".accompany")).toHaveCount(0);
});

test("a note follows its chord, and the ruler opens the chord", async ({ page }) => {
  await tab(page, "chords");
  await page.locator("[data-bar='0']").click(); await page.locator(".chord-edit input").fill("C"); await page.keyboard.press("Enter");
  await has(page, /chords \{\s*C /);
  await tab(page, "notes"); await button(page, "With notes").click();
  const roll = page.getByRole("application", { name: "Piano roll" }), inspector = page.locator(".inspector");
  await roll.focus(); await page.keyboard.press("Enter");
  await has(page, /Keys \{[^}]*c4/);
  await field(inspector, "Follow the chord", "fifth");
  await has(page, /Keys \{[^}]*fifth3/);
  await expect(inspector.getByLabel("Follow the chord")).toHaveValue("fifth");
  await field(inspector, "Follow the chord", "");
  await has(page, /Keys \{[^}]*g3/);
  // The length of the chosen note, and an octave from the menu.
  await page.locator(".tools").getByLabel("Length").selectOption("1/4");
  await has(page, /g3:4 _:12/);
  await expect(page.locator(".tools").getByLabel("Length")).toHaveValue("1/4");
  const box = (await roll.boundingBox())!;
  await roll.click({ button: "right", position: { x: 300, y: 60 } });
  await page.getByRole("menuitem", { name: "Up an octave" }).click();
  await has(page, /Keys \{[^}]*g4/);
  await page.mouse.click(box.x + 60, box.y + 26);
  await expect(page.locator("[data-bar='0']")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".makers button")).toHaveText(["Make an accompaniment"]);
  await tab(page, "notes"); await roll.focus(); await page.keyboard.press("ControlOrMeta+a");
  await field(inspector, "Follow the chord", "root");
  await has(page, /Keys \{[^}]*root\d/);
  await tab(page, "chords");
  await expect(page.locator(".makers button").first()).toContainText("Keys");
  // The key keeps the song in the browser, and does not download it.
  let files = 0;
  page.on("download", () => files++);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator("#status")).toHaveText("Saved");
  expect(files).toBe(0);
});

test("sound, effects, connections and automation", async ({ page }) => {
  await tab(page, "sound");
  await page.locator("[data-effect=sound] header select").selectOption("ep_keys");
  await has(page, "SoraotoSynth.ep_keys");
  // A knob turns with the keys and takes a number.
  const knob = page.locator("[data-effect=sound] [role=slider]").first();
  await knob.focus(); await page.keyboard.press("ArrowUp");
  await has(page, /SoraotoSynth\.ep_keys \{ *\w+: /);
  await page.locator('#pluginsBtn').click();
  await page.locator(".browser input[type=search]").fill("Delay");
  await page.locator(".browser .pi", { hasText: /^Delay$/ }).dblclick();
  await has(page, /track Keys \{[^]*effects \{[^]*Delay/);
  await tab(page, "route");
  await button(page, "Connect Keys to Hall").click();
  await has(page, /send \{[^}]*Hall: /);
  await page.getByLabel("Go down while this plays").selectOption({ label: "Drums" });
  await has(page, /duck \{[^]*Drums/);
  await tab(page, "automation");
  const what = page.getByLabel("Choose what moves");
  await what.selectOption(await what.locator("option").nth(1).getAttribute("value") as string);
  await has(page, /Keys\.[\w.]+ \{[^}]*->/);
  await page.locator(".curve [role=slider]").focus(); await page.keyboard.press("ArrowDown");
  await button(page, /＋ Point/).click();
  await has(page, /Keys\.[\w.]+ \{[^}]*->[^}]*->|Keys\.[\w.]+ \{[^}]*@[^}]*@[^}]*@/);
});

test("the mixer", async ({ page }) => {
  await view(page, "mixer");
  const volume = page.locator(".ch").first().getByLabel("Volume of Keys"), pan = page.locator(".ch").first().getByLabel("Pan of Keys");
  await volume.focus(); await page.keyboard.press("ArrowDown");
  await has(page, /gain: -0\.1db/);
  await volume.dblclick();
  // The number is typed as well, here and under the table. It never goes higher than the fader.
  const number = page.locator(".ch").first().getByLabel("Decibels of Keys");
  await number.fill("-3.5"); await page.keyboard.press("Enter");
  await has(page, /gain: -3\.5db/);
  await number.fill("100"); await page.keyboard.press("Enter");
  await has(page, /gain: 12db/);
  await expect(number).toHaveValue("12.0");
  await view(page, "sections");
  await page.locator("#volumesBtn").click();
  const small = page.locator(".strip").getByLabel("Decibels of Keys");
  await small.fill("-24"); await page.keyboard.press("Enter");
  await has(page, /gain: -24db/);
  await expect(page.locator(".strip").getByLabel("Volume of Keys")).toHaveValue("-24");
  await view(page, "mixer");
  await pan.focus(); await page.keyboard.press("ArrowLeft");
  await has(page, /pan: -0\.01/);
  await button(page, "Mute Keys").first().click();
  await expect(button(page, "Mute Keys").first()).toHaveAttribute("aria-pressed", "true");
  // Yellow and red, also while the pointer is still there.
  await expect(button(page, "Mute Keys").first()).toHaveCSS("background-color", "rgb(255, 210, 63)");
  await button(page, "Solo Keys").first().click();
  await expect(button(page, "Solo Keys").first()).toHaveCSS("background-color", "rgb(255, 77, 79)");
  // A second solo takes the place of the first one. With Shift it joins it.
  const solo = (name: string) => button(page, `Solo ${name}`).first();
  await solo("Drums").click();
  await expect(solo("Keys")).toHaveAttribute("aria-pressed", "false"); await expect(solo("Drums")).toHaveAttribute("aria-pressed", "true");
  await solo("Keys").click({ modifiers: ["Shift"] });
  await expect(solo("Keys")).toHaveAttribute("aria-pressed", "true"); await expect(solo("Drums")).toHaveAttribute("aria-pressed", "true");
  expect(await text(page)).not.toContain("mute");
  // What is cut off has its whole name under the pointer.
  await page.locator(".ch .plus").first().click();
  // Only effects are offered here, and everything from the icon.
  const kinds = page.locator("aside.browser .seg button");
  await expect(kinds.nth(2)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".browser .fo")).toHaveCount(0);
  await page.locator("#pluginsBtn").click(); await page.locator("#pluginsBtn").click();
  await expect(kinds.nth(0)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".browser .fo").first()).toBeVisible();
  await page.locator(".ch .plus").first().click();
  await expect(page.locator(".browser .fo")).toHaveCount(0);
  await page.locator(".browser input[type=search]").fill("ChannelStrip");
  await page.locator(".browser .pi", { hasText: /^Channel ?Strip$/ }).first().dblclick();
  await expect(page.locator(".ch").first().locator(".ins button").first()).toHaveAttribute("title", "ChannelStrip");
  await button(page, "＋ Bus").click(); await item(page, "Hall"); await answer(page, ["Room"], "OK");
  await has(page, /bus \w+ \{[^]*bus \w+ \{/);
});

test("the settings of the song, a track and a section", async ({ page }) => {
  await view(page, "song");
  await field(page, "Title", "My Tune"); await field(page, "Tempo", "96"); await field(page, "Meter", "3/4"); await field(page, "Key", "D"); await field(page, "Scale", "minor");
  await has(page, 'title: "My Tune"', "tempo: 96", "meter: 3/4", "key: D.minor");
  await expect(page.locator("[data-song] b").first()).toHaveText("My Tune");
  await tab(page, "track");
  await field(page, "Name", "Piano");
  await has(page, "track Piano");
  await tab(page, "section");
  await field(page, "Name", "Verse"); await field(page, "Bars", "4"); await field(page, "Tempo at the end", "80");
  await has(page, /section Verse 4/, /80/);
});

test("the outputs of an instrument", async ({ page }) => {
  await clip(page, "A/Drums").click();
  await tab(page, "track");
  const card = page.locator(".card", { has: page.getByRole("heading", { name: "Multi-output" }) }), kick = card.locator("label.fr", { has: page.getByText("Kick", { exact: true }) }).locator("select");
  await expect(card.locator("select")).toHaveCount(6);
  await field(card, "Snare", "Hall");
  await has(page, /outputs \{ snare: Hall \}/);
  await kick.selectOption({ label: "＋ New bus" });
  await answer(page, ["KickBus"], "OK");
  await has(page, /kick: KickBus/, /bus KickBus/);
  await expect(kick).toHaveValue("KickBus");
  await field(card, "Snare", ""); await field(card, "Kick", "");
  await expect.poll(() => text(page)).not.toMatch(/outputs/);
  await sound(page);
});

test("variables and macros", async ({ page }) => {
  await view(page, "definitions");
  await button(page, "＋ New").click();
  await item(page, /Notes/);
  await answer(page, ["riff"], "OK");
  await has(page, /let riff/);
  await page.locator(".dr", { hasText: "riff" }).click();
  await button(page.locator(".dd"), "Rename").click(); await answer(page, ["hook"], "OK");
  await has(page, /let hook/);
  await page.locator(".dr", { hasText: "Humanize" }).click();
  await button(page, "Apply to Keys").click();
  await has(page, /track Keys[^]*Humanize\(/);
});

test("a mistake keeps the screen, and undo and redo cross both sides", async ({ page }) => {
  const source = page.locator(".cm-content");
  await source.locator(".cm-line", { hasText: /^tempo/ }).click();
  await page.keyboard.press("Home"); await page.keyboard.press("Shift+End"); await page.keyboard.insertText("tempo: 90");
  await expect(page.locator("#tempo")).toHaveValue("90");
  await page.locator("#tempo").fill("100"); await page.keyboard.press("Enter");
  await expect(source).toContainText("tempo: 100");
  await page.locator("#undoBtn").click(); await expect(source).toContainText("tempo: 90");
  await page.locator("#undoBtn").click(); await expect(source).toContainText("tempo: 120");
  await page.locator("#redoBtn").click(); await expect(source).toContainText("tempo: 90");
  await source.locator(".cm-line", { hasText: /^tempo/ }).click(); await page.keyboard.press("End"); await page.keyboard.insertText(" oops");
  await expect(page.locator("#problemsBtn")).toHaveText(/Errors: 1/);
  await expect(clip(page, "A/Keys")).toBeVisible();
  await page.locator("#problemsBtn").click();
  await page.locator("#problems .error").click();
  await expect(source).toBeFocused();
  // The way through every change ends where the song began.
  for (let i = 0; i < 9 && await page.locator("#undoBtn").isEnabled(); i++) await page.locator("#undoBtn").click();
  await expect(source).toContainText("tempo: 120");
  await expect(page.locator("#undoBtn")).toBeDisabled();
});

test("shared modules", async ({ page }) => {
  await page.locator("#newModule").click(); await answer(page, ["mine"], "OK");
  await expect(page.locator("[data-module]")).toHaveCount(1);
  await page.locator(".cm-content").click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText("let vol = -6db\n");
  await page.locator("[data-module] .sm").click(); await item(page, "Use in this song");
  await button(page.locator(".files"), "Untitled").click();
  await has(page, /import "[^"]*mine/);
  await expect(page.locator("[data-module]")).toContainText("Used by 1 song");
});

/** Puts a song in place of the open one. */
const SONG = 'title: "R"\ntempo: 120\nkey: C.major\ntrack Keys { sound: SoraotoSynth.concert_grand }\ntrack Drums { sound: SoraotoDrums.pop }\nsection A 8 {\n  Keys { @4 c4:4 | d4:4 | e4:4 | f4:4 | g4:4 | a4:4 | b4:4 | c5:4 | }\n  Drums { @16\n    Kick: x............... | %*7 |\n    Snare: ....x........... | %*7 |\n  }\n}\narrangement { A }\n';
const band = async (page: Page, x: number) => { const box = (await page.locator(".roll").boundingBox())!; await page.mouse.click(box.x + x, box.y + 41); };

test("bars repeat and get a name, in the piano roll and with drums", async ({ page }) => {
  await write(page, SONG);
  await clip(page, "A/Keys").click();
  await button(page, "Loop bars").click();
  await page.locator("dialog.ask select").selectOption("3"); await answer(page, ["2", "2"], "Loop");
  await has(page, "c4:4 | ( d4:4 | )*3 g4:4 |");
  // The band over the bars. The first bar has 4 quarter notes of 44 pixels.
  await band(page, 46 + 176 + 20); await item(page, /^Change how often/);
  await page.locator("dialog.ask select").selectOption("2"); await answer(page, [], "Change");
  await has(page, "( d4:4 | )*2 _ | g4:4 |");
  await band(page, 46 + 176 + 20); await item(page, "Turn back into plain bars");
  await has(page, "c4:4 | d4:4 | d4:4 | _ | g4:4 |");
  // What does not fit is not taken.
  await button(page, "Loop bars").click(); await page.locator("dialog.ask select").selectOption("4");
  await page.locator("dialog.ask input").nth(0).fill("5"); await page.locator("dialog.ask input").nth(1).fill("6"); await button(page.locator("dialog.ask"), "Loop").click();
  await expect(page.locator("dialog.ask [role=alert]")).toContainText("fit 2 times"); await button(page, "Cancel").click();
  await button(page, "Variables").click(); await item(page, /^Make bars/); await answer(page, ["riff", "1", "2"], "Make a variable");
  await has(page, /let riff = \{\s+@4 c4:4 \| d4:4 \|\s+\}/, "Keys { @4 $riff | d4:4 |");
  await button(page, "Variables").click(); await item(page, /^Put in/); await answer(page, ["7"], "Put in");
  await has(page, "a4:4 | $riff | }");
  await band(page, 46 + 20); await item(page, "Open the variable riff");
  await expect(page.locator("[data-view=definitions]")).toHaveAttribute("aria-pressed", "true");
  // Drums
  await view(page, "sections"); await clip(page, "A/Drums").click();
  await button(page, "Variables").click(); await item(page, /^Make bars/); await answer(page, ["beat", "1", "2"], "Make a variable");
  await has(page, /let beat = drums \{\s+@16\s+Kick: x\.{15} \| % \|\s+Snare: /, "bar 1..2 { $beat }");
  const grid = (await page.locator(".roll").boundingBox())!;
  await page.mouse.click(grid.x + 116 + 5, grid.y + 41); await item(page, /^Turn the variable/);
  await expect.poll(() => text(page)).not.toContain("$beat");
  await write(page, SONG); await clip(page, "A/Drums").click();
  await page.locator(".roll").click({ button: "right", position: { x: 116 + 250, y: 90 } }); await item(page, "Change only bar 2");
  await has(page, /bar 2 \{ @16 Kick: /);
});

test("the key of the song in the piano roll", async ({ page }) => {
  await write(page, SONG); await clip(page, "A/Keys").click();
  await button(page, "C Major").click();
  await page.locator("dialog.ask select").nth(0).selectOption("D"); await page.locator("dialog.ask select").nth(1).selectOption("minor"); await answer(page, [], "Set");
  await has(page, "key: D.minor");
  await expect(button(page, "D Minor")).toBeVisible();
});

test("a connected keyboard writes notes and hits", async ({ page }) => {
  // A keyboard that the test plays.
  await page.addInitScript(() => {
    const input = { id: "k1", name: "Small keys", state: "connected", onmidimessage: null as ((e: { data: number[] }) => void) | null };
    Object.defineProperty(navigator, "requestMIDIAccess", { configurable: true, value: async () => ({ inputs: new Map([["k1", input]]), onstatechange: null }) });
    (window as unknown as { press(...data: number[]): void }).press = (...data) => input.onmidimessage?.({ data });
  });
  await page.reload(); await page.locator("#newSong").click(); await showSource(page);
  const press = (...data: number[]) => page.evaluate((d) => (window as unknown as { press(...data: number[]): void }).press(...d), data);
  await page.keyboard.press("ControlOrMeta+,"); await page.locator("[data-page=audio]").click();
  await page.getByLabel("MIDI keyboard").selectOption("all");
  await expect(page.getByLabel("MIDI keyboard").locator("option")).toHaveText(["None", "All that are connected", "Small keys"]);
  await page.keyboard.press("Escape");
  await button(page, "With notes").click();
  await button(page, "Step input").click();
  // Two keys at once are a chord, and the next key comes after it.
  await press(0x90, 60, 82); await press(0x90, 64, 82); await press(0x80, 60, 0); await press(0x90, 64, 0); await press(0x90, 67, 122); await press(0x80, 67, 0);
  await has(page, /\[c4 e4?\](:2)?(!mf)? g4?(:2)?!ff/);
  await clip(page, "A/Drums").click(); await button(page, "With drums").click(); await button(page, "Step input").click();
  await press(0x90, 36, 120); await press(0x80, 36, 0); await press(0x90, 38, 64); await press(0x80, 38, 0);
  await has(page, /Kick: X\.{15}/, /Snare: \.x\.{14}/);
});

test("a control moves with an LFO, then with an envelope", async ({ page }) => {
  // Notes start an envelope, so the track needs one.
  await button(page, "With notes").click(); await page.getByRole("application", { name: "Piano roll" }).focus(); await page.keyboard.press("Enter");
  await has(page, /Keys \{[^}]*c4/);
  await tab(page, "track");
  const card = page.locator("section.card", { hasText: "Modulation" });
  await card.getByLabel("Control to modulate").selectOption("sound.filter_cutoff");
  await has(page, /modulate \{\s*sound\.filter_cutoff: 500hz \{ lfo: sine {2}rate: 1\/4 \}/);
  await field(card, "Modulation source", "envelope");
  await has(page, "sound.filter_cutoff: 500hz { envelope { attack: 10ms  decay: 200ms  sustain: 0.5  release: 300ms } }");
  await field(card, "Attack", "40ms"); await field(card, "Sustain", "0.2"); await field(card, "Amount", "2khz");
  await has(page, "sound.filter_cutoff: 2khz { envelope { attack: 40ms  decay: 200ms  sustain: 0.2  release: 300ms } }");
  await field(card, "Trigger mode", "single");
  await has(page, /sustain: 0\.2 {2}release: 300ms\s+trigger: single\s*\} \}/);
  await expect(card.getByLabel("Trigger mode")).toHaveValue("single");
  await field(card, "Trigger mode", "");
  await has(page, /sustain: 0\.2 {2}release: 300ms\s*\} \}/);
  await field(card, "Modulation source", "lfo");
  await has(page, "sound.filter_cutoff: 2khz { lfo: sine  rate: 1/4 }");
});

test("a finger that stays opens the menu, and only that", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium plays a phone here");
  // An iPhone sends no `contextmenu`, so the page takes the time. The touches are those of the browser, with the click that follows a tap.
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: "en-US", userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1" });
  try {
    const page = await context.newPage(), touch = await context.newCDPSession(page), menu = page.getByRole("menu"), problems: string[] = []; page.on("pageerror", (e) => problems.push(e.message)); page.setDefaultTimeout(5000);
    const hold = async (at: Locator, { x = 20, y = 12, ms = 700, by = 0 } = {}) => {
      await at.scrollIntoViewIfNeeded(); const b = (await at.boundingBox())!, p = { x: b.x + x, y: b.y + y };
      await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [p] });
      for (let i = 1; by && i <= 5; i++) await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: p.x, y: p.y + (by * i) / 5 }] });
      await page.waitForTimeout(ms); await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await page.waitForTimeout(60);
    };
    await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(clip(page, "A/Keys")).toBeVisible();
    const before = await text(page), head = (name: string) => page.locator(`.column[data-channel="${name}"]`);
    // The head of a track, and back.
    await hold(head("Keys")); await expect(menu).toHaveCount(1); await item(page, /^Delete Keys/); await expect(head("Keys")).toHaveCount(0);
    await page.locator("#undoBtn").click(); await expect(head("Keys")).toHaveCount(1); expect(await text(page)).toBe(before);
    // An empty cell gets no clip from the finger that goes up.
    await hold(clip(page, "A/Keys")); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape"); await expect(page.locator(".dock")).toHaveCount(0); expect(await text(page)).toBe(before);
    // A short touch, and one that moves, are what they were.
    await hold(head("Keys"), { by: 60 }); await expect(menu).toHaveCount(0);
    await hold(head("Keys"), { ms: 80 }); await expect(menu).toHaveCount(0);
    // The buttons for it, where all tabs still fit.
    for (const width of [390, 320]) { await page.setViewportSize({ width, height: 780 }); await expect(page.locator("#trackMore")).toBeInViewport({ ratio: 1 }); await expect(page.locator("[data-tab=chords]")).toBeInViewport({ ratio: 1 }); }
    await page.setViewportSize({ width: 390, height: 780 });
    for (const name of ["route", "track", "sound"]) { await tab(page, name); await expect(page.locator("#trackMore")).toBeVisible(); }
    await page.locator("#trackMore").tap(); await item(page, /^Delete Keys/); await page.locator("#undoBtn").click(); expect(await text(page)).toBe(before);
    // A knob.
    await tab(page, "sound"); await hold(page.locator(".dock .kn, .dock .ui-canvas canvas").first(), { x: 30, y: 30 }); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape"); expect(await text(page)).toBe(before);
    // The piano roll: its rows, and the keys beside them.
    await page.locator("[data-screen=sections]").tap(); await clip(page, "A/Keys").tap(); await page.getByRole("menuitem", { name: "With notes" }).tap();
    const roll = page.getByRole("application", { name: "Piano roll" }), empty = await text(page);
    await hold(roll, { x: 150, y: 160 }); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape"); expect(await text(page)).toBe(empty);
    await hold(roll, { x: 15, y: 160 }); await expect(menu).toHaveCount(0);
    await hold(roll, { x: 150, y: 160, ms: 60 }); expect(await text(page)).not.toBe(empty);
    // The rows of a drum grid, by the button beside the name.
    await page.locator("[data-screen=sections]").tap(); await clip(page, "A/Drums").tap(); await item(page, "With drums");
    const grid = page.getByRole("application", { name: "Drum grid" }), rows = page.locator("[data-drum]"), drums = await text(page), many = await rows.count(), first = rows.first().getByRole("button");
    expect((await first.boundingBox())!.height).toBeGreaterThanOrEqual(34);
    await hold(grid, { x: 160, y: 50 }); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape"); expect(await text(page)).toBe(drums);
    await hold(grid, { x: 20, y: 50 }); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape");
    await first.tap(); await item(page, /^Delete the row/); await expect(rows).toHaveCount(many - 1); await page.locator("#undoBtn").click(); expect(await text(page)).toBe(drums);
    // The mixer: a strip, but not its slider.
    await page.locator("[data-screen=mixer]").tap(); await hold(page.locator(".ch[data-channel=Keys] .nm")); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape");
    await hold(page.locator(".ch[data-channel=Keys] .low input[type=range]"), { x: 5, y: 40 }); await expect(menu).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally { await context.close(); }
});

test("a device that sends the event itself opens one menu", async ({ browser, browserName }) => {
  test.skip(browserName !== "chromium", "only Chromium plays a phone here");
  const context = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, locale: "en-US", userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36" });
  try {
    const page = await context.newPage(), touch = await context.newCDPSession(page), menu = page.getByRole("menu");
    // The touch screen that the browser plays, as in its phone view. On the Linux of CI, `synthesizeTapGesture` opened no menu.
    // `tap` and `click` of Playwright do not go together with it, so it is on only while a finger holds.
    const play = (enabled: boolean) => touch.send("Emulation.setEmitTouchEventsForMouse", { enabled, configuration: "mobile" });
    const hold = async (at: Locator, x: number, y: number) => {
      const b = (await at.boundingBox())!, finger = (type: "mousePressed" | "mouseReleased") => void touch.send("Input.emulateTouchFromMouseEvent", { type, x: Math.round(b.x + x), y: Math.round(b.y + y), button: "left", clickCount: 1 }).catch(() => {});
      await page.evaluate(() => { (window as any).seen = []; }); await play(true);
      finger("mousePressed");
      await expect.poll(() => page.evaluate(() => (window as any).seen.join(" ")), "the device sends its own event").toMatch(/^pointerdown contextmenu/);
      finger("mouseReleased"); await expect.poll(() => page.evaluate(() => (window as any).seen.join(" "))).toMatch(/touchend/); await page.waitForTimeout(400); await play(false);
    }, asked = () => page.evaluate(() => (window as any).seen.filter((x: string) => x === "contextmenu").length);
    await page.addInitScript(() => { (window as any).seen = []; for (const kind of ["pointerdown", "contextmenu", "pointercancel", "touchend", "touchcancel", "click"]) addEventListener(kind, (e) => { if (e.isTrusted || kind === "contextmenu") (window as any).seen.push(kind); }, true); });
    await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(clip(page, "A/Keys")).toBeVisible();
    await hold(clip(page, "A/Keys"), 20, 12); await expect(menu).toHaveCount(1); expect(await asked()).toBe(1); await page.keyboard.press("Escape");
    await clip(page, "A/Keys").tap(); await page.getByRole("menuitem", { name: "With notes" }).tap(); const roll = page.getByRole("application", { name: "Piano roll" }), empty = await text(page);
    await hold(roll, 150, 160); await expect(menu).toHaveCount(1); await page.keyboard.press("Escape"); expect(await text(page)).toBe(empty);
    await hold(roll, 15, 160); await expect(menu).toHaveCount(0);
  } finally { await context.close(); }
});
