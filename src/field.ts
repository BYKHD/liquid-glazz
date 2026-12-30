// The field of a glass group: one signed distance function per member, merged
// with a smooth union. Plain functions, no DOM. Units are points (CSS px);
// distance is negative inside the outline.

/** A member's box in the group's coordinates, with its corner radius. */
export interface Member {
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
}

// A continuous corner starts this many radii from the corner along each edge.
const CORNER_EXTENT = 1.52866;
// How far a circular arc of radius 1 sits from its corner, along each axis, on the diagonal.
const DIAGONAL_INSET = 1 - Math.SQRT1_2;

/** A distance and the outward unit gradient at the same point. */
interface Sample {
  d: number;
  gx: number;
  gy: number;
}

/** A member's corner radius and the span its corner has room for along both edges. */
function corner(m: Member): { r: number; a: number } {
  const r = Math.min(m.r, m.w / 2, m.h / 2);
  return { r, a: r > 0 ? Math.min(CORNER_EXTENT * r, m.w / 2, m.h / 2) : 0 };
}

/**
 * Distance to one continuous-corner rounded rectangle, with its gradient.
 *
 * Each half of the corner, on either side of its diagonal, is a superellipse arc that
 * spans `a` along its edge, where `a` is 1.52866 r when the edge has room and shrinks to r
 * when it has not. Its exponent is chosen so the arc always crosses the diagonal where a
 * circle of radius r would, square to it, so the halves meet smoothly. At a = r the exponent
 * is 2: a capsule's ends are exact circles that ease into its long sides, as Apple's do
 * (within 0.4 pt on iOS 27.0, at heights of 44 to 100 pt).
 * Away from the outline the corner value is a first-order estimate (f / |∇f|).
 */
function sampleMember(m: Member, px: number, py: number, out: Sample): void {
  const bx = m.w / 2;
  const by = m.h / 2;
  const sx = px < m.x + bx ? -1 : 1;
  const sy = py < m.y + by ? -1 : 1;
  const qx = Math.abs(px - m.x - bx) - bx;
  const qy = Math.abs(py - m.y - by) - by;
  const r = Math.min(m.r, bx, by);
  const a = Math.min(CORNER_EXTENT * r, qy > qx ? bx : by);
  const ux = r > 0 ? (qx + a) / a : 0;
  const uy = r > 0 ? (qy + a) / a : 0;

  if (r <= 0 && qx > 0 && qy > 0) {
    // Outside a square corner.
    out.d = Math.hypot(qx, qy);
    out.gx = (sx * qx) / out.d;
    out.gy = (sy * qy) / out.d;
  } else if (ux <= 0 || uy <= 0) {
    // Beside a straight edge: the nearer edge decides.
    out.d = Math.max(qx, qy);
    out.gx = qx > qy ? sx : 0;
    out.gy = qx > qy ? 0 : sy;
  } else if (a === r) {
    // A circular arc, the exponent 2 below without its powers.
    const s = Math.hypot(ux, uy);
    out.d = a * (s - 1);
    out.gx = (sx * ux) / s;
    out.gy = (sy * uy) / s;
  } else {
    const n = Math.LN2 / -Math.log(1 - (r * DIAGONAL_INSET) / a);
    const s = (ux ** n + uy ** n) ** (1 / n);
    if (s < 1e-6) {
      out.d = -a;
      out.gx = sx * Math.SQRT1_2;
      out.gy = sy * Math.SQRT1_2;
      return;
    }
    const gu = (ux / s) ** (n - 1);
    const gv = (uy / s) ** (n - 1);
    const length = Math.hypot(gu, gv);
    out.d = (a * (s - 1)) / length;
    out.gx = (sx * gu) / length;
    out.gy = (sy * gv) / length;
  }
}

/**
 * Distance to the rectangle whose corners are circular arcs of radius `a`, the
 * continuous corner's span, with its gradient. Each arc meets the edges where the
 * continuous corner does. The bend follows this field's normal while the outline
 * and depth follow sampleMember's: Apple's glass bends towards the centres of
 * these arcs, and past their depth each side bends away from its own edge
 * (measured on iOS 27.0). A capsule's ends have room for a = r only, so its bend is a
 * plain stadium's; a square corner is the same in both.
 */
