import { test } from "./test";
import { checkHeldFold, checks, playwright } from "./copy-checks";

for (const [name, check] of Object.entries(checks)) {
  test(name, ({ page, browserName }) => check(playwright(page, browserName as "chromium" | "webkit")));
}

test("the held fold shrinks the bar and mirrors a one-device-pixel line", async ({ page, browserName }) => {
  const driver = playwright(page, browserName as "chromium" | "webkit");
  await checkHeldFold({ ...driver, screenshot: async () => (await page.screenshot({ scale: "device" })).toString("base64") });
});
