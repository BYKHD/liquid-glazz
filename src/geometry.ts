import type { Member } from "./field";
import type { Colour } from "./tint";

export type LoupeProfile = "fold" | "bevel";

/** Held points per built-map point on each axis. Part of the shape's cache key. */
export interface LoupeBend {
  profile: LoupeProfile;
  x: number;
  y: number;
}

export interface GroupShape {
  width: number;
  height: number;
  spacing: number;
  density: number;
  members: Member[];
  /** Clear glass bends deeper. Absent for regular, so its keys stay as they were. */
  clear?: true;
  /** A held loupe's measured profile, or a plain bevel as shares of the smallest side. The bevel
   * draws the foreground's bend; `experiments.lens`, an internal instrument that is not public
   * API, also puts one in place of the measured profile. */
  bend?: LoupeBend | [shift: number, bevel: number];
  /** A held loupe's foreground bend: a bevel as shares of the smallest side. */
  foreground?: [shift: number, bevel: number];
  /** Light glass's tint, which its outline takes. */
  tint?: Colour;
}

// Boxes measured under a transform differ in their last bits from frame to
// frame (103.99998 then 103.99999 pt): round the surface-relative offsets and
// sizes, never the page position, so a group that only moves keeps one key and
// its maps.
const round = (v: number) => Math.round(v * 100) / 100;

export function groupBox(boxes: Member[], spacing: number, density: number, clear = false, bend?: GroupShape["bend"],
  foreground?: GroupShape["foreground"], tint?: Colour) {
  const visible = boxes.filter(box => box.w > 0 && box.h > 0);
  if (!visible.length) return null;
  // A smooth union can extend beyond its members by spacing / 4. Leave a
  // pixel for coverage at the outline. A single member needs no margin.
  const pad = visible.length > 1 ? Math.ceil(spacing / 4) + 1 : 0;
  const left = Math.min(...visible.map(box => box.x)) - pad;
  const top = Math.min(...visible.map(box => box.y)) - pad;
  const shape: GroupShape = {
    width: round(Math.max(...visible.map(box => box.x + box.w)) + pad - left),
    height: round(Math.max(...visible.map(box => box.y + box.h)) + pad - top),
    spacing, density,
    members: visible.map(({ x, y, w, h, r }) => ({ x: round(x - left), y: round(y - top), w: round(w), h: round(h), r: round(r) })),
    ...(clear && { clear: true as const }),
    ...(bend && { bend }),
    ...(foreground && { foreground }),
    ...(tint && { tint }),
  };
  return { left, top, shape, key: JSON.stringify(shape) };
}
