import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./visual",
  testMatch: "*.pw.ts",
  projects: [
    { name: "chromium", use: { browserName: "chromium" }, testMatch: ["glass.pw.ts", "copy.pw.ts", "fallback.pw.ts", "wide-gamut.pw.ts"] },
    { name: "webkit", use: { browserName: "webkit" }, testMatch: ["copy.pw.ts", "fallback.pw.ts"] },
    // Hosted runners sometimes drop the Safari session. The other engines get no retry, so it cannot hide a timing bug.
    { name: "safari", testMatch: "safari.pw.ts", workers: 1, retries: process.env.CI ? 1 : 0 },
  ],
  use: {
    baseURL: "http://127.0.0.1:4187",
    viewport: { width: 402, height: 874 },
    deviceScaleFactor: 3,
    colorScheme: "light",
    contextOptions: { reducedMotion: "reduce" },
  },
  expect: { toHaveScreenshot: { animations: "disabled", scale: "device", maxDiffPixelRatio: 0.001 } },
  webServer: {
    command: "pnpm fixtures --port 4187 --strictPort",
    url: "http://127.0.0.1:4187",
  },
});
