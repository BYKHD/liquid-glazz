import { useEffect, useRef, useState } from "react";
import { GlassBackdrop, GlassLoupe, type GlassGroupProps } from "liquid-glazz";
import "./Slider.css";

// A slider whose knob turns to clear glass while held. A native range input on top owns
// the drag, the keyboard and the semantics; the knob only draws where the value is.

const TRACK_W = 280;
const KNOB_W = 37;
// Apple's held slider knob grows from 37 × 24 to about 56.7 × 37.1 pt and does not split colour (iOS 27.0).
const HELD_SCALE = [1.53, 1.55] as const;
// However short the tap, Apple's glass stays up for about this many ms from the touch (iOS 27.0).
const MIN_HOLD = 220;

export function Slider({ deliveryPath, resolution }: Pick<GlassGroupProps, "deliveryPath" | "resolution">) {
  const [value, setValue] = useState(40);
  const [held, setHeld] = useState(false);
  const press = useRef({ at: 0, release: 0 });
  useEffect(() => () => clearTimeout(press.current.release), []);
  const down = () => {
    clearTimeout(press.current.release);
    press.current.at = performance.now();
    setHeld(true);
  };
  const up = () => {
    press.current.release = window.setTimeout(() => setHeld(false), MIN_HOLD - (performance.now() - press.current.at));
  };
  const x = (value / 100) * (TRACK_W - KNOB_W);
  return (
    <div className="slider" style={{ width: TRACK_W }}>
      {/* On WebKit a loupe shows only marked content, so the track is a backdrop too. */}
      <GlassBackdrop className="slider-track">
        {/* The fill ends under the knob's centre, where the glass shows it. */}
        <div className="slider-fill" style={{ width: x + KNOB_W / 2 }} />
      </GlassBackdrop>
      <GlassLoupe held={held} heldScale={HELD_SCALE} split={false} className="slider-loupe" deliveryPath={deliveryPath} resolution={resolution}>
        <div className="slider-knob" style={{ width: KNOB_W, translate: `${x}px` }} />
      </GlassLoupe>
      <input type="range" aria-label="Volume" min={0} max={100} step="any" value={value}
        onChange={e => setValue(Number(e.target.value))}
        onPointerDown={down} onPointerUp={up} onPointerCancel={up} />
    </div>
  );
}
