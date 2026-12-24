// Every live mirror in a document reads its styles and geometry in the same
// frame, before any mirror writes to its clone.
import { experiments } from "./steps";

export type Media = HTMLCanvasElement | HTMLVideoElement;
type Writes = Array<() => void>;
type AnimationScope = Document | ShadowRoot;
/** The CSS properties that run on each animated element. */
type Animated = Map<Element, Set<string>>;
type ReadAnimations = (root: AnimationScope) => Animated;
type Reader = (animations: ReadAnimations, writes: Writes) => void;

export function drawMedia(from: Media, to: HTMLCanvasElement) {
  let width = from.width, height = from.height;
  if (from instanceof HTMLVideoElement) {
    if (from.readyState < from.HAVE_CURRENT_DATA || !from.videoWidth || !from.videoHeight) return;
    // Keep explicit video dimensions. Otherwise use the frame's natural aspect ratio.
    if (!from.hasAttribute("width")) width = height ? Math.round(height * from.videoWidth / from.videoHeight) : from.videoWidth;
    if (!from.hasAttribute("height")) height = Math.round(width * from.videoHeight / from.videoWidth);
  }
  if (to.width !== width) to.width = width;
  if (to.height !== height) to.height = height;
  if (!width || !height) return;
  const context = to.getContext("2d", { willReadFrequently: true });
  if (context) {
    context.globalCompositeOperation = "copy"; // Transparent pixels replace the previous frame too.
    context.drawImage(from, 0, 0, width, height);
  }
}

/** A keyframe's key as a CSS property, or null for what is not one. */
function property(key: string) {
  if (key === "offset" || key === "computedOffset" || key === "easing" || key === "composite") return null;
  if (key === "cssOffset" || key === "cssFloat") return key.slice(3).toLowerCase();
  return key.startsWith("--") ? key : key.replace(/^webkit/i, "-webkit").replace(/[A-Z]/g, c => "-" + c.toLowerCase());
}

/** Properties whose animation can move what lies around the element, however far that is. */
const reflows = /^((margin|padding|font|line-height|letter-spacing|word-spacing|gap|row-gap|column|flex|grid|display|aspect-ratio)|(min-|max-)?(width|height|inline-size|block-size)$|border((-\w+)*-width)?$)/;

// What the copy sets for itself (src/style.css): an animated value would outrank it.
const sides = ["top", "right", "bottom", "left"];
const margins = sides.map(side => `margin-${side}`);
const pageRoot = [...margins, "width", "min-width", "max-width"];
const memberRoot = [...margins, ...sides, "transform", "translate", "scale", "rotate", "width", "height"];
const pinnedBy: Record<string, string[]> = {
  abs: ["height", "min-height", "padding-bottom", "overflow-x", "overflow-y"],
  noscroll: ["overflow-x", "overflow-y"],
  hide: ["visibility"],
};

let paints = 0;
/**
 * Has the whole lens drawn again after a write to its copy. Where the changed
 * element has a layer of its own (a transform, an opacity, a scroller), WebKit
 * repaints only that element's box inside the filter, and the rim, which shows
 * its content bent, keeps the old picture. An invisible colour unlike the last
 * one repaints the lens's parent, and the lens with it. It is not set on the
 * lens itself, whose attributes the loupe watches.
 */
export function repaint(lens: HTMLElement) {
  lens.parentElement?.style.setProperty("background-color", `rgb(${++paints % 256} 0 0 / 0)`);
}

type Mirror = { read: Reader; failed: (error: unknown) => void };
const batches = new WeakMap<Document, Set<Mirror>>();
export function eachFrame(doc: Document, mirror: Mirror) {
  let readers = batches.get(doc);
  if (!readers) {
    const active = readers = new Set<Mirror>();
    batches.set(doc, active);
    const frame = () => {
      if (!active.size) return;
      const start = performance.now();
      const scopes = new Map<AnimationScope, Animated>();
      const animations: ReadAnimations = root => {
        let targets = scopes.get(root);
        if (!targets) {
          targets = new Map();
          for (const animation of root.getAnimations()) {
            const effect = animation.effect as KeyframeEffect | null;
            if (!effect?.target || effect.pseudoElement) continue;
            let names = targets.get(effect.target);
            if (!names) targets.set(effect.target, names = new Set());
            for (const frame of effect.getKeyframes()) for (const key of Object.keys(frame)) {
              const name = property(key);
              if (name && !name.endsWith("backdrop-filter")) names.add(name);
            }
          }
          scopes.set(root, targets);
        }
        return targets;
      };
      const writes: Writes = [];
      // A lost media frame or a failed read in one backdrop must not stop
      // following every other copy in the document.
      for (const { read, failed } of active) {
        const changes: Writes = [];
        try {
          read(animations, changes);
          if (changes.length) writes.push(() => {
            try { for (const change of changes) change(); } catch (error) { failed(error); }
          });
        } catch (error) {
          writes.push(() => failed(error));
        }
      }
      for (const write of writes) write();
      experiments.recordFollow(performance.now() - start);
      doc.defaultView!.requestAnimationFrame(frame);
    };
    doc.defaultView!.requestAnimationFrame(frame);
  }
  readers.add(mirror);
  return () => {
    readers.delete(mirror);
    if (!readers.size) batches.delete(doc);
  };
}

