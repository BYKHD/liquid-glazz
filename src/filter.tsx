import { Fragment, useLayoutEffect, useRef } from "react";
import { frontSplitCopies, splitCopies, type SplitCopy } from "./loupe-state";
import type { LoupeDrawing } from "./loupe-lift";
import type { GroupShape } from "./geometry";
import { sampleField, upsampleField } from "./field";
import { bendOf, coverageMap, displacementScale, displacementMaps, foregroundBevel, highlightMap, interiorMask, rimMask, splitMap, type MapImage } from "./maps";
import { drawCopyMaps, type CopyImages } from "./gpu";
import { tintRange, type Colour } from "./tint";

export type Scheme = "light" | "dark";

function mapCanvas(doc: Document, map: MapImage) {
  const canvas = doc.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Cannot encode glass maps without a 2D canvas");
  const pixels = context.createImageData(map.width, map.height);
  pixels.data.set(map.data);
  context.putImageData(pixels, 0, 0);

  return canvas;
}

const isFold = (bend: GroupShape["bend"]) => !!bend && !Array.isArray(bend) && bend.profile === "fold";

// Extend coverage half a point to either side and remove the interior. Work
// in map pixels: CSS mask positions snap half-point offsets differently in
// the two engines. This little image is built once with its shape.
// Fitted over grey 128. Dark glass shades the page around it in proportion, as black ink does,
// but light glass takes a fixed amount from it, about 80 levels at the sides whatever the page
// (iOS 27.0). Ink cannot, so light glass's is thinned to suit the bright pages it sits on.
// ponytail: 27 levels short of Apple's over grey 128, up to 15 over on white; exact needs a backdrop filter of its own.
const lightInk = 0.62;
// Tinted light glass has a line of its own colour instead, all round: 0.8 of the tint.
const tintShade = 0.8;
function outline(doc: Document, coverage: MapImage, { density, clear, bend, tint }: Pick<GroupShape, "density" | "clear" | "bend" | "tint">) {
  const fold = isFold(bend);
  const { width, height, data } = coverage;
  const offset = density / 2, pad = Math.ceil(density);
  const whole = Math.floor(offset), fraction = offset - whole;
  const stride = width + 2 * pad;
  const ink = new Uint8ClampedArray(stride * (height + 2 * pad) * 4);
  const light = clear && !fold && !tint ? undefined : new Uint8ClampedArray(ink.length);
  for (let y = -pad; y < height + pad; y++) {
    const alpha = (x: number, row = y) =>
      x >= 0 && x < width && row >= 0 && row < height ? data[(row * width + x) * 4 + 3] / 255 : 0;
    for (let x = -pad; x < width + pad; x++) {
      const center = alpha(x);
      if (center === 1 && alpha(x - 1) === 1 && alpha(x + 1) === 1) continue;
      const left = (1 - fraction) * alpha(x - whole) + fraction * alpha(x - whole - 1);
      const right = (1 - fraction) * alpha(x + whole) + fraction * alpha(x + whole + 1);
      const side = Math.max(0, Math.max(left, right) - center);
      // Paint behind the partially covered edge on the turning ends.
      const p = ((y + pad) * stride + x + pad) * 4 + 3;
      const gx = Math.abs(alpha(x + 1) - alpha(x - 1));
      const gy = Math.abs(alpha(x, y + 1) - alpha(x, y - 1));
      const turn = center * gx * gy;
      const base = 0.6 * side * (1 - center) + (clear ? 0.18 : 0.09) * turn * Math.max(0, gx - gy);
      ink[p] = Math.round(255 * base);
      if (light) {
        // Regular light also burns the upper and lower exterior (24 levels
        // over grey 128), and a held tab lens a little more (31, on iOS 27.0).
        // The ink turns into the antialiased shoulder.
        const up = (1 - fraction) * alpha(x, y - whole) + fraction * alpha(x, y - whole - 1);
        const down = (1 - fraction) * alpha(x, y + whole) + fraction * alpha(x, y + whole + 1);
        const above = Math.max(0, Math.max(up, down) - center);
        const cap = (fold ? 0.24 : 0.19) * above;
        const plain = lightInk * (Math.max(base, cap) + 0.82 * turn * Math.max(0, gy - gx));
        const share = tint?.[3] ?? 0;
        light[p] = Math.round(255 * (plain * (1 - share) + Math.max(side, above) * share));
        for (let c = 0; c < 3 && tint; c++) light[p - 3 + c] = Math.round(255 * tintShade * tint[c]);
      }
    }
  }
  const encode = (data: Uint8ClampedArray) => mapCanvas(doc, { width: stride, height: height + 2 * pad, data }).toDataURL();
  return { coverage: mapCanvas(doc, coverage).toDataURL(), side: encode(ink),
    lightSide: light && encode(light), sidePadX: 100 * pad / width, sidePadY: 100 * pad / height };
}

