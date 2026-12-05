import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RenderEnv } from "../src/shell/contracts";
import { treeDriver, type TreeOptions } from "../src/charts/tree";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Label boxes use the tree's own 12px glyph estimate (6.5px per character, horizontal margin in tree.ts),
// with a 9px ascent and 3px descent around the baseline. Two labels collide when their (rotated) boxes intersect.
const CHAR = 6.5;
type Pt = readonly [number, number];
type Node = { label: string; value?: number; children?: Node[] };

class Doc extends FakeDocument {
  override createElementNS(ns: string, tag: string): FakeElement {
    return new (class extends FakeElement {
      get lastElementChild(): FakeElement | null {
        return this.children.at(-1) ?? null;
      }
    })(this, tag, ns);
  }
}
const envOf = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});
function labels(options: TreeOptions, env: RenderEnv) {
  const prepared = treeDriver.prepare(options, { report() {} });
  if (!prepared.ok) throw new Error("fixture rejected");
  const svg = new Doc().createElementNS("http://www.w3.org/2000/svg", "svg");
  treeDriver.measureAndRender(prepared.state, env, svg as unknown as SVGSVGElement, 31);
  return svg.all((e) => e.tagName === "text");
}
function box(e: FakeElement): Pt[] {
  const x = Number(e.getAttribute("x")),
    y = Number(e.getAttribute("y")),
    w = e.textContent.length * CHAR,
    anchor = e.getAttribute("text-anchor"),
    x0 = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2,
    corners: Pt[] = [
      [x0, y - 9],
      [x0 + w, y - 9],
      [x0 + w, y + 3],
      [x0, y + 3],
    ],
    turn = /rotate\(([-\d.e]+) ([-\d.e]+) ([-\d.e]+)\)/.exec(e.getAttribute("transform") ?? "");
  if (!turn) return corners;
  const a = (Number(turn[1]) * Math.PI) / 180,
    cx = Number(turn[2]),
    cy = Number(turn[3]),
    cos = Math.cos(a),
    sin = Math.sin(a);
  return corners.map(([px, py]) => [
    cx + (px - cx) * cos - (py - cy) * sin,
    cy + (px - cx) * sin + (py - cy) * cos,
  ]);
}
// Separating-axis test for two convex quadrilaterals; touching within 0.5px does not count.
function overlaps(p: Pt[], q: Pt[]): boolean {
  for (const poly of [p, q])
    for (let i = 0; i < 4; i++) {
      const [ax, ay] = poly[i]!,
        [bx, by] = poly[(i + 1) % 4]!,
        nx = ay - by,
        ny = bx - ax,
        len = Math.hypot(nx, ny),
        proj = (r: Pt[]) => r.map(([x, y]) => (x * nx + y * ny) / len);
      const pp = proj(p),
        qq = proj(q);
      if (Math.max(...pp) <= Math.min(...qq) + 0.5 || Math.max(...qq) <= Math.min(...pp) + 0.5)
        return false;
    }
  return true;
}
// Audits every label: ring leaves, parents and the root, so a fix for the ring cannot push collisions inward.
export function audit(options: TreeOptions, env: RenderEnv) {
  const boxes = labels(options, env).map(box);
  let collisions = 0,
    clipped = 0;
  for (let i = 0; i < boxes.length; i++) {
    if (
      boxes[i]!.some(
        ([x, y]) => x < -0.5 || y < -0.5 || x > env.width + 0.5 || y > env.height + 0.5,
      )
    )
      clipped++;
    for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i]!, boxes[j]!)) collisions++;
  }
  return { labels: boxes.length, collisions, clipped };
}

