// Google Drive in the real page. The tests answer in the place of Google.
import { readFileSync } from "node:fs";
import { type BrowserContext, type Page, expect, test } from "@playwright/test";
import { FakeDrive } from "../drive-fake.ts";
import { downloaded, exportButton, openExport } from "./export.ts";
import { showSource } from "./start.ts";

test.use({ actionTimeout: 8000 });
// A test may end while the page, or its Service Worker, still asks for something.
test.afterEach(({ context }) => context.unrouteAll({ behavior: "ignoreErrors" }));

const GOOGLE = `globalThis.google = { accounts: { oauth2: { initTokenClient: (o) => ({ requestAccessToken: () => setTimeout(() => o.callback({ access_token: "key", expires_in: globalThis.SECONDS ?? 3600, scope: o.scope }), 50) }), hasGrantedAllScopes: () => true } } };`;
async function google(context: BrowserContext, drive: FakeDrive, seen: string[], client = "test-client", key = "", folder = "") {
  context.on("request", (r) => { const u = new URL(r.url()); if (u.hostname !== "localhost" && u.protocol.startsWith("http")) seen.push(`${r.isNavigationRequest() ? "" : new URL(r.frame().url()).pathname} ${u.origin}${u.pathname}`); });
  await context.route(/^http:\/\/localhost:\d+\/((signin|pick)\.html)?$/, async (route) => { const response = await route.fetch(), body = await response.text(); await route.fulfill({ response, body: body.replace(/(name="google-client-id" content=")"/, `$1${client}"`).replace(/(name="google-api-key" content=")"/, `$1${key}"`).replace(/(name="google-drive-folder" content=")[^"]*"/, `$1${folder}"`) }); });
  // Also in the page: the Service Worker may answer in the place of the server.
  await context.addInitScript(([client, key, folder]) => document.addEventListener("readystatechange", () => { document.querySelector('meta[name="google-client-id"]')?.setAttribute("content", client); document.querySelector('meta[name="google-api-key"]')?.setAttribute("content", key); document.querySelector('meta[name="google-drive-folder"]')?.setAttribute("content", folder); }, { once: true }), [client, key, folder]);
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
  if (!window.isClosed()) await window.waitForEvent("close");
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
  await a.goto("./"); await a.locator("#newSong").click(); await showSource(a); await expect(a.locator(".welcome")).toHaveCount(0); await tempo(a, "91");
  await expect(a.locator("#saved")).toHaveAttribute("data-saved", "kept");
  // Without sync, the page asks nobody.
  expect(seen).toEqual([]); await mode(a, "off");
  await connect(a); await mode(a, "synced");
  expect(await a.evaluate(() => crossOriginIsolated)).toBe(true);
  await expect(a.locator("[data-song] .state")).toHaveAttribute("data-sync", "synced");
  expect(drive.of("song").length).toBe(1);

  await b.goto("./"); await expect(b.locator(".welcome")).toBeVisible();
  // The welcome screen signs in at once, and then tells the state.
  await expect(b.locator("#advice")).toContainText("We recommend connecting Google Drive"); await expect(b.locator("#advice")).not.toContainText("Safari");
  await signIn(b, "#welcomeSync"); await mode(b, "synced"); await expect(b.locator("#advice")).toHaveCount(0); await expect(b.locator("#welcomeSync")).toContainText("Google Drive: Synced");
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
  await a.goto("./"); await a.locator("#newSong").click(); await showSource(a); await a.locator("[data-shows=plugins]").click(); await expect(a.locator("[data-folder=standard] [data-plugin-id]")).not.toHaveCount(0, { timeout: 20_000 });
  const [chooser] = await Promise.all([a.waitForEvent("filechooser"), a.locator("#addPlugin").click()]); await chooser.setFiles({ name: "s.wasm", mimeType: "application/wasm", buffer: sketch }); await expect(a.locator("[data-folder=user] .plug")).toHaveCount(1);
  await connect(a); await mode(a, "synced"); expect(drive.of("plugin").length).toBe(0); await on(a); await expect.poll(() => drive.of("body").length, { timeout: 15_000 }).toBe(1);
  await expect(a.locator("[data-folder=user]")).toContainText("Backed up to Google Drive"); await expect.poll(() => drive.of("plugin").length, { timeout: 15_000 }).toBe(1); expect(drive.of("body")[0].body!.size).toBe(sketch.length);
  await b.goto("./"); await b.locator("#newSong").click(); await showSource(b); await connect(b); await on(b); await b.locator("[data-shows=plugins]").click(); const plug = b.locator("[data-folder=user] .plug"); await expect(plug).toHaveCount(1, { timeout: 15_000 }); await expect(plug).toContainText("Sketch");
  await Promise.all(contexts.map((c) => c.close()));
});

test("the key ends, another tab has one, and disconnecting", async ({ page, context }) => {
  const drive = new FakeDrive(), seen: string[] = [];
  await google(context, drive, seen);
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0); await connect(page); await mode(page, "synced");
  const other = await context.newPage(); await other.goto("./"); await mode(other, "synced");
  drive.keys.clear(); await tempo(page, "91"); await mode(page, "again");
  await expect(main(page)).toContainText("Not sent: 1");
  const bar = page.locator("#driveState"); await expect(bar).toHaveText("Google Drive: Connect again");
  // The banner says so on every screen, over the top of it, and the row of a phone does not.
  const banner = page.locator("#syncBanner"), button = banner.getByRole("button", { name: "Connect again" });
  for (const [width, height] of [[1280, 800], [820, 1000], [844, 390], [390, 844]]) { await page.setViewportSize({ width, height }); await expect(button).toBeInViewport({ ratio: 1 }); const [b, top, main] = await Promise.all(["#syncBanner", ".top", "main"].map(async (s) => (await page.locator(s).boundingBox())!)); expect(b.y).toBeGreaterThanOrEqual(top.y + top.height); expect(main.x + main.width).toBe(width); }
  await expect(page.locator(".bottom")).toHaveClass(/quiet/); await page.setViewportSize({ width: 1280, height: 800 });
  drive.keys.add("key"); await again(page, "#syncBanner .does button"); await mode(page, "synced"); await mode(other, "synced");
  expect(seen.filter((s) => s.includes("gsi/client")).length).toBe(1); expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toMatch(/access_token|Soraoto DSL\.window/);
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
  await expect(page.locator("#advice")).toHaveCount(0); drive.signedIn = true; await again(page, "#welcomeSync"); await state(page, "synced"); expect(asked()).toBe(3); await page.locator("#welcomeSync").click(); await page.locator("#disconnect").click(); await state(page, "off");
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
  await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0); await tempo(page, "91");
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

/** The page of Google that shows the files: a button for each, and what it was asked for. */
const PICKER = (files: { id: string; name: string }[]) => `{
  const asked = { views: [] }, files = ${JSON.stringify(files)};
  const view = () => { const on = {}, me = new Proxy({}, { get: (_, name) => name === "on" ? on : (v) => { on[name] = v; return me; } }); return me; };
  class Builder { constructor() { const me = new Proxy({}, { get: (_, name) => name === "addView" ? (v) => { asked.views.push(v.on); return me; } : name === "build" ? () => ({ setVisible() {
    globalThis.ASKED = asked; const chosen = new Set();
    for (const f of files) { const b = document.createElement("button"); b.textContent = f.name; b.onclick = () => chosen.add(f.id); document.body.append(b); }
    for (const [name, action] of [["Select", "picked"], ["Cancel", "cancel"]]) { const b = document.createElement("button"); b.textContent = name; b.onclick = () => asked.setCallback({ action, docs: [...chosen].map((id) => ({ id })) }); document.body.append(b); }
  } }) : (v, w) => { asked[name] = w === undefined ? v : [v, w]; return me; } }); return me; } }
  globalThis.google = { picker: { PickerBuilder: Builder, DocsView: function () { return view(); }, ViewId: { DOCS: "all" }, DocsViewMode: { LIST: "list" }, Feature: { MULTISELECT_ENABLED: "many" }, Action: { PICKED: "picked", CANCEL: "cancel", ERROR: "error" } } };
  globalThis.gapi = { load: (_, o) => o.callback() };
}`;
async function withPicker(context: BrowserContext, drive: FakeDrive, seen: string[] = []) {
  await google(context, drive, seen, "4242-test.apps.googleusercontent.com", "site-key");
  await context.route("https://apis.google.com/js/api.js", (route) => route.fulfill({ contentType: "text/javascript", body: PICKER([...drive.files.values()].filter((f) => !f.parents.includes("appDataFolder")).map(({ id, name }) => ({ id, name }))) }));
  await context.route("https://drive.google.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Drive</h1>" }));
}
/** Chooses files in the window that `click` leads to. Gives what Google was asked for. */
async function choose(page: Page, click: () => Promise<void>, names: string[], before?: (window: Page) => Promise<void>) {
  await click();
  const [window] = await Promise.all([page.waitForEvent("popup"), page.getByRole("menuitem", { name: /(From|from a file in) Google Drive…/ }).click()]);
  await before?.(window);
  for (const name of names) await window.getByRole("button", { name, exact: true }).click();
  const asked = await window.evaluate(() => { const { setCallback: _, ...a } = (globalThis as unknown as { ASKED: Record<string, unknown> }).ASKED; return a; }) as { views: Record<string, unknown>[]; enableFeature?: string; setOAuthToken: string; setDeveloperKey: string; setAppId: string };
  const closed = window.waitForEvent("close");
  await window.getByRole("button", { name: "Select", exact: true }).click();
  await closed;
  return asked;
}
const wav = () => { const b = Buffer.alloc(44 + 9600); b.write("RIFF", 0); b.writeUInt32LE(36 + 9600, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(48000, 24); b.writeUInt32LE(96000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(9600, 40); for (let i = 0; i < 4800; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 9)), 44 + 2 * i); return b; };

test("the folders of Google Drive open in the browser", async ({ page, context }) => {
  const drive = new FakeDrive(); await withPicker(context, drive);
  const opened = async (click: () => Promise<void>) => { const [p] = await Promise.all([context.waitForEvent("page"), click()]); await p.waitForLoadState(); const url = p.url(); await p.close(); return url; };
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0);
  const heading = page.locator(".explorer h3").first().getByRole("button"), item = page.getByRole("menuitem", { name: "Open the Google Drive folder" }), more = page.locator("[data-song] .sm").last(), show = page.getByRole("menuitem", { name: "Show in Google Drive" });
  await heading.click(); await expect(item).toBeDisabled(); await page.keyboard.press("Escape");
  await more.click(); await expect(show).toBeDisabled(); await page.keyboard.press("Escape");
  await connect(page); await expect.poll(() => drive.of("song").length).toBe(1); await mode(page, "synced");
  const url = `https://drive.google.com/drive/folders/${drive.of("folder")[0].id}`;
  await heading.click(); expect(await opened(() => item.click())).toBe(url);
  await more.click(); expect(await opened(() => show.click())).toBe(url);
  await main(page).click(); expect(await opened(() => page.locator("#openFolder").click())).toBe(url);
  await page.locator("#disconnect").click(); await expect(page.locator("#openFolder")).toBeDisabled();
});

test("the folder in Google Drive has the name that the build gives", async ({ page, context }) => {
  const drive = new FakeDrive(); await google(context, drive, [], "test-client", "", "Soraoto-dev");
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await expect(page.locator(".welcome")).toHaveCount(0);
  await connect(page); await expect.poll(() => drive.of("song").length).toBe(1); await mode(page, "synced");
  expect(drive.path(drive.of("song")[0])).toMatch(/^Soraoto-dev\//);
  await main(page).click(); const settings = page.locator("dialog.settings");
  await expect(settings).toContainText("go to the folder “Soraoto-dev” in My Drive"); await expect(settings).toContainText("The folder “Soraoto-dev”"); await expect(settings).not.toContainText("“Soraoto”");
  await page.keyboard.press("Escape");
  const box = await openExport(page); await expect(box.getByLabel("Save to")).toContainText("“Exports” in “Soraoto-dev”"); await box.getByLabel("Save to").selectOption("drive"); await exportButton(page).click();
  await expect(page.locator("#status")).toContainText("“Soraoto-dev/Exports”", { timeout: 30_000 }); expect(drive.path(drive.of("export")[0])).toMatch(/^Soraoto-dev\/Exports\//);
});
test("files come from Google Drive: not connected, connected, and after the key ended", async ({ page, context }) => {
  const drive = new FakeDrive(), seen: string[] = [], problems: string[] = []; page.on("pageerror", (e) => problems.push(e.message));
  drive.bring("Picked.soraoto", new Blob(['title: "Picked"\ntempo: 77\ntrack A { sound: SoraotoSynth.ep_keys }\nsection X 1 { A { c4:4 | } }'])); drive.bring("notes.pdf", new Blob(["x"])); drive.bring("sketch.wasm", new Blob([readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url))])); drive.bring("tone.wav", new Blob([wav()]));
  await withPicker(context, drive, seen);
  await page.goto("./");
  // It signs in first, and goes on to the files in the same window. The wrong file is named, and the other one comes.
  const asked = await choose(page, () => page.locator(".starts button").nth(1).click(), ["notes.pdf", "Picked.soraoto"], (w) => w.getByRole("button", { name: "Continue with Google" }).click());
  expect(asked).toMatchObject({ setAppId: "4242", setOAuthToken: "key", setDeveloperKey: "site-key", setLocale: "en", enableFeature: "many", views: [{ setOwnedByMe: true }, { setOwnedByMe: false }] });
  await expect(page.locator("#tempo")).toHaveValue("77"); await expect(page.locator("#refused")).toContainText("notes.pdf cannot be used here. What can: .soraoto .txt"); await page.locator("#refused button").click(); await expect(page.locator("#refused")).toHaveCount(0);
  await mode(page, "synced"); expect(drive.of("song").length).toBe(1);
  // The song of the sync opens instead of coming twice.
  await page.locator(".explorer .line").first().click(); await expect(page.locator("[data-song]")).toHaveCount(2); await expect(page.locator("#tempo")).not.toHaveValue("77"); await mode(page, "synced");
  await context.unroute("https://apis.google.com/js/api.js"); await context.route("https://apis.google.com/js/api.js", (route) => route.fulfill({ contentType: "text/javascript", body: PICKER(drive.of("song").map((f) => ({ id: f.id, name: `own ${f.name}` })).concat([...drive.files.values()].filter((f) => f.id.startsWith("p")))) }));
  await choose(page, () => page.locator(".explorer .line").nth(1).click(), ["own Picked.soraoto"]);
  await expect(page.locator("#tempo")).toHaveValue("77"); await expect(page.locator("[data-song]")).toHaveCount(2); await expect(page.locator("#status")).toContainText("synced already");
  // Closing the window without a choice changes nothing. The window can be gone before the click is over; what counts is that it closes.
  await page.locator(".explorer .line").nth(1).click(); const [window] = await Promise.all([page.waitForEvent("popup"), page.getByRole("menuitem", { name: "From Google Drive…" }).click()]); await Promise.all([window.waitForEvent("close"), window.getByRole("button", { name: "Cancel" }).click().catch((e: Error) => { if (!/has been closed/.test(e.message)) throw e; })]);
  // The key ended: the window gets another one by itself.
  drive.keys.clear(); await tempo(page, "78"); await mode(page, "again"); drive.keys.add("key");
  await page.locator("[data-shows=plugins]").click();
  await choose(page, () => page.locator("#addPlugin").click(), ["sketch.wasm"]); const plug = page.locator("[data-folder=user] .plug"); await expect(plug).toContainText("Sketch"); await mode(page, "synced");
  const one = await choose(page, () => plug.getByRole("button", { name: /^Menu of/ }).first().click(), ["sketch.wasm"]); expect(one.enableFeature).toBeUndefined(); await expect(page.locator("#status")).toContainText(/Sketch/);
  // Keys are nowhere but in memory, and the page of the editor loads nothing of Google.
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href]))).not.toMatch(/access_token|"key"/);
  expect([...new Set(seen.filter((s) => /accounts|apis\.google\.com/.test(s)).filter((s) => !s.startsWith(" ")))].sort()).toEqual(["/pick.html https://apis.google.com/js/api.js", "/signin.html https://accounts.google.com/gsi/client"]);
  expect(problems).toEqual([]);
});

test("audio and the files of plugins come from Google Drive, and exported audio goes there", async ({ page, context }, { project }) => {
  test.skip(project.name === "sync-webkit", "the WebKit of Playwright does not show the content of a Blob that the page sends");
  const drive = new FakeDrive(), sketch = readFileSync(new URL("../../../build/engine/sketch.wasm", import.meta.url));
  // A button of the plugin's own that asks for a file.
  const was = "button { label: @record  run: record() }", own = "button{label:@record run:import(models)}", at = sketch.lastIndexOf(was); expect([at > 0, own.length]).toEqual([true, was.length]); sketch.write(own, at);
  { const name = Buffer.from("ui/main.soraotoui"), head = sketch.lastIndexOf(name, at) - 30, size = sketch.readUInt32LE(head + 22), body = sketch.subarray(head + 30 + name.length, head + 30 + name.length + size); let c = ~0; for (const b of body) { c ^= b; for (let i = 0; i < 8; i++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } sketch.writeUInt32LE(~c >>> 0, head + 14); sketch.writeUInt32LE(~c >>> 0, sketch.indexOf(name, at) - 30); }
  drive.bring("sketch.wasm", new Blob([sketch])); drive.bring("one.bin", new Blob([new Uint8Array(64).fill(200)])); drive.bring("two.bin", new Blob([new Uint8Array(64).fill(210)])); drive.bring("tone.wav", new Blob([wav()])); drive.bring("other.wav", new Blob([wav().fill(1, 400, 900)]));
  await withPicker(context, drive); await page.route("**/sketch.wasm*", (r) => r.fulfill({ body: sketch, contentType: "application/wasm", headers: { "Cross-Origin-Resource-Policy": "same-origin" } }));
  drive.bring("s.soraoto", new Blob(['title: "Sketches"\ntempo: 240\nimport plugin Sketch from "./sketch.wasm"\ntrack Lead { sound: Sketch }\nsection A 1 { Lead { c4:4 | } }\n']));
  await page.goto("./"); await choose(page, () => page.locator(".starts button").nth(1).click(), ["s.soraoto"], (w) => w.getByRole("button", { name: "Continue with Google" }).click());
  await page.locator('[data-clip="A/Lead"]').click(); await page.locator("[data-tab=sound]").click(); await mode(page, "synced");
  const dev = page.locator(".dev", { has: page.getByRole("heading", { name: "Sketch", exact: true }) }), files = dev.locator(".ui-files li");
  // Its own button, and the one of the list.
  await choose(page, () => dev.getByRole("button", { name: "Record", exact: true }).click(), ["one.bin"]); await dev.getByRole("tab", { name: "More" }).click(); await expect(files).toHaveCount(1);
  await choose(page, () => dev.getByRole("button", { name: /^Add a file/ }).click(), ["two.bin"]); await expect(files).toHaveCount(2);
  // A preset.
  await dev.getByRole("button", { name: "Manage presets" }).click(); await page.getByRole("menuitem", { name: "Save as my preset" }).click(); await page.locator("dialog.ask input").fill("Warm"); await page.locator("dialog.ask .go").click(); await expect(dev.locator("select option", { hasText: "Warm" })).toBeAttached();
  await page.locator("[data-shows=plugins]").click(); await page.locator("[data-folder=user] .plug summary").first().click(); const row = page.locator('[data-file="presets/Warm.soraotopreset"]'); await row.getByRole("button").last().click();
  const preset = await downloaded(page, () => page.getByRole("menuitem", { name: /Save/ }).first().click()); await page.locator("[data-shows=project]").click();
  drive.bring("Cold.soraotopreset", new Blob([new Uint8Array(Buffer.from(preset.bytes.toString("latin1").replaceAll("Warm", "Cold"), "latin1"))]));
  await choose(page, async () => { await dev.getByRole("button", { name: "Manage presets" }).click(); await page.getByRole("menuitem", { name: "Import a preset" }).click(); }, ["Cold.soraotopreset"]); await expect(dev.locator("select option", { hasText: "Cold" })).toBeAttached();
  // Audio begins in the folder of the song once there is one.
  await page.locator('[data-clip="A/Lead"]').click({ button: "right" }); const add = () => page.getByRole("menuitem", { name: "Add an audio file" }).click();
  expect((await choose(page, add, ["tone.wav"])).views.length).toBe(2); await expect(page.locator("[data-asset]")).toHaveCount(1); await expect.poll(() => drive.of("audioFolder").length, { timeout: 15_000 }).toBe(1); await mode(page, "synced");
  expect((await choose(page, () => page.locator(".audio-folder .link").click(), ["other.wav"])).views[0]).toMatchObject({ setParent: drive.of("audioFolder")[0].id }); await expect(page.locator("[data-asset]")).toHaveCount(2);
  // Exported audio. Without space there, it comes to this device.
  const box = await openExport(page); await box.getByLabel("Save to").selectOption("drive"); await exportButton(page).click();
  await expect(page.locator("#status")).toContainText("“Soraoto/Exports”", { timeout: 30_000 }); expect(drive.of("export").map((f) => drive.path(f))).toEqual(["Soraoto/Exports/Sketches-Main.wav"]); expect(drive.of("export")[0].body!.size).toBeGreaterThan(40_000);
  drive.before = (_, url) => (url.searchParams.get("uploadType") === "resumable" ? Response.json({ error: { errors: [{ reason: "storageQuotaExceeded" }] } }, { status: 403 }) : undefined);
  await openExport(page); await box.getByLabel("Save to").selectOption("drive"); const local = await downloaded(page, () => exportButton(page).click()); expect(local.name).toBe("Sketches-Main.wav"); expect(local.bytes.length).toBe(drive.of("export")[0].body!.size);
  await expect(page.locator("#banner")).toContainText("could not go to Google Drive");
});

test("the user stops a large file", async ({ page, context }) => {
  const drive = new FakeDrive(); drive.bring("big.wav", new Blob([new Uint8Array(20 << 20)])); await withPicker(context, drive);
  await page.goto("./"); await page.locator("#newSong").click(); await showSource(page); await connect(page); await mode(page, "synced");
  let parts = 0; const go = Promise.withResolvers<void>(); drive.before = async (_, url) => { if (url.searchParams.get("alt") === "media" && parts++ === 1) await go.promise; };
  await choose(page, () => page.locator(".explorer .line").nth(1).click(), ["big.wav"]);
  const bar = page.locator("[data-transfer]"); await expect(bar).toContainText("Getting big.wav · 40%");
  for (const [width, height] of [[390, 844], [1280, 800]]) { await page.setViewportSize({ width, height }); await expect(bar.getByRole("button", { name: "Stop" })).toBeInViewport({ ratio: 1 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); }
  await bar.getByRole("button", { name: "Stop" }).click(); await expect(bar).toHaveCount(0); await expect(page.locator("[data-asset]")).toHaveCount(0); go.resolve();
});

test("the app on the Home Screen of an iPhone takes files from the device only", async ({ page, context }) => {
  await context.addInitScript(() => { Object.defineProperty(navigator, "standalone", { value: true }); Object.defineProperty(navigator, "maxTouchPoints", { value: 5 }); });
  await withPicker(context, new FakeDrive()); await page.goto("./");
  await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
});

test("a page without an id at Google says so", async ({ page }) => {
  await page.goto("./"); await expect(page.locator("#newSong")).toBeVisible(); await expect(page.locator("#welcomeSync")).toHaveCount(0); await expect(page.locator("#advice")).toHaveCount(0);
  await page.locator("#newSong").click(); await showSource(page); await expect(page.locator("#driveState")).toHaveCount(0); await main(page).click();
  await expect(page.getByText("not set up for Google Drive")).toBeVisible();
  await expect(page.locator("#connect")).toHaveCount(0);
});
