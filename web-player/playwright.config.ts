import { defineConfig, devices } from "@playwright/test";

/** Another number lets two copies of the repository test at the same time. */
const PORT = Number(process.env.PLAYER_TEST_PORT ?? 5391), UNSHARED = PORT + 1;
/** Without sound: `mute-audio` and `volume_scale` silence the browser. WebKit has no such switch, so it does not play here. */
const chromium = { ...devices["Desktop Chrome"], launchOptions: { args: ["--mute-audio"] } };
/** WebMCP is behind a switch as long as Chrome only tries it out. */
const tooled = { ...chromium, launchOptions: { args: ["--mute-audio", "--enable-features=WebMCP"] } };
const firefox = { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: { "media.volume_scale": "0.0", "media.autoplay.default": 0 } } };

/** The page of a server without the headers for shared memory, so that one thread computes everything. */
const unshared = { baseURL: `http://localhost:${UNSHARED}/` };
/** The browser of the user on CI. Elsewhere it is the Chromium of Playwright, which the other projects have already, so only the songs play in it. */
const chrome = { ...chromium, channel: process.env.CI ? "chrome" : undefined };

export default defineConfig({
  testDir: "tests/browser",
  outputDir: "node_modules/.cache/playwright",
  timeout: 60_000,
  workers: process.env.CI ? 2 : 4,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: `http://localhost:${PORT}/`, locale: "en-US" },
  webServer: ["", "1"].map((NO_ISOLATION, i) => ({ env: { NO_ISOLATION }, command: `npx vite preview --port ${PORT + i} --strictPort --bypass-lock`, url: `http://localhost:${PORT + i}/`, reuseExistingServer: false })),
  projects: [
    ...(process.env.CI ? ["page", "manual", "edit", "audio", "linear", "singing", "lyrics", "plugin", "voices", "sync"].map((name) => ({ name: `${name}-chrome`, testMatch: `${name}.spec.ts`, use: chrome })) : []),
    { name: "page", testMatch: "page.spec.ts", use: chromium },
    { name: "page-webkit", testMatch: "page.spec.ts", use: devices["Desktop Safari"] },
    { name: "page-firefox", testMatch: "page.spec.ts", use: firefox },
    { name: "manual", testMatch: "manual.spec.ts", use: chromium },
    { name: "manual-webkit", testMatch: "manual.spec.ts", use: devices["Desktop Safari"] },
    { name: "manual-firefox", testMatch: "manual.spec.ts", use: firefox },
    { name: "edit", testMatch: "edit.spec.ts", use: chromium },
    { name: "edit-firefox", testMatch: "edit.spec.ts", use: firefox },
    { name: "audio", testMatch: "audio.spec.ts", use: chromium },
    { name: "audio-webkit", testMatch: "audio.spec.ts", grepInvert: /plays/, use: devices["Desktop Safari"] },
    { name: "audio-firefox", testMatch: "audio.spec.ts", use: firefox },
    { name: "linear", testMatch: "linear.spec.ts", use: chromium },
    { name: "record", testMatch: "record.spec.ts", use: chromium },
    { name: "record-webkit", testMatch: "record.spec.ts", grep: /without the microphone/, use: devices["Desktop Safari"] },
    { name: "record-firefox", testMatch: "record.spec.ts", use: firefox },
    { name: "linear-webkit", testMatch: "linear.spec.ts", grepInvert: /plays/, use: devices["Desktop Safari"] },
    { name: "linear-firefox", testMatch: "linear.spec.ts", use: firefox },
    { name: "singing", testMatch: "singing.spec.ts", use: chromium },
    { name: "singing-webkit", testMatch: "singing.spec.ts", use: devices["Desktop Safari"] },
    { name: "singing-firefox", testMatch: "singing.spec.ts", use: firefox },
    { name: "lyrics", testMatch: "lyrics.spec.ts", use: chromium },
    { name: "lyrics-webkit", testMatch: "lyrics.spec.ts", grepInvert: /plays/, use: devices["Desktop Safari"] },
    { name: "lyrics-firefox", testMatch: "lyrics.spec.ts", use: firefox },
    { name: "plugin", testMatch: "plugin.spec.ts", use: chromium },
    { name: "plugin-webkit", testMatch: "plugin.spec.ts", use: devices["Desktop Safari"] },
    { name: "plugin-firefox", testMatch: "plugin.spec.ts", use: firefox },
    { name: "voices", testMatch: "voices.spec.ts", use: chromium },
    { name: "voices-webkit", testMatch: "voices.spec.ts", grepInvert: /plays/, use: devices["Desktop Safari"] },
    { name: "voices-firefox", testMatch: "voices.spec.ts", use: firefox },
    { name: "server", testMatch: "server.spec.ts", use: tooled },
    { name: "server-firefox", testMatch: "server.spec.ts", use: firefox },
    { name: "window", testMatch: "window.spec.ts", use: chromium },
    { name: "window-firefox", testMatch: "window.spec.ts", use: firefox },
    { name: "phone", testMatch: "phone.spec.ts", use: chromium },
    { name: "phone-firefox", testMatch: "phone.spec.ts", use: firefox },
    { name: "phone-webkit", testMatch: "phone.spec.ts", use: devices["Desktop Safari"] },
    { name: "sync", testMatch: "sync.spec.ts", use: chromium },
    { name: "sync-webkit", testMatch: "sync.spec.ts", use: devices["Desktop Safari"] },
    { name: "sync-firefox", testMatch: "sync.spec.ts", use: firefox },
    { name: "agent", testMatch: "agent.spec.ts", use: tooled },
    { name: "play-chrome", testMatch: "play.spec.ts", use: chrome },
    { name: "play-firefox", testMatch: "play.spec.ts", use: firefox },
    { name: "unshared-chrome", testMatch: /(play|plugin|voices|audio)\.spec\.ts/, use: { ...chrome, ...unshared } },
    { name: "unshared-firefox", testMatch: /(play|plugin|voices)\.spec\.ts/, use: { ...firefox, ...unshared } },
    { name: "unshared-webkit", testMatch: /(page|plugin|voices)\.spec\.ts/, grep: /export|plugin/, use: { ...devices["Desktop Safari"], ...unshared } },
  ],
});