function sampleSpanMember(m: Member, px: number, py: number, out: Sample): void {
  const bx = m.w / 2;
  const by = m.h / 2;
  const sx = px < m.x + bx ? -1 : 1;
  const sy = py < m.y + by ? -1 : 1;
  const qx = Math.abs(px - m.x - bx) - bx;
  const qy = Math.abs(py - m.y - by) - by;
  const { a } = corner(m);
  const kx = qx + a;
  const ky = qy + a;
  if (kx > 0 && ky > 0) {
    // Within the corner's span of both edges: around the arc's centre.
    const length = Math.hypot(kx, ky);
    out.d = length - a;
    out.gx = length > 1e-9 ? (sx * kx) / length : sx * Math.SQRT1_2;
    out.gy = length > 1e-9 ? (sy * ky) / length : sy * Math.SQRT1_2;
  } else {
    out.d = Math.max(qx, qy);
    out.gx = qx > qy ? sx : 0;
    out.gy = qx > qy ? 0 : sy;
  }
}

/** Whether every corner is already circular (circles and square corners), so both fields agree. */
export function circularCorners(members: Member[]): boolean {
  return members.every(m => {
    const r = Math.min(m.r, m.w / 2, m.h / 2);
    return r <= 0 || r === Math.max(m.w, m.h) / 2;
  });
}

const scratch: Sample = { d: 0, gx: 0, gy: 0 };

export function memberDistance(m: Member, px: number, py: number): number {
  sampleMember(m, px, py, scratch);
  return scratch.d;
}

/**
 * Polynomial smooth minimum. The two values blend once they differ by less than k.
 * `facing` scales the pull: 1 is the plain smooth minimum, 0 a hard minimum.
 */
export function smoothMin(a: number, b: number, k: number, facing = 1): number {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k * facing) / 4;
}

const current: Sample = { d: 0, gx: 0, gy: 0 };
const next: Sample = { d: 0, gx: 0, gy: 0 };

/**
 * Merged distance of a group. Members are folded in array order, so keep the order stable.
 *
 * The pull of the smooth union is scaled by how much the two edges face each
 * other: the sine of half the angle between their gradients, which is 1 for
 * edges that meet head on and 0 for edges that run side by side. A plain smooth
 * minimum pulls by spacing / 4 wherever two distances are equal, so two members
 * that overlap along a shared straight edge would bulge there. Apple's glass
 * does not bulge: measured on macOS 27.3, the neck between two 64 pt capsules
 * matches the plain smooth minimum while they touch end to end, and the extra
 * height fades to nothing as they slide over each other. This scaling fits
 * those measurements to about a point.
 */
export function groupDistance(members: Member[], spacing: number, px: number, py: number): number {
  return fold(members, spacing, px, py, sampleMember);
}

/** The field whose normal the bend follows: groupDistance over circle-cornered members (sampleSpanMember). */
function groupBendDistance(members: Member[], spacing: number, px: number, py: number): number {
  return fold(members, spacing, px, py, sampleSpanMember);
}

function fold(members: Member[], spacing: number, px: number, py: number,
  sample: (m: Member, px: number, py: number, out: Sample) => void): number {
  let first = true;
  for (const m of members) {
    sample(m, px, py, first ? current : next);
    if (first) {
      first = false;
      continue;
    }
    const facing = Math.hypot(current.gx - next.gx, current.gy - next.gy) / 2;
    const d = smoothMin(current.d, next.d, spacing, facing);
    // Gradient of the blend: mostly the nearer shape's, leaning to the other inside the blend zone.
    const h = spacing > 0 ? Math.max(spacing - Math.abs(current.d - next.d), 0) / spacing : 0;
    const lean = (h * facing) / 2;
    const [near, far] = current.d <= next.d ? [current, next] : [next, current];
    const gx = (1 - lean) * near.gx + lean * far.gx;
    const gy = (1 - lean) * near.gy + lean * far.gy;
    const length = Math.hypot(gx, gy) || 1;
    current.d = d;
    current.gx = gx / length;
    current.gy = gy / length;
  }
  return first ? Infinity : current.d;
}

/** The field sampled at pixel centres. `scale` is pixels per point. */
export interface Field {
  width: number;
  height: number;
  scale: number;
  /** Distance in points, corrected where the union squeezes the field. */
  distance: Float32Array;
  /** Outward unit normal of the bend: the normal of the circle-cornered field (sampleSpanMember). */
  normalX: Float32Array;
  normalY: Float32Array;
  /** Gradient magnitude of the uncorrected field: 1 for a true distance, towards 0 at symmetric joints. */
  steepness: Float32Array;
}

// The correction never divides by less than this, so a flat spot cannot blow the distance up.
const MIN_STEEPNESS = 0.35;

