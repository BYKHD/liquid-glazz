// A tinted glass group's colours. Plain functions, except readColour.

/** Red, green, blue and alpha, 0 to 1. */
export type Colour = readonly [r: number, g: number, b: number, a: number];
type Rgb = [number, number, number];

/** A computed CSS colour in sRGB. A canvas reads every notation the browser does. */
export function readColour(doc: Document, css: string): Colour {
  const canvas = doc.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Cannot read a tint without a 2D canvas");
  context.fillStyle = css;
  context.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
  return [r / 255, g / 255, b / 255, a / 255];
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * What Apple's tinted glass shows over black and over white; in between it follows the
 * brightness beneath in a straight line, and never its colour. Measured on iOS 27.0 with
 * sixteen tints. Light glass is the tint itself over white, and over black a darker, more
 * saturated one: 0.78 of its lightness (the middle of its largest and smallest channel).
 * Dark glass is the tint over black and 1.094 of its lightness over white. Within 4 levels
 * of 255, a red within 10. Greys were not fitted: they hold still here, where Apple's
 * move by up to 37 levels.
 */
export function tintRange([r, g, b]: Colour, dark: boolean): [black: Rgb, white: Rgb] {
  const most = Math.max(r, g, b), least = Math.min(r, g, b);
  const middle = (most + least) / 2;
  const tint: Rgb = [r, g, b];
  if (most - least < 0.03) return [tint, tint];
  const shown = dark ? Math.min(1, 1.094 * middle) : 0.78 * middle;
  const chroma = dark ? 0.955 * Math.min(shown, 1 - shown) / Math.min(middle, 1 - middle)
    : Math.min(0.42 / Math.min(0.5, 1 - middle), 2.5);
  const other = tint.map(v => clamp01(shown + chroma * (v - middle))) as Rgb;
  return dark ? [tint, other] : [other, tint];
}
