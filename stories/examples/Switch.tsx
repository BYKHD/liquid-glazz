import { useEffect, useRef, useState, type PointerEvent } from "react";
import { GlassBackdrop, GlassLoupe, type GlassGroupProps, type GlassLoupeProps } from "liquid-glazz";
import "./Switch.css";

// A switch whose thumb turns to clear glass while pressed and follows a drag along the
// track. As through Apple's, the track looks smaller inside the glass, with no colour
// split. A native checkbox with the switch role on top owns the toggle, the keyboard and
// the semantics.

const TRACK_W = 63;
const THUMB_W = 37;
const INSET = 2;
const OFF_X = INSET, ON_X = TRACK_W - THUMB_W - INSET;
// Apple's held switch thumb grows from 37 × 24 to about 58 × 38.4 pt (iOS 27.0).
const HELD_SCALE = [1.57, 1.6] as const;
// However short the tap, Apple's glass stays up for about this many ms from the touch (iOS 27.0).
const MIN_HOLD = 220;
// Travel in CSS px before a press counts as a drag rather than a tap.
const SLOP = 3;

export function Switch({ deliveryPath, resolution, bend = "fold" }:
  Pick<GlassGroupProps, "deliveryPath" | "resolution"> & Pick<GlassLoupeProps, "bend">) {
  const [on, setOn] = useState(false);
  const [held, setHeld] = useState(false);
  // The thumb's position while dragged; null when it sits at its state's end.
  const [dragX, setDragX] = useState<number | null>(null);
  const press = useRef<{ at: number; pointerX: number; thumbX: number; dragged: boolean } | null>(null);
  const release = useRef(0);
  useEffect(() => () => clearTimeout(release.current), []);
  const swallowClick = useRef(false);
  const shownOn = dragX === null ? on : dragX > (OFF_X + ON_X) / 2;

  const down = (e: PointerEvent<HTMLInputElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    swallowClick.current = false;
    clearTimeout(release.current);
    press.current = { at: performance.now(), pointerX: e.clientX, thumbX: on ? ON_X : OFF_X, dragged: false };
    setHeld(true);
  };
  const move = (e: PointerEvent<HTMLInputElement>) => {
    const p = press.current;
    if (!p) return;
    const dx = e.clientX - p.pointerX;
    if (!p.dragged && Math.abs(dx) < SLOP) return;
    p.dragged = true;
    setDragX(Math.min(ON_X, Math.max(OFF_X, p.thumbX + dx)));
  };
  const up = (cancelled: boolean) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    // Only the glass waits: the thumb sets off at once, so a tap's crosses while lifted.
    release.current = window.setTimeout(() => setHeld(false), MIN_HOLD - (performance.now() - p.at));
    if (!p.dragged) return;
    // A drag settles on the nearer end, and the click it ends must not toggle again.
    if (!cancelled) setOn(shownOn);
    swallowClick.current = !cancelled;
    setDragX(null);
  };

  return (
    <label className="switch" style={{ width: TRACK_W }}>
      {/* On WebKit a loupe shows only marked content, so the track is a backdrop too. */}
      <GlassBackdrop className="switch-track" data-on={shownOn ? "" : undefined} />
      <GlassLoupe held={held} heldScale={HELD_SCALE} bend={bend} split={false} className="switch-loupe" deliveryPath={deliveryPath} resolution={resolution}>
        <div className="switch-thumb" data-dragging={dragX === null ? undefined : ""}
          style={{ width: THUMB_W, translate: `${dragX ?? (on ? ON_X : OFF_X)}px` }} />
      </GlassLoupe>
      {/* React runs onClick before onChange for the same click: a swallowed click is
          cancelled there and ignored here. A drag may end with no click, so the next press
          or key clears the flag. */}
      <input type="checkbox" role="switch" aria-label="Wi-Fi" checked={on}
        onClick={e => { if (swallowClick.current) e.preventDefault(); }}
        onChange={e => {
          if (swallowClick.current) swallowClick.current = false;
          else setOn(e.target.checked);
        }}
        onKeyDown={() => { swallowClick.current = false; }}
        onPointerDown={down} onPointerMove={move} onPointerUp={() => up(false)} onPointerCancel={() => up(true)} />
    </label>
  );
}
