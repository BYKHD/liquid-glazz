import { expect, test, type Page } from "./test";

const group = "[data-glass-group]";
const surface = "[data-glass-surface]";

async function checkKeyboard(page: Page) {
  const names = ["Toggle glass", "Remount backdrop", "Remount group"];
  await expect(page.getByRole("button")).toHaveCount(names.length);
  for (const name of names) {
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press("Shift+Tab");
  await expect(page.getByRole("button", { name: names[1] })).toBeFocused();
}

for (const mode of ["auto", "copy", "frost", "map error", "dropped clone", "identity", "solid"] as const) {
  test(`keyboard order and accessible names in ${mode}`, async ({ page, browserName }, info) => {
    const path = mode === "dropped clone" ? "copy" : ["copy", "frost"].includes(mode) ? mode : "auto";
    const fault = mode === "map error" ? "map" : mode === "dropped clone" ? "copy" : "none";
    if (mode === "solid") await page.emulateMedia({ forcedColors: "active" });
    await page.goto(`/?path=${path}&fault=${fault}&resolution=1`);
    const member = page.getByRole("button", { name: "Toggle glass" });
    if (mode === "identity") {
      await member.evaluate((el: HTMLElement) => el.click());
      await expect(page.locator(group)).not.toHaveAttribute("data-glass-path", /.+/);
    } else {
      const expected = mode === "map error" ? "frost" : mode === "solid" ? "solid"
        : path === "auto" ? browserName === "chromium" ? "backdrop-filter" : "copy" : path;
      await expect(page.locator(group)).toHaveAttribute("data-glass-path", expected);
    }
    if (fault !== "none") await expect(page.locator("html")).toHaveAttribute("data-errors", "1");
    if (mode === "dropped clone") {
      await expect(page.locator("[data-glass-copy] > aside")).toHaveCount(1);
      await expect(page.locator("[data-glass-copy] > main")).toHaveCount(0);
    }
    if (mode === "frost" || mode === "solid" || mode === "dropped clone") {
      await page.screenshot({ path: info.outputPath(mode.replace(" ", "-") + ".png"), scale: "css" });
    }
    await checkKeyboard(page);
  });
}

for (const preference of ["forced colours", "reduced transparency"] as const) {
  test(`${preference} switches paint live, stops copy work and restores refraction with focus intact`, async ({ page, browserName, context }) => {
    test.skip(preference === "reduced transparency" && browserName !== "chromium", "Chromium CDP emulates reduced transparency");
    const reduced = preference === "reduced transparency";
    const session = reduced ? await context.newCDPSession(page) : null;
    const prefer = (on: boolean) => session ? session.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: on ? "reduce" : "no-preference" }],
    }) : page.emulateMedia({ forcedColors: on ? "active" : "none" });
    await page.goto("/?path=copy&fault=none&resolution=1");
    const g = page.locator(group);
    const button = page.getByRole("button", { name: "Toggle glass" });
    const rim = page.locator("[data-glass-highlight]");
    await expect(page.locator("[data-glass-copy]")).toHaveCount(2);
    const highlight = await rim.getAttribute("src");
    await button.focus();
    await prefer(true);
    await expect(g).toHaveAttribute("data-glass-path", reduced ? "frost" : "solid");
    await expect(page.locator("filter,[data-glass-copy]")).toHaveCount(0);
    await expect(button).toBeFocused();
    if (reduced) {
      await expect(rim).toBeVisible();
      await expect(rim).toHaveAttribute("src", highlight!);
      await expect(page.locator("[data-glass-underlay]")).toHaveCSS("backdrop-filter", /blur/);
    } else {
      await expect(rim).toBeHidden();
      await expect(page.locator(surface)).toHaveCSS("backdrop-filter", "none");
      const systemFace = await page.evaluate(() => {
        const sample = document.createElement("div");
        sample.style.cssText = "background:ButtonFace;forced-color-adjust:none";
        document.body.append(sample);
        const color = getComputedStyle(sample).backgroundColor;
        sample.remove();
        return color;
      });
      await expect(page.locator(surface)).toHaveCSS("background-color", systemFace);
    }
    // Resizing while suspended must not encode maps or stretch an obsolete rim.
    await page.evaluate(() => { document.documentElement.dataset.fault = "map"; });
    await button.evaluate(el => { el.style.width = "190px"; });
    await expect(page.locator(surface)).toHaveCSS("width", "190px");
    await expect(rim).toHaveCount(0);
    await expect(page.locator("html")).toHaveAttribute("data-errors", "0");
    await button.press("Enter");
    await expect(g).not.toHaveAttribute("data-glass-path", /.+/);
    await expect(button).toBeFocused();
    await button.press("Enter");
    await expect(g).toHaveAttribute("data-glass-path", reduced ? "frost" : "solid");
    for (const name of ["Remount backdrop", "Remount group"]) {
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name, exact: true })).toBeFocused();
    }
    await page.keyboard.press("Shift+Tab");
    await expect(page.getByRole("button", { name: "Remount backdrop" })).toBeFocused();
    await page.evaluate(() => { document.documentElement.dataset.fault = ""; });
    await prefer(false);
    await expect(g).toHaveAttribute("data-glass-path", "copy");
    await expect(page.locator("[data-glass-copy]")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Remount backdrop" })).toBeFocused();
  });
}