/**
 * Only WebKit accepts url() in the prefixed property, and it ignores
 * the unprefixed one. The engine that accepts it unprefixed (Chromium) also
 * converts an feImage's colours to a wide-gamut display's on the way into the
 * filter, which mixes red into green: there a map packed in two colour channels
 * bends straight lines sideways, while alpha and neutral grey survive.
 */
export function acceptsBackdropUrl(view: (Window & typeof globalThis) | null) {
  return !!view && view.CSS.supports("backdrop-filter", "url(#a)") && !view.CSS.supports("-webkit-backdrop-filter", "url(#a)");
}

/** One channel of a packed map as a neutral grey image. */
function grey(map: MapImage, channel: 0 | 1): MapImage {
  const data = new Uint8ClampedArray(map.data.length);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = data[p + 1] = data[p + 2] = map.data[p + channel];
    data[p + 3] = 255;
  }
  return { width: map.width, height: map.height, data };
}

/** x in red and y in green, opaque: one image for the copy path's shorter chain. */
function combined(x: MapImage, y: MapImage): MapImage {
  const data = new Uint8ClampedArray(x.data.length);
  for (let p = 0; p < data.length; p += 4) {
    data[p] = x.data[p];
    data[p + 1] = y.data[p];
    data[p + 3] = 255;
  }
  return { width: x.width, height: x.height, data };
}

// The foreground bend is the same shape drawn with its own bevel.
// A fold's colour split takes its direction and depth from the same bevel.
function frontOf(shape: GroupShape): GroupShape | undefined {
  const { loupe } = bendOf(shape.members, shape.clear, shape.bend);
  const bend = shape.foreground ?? (loupe?.profile === "fold" ? [0.2 * loupe.y, foregroundBevel * loupe.y] as [number, number] : undefined);
  return bend && { ...shape, bend, foreground: undefined };
}

// `sample` lowers only the density of the distance maths. The maps are still
// drawn at `density` from the field upsampled bilinearly: maps stretched from a
// coarse field lose the lit rim and pixelate the outline.
// The copy path takes one displacement image, except in an engine
// that converts its colours (Chromium, where the copy path runs only when the
// host forces it). Its maps come from the GPU where it could draw them: `drawn`
// is the shape's and, where it has one, its front's.
export function buildMaps(doc: Document, shape: GroupShape, sample = shape.density, copy = false, drawn?: Array<CopyImages | null>) {
  const { members, width, height, spacing, density } = shape;
  const { size, amount, depth, loupe } = bendOf(members, shape.clear, shape.bend);
  const encode = (map: MapImage) => mapCanvas(doc, map).toDataURL();
  const scale = displacementScale(amount, loupe, size);
  const packed = copy && !acceptsBackdropUrl(doc.defaultView);
  const folds = loupe?.profile === "fold";
  const front = frontOf(shape);
  // Two offsets packed in red and green, in the form this engine's filter takes.
  const carry = (map: MapImage) => packed ? { displacement: encode(map) }
    : { horizontal: encode(grey(map, 0)), vertical: encode(grey(map, 1)) };
  const [gpu, frontImage] = drawn ?? [];
  if (gpu && (!front || frontImage)) {
    const foreground = shape.foreground && front && frontImage && {
      ...carry(frontImage.displacement),
      rim: encode(rimMask(frontImage.displacement, 0, frontImage.displacement, 1)),
      scale: displacementScale(bendOf(members, false, front.bend).amount),
    };
    const split = folds && frontImage && splitMap(frontImage.displacement, 0, frontImage.displacement, 1);
    const interior = folds && foreground && encode(interiorMask(frontImage.displacement, 0, frontImage.displacement, 1));
    return {
      ...carry(gpu.displacement), highlight: encode(gpu.highlight), ...outline(doc, gpu.coverage, shape),
      scale, width, height, size, extent: [gpu.coverage.width / density, gpu.coverage.height / density],
      ...(foreground && { foreground }), ...(split && { split: carry(split) }), ...(interior && { interior }),
    } as Maps;
  }
  const coarse = sampleField(members, spacing, width, height, Math.min(sample, density));
  const field = coarse.scale < density ? upsampleField(coarse, width, height, density) : coarse;
  const bend = displacementMaps(field, amount, depth, true, loupe, size);
  const pack = (x: MapImage, y: MapImage) => packed
    ? { displacement: encode(combined(x, y)) }
    : { horizontal: encode(x), vertical: encode(y) };
  const rim = front && (() => {
    const { amount, depth } = bendOf(members, false, front.bend);
    return displacementMaps(field, amount, depth);
  })();
  const foreground = shape.foreground && rim
    && { ...pack(rim.x, rim.y), rim: encode(rimMask(rim.x, 0, rim.y, 0)), scale: rim.filterScale };
  return {
    ...pack(bend.x, bend.y), highlight: encode(highlightMap(field, shape.clear)), ...outline(doc, coverageMap(field), shape),
    scale: bend.filterScale, width, height, size, extent: [field.width / density, field.height / density],
    ...(foreground && { foreground }), ...(folds && rim && { split: carry(splitMap(rim.x, 0, rim.y, 0)) }),
    ...(folds && foreground && rim && { interior: encode(interiorMask(rim.x, 0, rim.y, 0)) }),
  } as Maps;
}

