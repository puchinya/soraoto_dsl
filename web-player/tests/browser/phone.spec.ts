// A phone that uses the sound server of a computer (spec §71.9): the real broker and the real programs of soraoto_sound_server, all on this computer. Nothing is heard.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser, type Page, devices, expect, test } from "@playwright/test";
import { exported } from "./export.ts";

const root = new URL("../../../../soraoto_sound_server/", import.meta.url).pathname, program = path.join(root, "target/release/soraoto-sound-server"), tone = path.join(root, "target/debug/tone");
test.skip(!existsSync(program) || !existsSync(tone) || !existsSync(new URL("../../../link/node_modules/miniflare", import.meta.url)), "there is no sound server beside this repository, or no broker");
const SHOTS = process.env.SHOTS, shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const { userAgent: _, defaultBrowserType: __, isMobile: ___, ...phone } = devices["Pixel 7"];
test.use({ actionTimeout: 8000, serviceWorkers: "block" });

/** The part of `link/test/broker.ts` that is used here. Its packages are only in `link/`, so the types of this folder must not lead there. */
interface Broker { url: string; cloud: { usage: Map<string, number>; issued: { tag: string }[] }; tend(at: number): Promise<unknown>; code(): Promise<{ code: string; tag: string }>; stop(): Promise<void> }
const BROKER: string = "../../../link/test/broker.ts";
let broker: Broker, home = "", server: ChildProcess | undefined, said = "";
async function start(...more: string[]) {
  said = "";
  server = spawn(program, ["--port", "0", "--home", home, "--plugin", tone, ...more], { stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => { said += d; });
  await expect.poll(() => said).toMatch(/ws:/);
}
const stop = async () => { if (server && server.exitCode === null && server.signalCode === null) { const over = new Promise((r) => server!.once("exit", r)); server.kill(); await over; } };
const link = async () => { await expect.poll(() => said).toContain("#pair="); return /https?:\S+#pair=\S+/.exec(said)![0]; };
test.beforeAll(async () => { test.setTimeout(60_000); broker = await (await import(BROKER)).start(); });
test.afterAll(async () => { await broker?.stop(); });
test.beforeEach(async ({ baseURL }) => { home = mkdtempSync(path.join(tmpdir(), "sound-phone-")); writeFileSync(path.join(home, "config.yaml"), `broker: ${broker.url.replace(/\/$/, "")}\nsite: ${baseURL}\n`); });
test.afterEach(async () => { await stop(); rmSync(home, { recursive: true, force: true }); });

/** The page looks for the broker of this computer. */
async function ready(page: Page) {
  const lines: string[] = [];
  // The real broker is no server of this computer.
  if (page.context().browser()!.browserType().name() === "chromium") await page.context().grantPermissions(["local-network-access"]);
  await page.route((u) => u.pathname === "/", async (r) => { const answer = await r.fetch(), html = await answer.text(); await r.fulfill({ response: answer, body: html.replace(/(name="link-broker" content=")[^"]*/, `$1${broker.url.replace(/\/$/, "")}`) }); });
  page.on("console", (m) => { if (process.env.SHOTS && m.type() !== "debug") console.log("page:", m.text()); });
  page.on("pageerror", (e) => { console.log("page:", e.message); });
  page.on("websocket", (w) => { lines.push(w.url()); });
  return lines;
}
const box = (page: Page) => page.locator(".server-box"), state = (page: Page) => page.locator("#serverState"), is = (page: Page, mode: string) => expect(box(page)).toHaveAttribute("data-server", mode, { timeout: 20_000 }), on = (page: Page) => is(page, "on");
/** Also over the welcome screen. */
const open = (page: Page) => state(page).dispatchEvent("click");
async function pair(page: Page) {
  const lines = await ready(page);
  await page.goto(await link());
  await page.locator("dialog.ask").getByRole("button", { name: "Connect", exact: true }).click();
  await on(page);
  return lines;
}
const row = (page: Page, change?: object) => page.evaluate(async (change) => {
  const db = await new Promise<IDBDatabase>((done) => { const r = indexedDB.open("soraoto"); r.onsuccess = () => done(r.result); });
  const all = <T>(r: IDBRequest<T>) => new Promise<T>((done) => { r.onsuccess = () => done(r.result); }), store = () => db.transaction("settings", "readwrite").objectStore("settings");
  if (change) { await all(store().put(change)); return null; }
  return (await all(store().getAll())).find((r: any) => r.id.startsWith("computer:"));
}, change);

test("a link of a QR code connects only when the user says so, and from then on by itself", async ({ page }) => {
  await start("--pair");
  const lines = await ready(page), address = await link();
  await page.goto(address);
  const ask = page.locator("dialog.ask");
  await expect(ask).toContainText("Connect to this computer?");
  await page.setViewportSize(phone.viewport);
  await shot(page, "phone-ask");
  await page.waitForTimeout(500);
  expect(lines).toEqual([]);
  expect(await page.evaluate(() => location.hash)).toBe("");
  await ask.getByRole("button", { name: "Connect", exact: true }).click();
  await on(page);
  expect(said).toContain("a new device may use this server");
  await expect(page.locator("#route")).toHaveAttribute("data-route", /lan|direct/);
  await expect(page.locator("#relay")).toContainText("The computer has no access code");
  await expect(box(page).getByText("this browser", { exact: false })).toBeVisible();
  await shot(page, "phone-on");
  // Nobody needs the code any more, also not after the page and the server began anew.
  await page.reload();
  await on(page);
  await stop();
  await is(page, "lost");
  await start();
  await on(page);
  // The code is worth nothing now.
  await page.goto("about:blank"); await page.goto(address);
  await ask.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(box(page)).toContainText("The QR code does not work", { timeout: 15_000 });
  await box(page).locator("button", { hasText: "Connect" }).first().click();
  await on(page);
});

test("the phone sings with the sound server, also without packing", async ({ page }) => {
  await start("--pair");
  await pair(page);
  await box(page).locator(".head button").click();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(`title: "Far"\ntempo: 120\nimport plugin Tone from "server:tone"\ntrack Voice { sound: Tone  performance: vocal { language: "ja" } }\nsection A 2 {\n  Voice { @2 c4 d | e4 f | }\n  Voice.lyrics { "ら ら ら ら" }\n}\narrangement { A }\n`) });
  await page.locator("[data-clip]").first().waitFor({ state: "attached" });
  const peak = async () => { const { bytes: wav } = await exported(page, {}, 20_000); let peak = 0; for (let at = 44; at + 3 <= wav.length; at += 3) peak = Math.max(peak, Math.abs(wav.readIntLE(at, 3))); return peak / 2 ** 23; };
  const first = await peak();
  expect(first).toBeGreaterThan(0.05);
  await open(page);
  await box(page).locator(".so", { hasText: "Compress data" }).getByRole("switch").click();
  await on(page);
  await box(page).locator(".head button").click();
  expect(await peak()).toBe(first);
});

