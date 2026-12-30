// The sound of the window of an instrument (spec §71.8) on the page, with a stand-in for the sound server. The browser is silent; what would be heard is measured.
import { type Page, type WebSocketRoute, expect, test } from "@playwright/test";
import { decode, encode } from "../../../engine/host/cbor.ts";
import { crcOf, pack } from "../../../engine/ui/archive.ts";

test.use({ serviceWorkers: "block", actionTimeout: 8000 });
const SCREEN = `ui Tone {\n  use plugin\n  size { min_width: 200  width: 400 }\n  column { button { label: "Open its window"  run: open_editor() } }\n}\n`;
const DESCRIPTOR = {
  id: "tone", name: "Test Tone", vendor: "s", version: "0.1.0", license: { license: "MIT", text: "x", notices: [] }, third_party: [], kinds: ["instrument"], process_modes: ["offline", "realtime"], io_modes: ["simple"], parameters: [],
  commands: [{ id: "open_editor", name: "Open", description: "Opens the window.", parameters: [], result: "none", timeout_ms: 5000 }], renderer: { bus_id: 3, parameters: [], control_hz: 100, timeout_ms: 60000 }, event_buses: [{ id: 1, name: "Notes", unit_id: 0, direction: "input", channel_count: 1, channel_unit_overrides: [], dialects: ["soraoto-note-v1"] }],
  audio_buses: [{ id: 2, direction: "output", role: "main", required: true, default_active: true, supported_layouts: [{ kind: "speakers", channels: ["L", "R"] }] }, { id: 3, direction: "input", role: "rendered", required: true, default_active: true, supported_layouts: [{ kind: "speakers", channels: ["L", "R"] }] }],
};
const song = (gain: string) => `title: "Window"\ntempo: 120\nimport plugin Tone from "server:tone"\ntrack Lead { sound: Tone  gain: ${gain} }\ntrack Keys { sound: SuperSynth  gain: -96db }\nsection A 8 { Lead { @1 _ | } Keys { @1 loop { c4 | } } }\n`;

