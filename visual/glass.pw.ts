import { test, expect, type Page } from "./test";

import { checkNativeBar, checkTint, playwright } from "./copy-checks";

const group = "[data-glass-group]";
const surface = "[data-glass-surface]";
async function expectRefraction(page: Page) {
  await expect(page.locator(group)).toHaveAttribute("data-glass-path", "backdrop-filter");
}

test("regular glass on a text-free grid", async ({ page }) => {
  await page.goto("/");
  await expectRefraction(page);
  await expect(page).toHaveScreenshot("regular-light-grid.png");
});

// Clear glass, fully clear (no frost or face), the same in light and dark.
test("clear glass on a text-free grid, a shorter chain with a deeper bend, the same in dark", async ({ page }) => {
  const chain = async () => {
    await expectRefraction(page);
    await expect(page.locator("filter feDisplacementMap")).toHaveCount(1);
    return page.locator("filter").evaluate(filter => ({
      scale: Number(filter.querySelector("feDisplacementMap")!.getAttribute("scale")),
      blurs: filter.querySelectorAll("feGaussianBlur").length,
      frost: filter.querySelectorAll("feBlend, feComponentTransfer").length,
    }));
  };
  await page.goto("/");
  const regular = await chain();
  await page.goto("/?variant=clear&scheme=light");
  // 0.65 h against 0.5 h on the 64 pt capsule; fully clear: no blur, no wide branch or compensation.
  const clear = await chain();
  expect({ ...clear, scale: +(clear.scale / regular.scale).toFixed(3) }).toEqual({ scale: 1.3, blurs: 0, frost: 0 });
  await expect(page.locator(surface)).toHaveCSS("box-shadow", "none");
  await expect(page).toHaveScreenshot("clear-light-grid.png");
  await page.goto("/?variant=clear&scheme=dark");
  await chain();
  await expect(page).toHaveScreenshot("clear-light-grid.png");
});

test("a live variant switch never draws one variant's chain with the other's bend", async ({ page }) => {
  await page.goto("/?switch");
  await expectRefraction(page);
  await expect(page.locator("filter feDisplacementMap")).toHaveCount(1);
  for (const target of ["clear", "regular", "clear"]) {
    // Every frame until the switch settles: no feBlend means clear's chain, so its bend must be clear's too.
    const frames = await page.evaluate(async () => {
      const seen: Array<[number, number, string]> = [];
      document.querySelector<HTMLButtonElement>(".unmount")!.click();
      for (let n = 0; n < 40; n++) {
        await new Promise(requestAnimationFrame);
        const filter = document.querySelector("filter");
        if (filter) seen.push([filter.querySelectorAll("feBlend").length, Number(filter.querySelector("feDisplacementMap")!.getAttribute("scale")),
          getComputedStyle(document.querySelector("[data-glass-surface]")!).boxShadow]);
      }
      return seen;
    });
    // The displacement scale is twice the rim shift, 0.50 h for regular and 0.65 h for clear at 64 px.
    const regularScale = 64, clearScale = 83.2;
    for (const [blends, scale, shadow] of frames) {
      expect(blends ? regularScale : clearScale).toBeCloseTo(scale, 1);
      if (!blends) expect(shadow).toBe("none");
    }
    expect(frames.at(-1)![0] ? "regular" : "clear").toBe(target);
  }
});

