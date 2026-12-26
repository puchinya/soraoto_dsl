import { defineConfig, devices } from "@playwright/test";

const PORT = 5391;
/** Without sound: `mute-audio` and `volume_scale` silence the browser. WebKit has no such switch, so it does not play here. */
const chromium = { ...devices["Desktop Chrome"], launchOptions: { args: ["--mute-audio"] } };
const firefox = { ...devices["Desktop Firefox"], launchOptions: { firefoxUserPrefs: { "media.volume_scale": "0.0", "media.autoplay.default": 0 } } };

/** The browser of the user on CI, and that of Playwright elsewhere. */
const chrome = { ...chromium, channel: process.env.CI ? "chrome" : undefined };

export default defineConfig({
  testDir: "tests/browser",
  outputDir: "node_modules/.cache/playwright",
  timeout: 60_000,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["list"], ["github"]] : "list",
  use: { baseURL: `http://localhost:${PORT}/`, locale: "en-US" },
  webServer: { command: `npx vite preview --port ${PORT} --strictPort`, url: `http://localhost:${PORT}/`, reuseExistingServer: false },
  projects: [
    { name: "page", testMatch: "page.spec.ts", use: chromium },
    { name: "page-webkit", testMatch: "page.spec.ts", use: devices["Desktop Safari"] },
    { name: "page-chrome", testMatch: "page.spec.ts", use: chrome },
    { name: "page-firefox", testMatch: "page.spec.ts", use: firefox },
    { name: "edit", testMatch: "edit.spec.ts", use: chromium },
    { name: "edit-chrome", testMatch: "edit.spec.ts", use: chrome },
    { name: "edit-firefox", testMatch: "edit.spec.ts", use: firefox },
    { name: "plugin", testMatch: "plugin.spec.ts", use: chromium },
    { name: "plugin-webkit", testMatch: "plugin.spec.ts", use: devices["Desktop Safari"] },
    { name: "plugin-chrome", testMatch: "plugin.spec.ts", use: chrome },
    { name: "plugin-firefox", testMatch: "plugin.spec.ts", use: firefox },
    { name: "sync-chrome", testMatch: "sync.spec.ts", use: chrome },
    { name: "sync", testMatch: "sync.spec.ts", use: chromium },
    { name: "sync-webkit", testMatch: "sync.spec.ts", use: devices["Desktop Safari"] },
    { name: "sync-firefox", testMatch: "sync.spec.ts", use: firefox },
    // WebMCP is behind a switch as long as Chrome only tries it out.
    { name: "agent", testMatch: "agent.spec.ts", use: { ...chromium, launchOptions: { args: ["--mute-audio", "--enable-features=WebMCP"] } } },
    { name: "play-chrome", testMatch: "play.spec.ts", use: chrome },
    { name: "play-firefox", testMatch: "play.spec.ts", use: firefox },
  ],
});
