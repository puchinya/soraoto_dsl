// Google Drive in the real page. The tests answer in the place of Google.
import { readFileSync } from "node:fs";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { FakeDrive } from "../drive-fake.ts";

test.use({ actionTimeout: 8000 });

const GOOGLE = `globalThis.google = { accounts: { oauth2: { initTokenClient: (o) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: "key", expires_in: globalThis.SECONDS ?? 3600, scope: o.scope }), 50) }), hasGrantedAllScopes: () => true } } };`;
async function google(context: BrowserContext, drive: FakeDrive, seen: string[]) {
  context.on("request", (r) => { const u = new URL(r.url()); if (u.hostname !== "localhost" && u.protocol.startsWith("http")) seen.push(`${r.isNavigationRequest() ? "" : new URL(r.frame().url()).pathname} ${u.origin}${u.pathname}`); });
  await context.route(/^http:\/\/localhost:\d+\/(signin\.html)?$/, async (route) => { const response = await route.fetch(), body = await response.text(); await route.fulfill({ response, body: body.replace(/(name="google-client-id" content=")"/, '$1test-client"') }); });
  // Also in the page: the Service Worker may answer in the place of the server.
  await context.addInitScript(() => document.addEventListener("readystatechange", () => document.querySelector('meta[name="google-client-id"]')?.setAttribute("content", "test-client"), { once: true }));
  await context.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({ contentType: "text/javascript", body: GOOGLE }));
  // The page that answers at once, and comes back.
  await context.route("https://accounts.google.com/o/oauth2/v2/auth?**", (route) => {
    const q = new URL(route.request().url()).searchParams, known = drive.signedIn && q.get("prompt") === "none" && q.get("login_hint") === `${drive.account}@example.com`;
    const answer = new URLSearchParams({ state: q.get("state")!, ...(known ? { access_token: "key", token_type: "Bearer", expires_in: "3600", scope: q.get("scope")! } : { error: "interaction_required" }) });
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(`${q.get("redirect_uri")}#${answer}`)})</script>` });
  });
  await context.route("https://www.googleapis.com/**", async (route) => {
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, authorization", "Access-Control-Allow-Methods": "*", "Access-Control-Expose-Headers": "Location, Range" }, r = route.request();
    if (r.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const answer = await drive.fetch(r.url(), { method: r.method(), headers: await r.allHeaders(), body: r.method() === "PUT" && r.postDataBuffer() ? new Blob([new Uint8Array(r.postDataBuffer()!)]) : r.postData() ?? undefined });
    await route.fulfill({ status: answer.status, headers: { ...cors, "Content-Type": answer.headers.get("Content-Type") ?? "text/plain", ...Object.fromEntries(["Location", "Range"].flatMap((h) => (answer.headers.get(h) ? [[h, answer.headers.get(h)!]] : []))) }, body: Buffer.from(await answer.arrayBuffer()) });
  });
}
const main = (page: Page) => page.locator("button.sync"), mode = (page: Page, value: string) => expect(main(page)).toHaveAttribute("data-sync", value, { timeout: 15_000 });
async function signIn(page: Page, button: string) {
  const [window] = await Promise.all([page.waitForEvent("popup"), page.locator(button).click()]);
  const closed = window.waitForEvent("close");
  await window.getByRole("button", { name: "Continue with Google" }).click();
  await closed;
}
/** Connects again with one click. The window closes by itself. */
async function again(page: Page, button: string) {
  const [window] = await Promise.all([page.waitForEvent("popup"), page.locator(button).click()]);
  const keyed = new Set<string>(); window.on("framenavigated", (f) => { if (f.url().includes("access_token")) keyed.add(new URL(f.url()).pathname); });
  if (!window.isClosed()) await window.waitForEvent("close");
  // The key is never in the address of the editor.
  expect([...keyed].filter((path) => path !== "/signin.html")).toEqual([]);
}
async function connect(page: Page) {
  await main(page).click();
  await signIn(page, "#connect");
  await expect(page.locator("#disconnect")).toBeVisible();
  await page.keyboard.press("Escape");
}
async function tempo(page: Page, value: string) { await page.locator("#tempo").fill(value); await page.keyboard.press("Enter"); }

test("two browsers with one Google Drive", async ({ browser, baseURL }) => {
  const drive = new FakeDrive(), seen: string[] = [], contexts = await Promise.all([1, 2].map(() => browser.newContext({ baseURL, locale: "en-US" }))), [a, b] = await Promise.all(contexts.map(async (c) => { await google(c, drive, seen); return c.newPage(); }));
  const problems: string[] = []; for (const p of [a, b]) p.on("pageerror", (e) => problems.push(e.message));
  await a.goto("./"); await a.locator("#newSong").click(); await expect(a.locator(".welcome")).toHaveCount(0); await tempo(a, "91");
  await expect(a.locator("#saved")).toHaveAttribute("data-saved", "kept");
  // Without sync, the page asks nobody.
  expect(seen).toEqual([]); await mode(a, "off");
  await connect(a); await mode(a, "synced");
  expect(await a.evaluate(() => crossOriginIsolated)).toBe(true);
  await expect(a.locator("[data-song] .state")).toHaveAttribute("data-sync", "synced");
  expect(drive.of("song").length).toBe(1);

  await b.goto("./"); await expect(b.locator(".welcome")).toBeVisible();
  // The welcome screen signs in at once, and then tells the state.
  await signIn(b, "#welcomeSync"); await mode(b, "synced"); await expect(b.locator("#welcomeSync")).toContainText("Google Drive: Synced");
  await b.locator("#welcomeSync").click(); await expect(b.locator("#disconnect")).toBeVisible(); await b.keyboard.press("Escape");
  await b.locator(".card", { hasText: "Untitled" }).click();
  await expect(b.locator("#tempo")).toHaveValue("91");
  // An open song follows the other browser.
  await tempo(b, "92"); await expect.poll(() => drive.text(drive.of("song")[0])).toContain("tempo: 92");
  await main(a).click(); await a.locator("#syncNow").click(); await a.keyboard.press("Escape");
  await expect(a.locator("#tempo")).toHaveValue("92");

  // Without the network, changes wait here. Afterwards both texts are there.
  await contexts[0].setOffline(true); await mode(a, "offline"); await tempo(a, "93");
  await expect(main(a)).toContainText("Not sent: 1"); await expect(a.locator("[data-song] .state")).toHaveAttribute("data-sync", "offline");
  await tempo(b, "94"); await expect.poll(() => drive.text(drive.of("song")[0])).toContain("tempo: 94");
  await contexts[0].setOffline(false);
  await expect(a.locator("[data-song]")).toHaveCount(2); await mode(a, "synced");
  await expect(a.locator("#tempo")).toHaveValue("93");
  expect(drive.of("song").map((f) => /tempo: \d+/.exec(drive.text(f))![0]).sort()).toEqual(["tempo: 93", "tempo: 94"]);

  // The key is nowhere but in memory. The script of Google is only in the window that signs in.
  const kept = await a.evaluate(async () => { const db = await new Promise<IDBDatabase>((r) => { const q = indexedDB.open("soraoto"); q.onsuccess = () => r(q.result); }), all: unknown[] = []; for (const n of db.objectStoreNames) all.push(await new Promise((r) => { const q = db.transaction(n).objectStore(n).getAll(); q.onsuccess = () => r(q.result); })); return JSON.stringify([all, { ...localStorage }, { ...sessionStorage }, document.cookie]); });
  expect(kept).not.toContain("access_token"); expect(kept).not.toMatch(/"token"|"key"/);
  expect([...new Set(seen.filter((s) => s.includes("accounts.google.com")))]).toEqual(["/signin.html https://accounts.google.com/gsi/client"]);
  expect([...new Set(seen.map((s) => new URL(s.split(" ")[1]).origin))].sort()).toEqual(["https://accounts.google.com", "https://www.googleapis.com"]);
  expect(problems).toEqual([]);
  await Promise.all(contexts.map((c) => c.close()));
});

test("the folder of the user in Plugins goes to another browser, and the plugins of the player do not", async ({ browser, baseURL }, { project }) => {
  test.skip(project.name === "sync-webkit", "the WebKit of Playwright does not show the content of a Blob that the page sends");
  const drive = new FakeDrive(), contexts = await Promise.all([1, 2].map(() => browser.newContext({ baseURL, locale: "en-US" }))), [a, b] = await Promise.all(contexts.map(async (c) => { await google(c, drive, []); return c.newPage(); })), sketch = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url));
  const on = async (p: Page) => { await main(p).click(); await p.getByRole("switch", { name: /Plugins and files/ }).or(p.getByLabel(/Plugins and files/)).first().click(); await p.keyboard.press("Escape"); };
  await a.goto("./"); await a.locator("#newSong").click(); await a.locator("[data-shows=plugins]").click(); await expect(a.locator("[data-folder=standard] [data-plugin-id]")).not.toHaveCount(0, { timeout: 20_000 });
  const [chooser] = await Promise.all([a.waitForEvent("filechooser"), a.locator("#addPlugin").click()]); await chooser.setFiles({ name: "s.wasm", mimeType: "application/wasm", buffer: sketch }); await expect(a.locator("[data-folder=user] .plug")).toHaveCount(1);
  await connect(a); await mode(a, "synced"); expect(drive.of("plugin").length).toBe(0); await on(a); await expect.poll(() => drive.of("body").length, { timeout: 15_000 }).toBe(1);
  await expect(a.locator("[data-folder=user]")).toContainText("Backed up to Google Drive"); await expect.poll(() => drive.of("plugin").length, { timeout: 15_000 }).toBe(1); expect(drive.of("body")[0].body!.size).toBe(sketch.length);
  await b.goto("./"); await b.locator("#newSong").click(); await connect(b); await on(b); await b.locator("[data-shows=plugins]").click(); const plug = b.locator("[data-folder=user] .plug"); await expect(plug).toHaveCount(1, { timeout: 15_000 }); await expect(plug).toContainText("Sketch");
  await Promise.all(contexts.map((c) => c.close()));
});

test("the key ends, another tab has one, and disconnecting", async ({ page, context }) => {
  const drive = new FakeDrive(), seen: string[] = [];
  await google(context, drive, seen);
  await page.goto("./"); await page.locator("#newSong").click(); await expect(page.locator(".welcome")).toHaveCount(0); await connect(page); await mode(page, "synced");
  const other = await context.newPage(); await other.goto("./"); await mode(other, "synced");
  drive.keys.clear(); await tempo(page, "91"); await mode(page, "again");
  await expect(main(page)).toContainText("Not sent: 1");
  const bar = page.locator("#driveState"); await expect(bar).toHaveText("Google Drive: Connect again");
  // The banner says so on every screen, over the top of it, and the row of a phone does not.
  const banner = page.locator("#syncBanner"), button = banner.getByRole("button", { name: "Connect again" });
  for (const [width, height] of [[1280, 800], [820, 1000], [844, 390], [390, 844]]) { await page.setViewportSize({ width, height }); await expect(button).toBeInViewport({ ratio: 1 }); const [b, top, main] = await Promise.all(["#syncBanner", ".top", "main"].map(async (s) => (await page.locator(s).boundingBox())!)); expect(b.y).toBeGreaterThanOrEqual(top.y + top.height); expect(main.x + main.width).toBe(width); }
  await expect(page.locator(".bottom")).toHaveClass(/quiet/); await page.setViewportSize({ width: 1280, height: 800 }); await page.getByRole("button", { name: "Show the list" }).click();
  drive.keys.add("key"); await again(page, "#syncBanner .does button"); await mode(page, "synced"); await mode(other, "synced");
  expect(seen.filter((s) => s.includes("gsi/client")).length).toBe(1); expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/access_token|soraotoDSL\.window/);
  // Google has to ask the user, so the window stays and signs in as at the first time.
  drive.signedIn = false; drive.keys.clear(); await tempo(page, "92"); await mode(page, "again"); drive.keys.add("key"); await signIn(page, "#driveState"); await mode(page, "synced"); drive.signedIn = true; await expect(banner).toHaveCount(0); await expect(bar).toHaveText("Google Drive: Synced");
  expect(drive.text(drive.of("song")[0])).toContain("tempo: 92");
  await main(page).click(); await page.locator("#disconnect").click(); await mode(page, "off"); await mode(other, "off"); await expect(bar).toHaveText("Google Drive: Not connected");
  await page.waitForTimeout(300); seen.length = 0; await page.keyboard.press("Escape"); await tempo(page, "95"); await page.waitForTimeout(2500);
  expect(seen).toEqual([]);
  // A narrow screen has room for the state alone.
  await page.setViewportSize({ width: 700, height: 700 }); await expect(bar).toBeVisible(); await expect(bar.locator(".wide")).toBeHidden();
  expect(await page.evaluate(() => document.querySelector(".bottom")!.scrollWidth <= innerWidth)).toBe(true);
});

test("the next start connects by itself", async ({ context }) => {
  const drive = new FakeDrive(), seen: string[] = [], asked = () => seen.filter((s) => s.includes("/o/oauth2/")).length;
  await google(context, drive, seen);
  const open = async () => { const p = await context.newPage(); await p.goto("./"); await expect(p.locator("#welcomeSync")).toBeVisible({ timeout: 15_000 }); return p; }, state = (p: Page, value: string) => expect(p.locator("#welcomeSync")).toHaveAttribute("data-sync", value, { timeout: 15_000 });
  // A page that is only closed may live a little longer, and give its key to the next one.
  const leave = async (p: Page) => { await p.goto("about:blank"); await p.close(); };
  let page = await open(); await signIn(page, "#welcomeSync"); await state(page, "synced"); expect(asked()).toBe(0);
  // A second tab gets the key from the first.
  const other = await open(); await state(other, "synced"); expect(asked()).toBe(0);
  await leave(other); await leave(page);
  page = await open(); await state(page, "synced"); expect(asked()).toBe(1);
  expect(await page.evaluate(() => [location.hash, crossOriginIsolated, JSON.stringify({ ...sessionStorage })])).toEqual(["", true, "{}"]);
  // Without Google, the page opens as always.
  await leave(page); await context.route("https://www.googleapis.com/**", (route) => route.abort());
  page = await open(); await state(page, "again"); expect(asked()).toBe(1);
  await context.unroute("https://www.googleapis.com/**"); await google(context, drive, []);
  // Google wants to ask the user. The page does not go there again and again.
  drive.signedIn = false; await leave(page); page = await open(); await state(page, "again"); expect(asked()).toBe(2);
  await page.reload(); await state(page, "again"); expect(asked()).toBe(2);
  // After disconnecting, nobody is asked.
  drive.signedIn = true; await again(page, "#welcomeSync"); await state(page, "synced"); expect(asked()).toBe(3); await page.locator("#welcomeSync").click(); await page.locator("#disconnect").click(); await state(page, "off");
  await leave(page); page = await open(); await state(page, "off"); expect(asked()).toBe(3);
});

test("the app on the Home Screen of an iPhone signs in on the same screen", async ({ context }) => {
  const drive = new FakeDrive(), seen: string[] = [];
  // A page that comes back may see an old `sessionStorage`, so signing in must not need it.
  await context.addInitScript(() => { sessionStorage.clear(); Object.defineProperty(navigator, "standalone", { value: true }); Object.defineProperty(navigator, "maxTouchPoints", { value: 5 }); });
  await google(context, drive, seen);
  // Google asks the user, who answers as the test says.
  let answer: Record<string, string> = {}; const asked: URLSearchParams[] = [];
  await context.route("https://accounts.google.com/o/oauth2/v2/auth?**", (route) => {
    const q = new URL(route.request().url()).searchParams; asked.push(q);
    return route.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(`${q.get("redirect_uri")}#${new URLSearchParams({ state: q.get("state")!, ...answer })}`)})</script>` });
  });
  const page = await context.newPage(), go = page.getByRole("button", { name: "Continue with Google" }), scope = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive.appdata";
  await page.goto("./"); await page.locator("#welcomeSync").click();
  // The user can go back without an answer.
  await page.getByRole("button", { name: "Cancel" }).click(); await expect(page.locator("#welcomeSync")).toHaveAttribute("data-sync", "off"); expect(asked.length).toBe(0);
  await page.locator("#newSong").click(); await expect(page.locator(".welcome")).toHaveCount(0); await tempo(page, "91");
  await main(page).click(); await page.locator("#connect").click();
  // Refused, then with one permission only. The page says why, and nothing connects.
  answer = { error: "access_denied" }; await go.click(); await expect(page.getByText("Not connected. Try again.")).toBeVisible();
  answer = { access_token: "key", expires_in: "3600", scope: scope.split(" ")[0] }; await go.click(); await expect(page.getByText("A permission is missing.")).toBeVisible();
  expect(page.url()).not.toContain("access_token");
  // An answer to a question that nobody asked is no key.
  answer = { access_token: "key", expires_in: "3600", scope, state: "other" }; await go.click(); await expect(page.locator("#tempo")).toHaveValue("91"); await mode(page, "off");
  await main(page).click(); await page.locator("#connect").click();
  answer = { access_token: "key", expires_in: "3600", scope }; await go.click(); await mode(page, "synced");
  await expect(page.locator(".welcome")).toHaveCount(0); await expect(page.locator("#tempo")).toHaveValue("91");
  expect(asked.every((q) => !q.has("prompt"))).toBe(true); expect(context.pages().length).toBe(1);
  // The key ends. One tap comes back with a new one.
  const count = asked.length; drive.keys.clear(); await tempo(page, "92"); await mode(page, "again"); drive.keys.add("key");
  await page.locator("#driveState").click(); await mode(page, "synced"); await expect(page.locator("#tempo")).toHaveValue("92");
  expect(asked.length).toBe(count + 1); expect([asked.at(-1)!.get("prompt"), asked.at(-1)!.get("login_hint")]).toEqual(["none", "person-1@example.com"]);
  // Google has to ask the user: the page that signs in shows no error, and does not leave by itself.
  drive.keys.clear(); await tempo(page, "93"); await mode(page, "again"); drive.keys.add("key"); answer = { error: "interaction_required" };
  await page.locator("#driveState").click(); await expect(go).toBeEnabled(); await expect(page.locator("#state")).toHaveText(""); expect(asked.length).toBe(count + 2);
  answer = { access_token: "key", expires_in: "3600", scope }; await go.click(); await mode(page, "synced"); await expect(page.locator("#tempo")).toHaveValue("93");
  expect(await page.evaluate(() => [location.hash, crossOriginIsolated, Object.keys(localStorage).filter((k) => /signin|back/.test(k)), JSON.stringify({ ...sessionStorage })])).toEqual(["", true, [], "{}"]);
  expect(seen.some((s) => s.includes("gsi/client"))).toBe(false);
});

test("a page without an id at Google says so", async ({ page }) => {
  await page.goto("./"); await expect(page.locator("#newSong")).toBeVisible(); await expect(page.locator("#welcomeSync")).toHaveCount(0);
  await page.locator("#newSong").click(); await expect(page.locator("#driveState")).toHaveCount(0); await main(page).click();
  await expect(page.getByText("not set up for Google Drive")).toBeVisible();
  await expect(page.locator("#connect")).toHaveCount(0);
});
