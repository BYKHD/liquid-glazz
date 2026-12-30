// Maps: images that describe one optical property of a glass group at every
// pixel. Plain functions over a sampled field, no DOM.

import type { GroupShape, LoupeBend } from "./geometry";
import type { Field, Member } from "./field";

export interface MapImage {
  width: number;
  height: number;
  /** RGBA bytes, not premultiplied. */
  data: Uint8ClampedArray;
}

/** Group bevels follow the resting iOS 27.0 capsules. The loupe profiles
 * follow Apple's held controls, measured in points at the settled lift. */
export function bendOf(members: Member[], clear = false, bend?: GroupShape["bend"]) {
  const size = Math.min(...members.map(m => Math.min(m.w, m.h)));
  if (bend && !Array.isArray(bend)) {
    const height = members[0].h * bend.y;
    // Largest absolute shift in held points. The fold is strongest right at the
    // outline (+6.3 pt); its outward extremum is −4.07 pt. The bevel fits the top,
    // bottom and end of Apple's held slider knob on iOS 27.0 within 0.4 pt.
    const fold = bend.profile === "fold";
    const amount = fold ? foldShift(0, Infinity) : 0.3 * height;
    const depth = fold ? 22 - 4 * clamp01((height - 44) / (72.67 - 44)) : 0.18 * height;
    return { size, amount, depth, loupe: bend };
  }
  const [shift, bevel] = bend ?? (clear ? [0.65, 0.36] : [0.5, 0.25]);
  return { size, amount: Math.min(size * shift, 60), depth: Math.min(size * bevel, 20) };
}

/** The foreground bevel's depth in held heights, fitted by eye to Apple's held tab lens. */
export const foregroundBevel = 0.22;

const clamp01 = (v: number) => Math.min(Math.max(v, 0), 1);

function image(field: Field): MapImage {
  return { width: field.width, height: field.height, data: new Uint8ClampedArray(field.width * field.height * 4) };
}

// Where the gradient is nearly flat (symmetric joints) the normal is noise.
// Shift and rim fade out between these two gradient magnitudes.
const UNSTABLE_BELOW = 0.1;
const STABLE_ABOVE = 0.4;

/** 1 where the normal can be trusted, 0 where it cannot. */
export function stability(steepness: number): number {
  const t = clamp01((steepness - UNSTABLE_BELOW) / (STABLE_ABOVE - UNSTABLE_BELOW));
  return t * t * (3 - 2 * t);
}

/** Quarter-circle bevel, steepest at the rim and flat at the inner end. */
export function bevel(distance: number, depth: number): number {
  const t = clamp01(-distance / depth);
  return 1 - Math.sqrt(1 - (1 - t) * (1 - t));
}

// Cubic Hermite interpolation of shift, with endpoint slopes in pt/pt.
function hermite(t: number, span: number, a: number, b: number, da: number, db: number) {
  const u = t / span, v = 1 - u;
  return v * v * ((1 + 2 * u) * a + u * span * da)
    + u * u * ((3 - 2 * u) * b - v * span * db);
}

/** Source depth minus output depth, in held points. The rim is absolute: from
 * the outline a quarter circle falls to a source 0.3 pt in, 2.9 pt deep, and a
 * parabola returns. One fit for the top, the bottom and the end of the held tab
 * lens on iOS 27.0, within 1 device px.
 * The return interpolates the measured 44 and 72.67 pt tails of iOS 26.2. */
export function foldShift(t: number, end: number) {
  if (t >= end) return 0;
  const rim = (d: number) => 0.3 + (d < 2.9 ? 6 * bevel(-d, 2.9) : 0.17 * (d - 2.9) ** 2) - d;
  if (t <= 8.3) return rim(t);
  const small = (end - 18) / 4;
  // The steep inner branch meets a nearly flat bar-layer decode by 10 pt.
  const at10 = -2.7 + 0.1 * small, slope10 = 0.3 * small;
  if (t < 10) return hermite(t - 8.3, 1.7, rim(8.3), at10, 2 * 0.17 * (8.3 - 2.9) - 1, slope10);
  const shoulder = end - 2;
  const atShoulder = -0.42 - 0.48 * small, slope = 0.32 - 0.26 * small;
  if (t < shoulder) return hermite(t - 10, shoulder - 10, at10, atShoulder, slope10, slope);
  return hermite(t - shoulder, 2, atShoulder, 0, slope, 0);
}

/** SVG scale in map points. Allow both signs on the most compressed held axis.
 * WebKit misplaces the copy past a scale near the shape's smallest side, and
 * Playwright's WebKit blanks the top rows past about 160 whatever the size.
 * A loupe's scale stops at 0.9 of that side and at 150. The bevel takes 0.6 of the
 * side, so it meets only the second, on built sides over 250 pt, where the bytes
 * saturate next to the outline. The fold never reaches either. */
