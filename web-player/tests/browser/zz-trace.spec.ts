import { test } from "@playwright/test";
test.use({ actionTimeout: 10_000 });
test("fresh", async ({ browser, baseURL }, info) => {
  test.setTimeout(170_000); const slow = 1, end = Date.now() + 100_000; let n = 0, bad = 0;
  while (Date.now() < end && !bad) { const context = await browser.newContext({ baseURL, locale: "en-US" });
  await context.addInitScript(() => { Object.defineProperty(navigator, "standalone", { value: true }); Object.defineProperty(navigator, "maxTouchPoints", { value: 5 });
    const g = Storage.prototype.getItem, s = Storage.prototype.setItem;
    Storage.prototype.getItem = function (k) { const v = g.call(this, k); if (this === sessionStorage && k.startsWith("soraoto-")) console.log("T get", k, v, "all", JSON.stringify({ ...sessionStorage })); return v; };
    Storage.prototype.setItem = function (k, v) { if (this === sessionStorage) console.log("T set", k, v); return s.call(this, k, v); };
    console.log("T doc", location.pathname, location.hash.slice(0, 60), crossOriginIsolated); });
  await context.route(/^http:\/\/localhost:\d+\/(signin\.html)?$/, async (route) => { const response = await route.fetch(), body = await response.text(); await route.fulfill({ response, body: body.replace(/(name="google-client-id" content=")"/, '$1test-client"') }); });
  await context.addInitScript(() => document.addEventListener("readystatechange", () => document.querySelector('meta[name="google-client-id"]')?.setAttribute("content", "test-client"), { once: true }));
  await context.route("https://www.googleapis.com/**", (r) => r.fulfill({ json: {}, headers: { "access-control-allow-origin": "*" } }));
  await context.route("https://accounts.google.com/**", (r) => { const q = new URL(r.request().url()).searchParams; return r.fulfill({ contentType: "text/html", body: `<script>location.replace(${JSON.stringify(`${q.get("redirect_uri")}#state=${q.get("state")}&error=access_denied`)})</script>` }); });
  const page = await context.newPage(), log: string[] = []; let t = Date.now();
  page.on("console", (m) => log.push(`${Date.now() - t} ${m.text()}`)); page.on("pageerror", (e) => log.push(`${Date.now() - t} ERR ${e}`));
  if (slow > 1) await (await context.newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slow });
  const wait = Math.random() * 1500; n++;
  await page.goto("./"); await page.locator("#welcomeSync").click(); await page.getByRole("button", { name: "Cancel" }).click();
  await page.locator("#newSong").click(); await page.locator("#tempo").fill("91"); await page.keyboard.press("Enter"); await page.locator("button.sync").click(); await page.locator("#connect").click();
  if (n % 2) await page.waitForTimeout(wait);
  log.length = 0; t = Date.now();
  await page.getByRole("button", { name: "Continue with Google" }).click();
  try { await page.getByText("Not connected. Try again.").waitFor({ timeout: 15_000 }); }
  catch { bad++; console.log("BAD slow", slow, "wait", n % 2 ? wait : 0, page.url(), "\n" + log.join("\n"), "\n", (await page.locator("body").innerText()).slice(0, 300)); }
  const base = Number(log.find((l) => l.includes("T doc / #state"))?.split(" ")[0]); 
  console.log("cycle", n, "click>app", base, "app>read", Number(log.filter((l) => l.includes("T get soraoto-signin")).at(-1)?.split(" ")[0]) - base, "bad", bad);
  await context.close(); }
  console.log("slow", slow, "n", n, "bad", bad);
});
