import { defineConfig } from "@playwright/test";

const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };

export default defineConfig({
  testDir: "tests",
  testMatch: "*.e2e.ts",
  timeout: 60_000,
  expect: { timeout: 20_000 },
  fullyParallel: true,
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: "line",
  use: { baseURL: "http://localhost:4174", trace: "off" },
  projects: [
    { name: "phone, light", use: { ...phone, colorScheme: "light" } },
    { name: "phone, dark", use: { ...phone, colorScheme: "dark" } },
    { name: "computer", use: { viewport: { width: 1280, height: 800 } } },
  ],
  webServer: {
    command: "npx vite preview --port 4174 --strictPort",
    url: "http://localhost:4174",
    reuseExistingServer: !process.env.CI,
  },
});
