// The WebKit copy path. Each glass group filters a clone of every mounted
// GlassBackdrop, patched from mutation records (a second React render would miss
// the state held inside the marked content), in a viewport-sized clip whose
// content box is empty so Find on Page skips it, and moved by a scroll-driven
// margin animation (Safari draws a copy moved by a transform animation outside
// the filter). No React.

import { followCopies, drawMedia, repaint, type Media } from "./copy-frame";
import copyStyles from "./style.css?raw";

declare const process: { env: { NODE_ENV?: string } };

export function development() {
  // Bundlers replace the expression; without one, `process` is undefined.
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return false;
  }
}

const warned = new Set<string>();
export function warnOnce(key: string, message: string) {
  if (!development() || warned.has(key)) return;
  warned.add(key);
  console.warn(`liquid-glazz: ${message}`);
}

// ---- Backdrop registry -----------------------------------------------------
// A group finds every backdrop by itself. A link the host had to wire could be
// wired wrong, and would then break only WebKit.

const backdrops = new Set<HTMLElement>();
const listeners = new Set<() => void>();

export function registerBackdrop(element: HTMLElement) {
  backdrops.add(element);
  for (const listener of listeners) listener();
  return () => {
    backdrops.delete(element);
    for (const listener of listeners) listener();
  };
}

// ---- The patched clone -----------------------------------------------------

const watch: MutationObserverInit = { subtree: true, childList: true, attributes: true, characterData: true };

/** What a clone must not carry: a second id, or an input name (a checked clone radio unchecks the page's). */
const blocked = (element: Element, name: string) => name === "id" || (name === "name" && element.localName === "input");

// Marks set from the source's computed style (rules in style.css), read for all
// queued elements once per frame before any write: reading styles inside the
// observer callback cost 0.3 ms per batch on the iPhone.
// Replaced elements paint only inside their content box, so an empty one draws
// nothing; they hold no text for Find on Page either, so they keep their box.
const replaced = new Set(["img", "video", "canvas", "iframe", "embed", "object"]);

const inPlane = (m: DOMMatrixReadOnly) => !m.m13 && !m.m14 && !m.m23 && !m.m24 && !m.m31 && !m.m32
  && m.m33 === 1 && !m.m34 && !m.m43 && m.m44 === 1;

function readMark(source: Element, target: HTMLElement | SVGElement, memberRoot = false) {
  const style = getComputedStyle(source);
  const backdropFilter = style.backdropFilter && style.backdropFilter !== "none";
  if (backdropFilter)
    warnOnce("nested-backdrop", "a nested backdrop-filter inside GlassBackdrop is removed in the glass.");
  const marks: string[] = [];
  const values: Record<string, string> = {};
  // A fixed element in the copy would be placed against the glass, not the viewport.
  if (!memberRoot && style.position === "fixed") marks.push("hide");
  // Find on Page lets an out-of-flow box out of the clip's empty content box:
  // give it an empty content box of its own.
  if (!memberRoot && style.position === "absolute" && source instanceof HTMLElement && !replaced.has(source.localName)) {
    marks.push("abs");
    values["--glass-pad"] = `${source.clientHeight - parseFloat(style.paddingTop)}px`;
  }
  // Safari puts a scroller on its own layer and draws it unfiltered over the glass.
  if (/auto|scroll/.test(style.overflowX + style.overflowY)) marks.push("noscroll");
  // A 3D transform forces a layer too. One that stays in the page's plane is drawn as its 2D matrix.
  // Typed OM tells a 3D function apart even when its matrix is 2D (`translateZ(0)`).
  const transform = source.computedStyleMap?.().get("transform");
  const typed3D = typeof CSSTransformValue !== "undefined" && transform instanceof CSSTransformValue && !transform.is2D;
  if (style.transform !== "none" && (typed3D || style.transform.startsWith("matrix3d("))) {
    // The computed matrix also resolves percentage translations.
    const m = new DOMMatrixReadOnly(style.transform);
    if (m.isIdentity) marks.push("flat");
    else if (inPlane(m)) {
      marks.push("flat2d");
      values["--glass-flat"] = `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e}, ${m.f})`;
    } else warnOnce("3d", "a transform leaves the page's plane inside GlassBackdrop and may render incorrectly in the glass.");
  }
  const animated = style.animationName !== "none";
  const top = source.scrollTop;
  const left = source.scrollLeft;
  return () => {
    // Host !important rules can outrank the copy's stylesheet, including inside a shadow tree.
    if (backdropFilter) target.style.setProperty("backdrop-filter", "none", "important");
    if (animated) target.style.setProperty("animation", "none", "important");
    if (marks.length) target.setAttribute("data-glass-mark", marks.join(" "));
    else target.removeAttribute("data-glass-mark");
    for (const [name, value] of Object.entries(values)) target.style.setProperty(name, value);
    if (marks.includes("noscroll")) {
      target.scrollTop = top;
      target.scrollLeft = left;
    }
  };
}