export function sampleField(
  members: Member[],
  spacing: number,
  widthPt: number,
  heightPt: number,
  scale: number,
  correct = true,
): Field {
  const width = Math.ceil(widthPt * scale);
  const height = Math.ceil(heightPt * scale);
  const step = 1 / scale;
  // One extra sample on every side, for central differences.
  const stride = width + 2;
  const raw = new Float32Array(stride * (height + 2));
  for (let j = -1; j <= height; j++)
    for (let i = -1; i <= width; i++)
      raw[(j + 1) * stride + i + 1] = groupDistance(members, spacing, (i + 0.5) * step, (j + 0.5) * step);
  // The bend's direction comes from the circle-cornered field; where every corner is
  // already circular that is the same field, so it is not sampled twice.
  let bend = raw;
  if (!circularCorners(members)) {
    bend = new Float32Array(raw.length);
    for (let j = -1; j <= height; j++)
      for (let i = -1; i <= width; i++)
        bend[(j + 1) * stride + i + 1] = groupBendDistance(members, spacing, (i + 0.5) * step, (j + 0.5) * step);
  }

  const size = width * height;
  const field: Field = {
    width,
    height,
    scale,
    distance: new Float32Array(size),
    normalX: new Float32Array(size),
    normalY: new Float32Array(size),
    steepness: new Float32Array(size),
  };
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const at = (j + 1) * stride + i + 1;
      const gx = (raw[at + 1] - raw[at - 1]) / (2 * step);
      const gy = (raw[at + stride] - raw[at - stride]) / (2 * step);
      const g = Math.hypot(gx, gy);
      const nx = bend === raw ? gx : (bend[at + 1] - bend[at - 1]) / (2 * step);
      const ny = bend === raw ? gy : (bend[at + stride] - bend[at - stride]) / (2 * step);
      const n = Math.hypot(nx, ny);
      const o = j * width + i;
      field.steepness[o] = g;
      field.normalX[o] = n > 1e-6 ? nx / n : 0;
      field.normalY[o] = n > 1e-6 ? ny / n : 0;
      field.distance[o] = correct ? raw[at] / Math.min(Math.max(g, MIN_STEEPNESS), 1) : raw[at];
    }
  return field;
}

/**
 * The field at a higher density (`scale` px per pt over `widthPt` × `heightPt`), interpolated
 * bilinearly from a coarse one. Distance, normal and steepness are smooth away from joints, so
 * maps drawn from it match maps from a fine field for the cost of the upsample, not of the
 * distance maths (motion steps: Safari scales a coarse feImage up without smoothing).
 */
export function upsampleField(field: Field, widthPt: number, heightPt: number, scale: number): Field {
  const width = Math.ceil(widthPt * scale);
  const height = Math.ceil(heightPt * scale);
  const size = width * height;
  const out: Field = {
    width,
    height,
    scale,
    distance: new Float32Array(size),
    normalX: new Float32Array(size),
    normalY: new Float32Array(size),
    steepness: new Float32Array(size),
  };
  const k = field.scale / scale;
  const W = field.width;
  const H = field.height;
  // Fine pixel centres in coarse pixel coordinates (coarse samples sit at pixel centres),
  // with the neighbours clamped to the image: worked out once per column and per row.
  const axis = (n: number, max: number) => {
    const lo = new Int32Array(n), hi = new Int32Array(n), f = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = (i + 0.5) * k - 0.5;
      const i0 = Math.floor(u);
      f[i] = u - i0;
      lo[i] = Math.min(Math.max(i0, 0), max - 1);
      hi[i] = Math.min(Math.max(i0 + 1, 0), max - 1);
    }
    return { lo, hi, f };
  };
  const cols = axis(width, W);
  const rows = axis(height, H);
  const { distance: D, steepness: S, normalX: X, normalY: Y } = field;
  for (let j = 0, o = 0; j < height; j++) {
    const r0 = rows.lo[j] * W;
    const r1 = rows.hi[j] * W;
    const fy = rows.f[j];
    for (let i = 0; i < width; i++, o++) {
      const fx = cols.f[i];
      const a = r0 + cols.lo[i], b = r0 + cols.hi[i], c = r1 + cols.lo[i], d = r1 + cols.hi[i];
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      out.distance[o] = D[a] * w00 + D[b] * w10 + D[c] * w01 + D[d] * w11;
      out.steepness[o] = S[a] * w00 + S[b] * w10 + S[c] * w01 + S[d] * w11;
      const nx = X[a] * w00 + X[b] * w10 + X[c] * w01 + X[d] * w11;
      const ny = Y[a] * w00 + Y[b] * w10 + Y[c] * w01 + Y[d] * w11;
      const n = Math.sqrt(nx * nx + ny * ny);
      out.normalX[o] = n > 1e-6 ? nx / n : 0;
      out.normalY[o] = n > 1e-6 ? ny / n : 0;
    }
  }
  return out;
}
