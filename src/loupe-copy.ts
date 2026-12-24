// A loupe sees the surfaces and member content of overlapping
// groups. Only live React groups enter this registry, never their DOM copies.
import { eachFrame } from "./copy-frame";
import { inheritedValues, mirror, neutralCloner } from "./copy";

const groups = new Map<HTMLElement, HTMLElement[]>();
export function registerGroup(group: HTMLElement, members: HTMLElement[]) {
  groups.set(group, members);
  return () => { groups.delete(group); };
}

function overlaps(a: DOMRect, b: DOMRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

// The member remains measurable at rest, while its warm surface is hidden.
const mounted = new WeakMap<Document, Set<HTMLElement>>();
const watchers = new WeakMap<Document, Set<() => void>>();

export function registerLoupe(member: HTMLElement) {
  const doc = member.ownerDocument;
  let members = mounted.get(doc);
  if (!members) mounted.set(doc, members = new Set());
  members.add(member);
  watchers.get(doc)?.forEach(update => update());
  return () => {
    members.delete(member);
    watchers.get(doc)?.forEach(update => update());
  };
}

// A host can move either box by scrolling or writing a transform. Follow the
// pair in the copy's frame batch only while the document contains a loupe.
export function watchOverlap(doc: Document, check: () => void, failed: (error: unknown) => void) {
  let stop: (() => void) | undefined;
  function update() {
    check();
    if (mounted.get(doc)?.size) stop ??= eachFrame(doc, { read: check, failed });
    else { stop?.(); stop = undefined; }
  }
  let checks = watchers.get(doc);
  if (!checks) watchers.set(doc, checks = new Set());
  checks.add(update);
  update();
  return () => {
    stop?.();
    checks.delete(update);
  };
}

function overlapsGroup(origin: DOMRect, base: HTMLElement | null, members: HTMLElement[]) {
  return !!(base && overlaps(origin, base.getBoundingClientRect())) ||
    members.some(member => overlaps(origin, member.getBoundingClientRect()));
}

export function carriedByLoupe(group: HTMLElement, members: HTMLElement[]) {
  const loupes = mounted.get(group.ownerDocument);
  if (!loupes?.size) return false;
  const base = group.querySelector<HTMLElement>(":scope > [data-glass-surface]");
  for (const member of loupes) {
    if (overlapsGroup(member.getBoundingClientRect(), base, members)) return true;
  }
  return false;
}

function copyStyle(from: HTMLElement, to: HTMLElement) {
  const style = from.getAttribute("style") ?? "";
  if (to.getAttribute("style") !== style) to.setAttribute("style", style);
}

// Leave out the frost underlay and the definition: the bar's live filter id
// is shared. The scale must stay 2D: Safari draws a composited layer inside
// the outer filter unfiltered.
function snapshotSurface(surface: HTMLElement, clone: (from: Node) => Node, nativePage?: HTMLElement[]) {
  const copy = surface.cloneNode(false) as HTMLElement;
  if (nativePage) {
    const doc = surface.ownerDocument;
    const layer = doc.createElement("div");
    layer.dataset.glassLayer = "";
    const lens = doc.createElement("div");
    lens.dataset.glassLens = "";
    lens.style.filter = surface.style.backdropFilter;
    for (const clip of nativePage) lens.append(clone(clip));
    layer.append(lens);
    copy.append(layer);
    copy.style.backdropFilter = "none";
  } else {
    for (const child of surface.children) {
      if (!child.matches("svg, [data-glass-underlay]")) copy.append(clone(child));
    }
  }
  Object.assign(copy.style, { left: "0", top: "0", boxShadow: "none" });
  const layer = copy.querySelector<HTMLElement>(":scope > [data-glass-layer]");
  if (layer) {
    const share = Number(layer.style.getPropertyValue("--glass-share")) || 1;
    Object.assign(layer.style, { transform: `scale(${1 / share})`, willChange: "auto" });
  }
  return copy;
}

function groupCopy(group: HTMLElement, lens: HTMLElement, report: (message: string, error: unknown) => void) {
  const doc = group.ownerDocument;
  const holder = doc.createElement("div");
  holder.dataset.glassGroupCopy = "";
  holder.inert = true;
  holder.setAttribute("aria-hidden", "true");
  lens.append(holder);
  const labels = new Map<HTMLElement, { clip: HTMLElement; placed: string; stop: () => void }>();
  const snapshot = neutralCloner(doc);
  let painted: HTMLElement | undefined;
  let previous: HTMLElement | null = null;
  let filter: string | undefined;
  let clips: HTMLElement[] = [];

  function sync(surface: HTMLElement | null, members: HTMLElement[], origin: DOMRect) {
    const id = surface?.querySelector(":scope > svg filter")?.id;
    // A Chromium host may force just the loupe onto the copy path. Its
    // underlying backdrop-filter group then shares the loupe's page snapshots.
    const backdrop = group.dataset.glassPath === "backdrop-filter";
    const page = backdrop ? lens : surface?.querySelector<HTMLElement>(":scope > [data-glass-layer] > [data-glass-lens]");
    const live = Array.from(page?.querySelectorAll<HTMLElement>(":scope > [data-glass-clip]") ?? []);
    if (surface !== previous || filter !== id || clips.length !== live.length || live.some((clip, i) => clips[i] !== clip)) {
      previous = surface;
      filter = id;
      clips = live;
      painted?.remove();
      painted = undefined;
      if (surface) {
        try {
          painted = snapshotSurface(surface, snapshot, backdrop ? live : undefined);
          holder.prepend(painted);
        } catch (error) {
          report("Could not copy glass surface into loupe", error);
        }
      }
    }
    if (painted && surface) {
      const rect = surface.getBoundingClientRect();
      painted.style.width = surface.style.width;
      painted.style.height = surface.style.height;
      painted.style.borderRadius = surface.style.borderRadius;
      painted.style.transform = `translate(${rect.left - origin.left}px, ${rect.top - origin.top}px)`;
      const scroll = doc.defaultView!.scrollY + "px";
      if (holder.style.getPropertyValue("--glass-group-scroll") !== scroll) holder.style.setProperty("--glass-group-scroll", scroll);
      const nested = painted.querySelectorAll<HTMLElement>(":scope > [data-glass-layer] > [data-glass-lens] > [data-glass-clip]");
      live.forEach((clip, i) => {
        copyStyle(clip, nested[i]);
        if (backdrop) {
          nested[i].style.setProperty("--glass-viewport-left", -rect.left + "px");
          nested[i].style.setProperty("--glass-viewport-top", -rect.top + "px");
        }
        copyStyle(clip.querySelector("[data-glass-copy]")!, nested[i].querySelector("[data-glass-copy]")!);
      });
    }
    for (const [member, entry] of labels) {
      if (members.includes(member)) continue;
      entry.stop();
      entry.clip.remove();
      labels.delete(member);
    }
    for (const member of members) {
      const entry = labels.get(member);
      const clip = entry?.clip ?? doc.createElement("div");
      // Recreate the member's layout at its natural size, then move and scale
      // the whole box. Its children consequently keep their own layout.
      const rect = member.getBoundingClientRect();
      const w = member.offsetWidth, h = member.offsetHeight;
      const transform = `translate(${rect.left - origin.left}px, ${rect.top - origin.top}px) scale(${w ? rect.width / w : 1}, ${h ? rect.height / h : 1})`;
      const placed = [w, h, transform].join();
      if (entry?.placed !== placed) {
        clip.style.setProperty("--glass-member-height", h + "px");
        Object.assign(clip.style, { width: w + "px", paddingBottom: h + "px", transform });
        if (entry) entry.placed = placed;
      }
      if (entry) continue;
      clip.dataset.glassMemberCopy = "";
      holder.append(clip);
      for (const [key, value] of inheritedValues(member)) clip.style.setProperty(key, value);
      const fail = (error: unknown) => {
        clip.hidden = true;
        labels.get(member)?.stop();
        report("Could not copy glass member into loupe", error);
      };
      try {
        labels.set(member, { clip, placed, stop: mirror(member, clip, lens, fail, true) });
      } catch (error) {
        fail(error);
        labels.set(member, { clip, placed, stop() {} });
      }
    }
  }
  return {
    holder, sync,
    stop() {
      for (const entry of labels.values()) entry.stop();
      holder.remove();
    },
  };
}

export function copyGroups(lens: HTMLElement, placePage: () => void, report: (message: string, error: unknown) => void) {
  const surface = lens.closest<HTMLElement>("[data-glass-surface]")!;
  const view = lens.ownerDocument.defaultView!;
  const copies = new Map<HTMLElement, ReturnType<typeof groupCopy>>();
  const observer = new view.MutationObserver(records => {
    if (records.some(({ target }) => target === surface || target === lens ||
      (target instanceof Element && !surface.contains(target) && !target.parentElement?.closest("[data-glass-copy]")))) sync();
  });
  let observed: HTMLElement[] = [];
  let placement = "";
  function sync() {
    const origin = surface.getBoundingClientRect();
    const position = [origin.left, origin.top, origin.width, origin.height].join();
    if (position !== placement) {
      placement = position;
      placePage();
    }
    const wanted = new Set<HTMLElement>();
    for (const [group, members] of groups) {
      if (group.ownerDocument !== lens.ownerDocument) continue;
      const base = group.querySelector<HTMLElement>(":scope > [data-glass-surface]");
      if (!overlapsGroup(origin, base, members)) continue;
      wanted.add(group);
      let copy = copies.get(group);
      if (!copy) copies.set(group, copy = groupCopy(group, lens, report));
      copy.sync(base, members, origin);
    }
    for (const [group, copy] of copies) {
      if (!wanted.has(group)) { copy.stop(); copies.delete(group); }
    }
    // DOM order is the host's default stacking order, including after a
    // group leaves and comes back. Moving a settled clip restarts its timeline.
    const ordered = [...wanted].sort((a, b) => a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
    let after: HTMLElement | null = null;
    for (const group of ordered.reverse()) {
      const holder = copies.get(group)!.holder;
      if (holder.nextElementSibling !== after) lens.insertBefore(holder, after);
      after = holder;
    }
    const sources = [...groups.keys()].filter(group => group.ownerDocument === lens.ownerDocument);
    if (observed.length !== sources.length || sources.some((group, i) => group !== observed[i])) {
      observer.disconnect();
      observed = sources;
      observer.observe(surface, { attributes: true, childList: true, subtree: true });
      for (const group of sources) observer.observe(group, { attributes: true, childList: true, subtree: true });
    }
    if (!surface.hasAttribute("data-glass-loupe-ready")) surface.dataset.glassLoupeReady = "";
  }
  observer.observe(surface, { attributes: true, childList: true, subtree: true });
  sync();
  const stopFrame = eachFrame(lens.ownerDocument, {
    read: (_, writes) => writes.push(sync),
    failed: error => report("Could not follow glass groups beneath loupe", error),
  });
  return () => {
    stopFrame();
    observer.disconnect();
    for (const copy of copies.values()) copy.stop();
    delete surface.dataset.glassLoupeReady;
  };
}
