import type { ButtonHTMLAttributes, CSSProperties, PointerEvent } from "react";
import { Glass, GlassGroup, type GlassGroupProps } from "liquid-glazz";
import { spring } from "motion";
import "./Button.css";

// Glass buttons that grow, light up under the finger and lean towards it while pressed, as
// Apple's do. Each is a native button, so focus, the keyboard and the disabled state need
// nothing more. CSS drives the growth from :active, so the WebKit copy path follows it too.
// The numbers were measured on iOS 27.0.

// A pressed button grows by about this many px along its longer side, whatever its size.
const GROW = 15;
// Up to about this long, a button swings well past rest on release and lights up strongly.
const COMPACT = 120;
const springs = {
  "--press-in": spring(0.22, 0.37).toString(),
  "--swing": spring(0.33, 0.63).toString(),
  "--settle": spring(0.28, 0.36).toString(),
} as CSSProperties;
// A button follows a finger that slides away by about this share of the distance.
const LEAN = 0.02;

// Read on each press, as a new label changes the size. The light starts at x, y.
function press(b: HTMLElement, x = b.offsetWidth / 2, y = b.offsetHeight / 2) {
  const long = Math.max(b.offsetWidth, b.offsetHeight), compact = long <= COMPACT;
  const set = (name: string, value: string) => b.style.setProperty(name, value);
  set("--grow", String(1 + GROW / long));
  set("--press-out", `var(${compact ? "--swing" : "--settle"})`);
  set("--light", compact ? "34%" : "13%");
  set("--x", `${x}px`);
  set("--y", `${y}px`);
  set("--lean", "0px 0px");
}

function down(e: PointerEvent<HTMLElement>) {
  const b = e.currentTarget, box = b.getBoundingClientRect(), { clientX, clientY } = e;
  press(b, clientX - box.left, clientY - box.top);
  // On the window, so a mouse that leaves the button still leads it.
  const move = (to: globalThis.PointerEvent) => {
    b.style.setProperty("--x", `${to.clientX - box.left}px`);
    b.style.setProperty("--y", `${to.clientY - box.top}px`);
    b.style.setProperty("--lean", `${LEAN * (to.clientX - clientX)}px ${LEAN * (to.clientY - clientY)}px`);
  };
  const done = new AbortController(), end = () => done.abort();
  addEventListener("pointermove", move, done);
  addEventListener("pointerup", end, done);
  addEventListener("pointercancel", end, done);
}

type Look = Pick<GlassGroupProps, "tint" | "deliveryPath" | "resolution">;

/** One button on its own glass. `tint` colours it, for the main action. */
export function Button({ tint, deliveryPath, resolution, circle, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & Look & {
  /** Round, for an icon. Give it an `aria-label`. */ circle?: boolean;
}) {
  // A disabled button drops its tint.
  const colour = props.disabled ? undefined : tint;
  return (
    <GlassGroup tint={colour} deliveryPath={deliveryPath} resolution={resolution} style={{ ...springs, "--tint": colour } as CSSProperties}>
      <Glass asChild className="button" data-tinted={colour && ""} data-circle={circle ? "" : undefined}
        onPointerDown={down} onKeyDown={e => press(e.currentTarget)}>
        <button type="button" {...props} />
      </Glass>
    </GlassGroup>
  );
}

export function Buttons(look: Pick<Look, "deliveryPath" | "resolution">) {
  return (
    <div className="buttons">
      <Button {...look} circle aria-label="Add"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16" /></svg></Button>
      <Button {...look}>Share</Button>
      <Button {...look} tint="#0088ff">Continue</Button>
      <Button {...look} disabled>Undo</Button>
    </div>
  );
}
