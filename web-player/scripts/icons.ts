// Makes the PNG icons of the app from `public/icons/icon.svg`: `node scripts/icons.ts`. Run it after the drawing changes.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const at = (name: string) => fileURLToPath(new URL(`../public/icons/${name}`, import.meta.url)), svg = readFileSync(at("icon.svg"), "utf8");
/** Without round corners, because the device cuts the shape itself. A device may cut a circle, so the drawing is smaller there. */
const full = (scale: number) => svg.replace(/ rx="\d+"/, "").replace('<g id="art"', `<g id="art" transform="translate(32 32) scale(${scale}) translate(-32 -33)"`);
const browser = await chromium.launch(), page = await browser.newPage();
for (const [name, size, drawing] of [["icon-192.png", 192, svg], ["icon-512.png", 512, svg], ["maskable-512.png", 512, full(0.76)], ["apple-touch-icon.png", 180, full(0.94)]] as const) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${drawing}`);
  await page.screenshot({ path: at(name), omitBackground: true });
}
await browser.close();
