import { expect, test, vi } from "vitest";
import { groupBox } from "./geometry";
import { observeMotion } from "./motion";

function harness() {
  const frames = new Map<number, () => void>();
  let id = 0;
  let onResize!: (entries: { target: object }[]) => void;
  const view = Object.assign(new EventTarget(), {
    requestAnimationFrame(callback: () => void) {
      frames.set(++id, callback);
      return id;
    },
    cancelAnimationFrame(handle: number) { frames.delete(handle); },
    ResizeObserver: class {
      constructor(callback: typeof onResize) { onResize = callback; }
      observe() {}
      disconnect() {}
    },
    MutationObserver: class { observe() {} disconnect() {} },
  });
  const group = Object.assign(new EventTarget(), { ownerDocument: { defaultView: view } });
  let animations: Animation[] = [];
  const member = { getAnimations: () => animations };
  let width = 64;
  const measure = () => groupBox([{ x: 0, y: 0, w: width, h: 64, r: 32 }], 8, 2);
  const publish = vi.fn();
  const stop = observeMotion(group as unknown as HTMLElement, [member as HTMLElement], measure, publish);
  function start(type = "transitionrun", target: object = member) {
    const event = new Event(type);
    Object.defineProperty(event, "target", { get: () => target });
    group.dispatchEvent(event);
  }
  function animate(property = "width", iterations = 1, target: object = member) {
    let finish!: () => void;
    let cancel!: () => void;
    const finished = new Promise<void>((resolve, reject) => { finish = resolve; cancel = reject; });
    const animation = {
      finished,
      effect: { target, getKeyframes: () => [{ [property]: "value" }], getTiming: () => ({ iterations }) },
    };
    animations = [animation as unknown as Animation];
    return { finish, cancel };
  }
  function tick(nextWidth = width) {
    expect(frames.size).toBe(1);
    width = nextWidth;
    const [handle, run] = frames.entries().next().value!;
    frames.delete(handle);
    run();
  }
  const last = () => {
    const [box, moving] = publish.mock.lastCall!;
    return [box.shape.width, moving];
  };
  const resized = () => onResize([{ target: member }]);
  return { animate, start, tick, frames, resized, last, stop, publish };
}

test("a delayed transition survives stable frames until its finish and final stable bounds", async () => {
  const h = harness();
  const transition = h.animate();
  h.start();
  h.resized();
  h.tick();
  h.tick();
  expect(h.last()).toEqual([64, false]);
  h.tick(80);
  expect(h.last()).toEqual([80, true]);
  transition.finish();
  await Promise.resolve();
  h.tick(96);
  h.tick();
  expect(h.last()).toEqual([96, false]);
  expect(h.frames.size).toBe(0);
});

test("cancelling a transition settles at the page's resulting bounds", async () => {
  const h = harness();
  const a = h.animate();
  h.start();
  h.tick(88);
  a.cancel();
  await Promise.resolve();
  h.tick(64);
  h.tick();
  expect(h.last()).toEqual([64, false]);
  expect(h.frames.size).toBe(0);
});

test("reversing a running animation tracks the return through its original finish promise", async () => {
  const h = harness();
  const a = h.animate();
  h.start("animationstart");
  h.tick(72);
  h.tick(88);
  h.tick(72);
  expect(h.last()).toEqual([72, true]);
  h.tick(64);
  a.finish();
  await Promise.resolve();
  h.tick();
  expect(h.last()).toEqual([64, false]);
  expect(h.frames.size).toBe(0);
});

test("a replacement's finished promise keeps the loop alive through a stationary frame", async () => {
  const h = harness();
  const first = h.animate();
  h.start();
  h.tick(72);
  const replacement = h.animate();
  first.cancel();
  await Promise.resolve();
  h.tick();
  h.tick(104);
  expect(h.last()).toEqual([104, true]);
  replacement.finish();
  await Promise.resolve();
  h.tick();
  expect(h.last()).toEqual([104, false]);
  expect(h.frames.size).toBe(0);
});

test("a zero-duration reduced-motion resize publishes only the new rest shape", () => {
  const h = harness();
  h.resized();
  h.tick(96);
  h.tick();
  expect(h.publish.mock.calls.map(([, moving]) => moving)).toEqual([false, false]);
  expect(h.last()).toEqual([96, false]);
  expect(h.frames.size).toBe(0);
});

test("successive script resizes use moving maps and leave no frame at rest", () => {
  const h = harness();
  h.resized();
  h.tick(80);
  h.resized();
  h.tick(96);
  expect(h.last()).toEqual([96, true]);
  h.tick();
  expect(h.last()).toEqual([96, false]);
  expect(h.frames.size).toBe(0);
});

test("infinite, cosmetic and descendant animations do not keep a group awake", () => {
  const h = harness();
  for (const [property, end] of [["transform", Infinity], ["opacity", 1]] as const) {
    h.animate(property, end);
    h.start("animationstart");
    expect(h.frames.size).toBe(0);
    h.resized();
    h.tick();
    expect(h.frames.size).toBe(0);
  }
  const descendant = {};
  h.animate("width", 400, descendant);
  h.start("animationstart", descendant);
  expect(h.frames.size).toBe(0);
});

test("an infinite translation cannot prolong a finite motion after cancellation", async () => {
  const h = harness();
  const finite = h.animate();
  h.start();
  h.tick(72);
  finite.cancel();
  h.animate("translate", Infinity);
  await Promise.resolve();
  // The measured bounds still differ on every frame due to the translation.
  h.tick(74);
  expect(h.last()).toEqual([74, false]);
  expect(h.frames.size).toBe(0);
});

test("resize notifications from an infinitely resizing member do not start frames", () => {
  const h = harness();
  h.animate("width", Infinity);
  h.start();
  h.resized();
  expect(h.frames.size).toBe(0);
});

test("disconnect cancels the group's pending frame and removes the start listeners", () => {
  const h = harness();
  h.animate();
  h.start();
  h.stop();
  h.start();
  expect(h.frames.size).toBe(0);
});