/**
 * The coverage image as a CSS mask. A mask is fetched in CORS mode, and WebKit's
 * memory cache keeps one entry per URL: sharing the filter's URL would evict the
 * filter's image, and the next filter to use it would draw the lens unfiltered
 * until it loads again. A fragment gives the mask an entry of its own.
 */
export const maskUrl = (coverage: string) => `${coverage}#mask`;

// WebKit draws an feImage only once its image is in the memory cache. The
// caller keeps the decoded images with their maps, so the cache cannot drop them.
async function decodeAll(doc: Document, urls: Array<string | undefined>, mask?: string) {
  const images = [...urls, mask].filter(url => !!url).map(url => {
    const image = doc.createElement("img");
    if (url === mask) image.crossOrigin = "anonymous";
    image.src = url!;
    return image;
  });
  await Promise.all(images.map(image => image.decode()));
  return images;
}

/** `images` are the shape's from a motion's batch, if it was drawn in one. */
export async function prepareMaps(doc: Document, shape: GroupShape, copy = false, images?: CopyImages | null) {
  let drawn: Array<CopyImages | null> | undefined;
  if (copy) {
    const front = frontOf(shape);
    drawn = images ? [images] : await Promise.all(drawCopyMaps(doc, front ? [shape, front] : [shape]) ?? []);
  }
  const maps = buildMaps(doc, shape, shape.density, copy, drawn);
  const front = maps.foreground;
  maps.decoded = await decodeAll(doc, [maps.horizontal, maps.vertical, maps.displacement, maps.highlight, maps.coverage, maps.side, maps.lightSide,
    front?.horizontal, front?.vertical, front?.displacement, front?.rim,
    maps.split?.horizontal, maps.split?.vertical, maps.split?.displacement, maps.interior], copy ? maskUrl(maps.coverage) : undefined);
  return maps;
}

/** The images laid over the copy path's filter: the highlight, the outline and the underlay's coverage mask. */
export type Overlay = Pick<Maps, "highlight" | "coverage" | "side" | "lightSide" | "sidePadX" | "sidePadY" | "decoded">;

