// Takes the pictures of the manual from the real app: `npm run figures`, or `npm run figures -- drums volume` for some of them.
// The marks follow what they point at, so their places are never written by hand. Run it again when the screen changes.
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Locator, type Page, chromium } from "@playwright/test";
import { createServer } from "vite";
import { en } from "../src/i18n/en.ts";
import { ja } from "../src/i18n/ja.ts";

const root = fileURLToPath(new URL("..", import.meta.url)), only = process.argv.slice(2);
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

const server = await createServer({ root, configFile: `${root}vite.config.ts`, logLevel: "error", server: { port: 5418, strictPort: true } });
await server.listen();
const browser = await chromium.launch({ args: ["--mute-audio"] });
try {
  await Promise.all((["ja", "en"] as const).map(async (language) => {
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
        document.body.append(layer);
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

    await page.goto("http://localhost:5418/");
    const cards = page.locator("#samples .card");
    await cards.first().waitFor(); await page.waitForTimeout(1500);
    await shot("app", { crop: { x: 0, y: 0, width: 1280, height: 720 } });
    await shot("quick-welcome", { crop: [page.locator(".starts"), cards.nth(7)], around: 14, marks: [[1, cards.nth(1), "inside"]] });
    await cards.nth(1).click(); await page.locator("[data-clip]").first().waitFor(); await list(false); await source(false);
    await shot("quick-play", { crop: { x: 0, y: 0, width: 1280, height: 300 }, marks: [[1, page.locator("#playBtn"), "bottom"], [2, page.locator("#stopBtn"), "bottom"], [3, page.locator(".lcd label"), "bottom"]] });

    // The songs of the pages themselves, as far as the lesson has come.
    const written = (of: string, name: string) => new RegExp(`\`\`\`soraoto example=${name}\\n([\\s\\S]*?)\`\`\``).exec(readFileSync(new URL(`../manual/${language}/${of}.md`, import.meta.url), "utf8"))![1];
    const whole = written("first-sound", "first-song"), without = (text: string, ...lines: RegExp[]) => lines.reduce((s, line) => s.replace(line, ""), text), keys = /^ {2}Keys = .*\n/m, bass = /^ {2}Bass = .*\n/m, lead = /^ {2}Lead \{[\s\S]*?\n {2}\}\n/m, chords = /^ {2}chords .*\n/m, newer = /^track (?:Bass|Lead) .*\n/gm;
    /** Over the rows of a grid are the numbers of the bars, and a line for bars that repeat. */
    const HEAD = 34, ROW = { drum: 26, note: 13 };
    await list(true); await button(t.song.new).first().click(); await page.waitForTimeout(800); await list(false);
    await song(without(whole, keys, bass, lead, chords, newer).replace(/loop \{\n([\s\S]*?)\n {4}\}/, "$1").replace(/(Kick|Snare|Hat): *(\S+) \|/g, "$1: $2 | _ | _ | _ | _ | _ | _ | _ |")); await source(false); await clip("Drums").click();
    const roll = page.locator(".roll");
    const row = async (n: number): Promise<Box> => { const b = await boxOf(roll); return { x: b.x + 2, y: b.y + HEAD + n * ROW.drum, width: 96 + 16 * 14, height: ROW.drum }; };
    await roll.waitFor();
    await shot("drums", { crop: { x: 0, y: 55, width: 900, height: 560 }, marks: [[1, clip("Drums"), "right"], [3, await row(0), "right"], [4, await row(1), "right"], [5, await row(2), "right"]] });

    await song(without(whole, keys, bass, lead, newer).replace(/(chords \{ C \| G \| Am \| F \|).*/, "$1 }")); await source(false); await page.locator(".chord-cell").click(); await page.locator('[data-bar="4"]').click();
    await shot("chords", { crop: { x: 0, y: 55, width: 900, height: 660 }, marks: [[1, page.locator(".chord-cell"), "right"], [2, page.locator(".words", { hasText: t.chords.fitting }).first().locator("button").first(), "left"], [4, button(t.chords.copyFour), "top"]] });
    await clip("Keys").click(); await tab(t.tabs.clip).click();
    await shot("from-chords", { crop: { x: 0, y: 55, width: 900, height: 560 }, marks: [[1, clip("Keys"), "right"], [2, tab(t.tabs.clip), "top"], [3, page.getByLabel(t.clip.fromChords), "right"]] });

    await song(whole.replace(/loop \{ (e4 .*?\|) \}/, "$1")); await source(false); await clip("Lead").click(); await tab(t.tabs.notes).click();
    await page.getByRole("combobox", { name: t.notes.length, exact: true }).selectOption("1/2");
    const view = await boxOf(roll), first = { x: view.x + 46, y: view.y + HEAD + (127 - 64) * ROW.note - await roll.evaluate((e) => e.scrollTop), width: 88, height: ROW.note };
    await shot("melody", { crop: { x: 0, y: 55, width: 960, height: 710 }, marks: [[1, page.getByRole("combobox", { name: t.notes.length, exact: true }), "bottom"], [2, first, "top"]] });
    await song(whole); await source(false); await clip("Lead").click();
    await shot("volume", { crop: { x: 0, y: 55, width: 960, height: 290 }, marks: [[2, [page.locator(".strip").nth(1), page.locator(".strip").nth(4)], "top"]] });
    await column("Lead").click(); await tab(t.tabs.route).click();
    await shot("send", { crop: { x: 0, y: 55, width: 1280, height: 660 }, marks: [[1, column("Lead"), "right"], [2, tab(t.tabs.route), "top"], [3, page.getByRole("row", { name: /^Lead / }).getByRole("cell").first().locator("button, input").first(), "left"]] });
    await clip("Keys").click(); await button(t.tools.files).click();
    await shot("export", { crop: { x: 820, y: 0, width: 460, height: 300 }, marks: [[1, button(t.tools.files), "left"], [2, page.getByRole("menuitem", { name: t.tools.wav, exact: true }), "left"]] });
    await page.keyboard.press("Escape");
    await list(true); await source(true); await clip("Lead").click(); await tab(t.tabs.notes).click(); await page.setViewportSize({ width: 1440, height: 900 });
    await shot("screen", { crop: { x: 0, y: 0, width: 1440, height: 900 }, marks: [[1, page.locator(".explorer"), "low"], [2, page.locator(".source-box"), "low"], [3, page.locator(".transport"), "bottom"], [4, page.locator(".lcd"), "bottom"], [5, page.locator(".grid"), "low"], [6, dock, "low"]] });
    await page.setViewportSize({ width: 1280, height: 800 }); await list(false);
    await song(written("source", "first-beat"));
    await clip("Lead").click();
    await shot("source", { crop: { x: 0, y: 55, width: 1000, height: 600 } });
    await button(t.settings.title).click(); await page.locator("[data-page=audio]").click();
    const line = (label: string) => page.locator("dialog[open] .so", { hasText: label }).first();
    await shot("audio", { crop: page.locator("dialog[open]"), marks: [[3, line(t.output.title), "left"], [4, line(t.output.limit), "left"]] });
    await page.close();
  }));
} finally { await browser.close(); await server.close(); }
