// The copy path's maps drawn by a WebGL2 fragment shader: on an iPhone 17 the
// CPU took over a second for a motion's steps, the GPU about 0.1 s. The shader
// is a port of groupDistance, the bend's circle-cornered field and sampleField (field.ts) and of displacementMaps,
// highlightMap and coverageMap (maps.ts), with fading and correction on: keep
// the two in step. The visual suite compares them on both Playwright engines.
// One pass writes every map packed into one pixel, a batch of shapes is read
// back once without holding up the page, and the bytes are encoded by a 2D
// canvas as the CPU maps are.

import type { GroupShape } from "./geometry";
import { circularCorners } from "./field";
import { bendOf, displacementScale, clearDepths, clearNormals, clearLift, type MapImage } from "./maps";
import { warnOnce } from "./copy";

const MAX_MEMBERS = 8;

const vertex = `#version 300 es
in vec2 p;
void main() { gl_Position = vec4(p, 0.0, 1.0); }`;

const fragment = `#version 300 es
precision highp float;
uniform vec4 boxes[${MAX_MEMBERS}];
uniform float radii[${MAX_MEMBERS}];
uniform int count;
uniform float spacing;
uniform float scale;
// The top of this shape's band: a batch draws its shapes one above the other.
uniform float originY;
uniform float amount;
uniform float depth;
uniform float filterScale;
uniform vec2 heldScale;
uniform int profile; // 0 bevel, 1 fold, 2 lip
uniform bool clearGlass;
// Every corner is already circular (circles, square corners): the bend's field is groupDistance.
uniform bool circularCorners;
// Displacement x and y in red and green, the highlight's alpha in blue, the coverage's in alpha.
out vec4 packed;

const float CORNER_EXTENT = 1.52866;
const float DIAGONAL_INSET = 0.29289321881345254;
const float MIN_STEEPNESS = 0.35;

// Distance (x) and outward unit gradient (yz) of one member: sampleMember.
vec3 member(int k, vec2 q0) {
  vec4 b = boxes[k];
  float bx = b.z / 2.0, by = b.w / 2.0;
  float sx = q0.x < b.x + bx ? -1.0 : 1.0;
  float sy = q0.y < b.y + by ? -1.0 : 1.0;
  float qx = abs(q0.x - b.x - bx) - bx;
  float qy = abs(q0.y - b.y - by) - by;
  float r = min(radii[k], min(bx, by));
  float a = min(CORNER_EXTENT * r, qy > qx ? bx : by);
  float ux = r > 0.0 ? (qx + a) / a : 0.0;
  float uy = r > 0.0 ? (qy + a) / a : 0.0;
  if (r <= 0.0 && qx > 0.0 && qy > 0.0) {
    float d = length(vec2(qx, qy));
    return vec3(d, sx * qx / d, sy * qy / d);
  }
  if (ux <= 0.0 || uy <= 0.0) return qx > qy ? vec3(qx, sx, 0.0) : vec3(qy, 0.0, sy);
  float n = log(2.0) / -log(1.0 - r * DIAGONAL_INSET / a);
  float s = pow(pow(ux, n) + pow(uy, n), 1.0 / n);
  if (s < 1e-6) return vec3(-a, sx * 0.7071067811865476, sy * 0.7071067811865476);
  float gu = pow(ux / s, n - 1.0);
  float gv = pow(uy / s, n - 1.0);
  float l = length(vec2(gu, gv));
  return vec3(a * (s - 1.0) / l, sx * gu / l, sy * gv / l);
}

// The same member with circular corners of radius a: sampleSpanMember.
vec3 spanMember(int k, vec2 q0) {
  vec4 b = boxes[k];
  float bx = b.z / 2.0, by = b.w / 2.0;
  float sx = q0.x < b.x + bx ? -1.0 : 1.0;
  float sy = q0.y < b.y + by ? -1.0 : 1.0;
  float qx = abs(q0.x - b.x - bx) - bx;
  float qy = abs(q0.y - b.y - by) - by;
  float r = min(radii[k], min(bx, by));
  float a = r > 0.0 ? min(CORNER_EXTENT * r, min(bx, by)) : 0.0;
  float kx = qx + a, ky = qy + a;
  if (kx > 0.0 && ky > 0.0) {
    float l = length(vec2(kx, ky));
    return l > 1e-9 ? vec3(l - a, sx * kx / l, sy * ky / l) : vec3(-a, sx * 0.7071067811865476, sy * 0.7071067811865476);
  }
  return qx > qy ? vec3(qx, sx, 0.0) : vec3(qy, 0.0, sy);
}

// One step of groupDistance's fold.
vec3 blend(vec3 cur, vec3 nx) {
  float facing = length(cur.yz - nx.yz) / 2.0;
  float h = spacing > 0.0 ? max(spacing - abs(cur.x - nx.x), 0.0) / spacing : 0.0;
  float d = min(cur.x, nx.x) - h * h * spacing * facing / 4.0;
  float lean = h * facing / 2.0;
  vec2 near = cur.x <= nx.x ? cur.yz : nx.yz;
  vec2 far = cur.x <= nx.x ? nx.yz : cur.yz;
  vec2 g = (1.0 - lean) * near + lean * far;
  float gl = length(g);
  return vec3(d, g / (gl > 0.0 ? gl : 1.0));
}

// groupDistance.
float group(vec2 q) {
  vec3 cur = member(0, q);
  for (int k = 1; k < ${MAX_MEMBERS}; k++) {
    if (k >= count) break;
    cur = blend(cur, member(k, q));
  }
  return cur.x;
}

// groupBendDistance: the field whose normal the bend follows.
float bendGroup(vec2 q) {
  vec3 cur = spanMember(0, q);
  for (int k = 1; k < ${MAX_MEMBERS}; k++) {
    if (k >= count) break;
    cur = blend(cur, spanMember(k, q));
  }
  return cur.x;
}

float clamp01(float v) { return clamp(v, 0.0, 1.0); }
float stability(float steep) { float t = clamp01((steep - 0.1) / 0.3); return t * t * (3.0 - 2.0 * t); }
float bevel(float d, float dep) { float t = clamp01(-d / dep); return 1.0 - sqrt(1.0 - (1.0 - t) * (1.0 - t)); }
// Same C¹ rim and return as foldShift in maps.ts, in held points.
float hermite(float t, float span, float a, float b, float da, float db) {
  float u = t / span, v = 1.0 - u;
  return v * v * ((1.0 + 2.0 * u) * a + u * span * da)
       + u * u * ((3.0 - 2.0 * u) * b - v * span * db);
}
float rim(float t) { return 0.3 + (t < 2.9 ? 6.0 * bevel(-t, 2.9) : 0.17 * (t - 2.9) * (t - 2.9)) - t; }
float foldShift(float t, float end) {
  if (t >= end) return 0.0;
  if (t <= 8.3) return rim(t);
  float small = (end - 18.0) / 4.0;
  float at10 = -2.7 + 0.1 * small, slope10 = 0.3 * small;
  if (t < 10.0) return hermite(t - 8.3, 1.7, rim(8.3), at10, 2.0 * 0.17 * (8.3 - 2.9) - 1.0, slope10);
  float shoulder = end - 2.0, atShoulder = -0.42 - 0.48 * small, slope = 0.32 - 0.26 * small;
  if (t < shoulder) return hermite(t - 10.0, shoulder - 10.0, at10, atShoulder, slope10, slope);
  return hermite(t - shoulder, 2.0, atShoulder, 0.0, slope, 0.0);
}
// What an 8-bit map stores, rounded as the CPU maps are.
float byte(float v) { return floor(255.0 * clamp01(v) + 0.5) / 255.0; }

// Use the same measured samples as the CPU.
const float depths[] = float[](${clearDepths.map(x => x.toFixed(5)).join(",")});
const float normals[] = float[](${clearNormals.map(x => x.toFixed(8)).join(",")});
const float lifts[] = float[](${clearLift.flat().map(x => x.toFixed(4)).join(",")});
float clearHighlight(float x, float v) {
  if (x >= 8.0) return 0.0;
  int col = 1, row = 1;
  while (col < 4 && v > normals[col]) col++;
  while (x > depths[row]) row++;
  float angle = (v - normals[col-1]) / (normals[col] - normals[col-1]);
  float t = clamp01((x - depths[row-1]) / (depths[row] - depths[row-1]));
  int i = row * 5 + col;
  return mix(mix(lifts[i-6], lifts[i-5], angle), mix(lifts[i-1], lifts[i], angle), t);
}

void main() {
  float step = 1.0 / scale;
  // Pixel centres in points. readPixels returns the bottom row first, so that is the map's top row.
  vec2 q = vec2(gl_FragCoord.x, gl_FragCoord.y - originY) * step;
  float raw = group(q);
  float gx = (group(q + vec2(step, 0.0)) - group(q - vec2(step, 0.0))) / (2.0 * step);
  float gy = (group(q + vec2(0.0, step)) - group(q - vec2(0.0, step))) / (2.0 * step);
  float g = length(vec2(gx, gy));
  vec2 bendGradient = circularCorners ? vec2(gx, gy) : vec2(
    (bendGroup(q + vec2(step, 0.0)) - bendGroup(q - vec2(step, 0.0))) / (2.0 * step),
    (bendGroup(q + vec2(0.0, step)) - bendGroup(q - vec2(0.0, step))) / (2.0 * step));
  float n = length(bendGradient);
  vec2 normal = n > 1e-6 ? bendGradient / n : vec2(0.0);
  float d = raw / clamp(g, MIN_STEEPNESS, 1.0);
  float stable = stability(g);
  float shift = 0.0;
  if (d < 0.0) {
    float k = heldScale.x > 0.0 ? length(normal * heldScale) : 1.0;
    // The reference fold measures from the centre of its first 3x rim pixel.
    if (k > 0.0) {
      float t = -d * k;
      shift = profile == 1 ? foldShift(max(0.0, t - 1.0 / 6.0), depth) : amount * bevel(-t, depth);
      shift *= stable / k;
    }
  }
  float x = max(0.0, -d), v = abs(normal.y);
  float hl;
  if (clearGlass) hl = clearHighlight(x, v);
  else {
    float band = max(0.0, 7.0 / 6.0 - x) * v * v;
    float tail = exp(-max(0.0, x - 7.0 / 6.0) / 2.2) * pow(v, 4.5);
    bool lower = normal.y > 0.0;
    float ingress = 1.0 - clamp01((0.35 - x) / 0.23) * min(1.0, abs(normal.x) * 8.0) * pow(v, 4.0);
    hl = ingress * clamp01((lower ? 0.71 : 0.76) * band + (lower ? 0.16 : 0.24) * tail);
  }
  hl *= stable * clamp01(0.5 - d * scale);
  packed = vec4(byte(0.5 - shift * normal.x / filterScale), byte(0.5 - shift * normal.y / filterScale), byte(hl), byte(0.5 - d * scale));
}`;

