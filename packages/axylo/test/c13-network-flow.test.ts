import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { graphDriver } from "../src/charts/graph";
import { sankeyDriver, sankeyLayout, sankeyLookup } from "../src/charts/sankey";
import { treeDriver } from "../src/charts/tree";
import type { ChartDriver, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en",
  theme: { values: {}, forcedColors: false },
};
function prepare<O, S, P>(driver: ChartDriver<O, S, P>, options: O): S {
  const result = driver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Rejected fixture");
  return result.state;
}
const svgOf = (doc = new FakeDocument()) =>
  doc.createElementNS("http://www.w3.org/2000/svg", "svg");
const asSvg = (node: FakeElement) => node as unknown as SVGSVGElement;

// The original hit rule bisects each cubic independently, includes its top and excludes its bottom.
function topAt(xs: number, ys: number, xt: number, yt: number, x: number) {
  let lo = 0,
    hi = 1;
  for (let k = 0; k < 52; k++) {
    const t = (lo + hi) / 2;
    if (1.5 * t - 1.5 * t * t + t * t * t < (x - xs) / (xt - xs)) lo = t;
    else hi = t;
  }
  const t = (lo + hi) / 2;
  return ys + (yt - ys) * (3 * t * t - 2 * t * t * t);
}

const crossing = {
  nodes: ["a", "b", "c", "d"],
  links: [
    { source: "a", target: "d", value: 1 },
    { source: "b", target: "c", value: 1 },
  ],
  iterations: 0,
};

describe("Sankey layout and hit testing", () => {
  it("preserves node precedence, reverse paint order, and half-open ribbon boundaries", () => {
    const s = prepare(sankeyDriver, crossing);
    sankeyLayout(s, 0, 0, 212, 208);
    const lookup = sankeyLookup(s);
    // Columns are 12 px wide. Each contains two 100 px nodes separated by 8 px.
    expect(lookup.hit(12, 100)).toEqual({ index: 0, distance: 0 });
    expect(lookup.hit(0, 104)).toBeNull();
    expect(lookup.hit(106, 104)).toEqual({ index: 5, distance: 0 });
    const check = (x: number, y: number) => {
      const first = topAt(12, 0, 200, 108, x);
      const last = topAt(12, 108, 200, 0, x);
      const index = y >= last && y < last + 100 ? 5 : y >= first && y < first + 100 ? 4 : -1;
      expect(lookup.hit(x, y)).toEqual(index < 0 ? null : { index, distance: 0 });
    };
    fc.assert(
      fc.property(fc.integer({ min: 13, max: 199 }), fc.integer({ min: -5, max: 215 }), (x, y) => {
        check(x, y);
        for (const [ys, yt] of [
          [0, 108],
          [108, 0],
        ] as const) {
          const top = topAt(12, ys, 200, yt, x);
          check(x, top);
          check(x, top + 100);
        }
      }),
    );
  });

  it("keeps a spanning link distinct from adjacent-column links at the same pointer x", () => {
    const s = prepare(sankeyDriver, {
      nodes: ["a", "m", "b"],
      links: [
        { source: "a", target: "m", value: 1 },
        { source: "m", target: "b", value: 1 },
        { source: "a", target: "b", value: 1 },
      ],
      iterations: 0,
    });
    sankeyLayout(s, 0, 0, 212, 200);
    const lookup = sankeyLookup(s);
    // Each unit of flow is 100 px thick. The long link occupies the lower half at its source.
    expect(lookup.hit(50, 25)).toEqual({ index: 3, distance: 0 });
    expect(lookup.hit(50, 175)).toEqual({ index: 5, distance: 0 });
    expect(lookup.hit(150, 25)).toEqual({ index: 4, distance: 0 });
    expect(lookup.hit(150, 175)).toEqual({ index: 5, distance: 0 });
  });

  it("projects new widths and restores cached heights without another relaxation pass", () => {
    const iterations = vi.fn(() => 16);
    const s = prepare(sankeyDriver, {
      ...crossing,
      get iterations() {
        return iterations();
      },
    });
    const svg = asSvg(svgOf());
    const draw = (width: number, height: number) =>
      sankeyDriver.measureAndRender(s, { ...env, width, height }, svg, 2);
    draw(640, 300);
    const first = s.ribbon,
      original = first!.slice();
    const calls = iterations.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    draw(500, 300);
    expect(iterations).toHaveBeenCalledTimes(calls);
    expect(s.ribbon).toBe(first);
    expect(s.ribbon![0]).not.toBe(original[0]);
    draw(500, 24); // Exactly 8 px of plotting height, exhausted by the column gap.
    expect(sankeyLookup(s).hit(106, 104)).toBeNull();
    draw(500, 420);
    const beforeReturn = iterations.mock.calls.length;
    draw(640, 300);
    expect(iterations).toHaveBeenCalledTimes(beforeReturn);
    expect(s.ribbon).toBe(first);
    expect(s.ribbon).toEqual(original);
  });
});