test("one surface follows the button; identity preserves the control", async ({ page }) => {
  await page.goto("/?text");
  await expectRefraction(page);
  const button = page.getByRole("button", { name: "Toggle glass" });
  const glass = page.locator(surface);
  await expect(glass).toHaveCSS("backdrop-filter", /url\(.*#glass-/);
  expect(await button.boundingBox()).toEqual(await glass.boundingBox());
  for (const decoration of [glass, glass.locator("svg")]) {
    await expect(decoration).toHaveAttribute("aria-hidden", "true");
    await expect(decoration).toHaveAttribute("inert", "");
    await expect(decoration).toHaveCSS("pointer-events", "none");
  }
  await button.evaluate(el => { el.style.borderRadius = "calc(50% - 2px)"; });
  await expect(glass).toHaveCSS("border-top-left-radius", "30px");
  await expect(button).toHaveClass(/member/);
  await expect(button).toHaveClass(/capsule/);
  await button.focus();
  await button.press("Enter");
  await expect(button).toBeFocused();
  await expect(button).toHaveAttribute("data-ref-matches", "true");
  await expect(page.locator(group)).not.toHaveAttribute("data-glass-path", /.+/);
  await expect(page.locator(surface + ", filter")).toHaveCount(0);
  await button.press("Enter");
  await expectRefraction(page);
});

// Dark only where the page opts in and the user prefers dark, as
// the browser decides for its own controls; followed live.
test("automatic scheme follows the page's used colour scheme live; explicit light wins", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expectRefraction(page);
  const blend = page.locator("feBlend");
  await page.locator("main").evaluate(el => { el.style.background = "white"; });
  const face = async () => redAt(page, await page.screenshot({ scale: "css" }), 200, 330);
  // A page that does not opt in keeps light glass under a dark preference.
  // White-cell calibration, at the pilot height of 64 CSS px.
  await expect(blend).toHaveAttribute("mode", "lighten");
  expect(Math.abs((await face()) - 252)).toBeLessThanOrEqual(1);
  const root = page.locator("html");
  await root.evaluate(el => { el.style.colorScheme = "light dark"; });
  await expect(blend).toHaveAttribute("mode", "darken");
  expect(Math.abs((await face()) - 185)).toBeLessThanOrEqual(1);
  await page.emulateMedia({ colorScheme: "light" });
  await expect(blend).toHaveAttribute("mode", "lighten");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(blend).toHaveAttribute("mode", "darken");
  await root.evaluate(el => { el.style.colorScheme = "only light"; });
  await expect(blend).toHaveAttribute("mode", "lighten");
  // The meta tag opts in too, though it never shows in computed `color-scheme`.
  await page.addInitScript(() => document.addEventListener("DOMContentLoaded", () => {
    const meta = document.createElement("meta");
    meta.name = "color-scheme";
    meta.content = "light dark";
    document.head.append(meta);
  }));
  await page.goto("/");
  await expect(blend).toHaveAttribute("mode", "darken");
  await page.goto("/?scheme=light");
  await expect(blend).toHaveAttribute("mode", "lighten");
});

test("the first decode shows frost; a replacement keeps the current filter until decoded", async ({ page }) => {
  await page.addInitScript(() => {
    const original = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = async function () {
      await original.call(this);
      await new Promise<void>(resolve => {
        document.addEventListener("release-decodes", () => resolve(), { once: true });
        document.documentElement.dataset.decodes = String(Number(document.documentElement.dataset.decodes ?? 0) + 1);
      });
    };
  });
  await page.goto("/");
  const decodes = page.locator("html");
  await expect(decodes).toHaveAttribute("data-decodes", "6");
  await expect(page.locator(group)).toHaveAttribute("data-glass-path", "frost");
  await expect(page.locator(surface)).toHaveCSS("backdrop-filter", /blur\(/);
  const release = () => page.evaluate(() => document.dispatchEvent(new Event("release-decodes")));
  await release();
  await expectRefraction(page);
  const oldId = await page.locator("filter").getAttribute("id");
  await page.getByRole("button").evaluate(button => { button.style.width = "180px"; });
  await expect(decodes).toHaveAttribute("data-decodes", "12");
  await expect(page.locator("filter")).toHaveAttribute("id", oldId!);
  await release();
  await expect(page.locator("filter")).not.toHaveAttribute("id", oldId!);
  await expect(page.locator("filter")).toHaveAttribute("width", "180");
});

// Read actual compositor output, including the backdrop filter, without a PNG dependency.
async function redAt(page: Page, screenshot: Buffer, x: number, y: number) {
  return page.evaluate(async ({ png, x, y }) => {
    const image = new Image();
    image.src = "data:image/png;base64," + png;
    await image.decode();
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[0];
  }, { png: screenshot.toString("base64"), x, y });
}

test("the rim bends a live stripe, tracks its removal, and leaves outside pixels alone", async ({ page }) => {
  await page.goto("/?probe&identity");
  const capture = () => page.screenshot({ scale: "css" });
  await page.getByRole("button").waitFor();
  const plain = await capture();
  await page.getByRole("button").click();
  await expectRefraction(page);
  const bent = await capture();
  // At y=305, 1 px inside the capsule's top, the bare page is black. Regular glass's
  // bevel reads from about y=325 there, inside the white stripe at y=323–332.
  const rim = (png: Buffer) => redAt(page, png, 200, 305);
  expect(await rim(bent)).toBeGreaterThan((await rim(plain)) + 100);
  // Zero displacement keeps the identical frost, face and highlight, removing only the bend.
  const displacement = page.locator("feDisplacementMap");
  const scale = await displacement.getAttribute("scale");
  await displacement.evaluate(el => el.setAttribute("scale", "0"));
  expect(await rim(bent)).toBeGreaterThan((await rim(await capture())) + 35);
  await displacement.evaluate((el, scale) => el.setAttribute("scale", scale!), scale);
  await page.evaluate(() => window.scrollTo(0, 80));
  expect(await rim(bent)).toBeGreaterThan((await rim(await capture())) + 35);
  await page.evaluate(() => window.scrollTo(0, 0));
  expect(await rim(await capture())).toBe(await rim(bent));
  await page.locator("main").evaluate(el => { el.style.background = "#111"; });
  expect(await rim(bent)).toBeGreaterThan((await rim(await capture())) + 35);
  // Two pixels out: iOS 27 burns a half-point line just outside the edge.
  for (const [x, y] of [[200, 302], [200, 370], [20, 327], [48, 306]]) {
    expect(await redAt(page, bent, x, y)).toBe(await redAt(page, plain, x, y));
  }
});

test("a tint shows Apple's colours, follows how bright the page is and follows its custom property", async ({ page }) => {
  await checkTint(playwright(page, "chromium"), "backdrop-filter");
});

test("three merged members on a text-free grid", async ({ page }) => {
  await page.goto("/?merged=3");
  await expectRefraction(page);
  await expect(page).toHaveScreenshot("merged-light-grid.png");
});

test("one surface and filter follow membership and reuse decoded maps", async ({ page }) => {
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      document.documentElement.dataset.decodes = String(Number(document.documentElement.dataset.decodes ?? 0) + 1);
      return decode.call(this);
    };
  });
  await page.goto("/?merged=2");
  await expectRefraction(page);
  const buttons = page.locator("[data-glass-member]");
  async function expectBounds(count: number) {
    await expect(buttons).toHaveCount(count);
    await expect(page.locator(surface)).toHaveCount(1);
    const first = (await buttons.first().boundingBox())!;
    const last = (await buttons.last().boundingBox())!;
    const pad = 3; // spacing / 4 plus one pixel of coverage
    const width = last.x + last.width - first.x + 2 * pad;
    await expect.poll(() => page.locator(surface).boundingBox()).toEqual({
      x: first.x - pad, y: first.y - pad, width, height: first.height + 2 * pad,
    });
    await expect(page.locator("filter")).toHaveCount(1);
    await expect(page.locator("filter")).toHaveAttribute("width", String(width));
  }
  await expectBounds(2);
  const initial = await page.locator("feImage").first().getAttribute("href");
  await page.getByRole("button", { name: "Toggle third member" }).click();
  await expectBounds(3);
  const decodes = await page.locator("html").getAttribute("data-decodes");
  await page.getByRole("button", { name: "Remove third member" }).click();
  await expectBounds(2);
  expect(await page.locator("feImage").first().getAttribute("href")).toBe(initial);
  expect(await page.locator("html").getAttribute("data-decodes")).toBe(decodes);
});