// The overlay images are not filter inputs, so a group whose filter
// runs below share 1 can still draw them at the shape's full density.
export async function prepareOverlay(doc: Document, shape: GroupShape): Promise<Overlay> {
  let images: Pick<CopyImages, "highlight" | "coverage"> | null | undefined;
  try {
    images = await drawCopyMaps(doc, [shape])?.[0];
  } catch {
    // The CPU draws them below, as it does the maps.
  }
  if (!images) {
    const { members, spacing, width, height, density } = shape;
    const coarse = sampleField(members, spacing, width, height, density);
    const field = coarse.scale < density ? upsampleField(coarse, width, height, density) : coarse;
    images = { highlight: highlightMap(field, shape.clear), coverage: coverageMap(field) };
  }
  const overlay: Overlay = { highlight: mapCanvas(doc, images.highlight).toDataURL(), ...outline(doc, images.coverage, shape) };
  overlay.decoded = await decodeAll(doc, [overlay.highlight, overlay.side, overlay.lightSide], maskUrl(overlay.coverage));
  return overlay;
}

export type Maps = {
  horizontal?: string; vertical?: string; displacement?: string; highlight: string; coverage: string;
  side: string; lightSide?: string; sidePadX: number; sidePadY: number;
  scale: number; width: number; height: number; size: number;
  /** What the maps' whole pixels cover, in points: a little over width × height, rounded up to a pixel. */
  extent: [number, number];
  /** The decoded images, held only so the browser's cache cannot drop them. */
  decoded?: HTMLImageElement[];
  /** A held loupe's foreground displacement, in the same form as the backdrop's,
   * and its rim mask: alpha is the share of the blurred foreground. */
  foreground?: Pick<Maps, "horizontal" | "vertical" | "displacement" | "scale"> & { rim: string };
  /** A fold's own colour split displacement (splitMap); others split along their bend. */
  split?: Pick<Maps, "horizontal" | "vertical" | "displacement">;
  /** Where a fold with a foreground lightens what it shows (interiorMask), as alpha. */
  interior?: string;
};

const luminance = [0.2126, 0.7152, 0.0722];
type Rows = number[][];
const matrix = (rows: Rows) => rows.concat([[0, 0, 0, 1, 0]]).flat().join(" ");
const colourRows = (contrast: number, saturation: number, lift: number): Rows => luminance.map((_, row) => [
  ...luminance.map((weight, col) => contrast * (weight * (1 - saturation) + (col === row ? saturation : 0))),
  0, lift,
]);
const colourMatrix = (contrast: number, saturation: number, lift: number) => matrix(colourRows(contrast, saturation, lift));

// The face in the tint's colours, from what the untinted face is made of. `gain` and `offset`
// place that along the tint's range (tintRange): 0 is glass over black, 1 over white.
// The tint's alpha mixes it with the untinted face.
function tintMatrix(tint: Colour, dark: boolean, face: Rows, gain: number, offset: number) {
  const [black, white] = tintRange(tint, dark);
  return matrix(face.map((row, c) => {
    const span = white[c] - black[c];
    const tinted = [...luminance.map(weight => weight * gain * span), 0, black[c] + offset * span];
    return row.map((v, i) => v + tint[3] * (tinted[i] - v));
  }));
}

type Bounds = { x?: number; y?: number; width?: number; height?: number };

// Two offsets as one filter input: packed in red and green, or as alpha and
// neutral grey, which survive Chromium's wide-gamut colour conversion.
function Offsets({ map, image, bounds, result }: { map: Pick<Maps, "horizontal" | "vertical" | "displacement">;
  image: Bounds & { preserveAspectRatio: string }; bounds: Bounds; result: string }) {
  if (map.displacement) return <feImage {...image} href={map.displacement} result={result} />;
  return <>
    <feImage {...image} href={map.horizontal} />
    <feColorMatrix {...bounds} values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="horizontalAlpha" />
    <feImage {...image} href={map.vertical} />
    <feComposite {...bounds} in2="horizontalAlpha" operator="in" result={result} />
  </>;
}

const splitRows = (weights: SplitCopy[1]) =>
  weights.map((weight, row) => [0, 1, 2].map(col => col === row ? weight.toFixed(4) : 0).join(" ") + " 0 0").join("  ") + "  0 0 0 1 0";