// Native cloneNode(false) can clone even a *closed*, clonable root, running
// constructors inside it. Create HTML's eligible built-in shadow hosts fresh
// regardless of whether a root is visible. Keep native cloning for other
// elements (e.g. an input's live state and a script's already-started flag).
const shadowHosts = new Set("article aside blockquote body div footer h1 h2 h3 h4 h5 h6 header main nav p section span".split(" "));
const shadowStyles = new WeakMap<Document, CSSStyleSheet>();
function neutralSheet(doc: Document) {
  let sheet = shadowStyles.get(doc);
  if (!sheet) {
    sheet = new doc.defaultView!.CSSStyleSheet();
    sheet.replaceSync(copyStyles);
    shadowStyles.set(doc, sheet);
  }
  return sheet;
}

/** Node.contains does not cross an open shadow boundary. */
function containsNode(root: Node, node: Node): boolean {
  if (root.contains(node)) return true;
  const tree = node.getRootNode();
  return tree instanceof ShadowRoot && containsNode(root, tree.host);
}

// Also used to snapshot an already-neutral page copy inside a loupe. Native
// deep cloning would upgrade custom elements and discard canvas pixels there.
export function neutralCloner(doc: Document, visit?: (from: Node, to: Node) => void,
  opened?: (from: ShadowRoot, to: ShadowRoot) => void) {
  let registry: CustomElementRegistry | undefined;
  function scoped() {
    if (typeof CustomElementRegistry === "undefined") throw new Error("Scoped custom element registries are unavailable");
    return registry ??= new CustomElementRegistry();
  }
  function shallow(from: Node) {
    if (!(from instanceof HTMLElement)) return from.cloneNode(false);
    const custom = from.localName.includes("-") || from.hasAttribute("is");
    let to: HTMLElement;
    if (from instanceof HTMLVideoElement) to = doc.createElement("canvas");
    else if (custom) to = doc.createElement(from.localName, { customElementRegistry: scoped() } as ElementCreationOptions);
    else if (shadowHosts.has(from.localName)) to = doc.createElement(from.localName);
    else return from.cloneNode(false);
    for (const attr of from.attributes) to.setAttributeNS(attr.namespaceURI, attr.name, attr.value);
    return to;
  }
  const clone = (from: Node): Node => {
    const to = shallow(from);
    visit?.(from, to);
    if (from instanceof Element && to instanceof Element) {
      for (const name of ["id", "name"]) if (blocked(to, name)) to.removeAttribute(name);
      if (to.hasAttribute("data-glass-surface")) return to;
      if ((from instanceof HTMLCanvasElement || from instanceof HTMLVideoElement) && to instanceof HTMLCanvasElement) {
        drawMedia(from, to);
      }
      const root = from.shadowRoot;
      if (root) {
        const shadow = to.attachShadow({ mode: "open", customElementRegistry: scoped() } as ShadowRootInit);
        to.setAttribute("data-glass-copy-shadow", "");
        const sheet = neutralSheet(doc);
        shadow.adoptedStyleSheets = [...root.adoptedStyleSheets.filter(s => s !== sheet), sheet];
        for (const child of root.childNodes) shadow.append(clone(child));
        opened?.(root, shadow);
      }
    }
    for (const child of from.childNodes) to.appendChild(clone(child));
    return to;
  };

  return clone;
}

/**
 * Fills `host` with a clone of `source` and keeps it in step. The clone is
 * patched in final state: the children of each changed parent are reconciled,
 * then attributes and text are copied. A glass surface inside `source` is
 * cloned empty and its changes are not copied, or the copy would copy itself.
 */
