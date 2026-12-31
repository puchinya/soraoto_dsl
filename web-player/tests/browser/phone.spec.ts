// A phone that uses the sound server of a computer (spec §71.9): the real broker and the real programs of soraoto_sound_server, all on this computer. Nothing is heard.
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { type Browser, type Page, devices, expect, test } from "@playwright/test";
import { downloaded, exportButton, exported, openExport } from "./export.ts";

const root = new URL("../../../../soraoto_sound_server/", import.meta.url).pathname, program = path.join(root, "target/release/test-server"), tone = path.join(root, "target/debug/tone");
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
  server = spawn(program, ["--port", "0", "--home", home, "--plugin", tone, ...more], { stdio: ["pipe", "pipe", "pipe"] });
  for (const s of [server.stdout!, server.stderr!]) s.on("data", (d) => { said += d; });
  await expect.poll(() => said).toMatch(/ws:/);
}
const stop = async () => { if (server && server.exitCode === null && server.signalCode === null) { const over = new Promise((r) => server!.once("exit", r)); server.kill(); await over; } };
const link = async () => { await expect.poll(() => said).toContain("#pair="); return /https?:\S+#pair=\S+/.exec(said)![0]; };
test.beforeAll(async () => { test.setTimeout(60_000); broker = await (await import(BROKER)).start(); });
test.afterAll(async () => { await broker?.stop(); });
test.beforeEach(async ({ baseURL }) => { home = mkdtempSync(path.join(tmpdir(), "sound-phone-")); writeFileSync(path.join(home, "config.yaml"), `broker: ${broker.url.replace(/\/$/, "")}\nsite: ${baseURL}\nwebrtc: true\n`); });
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
const box = (page: Page) => page.locator(".server-box"), close = async (page: Page) => { await box(page).locator(".head button").click(); await expect(box(page)).toBeHidden(); }, state = (page: Page) => page.locator("#serverState"), is = (page: Page, mode: string) => expect(box(page)).toHaveAttribute("data-server", mode, { timeout: 20_000 }), on = (page: Page) => is(page, "on");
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
  // Without an access code nothing may go over the relay, so there is nothing to tell.
  await page.waitForTimeout(500);
  await expect(page.locator("#relay")).toHaveCount(0);
  await expect(box(page).locator("[data-group]").first()).toHaveAttribute("data-group", "far");
  await expect(box(page).locator("[data-group=far]")).toContainText("In use");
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

test("the phone sings with the sound server, and the user chooses how the sound comes", async ({ page }) => {
  await start("--pair");
  await pair(page);
  await close(page);
  const samples = (wav: Buffer) => Array.from({ length: Math.floor((wav.length - 44) / 3) }, (_, i) => wav.readIntLE(44 + i * 3, 3) / 2 ** 23), most = (x: number[]) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const choose = async (quality: string) => { await open(page); for (const way of ["internet", "lan"]) await box(page).locator(`[data-way="${way}"] select`).selectOption(quality); await close(page); };
  await open(page);
  await expect(box(page).locator('[data-way="internet"] select')).toHaveValue("opus96");
  await expect(box(page).locator('[data-way="lan"] select')).toHaveValue("exact");
  await close(page);
  // Before the song is there: exact sound that has come once is used again.
  await choose("opus96");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(`title: "Far"\ntempo: 120\nimport plugin Tone from "server:tone"\ntrack Voice { sound: Tone  performance: vocal { language: "ja" } }\nsection A 2 {\n  Voice { @2 c4 d | e4 f | }\n  Voice.lyrics { "ら ら ら ら" }\n}\narrangement { A }\n`) });
  await page.locator("[data-clip]").first().waitFor({ state: "attached" });
  await openExport(page);
  // A file has the exact sound unless the user says otherwise, and that only once.
  await expect(page.locator("#exact input")).toBeChecked();
  await shot(page, "export-exact");
  await page.locator("#exact input").uncheck();
  const small = samples((await downloaded(page, () => exportButton(page).click(), 20_000)).bytes), whole = samples((await exported(page, {}, 20_000)).bytes);
  expect(most(whole)).toBeGreaterThan(0.05);
  expect(small.length).toBe(whole.length);
  // It is another sound, but at the same place: a shift of a few samples would be nearly as loud as the sound itself.
  const power = (x: number[]) => x.reduce((n, v) => n + v * v, 0), away = power(small.map((v, i) => v - whole[i])) / power(whole);
  expect(away).toBeGreaterThan(1e-8); expect(away).toBeLessThan(0.05);
  // Nothing to choose where the sound is exact in any case.
  await choose("exact");
  await openExport(page);
  await expect(page.locator("#exact")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

for (const quality of ["exact", "opus96"]) test(`keys of the piano roll sound as long as they are held, ${quality}`, async ({ page, browserName }) => {
  test.skip(browserName === "webkit", "WebKit has no switch for silence");
  // What goes to the output.
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as any, taps: AnalyserNode[] = (window as any).taps = [];
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) { if (to instanceof AudioDestinationNode) { const tap = this.context.createAnalyser(); taps.push(tap); connect.call(this, tap); } return connect.call(this, to, ...more); } as any;
  });
  await start("--pair");
  await pair(page);
  for (const way of ["internet", "lan"]) await box(page).locator(`[data-way="${way}"] select`).selectOption(quality);
  await close(page);
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(`title: "Far"\ntempo: 120\nimport plugin Tone from "server:tone"\ntrack Lead { sound: Tone }\nsection A 2 {\n  Lead { @2 c4 d4 | e4 f4 | }\n}\narrangement { A }\n`) });
  await page.locator("[data-clip]").first().dblclick();
  await expect(page.locator("#problemsBtn")).toHaveText(/No errors/);
  const roll = page.locator(".roll").first(), b = (await roll.boundingBox())!;
  const loud = () => page.evaluate(() => Math.max(0, ...(window as any).taps.map((t: AnalyserNode) => { const x = new Float32Array(t.fftSize); t.getFloatTimeDomainData(x); return x.reduce((m, v) => Math.max(m, Math.abs(v)), 0); })));
  await page.mouse.move(b.x + 20, b.y + b.height / 2);
  await page.mouse.down();
  await expect.poll(loud, { timeout: 10_000 }).toBeGreaterThan(0.02);
  await page.waitForTimeout(1500);
  // A sound with a length of its own would be over by now.
  expect(await loud()).toBeGreaterThan(0.001);
  await page.mouse.up();
  await expect.poll(loud, { timeout: 12_000 }).toBe(0);
  await page.locator(".explorer .end .ic").click(); await page.locator("[data-page=log]").click();
  const log = (await page.locator("#debugLog").textContent())!.split("\n").filter(Boolean).map((l) => JSON.parse(l));
  expect(log.filter((e) => e.event === "live.failed")).toEqual([]);
  const end = await expect.poll(() => log.find((e) => e.event === "live.end")).toBeTruthy().then(() => log.find((e) => e.event === "live.end"));
  console.log(`${quality}: ${end.delay} ms`);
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
  await box(second).locator("[data-group=far]").getByRole("button", { name: "Connect", exact: true }).click();
  await on(second);
  expect(((await row(second)) as any).grant.device).not.toEqual(known.grant.device);
  await second.setViewportSize(phone.viewport);
  await shot(second, "phone-devices");
  // Only the computer itself takes a permission back.
  server!.stdin!.write(`revoke ${/may use this server: .* \((\S+)\)/.exec(said)![1]}\n`);
  expect(((await row(second)) as any).generation).toBe(1);
  await page.reload();
  await is(page, "off");
  await open(page);
  await expect(box(page)).toContainText("This device was revoked");
  await box(page).getByRole("button", { name: "Remove", exact: true }).click();
  await page.locator("dialog.ask").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(box(page).getByRole("button", { name: "Remove", exact: true })).toHaveCount(0);
  expect(await row(page)).toBeUndefined();
  // The one that stays gets the new key with its next line.
  await second.reload();
  await on(second);
  await expect.poll(async () => ((await row(second)) as any).generation).toBe(2);
  await other.close();
});

test("how much of the relay was used, as the broker says, and a phone that finds nobody", async ({ page }) => {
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
  // The code stays registered at its limit, so the reason is told with the use.
  broker.cloud.usage.set(tag, 10_000_000_000);
  await tend();
  await page.locator("#relay button").click();
  await expect(page.locator("#relay")).toContainText(/The limit of this month is reached · Relayed \(TURN\) this month 10\.0 GB/);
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
  // Only the question for the use goes to the broker again.
  expect(lines.filter((l) => !l.endsWith("/usage")).length).toBe(1);
  await is(page, "on");
});
