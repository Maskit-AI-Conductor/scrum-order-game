import { existsSync } from "node:fs";
import { chromium, defineConfig } from "@playwright/test";

const PORT = 4173;
// Seam 4 (the page in a real browser). Playwright's bundled Chromium if it is installed,
// otherwise the Chrome already on this machine, so the suite runs without a browser download.
const bundledChromium = existsSync(chromium.executablePath());

export default defineConfig({
  testDir: "e2e",
  // A Scrum Race lasts about half a minute, and every Game Mode is played to the end.
  timeout: 90_000,
  fullyParallel: true,
  // Pacing is asserted against the wall clock: too many races at once would starve their frames.
  workers: 4,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 800 },
    locale: "ko-KR",
    timezoneId: "Asia/Seoul",
    trace: "retain-on-failure",
    ...(bundledChromium ? {} : { channel: "chrome" }),
  },
  webServer: {
    command: "npm run build && node e2e/support/serve.mjs",
    url: `http://127.0.0.1:${PORT}`,
    env: { E2E_PORT: String(PORT) },
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
