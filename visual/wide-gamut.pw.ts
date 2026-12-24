import { test, expect } from "./test";

// Chromium converts an feImage's colours to a wide-gamut display's,
// which mixes red into green. A copy-path map packed in two colour channels then
// bent vertical lines sideways in the top and bottom bands, where the bend is
// vertical only. Forced to Display P3, columns inside the band match the centre.
// Its own file: the colour profile is a launch option, one per worker. The
// headless shell does not convert (the packed map passes there); Chromium's new
// headless mode does, as headed Chrome does.
test.use({ channel: "chromium", launchOptions: { args: ["--force-color-profile=display-p3-d65"] } });

const group = "[data-glass-group]";
const surface = "[data-glass-surface]";

test("the copy path bends straight lines only across the rim", async ({ page }) => {
  await page.goto("/?path=copy&variant=clear&resolution=1");
  await expect(page.locator(group)).toHaveAttribute("data-glass-path", "copy");
  await expect(page.locator("filter feDisplacementMap")).toHaveCount(1);
  await page.locator("main:not([data-glass-copy] main)").evaluate(main => { main.style.background = "repeating-linear-gradient(90deg, white 0 15px, black 15px 16px)"; });
  const box = (await page.locator(surface).boundingBox())!;
  // Inside the 20 pt bevel and below the 8 pt highlight lobe, on the straight section.
  const rows = [box.y + 12, box.y + box.height - 12, box.y + box.height / 2];
  const from = Math.ceil(box.x + box.height), to = Math.floor(box.x + box.width - box.height);
  await expect.poll(async () => {
    const png = (await page.screenshot({ scale: "css" })).toString("base64");
    return page.evaluate(async ({ png, rows, from, to }) => {
      const image = new Image();
      image.src = "data:image/png;base64," + png;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(image, 0, 0);
      const row = (y: number) => Array.from(context.getImageData(from, Math.round(y), to - from, 1).data.filter((_, i) => i % 4 === 0));
      const [top, bottom, centre] = rows.map(row);
      // Columns where a band row and the centre row disagree on black or white.
      return [top, bottom].map(band => band.filter((value, x) => Math.abs(value - centre[x]) > 128).length);
    }, { png, rows, from, to });
  }, { message: "columns that moved sideways in the top and bottom bands" }).toEqual([0, 0]);
});
