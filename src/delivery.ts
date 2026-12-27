import { useEffect, useMemo, useRef, useState } from "react";
import { carriedByLoupe, watchOverlap } from "./loupe-copy";
import { smoothLoupeSpeed, splitDistance } from "./loupe-state";
import { createLoupeLift, advanceLoupe, heldScale, loupeMapScale, type HeldScale, type LoupeDrawing } from "./loupe-lift";
import { type GroupShape, type LoupeProfile, groupBox } from "./geometry";
import { MapCache } from "./map-cache";
import { foregroundBevel } from "./maps";
import { observeMotion, type MeasuredBox } from "./motion";
import { buildMaps, acceptsBackdropUrl, foldLight, prepareMaps, prepareOverlay, type Maps, type Overlay, type Scheme } from "./filter";
import { autoCap, copyResolution, type Resolution } from "./resolution";
import { development, warnOnce } from "./copy";
import { readColour, type Colour } from "./tint";
import { drawCopyMaps, warmGpu } from "./gpu";
import { experiments, movingAnimations, nearestStep, sampleSteps, type Sampled } from "./steps";

export type DeliveryPath = "auto" | "backdrop-filter" | "copy" | "frost";

export type RefractionPath = "backdrop-filter" | "copy";

// The page's used colour scheme at the surface, as the browser resolves it for
// its own controls: dark only where the page opts in (`color-scheme`, or the
// `color-scheme` meta) and the user prefers dark. The stylesheet
// sets the inert surface's `caret-color` to `CanvasText`, which resolves to
// white under a used dark scheme.
function usedDark(view: Window, surface: HTMLElement | null) {
  if (!surface) return false;
  const [r = 0, g = 0, b = 0] = view.getComputedStyle(surface).caretColor.match(/\d+(\.\d+)?/g)?.map(Number) ?? [];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 127.5;
}

const motionPreference = "(prefers-reduced-motion: reduce)";

export function useEnvironment(group: HTMLElement | null, path: DeliveryPath, scheme?: Scheme, surface: HTMLElement | null = null, tint?: string) {
  const [environment, setEnvironment] = useState<{
    auto: RefractionPath | null; dark: boolean; reduced: boolean; reducedMotion: boolean; solid: boolean; tint?: string;
  } | null>(null);
  useEffect(() => {
    const view = group?.ownerDocument.defaultView;
    if (!view) return;
    const doc = group.ownerDocument;
    // The copy needs scroll-driven animations.
    const backdropFilter = acceptsBackdropUrl(view);
    const auto = backdropFilter ? "backdrop-filter" : view.CSS.supports("animation-timeline", "scroll()") ? "copy" : null;
    const preference = view.matchMedia("(prefers-color-scheme: dark)");
    const reduced = view.matchMedia("(prefers-reduced-transparency: reduce)");
    const motion = view.matchMedia(motionPreference);
    const forced = view.matchMedia("(forced-colors: active)");
    const queries = [preference, reduced, motion, forced];
    const read = () => {
      const dark = usedDark(view, surface);
      // The surface's `color` is the tint, so custom properties and theme colours resolve there.
      const colour = tint !== undefined && surface && view.CSS.supports("color", tint) ? view.getComputedStyle(surface).color : undefined;
      setEnvironment(old => old && old.auto === auto && old.dark === dark && old.tint === colour && old.reduced === reduced.matches && old.solid === forced.matches && old.reducedMotion === motion.matches
        ? old : { auto, dark, reduced: reduced.matches, reducedMotion: motion.matches, solid: forced.matches, tint: colour });
    };
    read();
    for (const query of queries) query.addEventListener("change", read);
    // A theme switch usually sets a class, style or data attribute on <html> or <body>.
    const themes = new view.MutationObserver(read);
    for (const node of [doc.documentElement, doc.body]) if (node) themes.observe(node, { attributes: true });
    return () => {
      for (const query of queries) query.removeEventListener("change", read);
      themes.disconnect();
    };
  }, [group, surface, tint]);
  const colour = environment?.tint;
  const doc = group?.ownerDocument;
  return {
    tint: useMemo(() => colour && doc ? readColour(doc, colour) : undefined, [colour, doc]),
    solid: environment?.solid,
    reducedMotion: environment?.reducedMotion ?? true,
    refract: !environment || environment.solid || environment.reduced || path === "frost" ? null
      : path === "auto" ? environment.auto : path,
    scheme: scheme ?? (environment?.dark ? "dark" : "light"),
  } as const;
}