test("one tab at a time, a second device of the user, and one that was revoked", async ({ page, context, browser }: { page: Page; context: any; browser: Browser }) => {
  await start("--pair");
  await pair(page);
  const tab = await context.newPage();
  await ready(tab);
  await tab.goto("./");
  await is(tab, "off");
  await open(tab);
  await expect(box(tab)).toContainText("In use in another tab");
  await box(tab).locator("button", { hasText: "Connect" }).first().click();
  await on(tab);
  await is(page, "off");
  await tab.close();

  // What goes over Google Drive, without the key of the first device.
  const known = await row(page) as any, other = await browser.newContext({ serviceWorkers: "block" }), second = await other.newPage();
  expect(known.grant.key.length).toBe(32);
  await ready(second);
  await second.goto("./");
  await row(second, { ...known, grant: null });
  await second.reload();
  await open(second);
  await box(second).getByRole("button", { name: "Connect", exact: true }).last().click();
  await on(second);
  expect(((await row(second)) as any).grant.device).not.toEqual(known.grant.device);
  await expect(box(second).getByRole("button", { name: "Revoke" })).toHaveCount(2);
  await expect(box(second)).toContainText("also sign it out of the Google account");
  await second.setViewportSize(phone.viewport);
  await shot(second, "phone-devices");
  await box(second).locator(".so", { hasNotText: "this browser" }).getByRole("button", { name: "Revoke" }).click();
  await expect(box(second).getByRole("button", { name: "Revoke" })).toHaveCount(1);
  expect(((await row(second)) as any).generation).toBe(1);
  await page.reload();
  await is(page, "off");
  await open(page);
  await expect(box(page)).toContainText("This device was revoked");
  await box(page).getByRole("button", { name: "Forget" }).click();
  await page.locator("dialog.ask").getByRole("button", { name: "Forget" }).click();
  await expect(box(page).getByRole("button", { name: "Forget" })).toHaveCount(0);
  expect(await row(page)).toBeUndefined();
  // The one that stays gets the new key with its next line.
  await second.reload();
  await on(second);
  await expect.poll(async () => ((await row(second)) as any).generation).toBe(2);
  await other.close();
});