export function displacementScale(amount: number, loupe?: LoupeBend, size = Infinity) {
  return loupe ? Math.min(2 * amount / Math.min(loupe.x, loupe.y), 0.9 * size, 150) : 2 * amount;
}

/**
 * Displacement maps, one grey image per axis. Each stores the offset, in points,
 * from which a pixel reads the backdrop: 0.5 + offset / filterScale. The offset
 * follows the normal and can turn outward in a fold. Use them with
 * `feDisplacementMap scale = filterScale`.
 *
 * Two grey images, because of how the filter has to carry them (see glass.ts):
 * the horizontal offset travels as alpha and the vertical one as a grey colour.
 * Known cost: filters store pixels premultiplied in 8 bits, so where alpha is low
 * (the outer few points of a rim that faces right) the grey beside it moves in
 * coarse steps: on a 64 pt capsule, worst 5 device px vertically at 2x, 10 at 3x.
 * Widening the scale or flooring alpha only trades that for lost precision or
 * lost horizontal shift. Engines sample at whole device pixels, so steps of
 * filterScale / 255 points are fine while filterScale x DPR <= 255.
 */
export function displacementMaps(
  field: Field,
  amount: number,
  depth: number,
  fadeUnstable = true,
  loupe?: LoupeBend,
  size?: number,
): { x: MapImage; y: MapImage; filterScale: number } {
  const x = image(field);
  const y = image(field);
  const filterScale = displacementScale(amount, loupe, size);
  for (let o = 0; o < field.distance.length; o++) {
    const d = field.distance[o];
    let shift = 0;
    if (d < 0 && loupe) {
      const k = Math.hypot(field.normalX[o] * loupe.x, field.normalY[o] * loupe.y);
      if (k > 0) {
        const t = -d * k;
        // The fold's captures call the first outline row depth zero. Its centre is
        // 1/6 pt inside the geometric boundary at 3×, on either rim.
        shift = (loupe.profile === "fold" ? foldShift(Math.max(0, t - 1 / 6), depth) : amount * bevel(-t, depth)) / k;
      }
    } else if (d < 0) {
      shift = amount * bevel(d, depth);
    }
    if (fadeUnstable) shift *= stability(field.steepness[o]);
    const p = o * 4;
    x.data[p] = x.data[p + 1] = x.data[p + 2] = Math.round(255 * (0.5 - (shift * field.normalX[o]) / filterScale));
    y.data[p] = y.data[p + 1] = y.data[p + 2] = Math.round(255 * (0.5 - (shift * field.normalY[o]) / filterScale));
    x.data[p + 3] = y.data[p + 3] = 255;
  }
  return { x, y, filterScale };
}

// Clear clips on the flat top before the diagonals reach their peaks. Rows
// give equal-grey lift / 101 at 0, 22.5, 45, 67.5 and 90 degrees from the
// side, interpolated at the physical sample depths of both capsule sizes.
export const clearDepths = [0.16, 0.45, 0.55, 0.86, 1.02, 1.17, 2.17, 4.17, 8];
export const clearNormals = [0, Math.sin(Math.PI / 8), Math.SQRT1_2, Math.cos(Math.PI / 8), 1];
export const clearLift = [
  [0, 0, 0.32, 0.31, 1], [0, 0.16, 0.45, 0.84, 1], [0, 0.14, 0.37, 0.75, 0.97],
  [0, 0.08, 0.15, 0.54, 0.68], [0, 0.04, 0.02, 0.39, 0.48], [0, 0, 0.02, 0.15, 0.30],
  [0, 0, 0.02, 0.09, 0.17], [0, 0, 0.01, 0.05, 0.06], [0, 0, 0, 0, 0],
];

function clearHighlight(x: number, v: number) {
  if (x >= 8) return 0;
  let col = 1, row = 1;
  while (col < 4 && v > clearNormals[col]) col++;
  while (x > clearDepths[row]) row++;
  const angle = (v - clearNormals[col - 1]) / (clearNormals[col] - clearNormals[col - 1]);
  const depth = clamp01((x - clearDepths[row - 1]) / (clearDepths[row] - clearDepths[row - 1]));
  const at = (r: number) => clearLift[r][col - 1] * (1 - angle) + clearLift[r][col] * angle;
  return at(row - 1) * (1 - depth) + at(row) * depth;
}

