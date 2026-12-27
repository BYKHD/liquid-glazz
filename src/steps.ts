// Steps of a page-driven motion on the copy path: the members'
// running animations sampled ahead, so the glass can follow a motion whose maps
// WebKit cannot build every frame. No React.

import type { liftSettings } from "./loupe-lift";
import { classify } from "./motion";

export const STEPS = 8;

// Internal instruments for measuring the library: switches for control trials and
// pacing counters. Not exported, not public API, and free to change or go.
export const experiments = {
  /** False stops the copy path's per-frame builds for a held loupe. Other groups always use steps. */
  followScript: true,
  liftSettings: undefined as typeof liftSettings | undefined,
  disableSplit: false,
  /** Receives the time of each split update (measurement and SVG writes), in ms. */
  recordSplit: null as null | ((ms: number) => void),
  /** Overrides the loupe's bend with a plain bevel, as shares of its map size. */
  lens: null as null | { shift: number; bevel: number },
  /** Per-frame builds: the synchronous draw, and the wait for the GPU, the encode and the decode, in ms. */
  builds: [] as Array<[build: number, decode: number]>,
  record(build: number, decode: number) {
    if (this.builds.push([build, decode]) > 2000) this.builds.shift();
  },
  /** The copy's per-frame follow loop (reads and writes), in ms. */
  follow: [] as number[],
  recordFollow(ms: number) {
    if (this.follow.push(ms) > 2000) this.follow.shift();
  },
};

/** The running, finite animations that move or resize a member. */
export function movingAnimations(members: HTMLElement[]) {
  return members.flatMap(member => member.getAnimations()
    .filter(animation => animation.playState === "running" && classify(animation, member) === "finite"));
}

export interface Sampled<T> {
  /** Shapes at 1 / count … count / count of the time left; the shape on screen is step 0. */
  shapes: T[];
  /** The animation that ends last, and its time when sampled: elapsed time is measured on it. */
  clock: Animation;
  from: number;
  span: number;
}

/**
 * Seeks the animations to `count` evenly spaced times ahead, measures each, and
 * restores and plays them, all in this task, so the page never paints a sought
 * shape and its motion is not held back. Each keeps its own offset, so motions
 * that started at different times stay in step. Paused while seeking: WebKit
 * retires a running transition sought to its end and starts a new one.
 */
export function sampleSteps<T>(animations: Animation[], measure: () => T, count = STEPS): Sampled<T> | null {
  if (!animations.length) return null;
  const saved = animations.map(animation => Number(animation.currentTime ?? 0));
  const left = animations.map((animation, i) => Number(animation.effect?.getComputedTiming().endTime) - saved[i]);
  const span = Math.max(...left);
  if (!(span > 0) || !Number.isFinite(span)) return null;
  const clock = left.indexOf(span);
  for (const animation of animations) animation.pause();
  const shapes: T[] = [];
  try {
    for (let k = 1; k <= count; k++) {
      animations.forEach((animation, i) => { animation.currentTime = saved[i] + k * span / count; });
      shapes.push(measure());
    }
  } finally {
    animations.forEach((animation, i) => {
      animation.currentTime = saved[i];
      animation.play();
    });
  }
  return { shapes, clock: animations[clock], from: saved[clock], span };
}

/** The ready step nearest `elapsed` of `span`, where step 0 is the start; -1 if none is ready. */
export function nearestStep(elapsed: number, span: number, ready: boolean[]) {
  const count = ready.length - 1;
  const at = Math.min(Math.max(Math.round(elapsed / span * count), 0), count);
  for (let d = 0; d <= count; d++) {
    if (ready[at - d]) return at - d;
    if (ready[at + d]) return at + d;
  }
  return -1;
}