test("the gap shows glass only inside the merged outline", async ({ page }) => {
  // The two buttons are centred as a pair: their gap stays centred when its width changes.
  // One device pixel at the centre. A whole CSS pixel also covers the exterior side line.
  const gap = async () => redAt(page, await page.screenshot({ scale: "device" }), 603, 1008);
  await page.goto("/?merged=2&probe&identity");
  await expect(page.getByRole("button")).toHaveCount(2);
  const plain = await gap();
  await page.goto("/?merged=2&probe");
  await expectRefraction(page);
  expect(await gap()).toBeGreaterThan(plain + 15);

  const filter = page.locator("filter");
  const closeId = await filter.getAttribute("id");
  await page.getByRole("button", { name: "Toggle spacing" }).click();
  await expect(filter).not.toHaveAttribute("id", closeId!);
  expect(await gap()).toBe(plain);

  await page.getByRole("button", { name: "Toggle spacing" }).click();
  await expect(filter).toHaveAttribute("width", "200");
  expect(await gap()).toBeGreaterThan(plain + 15);
  await page.locator(group).evaluate(el => { el.style.gap = "32px"; });
  await expect(filter).toHaveAttribute("width", "230");
  expect(await gap()).toBe(plain);
});

for (const count of [2, 3]) {
  test(`surface and maps track a ${count}-member transition with maps at device density`, async ({ page }) => {
    await page.goto(`/?merged=${count}`);
    await expectRefraction(page);
    const last = page.locator("[data-glass-member]").last();
    const glass = page.locator(surface);
    const width = (await glass.boundingBox())!.width;
    // A transform moves the outer edge without resizing anything. Seek the
    // same transition twice without mutating the DOM or firing another start.
    await last.evaluate(el => {
      el.style.transition = "transform 2s linear";
      getComputedStyle(el).transform;
      el.style.transform = "translateX(64px)";
      const transition = el.getAnimations()[0];
      transition.pause();
      transition.currentTime = 500;
    });
    const mapWidth = () => page.locator("feImage").first().evaluate(el => {
      // PNG's IHDR stores the raster width at byte 16.
      const prefix = atob(el.getAttribute("href")!.split(",")[1].slice(0, 32));
      return new DataView(Uint8Array.from(prefix, c => c.charCodeAt(0)).buffer).getUint32(16);
    });
    // The field is sampled coarse while moving, but the maps stay at device
    // density: stretched coarse maps lose the lit rim and pixelate the outline.
    const density = await page.evaluate(() => devicePixelRatio);
    for (const time of [500, 1500]) {
      await last.evaluate((el, ms) => { el.getAnimations()[0].currentTime = ms; }, time);
      const right = (await last.boundingBox())!;
      const expected = width + 64 * time / 2000;
      await expect.poll(async () => {
        const rect = (await glass.boundingBox())!;
        return [rect.width, rect.x + rect.width - right.x - right.width];
      }).toEqual([expected, 3]);
      await expect(glass.locator("filter")).toHaveAttribute("width", String(expected));
      await expect.poll(mapWidth).toBe(Math.ceil(expected * density));
    }
    await last.evaluate(el => el.getAnimations()[0].finish());
    await expect(glass.locator("filter")).toHaveAttribute("width", String(width + 64));
    await expect.poll(mapWidth).toBe((width + 64) * density);
  });
}

