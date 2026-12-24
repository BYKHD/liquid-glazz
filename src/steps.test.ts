import { expect, it } from "vitest";
import { nearestStep, sampleSteps } from "./steps";

it("shows the ready step nearest the motion's time", () => {
  const all = Array(9).fill(true);
  expect(nearestStep(0, 400, all)).toBe(0);
  expect(nearestStep(140, 400, all)).toBe(3);
  expect(nearestStep(900, 400, all)).toBe(8);
  const some = [true, false, false, false, false, false, true, false, false];
  expect(nearestStep(140, 400, some)).toBe(0);
  expect(nearestStep(260, 400, some)).toBe(6);
  expect(nearestStep(400, 400, some)).toBe(6);
  expect(nearestStep(100, 400, Array(9).fill(false))).toBe(-1);
});

it("samples ahead from each animation's own time, then restores and plays", () => {
  const animation = (currentTime: number, endTime: number) => ({
    currentTime, playing: true,
    effect: { getComputedTiming: () => ({ endTime }) },
    pause() { this.playing = false; },
    play() { this.playing = true; },
  });
  // One started 100 ms earlier: both are sampled at the same moments ahead.
  const late = animation(0, 400);
  const early = animation(100, 400);
  const sampled = sampleSteps([late, early] as unknown as Animation[], () => [late.currentTime, early.currentTime, late.playing], 4)!;
  expect(sampled.shapes).toEqual([[100, 200, false], [200, 300, false], [300, 400, false], [400, 500, false]]);
  expect(sampled.clock).toBe(late);
  expect([sampled.from, sampled.span]).toEqual([0, 400]);
  expect([late.currentTime, early.currentTime, late.playing, early.playing]).toEqual([0, 100, true, true]);
});