// Splits the bent image, its filter's source. The middle copy keeps the bend.
// The others sample it across the swapped map axes, and the weighted copies add
// up to the whole colour. The outer two keep the names the visual checks look up.
type Axis = "R" | "G" | "A";
function Split({ bounds, x, y }: { bounds: Bounds; x: Axis; y: Axis }) {
  const [[, middle], ...copies] = splitCopies;
  const name = (at: number) => at === -1 ? "r-bent" : at === 1 ? "b-bent" : `bent${at}`;
  return <>
    {copies.map(([at]) => <feDisplacementMap key={at} {...bounds} in="SourceGraphic" in2="displacement"
      xChannelSelector={x} yChannelSelector={y} result={name(at)} />)}
    <feColorMatrix {...bounds} in="SourceGraphic" values={splitRows(middle)} result="sum" />
    {copies.map(([at, weights], i) => <Fragment key={at}>
      <feColorMatrix {...bounds} in={name(at)} values={splitRows(weights)} result="part" />
      <feComposite {...bounds} in="part" in2="sum" operator="arithmetic" k2={1} k3={1} result={i < copies.length - 1 ? "sum" : "bent"} />
    </Fragment>)}
  </>;
}

// A foreground has transparent surroundings, and one alpha cannot carry a
// colour that covers its channels unequally. So split what the foreground takes
// from white: nothing where it is transparent. The middle copy keeps its own
// alpha; the red and blue ones are as opaque as what they take. The sum is then
// a valid colour, and inverting it gives the foreground back: exact over white,
// and unchanged wherever the copies agree. A white foreground stays unsplit.
function FrontSplit({ bounds, x, y }: { bounds: Bounds; x: Axis; y: Axis }) {
  const invert = "-1 0 0 0 1  0 -1 0 0 1  0 0 -1 0 1  0 0 0 1 0";
  const [[, middle], [, [red]], [, [, , blue]]] = frontSplitCopies;
  return <>
    <feColorMatrix {...bounds} in="base" values={invert} result="taken" />
    <feFlood {...bounds} floodColor="#000" result="nothing" />
    <feComposite {...bounds} in="taken" in2="nothing" operator="over" result="opaque" />
    <feDisplacementMap {...bounds} in="opaque" in2="displacement" xChannelSelector={x} yChannelSelector={y} result="r-bent" />
    <feDisplacementMap {...bounds} in="opaque" in2="displacement" xChannelSelector={x} yChannelSelector={y} result="b-bent" />
    <feColorMatrix {...bounds} in="taken" values={splitRows(middle)} result="sum" />
    <feColorMatrix {...bounds} in="r-bent" values={`0 0 0 0 1  0 0 0 0 0  0 0 0 0 0  ${red} 0 0 0 0`} result="part" />
    <feComposite {...bounds} in="part" in2="sum" operator="arithmetic" k2={1} k3={1} result="sum" />
    <feColorMatrix {...bounds} in="b-bent" values={`0 0 0 0 0  0 0 0 0 0  0 0 0 0 1  0 0 ${blue} 0 0`} result="part" />
    <feComposite {...bounds} in="part" in2="sum" operator="arithmetic" k2={1} k3={1} result="sum" />
    <feColorMatrix {...bounds} in="sum" values={invert} result="bent" />
  </>;
}

function OpaqueBlur({ deviation, result, bounds }: { deviation: number; result: string; bounds: Bounds }) {
  // Chromium fades the edges of a blurred backdrop even with edgeMode="duplicate".
  return <>
    <feGaussianBlur {...bounds} in="bent" stdDeviation={deviation} edgeMode="duplicate" />
    <feColorMatrix {...bounds} values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1" result={result} />
  </>;
}

/** The model's drop shadow under regular glass taller than 64 pt; clear glass has none. */
export function regularShadow(size: number, scheme: Scheme) {
  if (size <= 64) return undefined;
  const opacity = scheme === "dark"
    ? Math.min(0.6, 0.1333 + (size - 80) * 0.0058333)
    : Math.min(0.4, 0.1 + (size - 80) * 0.00375);
  const blur = Math.SQRT2 * Math.min(24, Math.max(1, (5 * size - 224) / 24));
  return `0 8px ${blur}px rgb(0 0 0 / ${0.3 * opacity})`;
}

// On the copy path the filter sits on the lens, which holds a viewport-sized
// clip: every primitive carries explicit bounds the size of the surface, or
// Safari sizes them by what the lens holds and draws the group as flat
// rectangles. The highlight leaves the chain and is drawn as an
// image over the surface.
// Clear glass is fully clear: the bend and the lit rim only, no blur, no face and
// no compensation, the same in light and dark.
// Apple's held tab lens lightens the bar beneath it and does not blur it: 0.918 of
// the held bar plus 21, on iOS 27.0 over greys 64 to 192 and white, within 2 levels.
// The held bar is itself 11 levels over its rest, which is the host's to draw.
// Light only; the dark appearance has not been captured.
const wash = { k1: -0.082, k3: 0.082 };

