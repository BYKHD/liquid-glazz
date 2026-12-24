import { useState } from "react";
import { GlassBackdrop, GlassLoupe, type GlassGroupProps } from "liquid-glazz";
import "./Slider.css";

// A slider whose knob turns to clear glass while held. A native range input on top owns
// the drag, the keyboard and the semantics; the knob only draws where the value is.

const TRACK_W = 280;
const KNOB_W = 38;
// Apple's held slider knob grows as its switch thumb does: 37 × 24 to about 57 × 37 pt (iOS 26.2).
const HELD_SCALE = [1.56, 1.55] as const;

export function Slider({ deliveryPath, resolution }: Pick<GlassGroupProps, "deliveryPath" | "resolution">) {
  const [value, setValue] = useState(40);
  const [held, setHeld] = useState(false);
  return (
    <div className="slider" style={{ width: TRACK_W }}>
      {/* On WebKit a loupe shows only marked content, so the track is a backdrop too. */}
      <GlassBackdrop className="slider-track">
        <div className="slider-fill" style={{ width: `${value}%` }} />
      </GlassBackdrop>
      <GlassLoupe held={held} heldScale={HELD_SCALE} className="slider-loupe" deliveryPath={deliveryPath} resolution={resolution}>
        <div className="slider-knob" style={{ width: KNOB_W, translate: `${(value / 100) * (TRACK_W - KNOB_W)}px` }} />
      </GlassLoupe>
      <input type="range" aria-label="Volume" min={0} max={100} step="any" value={value}
        onChange={e => setValue(Number(e.target.value))}
        onPointerDown={() => setHeld(true)} onPointerUp={() => setHeld(false)} onPointerCancel={() => setHeld(false)} />
    </div>
  );
}
