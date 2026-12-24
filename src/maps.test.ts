import { describe, expect, it } from "vitest";
import { sampleField } from "./field";
import { displacementMaps, interiorMask, rimMask, splitMap, type MapImage } from "./maps";

// A 160 × 96 pt capsule at 2 px per pt, bent by a 20 pt bevel 16 pt deep.
const field = sampleField([{ x: 0, y: 0, w: 160, h: 96, r: 48 }], 8, 160, 96, 2);
const bend = displacementMaps(field, 20, 16);
const mask = rimMask(bend.x, 0, bend.y, 0);
const alpha = (map: MapImage, xPt: number, yPt: number) =>
  map.data[(Math.floor(yPt * 2) * map.width + Math.floor(xPt * 2)) * 4 + 3];

describe("a loupe foreground's rim mask", () => {
  it("is fully blurred at the outline and sharp beyond the bent band", () => {
    expect(alpha(mask, 80, 0.5)).toBeGreaterThan(240);
    expect(alpha(mask, 80, 48)).toBe(0);
    expect(alpha(mask, 80, 20)).toBe(0);
  });

  it("fades without rising from the outline to the band's depth, on a straight rim and an end", () => {
    for (const at of [(d: number) => [80, d], (d: number) => [d, 48]] as const) {
      const row = Array.from({ length: 34 }, (_, i) => alpha(mask, ...(at(0.5 + i * 0.5) as [number, number])));
      for (let i = 1; i < row.length; i++) expect(row[i]).toBeLessThanOrEqual(row[i - 1]);
      // Linear in depth: about half blurred halfway through the band.
      expect(alpha(mask, ...(at(8) as [number, number]))).toBeGreaterThan(90);
      expect(alpha(mask, ...(at(8) as [number, number]))).toBeLessThan(165);
    }
  });

  it("reads a packed map's red and green channels as the two grey maps", () => {
    const packed = { ...bend.x, data: bend.x.data.map((v, p) => p % 4 === 1 ? bend.y.data[p] : v) };
    expect(rimMask(packed, 0, packed, 1).data).toEqual(mask.data);
  });
});

describe("a fold's colour split map", () => {
  const split = splitMap(bend.x, 0, bend.y, 0);
  const at = (xPt: number, yPt: number) => {
    const p = (Math.floor(yPt * 2) * split.width + Math.floor(xPt * 2)) * 4;
    return [split.data[p] / 255 - 0.5, split.data[p + 1] / 255 - 0.5];
  };
  it("keeps one span through the outer half of the bevel, along the normal, and none past its depth", () => {
    for (const d of [0.5, 2, 4, 6, 8]) {
      expect(at(80, d)[1]).toBeCloseTo(0.415, 1);
      expect(at(80, 96 - d)[1]).toBeCloseTo(-0.415, 1);
      expect(at(d, 48)[0]).toBeCloseTo(0.415, 1);
      expect(Math.abs(at(80, d)[0])).toBeLessThan(0.03);
    }
    for (const d of [15, 30, 48]) expect(Math.hypot(...at(80, d))).toBeLessThan(0.004);
  });
});

it("lightens the lens's middle and leaves the rim's band alone", () => {
  const inside = interiorMask(bend.x, 0, bend.y, 0).data;
  for (let p = 3; p < inside.length; p += 4)
    expect(Math.abs(inside[p] - Math.max(0, 255 - 2.2 * mask.data[p]))).toBeLessThanOrEqual(1);
  expect([Math.min(...inside.filter((_, i) => i % 4 === 3)), Math.max(...inside.filter((_, i) => i % 4 === 3))]).toEqual([0, 255]);
});
