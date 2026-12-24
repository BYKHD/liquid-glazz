import { createElement } from "react";

// Count real constructor calls across all source and copied instances.
class HazardCounter extends HTMLElement {
  static builds = 0;
  constructor() {
    super();
    HazardCounter.builds++;
    const root = this.attachShadow({ mode: "open" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("b { color: rgb(1, 2, 3) }");
    root.adoptedStyleSheets = [sheet];
    root.innerHTML = "<b>shadow text</b><slot></slot>";
  }
}

if (new URLSearchParams(location.search).has("hazards") && !customElements.get("hazard-counter")) {
  customElements.define("hazard-counter", HazardCounter);
}

export function Hazards() {
  return <div className="hazards">
    <i className="hazard-animation" style={{ opacity: 0.8 }} />
    <canvas className="hazard-canvas" width="48" height="24" ref={canvas => {
      if (!canvas) return;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!; // As in rgb (copy-checks.ts).
      ctx.fillStyle = "red";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }} />
    <video className="hazard-video" width="48" height="24" src="/hazard-frames.mp4" muted playsInline preload="auto" />
    {createElement("hazard-counter", null, "light text")}
    <i className="hazard-plane" /><i className="hazard-depth" />
    <i className="hazard-backdrop" /><i className="hazard-fixed" />
    <div className="hazard-scroller"><div /></div>
  </div>;
}
