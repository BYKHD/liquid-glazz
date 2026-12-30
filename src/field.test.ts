import { describe, expect, it } from "vitest";
import { groupDistance, memberDistance, sampleField, smoothMin, type Member } from "./field";
import { bevel, coverageMap, displacementMaps } from "./maps";

const capsule: Member = { x: 0, y: 0, w: 200, h: 64, r: 32 };

describe("memberDistance", () => {
  it("gives a capsule exact circular ends", () => {
    expect(memberDistance(capsule, 200, 32)).toBeCloseTo(0);
    const diagonal = 32 * Math.SQRT1_2;
    expect(memberDistance(capsule, 168 + diagonal, 32 + diagonal)).toBeCloseTo(0);
    expect(memberDistance(capsule, 168 + 10, 32)).toBeCloseTo(-22);
    expect(memberDistance(capsule, 100, 32)).toBeCloseTo(-32);
    expect(memberDistance(capsule, 100, -5)).toBeCloseTo(5);
  });

  it("eases a capsule's ends into its long sides, as Apple's do", () => {
    // Apple's 108 x 54 pt capsule on iOS 27.0: how far in from its end the outline is, by depth below the top.
    const button: Member = { x: 0, y: 0, w: 108, h: 54, r: 27 };
    for (const [depth, inset] of [[0.5, 26.3], [1, 21.8], [2, 17.5], [3, 14.9], [4, 13], [8, 7.8], [16, 2.4]]) {
      expect(Math.abs(memberDistance(button, inset, depth)), `${depth} pt down`).toBeLessThan(0.25);
    }
    // A tall one eases along its height instead, and a circle has nothing to ease into.
    expect(memberDistance({ ...button, w: 54, h: 108 }, 1, 22.2)).toBeCloseTo(memberDistance(button, 22.2, 1));
    const circle: Member = { x: 0, y: 0, w: 54, h: 54, r: 27 };
    for (const angle of [0.1, 0.5, 1, 1.4]) expect(memberDistance(circle, 27 - 27 * Math.cos(angle), 27 - 27 * Math.sin(angle))).toBeCloseTo(0);
  });

  it("starts a continuous corner 1.52866 r from the corner", () => {
    const box: Member = { x: 0, y: 0, w: 300, h: 300, r: 40 };
    const extent = 1.52866 * 40;
    // On the straight edge just before the corner zone, and on the diagonal where a circle would be.
    expect(memberDistance(box, 300 - extent - 1, 300)).toBeCloseTo(0);
    const inset = 40 * (1 - Math.SQRT1_2);
    expect(memberDistance(box, 300 - inset, 300 - inset)).toBeCloseTo(0);
    // A circular arc would already have left the edge here; the continuous corner has barely moved.
    expect(memberDistance(box, 300 - 40, 300)).toBeGreaterThan(0);
    expect(memberDistance(box, 300 - 40, 300)).toBeLessThan(1.5);
  });
});

describe("smooth union", () => {
  it("pulls the midpoint of a gap in by a quarter of the spacing", () => {
    expect(smoothMin(3, 3, 8)).toBeCloseTo(1);
    expect(smoothMin(3, 20, 8)).toBe(3);
  });

  it("bridges two members once the gap is under half the spacing", () => {
    const pair = (gap: number): Member[] => [capsule, { ...capsule, x: 200 + gap }];
    expect(groupDistance(pair(6), 8, 203, 32)).toBeGreaterThan(0);
    expect(groupDistance(pair(3), 8, 201.5, 32)).toBeLessThan(0);
  });
  it("does not bulge where overlapping members share a straight edge", () => {
    const pair: Member[] = [capsule, { ...capsule, x: 100 }];
    expect(groupDistance(pair, 8, 150, 0)).toBeCloseTo(0);
    expect(groupDistance(pair, 8, 150, 64)).toBeCloseTo(0);
  });

  it("matches the neck heights measured on Apple's glass", () => {
    // Two 140 x 64 capsules, spacing 8. Height of the merged outline at the midline, in points,
    // read off a native SwiftUI app on macOS 27.3 (plus 1 pt for the two antialiased edges).
    const measured: [gap: number, height: number][] = [[3, 12], [0, 23], [-4, 32], [-10, 40.5], [-20, 50], [-30, 57], [-45, 62], [-60, 64]];
    for (const [gap, height] of measured) {
      const pair: Member[] = [{ x: 0, y: 0, w: 140, h: 64, r: 32 }, { x: 140 + gap, y: 0, w: 140, h: 64, r: 32 }];
      let inside = 0;
      for (let y = -12; y <= 76; y += 0.05) if (groupDistance(pair, 8, 140 + gap / 2, y) < 0) inside += 0.05;
      expect(Math.abs(inside - height), `gap ${gap}: ${inside.toFixed(1)} against ${height}`).toBeLessThan(1.5);
    }
  });
});