/** The held tab lens's edge light on iOS 27.0, as a share of clear glass's: 0.32 of
 * white over the outer device pixels of its top and bottom, against 0.8. */
export const foldLight = 0.4;

/**
 * A surface's CSS filter. The split is a filter of its own, chained after the
 * bend. In WebKit a bend whose result is used many times within one filter
 * counts against a limit each time, and past it the whole filter is drawn shrunk
 * and out of place: seven copies of one bend reached it on a 160 pt knob.
 */
export const surfaceFilter = (id: string, split: boolean) => `url("#${id}")` + (split ? ` url("#${id}-split")` : "");

export function GlassFilter({ id, maps, scheme, copy, share, clear = false, split = false, drawing, foregroundBlur = 0, tint }: { id: string; maps: Maps; scheme: Scheme; copy: boolean; share: number; clear?: boolean; split?: boolean; drawing?: LoupeDrawing; foregroundBlur?: number; tint?: Colour }) {
  const element = useRef<SVGFilterElement>(null);
  const splitElement = useRef<SVGFilterElement>(null);
  const frontElement = useRef<SVGFilterElement>(null);
  const bounds = { x: 0, y: 0, width: maps.width * share, height: maps.height * share };
  const each: Bounds = copy ? bounds : {};
  // Chromium's reduced copy: the maps hold ceil(side × density)
  // pixels, so drawn into the surface's own box they shrink by up to a pixel and
  // the bevel samples the wrong rows. Draw them at the area their pixels cover.
  const exact = copy && share < 1 && !maps.displacement;
  const image = { ...bounds, ...(exact && { width: maps.extent[0] * share, height: maps.extent[1] * share }), preserveAspectRatio: "none" };
  const region = copy
    ? { x: 0, y: 0, width: 1, height: 1 }
    : { ...bounds, filterUnits: "userSpaceOnUse" as const };
  const dark = scheme === "dark";
  const splitting = clear && split;
  const [axisX, axisY] = maps.displacement ? ["R", "G"] as const : ["A", "R"] as const;
  // Clear glass shows the bent backdrop as it is, unless it is tinted.
  const face = clear && !tint ? "bent" : "face";
  const interiorBlur = 8 * Math.min(0.8, Math.max(0, (maps.size - 64) / 120));
  const sharp = interiorBlur > 0 ? "interior" : "bent";
  const compensation = dark ? Math.min(0.65, 0.4 + Math.max(0, maps.size - 64) / 160) : 0.06;
  const faceRows = clear ? colourRows(1, 1, 0) : dark ? colourRows(1, 1.3, 0.125) : colourRows(0.5, 1.9, 0.52);
  // Clear glass tints alike in light and dark. Dark glass's compensated white is 0.6.
  const faceValues = tint ? tintMatrix(tint, dark && !clear, faceRows, clear ? 1.99 : dark ? 1 / 0.6 : 1.06, clear ? -0.824 : 0) : matrix(faceRows);
  const table = Array.from({ length: 33 }, (_, i) => {
    const x = i / 32;
    return (x * (1 - compensation * x)).toFixed(4);
  }).join(" ");

  useLayoutEffect(() => {
    if (!drawing || !element.current) return;
    const filter = element.current;
    const nodes = [filter, splitElement.current].flatMap(f => f ? Array.from(f.children) : []);
    const images = nodes.filter(node => node.localName === "feImage");
    const primitives = copy ? nodes.filter(node => node.localName !== "feImage") : [];
    const base = filter.querySelector("feDisplacementMap")!;
    const displacements = (f: Element | null) => Array.from(f?.querySelectorAll("feDisplacementMap") ?? []);
    const copies = displacements(splitElement.current);
    const last = splitElement.current ?? filter;
    const light = last.querySelector("feFuncA");
    const washing = last.querySelector("[data-wash]");
    const front = frontElement.current?.querySelector("feDisplacementMap");
    const frontBlur = frontElement.current?.querySelector("feGaussianBlur");
    const frontCopies = displacements(frontElement.current).slice(1);
    const spread = (nodes: Element[], copies: SplitCopy[], span: number) =>
      nodes.forEach((node, i) => node.setAttribute("scale", String(span * copies[i + 1][0])));
    let lastWidth = -1, lastHeight = -1, lastTrim = "", lastProgress = -1, lastDistance = -1;
    function rect(nodes: Element[], x: number, y: number, w: number, h: number) {
      for (const node of nodes) {
        node.setAttribute("x", String(x));
        node.setAttribute("y", String(y));
        node.setAttribute("width", String(w));
        node.setAttribute("height", String(h));
      }
    }
    const write = () => {
      const w = drawing.width * share, h = drawing.height * share;
      const sx = w / bounds.width, sy = h / bounds.height;
      const resized = w !== lastWidth || h !== lastHeight, trim = `${drawing.trimX} ${drawing.trimY}`;
      if (resized || trim !== lastTrim) {
        const x = (bounds.width - w) / 2 - drawing.trimX, y = (bounds.height - h) / 2 - drawing.trimY;
        rect(images, x, y, image.width * sx, image.height * sy);
        // Allow one filter pixel around coverage for antialiasing.
        rect(primitives, x - 1, y - 1, w + 2, h + 2);
        lastWidth = w;
        lastHeight = h;
        lastTrim = trim;
      }
      if (resized || drawing.progress !== lastProgress) {
        // The squash keeps the lens's area, so the bend keeps its strength by the
        // axes' geometric mean; by the smaller axis alone a fast drag lost up to a
        // third of it. WebKit misplaces the copy past a scale near the smallest
        // drawn side (displacementScale).
        const strength = Math.min(maps.scale * Math.sqrt(sx * sy), 0.9 * maps.size * Math.min(sx, sy));
        base.setAttribute("scale", String(strength * share * drawing.progress));
        // The rim blur is given in drawn points; the foreground layer is
        // scaled from the built box to the drawn glass, so each axis divides it out.
        const soft = foregroundBlur * drawing.progress;
        frontBlur?.setAttribute("stdDeviation", `${soft / sx} ${soft / sy}`);
      }
      if (drawing.progress !== lastProgress) {
        light?.setAttribute("slope", String(drawing.progress * (maps.split ? foldLight : 1)));
        washing?.setAttribute("k1", String(wash.k1 * drawing.progress));
        washing?.setAttribute("k3", String(wash.k3 * drawing.progress));
        // The foreground layer is scaled in CSS, so its bend follows the lift only.
        if (front && maps.foreground) front.setAttribute("scale", String(maps.foreground.scale * drawing.progress));
        lastProgress = drawing.progress;
      }
      // The foreground's split spans the backdrop's distance in drawn
      // points; its layer is scaled from the built box, so the span divides that out.
      if (resized || drawing.distance !== lastDistance) spread(frontCopies, frontSplitCopies, drawing.distance / ((sx + sy) / 2));
      if (drawing.distance !== lastDistance) {
        spread(copies, splitCopies, drawing.distance * share);
        lastDistance = drawing.distance;
      }
    };
    drawing.write = write;
    write();
    return () => { delete drawing.write; };
  }, [drawing, maps, share, copy, splitting, dark, bounds.width, bounds.height, image.width, image.height, foregroundBlur]);

  const front = maps.foreground;
  const frontBounds = { x: 0, y: 0, width: maps.width, height: maps.height };
  const frontImage = { ...frontBounds, preserveAspectRatio: "none" };
  const frontScale = front && front.scale * (drawing?.progress ?? 1);
  // While the colour split runs (held, motion allowed), the foreground
  // splits colour as the backdrop does, then softens toward the rim, blending
  // sharp and blurred through the rim mask.
  const softening = splitting && foregroundBlur > 0;
  // One blend, bent - 0.082 bent mask + 0.082 mask: as a colour matrix and three
  // composites it took Chrome from every frame to every other one in a drag.
  const washed = !!drawing && !!maps.interior && !dark;
  // What follows the bend, or the split where there is one.
  const finish = <>
    {washed && <>
      <feImage {...image} href={maps.interior} result="interior-mask" />
      <feComposite {...each} in="bent" in2="interior-mask" operator="arithmetic" k1={0} k2={1} k3={0} result="bent" data-wash="" />
    </>}
    {!clear && <>
      {interiorBlur > 0 && <OpaqueBlur bounds={each} deviation={interiorBlur * share} result="interior" />}
      <OpaqueBlur bounds={each} deviation={10 * share} result="wide" />
      <feBlend {...each} in={sharp} in2="wide" mode={dark ? "darken" : "lighten"} />
      <feComposite {...each} in2={sharp} operator="arithmetic" k2={0.9} k3={0.1} />
      <feComposite {...each} in2="wide" operator="arithmetic" k2={0.5} k3={0.5} />
      <feComponentTransfer {...each}>
        <feFuncR type="table" tableValues={table} />
        <feFuncG type="table" tableValues={table} />
        <feFuncB type="table" tableValues={table} />
      </feComponentTransfer>
      <feColorMatrix {...each} values={faceValues} result="face" />
    </>}
    {clear && tint && <feColorMatrix {...each} in="bent" values={faceValues} result="face" />}

    {!copy && <>
      <feColorMatrix in={face} values={clear ? colourMatrix(0.2, 1, 0.8) : colourMatrix(0.87, tint ? 1.5 : 1, dark ? 0.244 : 0.245)} result="lit" />
      <feImage {...image} href={maps.highlight} result="highlight" />
      {drawing && <feComponentTransfer in="highlight" result="lifted-highlight">
        <feFuncA type="linear" slope={0} />
      </feComponentTransfer>}
      <feComposite in="lit" in2={drawing ? "lifted-highlight" : "highlight"} operator="in" />
      <feComposite in2={face} operator="over" result="material" />
    </>}
    {/* The blurs are made opaque, which turns the copy's transparent parts
        (nothing marked beneath) into lifted black. Keep only what the bent copy
        covers, so the frost underlay shows there. Clear glass has no
        blur: the bent copy is already transparent there. */}
    {copy && !clear && <feComposite {...each} in="face" in2="bent" operator="in" result="marked" />}
    <feImage {...image} href={maps.coverage} result="coverage" />
    <feComposite {...each} in={copy ? (clear ? face : "marked") : "material"} in2="coverage" operator="in" />
  </>;
  const units = { primitiveUnits: "userSpaceOnUse", colorInterpolationFilters: "sRGB" } as const;
  return <>
  <filter ref={element} id={id} {...region} {...units}>
    <Offsets map={maps} image={image} bounds={each} result="displacement" />
    <feDisplacementMap {...each} in="SourceGraphic" in2="displacement" scale={maps.scale * share} xChannelSelector={axisX} yChannelSelector={axisY} result="bent" />
    {!splitting && finish}
  </filter>
  {splitting && <filter ref={splitElement} id={`${id}-split`} {...region} {...units}>
    <Offsets map={maps.split ?? maps} image={image} bounds={each} result="displacement" />
    <Split bounds={each} x={axisY} y={axisX} />
    {finish}
  </filter>}
  {/* After the glass's own filter, which lookups take as the first. */}
  {front && <filter ref={frontElement} id={`${id}-foreground`} x={0} y={0} width={1} height={1} {...units}>
    <Offsets map={front} image={frontImage} bounds={frontBounds} result="displacement" />
    <feDisplacementMap {...frontBounds} in="SourceGraphic" in2="displacement" scale={frontScale} xChannelSelector={axisX} yChannelSelector={axisY} result={splitting ? "base" : "bent"} />
    {splitting && <FrontSplit bounds={frontBounds} x={axisY} y={axisX} />}
    {softening && <>
      <feGaussianBlur {...frontBounds} in="bent" stdDeviation={0} result="soft" />
      <feImage {...frontImage} href={front.rim} result="rim" />
      <feComposite {...frontBounds} in="soft" in2="rim" operator="in" result="soft-rim" />
      <feComposite {...frontBounds} in="bent" in2="rim" operator="out" result="sharp-core" />
      <feComposite {...frontBounds} in="soft-rim" in2="sharp-core" operator="arithmetic" k2={1} k3={1} result="bent" />
    </>}
    <feImage {...frontImage} href={maps.coverage} result="coverage" />
    <feComposite {...frontBounds} in="bent" in2="coverage" operator="in" />
  </filter>}</>;
}