const names = [
  "Analytics",
  "Cluster",
  "Graph",
  "Optimization",
  "Animate",
  "Interpolate",
  "Easing",
  "Data",
  "Converters",
  "Display",
  "Flex",
  "Physics",
  "Query",
  "Methods",
  "Scale",
  "Util",
  "Vis",
  "Axes",
  "Controls",
  "Events",
  "Legend",
  "Operator",
  "Layout",
  "Encoder",
];
// A flare-like product taxonomy: 4 groups of 6 leaves (24 leaves, labels 4–12 characters).
const editorial: Node = {
  label: "flare",
  children: [0, 1, 2, 3].map((g) => ({
    label: names[g * 6]!,
    children: names
      .slice(g * 6, g * 6 + 6)
      .map((label, k) => ({ label: `${label}${k}`, value: 1 })),
  })),
};
// 48 leaves under 6 parents, labels 6–14 characters: a dense but still labelled radial view.
const stress: Node = {
  label: "root",
  children: Array.from({ length: 6 }, (_, g) => ({
    label: `group ${g}`,
    children: Array.from({ length: 8 }, (_, k) => ({
      label: `${names[(g * 8 + k) % names.length]}-${g}${k}`,
      value: 1,
    })),
  })),
};

describe("radial tree / dendrogram labels follow their spoke", () => {
  for (const [name, data] of [
    ["editorial 24 leaves", editorial],
    ["stress 48 leaves", stress],
  ] as const)
    for (const layout of ["tree", "dendrogram"] as const)
      for (const [w, h] of [
        [480, 480],
        [640, 360],
      ] as const)
        // 48 labels of up to 14 characters cannot ring a 156px half-height: the 35% label cap is reached, so that
        // stress view is measured in the report, not promised here.
        if (!(data === stress && h === 360))
          it(`${name}, ${layout}, ${w}x${h}: no label collides with another or leaves the SVG`, () => {
            const r = audit({ data, layout, orientation: "radial" } as TreeOptions, envOf(w, h));
            expect(r.labels).toBeGreaterThan(0);
            expect(r.collisions).toBe(0);
            expect(r.clipped).toBe(0);
          });

  it("every ring leaf label is anchored at its node and rotated onto the spoke, upright on both halves", () => {
    const env = envOf(480, 480);
    const text = labels(
      { data: editorial, layout: "dendrogram", orientation: "radial" } as TreeOptions,
      env,
    );
    expect(text).toHaveLength(24);
    for (const e of text) {
      const m = /rotate\(([-\d.e]+) ([-\d.e]+) ([-\d.e]+)\)/.exec(
        e.getAttribute("transform") ?? "",
      )!;
      expect(m).not.toBeNull();
      const deg = Number(m[1]);
      // Upright text never turns past a quarter turn either way.
      expect(Math.abs(deg)).toBeLessThanOrEqual(90 + 1e-9);
      // The spoke direction from the centre to the anchor matches the rotation (or its half-turn on the left).
      const dx = Number(m[2]) - 240,
        dy = Number(m[3]) - 240,
        spoke = (Math.atan2(dy, dx) * 180) / Math.PI,
        diff = (((spoke - deg) % 180) + 180) % 180;
      expect(Math.min(diff, 180 - diff)).toBeLessThan(0.05);
      // Leaves read outward: the start anchor sits on the right half, end on the left half.
      expect(e.getAttribute("text-anchor")).toBe(dx >= -1e-6 ? "start" : "end");
    }
  });

  it("property: for any leaf count and label length in the labelled range, radial labels never collide or clip", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 40 }),
        fc.integer({ min: 1, max: 12 }),
        fc.constantFrom<readonly [number, number]>([480, 480], [640, 360], [360, 420]),
        (leaves, chars, [w, h]) => {
          const data: Node = {
            label: "r",
            children: Array.from({ length: leaves }, (_, i) => ({
              label: `${i}`.padStart(chars, "x"),
              value: 1,
            })),
          };
          // Collisions are only promised while the ring circumference has room for one 12px line per leaf.
          const half = Math.min(w - 48, h - 48) / 2,
            ring = Math.max(0, Math.min(Math.ceil(chars * 6.5 + 7) - 24, Math.floor(half * 0.35)));
          fc.pre(
            (2 * Math.PI * (half - ring)) / leaves > 14 &&
              chars * 6.5 + 7 - 24 <= Math.floor(half * 0.35),
          );
          const r = audit(
            { data, layout: "dendrogram", orientation: "radial" } as TreeOptions,
            envOf(w, h),
          );
          expect(r.collisions).toBe(0);
          expect(r.clipped).toBe(0);
        },
      ),
      { numRuns: 120 },
    );
  });
});
