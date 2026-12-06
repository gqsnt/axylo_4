import fc from "fast-check";
import { expect, it, vi } from "vitest";
import {
  layoutRings,
  layoutSunburst,
  pickSunburst,
  polar,
  TURN,
  type SunburstGeometry,
} from "../../src/hierarchy/sunburst/layout";
import { buildHierarchy, subtreeEnd, type HierarchyModel } from "../../src/hierarchy/tree";
import { DiagnosticCollector } from "./collector";

const model = (data: unknown): HierarchyModel =>
  buildHierarchy(data, "All", new DiagnosticCollector());
const leaves = (weights: readonly number[]) => weights.map((value) => ({ value }));

// Each outer ring is half-open. A node is reachable only through sectors in its own family.
function containingSector(m: HierarchyModel, g: SunburstGeometry, x: number, y: number): number {
  const { offset = 0 } = g;
  const dx = x - g.cx,
    dy = y - g.cy,
    radius = Math.hypot(dx, dy),
    bearing = Math.atan2(dx, -dy),
    angle = bearing < 0 ? bearing + TURN : bearing;
  if (radius <= g.ring) return g.root;
  if (radius > g.radius) return -1;
  const end = subtreeEnd(m, g.root);
  for (let i = g.root + 1; i < end; i++) {
    const slot = i - offset;
    if (radius < g.r0[slot]! || radius >= g.r1[slot]!) continue;
    let node = i;
    while (node !== g.root && g.a0[node - offset]! <= angle && angle < g.a1[node - offset]!)
      node = m.parent[node]!;
    if (node === g.root) return i;
  }
  return -1;
}

it("picks the half-open sectors of full and drilled sunbursts", () => {
  const weight = fc.oneof(
    fc.constant(0),
    fc.nat(300),
    fc.constant(Number.MIN_VALUE),
    fc.constant(Number.MAX_VALUE),
  );
  const families = fc.array(fc.array(weight, { minLength: 1, maxLength: 14 }), {
    minLength: 2,
    maxLength: 5,
  });
  fc.assert(
    fc.property(
      families,
      fc.nat(),
      fc.double({ min: 0, max: TURN, noNaN: true }),
      (values, at, angle) => {
        const m = model({ children: values.map((weights) => ({ children: leaves(weights) })) });
        const family = m.childList[at % values.length]!;
        for (const root of [0, family]) {
          const g = layoutRings(m, root, subtreeEnd(m, root), 0, 0, 96);
          for (const r of [g.ring / 2, g.ring, g.ring * 1.5, g.ring * 2, 95, 96, 97]) {
            const [x, y] = polar(g.cx, g.cy, angle, r);
            expect(pickSunburst(m, g, x, y)).toBe(containingSector(m, g, x, y));
          }
        }
      },
    ),
    { numRuns: 1000 },
  );
});

it("keeps trailing empty sectors at their parent's endpoint through floating-point rounding", () => {
  const m = model({ children: [{ value: 1 }, { children: leaves([4, 0, 0, 0]) }, { value: 16 }] });
  const g = layoutSunburst(m, 0, 0, 0, 1.2);
  // The middle family spans from 1/21 to 5/21 of a turn. Its one positive child fills that span.
  const start = TURN * (1 / 21),
    stop = TURN * (5 / 21),
    bearing = start + (stop - start);
  expect(bearing).toBeLessThan(stop);
  expect(g.a1[3]).toBe(stop);
  expect(g.a0[4]).toBe(stop);
  expect(g.a1[6]).toBe(stop);
  expect(pickSunburst(m, g, ...polar(0, 0, bearing, 1))).toBe(3);
});

it("skips empty sectors at the seam and the boundary between two arcs", () => {
  const m = model({ children: leaves([0, 1, 0, 1, 0]) });
  const g = layoutSunburst(m, 0, 0, 0, 8);
  expect(pickSunburst(m, g, 0, -6)).toBe(2);
  expect(pickSunburst(m, g, 0, 6)).toBe(4);
  expect(pickSunburst(m, g, 0, 4)).toBe(0);
  expect(pickSunburst(m, g, 0, 8)).toBe(-1);
});

it("picks from the existing geometry with logarithmic probes on a 65,536-child ring", () => {
  const count = 65_536;
  const m = model({ children: Array.from({ length: count }, (_, id) => ({ id, value: 1 })) });
  const g = layoutSunburst(m, 0, 0, 0, 200);
  let probes = 0;
  const a1 = new Proxy(g.a1, {
    get(target, key) {
      probes++;
      return Reflect.get(target, key);
    },
  });
  const measured = { ...g, a1 };
  // Sample the middle of known equal sectors in an order unrelated to the search.
  const ranks = Array.from({ length: 128 }, (_, i) => (i * 5243) % count);
  const points = ranks.map((rank) => polar(0, 0, TURN * ((rank + 0.5) / count), 150));
  const picks: number[] = [];
  let scratch = 0;
  for (const name of ["Float64Array", "Int32Array", "Uint32Array"] as const) {
    vi.stubGlobal(
      name,
      new Proxy(globalThis[name], {
        construct(target, args) {
          const array = Reflect.construct(target, args) as Float64Array | Int32Array | Uint32Array;
          scratch += array.byteLength;
          return array;
        },
      }),
    );
  }
  try {
    for (const [x, y] of points) picks.push(pickSunburst(m, measured, x, y));
  } finally {
    vi.unstubAllGlobals();
  }
  expect(picks).toEqual(ranks.map((rank) => rank + 1));
  expect(probes).toBeLessThanOrEqual(ranks.length * 17);
  expect(scratch).toBe(0);
});