export function followCopies(doc: Document, lens: HTMLElement, clones: WeakMap<Node, Node>,
  media: Map<Media, HTMLCanvasElement>, shadows: Map<ShadowRoot, ShadowRoot>, readMarks: (writes: Writes) => void,
  resized: (element: Element) => void, failed: (error: unknown) => void, source: HTMLElement, positionedMember: boolean) {
  // Remember which inline styles need restoring after an animation ends or moves away.
  let carried = new Map<HTMLElement | SVGElement, { from: HTMLElement | SVGElement; names: Set<string>; height: number }>();
  const read: Reader = (animations, writes) => {
    let glass: DOMRect | undefined;
    const near = (source: Element) => {
      glass ??= lens.getBoundingClientRect();
      const box = source.getBoundingClientRect();
      // Leave room for pixels just outside the lens to bend into it.
      return box.bottom >= glass.top - 64 && box.top <= glass.bottom + 64
        && box.right >= glass.left - 64 && box.left <= glass.right + 64;
    };
    for (const [from, to] of media) {
      if (!to.isConnected) media.delete(from);
      else if (near(from)) writes.push(() => drawMedia(from, to));
    }
    const next: typeof carried = new Map();
    // document.getAnimations() omits animations in shadow trees in Chromium.
    const animated = new Map(animations(doc));
    for (const root of shadows.keys()) {
      for (const [element, names] of animations(root)) animated.set(element, names);
    }
    const follow: Writes = [];
    for (const [from, names] of animated) {
      const to = clones.get(from);
      if (!(to instanceof HTMLElement || to instanceof SVGElement) || !to.isConnected ||
          !(from instanceof HTMLElement || from instanceof SVGElement)) continue;
      const reflow = [...names].some(name => reflows.test(name));
      if (!reflow && !near(from)) continue;
      const height = reflow ? from.getBoundingClientRect().height : 0;
      next.set(to, { from, names, height });
      const marks = to.getAttribute("data-glass-mark")?.split(" ") ?? [];
      const pinned = marks.flatMap(mark => pinnedBy[mark] ?? []);
      if (from === source) pinned.push(...positionedMember ? memberRoot : pageRoot);
      // One that has ended but fills keeps its values: writing them again would
      // draw the lens every frame of a still page.
      const style = getComputedStyle(from);
      const values = [...names].map(name => [name, style.getPropertyValue(name)] as const).filter(([name, value]) => !pinned.includes(name)
        && (to.style.getPropertyValue(name) !== value || to.style.getPropertyPriority(name) !== "important"));
      // A pinned height is not among the values, but the mark stands for it.
      if (reflow && (values.length || height !== carried.get(to)?.height)) resized(from);
      if (values.length) follow.push(() => {
        for (const [name, value] of values) to.style.setProperty(name, value, "important");
        // A shorthand (`margin`) sets pinned longhands too.
        for (const name of pinned) if (to.style.getPropertyPriority(name)) to.style.removeProperty(name);
      });
    }
    readMarks(writes);
    writes.push(...follow);
    for (const [to, { from, names }] of carried) {
      const still = next.get(to)?.names;
      const ended = [...names].filter(name => !still?.has(name));
      if (!ended.length || !to.isConnected) continue;
      // A member's copy carries resolved values, not the page's inline ones (applyMarks in copy.ts).
      const style = positionedMember ? getComputedStyle(from) : from.style;
      const values = ended.map(name => [name, style.getPropertyValue(name), style.getPropertyPriority(name)] as const);
      writes.push(() => { for (const value of values) to.style.setProperty(...value); });
    }
    carried = next;
    if (writes.length) writes.push(() => repaint(lens));
  };
  return eachFrame(doc, { read, failed });
}
