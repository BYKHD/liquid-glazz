import { test as base } from "@playwright/test";

export { expect, type Page } from "@playwright/test";

/** Chromium reads the machine's Reduce Transparency setting; the suite starts from no preference on every machine. The session stays open: detaching ends the override. */
export const test = base.extend({
  page: async ({ page, browserName }, use) => {
    if (browserName === "chromium") {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    }
    await use(page);
  },
});
