import { expect, test } from "vitest";
import { carriedByLoupe, registerLoupe } from "./loupe-copy";
import { autoCap, copyResolution } from "./resolution";

test.each([
  // A 370 pt regular bar on the 3× phone, and the same bar on a 2× Mac.
  [30, 3, 1, false],
  [64, 3, 2 / 3, false],
  [67, 3, 2 / 3, false],
  [68, 3, 0.5, false],
  [120, 3, 0.5, false],
  [121, 3, 0.5, true],
  [64, 2, 1, false],
  [120, 2, 2 / 3, false],
] as const)("regular at height %i and ratio %i picks %f (over budget: %s)", (height, ratio, share, overBudget) => {
  expect(copyResolution("auto", 370 * height, ratio, "regular")).toEqual({ share, overBudget });
});

test("the budget is inclusive and depends on the material", () => {
  expect(copyResolution("auto", 25_000, 2, "regular")).toEqual({ share: 1, overBudget: false });
  expect(copyResolution("auto", 370 * 79, 3, "clear").share).toBe(1);
  expect(copyResolution("auto", 370 * 80, 3, "clear").share).toBe(2 / 3);
});

test("a loupe's automatic share stops at 2/3, an explicit one does not", () => {
  expect(copyResolution("auto", 98 * 54, 3, "clear", autoCap.loupe).share).toBe(2 / 3);
  expect(copyResolution("auto", 1_000_000, 3, "clear", autoCap.loupe)).toEqual({ share: 0.5, overBudget: true });
  expect(copyResolution(1, 98 * 54, 3, "clear", autoCap.loupe).share).toBe(1);
});

test.each([[-1, 0.25], [0.37, 0.37], [2, 1]])("an explicit share %f clamps to %f independently of area", (input, share) => {
  expect(copyResolution(input, 1_000_000, 3, "regular")).toEqual({ share, overBudget: false });
});

test("only mounted, overlapping loupes cap an automatic copy share", () => {
  const doc = {};
  const element = (left: number) => ({
    ownerDocument: doc,
    getBoundingClientRect: () => ({ left, right: left + 50, top: 0, bottom: 50 }),
    querySelector: () => null,
  }) as unknown as HTMLElement;
  const group = element(0);
  const share = (resolution: "auto" | number) =>
    copyResolution(resolution, 2500, 2, "regular", carriedByLoupe(group, [group]) ? autoCap.carried : autoCap.group).share;
  const removeFar = registerLoupe(element(50));
  expect(share("auto")).toBe(1);
  const removeNear = registerLoupe(element(49));
  expect(share("auto")).toBe(0.5);
  expect(share(0.8)).toBe(0.8);
  removeNear();
  expect(share("auto")).toBe(1);
  removeFar();
  expect(share("auto")).toBe(1);
});