it("reuses graph label measurements on resize and visits only projected nodes on hover", () => {
  const readBox = vi.fn((node: FakeElement) => ({
    x: Number(node.getAttribute("x")),
    y: Number(node.getAttribute("y")) - 10,
    width: 7,
    height: 12,
  }));
  class Label extends FakeElement {
    getBBox() {
      return readBox(this);
    }
  }
  class Document extends FakeDocument {
    override createElementNS(ns: string, tag: string) {
      return new Label(this, tag, ns);
    }
  }
  const svg = svgOf(new Document());
  const nodes = [
    { id: "A", x: 0, y: 0 },
    { id: "B", x: 0, y: 0 },
    { id: "C", x: 10, y: 10 },
  ];
  const draw = (maxElements: number) => {
    const s = prepare(graphDriver, { nodes, maxElements, layout: "fixed", edges: [] });
    graphDriver.measureAndRender(s, env, asSvg(svg), 3);
    return s;
  };
  const full = draw(20);
  const labels = () => svg.all((e) => e.tagName === "text").map((e) => e.textContent);
  expect(labels()).toEqual(["A", "C"]);
  expect(readBox).toHaveBeenCalledTimes(3);
  readBox.mockClear();
  graphDriver.measureAndRender(full, { ...env, width: 720 }, asSvg(svg), 2);
  expect(labels()).toEqual(["A", "C"]);
  expect(readBox).not.toHaveBeenCalled();
  const s = draw(2);
  const lookup = graphDriver.createLookup!(s);
  s.sx = new Proxy(s.sx!, {
    get(array, key) {
      if (key === "2") throw new Error("Read a hidden projection");
      return Reflect.get(array, key, array);
    },
  });
  expect(lookup.hit(24, 24)).toEqual({ index: 1, distance: 0 });
  expect(lookup.hit(32, 24)).toEqual({ index: 1, distance: 8 });
  expect(lookup.hit(33, 24)).toBeNull();
  expect(lookup.hit(616, 276)).toBeNull();
  expect(graphDriver.table(s, 0, 10).rows.map((r) => r[0])).toEqual(["A", "B", "C"]);
});

for (const layout of ["tree", "dendrogram", "icicle"] as const) {
  it(layout + " retains all four geometry columns and SVG marks across size changes", () => {
    const data = {
      label: "R",
      children: [
        { label: "A", value: 1 },
        { label: "B", value: 3 },
      ],
    };
    const s = prepare(treeDriver, { data, layout });
    const svg = svgOf();
    treeDriver.measureAndRender(s, env, asSvg(svg), 3);
    const columns = { ...s.geometry! };
    const marks = [...svg.children];
    const x = columns.a[1],
      width = columns.c[1];
    const table = treeDriver.table(s, 0, 10);
    treeDriver.measureAndRender(s, { ...env, width: 840 }, asSvg(svg), 2);
    for (const k of ["a", "b", "c", "d"] as const) expect(s.geometry![k]).toBe(columns[k]);
    expect(svg.children).toHaveLength(marks.length);
    marks.forEach((mark, i) => expect(svg.children[i]).toBe(mark));
    if (layout === "icicle") expect(columns.c[1]! - width!).toBe(50);
    else expect(columns.a[1]! - x!).toBe(200);
    expect(treeDriver.table(s, 0, 10)).toEqual(table);
    treeDriver.measureAndRender(s, { ...env, width: 0 }, asSvg(svg), 2);
    expect(treeDriver.createLookup!(s).hit(24, 24)).toBeNull();
    expect(svg.children).toHaveLength(0);
  });
}
