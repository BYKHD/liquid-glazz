import { test } from "./test";
import { checkHeldFold, checks, playwright } from "./copy-checks";

// Without a GPU, a moving loupe on the native path takes about half a second a
// frame at 3×, so its 200 ms exit is over before the checks can sample it.
const atOneX = [
  "the loupe splits a vertical line along its rim and reduces the span with the unlift",
  "a warm loupe draws on its first held frame and squashes alike in both directions without building maps",
];

for (const [name, check] of Object.entries(checks)) {
  test.describe(() => {
    if (atOneX.includes(name)) test.use({ deviceScaleFactor: 1 });
    test(name, ({ page, browserName }) => check(playwright(page, browserName as "chromium" | "webkit")));
  });
}

test("the held fold shrinks the bar and mirrors a one-device-pixel line", async ({ page, browserName }) => {
  const driver = playwright(page, browserName as "chromium" | "webkit");
  await checkHeldFold({ ...driver, screenshot: async () => (await page.screenshot({ scale: "device" })).toString("base64") });
});
