import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

const PORT = 5179;
/** Use the installed Google Chrome when there is one (no download); otherwise Playwright's Chromium. */
const useChrome = !process.env.CI && existsSync("/Applications/Google Chrome.app");

/**
 * GUI tests: the real frontend (Vite) in a browser, with Tauri's IPC answered by e2e/backend.ts,
 * which runs the real Python engine. The Rust side has its own unit tests (cargo test).
 * They run in Chromium (the installed Google Chrome when present) and in WebKit, the engine of
 * the Mac app's window; CI installs Playwright's Chromium and WebKit.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.e2e.ts",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 1440, height: 900 },
    locale: "ja-JP",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, channel: useChrome ? "chrome" : undefined } },
    // The engine the Mac app draws with (WKWebView): layout, form controls and dates as in Safari.
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } } },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/e2e/app.html`,
    reuseExistingServer: !process.env.CI,
  },
});
