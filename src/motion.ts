import type { groupBox } from "./geometry";

export type MeasuredBox = ReturnType<typeof groupBox>;

// KeyframeEffect reports CSS properties in camel case. ResizeObserver also
// covers changes to intrinsic size (e.g. text or a size written from script).
const positionProperties = new Set([
  "top", "right", "bottom", "left", "order", "alignSelf", "justifySelf",
  "transform", "transformOrigin", "translate", "rotate", "scale",
  "offsetPath", "offsetDistance", "offsetPosition", "offsetAnchor", "offsetRotate",
]);
function canResize(key: string) {
  return /^(min|max)?(width|height|inlineSize|blockSize)$/i.test(key)
    || /^(aspectRatio|padding.*|border.*Width|flex(Basis|Grow|Shrink)?|grid(Area|Row.*|Column.*))$/.test(key);
}

type Activity = "none" | "finite" | "infinite-position" | "infinite-size";
export function classify(animation: Animation, member: HTMLElement): Activity {
  const effect = animation.effect as KeyframeEffect | null;
  if (effect?.target !== member || effect.pseudoElement) return "none";
  const keys = effect.getKeyframes().flatMap(frame => Object.keys(frame));
  const resizes = keys.some(canResize);
  if (!resizes && !keys.some(key => positionProperties.has(key) || /^(inset|margin)/.test(key))) return "none";
  if (effect.getTiming().iterations !== Infinity) return "finite";
  return resizes ? "infinite-size" : "infinite-position";
}

function sameBox(a: MeasuredBox, b: MeasuredBox) {
  return a?.key === b?.key && a?.left === b?.left && a?.top === b?.top;
}

export function observeMotion(
  group: HTMLElement, members: HTMLElement[], measure: (frameTime?: number) => MeasuredBox,
  publish: (box: MeasuredBox, moving: boolean) => void,
  watchPixelRatio = false,
  /** A member started a finite motion: its transitionrun or animationstart. */
  started?: () => void,
  loupe = false, activeLoupe = () => false,
) {
  const view = group.ownerDocument.defaultView!;
  const promises = new WeakMap<Promise<Animation>, { activity: Activity }>();
  function activities(member: HTMLElement) {
    return member.getAnimations().map(animation => {
      const finished = animation.finished;
      let state = promises.get(finished);
      if (!state) {
        const entry = { activity: classify(animation, member) };
        promises.set(finished, entry);
        const settle = () => { entry.activity = "none"; };
        finished.then(settle, settle);
        state = entry;
      }
      return state.activity;
    });
  }

  let previous = measure();
  let unconfirmedResize = false;
  let moving = members.some(member => activities(member).includes("finite"));
  let layoutChanged = false;
  let frame: number | undefined;
  function wake() {
    frame ??= view.requestAnimationFrame(tick);
  }
  function tick(now: number) {
    frame = undefined;
    const box = measure(now);
    if (activeLoupe()) {
      const changed = !sameBox(previous, box);
      if (changed || moving) publish(box, changed);
      moving = changed;
      previous = box;
      wake();
      return;
    }
    // A reversal or replacement can supply a different finished promise.
    const running = members.flatMap(activities);
    const active = running.includes("finite");
    // An ignored transform still changes getBoundingClientRect(). Once the
    // finite motion ends, it must not supply its own reason to request frames.
    const onlyInfinite = !active && (running.includes("infinite-position") || running.includes("infinite-size"));
    const changed = (!onlyInfinite || layoutChanged) && !sameBox(previous, box);
    layoutChanged = false;
    if (changed && !active && !moving && !unconfirmedResize) {
      // One sample without an animation may be an instantaneous resize. The
      // next frame distinguishes it from consecutive script writes.
      unconfirmedResize = true;
    } else if (changed || unconfirmedResize || (moving && !active)) {
      moving = active || changed;
      publish(box, moving);
      unconfirmedResize = false;
    }
    previous = box;
    if (active || changed) wake();
  }
  function onLayout() {
    if (loupe) measure();
    layoutChanged = true;
    wake();
  }
  function onStart(event: Event) {
    const member = event.target as HTMLElement;
    if (!members.includes(member) || !activities(member).includes("finite")) return;
    wake();
    started?.();
  }

  publish(previous, moving);
  if (moving || activeLoupe()) wake();
  group.addEventListener("transitionrun", onStart);
  group.addEventListener("animationstart", onStart);
  const resize = new view.ResizeObserver(entries => {
    // An infinite width animation can resize both the member and its group on
    // every frame. Independent resizes and explicit layout writes still wake us.
    const resized = entries.filter(entry => entry.target !== group);
    if (resized.length && resized.every(entry => activities(entry.target as HTMLElement).includes("infinite-size"))) return;
    onLayout();
  });
  for (const element of [group, ...members]) resize.observe(element, { box: "border-box" });
  // Radius and layout alignment can change without an observed resize.
  const layout = new view.MutationObserver(records => {
    if (records.some(({ target }) => target instanceof view.Element && !target.closest("[data-glass-surface]"))) {
      // Host writes can come after our animation frame callback. Measure in
      // the mutation microtask as well so the two boxes paint together.
      onLayout();
    }
  });
  layout.observe(group, { attributes: true, childList: true, subtree: true });
  // A host can drive its member with an inherited CSS custom property.
  if (loupe) for (let parent = group.parentElement; parent; parent = parent.parentElement) layout.observe(parent, { attributes: true });
  view.addEventListener("resize", onLayout);
  // A display or zoom change can leave every CSS box unchanged. Re-arm the
  // query at the new density and let the ordinary motion/rest check publish it.
  let densityQuery: MediaQueryList | undefined;
  function watchDensity() {
    densityQuery?.removeEventListener("change", densityChanged);
    densityQuery = view.matchMedia(`(resolution: ${view.devicePixelRatio}dppx)`);
    densityQuery.addEventListener("change", densityChanged);
  }
  function densityChanged() {
    watchDensity();
    onLayout();
  }
  if (watchPixelRatio) watchDensity();
  return () => {
    densityQuery?.removeEventListener("change", densityChanged);
    group.removeEventListener("transitionrun", onStart);
    group.removeEventListener("animationstart", onStart);
    view.removeEventListener("resize", onLayout);
    resize.disconnect();
    layout.disconnect();
    if (frame !== undefined) view.cancelAnimationFrame(frame);
  };
}