/** Answers as the server does, and lets the window sound. */
async function server(page: Page) {
  const body = new Blob([SCREEN]), archive = new Uint8Array(await pack([{ path: "ui/main.soraotoui", body, crc: await crcOf(body) }]).arrayBuffer()), asked: number[] = [], state = { socket: null as WebSocketRoute | null, editor: 0, opened: false, at: 0 };
  const say = (kind: number, fn: number, instance: number, call: number, content: Uint8Array) => { const m = Buffer.alloc(16 + content.length); m[0] = kind; m[1] = 1; m.writeUInt16LE(fn, 2); m.writeUInt32LE(instance, 4); m.writeUInt32LE(call, 8); m.set(content, 16); state.socket!.send(m); };
  let made = 0;
  await page.routeWebSocket(/127\.0\.0\.1/, (ws) => {
    state.socket = ws;
    ws.onMessage((data) => {
      const m = data as Buffer;
      if (m[0] !== 1) return;
      const fn = m.readUInt16LE(2), instance = m.readUInt32LE(4), call = m.readUInt32LE(8), content = m.subarray(16), op = fn === 32 ? content.readInt32LE(0) : 0;
      asked.push(fn);
      if (op === 2 && decode(content.subarray(4)).role === "editor") state.editor = instance;
      if (op === 42) state.opened = true;
      const answer: Record<number, () => unknown> = { 1: () => ({ version: 1, abi: 1, server: "0", name: "This Mac", key: "k", settings: "", resources: "" }), 2: () => ({ plugins: [{ id: "tone", name: "Test Tone", state: "ready", reason: null, descriptor: encode(DESCRIPTOR), archive_sha256: "a" }] }), 5: () => ({ files: [], free: 1e9 }), 13: () => ({ instance: ++made }) };
      say(2, 0, instance, call, fn === 3 ? archive : answer[fn] ? encode(answer[fn]()) : op === 44 ? encode({ actions: [], drawings: [], next_timer_ms: null }) : new Uint8Array(0));
    });
  });
  /** A sine of 500 Hz at half of the full scale, in pieces of 20 ms. */
  const sound = async (pieces: number) => {
    for (let i = 0; i < pieces; i++) {
      const n = 960, b = Buffer.alloc(24 + n * 8);
      b.writeBigUInt64LE(BigInt(state.at), 0); b.writeDoubleLE(48000, 8); b.writeUInt32LE(2, 16); b.writeUInt32LE(n, 20);
      for (let k = 0; k < n; k++) for (const c of [0, 1]) b.writeFloatLE(0.5 * Math.sin(2 * Math.PI * 500 * (state.at + k) / 48000), 24 + (c * n + k) * 4);
      say(6, 5, state.editor, 0, b);
      state.at += n;
      await new Promise((r) => setTimeout(r, 20));
    }
  };
  return { state, asked, sound };
}
/** The highest sample that went to the output since the last call. */
const peak = (page: Page) => page.evaluate(() => { const w = window as any, p = w.heard ?? 0; w.heard = 0; return p as number; });
async function open(page: Page, gain = "0db") {
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect as any, w = window as any;
    w.heard = 0;
    AudioNode.prototype.connect = function (this: AudioNode, to: any, ...more: any[]) {
      if (to instanceof AudioDestinationNode && this instanceof GainNode && this.gain.value > 1e-3) {
        const look = this.context.createAnalyser(), data = new Float32Array(look.fftSize = 2048);
        connect.call(this, look);
        setInterval(() => { look.getFloatTimeDomainData(data); for (const v of data) w.heard = Math.max(w.heard, Math.abs(v)); }, 15);
      }
      return connect.call(this, to, ...more);
    } as any;
  });
  const it = await server(page);
  await page.goto("./");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.locator(".starts button").nth(1).click()]);
  await chooser.setFiles({ name: "s.soraoto", mimeType: "text/plain", buffer: Buffer.from(song(gain)) });
  await page.locator('[data-shows="plugins"]').click();
  await page.locator('[data-folder="server"] button.go').click();
  await expect(page.locator('[data-folder="server"] [data-server]')).toHaveAttribute("data-server", "on");
  await page.locator('[data-clip="A/Lead"]').click(); await page.locator("[data-tab=sound]").click();
  await page.getByRole("button", { name: "Open its window" }).click();
  await expect.poll(() => it.state.opened).toBe(true);
  return it;
}
const problems = new WeakMap<Page, string[]>();
test.beforeEach(({ page }) => { const list: string[] = []; problems.set(page, list); page.on("pageerror", (e) => list.push(e.message)); page.on("console", (m) => { if (m.type() === "error") list.push(m.text()); }); });
test.afterEach(({ page }) => { expect(problems.get(page)).toEqual([]); });

test("what the window lets sound is heard with the level of its track, and only then", async ({ page, browser, baseURL }) => {
  const it = await open(page); await page.waitForTimeout(300); expect(await peak(page)).toBe(0);
  await it.sound(30); const loud = await peak(page); expect(loud).toBeGreaterThan(0.2);
  await page.waitForTimeout(400); await peak(page); await page.waitForTimeout(2500); expect(await peak(page), "nothing comes again").toBeLessThan(1e-4);
  // The page never asks for it.
  expect(it.asked.filter((fn) => fn >= 33 && fn <= 43)).toEqual([]);
  const own = await browser.newContext({ serviceWorkers: "block", locale: "en-US", baseURL }), other = await own.newPage(), soft = await open(other, "-20db"); await soft.sound(30);
  expect(Math.abs(20 * Math.log10(await peak(other) / loud) + 20)).toBeLessThan(1.5);
  await own.close();
});
test("while the song plays it is not heard, and after that it is again", async ({ page }) => {
  const it = await open(page); await it.sound(15); expect(await peak(page)).toBeGreaterThan(0.2);
  await page.locator("#playBtn").click(); await expect(page.locator("#status")).toHaveAttribute("data-status", "status.playing", { timeout: 15_000 });
  await page.waitForTimeout(500); await peak(page); await it.sound(25); expect(await peak(page)).toBeLessThan(0.05);
  await page.locator("#stopBtn").click(); await page.waitForTimeout(600); await peak(page); await page.waitForTimeout(300); expect(await peak(page), "not later either").toBeLessThan(0.05);
  await it.sound(40); expect(await peak(page)).toBeGreaterThan(0.2);
});