// Walk the painted surface's ancestors, including the group and any shadow hosts.
export function warnBackdropRoot(group: HTMLElement) {
  if (!development()) return;
  for (let node: Element | null = group; node;) {
    const style = getComputedStyle(node);
    if (style.filter !== "none" || Number(style.opacity) < 1 || style.maskImage !== "none"
      || style.clipPath !== "none" || style.mixBlendMode !== "normal") {
      warnOnce("backdrop-root", "a backdrop root above the glass limits what its backdrop-filter can refract.");
      return;
    }
    const root = node.getRootNode();
    node = node.assignedSlot ?? node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
}

// `clear` travels with the maps, so a variant switch changes the chain, bend and share together.
type ReadyMaps = { maps: Maps; revision: number; path: RefractionPath; share: number; clear: boolean };
type Step = { box: MeasuredBox; maps?: Maps; share?: number };
const caches = new WeakMap<Document, MapCache<Maps>>();
const overlayCaches = new WeakMap<Document, MapCache<Overlay>>();
type Surface = { box: MeasuredBox; ready: ReadyMaps | null; rim: { key: string; maps: Maps } | null; overlay: { key: string; images: Overlay } | null };
const emptySurface: Surface = { box: null, ready: null, rim: null, overlay: null };

function cornerRadius(doc: Document, value: string, width: number, height: number) {
  const [x, y = x] = value.split(/\s+/);
  const length = (part: string, axis: number) => part.endsWith("%") ? parseFloat(part) * axis / 100 : parseFloat(part);
  let horizontal = length(x, width);
  let vertical = length(y, height);
  if (!Number.isFinite(horizontal) || !Number.isFinite(vertical)) {
    // Computed radii can retain math such as calc(50% - 2px). Grid exposes
    // used track lengths in pixels and resolves the same length-percentages.
    const probe = doc.createElement("div");
    probe.style.cssText = "all:initial;position:fixed;visibility:hidden;display:grid;pointer-events:none";
    probe.style.gridTemplateColumns = value;
    probe.style.width = width + "px";
    doc.body.append(probe);
    try {
      const style = doc.defaultView!.getComputedStyle(probe);
      horizontal = parseFloat(style.gridTemplateColumns);
      probe.style.width = height + "px";
      const [first, second = first] = style.gridTemplateColumns.split(" ");
      vertical = parseFloat(second);
    } finally {
      probe.remove();
    }
  }
  return Math.min(width / 2, height / 2, horizontal, vertical);
}

// Sample velocity on the geometry clock. Mutation callbacks also place the
// surface before paint, but do not count as extra frames of travel.
function trackLoupe(group: HTMLElement, member: HTMLElement, surface: HTMLElement, drawing: LoupeDrawing,
  state: ReturnType<typeof createLoupeLift>, held: HeldScale, profile?: LoupeProfile) {
  const reduced = group.ownerDocument.defaultView!.matchMedia(motionPreference);
  const settings = experiments.liftSettings;
  const built = loupeMapScale(settings, held);
  // The rim's box is the built map size; its lengths follow the taller axis.
  surface.style.setProperty("--glass-loupe-unit", `${built.y}px`);
  let previous: { x: number; y: number; time: number; phase: string } | undefined;
  let speed = 0;
  let memberScale = "";
  return (rect: DOMRect, frameTime?: number) => {
    const phase = surface.dataset.glassLoupeSurface as "held" | "leaving" | "rest";
    if (previous?.phase === phase && frameTime === undefined) return;
    const time = frameTime ?? performance.now();
    const elapsed = previous ? time - previous.time : 0;
    // Fixed controls use viewport coordinates. Other controls use their
    // parent's content coordinates, accounting for its own scroll.
    const parent = group.offsetParent && member.offsetParent ? group.parentElement : null;
    const origin = parent?.getBoundingClientRect();
    const scroller = parent !== group.ownerDocument.scrollingElement ? parent : null;
    // Growing about a stationary centre changes the last bits of Chromium's
    // transformed rect. Sample to a hundredth of a CSS pixel as in groupBox.
    const x = Math.round(100 * (rect.left + rect.width / 2 - (origin?.left ?? 0) + (scroller?.scrollLeft ?? 0))) / 100;
    const y = Math.round(100 * (rect.top + rect.height / 2 - (origin?.top ?? 0) + (scroller?.scrollTop ?? 0))) / 100;
    const starting = !previous || previous.phase === "rest";
    const dx = previous && !starting ? x - previous.x : 0;
    const dy = previous && !starting ? y - previous.y : 0;
    const velocity = elapsed > 0 ? dx * 1000 / elapsed : 0;
    // Draw the first lift sample in the held commit's mutation microtask.
    const size = advanceLoupe(state, phase, reduced.matches, velocity, starting ? 1 / 60 : Math.max(0, elapsed / 1000), settings, held);
    previous = { x, y, time, phase };
    const scale = `${size.x} ${size.y}`;
    if (memberScale !== scale) member.style.scale = memberScale = scale;
    const width = member.offsetWidth * size.x, height = member.offsetHeight * size.y;
    const record = experiments.recordSplit;
    const start = record ? performance.now() : 0;
    speed = starting ? 0 : smoothLoupeSpeed(speed, Math.hypot(dx, dy), elapsed);
    const distance = reduced.matches || experiments.disableSplit ? 0 : Math.round(100 * size.progress * splitDistance(height, speed)) / 100;
    if (width !== drawing.width || height !== drawing.height || size.progress !== drawing.progress || distance !== drawing.distance) {
      if (width !== drawing.width || height !== drawing.height) {
        surface.style.setProperty("--glass-loupe-scale", `${size.x / built.x} ${size.y / built.y}`);
        surface.style.setProperty("--glass-loupe-member-width", `${member.offsetWidth}px`);
        surface.style.setProperty("--glass-loupe-member-height", `${member.offsetHeight}px`);
      }
      // The foreground stays 1:1 with the page under the drawn glass, so
      // its content is counter-scaled; each item grows by the lift's own magnify.
      surface.style.setProperty("--glass-loupe-foreground-scale", `${built.x / size.x} ${built.y / size.y}`);
      surface.style.setProperty("--glass-loupe-magnify", String(1 + (held.x - 1) * size.progress));
      if (size.progress !== drawing.progress)
        surface.style.setProperty("--glass-loupe-light", String(0.8 * size.progress * (profile === "fold" ? foldLight : 1)));
      Object.assign(drawing, { width, height, progress: size.progress, distance });
      drawing.write?.();
    }
    if (record && phase === "held" && !reduced.matches && !experiments.disableSplit) record(performance.now() - start);
  };
}

/**
 * On a screen of more than one device pixel per point, Chromium crops the backdrop
 * of a box that overhangs the viewport's left or top edge too far in: by the
 * overhang times (density - 1), mirroring what is left. The loupe's box has room
 * for its swings, so near an edge it overhangs while the glass does not, and the
 * rim lost its page. Take the overhang off both sides, down to the drawn glass:
 * the centre, and all that is placed from it, stays.
 */
function trimLoupe(surface: HTMLElement, drawing: LoupeDrawing, { left, top, shape }: NonNullable<MeasuredBox>, originLeft: number, originTop: number) {
  const trim = (edge: number, side: number, drawn: number) => Math.round(100 * Math.min(Math.max(0, -edge), Math.max(0, (side - drawn) / 2 - 1))) / 100;
  // Before its maps the whole surface is scaled, and has no backdrop filter to spare.
  const on = "glassMapped" in surface.dataset ? 1 : 0;
  const x = on * trim(originLeft + left, shape.width, drawing.width), y = on * trim(originTop + top, shape.height, drawing.height);
  if (x === drawing.trimX && y === drawing.trimY) return;
  Object.assign(drawing, { trimX: x, trimY: y });
  surface.style.setProperty("--glass-loupe-trim-x", `${x}px`);
  surface.style.setProperty("--glass-loupe-trim-y", `${y}px`);
  drawing.write?.();
}

export function useGroupSurface(group: HTMLElement | null, members: HTMLElement[], spacing: number, refract: RefractionPath | null,
  resolution: Resolution, identity: boolean, report: (message: string, error: unknown) => void, clear = false, loupe?: HTMLElement | null, drawing?: LoupeDrawing, profile?: LoupeProfile,
  foregroundBend?: number, [heldX, heldY]: readonly [number, number] = [heldScale.x, heldScale.y], tint?: Colour) {
  const [overlapRevision, refreshOverlap] = useState(0);
  const [lift] = useState(() => drawing && createLoupeLift());
  const variant = clear ? "clear" : "regular";
  const [surface, setSurface] = useState<Surface>(emptySurface);
  // Keep a failed shape blocked across path and media changes, including a
  // motion ending at precisely the shape that failed.
  const failedShape = useRef<string | undefined>(undefined);
  useEffect(() => {
    const view = group?.ownerDocument.defaultView;
    if (identity) failedShape.current = undefined;
    if (!group || !view || !members.length || identity || loupe === null) {
      setSurface(emptySurface);
      return;
    }
    const active = () => !!loupe && loupe.dataset.glassLoupeSurface !== "rest";
    const held = { x: heldX, y: heldY };
    const sample = loupe && drawing && lift ? trackLoupe(group, members[0], loupe, drawing, lift, held, profile) : undefined;
    const built = loupe && loupeMapScale(experiments.liftSettings, held);
    const override = experiments.lens;
    const bend: GroupShape["bend"] = built && profile
      ? override ? [override.shift, override.bevel] : { profile, x: held.x / built.x, y: held.y / built.y }
      : undefined;
    // Given in held heights; the shape takes shares of its built side.
    const front: GroupShape["foreground"] = built && foregroundBend !== undefined && foregroundBend > 0
      ? [foregroundBend * held.y / built.y, foregroundBevel * held.y / built.y]
      : undefined;
    const measure = (frameTime?: number) => {
      const origin = group.getBoundingClientRect();
      const left = origin.left + group.clientLeft - group.scrollLeft;
      const top = origin.top + group.clientTop - group.scrollTop;
      // Read every border box and computed style before resolving CSS math or
      // publishing the new geometry. Fold the field in stable document order.
      const ordered = members.slice().sort((a, b) => {
        if (a === b) return 0;
        return a.compareDocumentPosition(b) & view.Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });
      const measurements = ordered.map(member => ({
        rect: member.getBoundingClientRect(),
        radius: view.getComputedStyle(member).borderTopLeftRadius,
      }));
      const boxes = measurements.map(({ rect, radius }, i) => {
        // The host places the centre. Our CSS scale never changes the map key.
        const w = built ? ordered[i].offsetWidth * built.x : rect.width;
        const h = built ? ordered[i].offsetHeight * built.y : rect.height;
        return { x: rect.left - left + (rect.width - w) / 2, y: rect.top - top + (rect.height - h) / 2,
          w, h, r: cornerRadius(group.ownerDocument, radius, w, h) };
      });
      const box = groupBox(boxes, spacing, view.devicePixelRatio, clear, bend, front, tint);
      if (loupe && box) {
        sample?.(measurements[0].rect, frameTime);
        // Decoding may still be showing an older size. Anchor its centre to
        // the current member before paint, independently of React's commit.
        const x = `${box.left + box.shape.width / 2}px`, y = `${box.top + box.shape.height / 2}px`;
        if (loupe.style.left !== x) loupe.style.left = x;
        if (loupe.style.top !== y) loupe.style.top = y;
        if (drawing && refract === "backdrop-filter") trimLoupe(loupe, drawing, box, left, top);
      }
      return box;
    };

    const doc = group.ownerDocument;
    const copy = refract === "copy";
    const watchCarried = copy && !loupe && resolution === "auto";
    const carried = watchCarried && carriedByLoupe(group, members);
    const cap = loupe ? autoCap.loupe : carried ? autoCap.carried : autoCap.group;
    let changed = false;
    const stopOverlap = watchCarried && watchOverlap(doc, () => {
      if (!changed && carried !== carriedByLoupe(group, members)) {
        changed = true;
        refreshOverlap(n => n + 1);
      }
    }, error => report("Could not measure loupe overlap", error));
    let cache = caches.get(doc);
    if (!cache) {
      cache = new MapCache<Maps>(32);
      caches.set(doc, cache);
    }
    const maps = cache;
    let overlays = overlayCaches.get(doc);
    if (!overlays) {
      overlays = new MapCache<Overlay>(8);
      overlayCaches.set(doc, overlays);
    }
    const overlayCache = overlays;
    // Compile the shader before the first tap, so a first motion does not wait for it.
    if (copy) warmGpu(doc);
    let generation = 0;
    let lastKey: string | undefined;
    let lastMoving = false;
    // What the copy path shows, and the steps of the motion it follows.
    let shown: Step | undefined;
    let motion: { animations: Animation[]; sampled: Sampled<MeasuredBox>; steps: Step[]; shown?: Step } | null = null;
    const display = (box: NonNullable<MeasuredBox>, maps: Maps, share = 1) => {
      if (copy) shown = { box, maps, share };
      setSurface(old => ({
        ...old, box, rim: { key: box.key, maps },
        ready: { maps, revision: (old.ready?.revision ?? 0) + 1, path: refract!, share, clear },
      }));
    };
    // Below share 1 the copy path's maps are drawn at the reduced
    // density, overlay images included. Those are not filter inputs: once the
    // group rests, draw them at full density and swap them in when decoded.
    // A motion (a new generation) or another rest shape discards them.
    const sharpen = (box: NonNullable<MeasuredBox>, share: number) => {
      if (!copy || share >= 1) return;
      const current = generation;
      overlayCache.get(`overlay|${box.key}`, () => prepareOverlay(doc, box.shape)).then(images => {
        if (current === generation) setSurface(old => old.box?.key !== box.key || old.overlay?.images === images ? old
          : { ...old, overlay: { key: box.key, images } });
      }).catch(error => {
        // The reduced images stay. Not a fallback: the glass is whole.
        warnOnce("overlay", `could not draw the rim images at full density (${error}).`);
      });
    };

    // On the copy path, sample the motion's shapes when it starts and
    // build each at the rest density in one batch. A reversal starts again from
    // the shape on screen; shapes already built come from the cache.
    function started() {
      if (!copy || loupe) return;
      const animations = movingAnimations(members);
      if (motion && animations.length === motion.animations.length && animations.every(a => motion!.animations.includes(a))) return;
      const sampled = sampleSteps(animations, measure);
      if (!sampled) return;
      const boxes = sampled.shapes.filter(box => !!box);
      if (boxes.length < sampled.shapes.length) return;
      // The share follows the largest box among the steps.
      const area = Math.max(...boxes.map(box => box.shape.width * box.shape.height));
      const { share } = copyResolution(resolution, area, boxes[0].shape.density, variant, cap);
      const shapes = boxes.map(box => ({ ...box.shape, density: box.shape.density * share }));
      const keys = boxes.map(box => `copy|${share}|${box.key}`);
      const fresh = keys.flatMap((key, k) => maps.has(key) ? [] : [k]);
      let drawn: ReturnType<typeof drawCopyMaps> = null;
      try {
        drawn = drawCopyMaps(doc, fresh.map(k => shapes[k]));
      } catch (error) {
        warnOnce("webgl", `the WebGL2 map shader failed (${error}); the CPU draws the maps.`);
      }
      // A rest build still in flight must not replace the steps.
      const current = ++generation;
      const m = { animations, sampled, steps: [shown ?? { box: null }, ...boxes.map(box => ({ box, share }))] as Step[] };
      motion = m;
      keys.forEach((key, k) => {
        maps.get(key, async shared => {
          const images = await drawn?.[fresh.indexOf(k)];
          // Members that change course every frame would leave a queue of steps
          // nobody will see ahead of the ones to show.
          if (motion && motion !== m && !shared()) throw new Error("superseded by a newer motion");
          return prepareMaps(doc, shapes[k], true, images);
        }).then(ready => {
          m.steps[k + 1].maps = ready;
        }).catch(error => {
          if (current !== generation || motion !== m) return;
          motion = null;
          failed(error);
        });
      });
    }

    function follow() {
      const m = motion!;
      const { clock, from, span } = m.sampled;
      const at = nearestStep(Number(clock.currentTime ?? from) - from, span, m.steps.map(step => !!step.maps));
      const step = m.steps[at];
      if (step && step !== m.shown && step.box && step.maps) {
        m.shown = step;
        display(step.box, step.maps, step.share);
      }
    }

    // One build in flight for a held loupe. Skip intermediate
    // shapes accumulated during decode; pure translations share the key.
    let latest: MeasuredBox = null;
    let building = false;
    async function followScript(box: NonNullable<MeasuredBox>) {
      latest = box;
      if (building) return;
      building = true;
      while (latest) {
        const next: NonNullable<MeasuredBox> = latest;
        const current = generation;
        latest = null;
        try {
          const { width, height, density } = next.shape;
          const { share, overBudget } = copyResolution(resolution, width * height, density, variant, cap);
          if (overBudget) warnOnce("resolution-clear", "clear glass exceeds its filtered pixel budget at resolution 0.5. Set resolution explicitly.");
          const ready = await maps.get(`copy|${share}|${next.key}`, async () => {
            const start = performance.now();
            const pending = prepareMaps(doc, { ...next.shape, density: density * share }, true);
            const built = performance.now();
            const result = await pending;
            experiments.record(built - start, performance.now() - built);
            return result;
          });
          if (current === generation) {
            display(next, ready, share);
            sharpen(next, share);
          }
        } catch (error) {
          if (current === generation && !latest) {
            failedShape.current = next.key;
            setSurface(old => ({ ...old, box: next, ready: null }));
            report("Could not prepare glass maps", error);
          }
        }
      }
      building = false;
    }

    const stop = observeMotion(group, members, measure, (box, moving) => {
      if (!box) latest = null;
      if (loupe && box && lastKey === box.key && !lastMoving) return;
      if (loupe && copy && active() && experiments.followScript && box) {
        lastKey = box.key;
        if (failedShape.current === box.key) {
          setSurface(old => ({ ...old, box, ready: null }));
          return;
        }
        failedShape.current = undefined;
        void followScript(box);
        return;
      }
      if (copy && moving && box) {
        if (motion) {
          if (!lastMoving) generation++;
          lastKey = box.key;
          lastMoving = true;
          return follow();
        }
        if (!loupe && development() && !movingAnimations(members).length) {
          warnOnce("script-motion", "a glass member moved without a CSS transition or animation. On the copy path its glass changes only when it stops.");
        }
      }
      if (!moving) motion = null;
      if (box?.key === lastKey && moving === lastMoving && box) {
        // A translation of the whole group reuses its surface-relative maps.
        setSurface(old => ({ ...old, box }));
        return;
      }
      lastKey = box?.key;
      lastMoving = moving;
      const current = ++generation;
      if (!box || !refract || failedShape.current === box.key) {
        setSurface(old => ({ ...old, box, ready: null }));
        return;
      }
      setSurface(old => ({ ...old, box }));
      // WebKit cannot build maps every frame: without steps, the copy
      // path keeps its filter while members move and builds at rest.
      if (moving && copy) return;
      failedShape.current = undefined;
      try {
        if (moving) {
          // Chromium draws fresh feImages in the same frame. Waiting for
          // decode here can leave a fast-changing group showing old maps.
          display(box, buildMaps(doc, box.shape, box.shape.members.length >= 3 ? 0.5 : 1));
          return;
        }
        const { width, height, density } = box.shape;
        const { share, overBudget } = copy ? copyResolution(resolution, width * height, density, variant, cap) : { share: 1 };
        if (overBudget) warnOnce(clear ? "resolution-clear" : "resolution", clear
          ? "clear glass exceeds its filtered pixel budget at resolution 0.5. Set resolution explicitly."
          : 'regular glass exceeds its filtered pixel budget at resolution 0.5. Set resolution explicitly or consider variant="clear".');
        const key = (copy ? `copy|${share}|` : "") + box.key;
        maps.get(key, () => prepareMaps(doc, { ...box.shape, density: density * share }, copy)).then(ready => {
          if (current !== generation) return;
          display(box, ready, share);
          sharpen(box, share);
        }).catch(error => {
          if (current === generation) failed(error);
        });
      } catch (error) {
        failed(error);
      }
    }, copy, started, !!loupe, active);
    function failed(error: unknown) {
      failedShape.current = lastKey;
      setSurface(old => ({ ...old, ready: null }));
      report("Could not prepare glass maps", error);
    }
    return () => {
      generation++;
      latest = null;
      motion = null;
      if (loupe) members[0].style.removeProperty("scale");
      if (stopOverlap) stopOverlap();
      stop();
    };
  }, [group, members, spacing, refract, resolution, identity, report, clear, loupe, drawing, profile, foregroundBend, heldX, heldY, lift, overlapRevision, tint]);
  if (!members.length || identity) return { box: null, ready: null, rim: null, overlay: null, failed: false };
  // Maps built for the other path are never shown.
  return {
    failed: failedShape.current !== undefined,
    box: surface.box,
    ready: surface.ready?.path === refract ? surface.ready : null,
    rim: surface.rim?.key === surface.box?.key ? surface.rim : null,
    overlay: surface.overlay && surface.overlay.key === surface.box?.key ? surface.overlay.images : null,
  };
}