test("how much of the relay was used, and a phone that finds nobody", async ({ page }) => {
  const { code, tag } = await broker.code();
  broker.cloud.usage.set(tag, 2_500_000_000);
  // What the broker does every five minutes, until it knows how much was used.
  const tend = () => broker.tend(Math.floor(Date.now() / 300_000) * 300_000);
  await tend();
  await start("--code", code, "--pair");
  await pair(page);
  // The names of the made-up servers of the relay lead nowhere, so the direct way is taken.
  await expect(page.locator("#route")).toHaveAttribute("data-route", /lan|direct/);
  await tend();
  await page.locator("#relay button").click();
  await expect(page.locator("#relay")).toContainText(/Available · Relayed \(TURN\) this month .* \/ limit 10.0 GB \(estimate\)/);
  await page.setViewportSize(phone.viewport);
  await shot(page, "phone-relay");
  await stop();
  await expect(box(page)).toContainText("Computer not found", { timeout: 15_000 });
  await expect(box(page)).toContainText("A computer that sleeps cannot be reached");
  await shot(page, "phone-away");
});

test("new credentials for the relay come before the old ones end, and the line stays", async ({ page }) => {
  const { code, tag } = await broker.code();
  await broker.tend(Math.floor(Date.now() / 300_000) * 300_000);
  // The first two of the waits that last 45 minutes are over at once.
  await page.addInitScript(() => {
    const wait = window.setTimeout, Peer = window.RTCPeerConnection, all: RTCPeerConnection[] = (window as any).peers = [];
    let left = 2;
    window.setTimeout = ((f: any, ms?: number, ...more: any[]) => wait(f, ms && ms > 2_400_000 && left-- > 0 ? 1500 : ms, ...more)) as any;
    window.RTCPeerConnection = class extends Peer { constructor(...with_: any[]) { super(...with_); all.push(this); } };
  });
  await start("--code", code, "--pair");
  const lines = await pair(page), way = () => page.evaluate(() => { const [pc, ...more] = (window as any).peers; return { more: more.length, state: pc.connectionState, name: /ice-ufrag:(\S+)/.exec(pc.remoteDescription.sdp)![1] }; });
  const first = await way(), issued = () => broker.cloud.issued.filter((i) => i.tag === tag).length;
  await expect.poll(issued, { timeout: 15_000 }).toBe(3);
  await expect.poll(async () => (await way()).name).not.toBe(first.name);
  // Longer than a browser needs to see that a way is gone.
  await page.waitForTimeout(9000);
  expect(await way()).toMatchObject({ more: 0, state: "connected" });
  await page.locator("#relay button").click();
  await expect(page.locator("#relay")).toContainText("Available");
  await expect(page.locator("#relay")).not.toContainText("the relay ends");
  expect(lines.length).toBe(1);
  await is(page, "on");
});