interface Gl {
  gl: WebGL2RenderingContext;
  uniform: Record<string, WebGLUniformLocation | null>;
  size: [number, number];
}

// One context per document, shared by every group: iOS limits how many a page may hold.
const contexts = new WeakMap<Document, Gl | null>();

function create(doc: Document): Gl | null {
  // The canvas only owns the context: the maps are drawn into a renderbuffer.
  const gl = doc.createElement("canvas").getContext("webgl2", { antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost())
      throw new Error(gl.getShaderInfoLog(shader) ?? "shader");
    return shader;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, vertex));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    if (gl.isContextLost()) return null;
    throw new Error(gl.getProgramInfoLog(program) ?? "link");
  }
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const p = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(p);
  gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
  const uniform: Gl["uniform"] = {};
  for (const name of ["boxes", "radii", "count", "spacing", "scale", "originY", "amount", "depth", "filterScale", "heldScale", "profile", "clearGlass", "circularCorners"])
    uniform[name] = gl.getUniformLocation(program, name);
  gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
  gl.bindRenderbuffer(gl.RENDERBUFFER, gl.createRenderbuffer());
  gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
  gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, gl.getParameter(gl.RENDERBUFFER_BINDING));
  return { gl, uniform, size: [1, 1] };
}

/** The document's context, created and compiled on first use; null where the CPU must draw. */
export function warmGpu(doc: Document): Gl | null {
  const known = contexts.get(doc);
  if (known === null || (known && !known.gl.isContextLost())) return known;
  // A lost context is created again; a missing one or a failed compile leaves the CPU to draw.
  let state: Gl | null = null;
  try {
    state = create(doc);
  } catch (error) {
    warnOnce("webgl", `the WebGL2 map shader failed (${error}); the CPU draws the maps.`);
  }
  contexts.set(doc, state);
  return state;
}

