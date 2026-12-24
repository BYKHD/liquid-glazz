import { useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { Glass, GlassGroup, GlassLoupe, type GlassGroupProps, type GlassLoupeProps } from "liquid-glazz";
import { spring } from "motion";
import "./TabBar.css";

// A tab bar built on liquid-glazz. The bar is a GlassGroup; the lens is a GlassLoupe.
// This component owns the gesture, the lens's position spring, the snap and the keyboard;
// liquid-glazz draws the glass and the loupe's lift, squash and colour split.
// While held, the labels under the lens show in the selected colour, as Apple's do: a tinted
// copy of the row is the loupe's foreground, which liquid-glazz bends on its own. Each tab in
// it grows about its own centre with the lift, as Apple's do, so the part inside
// the lens stays over its tab, and the bar's own labels are cut away beneath the lens.
// The selection itself changes on release.

const TABS = ["Home", "Search", "Library", "More"];
const ICONS: Record<string, ReactNode> = {
  Home: <path d="M4 11 12 4.5l8 6.5v8.5a1 1 0 0 1-1 1h-4.25V15h-5.5v5.5H5a1 1 0 0 1-1-1Z" />,
  Search: <><circle cx="10.5" cy="10.5" r="6" /><path d="m15 15 5.25 5.25" /></>,
  Library: <><path d="M4.5 4.5h3.5v15.5H4.5zM10 4.5h3.5v15.5H10z" /><path d="m15.4 5.6 3.4-.9 3.4 14.9-3.4.9z" /></>,
  More: <><circle cx="5.5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="18.5" cy="12" r="1.6" /></>,
};
// Apple's tab bar, iPhone 17 Simulator, iOS 26.2: a 360 × 62 pt bar and a 98 × 54 pt selection
// 4 pt inside its ends. liquid-glazz grows the held lens to about 119 × 73 pt.
const BAR_W = 360;
const BAR_H = 62;
// The tabs sit 10 pt inside the bar's ends, 85 pt each, as Apple's do.
const PAD = 10;
const TAB_W = (BAR_W - 2 * PAD) / TABS.length;
const LENS_W = 98;
const LENS_H = 54;
const INSET = (BAR_H - LENS_H) / 2;
const HOLE = 1.5;
// The bar grows while held, as Apple's does (4.5 to 5%).
const LIFT = 1.045;
// Milliseconds of touch before the lift, near Apple's (0.35 s as recorded, input lag included).
// A shorter tap selects without lifting.
const HOLD = 200;
// Centred on its tab, but kept INSET inside the bar's ends.
const restX = (tab: number) => Math.max(INSET, Math.min(BAR_W - INSET - LENS_W, PAD + tab * TAB_W + (TAB_W - LENS_W) / 2));
const nearest = (px: number) => Math.max(0, Math.min(TABS.length - 1, Math.floor((px - PAD) / TAB_W)));
// Past the first and last tab the lens follows the finger on a rubber band that never passes
// OVER pt: Apple's held lens stops about 11.4 pt past its rest on an end tab, however far the
// finger goes (iOS 27.0 Simulator), 5.6 of them the bar's growth. Slope 0.55 at the edge, as
// UIScrollView's rubber band.
const OVER = 6.5;
const band = (d: number) => OVER * (1 - 1 / (0.55 * d / OVER + 1));
const liftSpring = spring(0.25, 0.35).toString();
const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Damped spring with unit mass (ω rad/s, ζ ratio). Retargeting keeps its velocity, so a reversed drag stays continuous. */
class Spring {
  v = 0;
  target: number;
  constructor(public x: number, public omega: number, public zeta: number) {
    this.target = x;
  }
  step(dt: number) {
    for (let n = Math.ceil(dt / 0.004), h = dt / n; n > 0; n--) {
      this.v += (-2 * this.zeta * this.omega * this.v - this.omega ** 2 * (this.x - this.target)) * h;
      this.x += this.v * h;
    }
  }
  get resting() {
    return Math.abs(this.x - this.target) < 0.05 && Math.abs(this.v) < 0.5;
  }
}

export function TabBar({ deliveryPath, resolution, bend = "fold", foregroundBend, foregroundBlur, activeColor = "#0a7aff" }:
  Pick<GlassGroupProps, "deliveryPath" | "resolution"> & Pick<GlassLoupeProps, "bend" | "foregroundBend" | "foregroundBlur">
  & { /** The selected tab's colour, also shown by the labels under the held lens. */ activeColor?: string }) {
  const root = useRef<HTMLElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const front = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(0);
  const [held, setHeld] = useState(false);
  const [x] = useState(() => new Spring(restX(0), 22, 0.6));
  const finger = useRef<number | null>(null);
  // A touch that has not lifted the lens yet: where it is, and the lift it waits for.
  const touch = useRef<{ at: number; timer: number } | null>(null);
  useEffect(() => () => clearTimeout(touch.current?.timer), []);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // One frame loop while the finger is down or the lens is still settling.
  const run = () => {
    if (frame.current) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.05);
      last = now;
      if (reducedMotion()) {
        x.x = x.target;
        x.v = 0;
      } else x.step(dt);
      // The lens is outside the bar's member, so carry it out with the bar's growth: Apple's
      // stands about 4 pt past the bar's end on an end tab, and its rim shows the page there.
      const grown = bar.current!.getBoundingClientRect().width / bar.current!.offsetWidth - 1 || 0;
      const at = x.x + grown * (x.x + LENS_W / 2 - BAR_W / 2);
      pill.current!.style.translate = `${x.x}px`;
      lens.current!.style.translate = `${at}px`;
      if (front.current) front.current.style.translate = `${-at}px`;
      cutRow();
      frame.current = finger.current !== null || !x.resting || Math.abs(grown) > 1e-4 ? requestAnimationFrame(tick) : 0;
    };
    frame.current = requestAnimationFrame(tick);
  };
  // While held, cut the lens as drawn out of the bar's labels: the foreground replaces them.
  // liquid-glazz scales the lens while held, and the bar is scaled too, so both are measured
  // and the hole is set in the bar's own pixels.
  const cutRow = () => {
    if (finger.current === null) {
      row.current!.style.clipPath = "";
      return;
    }
    const b = bar.current!, box = b.getBoundingClientRect(), l = lens.current!.getBoundingClientRect();
    const s = box.width / b.offsetWidth || 1;
    // HOLE pt wider all round: the fold reads the bar from just outside the lens's rim.
    const left = (l.left - box.left) / s - HOLE, top = (l.top - box.top) / s - HOLE;
    const w = l.width / s + 2 * HOLE, h = l.height / s + 2 * HOLE, r = Math.min(w, h) / 2;
    row.current!.style.clipPath = `path(evenodd, "M0 0H${b.offsetWidth}V${b.offsetHeight}H0Z` +
      `M${left + r} ${top}H${left + w - r}A${r} ${r} 0 0 1 ${left + w - r} ${top + h}H${left + r}A${r} ${r} 0 0 1 ${left + r} ${top}Z")`;
  };
  // Follow the finger, with a bounded rubber band past the first and last tab.
  const aim = (px: number) => {
    const lo = restX(0), hi = restX(TABS.length - 1), want = px - LENS_W / 2;
    x.target = want < lo ? lo - band(lo - want) : want > hi ? hi + band(want - hi) : want;
  };
  const select = (tab: number) => {
    setSelected(tab);
    x.target = restX(tab);
    x.zeta = 0.92;
    run();
  };
  // Measured against the unscaled wrapper: the bar itself grows while held.
  const local = (e: PointerEvent) => e.clientX - root.current!.getBoundingClientRect().left;

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    clearTimeout(touch.current?.timer);
    touch.current = { at: local(e), timer: window.setTimeout(lift, HOLD) };
  };
  const lift = () => {
    finger.current = touch.current!.at;
    touch.current = null;
    x.zeta = 0.6;
    aim(finger.current);
    setHeld(true);
    run();
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (touch.current) touch.current.at = local(e);
    if (finger.current === null) return;
    finger.current = local(e);
    aim(finger.current);
  };
  const up = () => {
    if (touch.current) {
      clearTimeout(touch.current.timer);
      select(nearest(touch.current.at));
      touch.current = null;
      return;
    }
    if (finger.current === null) return;
    const tab = nearest(finger.current);
    finger.current = null;
    cutRow();
    setHeld(false);
    select(tab);
  };

  return (
    <nav className="tab-bar" ref={root} aria-label="Sections"
      style={{ width: BAR_W, height: BAR_H, "--active": activeColor, "--pad": `${PAD}px`, "--lift": held ? LIFT : 1, "--lift-spring": liftSpring } as CSSProperties}>
      <GlassGroup asChild deliveryPath={deliveryPath} resolution={resolution}>
        <div className="tab-bar-group">
          {/* The labels sit inside the bar's member, so the loupe shows them bent beneath it. */}
          <Glass asChild>
            <div className="tab-bar-bar" ref={bar} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              {/* Apple's whole bar lightens while held, and the lens over it only a little more. */}
              <div className="tab-bar-light" data-held={held ? "" : undefined} />
              {/* The selection pill, under the labels; the loupe takes its place while held. */}
              <div className="tab-bar-pill" ref={pill} data-held={held ? "" : undefined} style={{ width: LENS_W, height: LENS_H, translate: `${restX(0)}px` }} />
              <div className="tab-bar-row" ref={row} data-held={held ? "" : undefined}>
                {TABS.map((label, i) =>
                  <button type="button" className="tab-bar-item" key={label} aria-current={i === selected ? "page" : undefined}
                    // Pointer selection is the bar's; detail 0 is a keyboard activation.
                    onClick={e => e.detail === 0 && select(i)}>
                    <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[label]}</svg>{label}
                  </button>)}
              </div>
            </div>
          </Glass>
        </div>
      </GlassGroup>
      {/* Painted above the bar by DOM order. Decoration only: the buttons are the controls. */}
      <GlassLoupe held={held} bend={bend} className="tab-bar-loupe" deliveryPath={deliveryPath} resolution={resolution}
        foregroundBend={foregroundBend} foregroundBlur={foregroundBlur} foreground={
          // Laid out in the lens's box: placed back over the bar, which the lift also scales.
          <div className="tab-bar-front" ref={front} style={{ top: -INSET, width: BAR_W, height: BAR_H, translate: `${-restX(0)}px` }}>
            <div className="tab-bar-tint">
              {TABS.map(label =>
                <span className="tab-bar-item" key={label}><svg viewBox="0 0 24 24">{ICONS[label]}</svg>{label}</span>)}
            </div>
          </div>
        }>
        <div className="tab-bar-lens" ref={lens} aria-hidden="true"
          style={{ top: INSET, width: LENS_W, height: LENS_H, translate: `${restX(0)}px` }} />
      </GlassLoupe>
    </nav>
  );
}
