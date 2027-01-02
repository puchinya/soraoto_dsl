// Takes the pictures of the manual from the real app: `npm run figures`, or `npm run figures -- drums volume` for some of them.
// The marks follow what they point at, so their places are never written by hand. Run it again when the screen changes.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Locator, type Page, chromium } from "@playwright/test";
import { createServer } from "vite";
import { waveOf } from "../tests/wave.ts";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";

const root = fileURLToPath(new URL("..", import.meta.url)), only = process.argv.slice(2);
const GUIDE = "explorer history transport sections timeline section-settings clip-menu audio-roll audio-clip audio-transients audio-warp take-roll record-settings record-late track-menu song-settings render piano-roll strength automation-lane repeats drum-grid chord-panel accompany singing lyrics-view pitch browser preset-menu effects routing automation macro-stages mixer definitions sync-settings plugin-folder server".split(" ");
/** The cards of the instruments and effects, in the songs of their pages: the example, and the channel and the place in it. */
const DEVICES: Record<string, [example: string, channel: string, device: string]> = { soraotosynth: ["soraotosynth", "Lead", "SoraotoSynth"], soraotodrums: ["soraotodrums", "Drums", "SoraotoDrums"], eq: ["eq", "Keys", "EQ"], "channel-strip": ["channel-strip", "Keys", "ChannelStrip"], compressor: ["compressor", "Bass", "Compressor"], limiter: ["limiter", "master", "Limiter"], gain: ["gain", "Pad", "Gain"], reverb: ["reverb", "Hall", "Reverb"], delay: ["delay", "Pluck", "Delay"], "stereo-delay": ["stereo-delay", "Echo", "StereoDelay"], distortion: ["distortion", "Bass", "Distortion"], chorus: ["chorus", "Keys", "Chorus"], "noise-gate": ["noise-gate", "Drums", "NoiseGate"], flanger: ["flanger", "Guitar", "Flanger"], phaser: ["phaser", "Keys", "Phaser"], tremolo: ["tremolo", "Keys", "Tremolo"], "auto-filter": ["auto-filter", "Guitar", "AutoFilter"], expander: ["expander", "Drums", "Expander"], "de-esser": ["de-esser", "Drums", "DeEsser"], enveloper: ["enveloper", "Drums", "Enveloper"], "multiband-compressor": ["multiband-compressor", "master", "MultibandCompressor"], "amp-simulator": ["amp-simulator", "Guitar", "AmpSimulator"], bitcrusher: ["bitcrusher", "Drums", "Bitcrusher"], exciter: ["exciter", "Guitar", "Exciter"], "pitch-shifter": ["pitch-shifter", "Bass", "PitchShifter"] };
/** The song of the guide: something of everything that its pictures show. */
const GUIDE_SONG = (title: string, language: string, words: string) => `title: "${title}"
tempo: 108
meter: 4/4
key: C.major

let hook = { @8 c5 e5 g5 e5 d5 c5 a4 c5 | }

track Lead { sound: SoraotoSynth.vocal_ah  gain: -8db  performance: vocal { language: "${language}" }  effects { ChannelStrip { hpf_freq: 110hz }  Compressor { ratio: 3 } }  send { Hall: -14db } }
track Keys { sound: SoraotoSynth.ep_keys  gain: -10db  pan: -0.2  send { Hall: -18db } }
track Bass { sound: SoraotoSynth.round_bass  gain: -7db  duck { Drums.Kick: -5db { attack: 3ms  release: 160ms } } }
track Drums { sound: SoraotoDrums.pop  gain: -5db }
bus Hall { effects { Reverb.hall { mix: 1.0 } } }
master { effects { Limiter { ceiling: -1db } } }

section Verse 8 {
  chords { C | G | Am | F | C | G | F:2 G:2 | C | }
  Lead { @4 c5 c5 g4 g4 | a4 a4 g4:2 | _ | _ | $hook | _ | e5 d5 b4 g4 | c5:4 | } |> Humanize(timing: 6ms, velocity: 0.05, seed: 1) |> Swing(amount: 0.3)
  Lead.lyrics { alignment: prefix ${words} }
  Keys = chords |> PianoVoicing(range: c3..c5)
  Bass { loop { @8 c2 c2 c3 c2 g2 g2 c3 c2 | } }
  Drums { @16 loop { Kick: x.......x.x..... |  Snare: ....X.......X..g |  Hat: x.x.x.x.x.x.x.o. | } }
  Lead.gain { -20db -> -8db ease_out }
}
section Chorus 8 {
  chords { F | G | Em | Am | F | G | C | C | }
  Lead { $hook | $hook | @4 e5:2 d5:2 | c5:4 | $hook | $hook | @4 e5 d5 c5:2 | ~:4 | }
  Keys = chords |> PianoVoicing(range: c3..c5)
  Bass = chords |> BassRoot(octave: 2)
  Drums = Verse.Drums
}
arrangement { Verse Chorus Verse Chorus Chorus }
`;
interface Box { x: number; y: number; width: number; height: number }
/** What a mark points at: something on the page, several things at once, or a place inside one. */
type Target = Locator | Locator[] | Box;
type Corner = "left" | "right" | "top" | "bottom" | "inside" | "low";
interface Shot { crop: Target; /** Pixels around the crop. */ around?: number; marks?: [step: number, target: Target, side?: Corner][] }