export interface CopyImages {
  /** x in red and y in green, opaque. */
  displacement: MapImage;
  highlight: MapImage;
  coverage: MapImage;
}

const nextTask = () => new Promise<void>(resolve => setTimeout(resolve));

/**
 * The drawn pixels, null if the context is lost. `readPixels` into memory holds
 * the main thread until the GPU is done: about 100 ms for a motion's steps on an
 * iPhone. Read into a buffer instead, and collect it once the GPU has filled it.
 */
async function readBack(gl: WebGL2RenderingContext, width: number, height: number) {
  const bytes = new Uint8Array(width * height * 4);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes.length, gl.STREAM_READ);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
  // Left bound, it would take the next batch's pixels too.
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  // A fence reports only between tasks. A lost context's wait fails, which ends the loop.
  do await nextTask(); while (fence && gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
  gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, bytes);
  gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  gl.deleteBuffer(buffer);
  gl.deleteSync(fence);
  return gl.isContextLost() ? null : bytes;
}

const pixels = (shape: GroupShape) => [Math.ceil(shape.width * shape.density), Math.ceil(shape.height * shape.density)];

/**
 * Draws the copy path's maps of every shape at its own density, each in its own
 * band, and reads them back at once: the wait for the GPU is the cost, not the
 * drawing. Each shape's maps arrive in a task of their own, so that encoding a
 * batch does not hold up the page either. Null where the CPU must draw them.
 */
