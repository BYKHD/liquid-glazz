import { test } from "@playwright/test";
import { checkReducedCopy, checks, safari } from "./copy-checks";

// Desktop Safari opens a window per session; one session at a time.
const safariChecks = { ...checks };
for (const share of [2 / 3, 0.5]) {
  safariChecks[`auto selects ${share} and bends the stripe at that resolution`] = d => checkReducedCopy(d, share);
}
for (const [name, check] of Object.entries(safariChecks)) {
  test(name, async ({}, info) => {
    const driver = await safari(4444 + info.workerIndex);
    try {
      await check(driver);
    } finally {
      await driver.close();
    }
  });
}
