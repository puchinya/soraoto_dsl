// Plays songs in a real browser through WebDriver, and edits one while it plays.
// It checks that they sound and that nothing fails, but not whether the computer is fast enough.
// node scripts/browser-check.mjs chrome | firefox | safari | ios
// The built page must exist (npm run build). The browser is heard if the computer has an audio output.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const folder = (variable, name) => (process.env[variable] ? path.join(process.env[variable], name) : name);
const BROWSERS = {
  chrome: [folder("CHROMEWEBDRIVER", "chromedriver"), ["--port=4444"], { browserName: "chrome", "goog:chromeOptions": { args: ["--headless=new", "--no-sandbox"] } }],
  firefox: [folder("GECKOWEBDRIVER", "geckodriver"), ["--port", "4444"], { browserName: "firefox", "moz:firefoxOptions": { args: ["-headless"] } }],
  safari: ["safaridriver", ["-p", "4444"], { browserName: "safari" }],
  ios: ["safaridriver", ["-p", "4444"], { browserName: "safari", platformName: "iOS", "safari:useSimulator": true }],
};
const SONGS = ["jazz-blue-lantern", "techno-neon-relay", "anime-starforge-opening", "chopin-waltz-a-minor-b150"], SECONDS = 15, PORT = 5391;
const name = process.argv[2];
if (!BROWSERS[name]) throw new RangeError(`choose one of ${Object.keys(BROWSERS).join(", ")}`);
const [driver, args, capabilities] = BROWSERS[name];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, f, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; ; await sleep(200)) {
    const found = await f().catch(() => null);
    if (found) return found;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
  }
}
const children = [spawn(process.execPath, [path.join(root, "scripts/server.mjs"), "preview"], { env: { ...process.env, PORT }, stdio: "inherit" }), spawn(driver, args, { stdio: "inherit" })];
let session;
async function command(method, url, body) {
  const r = await fetch(`http://localhost:4444${session ? `/session/${session}` : ""}${url}`, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) }), { value } = await r.json();
  if (!r.ok) throw new Error(`${value.error}: ${value.message}`);
  return value;
}
const run = (script, ...values) => command("POST", "/execute/sync", { script, args: values });
/** A click of the driver, which counts as a gesture of the user. */
async function click(selector) {
  const element = Object.values(await command("POST", "/element", { using: "css selector", value: selector }))[0];
  await command("POST", `/element/${element}/click`, {});
}
const text = (id) => run("return document.getElementById(arguments[0]).textContent", id);

const lines = [];
let failed = false;
try {
  await until("the driver", () => fetch("http://localhost:4444/status").then((r) => r.ok));
  await until("the page", () => fetch(`http://localhost:${PORT}/`).then((r) => r.ok));
  const made = await until("the browser", () => command("POST", "/session", { capabilities: { alwaysMatch: capabilities } }).catch((e) => { console.log(e.message); return null; }), 300);
  session = made.sessionId;
  const label = `${name} ${made.capabilities.browserVersion} on ${made.capabilities.platformName}`;
  await command("POST", "/url", { url: `http://localhost:${PORT}/` });
  await until("the list of songs", () => run("return document.getElementById('sampleSelect').options.length > 5"));
  for (const id of SONGS) {
    await run("document.getElementById('sampleSelect').value = arguments[0]; document.getElementById('loadSampleBtn').click()", id);
    await until(`${id} loaded`, async () => /ready to play/.test(await text("status")));
    await click("#playBtn");
    await until(`${id} plays`, async () => {
      const [state, status] = [await text("transportState"), await text("status")];
      if (state === "Stopped" && /fail|error|blocked/i.test(status)) { console.log(status); }
      return state === "Playing";
    });
    const heard = () => run("return [...document.querySelectorAll('.meter-readout')].some((m) => m.textContent !== '−∞')");
    await until(`${id} sounds`, heard, 20);
    await sleep(SECONDS * 1000);
    // The first song is edited while it plays.
    if (id === SONGS[0]) {
      await run("const e = document.getElementById('editor'); e.value = e.value.replace('tempo: 124bpm', 'tempo: 100bpm'); e.dispatchEvent(new Event('input'))");
      await until("the edit is applied", async () => /edit applied/.test(await text("status")), 20);
      await sleep(3000);
    }
    await until(`${id} still sounds`, heard, 5);
    const log = (await text("debugLog")).split("\n").flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    const start = log.findLastIndex((l) => l.event === "play.start"), after = log.slice(start);
    const faults = after.filter((l) => l.event === "plugin.fault" || l.event === "edit.failed").length;
    const pass = !faults && (await text("transportState")) === "Playing";
    if (!pass) failed = true;
    lines.push(`| ${label} | ${id} | ${pass ? "plays" : `${faults} faults`} |`);
    await click("#stopBtn");
    await until(`${id} stops`, async () => (await text("transportState")) === "Stopped");
  }
} catch (e) {
  failed = true;
  lines.push(`| ${name} | | ${e.message} |`);
  if (session) console.log(await run("return [document.getElementById('status').textContent, document.getElementById('errors').textContent, document.getElementById('debugLog').textContent.slice(-2000)].join('\\n')").catch(String));
} finally {
  if (session) await command("DELETE", "").catch(() => {});
  children.forEach((c) => c.kill());
}
const table = ["| Browser | Song | Result |", "|---|---|---|", ...lines, ""].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, table);
process.exitCode = failed ? 1 : 0;
