import { useEffect, useState, type CSSProperties } from "react";
import { GlassBackdrop, GlassGroup, Glass, GlassLoupe } from "../src";

// `?ramps=<backdrop>`: coded ramps and flats, the same as a native app
// drew under Apple's held lens to measure it, drawn per device
// pixel of the 1206 x 2622 iPhone 17 screen, under a regular bar of the size and
// place of Apple's resting tab bar (iOS 26.2). `&loupe` lifts the bar to Apple's
// held size and adds a held loupe with the measured fold at
// Apple's held lens's size and place. Positions are that app's screen pixels:
// `ox`, `oy` give the screen pixel of the viewport's top left (Safari's chrome),
// `shift` moves the whole scene (ramps and glass) up that many pixels.
const query = new URLSearchParams(location.search);
const W = 1206, H = 2622;
const num = (name: string) => Number(query.get(name)) || 0;
const ox = num("ox"), oy = num("oy"), shift = num("shift");

function tri(v: number, peak: number, slope: number) {
  const half = 255 / slope, d = Math.abs(v - peak) % (2 * half);
  return Math.round(255 - slope * Math.min(d, 2 * half - d));
}
function level(name: string, x: number, y: number) {
  switch (name) {
    case "vramp": return tri(y, 2465, 1.4);
    case "vrampi": return 255 - tri(y, 2465, 1.4);
    case "hramp": return tri(x, 210, 1);
    case "l2364": return y === 2364 ? 0 : 192; // One device pixel, 7 px inside the held rim.
    case "l2367": return y === 2367 ? 0 : 192;
    case "g64": return 64;
    case "g128": return 128;
    default: return 192;
  }
}

function useRamp(name: string) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    const canvas = document.createElement("canvas");
    canvas.width = W;
    canvas.height = H;
    const context = canvas.getContext("2d")!;
    const pixels = context.createImageData(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = level(name, x, y + shift), i = (y * W + x) * 4;
      pixels.data[i] = pixels.data[i + 1] = pixels.data[i + 2] = v;
      pixels.data[i + 3] = 255;
    }
    context.putImageData(pixels, 0, 0);
    canvas.toBlob(blob => setUrl(URL.createObjectURL(blob!)));
  }, [name]);
  return url;
}

/** A box in screen pixels (inclusive), as fixed CSS in the viewport. */
const place = (x0: number, x1: number, y0: number, y1: number): CSSProperties => ({
  position: "fixed", left: (x0 - ox) / 3, top: (y0 - shift - oy) / 3,
  width: (x1 - x0 + 1) / 3, height: (y1 - y0 + 1) / 3,
});

// Apple's outlines, measured from captures of the native app's g64 and g192.
const restBar = place(63, 1142, 2373, 2558);
const heldBar = place(42, 1163, 2369, 2562);
// Centre the unscaled member so the library lifts it onto the measured outline.
const heldLens = place(29, 391, 2357, 2574);
const lensWidth = Math.round(Number(heldLens.width) / 1.214), lensHeight = Math.round(Number(heldLens.height) / 1.352);

export function RampsFixture({ deliveryPath, resolution }: { deliveryPath: "auto" | "copy" | "backdrop-filter" | "frost"; resolution: "auto" | number }) {
  const loupe = query.has("loupe");
  const url = useRamp(query.get("ramps") || "g192");
  const bar = loupe ? heldBar : restBar;
  return <>
    <GlassBackdrop asChild><main className="ramps">
      {url && <img src={url} alt="" style={{ display: "block", margin: `${-oy / 3}px 0 0 ${-ox / 3}px`, width: W / 3, height: H / 3 }} />}
    </main></GlassBackdrop>
    {url && <GlassGroup asChild deliveryPath={deliveryPath} resolution={resolution}>
      <section className="ramps-bar" style={{ ...bar, padding: 0 }}>
        <Glass asChild><div style={{ width: "100%", height: "100%", borderRadius: 999 }} /></Glass>
      </section>
    </GlassGroup>}
    {url && loupe && <GlassLoupe held bend="fold" deliveryPath={deliveryPath} resolution={resolution} style={{
      ...heldLens, left: Number(heldLens.left) + (Number(heldLens.width) - lensWidth) / 2,
      top: Number(heldLens.top) + (Number(heldLens.height) - lensHeight) / 2, width: lensWidth, height: lensHeight }}>
      <div style={{ width: "100%", height: "100%", borderRadius: 999 }} />
    </GlassLoupe>}
  </>;
}
