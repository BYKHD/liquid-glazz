import type { CSSProperties } from "react";
import { Glass, GlassGroup, type GlassGroupProps } from "liquid-glazz";
import { spring } from "motion";
import "./PressButtons.css";

// Three buttons in one GlassGroup. Pressing one grows it on a CSS spring until it merges
// with its neighbours. Pure CSS, so the WebKit copy path follows it too.

const springs = {
  "--press-in": spring(0.2, 0.25).toString(),
  "--press-out": spring(0.3, 0.45).toString(),
} as CSSProperties;

export function PressButtons(props: Pick<GlassGroupProps, "deliveryPath" | "resolution">) {
  return (
    <GlassGroup asChild {...props}>
      <div className="press-buttons" style={springs}>
        {["One", "Two", "Three"].map(label =>
          <Glass asChild key={label}><button type="button">{label}</button></Glass>)}
      </div>
    </GlassGroup>
  );
}
