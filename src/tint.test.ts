import { describe, expect, it } from "vitest";
import { tintRange } from "./tint";

// Apple's tinted glass over black and over white, read from iOS 27.0: the tint, then what
// light glass shows over black, then what dark glass shows over white.
const measured: [tint: number[], light: number[], dark: number[], within: number][] = [
  [[0, 136, 255], [0, 106, 206], [29, 147, 250], 3],
  [[255, 149, 0], [206, 117, 0], [250, 158, 29], 3],
  [[255, 204, 0], [206, 163, 0], [250, 206, 29], 3],
  [[52, 199, 89], [35, 159, 66], [72, 203, 105], 3],
  [[175, 82, 222], [142, 45, 190], [185, 109, 224], 3],
  [[150, 200, 220], [90, 166, 196], [177, 213, 227], 3],
  [[120, 80, 60], [95, 61, 44], [130, 88, 67], 3],
  [[20, 30, 80], [13, 22, 64], [23, 34, 86], 3],
  [[255, 180, 200], [255, 79, 122], [254, 221, 230], 5],
  [[255, 59, 48], [224, 26, 21], [251, 89, 80], 11],
];

describe("tintRange", () => {
  const range = (tint: number[], dark: boolean) =>
    tintRange([...tint.map(v => v / 255), 1] as unknown as Parameters<typeof tintRange>[0], dark).map(c => c.map(v => 255 * v));

  it("matches Apple's tinted glass over black and over white", () => {
    for (const [tint, light, dark, within] of measured) {
      const [overBlack, overWhite] = range(tint, false);
      const [darkOverBlack, darkOverWhite] = range(tint, true);
      for (const c of [0, 1, 2]) {
        expect(Math.abs(overBlack[c] - light[c]), `light ${tint}, channel ${c}`).toBeLessThanOrEqual(within);
        expect(Math.abs(darkOverWhite[c] - dark[c]), `dark ${tint}, channel ${c}`).toBeLessThanOrEqual(within);
        // The tint itself lies at the other end.
        expect(overWhite[c]).toBeCloseTo(tint[c]);
        expect(darkOverBlack[c]).toBeCloseTo(tint[c]);
      }
    }
  });

  it("holds a grey tint still", () => {
    for (const grey of [0, 128, 255]) for (const dark of [false, true])
      for (const end of range([grey, grey, grey], dark)) for (const c of end) expect(c).toBeCloseTo(grey);
  });
});
