import { advanceLoupe, createLoupeLift, loupeMapScale } from "./loupe-lift";
import { expect, test, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { GlassGroup, GlassLoupe } from "./index";
import { leaveLoupe, loupeState, showsSplit, smoothLoupeSpeed, splitDistance, frontSplitCopies, splitCopies, type LoupeState } from "./loupe-state";

test("a loupe is held, leaves for 200 ms, then rests; holding again cancels the exit", () => {
  vi.useFakeTimers();
  try {
    let state: LoupeState = loupeState(false, undefined);
    expect(state).toBeUndefined();
    for (const rehold of [true, false]) {
      state = loupeState(true, state);
      expect(state).toBe("held");
      state = loupeState(false, state);
      expect(state).toBe("leaving");
      const cancel = leaveLoupe(() => { state = undefined; });
      vi.advanceTimersByTime(199);
      expect(state).toBe("leaving");
      if (rehold) {
        state = loupeState(true, state);
        cancel();
      }
      vi.advanceTimersByTime(1);
      expect(state).toBe(rehold ? "held" : undefined);
    }
  } finally { vi.useRealTimers(); }
});

test("the loupe requires exactly one member, including on a slotted track", () => {
  for (const element of [<GlassLoupe><button /><button /></GlassLoupe>,
    <GlassLoupe asChild><nav><button /><button /></nav></GlassLoupe>]) {
    expect(() => renderToString(element)).toThrow(/GlassLoupe requires a single child/);
  }
});

test("a loupe draws its foreground inside its surface, hidden and inert, and nothing without one", () => {
  const html = renderToString(<GlassLoupe held foreground={<span className="front">Search</span>}><div /></GlassLoupe>);
  const surface = html.slice(html.indexOf("data-glass-surface"));
  expect(surface).toMatch(/aria-hidden="true"/);
  expect(surface).toMatch(/data-glass-foreground=""[^>]*><div data-glass-foreground-content=""><span class="front">Search<\/span>/);
  expect(renderToString(<GlassLoupe held><div /></GlassLoupe>)).not.toMatch(/data-glass-foreground/);
});

test("a loupe cannot be inside a GlassGroup", () => {
  expect(() => renderToString(<GlassGroup><GlassLoupe><button /></GlassLoupe></GlassGroup>)).toThrow(/outside a GlassGroup/);
});

test("colour split spans scale with height, reach the moving level by 100 pt/s", () => {
  expect(splitDistance(73, 0)).toBeCloseTo(10.22);
  expect(splitDistance(73, 100)).toBeCloseTo(13.87);
  expect(splitDistance(100, 1200)).toBeCloseTo(19);
});

test("only a held or leaving loupe splits, and Reduce Motion suppresses both", () => {
  for (const state of [undefined, "rest", "held", "leaving"] as const) {
    expect(showsSplit(state, false)).toBe(state === "held" || state === "leaving");
    expect(showsSplit(state, true)).toBe(false);
  }
});

test("starting and stopping follow a 100 ms time constant, independently of frame rate", () => {
  const one = smoothLoupeSpeed(0, 10, 100);
  expect(one).toBeCloseTo(100 * (1 - Math.exp(-1)));
  expect(smoothLoupeSpeed(smoothLoupeSpeed(0, 5, 50), 5, 50)).toBeCloseTo(one);
  expect(smoothLoupeSpeed(one, 0, 100)).toBeCloseTo(one / Math.E);
  expect(splitDistance(100, one)).toBeCloseTo(14 + 5 * (1 - Math.exp(-1)));
});

test("lift overshoots, settles at the held size, and unlifts critically through the fade", () => {
  const motion = createLoupeLift();
  const tick = (phase: "held" | "leaving") => advanceLoupe(motion, phase, false, 0, 1 / 120);
  const lift = Array.from({ length: 120 }, () => tick("held"));
  expect(lift[0].progress).toBeGreaterThan(0);
  expect(Math.max(...lift.map(s => s.y))).toBeGreaterThan(1.36);
  expect(lift.at(-1)).toEqual({ x: 1.214, y: 1.352, progress: 1 });
  const exit = Array.from({ length: 24 }, () => tick("leaving").progress);
  expect(exit[0]).toBeLessThan(1);
  expect(exit).toEqual([...exit].sort((a, b) => b - a));
  expect(exit.at(-1)).toBeLessThan(0.01);
  expect(exit.at(-1)).toBeGreaterThanOrEqual(0);
});

test.each([1, -1])("a signed drag (%i) deforms, swings once on stopping, and settles", direction => {
  const motion = createLoupeLift();
  const run = (v: number, frames: number) => Array.from({ length: frames }, () =>
    advanceLoupe(motion, "held", false, v * direction, 1 / 120));
  const held = run(0, 120).at(-1)!;
  const drag = run(1200, 30).at(-1)!;
  expect((drag.x - held.x) * direction).toBeGreaterThan(0.05);
  expect((held.y - drag.y) * direction).toBeGreaterThan(0.15);
  const exit = run(0, 240).map(s => direction * (s.y - held.y));
  expect(Math.max(...exit)).toBeGreaterThan(0.1);
  // Count visible excursions beyond 2% into the opposite shape.
  expect(exit.filter((v, i) => v > 0.02 && (exit[i - 1] ?? 0) <= 0.02)).toHaveLength(1);
  expect(exit.at(-1)).toBeCloseTo(0, 2);
  expect(run(1200, 240).at(-1)!.y).toBeCloseTo(held.y, 2);
});

test("extreme motion reaches both squash limits and fits the warm maps", () => {
  const motion = createLoupeLift(), built = loupeMapScale();
  for (const direction of [1, -1]) {
    const samples = Array.from({ length: 90 }, () => {
      const size = advanceLoupe(motion, "held", false, direction * 1e7, 1 / 120);
      expect(size.x).toBeLessThan(built.x);
      expect(size.y).toBeLessThan(built.y);
      return motion.squash.position;
    });
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(-0.3);
    expect(Math.max(...samples)).toBeLessThanOrEqual(0.32);
    expect(samples).toContain(direction === 1 ? 0.32 : -0.3);
  }
});

test("Reduce Motion takes held size immediately and holds it through the fade, without squash", () => {
  const motion = createLoupeLift();
  for (const phase of ["held", "leaving"] as const) {
    expect(advanceLoupe(motion, phase, true, 2000, 0)).toEqual({ x: 1.214, y: 1.352, progress: 1 });
    expect(showsSplit(phase, true)).toBe(false);
  }
  expect(advanceLoupe(motion, "rest", true, 0, 0)).toEqual({ x: 1, y: 1, progress: 0 });
});

test("a knob's held scale sets the settled size and the warm maps' headroom", () => {
  const knob = { x: 1.56, y: 1.55 }, motion = createLoupeLift();
  const lift = Array.from({ length: 120 }, () => advanceLoupe(motion, "held", false, 0, 1 / 120, undefined, knob));
  expect(lift.at(-1)).toEqual({ ...knob, progress: 1 });
  const built = loupeMapScale(undefined, knob), bar = loupeMapScale();
  expect(built.x / bar.x).toBeCloseTo(1.56 / 1.214);
  expect(built.y / bar.y).toBeCloseTo(1.55 / 1.352);
  for (let i = 0; i < 90; i++) {
    const size = advanceLoupe(motion, "held", false, 1e7, 1 / 120, undefined, knob);
    expect(size.x).toBeLessThan(built.x);
    expect(size.y).toBeLessThan(built.y);
  }
});

test("a long frame advances the whole squash model by at most 50 ms", () => {
  // A 120 ms frame (jank) must act as a 50 ms one on every part of the model,
  // or the high-pass decays on the wall clock while the spring lags behind it.
  const run = (dt: number) => {
    const motion = createLoupeLift();
    for (let i = 0; i < 60; i++) advanceLoupe(motion, "held", false, 0, 1 / 60);
    return Array.from({ length: 4 }, () => advanceLoupe(motion, "held", false, 1000, dt).y);
  };
  expect(run(0.12)).toEqual(run(0.05));
});

test("the split's copies add up to the whole colour, and seven match Apple's line", () => {
  for (const copies of [splitCopies, frontSplitCopies]) for (const channel of [0, 1, 2]) {
    expect(copies.reduce((sum, [, weights]) => sum + weights[channel], 0)).toBeCloseTo(1, 10);
  }
  // Each copy of a black line over 236 grey (held, iOS 26.2).
  const apple = [[155, 235, 236], [182, 216, 236], [209, 199, 236], [163, 108, 162], [236, 199, 209], [236, 217, 182], [236, 235, 154]];
  splitCopies.slice().sort((a, b) => a[0] - b[0]).forEach(([, weights], i) => weights.forEach((weight, channel) =>
    expect(Math.abs(236 * (1 - weight) - apple[i][channel])).toBeLessThan(3)));
});