export function mirror(source: HTMLElement, host: HTMLElement, lens: HTMLElement, failed: (error: unknown) => void, positionedMember = false) {
  const doc = source.ownerDocument;
  const clones = new WeakMap<Node, Node>();
  const sources = new WeakMap<Node, Node>();
  const media = new Map<Media, HTMLCanvasElement>();
  const pending = new Map<HTMLElement | SVGElement, Element>();
  const mark = (from: Element, to: Element) => {
    if (to instanceof HTMLElement || to instanceof SVGElement) pending.set(to, from);
  };
  const shadows = new Map<ShadowRoot, ShadowRoot>();
  const observers = new Map<Node, MutationObserver>();
  function observe(root: HTMLElement | ShadowRoot) {
    const observer = new MutationObserver(records => {
      try { apply(records); } catch (error) { failed(error); }
    });
    observer.observe(root, watch);
    observers.set(root, observer);
    root.addEventListener("loadeddata", firstFrame, true);
    root.addEventListener("input", input, true);
    root.addEventListener("change", input, true);
    root.addEventListener("scroll", scroll, { capture: true, passive: true });
  }
  function unobserve(root: Node) {
    observers.get(root)?.disconnect();
    observers.delete(root);
    if (root instanceof ShadowRoot) shadows.delete(root);
    root.removeEventListener("loadeddata", firstFrame, true);
    root.removeEventListener("input", input, true);
    root.removeEventListener("change", input, true);
    root.removeEventListener("scroll", scroll, true);
  }

  const clone = neutralCloner(doc, (from, to) => {
    clones.set(from, to);
    sources.set(to, from);
    if (from instanceof Element && to instanceof Element && !to.hasAttribute("data-glass-surface")) mark(from, to);
    if ((from instanceof HTMLCanvasElement || from instanceof HTMLVideoElement) && to instanceof HTMLCanvasElement) media.set(from, to);
  }, (root, shadow) => {
    clones.set(root, shadow);
    shadows.set(root, shadow);
    if (!observers.has(root)) observe(root);
  });

  function markTree(from: Element) {
    for (const child of [from, ...from.querySelectorAll("*")]) {
      const to = clones.get(child);
      if (to instanceof Element) mark(child, to);
    }
  }

  const reconcile = (parent: Node) => {
    const target = clones.get(parent);
    if (!target) return; // Added in this batch: its parent's reconcile clones it whole.
    let at = target.firstChild;
    for (let child = parent.firstChild; child; child = child.nextSibling) {
      const known = clones.get(child);
      // A clone that left the copy may have missed changes while out: clone again.
      const want = known && containsNode(host, known) ? known : clone(child);
      if (want === at) at = at.nextSibling;
      else target.insertBefore(want, at);
    }
    while (at) {
      const next = at.nextSibling;
      target.removeChild(at);
      at = next;
    }
  };

  // A change inside an absolutely positioned element can change its height.
  const remarkAbsolute = (node: Node) => {
    const target = clones.get(node);
    const element = target instanceof Element ? target : target?.parentElement;
    const absolute = element?.closest("[data-glass-mark~='abs']");
    const from = absolute && sources.get(absolute);
    if (absolute && from instanceof Element) mark(from, absolute);
  };

  const apply = (records: MutationRecord[]) => {
    // Only mapped nodes participate. The surface itself carries layout attributes,
    // but none of its children (including this mirror's own DOM) enter the map.
    const live = records.filter(({ target, type }) => clones.has(target)
      && !(type === "childList" && target instanceof Element && target.hasAttribute("data-glass-surface"))
      && !target.parentElement?.closest("[data-glass-surface]"));
    for (const parent of new Set(live.filter(r => r.type === "childList").map(r => r.target))) reconcile(parent);
    for (const record of live) {
      const target = clones.get(record.target);
      if (!target) continue;
      remarkAbsolute(record.target);
      if (record.type === "characterData") (target as CharacterData).data = (record.target as CharacterData).data;
      if (record.type !== "attributes") continue;
      const name = record.attributeName!;
      if (blocked(target as Element, name)) continue;
      const value = (record.target as Element).getAttributeNS(record.attributeNamespace, name);
      if (value === null) (target as Element).removeAttributeNS(record.attributeNamespace, name);
      else (target as Element).setAttributeNS(record.attributeNamespace, name, value);
      // A new class or inline style can change what the marks stand for.
      if (!(target as Element).hasAttribute("data-glass-surface") && (positionedMember || name === "class" || name === "style")) {
        const from = record.target as Element;
        if (positionedMember) markTree(from);
        else mark(from, target as Element);
      }
    }
    if (live.some(r => r.removedNodes.length)) {
      for (const root of observers.keys()) {
        if (root instanceof ShadowRoot && !containsNode(source, root.host)) unobserve(root);
      }
    }
    // Wherever the change is: it can move what lies beneath the glass.
    if (live.length) repaint(lens);
  };

  // These property updates bypass the mutation observer. A throwing DOM
  // setter or canvas draw here must drop the same clone as a failed patch.
  function handle(update: (event: Event) => void) {
    return (event: Event) => {
      try {
        update(event);
        repaint(lens);
      } catch (error) { failed(error); }
    };
  }

  // A video can have no frame at clone time. Seed its first frame even off-lens.
  const firstFrame = handle(event => {
    const from = event.target;
    if (!(from instanceof HTMLVideoElement)) return;
    const to = media.get(from);
    if (to) drawMedia(from, to);
  });

  // State held in properties raises no mutation record: carry it by event.
  const input = handle(event => {
    const from = event.target as HTMLInputElement;
    // Names are stripped from clones, so a radio unchecked by its group fires nothing: sync them all.
    const fields = from.type === "radio" ? (event.currentTarget as HTMLElement | ShadowRoot).querySelectorAll<HTMLInputElement>("input[type=radio]") : [from];
    for (const field of fields) {
      const to = clones.get(field) as HTMLInputElement | undefined;
      if (to && "value" in to) {
        to.value = field.value;
        to.checked = field.checked;
      }
    }
  });
  const scroll = handle(event => {
    const from = event.target as Element;
    const to = clones.get(from) as Element | undefined;
    if (to) {
      to.scrollTop = from.scrollTop;
      to.scrollLeft = from.scrollLeft;
    }
  });
  try {
    host.replaceChildren(clone(source));
    observe(source);
    if (positionedMember) {
      const writes: Array<() => void> = [];
      applyMarks(writes);
      for (const write of writes) write();
    }
  } catch (error) {
    for (const root of observers.keys()) unobserve(root);
    throw error;
  }
  function applyMarks(writes: Array<() => void>) {
    for (const [target, from] of pending) {
      if (!target.isConnected) continue;
      if (positionedMember) {
        // Member content may be styled by ancestors outside the copy (e.g.
        // nav > button). Carry its resolved styles into the loupe's context.
        const live = getComputedStyle(from);
        const copy = getComputedStyle(target);
        const values: Array<[string, string]> = [];
        for (const key of live) {
          const value = live.getPropertyValue(key);
          if (copy.getPropertyValue(key) !== value) values.push([key, value]);
        }
        writes.push(() => { for (const [key, value] of values) target.style.setProperty(key, value); });
      }
      writes.push(readMark(from, target, positionedMember && from === source));
    }
    pending.clear();
  }
  const ancestors = positionedMember ? new MutationObserver(() => markTree(source)) : null;
  if (ancestors) {
    for (let el = source.parentElement; el; el = el.parentElement) ancestors.observe(el, { attributes: true });
  }
  const stopFollowing = followCopies(doc, lens, clones, media, shadows, writes => {
    // Changing the sheet list has no mutation record. Edits within a sheet
    // already reach both roots because they share the same stylesheet object.
    for (const [root, copy] of shadows) {
      const sheets = root.adoptedStyleSheets;
      if (sheets.length + 1 !== copy.adoptedStyleSheets.length ||
          sheets.some((sheet, i) => sheet !== copy.adoptedStyleSheets[i])) {
        writes.push(() => { copy.adoptedStyleSheets = [...sheets, neutralSheet(doc)]; });
      }
    }
    applyMarks(writes);
  }, remarkAbsolute, failed, source, positionedMember);
  return () => {
    ancestors?.disconnect();
    stopFollowing();
    for (const root of observers.keys()) unobserve(root);
    host.replaceChildren();
  };
}