describe("maps", () => {
  const field = sampleField([capsule], 8, 200, 64, 2);

  it("samples a unit-gradient field with outward normals", () => {
    const at = 20 * field.width + 200; // (100.25, 10.25): under the top edge
    expect(field.distance[at]).toBeCloseTo(-10.25);
    expect(field.normalY[at]).toBeCloseTo(-1);
    expect(field.steepness[at]).toBeCloseTo(1);
  });

  it("shifts the rim inward and leaves the interior alone", () => {
    expect(bevel(0, 16)).toBe(1);
    expect(bevel(-16, 16)).toBe(0);
    const maps = displacementMaps(field, 32, 16);
    const rim = (0 * field.width + 200) * 4; // top rim: reads from below
    expect(maps.x.data[rim]).toBe(128);
    expect(maps.y.data[rim]).toBeGreaterThan(225); // a quarter point inside, the bevel has already dropped to 0.82
    const middle = (64 * field.width + 200) * 4;
    expect(maps.y.data[middle]).toBe(128);
  });

  it("keeps each displacement map a neutral grey", () => {
    // The filter moves x into alpha and keeps y as grey; a coloured map would be converted on wide-gamut displays.
    const { x, y } = displacementMaps(field, 32, 16);
    for (const map of [x, y])
      for (let p = 0; p < map.data.length; p += 4)
        if (map.data[p] !== map.data[p + 1] || map.data[p] !== map.data[p + 2]) throw new Error(`not grey at ${p}`);
  });

  it("covers the inside only", () => {
    const map = coverageMap(field);
    expect(map.data[(64 * field.width + 200) * 4 + 3]).toBe(255);
    expect(map.data[3]).toBe(0); // the corner pixel is outside the capsule's end
  });
});

describe("bend direction", () => {
  // Apple's glass on iOS 27.0: in a corner the bend points
  // away from the centre of a circle of radius a = 1.52866 r tangent to both edges; deeper
  // than a, each side bends straight away from its own edge.
  const box: Member = { x: 0, y: 0, w: 200, h: 120, r: 8 };
  const a = 1.52866 * 8;
  const field = sampleField([box], 8, 200, 120, 3);
  const at = (x: number, y: number) => Math.floor(y * 3) * field.width + Math.floor(x * 3);
  const centre = (x: number) => (Math.floor(x * 3) + 0.5) / 3;

  it("points away from the corner span's centre inside the span", () => {
    for (const [x, y] of [[5, 7.7], [2, 4.9], [8, 10.5], [3, 3]]) {
      const px = centre(x), py = centre(y);
      const length = Math.hypot(px - a, py - a);
      expect(field.normalX[at(x, y)]).toBeCloseTo((px - a) / length, 2);
      expect(field.normalY[at(x, y)]).toBeCloseTo((py - a) / length, 2);
    }
  });

  it("keeps the crease past the span", () => {
    expect(field.normalX[at(14, 16)]).toBeCloseTo(-1);
    expect(field.normalY[at(16, 14)]).toBeCloseTo(-1);
  });

  it("keeps the continuous corner's outline and depth", () => {
    for (const [x, y] of [[5, 7.7], [1, 1], [8, 10.5]])
      expect(field.distance[at(x, y)]).toBeCloseTo(memberDistance(box, centre(x), centre(y)), 1);
  });

  it("leaves a capsule's normals on its own field", () => {
    const capsuleField = sampleField([capsule], 8, 200, 64, 2);
    const o = 4 * capsuleField.width + 380; // (190.25, 2.25): on the right end's arc
    const length = Math.hypot(190.25 - 168, 2.25 - 32);
    expect(capsuleField.normalX[o]).toBeCloseTo((190.25 - 168) / length, 3);
    expect(capsuleField.normalY[o]).toBeCloseTo((2.25 - 32) / length, 3);
  });
});

describe("upsampleField", () => {
  it("draws from a coarse field the maps a fine field draws", async () => {
    const { upsampleField } = await import("./field");
    const { displacementMaps } = await import("./maps");
    // Padded, so the outline never lies on the image's border.
    const a: Member = { ...capsule, x: 3, y: 3 };
    const meanError = (fine: Uint8ClampedArray, other: Uint8ClampedArray, where: (p: number) => boolean, channel: number) => {
      let err = 0;
      let n = 0;
      for (let p = 0; p < fine.length; p += 4) if (where(p)) (n++, (err += Math.abs(fine[p + channel] - other[p + channel])));
      return err / n;
    };
    for (const gap of [-4, 6]) {
      const pair: Member[] = [a, { ...a, x: 203 + gap }];
      const fineField = sampleField(pair, 8, 410, 70, 2);
      const coarse = sampleField(pair, 8, 410, 70, 0.5);
      const up = upsampleField(coarse, 410, 70, 2);
      expect([up.width, up.height]).toEqual([fineField.width, fineField.height]);
      const fine = coverageMap(fineField).data;
      const edge = (p: number) => fine[p + 3] > 0 && fine[p + 3] < 255;
      // Measured 6–8 levels of alpha on the edge; the coarse map, scaled up blockwise, is off by about 70.
      expect(meanError(fine, coverageMap(up).data, edge, 3)).toBeLessThan(12);
      // The bend inside the outline: measured 0.01–0.04 grey levels; the coarse map scaled up blockwise is off by about 4.
      const d = displacementMaps(fineField, 20, 20).y.data;
      const inside = (p: number) => fine[p + 3] === 255;
      expect(meanError(d, displacementMaps(up, 20, 20).y.data, inside, 0)).toBeLessThan(0.5);
    }
  });
});
