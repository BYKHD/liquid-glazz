import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./visual",
  testMatch: "*.pw.ts",
  // One set of images: the pictured scenes hold no text, so macOS and Linux draw them alike.
  snapshotPathTemplate: "{testDir}/{testFileName}-snapshots/{arg}{ext}",
  projects: [
    { name: "chromium", use: { browserName: "chromium" }, testMatch: ["glass.pw.ts", "copy.pw.ts", "fallback.pw.ts", "wide-gamut.pw.ts"] },
    { name: "webkit", use: { browserName: "webkit" }, testMatch: ["copy.pw.ts", "fallback.pw.ts"] },
    { name: "safari", testMatch: "safari.pw.ts", workers: 1 },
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