async function boxOf(target: Target): Promise<Box> {
  if ("width" in target) return target;
  const all = await Promise.all((Array.isArray(target) ? target : [target]).map(async (l) => { await l.first().waitFor(); return (await l.first().boundingBox())!; }));
  const x = Math.min(...all.map((b) => b.x)), y = Math.min(...all.map((b) => b.y));
  return { x, y, width: Math.max(...all.map((b) => b.x + b.width)) - x, height: Math.max(...all.map((b) => b.y + b.height)) - y };
}

// The way to Google Drive is on the screen only with an ID. Nothing signs in here.
process.env.GOOGLE_CLIENT_ID ??= "figures";
const server = await createServer({ root, configFile: `${root}vite.config.ts`, logLevel: "error", server: { port: 5418, strictPort: true } });
await server.listen();
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  const groupOf = (name: string) => (GUIDE.includes(name) ? "guide" : name.startsWith("device-") ? "devices" : "lessons"), wanted = (["lessons", "guide", "devices"] as const).filter((g) => !only.length || only.some((n) => groupOf(n) === g));
  await Promise.all((["ja", "en"] as const).flatMap((language) => wanted.map(async (group) => {
    const t = { ja, en }[language], folder = new URL(`../manual/figures/${language}/`, import.meta.url);
    mkdirSync(folder, { recursive: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, locale: language === "ja" ? "ja-JP" : "en-US", reducedMotion: "reduce" });
    page.setDefaultTimeout(10_000);
    const button = (name: string) => page.getByRole("button", { name, exact: true }), tab = (name: string) => page.getByRole("tab", { name, exact: true }), clip = (track: string) => page.locator(`[data-clip="A/${track}"]`), column = (track: string) => page.locator(`.column[data-channel="${track}"]`), dock = page.locator(".dock");
    async function shot(name: string, { crop, around = 0, marks = [] }: Shot) {
      if (only.length && !only.includes(name)) return;
      await page.mouse.move(1, 799);
      await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
      await page.waitForTimeout(400);
      const size = page.viewportSize()!, c = await boxOf(crop), x = Math.max(0, Math.floor(c.x - around)), y = Math.max(0, Math.floor(c.y - around)), clipped = { x, y, width: Math.min(size.width, Math.ceil(c.x + c.width + around)) - x, height: Math.min(size.height, Math.ceil(c.y + c.height + around)) - y };
      const drawn = await Promise.all(marks.map(async ([step, target, side = "left"]) => ({ step, side, ...await boxOf(target) })));
      await page.evaluate(({ drawn, clipped }) => {
        const layer = document.createElement("div");
        layer.id = "marks"; layer.style.cssText = "position:fixed;inset:0;z-index:999;pointer-events:none";
        for (const m of drawn) {
          const R = 13, keep = (v: number, from: number, length: number) => Math.max(from + R + 2, Math.min(from + length - R - 2, v));
          const cx = keep(m.side === "left" ? m.x - R - 5 : m.side === "right" ? m.x + m.width + R + 5 : m.side === "inside" ? m.x + R + 6 : m.x + m.width / 2, clipped.x, clipped.width), cy = keep(m.side === "top" ? m.y - R - 5 : m.side === "bottom" ? m.y + m.height + R + 5 : m.side === "inside" ? m.y + R + 6 : m.side === "low" ? m.y + m.height * 0.7 : m.y + m.height / 2, clipped.y, clipped.height);
          layer.insertAdjacentHTML("beforeend", `<i style="position:absolute;left:${m.x - 3}px;top:${m.y - 3}px;width:${m.width + 6}px;height:${m.height + 6}px;border:2.5px solid #ff6b4a;border-radius:8px;box-shadow:0 0 0 1.5px #0008,inset 0 0 0 1.5px #0008"></i><b style="position:absolute;left:${cx - R}px;top:${cy - R}px;width:${2 * R}px;height:${2 * R}px;border-radius:50%;background:#ff6b4a;color:#17181a;font:700 15px/26px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #0009">${m.step}</b>`);
        }
        // An open dialog is over everything else.
        (document.querySelector("dialog[open]") ?? document.body).append(layer);
      }, { drawn, clipped });
      const png = await page.screenshot({ clip: clipped });
      await page.evaluate(() => document.querySelector("#marks")!.remove());
      const webp = await page.evaluate(async (data) => {
        const image = new Image(); image.src = `data:image/png;base64,${data}`; await image.decode();
        const canvas = document.createElement("canvas"); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; canvas.getContext("2d")!.drawImage(image, 0, 0);
        // The limit of a picture is 150 KB.
        for (let quality = 0.82; ; quality -= 0.08) { const [, body] = canvas.toDataURL("image/webp", quality).split(","); if (body.length * 0.75 <= 145_000 || quality < 0.4) return body; }
      }, png.toString("base64"));
      const file = new URL(`${name}.webp`, folder);
      writeFileSync(file, Buffer.from(webp, "base64"));
      console.log(`${language}/${name}.webp ${clipped.width}x${clipped.height} ${Math.round(statSync(file).size / 1000)} KB`);
    }
    /** Puts a whole song in the place of the open one. */
    async function song(text: string) {
      const editor = page.locator(".cm-content");
      if (!await editor.isVisible()) await page.locator("#sourceBtn").click();
      await editor.click(); await page.keyboard.press("ControlOrMeta+a"); await page.keyboard.insertText(text);
      await page.waitForTimeout(1200);
    }
    const source = async (on: boolean) => { if (await page.locator(".cm-content").isVisible() !== on) await page.locator("#sourceBtn").click(); }, list = async (on: boolean) => { if (await page.locator(".explorer").isVisible() !== on) await page.keyboard.press("ControlOrMeta+b"); };

    const written = (of: string, name: string) => new RegExp(`\`\`\`soraoto example=${name}\\n([\\s\\S]*?)\`\`\``).exec(readFileSync(new URL(`../manual/${language}/${of}.md`, import.meta.url), "utf8"))![1];
    await page.goto("http://localhost:5418/");
    const cards = page.locator("#samples .card"), roll = page.locator(".roll");
    await cards.first().waitFor(); await page.waitForTimeout(1500);
    await { lessons: ofLessons, guide: ofGuide, devices: ofDevices }[group]();
    await page.close();

    async function ofLessons() {
    await shot("app", { crop: { x: 0, y: 0, width: 1280, height: 720 } });
    await cards.nth(7).scrollIntoViewIfNeeded(); await page.waitForTimeout(1500);
    await shot("quick-welcome", { crop: [page.locator(".welcome h2").last(), cards.nth(7)], around: 14, marks: [[1, cards.nth(1), "inside"]] });
    await cards.nth(1).click(); await page.locator("[data-clip]").first().waitFor(); await list(false); await source(false);
    await shot("quick-play", { crop: { x: 0, y: 0, width: 1280, height: 300 }, marks: [[1, page.locator("#playBtn"), "bottom"], [2, page.locator("#stopBtn"), "bottom"], [3, page.locator(".lcd .tempo"), "bottom"]] });

    // The songs of the pages themselves, as far as the lesson has come.
    const whole = written("first-sound", "first-song"), without = (text: string, ...lines: RegExp[]) => lines.reduce((s, line) => s.replace(line, ""), text), keys = /^ {2}Keys = .*\n/m, bass = /^ {2}Bass = .*\n/m, lead = /^ {2}Lead \{[\s\S]*?\n {2}\}\n/m, chords = /^ {2}chords .*\n/m, newer = /^track (?:Bass|Lead) .*\n/gm;
    /** Over the rows of a grid are the numbers of the bars, and a line for bars that repeat. */
    const HEAD = 34, ROW = { drum: 26, note: 13 };
    await list(true); await button(t.song.new).first().click(); await page.waitForTimeout(800); await list(false);
    await song(without(whole, keys, bass, lead, chords, newer).replace(/loop \{\n([\s\S]*?)\n {4}\}/, "$1").replace(/(Kick|Snare|Hat): *(\S+) \|/g, "$1: $2 | _ | _ | _ | _ | _ | _ | _ |")); await source(false); await clip("Drums").click();
    const row = async (n: number): Promise<Box> => { const b = await boxOf(roll); return { x: b.x + 2, y: b.y + HEAD + n * ROW.drum, width: 116 + 16 * 14, height: ROW.drum }; };
    await roll.waitFor();
    await shot("drums", { crop: { x: 0, y: 55, width: 900, height: 560 }, marks: [[1, clip("Drums"), "right"], [3, await row(0), "right"], [4, await row(1), "right"], [5, await row(2), "right"]] });

    await song(without(whole, keys, bass, lead, newer).replace(/(chords \{ C \| G \| Am \| F \|).*/, "$1 }")); await source(false); await page.locator(".chord-cell").click(); await page.locator('[data-bar="4"]').click();
    await shot("chords", { crop: { x: 0, y: 55, width: 900, height: 745 }, marks: [[1, page.locator(".chord-cell"), "right"], [2, page.locator(".words", { hasText: t.chords.fitting }).first().locator("button").first(), "left"], [4, button(t.chords.copyFour), "top"]] });
    await clip("Keys").click(); await page.getByRole("menuitem", { name: t.clip.accompany }).click(); await page.locator(".picture svg").last().waitFor();
    await shot("from-chords", { crop: [page.locator(".accompany")], around: 14, marks: [[3, page.locator("[data-card=piano]"), "inside"], [4, page.locator(".accompany .go"), "top"]] });
    await page.keyboard.press("Escape");

    await song(whole.replace(/loop \{ (e4 .*?\|) \}/, "$1")); await source(false); await clip("Lead").click(); await tab(t.tabs.notes).click();
    await page.getByRole("combobox", { name: t.notes.length, exact: true }).selectOption("1/2");
    const view = await boxOf(roll), first = { x: view.x + 46, y: view.y + HEAD + (127 - 64) * ROW.note - await roll.evaluate((e) => e.scrollTop), width: 88, height: ROW.note };
    await shot("melody", { crop: { x: 0, y: 55, width: 960, height: 710 }, marks: [[1, page.getByRole("combobox", { name: t.notes.length, exact: true }), "bottom"], [2, first, "top"]] });
    await song(whole); await source(false); await clip("Lead").click();
    await page.locator("#volumesBtn").click(); await shot("volume", { crop: { x: 0, y: 55, width: 960, height: 290 }, marks: [[2, page.locator("#volumesBtn"), "right"], [3, [page.locator(".strip").nth(1), page.locator(".strip").nth(4)], "top"]] });
    await column("Lead").click(); await tab(t.tabs.route).click();
    await shot("send", { crop: { x: 0, y: 55, width: 1280, height: 660 }, marks: [[1, column("Lead"), "right"], [2, tab(t.tabs.route), "top"], [3, page.getByRole("row", { name: /^Lead / }).getByRole("cell").first().locator("button, input").first(), "left"]] });
    await clip("Keys").click(); await button(t.tools.files).click();
    await shot("export", { crop: { x: 820, y: 0, width: 460, height: 300 }, marks: [[1, button(t.tools.files), "left"], [2, page.getByRole("menuitem", { name: t.tools.audio, exact: true }), "left"]] });
    await page.getByRole("menuitem", { name: t.tools.audio, exact: true }).click(); await page.waitForTimeout(300);
    await shot("export-song", { crop: page.locator("dialog.export"), around: 10, marks: [[4, page.getByLabel(t.export.format), "left"]] });
    await page.keyboard.press("Escape"); await button(t.tools.files).click();
    await page.getByRole("menuitem", { name: t.tools.stems, exact: true }).click(); await page.waitForTimeout(300);
    await shot("stems", { crop: page.locator("dialog.export"), around: 10, marks: [[3, page.locator("dialog.export .list label").first(), "left"], [4, page.getByLabel(t.export.format), "left"]] });
    await page.keyboard.press("Escape");
    await list(true); await source(true); await clip("Lead").click(); await tab(t.tabs.notes).click(); await page.setViewportSize({ width: 1440, height: 900 });
    await shot("screen", { crop: { x: 0, y: 0, width: 1440, height: 900 }, marks: [[1, page.locator(".explorer"), "low"], [2, page.locator(".source-box"), "low"], [3, page.locator(".transport").first(), "bottom"], [4, page.locator(".lcd"), "bottom"], [5, page.locator(".grid"), "low"], [6, dock, "low"]] });
    await page.setViewportSize({ width: 1280, height: 800 }); await list(false);
    await song(written("source", "first-beat"));
    await clip("Lead").click();
    await shot("source", { crop: { x: 0, y: 55, width: 1000, height: 600 } });
    await button(t.settings.title).click(); await page.locator("[data-page=audio]").click();
    const line = (label: string) => page.locator("dialog[open] .so", { hasText: label }).first();
    await shot("audio", { crop: page.locator("dialog[open]"), marks: [[3, line(t.output.title), "left"], [4, line(t.output.limit), "left"]] });
    }
    async function ofDevices() {
      await page.setViewportSize({ width: 960, height: 1840 });
      await cards.nth(1).click(); await page.locator("[data-clip]").first().waitFor(); await list(true); await button(t.song.new).first().click(); await page.waitForTimeout(800); await list(false); await source(false);
      for (const [name, [example, channel, device]] of Object.entries(DEVICES)) {
        if (only.length && !only.includes(`device-${name}`)) continue;
        await song(written(name === "delay" ? "delay-effect" : name, example)); await source(false);
        await column(channel).first().click(); await tab(t.tabs.sound).click(); await page.waitForTimeout(700);
        const card = dock.locator(`.dev[aria-label="${device}"]`);
        await card.evaluate((e) => { e.scrollIntoView({ block: "start" }); });
        // The upper part of a long card is enough to know it.
        const place = await boxOf(card);
        await shot(`device-${name}`, { crop: { ...place, height: Math.min(place.height, 838) } });
      }
    }
    async function ofGuide() {
    // The guide. Its pictures show one song with something of everything.
    await page.setViewportSize({ width: 1280, height: 960 });
    await cards.nth(1).click(); await page.locator("[data-clip]").first().waitFor(); await list(true); await button(t.song.new).first().click(); await page.locator(".cm-content, .grid").first().waitFor(); await page.waitForTimeout(800); await list(false);
    const words = language === "ja" ? '"きらきらひかる"' : '"Twin kle / twin kle / lit tle / star"';
    await song(GUIDE_SONG(language === "ja" ? "夜明けの歌" : "Song at dawn", language === "ja" ? "ja-JP" : "en-US", words)); await source(false);
        const more = page.locator(`[data-song] button[aria-label^="${t.menu.of.replace("{name}", "").trim()}"], [data-song] .sm`).last();
    const lift = (of: Locator) => of.evaluate((e) => { e.scrollIntoView({ block: "nearest" }); }), low = () => boxOf(dock), upper = async (width = 960) => ({ x: 0, y: 55, width, height: (await low()).y - 55 });
    await list(true);
    await shot("explorer", { crop: { x: 0, y: 0, width: 267, height: 420 }, marks: [[1, button(t.song.new).first(), "right"], [2, more, "left"]] });
    await more.click(); await page.getByRole("menuitem", { name: t.menu.nameVersion }).click(); await page.locator("dialog[open] input").first().fill(language === "ja" ? "サビを直す前" : "Before the new chorus"); await page.locator("dialog[open]").getByRole("button", { name: t.ask.ok, exact: true }).click(); await page.waitForTimeout(400);
    await page.locator("#tempo").fill("112"); await page.keyboard.press("Enter"); await page.waitForTimeout(900);
    await more.click(); await page.getByRole("menuitem", { name: t.menu.history }).click(); await page.locator("dialog.history .item button").first().click();
    await shot("history", { crop: page.locator("dialog.history"), marks: [[2, page.locator("dialog.history .item").first(), "right"], [3, button(t.history.back), "left"]] });
    await page.keyboard.press("Escape"); await list(false);
    await shot("transport", { crop: { x: 0, y: 0, width: 1280, height: 110 }, marks: [[1, page.locator("#playBtn"), "bottom"], [2, page.locator("#stopBtn"), "bottom"]] });
    await shot("sections", { crop: { x: 0, y: 55, width: 960, height: 290 }, marks: [[1, page.locator("[data-arrange=table]"), "right"], [2, button(t.section.add), "right"]] });
    await page.locator("[data-arrange=timeline]").click(); await page.locator(".time-lane").first().waitFor(); await page.locator("#timeOut").click(); await page.waitForTimeout(400);
    // The knob of the playhead is whole within the song.
    await page.locator("#timeRuler").click({ position: { x: 140, y: 20 } });
    await shot("timeline", { crop: { x: 0, y: 55, width: 960, height: 330 } });
    await page.keyboard.press("Home");
    await page.locator("[data-arrange=table]").click(); await page.locator(".grid").waitFor();
    const clipIn = (section: string, track: string) => page.locator(`[data-clip="${section}/${track}"]`);
    await clipIn("Verse", "Keys").click(); await tab(t.tabs.section).click();
    await shot("section-settings", { crop: { ...(await low()), width: 960 } });
    await tab(t.tabs.notes).click(); await clipIn("Chorus", "Lead").click({ button: "right" });
    await shot("clip-menu", { crop: { x: 0, y: 55, width: 960, height: 420 } });
    await page.keyboard.press("Escape"); await column("Bass").first().click({ button: "right" });
    await shot("track-menu", { crop: { x: 0, y: 55, width: 960, height: 460 } });
    await page.keyboard.press("Escape"); await page.locator("[data-view=song]").click();
    await shot("song-settings", { crop: await upper(1000) });
    const wav = page.locator(".card", { hasText: t.song.audio }).first(); await wav.getByRole("button", { name: t.song.newRender }).click(); await page.waitForTimeout(600); await wav.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await shot("render", { crop: wav, around: 10, marks: [[2, wav.getByRole("button", { name: t.song.newRender }), "left"], [3, wav.getByLabel(t.export.format).first(), "left"]] });
    await page.locator("[data-arrange=table]").click(); await clipIn("Verse", "Lead").click();
    const icon = (name: string) => dock.getByRole("button", { name, exact: true });
    await shot("piano-roll", { crop: { ...(await low()), width: 960 }, marks: [[2, page.getByRole("combobox", { name: t.notes.length, exact: true }), "bottom"], [3, page.getByRole("combobox", { name: t.notes.grid, exact: true }), "bottom"]] });
    await shot("strength", { crop: await low(), marks: [[1, icon(t.automation.area), "left"], [2, page.getByLabel(t.automation.shown), "right"], [3, dock.locator("canvas.strength"), "inside"]] });
    // Two points make the filter open and close with the notes. The song goes back to what it was.
    const moved = page.getByLabel(t.automation.shown), lane = dock.locator("canvas.curve-lane");
    await moved.selectOption("Lead.sound.filter_cutoff");
    const { x: from, y: high, height: tall } = (await lane.boundingBox())!;
    for (const [beat, part] of [[4, 0.25], [8, 0.7]]) { await page.mouse.click(from + 46 + beat * 44, high + tall * part); await page.waitForTimeout(300); }
    await shot("automation-lane", { crop: await low(), marks: [[1, icon(t.automation.area), "top"], [2, moved, "right"], [3, { x: from + 46 + 8 * 44 - 8, y: high + tall * 0.7 - 8, width: 16, height: 16 }, "right"]] });
    for (let i = 0; i < 2; i++) { await page.locator("#undoBtn").click(); await page.waitForTimeout(200); }
    await moved.selectOption("");
    await clipIn("Verse", "Bass").click();
    await shot("repeats", { crop: { ...(await low()), width: 960 }, marks: [[3, icon(t.blocks.repeatBars), "bottom"]] });
    await clipIn("Verse", "Drums").click();
    await shot("drum-grid", { crop: { ...(await low()), width: 960 } });
    await page.locator(".chord-cell").first().click(); await page.locator('[data-bar="2"]').click();
    await shot("chord-panel", { crop: { ...(await low()), width: 960 }, marks: [[2, page.locator('[data-bar="2"]'), "left"], [3, dock.locator(".seg.words").first().locator("button").first(), "top"]] });
    await page.locator("#accompany").click(); await page.locator(".picture svg").last().waitFor();
    await shot("accompany", { crop: [page.locator(".accompany")], around: 14, marks: [[2, page.locator("[data-card]").first(), "inside"], [3, page.locator(".accompany select"), "left"], [4, page.locator(".accompany .go"), "top"]] }); await page.keyboard.press("Escape");
    await clipIn("Verse", "Lead").click(); await page.locator('[data-singing="true"]').click(); await page.waitForTimeout(500);
    await shot("singing", { crop: { ...(await low()), width: 960 }, marks: [[2, page.locator('[data-singing="true"]'), "bottom"]] });
    await page.locator("#lyricsBtn").click(); await page.locator(".words-strip .sm").first().click(); await page.locator("#lyricsView .line-of").first().click(); await page.waitForTimeout(500);
    await shot("lyrics-view", { crop: page.locator("#lyricsView") });
    await button(t.lyrics.close).click(); await page.locator("#lyricsBtn").click();
    await page.locator("[data-tool=pitch]").first().click(); await page.waitForTimeout(200);
    // Over the second note, a C5: from below, and then with vibrato.
    const place = await roll.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + 46 - e.scrollLeft, y: r.y + parseFloat((e.querySelector(".roll-over") as HTMLElement).style.top) - e.scrollTop + (127 - 72 + 0.5) * 32 }; });
    const at = (i: number): [number, number] => [place.x + 48 + i * 1.4, place.y + (i < 9 ? 26 - i * 2.9 : Math.sin((i - 9) * 0.9) * 7)];
    await page.mouse.move(...at(0)); await page.mouse.down(); for (let i = 1; i <= 26; i++) await page.mouse.move(...at(i)); await page.mouse.up(); await page.waitForTimeout(500);
    await shot("pitch", { crop: { ...(await low()), width: 960 } });
    await page.locator("[data-tool=arrow]").first().click(); await page.locator('[data-singing="false"]').click();
    await column("Lead").first().click(); await page.waitForTimeout(400); await tab(t.tabs.sound).click();
    await button(t.sound.other).click(); await page.waitForTimeout(400); await page.locator("aside.browser .fo").nth(1).click(); await page.locator("aside.browser .pi.sub").nth(1).click();
    await shot("browser", { crop: { x: 0, y: 55, width: 1280, height: 870 }, marks: [[1, column("Lead").first(), "bottom"], [2, button(t.sound.other), "bottom"], [3, page.locator("aside.browser .listen"), "left"], [4, page.locator("aside.browser .bd .go"), "left"]] });
    await page.locator("#pluginsBtn").click();
    await dock.locator(".ui-presets button").first().click();
    await shot("preset-menu", { crop: { ...(await low()), width: 760, height: 300 }, marks: [[1, dock.locator(".ui-presets button").first(), "right"], [2, page.getByRole("menuitem", { name: t.screen.savePreset }), "right"]] });
    await dock.locator(".head b.about").click(); await page.waitForTimeout(200); await lift(button(`＋ ${t.sound.addEffect}`));
    await shot("effects", { crop: { ...(await low()), width: 960 }, marks: [[2, button(`＋ ${t.sound.addEffect}`), "right"]] });
    await tab(t.tabs.route).click();
    await shot("routing", { crop: { ...(await low()), width: 1100 }, marks: [[1, tab(t.tabs.route), "bottom"], [2, dock.getByRole("row", { name: /^Bass / }).locator("button").last(), "right"], [3, dock.locator(".knob, [role=slider]").first(), "left"]] });
    await clipIn("Verse", "Lead").click(); await tab(t.tabs.automation).click();
    await shot("automation", { crop: { ...(await low()), width: 960 }, marks: [[2, tab(t.tabs.automation), "bottom"], [3, page.getByLabel(t.automation.add), "bottom"]] });
    await tab(t.tabs.clip).click(); await lift(page.getByLabel(t.macro.add));
    await shot("macro-stages", { crop: { ...(await low()), width: 1280 }, marks: [[1, tab(t.tabs.clip), "bottom"], [2, page.getByLabel(t.macro.add), "right"]] });
    await page.locator("[data-view=mixer]").click(); await page.waitForTimeout(400);
    await shot("mixer", { crop: await upper() });
    await page.locator("[data-view=definitions]").click(); await page.getByRole("button", { name: /hook/ }).first().click();
    await shot("definitions", { crop: await upper(1280) });
    await page.locator("[data-arrange=table]").click();
    await button(t.settings.title).click(); await page.locator("[data-page=sync]").click();
    await shot("sync-settings", { crop: page.locator("dialog[open]"), marks: [[2, page.locator("#connect"), "left"]] });
    await page.keyboard.press("Escape"); await list(true); await page.locator("[data-shows=plugins]").click(); await page.waitForTimeout(400);
    await shot("plugin-folder", { crop: { x: 0, y: 0, width: 267, height: 480 }, marks: [[2, page.locator("#addPlugin"), "right"]] });
    const served = page.locator("[data-folder=server]"); await served.evaluate((e) => e.scrollIntoView({ block: "end" }));
    await shot("server", { crop: served, around: 30, marks: [[2, served.locator("button.go"), "left"]] });
    // A file that is computed here, so its sound belongs to nobody.
    await page.locator("[data-shows=project]").click(); await clipIn("Chorus", "Lead").click({ button: "right" });
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("menuitem", { name: t.audio.add }).click()]);
    // Four phrases with silence between them, 1.25 s apart.
    const phrase = (i: number) => { const t = (i / 48000) % 1.25; return t > 0.85 ? 0 : Math.sin(i / 20) * Math.sin((Math.PI * t) / 0.85) ** 0.6 * (0.45 + 0.25 * Math.sin(t * 23)); };
    await chooser.setFiles({ name: language === "ja" ? "コーラス.wav" : "backing.wav", mimeType: "audio/wav", buffer: Buffer.from(await waveOf({ kind: "s16", channels: 2, frames: 48000 * 5, sampleRate: 48000, value: phrase }).arrayBuffer()) });
    await page.locator("[data-tab=notes][aria-selected=true]").waitFor(); await list(false); await page.waitForTimeout(800);
    // What is taken out of it first. A part of a clip is then chosen, and a copy sounds at the same time as the end of the first one.
    const lanes = page.getByRole("application", { name: t.audio.roll }), over = (await lanes.boundingBox())!, beatAt = (beat: number) => over.x + 46 + beat * 44, name = over.y + 53;
    const drag = async (from: number, to: number, y: number, key?: "Alt") => { await page.mouse.move(beatAt(from), y); await page.mouse.down(); if (key) await page.keyboard.down(key); await page.mouse.move(beatAt((from + to) / 2), y); await page.mouse.move(beatAt(to), y); await page.mouse.up(); if (key) await page.keyboard.up(key); await page.waitForTimeout(500); };
    await page.mouse.click(beatAt(2), name); await button(t.audio.does).click(); await page.getByRole("menuitem", { name: t.audio.silence }).click(); await page.locator(".silence").waitFor();
    await shot("audio-clip", { crop: page.locator(".dock") });
    await page.locator(".silence").getByRole("button", { name: t.ask.cancel, exact: true }).click();
    // Each phrase has a marker, and one more is added by hand.
    await button(t.audio.does).click(); await page.getByRole("menuitem", { name: t.audio.transientsDo }).click(); await page.locator(".silence .go:enabled").waitFor();
    await page.mouse.dblclick(beatAt(3.6), over.y + 34 + (over.height - 34) / 2); await page.waitForTimeout(500); await shot("audio-transients", { crop: page.locator(".dock") });
    await page.locator(".silence").getByRole("button", { name: t.ask.cancel, exact: true }).click();
    // One phrase is moved, and those beside it are held.
    await button(t.audio.warp).click(); await page.waitForTimeout(300); await drag(2.5, 2.25, over.y + over.height - 60); await shot("audio-warp", { crop: page.locator(".dock") });
    await button(t.audio.flat).click(); await page.waitForTimeout(500); await button(t.audio.pointer).click(); await page.mouse.click(beatAt(2), name);
    await drag(2, 8, name, "Alt"); await drag(2.5, 4.5, over.y + 34 + (over.height - 34) / 2 - 20);
    await shot("audio-roll", { crop: page.locator(".dock") });
    // The two become takes, and a swipe makes a comp of them.
    await lanes.focus(); await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await page.keyboard.press("ControlOrMeta+a"); await button(t.audio.does).click(); await page.getByRole("menuitem", { name: t.takes.gather }).click();
    const heads = page.locator(".take-heads"); await heads.waitFor(); await page.waitForTimeout(400);
    const names = (await heads.boundingBox())!, takeAt = (beat: number) => names.x + names.width + 1 + beat * 44, lower = names.y + 104 + 78 + 20;
    await page.mouse.move(takeAt(8), lower); await page.mouse.down(); await page.mouse.move(takeAt(10), lower); await page.mouse.move(takeAt(12), lower); await page.mouse.up(); await page.waitForTimeout(500);
    await shot("take-roll", { crop: page.locator(".dock") });
    // A sound that is computed takes the place of the microphone.
    await page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = async () => {
        const context = new AudioContext(), voice = context.createOscillator(), level = context.createGain(), beat = context.createOscillator(), out = context.createMediaStreamDestination();
        voice.type = "triangle"; voice.frequency.value = 330; level.gain.value = 0.16; beat.frequency.value = 0.8; beat.connect(new GainNode(context, { gain: 0.14 })).connect(level.gain); voice.connect(level).connect(out); voice.start(); beat.start();
        return out.stream;
      };
      navigator.mediaDevices.enumerateDevices = async () => [{ kind: "audioinput", deviceId: "mic", label: "USB Audio Interface", groupId: "" }] as unknown as MediaDeviceInfo[];
    });
    await song(`title: "${language === "ja" ? "夜明けの歌" : "Song at Dawn"}"\ntempo: 120\nmeter: 4/4\n\ntrack Vocal {\n  audio {\n  }\n}\n\ntrack Keys {\n  sound: SoraotoSynth.ep_keys\n}\n\nsection Verse 2 {\n  Keys { c4 e g e | f4 a c5 a4 | }\n}\nsection Chorus 2 {\n  Keys { g4 b d5 b4 | c4 e g:2 | }\n}\narrangement { Verse Chorus }\n`);
    await source(false); await page.locator("[data-whole=Vocal]").click(); await page.locator("#volumesBtn").click(); await page.locator(`[aria-label="${t.record.armOf.replace("{track}", "Vocal")}"]`).first().click();
    await page.locator("#nextLate:enabled").waitFor(); await page.waitForTimeout(1200);
    await shot("record-settings", { crop: page.locator(".dock"), marks: [[1, page.locator("#inputDevice"), "left"], [2, page.locator(".record-level"), "left"], [3, page.locator("#nextLate"), "left"]] });
    await page.locator("#loopBtn").click(); await page.locator("#recordBtn").click(); await page.waitForTimeout(9500); await page.locator("#recordBtn").click();
    await page.locator("#late").waitFor({ timeout: 20_000 }); await page.waitForTimeout(800);
    await shot("record-late", { crop: page.locator(".dock") });
    }
  })));
} finally { await browser.close(); await server.close(); }