test("a tint colours the frost and gives way to forced colours", async ({ page }) => {
  await page.goto("/?path=frost&tint=rgb(0 136 255)");
  await expect(page.locator(surface)).toHaveCSS("background-color", /^color\(srgb 0 0\.53\d* 1 \/ 0\.8\)$/);
  await page.emulateMedia({ forcedColors: "active" });
  await expect(page.locator(group)).toHaveAttribute("data-glass-path", "solid");
  await expect(page.locator(surface)).toHaveCSS("background-color", await systemColour(page, "ButtonFace"));
});

test("suspending refraction preserves both failure records and the group's error count", async ({ page }) => {
  await page.goto("/?path=copy&fault=copy&resolution=1");
  const g = page.locator(group);
  await expect(page.locator("html")).toHaveAttribute("data-errors", "1");
  await page.evaluate(() => { document.documentElement.dataset.fault = ""; });
  await page.emulateMedia({ forcedColors: "active" });
  await expect(g).toHaveAttribute("data-glass-path", "solid");
  await page.emulateMedia({ forcedColors: "none" });
  await expect(page.locator("[data-glass-copy] aside")).toHaveCount(1);
  await expect(page.locator("[data-glass-copy] main")).toHaveCount(0);
  await page.evaluate(() => { document.documentElement.dataset.fault = "decode"; });
  await page.getByRole("button", { name: "Toggle glass" }).evaluate(el => { el.style.width = "192px"; });
  await expect(g).toHaveAttribute("data-glass-path", "frost");
  await expect(page.locator("html")).toHaveAttribute("data-errors", "1");
  await page.evaluate(() => { document.documentElement.dataset.fault = ""; });
  await page.emulateMedia({ forcedColors: "active" });
  await expect(g).toHaveAttribute("data-glass-path", "solid");
  await page.emulateMedia({ forcedColors: "none" });
  await expect(g).toHaveAttribute("data-glass-path", "frost");
  await expect(page.locator("[data-glass-copy],filter")).toHaveCount(0);
});

test("the stylesheet switches a live filter before the preference listener runs", async ({ page, browserName, context }) => {
  // Keep the original filter and DOM in place. Only the stylesheet can repaint.
  await page.addInitScript(() => {
    const add = MediaQueryList.prototype.addEventListener;
    MediaQueryList.prototype.addEventListener = function (...args: Parameters<MediaQueryList["addEventListener"]>) {
      if (!/forced-colors|prefers-reduced-transparency/.test(this.media)) add.apply(this, args);
    };
  });
  await page.goto("/?merged=2&resolution=1");
  await expect(page.locator(group)).toHaveAttribute("data-glass-path", browserName === "chromium" ? "backdrop-filter" : "copy");
  if (browserName === "chromium") {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }],
    });
    await expect(page.locator(surface)).toHaveCSS("backdrop-filter", "none");
    await expect(page.locator("[data-glass-underlay]")).toBeVisible();
    await expect(page.locator("[data-glass-highlight]")).toBeVisible();
    // Forced colours win when both media queries apply.
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value: "reduce" }, { name: "forced-colors", value: "active" }],
    });
  } else await page.emulateMedia({ forcedColors: "active" });
  await expect(page.locator("[data-glass-frost-member]").first()).toBeVisible();
  await expect(page.locator("[data-glass-frost-member]").first()).toHaveCSS("backdrop-filter", "none");
  await expect(page.locator("[data-glass-highlight]")).toBeHidden();
  await expect(page.locator("[data-glass-underlay]")).toBeHidden();
  await expect(page.locator("[data-glass-layer]")).toBeHidden();
  await expect(page.locator("filter")).toHaveCount(1);
});

