// During the exit the member and its clear surface stay mounted together.
export type LoupeState = "held" | "leaving" | undefined;
export const exitMs = 200;

export function loupeState(held: boolean, previous: LoupeState): LoupeState {
  return held ? "held" : previous === "held" ? "leaving" : previous;
}

export function leaveLoupe(atRest: () => void) {
  const timer = setTimeout(atRest, exitMs);
  return () => clearTimeout(timer);
}

/** Low-pass the measured centre speed (pt/s), with the same response at any frame rate. */
export function smoothLoupeSpeed(previous: number, travel: number, elapsedMs: number) {
  if (elapsedMs <= 0) return previous;
  const measured = travel * 1000 / elapsedMs;
  return previous + (measured - previous) * -Math.expm1(-elapsedMs / 100);
}

export function showsSplit(state: LoupeState | "rest", reducedMotion: boolean) {
  return !reducedMotion && (state === "held" || state === "leaving");
}

/** Peak red-to-blue span in points. The lift ramps this level into the filter. */
export function splitDistance(height: number, speed: number) {
  return height * (0.14 + 0.05 * Math.min(speed / 100, 1));
}

/**
 * Apple's split draws a line as seven evenly spaced copies. Their colours, read
 * off one black line under the held lens at both ends of the drag, fit one set
 * of weights within 2 levels: red rises 1:2:3 to one side, blue mirrors it, green
 * is the triangle between them, and 31% of the light is not split at all.
 */
const spread = 0.69;
export type SplitCopy = readonly [at: number, weights: readonly [red: number, green: number, blue: number]];
/** Each copy's place, from -1 to 1 across the span, and its share of each colour. The middle copy is first. */
export const splitCopies: SplitCopy[] = [0, -3, -2, -1, 1, 2, 3].map(tap => [tap / 3, [
  (tap ? 0 : 1 - spread) + spread * Math.max(0, -tap) / 6,
  (tap ? 0 : 1 - spread) + spread * Math.max(0, 3 - Math.abs(tap)) / 9,
  (tap ? 0 : 1 - spread) + spread * Math.max(0, tap) / 6,
]]);
/** The same split in three copies, red and blue at the mean place of theirs. For the
 * foreground, whose rim is blurred: seven copies of it cost Safari its frame rate. */
export const frontSplitCopies: SplitCopy[] = [
  [0, [1 - spread, 1, 1 - spread]], [-7 / 9, [spread, 0, 0]], [7 / 9, [0, 0, spread]],
];
