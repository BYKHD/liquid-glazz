import { describe, expect, it } from "vitest";
import { groupBox } from "./geometry";
import { bendOf, bevel, foldShift, displacementMaps, displacementScale } from "./maps";

const first = { x: 10, y: 36, w: 96, h: 64, r: 32 };
const second = { x: 108, y: 20, w: 80, h: 48, r: 16 };

describe("measured group geometry", () => {
  it("spans all visible border boxes with room for the union and expresses members in surface coordinates", () => {
    const box = groupBox([first, second, { ...first, x: 999, w: 0 }], 8, 3)!;
    expect(box).toMatchObject({
      left: 7, top: 17, shape: { width: 184, height: 86, spacing: 8, density: 3,
        members: [{ ...first, x: 3, y: 19 }, { ...second, x: 101, y: 3 }] },
    });
    expect(groupBox([first], 8, 3)).toMatchObject({ left: 10, top: 36, shape: { width: 96, height: 64 } });
    expect(groupBox([], 8, 3)).toBeNull();
  });

  it("keys relative geometry, size, spacing and density independently of surface position", () => {
    const members = [first, second];
    const key = groupBox(members, 8, 3)!.key;
    expect(groupBox(members.map(m => ({ ...m, x: m.x + 11, y: m.y - 9 })), 8, 3)!.key).toBe(key);
    for (const change of [{ x: 104 }, { y: 22 }, { r: 12 }, { w: 75 }, { h: 50 }]) {
      expect(groupBox([first, { ...second, ...change }], 8, 3)!.key).not.toBe(key);
    }
    expect(groupBox(members, 9, 3)!.key).not.toBe(key);
    expect(groupBox(members, 8, 2)!.key).not.toBe(key);
  });

  it("keys clear glass apart from regular, and leaves regular keys as they were", () => {
    const regular = groupBox([first, second], 8, 3)!;
    const clear = groupBox([first, second], 8, 3, true)!;
    expect(regular.shape).not.toHaveProperty("clear");
    expect(clear.shape.clear).toBe(true);
    expect(clear.key).not.toBe(regular.key);
  });

  it("keys a loupe's foreground bend apart, and leaves keys without one as they were", () => {
    const plain = groupBox([first], 8, 3)!;
    const front = groupBox([first], 8, 3, false, undefined, [0.15, 0.17])!;
    expect(plain.shape).not.toHaveProperty("foreground");
    expect(front.shape.foreground).toEqual([0.15, 0.17]);
    expect(front.key).not.toBe(plain.key);
    expect(groupBox([first], 8, 3, false, undefined, [0.2, 0.17])!.key).not.toBe(front.key);
  });
});

describe("bend of a variant", () => {
  it("uses the variant scales up to their shared caps and accepts the loupe’s bend", () => {
    const capsule = [{ x: 0, y: 0, w: 200, h: 64, r: 32 }];
    expect(bendOf(capsule)).toMatchObject({ size: 64, amount: 32, depth: 16 });
    expect(bendOf(capsule, true)).toMatchObject({ size: 64, amount: 41.6, depth: 20 });
    const tall = [{ x: 0, y: 0, w: 200, h: 200, r: 24 }];
    expect(bendOf(tall, true)).toMatchObject({ amount: 60, depth: 20 });
    expect(bendOf(capsule, true, [0.1, 0.14])).toMatchObject({ amount: 6.4, depth: 8.96 });
  });
});