// ---- Copies of one group ---------------------------------------------------

/**
 * More clones than this on a page warns in development. Each clone is patched
 * on every change to its backdrop; two copies were measured, and two groups
 * over two backdrops is the largest layout expected.
 */
export const CLONE_BUDGET = 4;
let liveClones = 0;

// Inherited values reach the clone from the glass's ancestors, not the page's:
// give the copy those of the backdrop's parent.
const inherited = [
  "color", "font-family", "font-size", "font-style", "font-weight", "font-stretch", "font-variant",
  "line-height", "letter-spacing", "word-spacing", "text-align", "text-indent", "text-transform",
  "white-space", "direction",
];

interface Copy {
  clip: HTMLElement;
  copy: HTMLElement;
  stop: () => void;
  placed: string;
}

function pinned(element: HTMLElement) {
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    const position = getComputedStyle(node).position;
    if (position === "fixed" || position === "sticky") return true;
  }
  return false;
}

function transparent(element: HTMLElement) {
  const style = getComputedStyle(element);
  return style.backgroundImage === "none" && /^(transparent|rgba\(.*,\s*0\))$/.test(style.backgroundColor);
}

export function inheritedValues(backdrop: HTMLElement) {
  const parent = backdrop.parentElement ?? backdrop;
  const style = getComputedStyle(parent);
  // getComputedStyle resolves a unitless line-height to pixels at the
  // parent's font size. Preserve the multiplier for differently sized text.
  return inherited.map(name => {
    const computed = name === "line-height" ? parent.computedStyleMap?.().get(name) : undefined;
    return [name, computed?.toString() ?? style.getPropertyValue(name)] as const;
  });
}

