// The measured tab-bar lens. Time is in seconds, velocity in CSS px/s.
type Spring = readonly [omega: number, damping: number];
type SpringState = { position: number; velocity: number };
export const liftSettings = {
  lift: [26, 0.7] as Spring, unlift: [40, 1] as Spring,
  squash: [9, 0.45] as Spring, gain: 0.0005, cap: 0.28, tau: 0.2, widthPower: 0.62,
};
export type HeldScale = { x: number; y: number };
/** The held tab-bar lens's growth, the default for every loupe. */
export const heldScale: HeldScale = { x: 1.214, y: 1.352 };
const low = -0.3, high = 0.32;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

export function loupeMapScale(settings = liftSettings, scale = heldScale) {
  // The widest and tallest frames occur on opposite swings. Allow another
  // 3% on each axis for the overshoot of the lift spring.
  return { x: 1.03 * scale.x * (1 - high) ** -settings.widthPower, y: 1.03 * scale.y * (1 - low) };
}

function spring(state: SpringState, target: number, [omega, damping]: Spring, dt: number) {
  const steps = Math.ceil(dt / 0.004);
  for (let i = 0; i < steps; i++) {
    const h = dt / steps;
    state.velocity += (omega ** 2 * (target - state.position) - 2 * damping * omega * state.velocity) * h;
    state.position += state.velocity * h;
  }
  if (Math.abs(state.position - target) < 0.00001 && Math.abs(state.velocity) < 0.0001) {
    state.position = target;
    state.velocity = 0;
  }
}

export function createLoupeLift() {
  return { lift: { position: 0, velocity: 0 }, squash: { position: 0, velocity: 0 }, slowSpeed: 0 };
}

export function advanceLoupe(state: ReturnType<typeof createLoupeLift>, phase: "rest" | "held" | "leaving",
  reduced: boolean, velocity: number, dt: number, settings = liftSettings, scale = heldScale) {
  const { lift, squash } = state;
  if (reduced || phase === "rest") {
    // Keep the full held outline through the opacity-only reduced-motion exit.
    lift.position = phase === "rest" ? 0 : 1;
    lift.velocity = squash.position = squash.velocity = state.slowSpeed = 0;
  } else {
    // One clock for the whole model: a long frame advances every part of it by
    // at most 50 ms, or the high-pass would decay while the spring lags behind.
    const step = Math.min(dt, 0.05);
    // Apple's lens answers a change of speed, not of direction: it flattens as it
    // speeds up and grows tall as it stops, the same to the left and to the right.
    const speed = Math.abs(velocity);
    state.slowSpeed += (speed - state.slowSpeed) * -Math.expm1(-step / settings.tau);
    const target = settings.cap * Math.tanh(settings.gain * (speed - state.slowSpeed) / settings.cap);
    spring(squash, target, settings.squash, step);
    if (squash.position < low || squash.position > high) {
      squash.position = clamp(squash.position, low, high);
      squash.velocity = 0;
    }
    const held = phase === "held";
    spring(lift, held ? 1 : 0, held ? settings.lift : settings.unlift, step);
  }
  const progress = clamp(lift.position, 0, 1);
  const height = 1 - progress * squash.position;
  return { x: (1 + (scale.x - 1) * lift.position) * height ** -settings.widthPower,
    y: (1 + (scale.y - 1) * lift.position) * height, progress };
}

/** Latest drawn dimensions in points. A replacement filter reads them on commit. */
export interface LoupeDrawing {
  width: number; height: number; progress: number; distance: number;
  /** Points taken off each side of the surface's box (trimLoupe in delivery.ts). */
  trimX: number; trimY: number;
  write?: () => void;
}