for (const declaration of ["filter: blur(1px)", "opacity: .9", "mask-image: linear-gradient(black, white)",
  "clip-path: inset(0)", "mix-blend-mode: multiply"]) {
  test(`development warns about a backdrop root with ${declaration}`, async ({ page }) => {
    const warnings: string[] = [];
    page.on("console", msg => { if (msg.type() === "warning" && msg.text().includes("backdrop root")) warnings.push(msg.text()); });
    await page.goto("/?identity");
    await page.locator("#fixture").evaluate((root, css) => { root.style.cssText = css; }, declaration);
    const member = page.getByRole("button", { name: "Toggle glass" });
    await member.press("Enter");
    await expectRefraction(page);
    await expect.poll(() => warnings.length).toBe(1);
    await member.press("Enter");
    await member.press("Enter");
    await expectRefraction(page);
    expect(warnings).toHaveLength(1);
  });
}

// Chromium's copy at a reduced share painted its fractionally placed
// clip a device pixel low and squeezed the maps' rounded-up pixels into the
// surface's box, so the bevel read the wrong rows (12–13 of the 64 pt column
// differed at these shares). A column through the glass now matches share 1.
test("a reduced copy in Chromium bends as full resolution does", async ({ page }) => {
  const column = async (share: number) => {
    await page.goto(`/?path=copy&variant=clear&resolution=${share}`);
    await expect(page.locator(group)).toHaveAttribute("data-glass-path", "copy");
    await expect(page.locator("filter feDisplacementMap")).toHaveCount(1);
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    const box = (await page.locator(surface).boundingBox())!;
    // Between two vertical grid lines, on the straight section.
    const x = Math.floor((box.x + box.width / 2) / 16) * 16 + 7;
    const png = (await page.screenshot()).toString("base64");
    return page.evaluate(async ({ png, box, x }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const k = image.width / innerWidth;
      const top = Math.round(box.y * k), height = Math.round(box.height * k);
      const data = context.getImageData(Math.round(x * k), top, 1, height).data;
      // Dark where a grid line is drawn, bent or not.
      return Array.from({ length: height }, (_, y) => 0.2126 * data[y * 4] + 0.7152 * data[y * 4 + 1] + 0.0722 * data[y * 4 + 2] < 150);
    }, { png, box, x });
  };
  const full = await column(1);
  for (const share of [0.6, 0.65]) {
    const reduced = await column(share);
    expect(reduced.filter((dark, y) => dark !== full[y]).length, `rows that differ at share ${share}`).toBeLessThanOrEqual(3);
  }
});