describe("held bends in drawn points", () => {
  const x = 0.8, y = 0.75;
  const bend = (height: number, profile: "fold" | "bevel") =>
    bendOf([{ ...first, h: height / y }], true, { profile, x, y });

  it("keeps the fold in absolute points and returns through each measured tail", () => {
    for (const [h, end] of [[44, 22], [58.335, 20], [72.67, 18]]) {
      const { amount, depth, loupe } = bend(h, "fold");
      expect(depth).toBeCloseTo(end);
      expect(foldShift(2.9, depth) + 2.9).toBeCloseTo(0.3);
      expect(foldShift(end, depth)).toBeCloseTo(0);
      const limit = displacementScale(amount, loupe) / 2;
      for (let t = 0; t < end; t += 0.1) expect(Math.abs(foldShift(t, depth)) / y).toBeLessThanOrEqual(limit);
      // Across every join the displacement and its first derivative are continuous.
      for (const t of [2.9, 8.3, 10, end - 2, end]) {
        const dt = 1e-4, mid = foldShift(t, depth);
        expect((mid - foldShift(t - dt, depth)) / dt).toBeCloseTo((foldShift(t + dt, depth) - mid) / dt, 3);
      }
    }
    expect(foldShift(20, bend(44, "fold").depth)).toBeCloseTo(-0.9);
    expect(foldShift(20, bend(73, "fold").depth)).toBe(0);
  });

  // Green source depths in device px (3 to a point) under Apple's held tab lens on
  // iOS 27.0, by output depth.
  it.each([
    ["top", { 2: 10.8, 3: 6.3, 4: 3.7, 6: 2.2, 8: 1.9, 10: 1.2, 12: 1.3, 14: 3.4, 16: 3.4, 18: 6, 20: 8.4, 22: 11.2 }],
    ["bottom", { 1: 11.1, 2: 6, 3: 3.2, 4: 1.6, 6: 0.7, 8: 0, 10: 0.6, 12: 1.1, 14: 2, 16: 4.1, 18: 6.4, 20: 8.2 }],
    ["end", { 1: 8.2, 3: 5.1, 4: 4.7, 6: 2.6, 8: 1.5, 10: 0.5, 12: 1.5, 14: 2.6, 16: 4.4, 18: 5.8, 20: 9.2, 22: 10.1 }],
  ] as const)("folds the %s rim as Apple's does", (_, source) => {
    const { depth } = bend(73, "fold");
    const misses = Object.entries(source).map(([t, s]) => 3 * (foldShift(+t / 3, depth) + +t / 3) - s);
    expect(Math.sqrt(misses.reduce((sum, miss) => sum + miss * miss, 0) / misses.length)).toBeLessThan(1.5);
  });

  it("reads the one fold at the ends and at the straight rims", () => {
    const { amount, depth, loupe, size } = bend(73, "fold");
    // Four samples 3 held points inside left, right, top and bottom.
    const field = {
      width: 4, height: 1, scale: 1,
      distance: Float32Array.of(-3 / x, -3 / x, -3 / y, -3 / y),
      normalX: Float32Array.of(-1, 1, 0, 0), normalY: Float32Array.of(0, 0, -1, 1),
      steepness: Float32Array.of(1, 1, 1, 1),
    };
    const maps = displacementMaps(field, amount, depth, true, loupe, size);
    const encoded = (shift: number) => Math.round(255 * (0.5 + shift / maps.filterScale));
    const side = foldShift(3 - 1 / 6, depth) / x;
    const straight = foldShift(3 - 1 / 6, depth) / y;
    expect([maps.x.data[0], maps.x.data[4]]).toEqual([encoded(side), encoded(-side)]);
    expect([maps.y.data[8], maps.y.data[12]]).toEqual([encoded(straight), encoded(-straight)]);
  });

  // Apple's held slider knob, 37.1 pt tall (iOS 27.0): inward shift by depth, in points.
  // Half a device pixel in where the outline is read moves these misses by up to 0.2 pt.
  it.each([
    ["top", { 1.33: 4.78, 2: 3.35, 2.67: 2.64, 3.33: 1.61, 4: 0.99, 4.67: 0.32, 6: -0.22, 8: 0.13 }],
    ["bottom", { 1.13: 4.92, 1.8: 3.56, 2.47: 2.51, 3.13: 1.85, 3.8: 1.22, 5.13: 0.29, 6.47: 0.05 }],
    ["end", { 1.17: 4.19, 1.83: 3, 2.5: 1.96, 3.17: 1.22, 3.83: 0.85, 4.5: 0.34, 5.83: 0.04, 7.17: 0.15 }],
  ] as const)("bends the knob's %s inward as Apple's does", (_, shifts) => {
    const { amount, depth } = bend(37.1, "bevel");
    const misses = Object.entries(shifts).map(([t, shift]) => amount * bevel(-t, depth) - shift);
    expect(Math.sqrt(misses.reduce((sum, miss) => sum + miss * miss, 0) / misses.length)).toBeLessThan(0.5);
  });

  it("scales the inward knob bevel with held height", () => {
    for (const height of [37.3, 73, 140]) {
      const { amount, depth } = bend(height, "bevel");
      expect(amount).toBeCloseTo(0.3 * height);
      expect(depth).toBeCloseTo(0.18 * height);
    }
    const { size, amount, depth, loupe } = bend(37.1, "bevel");
    // WebKit misplaces the copy past a scale of about the knob's side.
    expect(displacementScale(amount, loupe, size)).toBeLessThan(0.9 * size);
    const fold = bend(73, "fold");
    expect(displacementScale(fold.amount, fold.loupe, fold.size)).toBeCloseTo(2 * fold.amount / y);
  });
});

