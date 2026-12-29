import { defineConfig, type PlaywrightTestProject } from "@playwright/test";

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true };
const computer = { viewport: { width: 1280, height: 800 } };

/** Each browser at phone size and on a wide screen. Firefox cannot pretend to be a phone. */
const BROWSERS: Record<string, PlaywrightTestProject[]> = {
  chromium: [
    { name: "phone, light", use: { ...phone, isMobile: true, colorScheme: "light" } },
    { name: "phone, dark", use: { ...phone, isMobile: true, colorScheme: "dark" } },
    { name: "computer", use: computer },
  ],
  webkit: [
    { name: "WebKit phone", use: { ...phone, isMobile: true, browserName: "webkit" } },
    { name: "WebKit computer", use: { ...computer, browserName: "webkit" } },
  ],
  firefox: [
    { name: "Firefox phone size", use: { ...phone, browserName: "firefox" } },
    { name: "Firefox computer", use: { ...computer, browserName: "firefox" } },
  ],
};

export default defineConfig({
  testDir: "tests",
  testMatch: "*.e2e.ts",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "line",
  // The copy for a visit without a connection has its own tests. Elsewhere it would only get in the way.
  use: { baseURL: "http://localhost:4174", trace: "off", serviceWorkers: "block" },
  // One browser at a time: `E2E_BROWSER=webkit npm run e2e`.
  projects: BROWSERS[process.env.E2E_BROWSER ?? "chromium"],
  webServer: {
    command: "npx vite preview --port 4174 --strictPort",
    url: "http://localhost:4174",
    reuseExistingServer: !process.env.CI,
  },
});