test("Chromium bends the live bar on the native path and can copy it for a forced-copy loupe", ({ page }) =>
  checkNativeBar(playwright(page, "chromium")));

// Chromium mirrors the backdrop of a box that overhangs the viewport's left or
// top edge on a dense screen; the loupe trims its box there (trimLoupe).
test("a held loupe near the screen's left edge draws as it does away from it", async ({ page }) => {
  await page.goto("/?loupe");
  await expect(page.locator(".loupe-track > [data-glass-loupe-surface]")).toHaveAttribute("data-glass-mapped", "");
  const at = async (left: number) => {
    // Six periods of the page's grid apart, so the same page lies beneath.
    await page.addStyleTag({ content: `.loupe-bar { display: none } [data-glass-backdrop] { background: repeating-linear-gradient(90deg, #fff 0 15px, #223c4c 15px 16px) !important } .loupe-track { left: ${left}px !important }` });
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    // Whole-window screenshots: a clip would move Chromium's viewport edge.
    return { left, png: (await page.screenshot()).toString("base64") };
  };
  const shots = [await at(120), await at(24)];
  const differing = await page.evaluate(async shots => {
    const [a, b] = await Promise.all(shots.map(async ({ left, png }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const context = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }).getContext("2d")!;
      context.drawImage(image, 0, 0);
      const k = image.width / innerWidth;
      return context.getImageData((left - 15) * k, 90 * k, 210 * k, 220 * k).data;
    }));
    let count = 0;
    for (let p = 0; p < a.length; p += 4) if (Math.abs(a[p] - b[p]) > 16) count++;
    return count / (a.length / 4);
  }, shots);
  // 0.1% with the trim, 1.9% without it.
  expect(differing).toBeLessThan(0.005);
});