export function drawCopyMaps(doc: Document, shapes: GroupShape[]): Array<Promise<CopyImages | null>> | null {
  const state = warmGpu(doc);
  if (!state || !shapes.length || shapes.some(shape => shape.members.length > MAX_MEMBERS)) return null;
  const { gl, uniform } = state;
  const sizes = shapes.map(pixels);
  const width = Math.max(...sizes.map(([w]) => w));
  const band = Math.max(...sizes.map(([, h]) => h));
  const limit = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE) as number;
  if (width > limit || band > limit) return null;
  const per = Math.floor(limit / band);
  if (shapes.length > per) {
    const first = drawCopyMaps(doc, shapes.slice(0, per));
    const rest = first && drawCopyMaps(doc, shapes.slice(per));
    return first && rest && [...first, ...rest];
  }
  const rows = band * shapes.length;
  if (state.size[0] !== width || state.size[1] !== rows) {
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, width, rows);
    state.size = [width, rows];
  }
  shapes.forEach((shape, n) => {
    const { size, amount, depth, loupe } = bendOf(shape.members, shape.clear, shape.bend);
    const boxes = new Float32Array(MAX_MEMBERS * 4);
    const radii = new Float32Array(MAX_MEMBERS);
    shape.members.forEach((m, k) => {
      boxes.set([m.x, m.y, m.w, m.h], k * 4);
      radii[k] = m.r;
    });
    gl.viewport(0, n * band, sizes[n][0], sizes[n][1]);
    gl.uniform4fv(uniform.boxes, boxes);
    gl.uniform1fv(uniform.radii, radii);
    gl.uniform1i(uniform.count, shape.members.length);
    gl.uniform1f(uniform.spacing, shape.spacing);
    gl.uniform1f(uniform.scale, shape.density);
    gl.uniform1f(uniform.originY, n * band);
    gl.uniform1f(uniform.amount, amount);
    gl.uniform1f(uniform.depth, depth);
    gl.uniform1f(uniform.filterScale, displacementScale(amount, loupe, size));
    gl.uniform2f(uniform.heldScale, loupe?.x ?? 0, loupe?.y ?? 0);
    gl.uniform1i(uniform.profile, ["bevel", "fold"].indexOf(loupe?.profile ?? "bevel"));
    gl.uniform1i(uniform.clearGlass, Number(!!shape.clear));
    gl.uniform1i(uniform.circularCorners, Number(circularCorners(shape.members)));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  });
  const read = readBack(gl, width, rows);
  let turn: Promise<unknown> = read;
  return sizes.map(([w, h], n) => {
    const maps = turn.then(() => read).then(all => all && unpack(all, w, h, n));
    turn = maps.then(nextTask);
    return maps;
  });
  function unpack(all: Uint8Array, w: number, h: number, n: number): CopyImages {
    const image = (): MapImage => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
    const displacement = image(), highlight = image(), coverage = image();
    for (let j = 0, o = 0; j < h; j++) {
      for (let i = 0, p = ((n * band + j) * width) * 4; i < w; i++, o += 4, p += 4) {
        displacement.data[o] = all[p];
        displacement.data[o + 1] = all[p + 1];
        displacement.data[o + 3] = 255;
        highlight.data[o] = highlight.data[o + 1] = highlight.data[o + 2] = 255;
        highlight.data[o + 3] = all[p + 2];
        coverage.data[o] = coverage.data[o + 1] = coverage.data[o + 2] = 255;
        coverage.data[o + 3] = all[p + 3];
      }
    }
    return { displacement, highlight, coverage };
  }
}