describe("measurement noise", () => {
  it("keeps one key when a transformed box differs only in its last bits", () => {
    const a = groupBox([{ x: 10.000003, y: 4, w: 103.99998474121094, h: 72.800048828125, r: 36.4 }], 8, 3)!;
    const b = groupBox([{ x: 57.25, y: 4, w: 103.99999237060547, h: 72.80001, r: 36.40001 }], 8, 3)!;
    expect(b.key).toBe(a.key);
    expect(b.left - a.left).toBeCloseTo(47.25, 2);
  });

  it("keeps one key when several members move together by less than the rounding step", () => {
    const pair = (dx: number) => groupBox([
      { x: dx, y: 0, w: 80, h: 64, r: 32 },
      { x: 100.015625 + dx, y: 0, w: 80, h: 64, r: 32 },
    ], 8, 3)!.key;
    expect(pair(1 / 128)).toBe(pair(0));
  });
});

describe("bend against the iOS 27.0 phase measurements", () => {
  // Mean of four normal rays at a 24 pt stripe period. For regular at 140 pt
  // use the ends, where the fine grating survives the frost near the rim.
  const depths = [3.5 / 3, 2, 3, 5, 8, 12, 16, 20];
  const apple: Array<[clear: boolean, height: number, shifts: number[]]> = [
    [false, 44, [12.2, 9.3, 6.9, 3.6, 0.8, 0, 0, 0]],
    [false, 62, [19.2, 15.8, 12.7, 8.2, 3.9, 0.8, 0, 0]],
    [false, 100, [33.4, 28.2, 23.7, 16.8, 9.9, 4.1, 1.0, 0]],
    [false, 140, [39.4, 33.7, 28.7, 20.2, 11.8, 5.0, 1.4, -0.1]],
    [true, 44, [17.8, 14.7, 11.9, 7.8, 3.8, 0.9, 0, 0]],
    [true, 62, [26.7, 22.7, 19.1, 13.7, 8.1, 3.4, 0.8, 0]],
    [true, 100, [39.9, 33.9, 28.5, 20.4, 12.0, 5.0, 1.2, 0]],
    [true, 140, [40.0, 34.0, 28.5, 20.4, 12.1, 5.0, 1.2, 0]],
  ];

  it.each(apple)("follows Apple's bend (clear %s) at %i pt", (clear, h, shifts) => {
    const { amount, depth } = bendOf([{ x: 0, y: 0, w: 400, h, r: h / 2 }], clear);
    depths.forEach((t, i) => expect(Math.abs(amount * bevel(-t, depth) - shifts[i])).toBeLessThan(0.8));
  });
});
