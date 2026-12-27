// The copy path's WebGL2 maps against the CPU maths they port, for a
// batch of shapes as a motion draws them. Imports the source, not the package:
// these are internals. The result lands on `window.gpuCheck`.
import { sampleField, type Member } from "../src/field";
import { drawCopyMaps } from "../src/gpu";
import { bendOf, coverageMap, displacementMaps, highlightMap } from "../src/maps";
import { heldScale, loupeMapScale } from "../src/loupe-lift";
import type { GroupShape, LoupeProfile } from "../src/geometry";

const capsule = (x: number, w: number, y = 3): Member => ({ x, y, w, h: 64, r: 32 });
const shape = (members: Member[], density: number): GroupShape => ({ width: 326, height: 70, spacing: 8, density, members });
// The pilot split and halfway through a merge, at 2/3 of 3x and at 2x, and a
// square-cornered member beside a rounded one, and the merge at 3x as clear glass.
function heldLoupe(profile: LoupeProfile, height: number): GroupShape {
  const built = loupeMapScale();
  const x = heldScale.x / built.x, y = heldScale.y / built.y;
  const w = Math.round(1.6 * height / x), h = Math.round(height / y);
  return { width: w, height: h, members: [{ x: 0, y: 0, w, h, r: h / 2 }],
    spacing: 8, density: 3, clear: true, bend: { profile, x, y } };
}
const shapes: GroupShape[] = [
  shape([capsule(3, 96), capsule(115, 96), capsule(227, 96)], 2),
  shape([capsule(3, 96), capsule(103, 112), capsule(227, 96)], 2),
  shape([capsule(3, 96), capsule(99, 128), capsule(227, 96)], 3),
  shape([{ x: 3, y: 3, w: 120, h: 64, r: 0 }, { x: 125, y: 3, w: 80, h: 40, r: 12 }], 1.5),
  // Clear glass bends deeper.
  { ...shape([capsule(3, 96), capsule(99, 128), capsule(227, 96)], 3), clear: true as const },
  // A rounded rectangle, whose bend follows its corner span's circle.
  shape([{ x: 3, y: 3, w: 200, h: 64, r: 16 }], 2),
  heldLoupe("fold", 73), heldLoupe("fold", 44), heldLoupe("bevel", 37),
];

const drawn = await Promise.all(drawCopyMaps(document, shapes) ?? []);
(window as unknown as { gpuCheck: unknown }).gpuCheck = !drawn.length ? "no WebGL2" : shapes.map((s, n) => {
  const { size: side, amount, depth, loupe } = bendOf(s.members, s.clear, s.bend);
  const field = sampleField(s.members, s.spacing, s.width, s.height, s.density);
  const bend = displacementMaps(field, amount, depth, true, loupe, side);
  const gpu = drawn[n]!;
  const pairs = [
    ["x", bend.x.data, 0, gpu.displacement.data, 0],
    ["y", bend.y.data, 0, gpu.displacement.data, 1],
    ["highlight", highlightMap(field, s.clear).data, 3, gpu.highlight.data, 3],
    ["coverage", coverageMap(field).data, 3, gpu.coverage.data, 3],
  ] as const;
  const size = [gpu.coverage.width, gpu.coverage.height, field.width, field.height];
  return Object.fromEntries([["size", size], ...pairs.map(([name, cpu, from, gpuData, to]) => {
    let sum = 0, max = 0, over = 0;
    for (let p = 0; p < cpu.length; p += 4) {
      const e = Math.abs(cpu[p + from] - gpuData[p + to]);
      sum += e;
      max = Math.max(max, e);
      if (e > 1) over++;
    }
    return [name, { mean: +(sum / (cpu.length / 4)).toFixed(4), max, over }];
  })]);
});