// A loupe's fallbacks never cover or blur what it shows.
const loupe = ".loupe-track > [data-glass-surface]";
const systemColour = (page: Page, name: string) => page.evaluate(name => {
  const sample = document.createElement("div");
  sample.style.cssText = `color:${name};forced-color-adjust:none`;
  document.body.append(sample);
  const color = getComputedStyle(sample).color;
  sample.remove();
  return color;
}, name);

/** Luminance range over the bar's label under the loupe, in screen pixels. */
async function labelContrast(page: Page) {
  const png = (await page.screenshot({ scale: "css" })).toString("base64");
  return page.evaluate(async png => {
    const r = document.querySelector(".loupe-bar span:last-child")!.getBoundingClientRect();
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(image, 0, 0);
    const { data } = context.getImageData(Math.floor(r.left), Math.floor(r.top), Math.ceil(r.width), Math.ceil(r.height));
    let low = 255, high = 0;
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      low = Math.min(low, y);
      high = Math.max(high, y);
    }
    return high - low;
  }, png);
}

test("under forced colours a held loupe is a ButtonText ring over the bar's visible label", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/?loupe&path=copy&resolution=1");
  await expect(page.locator(".loupe-track")).toHaveAttribute("data-glass-path", "solid");
  await expect(page.locator(".loupe-track feDisplacementMap")).toHaveCount(0);
  await expect(page.locator(".loupe-bar")).toHaveAttribute("data-glass-path", "solid");
  await expect(page.locator(loupe)).toHaveAttribute("data-glass-loupe-surface", "held");
  await expect(page.locator(".loupe-track")).not.toHaveAttribute("data-glass-unmeasured", /.*/);
  const [face, text] = [await systemColour(page, "ButtonFace"), await systemColour(page, "ButtonText")];
  await expect(page.locator(loupe)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await expect(page.locator(loupe)).toHaveCSS("backdrop-filter", "none");
  expect(await page.locator(loupe).evaluate(el => getComputedStyle(el).boxShadow)).toContain(text);
  await expect(page.locator(".loupe-bar > [data-glass-surface]")).toHaveCSS("background-color", face);
  await expect(page.locator("[data-glass-highlight]")).toHaveCount(0);
  expect(await labelContrast(page)).toBeGreaterThan(60);
});

test("under reduced transparency a held loupe drops its blur and keeps its rim, the bar keeps frost", async ({ page, browserName, context }) => {
  test.skip(browserName !== "chromium", "Chromium CDP emulates reduced transparency");
  await page.goto("/?loupe&path=copy&resolution=1");
  await expect(page.locator(".loupe-track [data-glass-loupe-ready]")).toHaveCount(1);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "reduce" }] });
  await expect(page.locator(".loupe-track")).toHaveAttribute("data-glass-path", "frost");
  await expect(page.locator(".loupe-bar")).toHaveAttribute("data-glass-path", "frost");
  await expect(page.locator(`${loupe} > [data-glass-highlight]`)).toBeVisible();
  await expect(page.locator(`${loupe} > [data-glass-underlay]`)).toHaveCSS("backdrop-filter", "none");
  await expect(page.locator(`${loupe} > [data-glass-underlay]`)).toHaveCSS("background-color", "rgba(245, 246, 248, 0.24)");
  await expect(page.locator(loupe)).toHaveCSS("backdrop-filter", "none");
  await expect(page.locator(".loupe-bar > [data-glass-surface] > [data-glass-underlay]")).toHaveCSS("backdrop-filter", /blur/);
  // The light fill lifts the dark label (about 55 in Chromium); a 10 px blur would erase it.
  expect(await labelContrast(page)).toBeGreaterThan(30);
});