// iOS 27, 44 and 62 pt capsules at 3x. The band reaches the lobe at the
// fourth inside pixel (1 1/6 pt). Clear clips at the pole before the band
// reaches its peak. Gate the unclipped band so the curved end stays softer.
export function highlightMap(field: Field, clear = false): MapImage {
  const out = image(field);
  for (let o = 0; o < field.distance.length; o++) {
    const d = field.distance[o];
    const x = Math.max(0, -d);
    const v = Math.abs(field.normalY[o]);
    let h;
    if (clear) h = clearHighlight(x, v);
    else {
      const band = Math.max(0, 7 / 6 - x) * v * v;
      const tail = Math.exp(-Math.max(0, x - 7 / 6) / 2.2) * v ** 4.5;
      const lower = field.normalY[o] > 0;
      const ingress = 1 - clamp01((0.35 - x) / 0.23) * Math.min(1, Math.abs(field.normalX[o]) * 8) * v ** 4;
      h = ingress * clamp01((lower ? 0.71 : 0.76) * band + (lower ? 0.16 : 0.24) * tail);
    }
    const p = o * 4;
    out.data[p] = out.data[p + 1] = out.data[p + 2] = 255;
    out.data[p + 3] = Math.round(255 * h * stability(field.steepness[o])
      * clamp01(0.5 - d * field.scale));
  }
  return out;
}

/** Coverage map: white, with alpha as the antialiased inside of the merged outline. */
export function coverageMap(field: Field): MapImage {
  const out = image(field);
  for (let o = 0; o < field.distance.length; o++) {
    const p = o * 4;
    out.data[p] = out.data[p + 1] = out.data[p + 2] = 255;
    out.data[p + 3] = Math.round(255 * clamp01(0.5 - field.distance[o] * field.scale));
  }
  return out;
}

/**
 * A loupe foreground's rim mask, white with alpha as the blurred
 * share. It is read back from the foreground's own displacement, a bevel whose
 * offset is `amount` at the outline and 0 at its depth, so the GPU's and the
 * CPU's maps give the same mask. The bevel's quarter circle is inverted to a
 * linear fade: 1 at the outline to 0 at the bevel's depth. Offsets within a
 * level and a half of neutral read as the interior, so 8-bit rounding of a
 * still map leaves the middle sharp.
 */
export function rimMask(x: MapImage, xChannel: number, y: MapImage, yChannel: number): MapImage {
  const out = { width: x.width, height: x.height, data: new Uint8ClampedArray(x.data.length) };
  for (let p = 0; p < out.data.length; p += 4) {
    out.data[p] = out.data[p + 1] = out.data[p + 2] = 255;
    out.data[p + 3] = Math.round(255 * rimFade(x.data[p + xChannel], y.data[p + yChannel]));
  }
  return out;
}

/**
 * Where a held tab lens lightens what it shows, white with alpha as the share.
 * Apple's lightens the bar in its middle, not the page in the rim's band (the
 * outer 7 pt of 73): over the bar the rim stays darker and rises from 5 to 13 pt
 * in. The foreground's rim mask falls from 1 at the outline to 0 some 10.5 pt in;
 * scaled, it keeps the light off the outer 6.
 * ponytail: the mask follows the lens's height and the band does not, so a 44 pt
 * lens is lightened from 3.5 pt in; a mask from the fold's own depth would fix that.
 */
export function interiorMask(x: MapImage, xChannel: number, y: MapImage, yChannel: number): MapImage {
  const out = rimMask(x, xChannel, y, yChannel);
  for (let p = 3; p < out.data.length; p += 4) out.data[p] = 255 - 2.2 * out.data[p];
  return out;
}

/** 1 at the outline to 0 at the bevel's depth, from the bytes of a bevel's displacement. */
function rimFade(x: number, y: number) {
  const floor = 1.5 / 255;
  // Each channel stores 0.5 - offset / (2 * amount).
  const raw = 2 * Math.hypot(0.5 - x / 255, 0.5 - y / 255);
  const share = Math.min(1, Math.max(0, raw - floor) / (1 - floor));
  return Math.sqrt(1 - (1 - share) ** 2);
}

/**
 * The colour split's own displacement for a fold, x in red and y in green. The
 * fold's shift changes sign about 2.5 pt inside the outline, so splitting along
 * it fans the copies out at the very edge and crosses them over. Apple's stay
 * evenly spaced from the outline to where the page ends under the lens, about
 * 8 pt in. Full strength over the outer 55% of
 * the foreground bevel's depth (0.12 held heights), gone by 85%. Read back from
 * that bevel, as rimMask is, for its direction and depth.
 */
export function splitMap(x: MapImage, xChannel: number, y: MapImage, yChannel: number): MapImage {
  const out = { width: x.width, height: x.height, data: new Uint8ClampedArray(x.data.length) };
  for (let p = 0; p < out.data.length; p += 4) {
    const dx = x.data[p + xChannel] / 255 - 0.5, dy = y.data[p + yChannel] / 255 - 0.5;
    const t = clamp01((rimFade(x.data[p + xChannel], y.data[p + yChannel]) - 0.15) / 0.3);
    // 0.415, not 0.5: the span of splitDistance then reads 8.3 pt held at Apple's size.
    const gain = t * t * (3 - 2 * t) * 0.415 / (Math.hypot(dx, dy) || 1);
    out.data[p] = Math.round(255 * (0.5 + dx * gain));
    out.data[p + 1] = Math.round(255 * (0.5 + dy * gain));
    out.data[p + 3] = 255;
  }
  return out;
}