/**
 * Keeps a copy of every backdrop that can pass under `lens` inside it, placed
 * over the viewport. A backdrop outside a pinned group's horizontal span is
 * never cloned; one more than a screen from the glass is dropped, and cloned
 * again when it returns.
 */
export function startCopies(lens: HTMLElement, failed: WeakSet<HTMLElement>, report: (message: string, error: unknown) => void) {
  const doc = lens.ownerDocument;
  const view = doc.defaultView!;
  const copies = new Map<HTMLElement, Copy>();
  // A clone that could not be built or patched exposes the existing frost
  // underlay until its backdrop leaves and returns. No retry on a timer: an
  // error that repeats would flip the glass between refraction and frost.
  function fail(backdrop: HTMLElement, error: unknown) {
    failed.add(backdrop);
    drop(backdrop);
    report("Could not copy GlassBackdrop", error);
  }
  let isPinned: boolean | undefined;
  let frame = 0;
  const schedule = () => {
    frame ||= view.requestAnimationFrame(update);
  };
  const relayout = () => {
    isPinned = undefined;
    for (const copy of copies.values()) copy.placed = "";
    schedule();
  };

  function drop(backdrop: HTMLElement) {
    const copy = copies.get(backdrop);
    if (!copy) return;
    copy.stop();
    copy.clip.remove();
    copies.delete(backdrop);
    liveClones--;
  }

  function update() {
    frame = 0;
    // Reads first.
    const glass = lens.getBoundingClientRect();
    isPinned ??= pinned(lens);
    const root = doc.documentElement;
    const page = { width: root.clientWidth, height: root.scrollHeight, view: view.innerHeight, y: view.scrollY };
    const live = [...backdrops].filter(backdrop => backdrop.ownerDocument === doc && backdrop.isConnected);
    // A backdrop inside another is already in that one's copy.
    const marked = live.filter(backdrop => !live.some(other => other !== backdrop && other.contains(backdrop)))
      .sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    if (!marked.length) warnOnce("no-backdrop", "a glass group on the copy path found no GlassBackdrop, so Safari shows frost. Wrap the content behind the glass in GlassBackdrop.");
    const wanted = marked.map(backdrop => {
      const rect = backdrop.getBoundingClientRect();
      const outsideSpan = isPinned && (rect.right <= glass.left || rect.left >= glass.right);
      const far = glass.top - rect.bottom > page.view || rect.top - glass.bottom > page.view;
      if (far) failed.delete(backdrop);
      const keep = !outsideSpan && !far;
      let values;
      if (keep && !copies.has(backdrop) && !failed.has(backdrop)) {
        try {
          if (transparent(backdrop)) warnOnce("transparent", "a GlassBackdrop has a transparent background. Marked content must paint an opaque background, or Safari shows the page unbent through the glass.");
          values = inheritedValues(backdrop);
        } catch (error) { fail(backdrop, error); }
      }
      return { backdrop, rect, keep, values };
    });

    // Then writes.
    for (const backdrop of [...copies.keys()]) {
      if (!wanted.some(w => w.backdrop === backdrop && w.keep)) drop(backdrop);
    }
    for (const { backdrop, values } of wanted) {
      if (!values) continue;
      try {
        const clip = doc.createElement("div");
        clip.setAttribute("data-glass-clip", "");
        const copy = doc.createElement("div");
        copy.setAttribute("data-glass-copy", "");
        copy.setAttribute("aria-hidden", "true");
        copy.inert = true;
        for (const [name, value] of values) copy.style.setProperty(name, value);
        const viewport = doc.createElement("div");
        viewport.setAttribute("data-glass-viewport", "");
        viewport.append(copy);
        clip.append(viewport);
        const stop = mirror(backdrop, copy, lens, error => fail(backdrop, error));
        copies.set(backdrop, { clip, copy, stop, placed: "" });
      } catch (error) {
        fail(backdrop, error);
        continue;
      }
      liveClones++;
      if (liveClones > CLONE_BUDGET) warnOnce("budget", `the page holds ${liveClones} copies of marked content (groups × backdrops), over the budget of ${CLONE_BUDGET}. Each one is patched on every change on the copy path.`);
    }
    // Keep clips in the backdrops' document order. Move one only when it is out
    // of place: re-inserting a clip restarts its copy's scroll-driven animation,
    // which then draws a frame at its base margin, so a clip appended on every
    // scroll froze the copy at the top of the page until the scroll ended.
    let at = lens.firstElementChild;
    for (const { backdrop } of wanted) {
      const copy = copies.get(backdrop);
      if (!copy) continue;
      if (copy.clip !== at) lens.insertBefore(copy.clip, at);
      else at = at.nextElementSibling;
    }
    for (const { backdrop, rect } of wanted) {
      const copy = copies.get(backdrop);
      if (!copy) continue;
      // The clip stands in for the viewport; the margin animation moves the copy with the page.
      const placed = [-glass.left, -glass.top, page.width, page.view, rect.width, rect.left,
        rect.top + page.y, Math.max(0, page.height - page.view)].join();
      if (placed === copy.placed) continue;
      copy.placed = placed;
      const [left, top, width, height, copyWidth, copyLeft, start, range] = placed.split(",");
      copy.clip.style.setProperty("--glass-viewport-left", `${left}px`);
      copy.clip.style.setProperty("--glass-viewport-top", `${top}px`);
      copy.clip.style.setProperty("--glass-viewport-width", `${width}px`);
      copy.clip.style.setProperty("--glass-viewport-height", `${height}px`);
      Object.assign(copy.copy.style, { width: `${copyWidth}px`, marginLeft: `${copyLeft}px` });
      copy.copy.style.setProperty("--glass-scroll-start", `${start}px`);
      copy.copy.style.setProperty("--glass-scroll-range", `${range}px`);
    }
  }

  // Scroll moves the copy by itself; a scroll can still bring a backdrop near or
  // move a glass that is not pinned. Layout changes invalidate everything.
  const resize = new ResizeObserver(relayout);
  resize.observe(lens);
  resize.observe(doc.documentElement);
  const observeBackdrops = () => {
    for (const backdrop of backdrops) if (backdrop.ownerDocument === doc) resize.observe(backdrop);
    relayout();
  };
  observeBackdrops();
  listeners.add(observeBackdrops);
  view.addEventListener("scroll", schedule, { passive: true });
  view.addEventListener("resize", relayout);
  return {
    schedule,
    place() {
      view.cancelAnimationFrame(frame);
      update();
    },
    stop() {
      view.cancelAnimationFrame(frame);
      listeners.delete(observeBackdrops);
      resize.disconnect();
      view.removeEventListener("scroll", schedule);
      view.removeEventListener("resize", relayout);
      for (const backdrop of [...copies.keys()]) drop(backdrop);
    },
  };
}
