import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { cartesianDriver } from "../src/charts/cartesian";
import { renderLineFrame, zeroGridPath, type FrameSpec } from "../src/charts/cartesian-core";
import { line as baseLine } from "../src/charts/line-base";
import { regularX } from "../src/features/regular-x";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// The editorial convention (spec L2 contrast): when values can sit on either side of zero, the zero
// rule is the one reference a reader needs, so it takes the axis ink (>= 3:1) above the hairlines. Expected pixels below come from the linear projection in the spec,
// y(v) = top + height * (hi - v) / (hi - lo), rounded to the 0.1 px SVG coordinate grid.

class Node extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Doc extends FakeDocument {
  override createElement(tag: string): Node {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}

const tenth = (v: number) => Math.round(v * 10) / 10;
const zeroY = (top: number, height: number, lo: number, hi: number) =>
  tenth(top + (height * hi) / (hi - lo));
const gridOf = (svg: FakeElement) => svg.find((e) => e.getAttribute("class") === "axylo-grid")!;
const rows = (d: string) => [...d.matchAll(/M[\d.-]+,([\d.-]+)h/g)].map((m) => Number(m[1]));

function frame(lo: number, hi: number, step: number): FrameSpec {
  const ticks: number[] = [];
  for (let k = Math.ceil(lo / step); k * step <= hi; k++) ticks.push(k * step + 0);
  return {
    plot: { left: 40, top: 10, width: 300, height: 200 },
    x: { ticks: [0, 1], format: String },
    y: { ticks, format: String },
    xDomain: [0, 1],
    yDomain: [lo, hi],
  };
}

describe("zero rule on the shared cartesian frame", () => {
  it("for any domain that straddles zero, draws exactly one axis-ink rule at y(0) over an unchanged hairline layer", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 50 }),
        fc.integer({ min: 1, max: 5 }),
        (below, above, step) => {
          const lo = -below * step,
            hi = above * step;
          const svg = new Doc().createElementNS("http://www.w3.org/2000/svg", "svg");
          const spec = frame(lo, hi, step);
          renderLineFrame(svg as unknown as SVGSVGElement, spec, zeroGridPath);
          const grid = gridOf(svg);
          expect(grid.children).toHaveLength(2);
          const [hairlines, zero] = grid.children as [FakeElement, FakeElement];
          const y = zeroY(10, 200, lo, hi);
          expect(zero.getAttribute("d")).toBe(`M40,${y}h300`);
          expect(zero.getAttribute("stroke")).toContain("--axylo-axis");
          expect(hairlines.getAttribute("stroke")).toContain("--axylo-grid");
          // The hairline layer is unchanged; the rule is painted over its zero row.
          expect(rows(hairlines.getAttribute("d")!)).toHaveLength(spec.y.ticks.length);
          expect(rows(hairlines.getAttribute("d")!)).toContain(y);
        },
      ),
    );
  });

  it("drops the rule when a redraw moves the domain off zero, and restores it on the way back", () => {
    const svg = new Doc().createElementNS("http://www.w3.org/2000/svg", "svg");
    const target = svg as unknown as SVGSVGElement;
    renderLineFrame(target, frame(-4, 4, 2), zeroGridPath);
    expect(gridOf(svg).children).toHaveLength(2);
    renderLineFrame(target, frame(0, 10, 2), zeroGridPath);
    // A domain that starts at zero has no values below it; its floor stays a hairline.
    expect(gridOf(svg).children).toHaveLength(1);
    expect(rows(gridOf(svg).children[0]!.getAttribute("d")!)).toHaveLength(6);
    renderLineFrame(target, frame(-10, 30, 10), zeroGridPath);
    expect(gridOf(svg).children[1]!.getAttribute("d")).toBe(`M40,${zeroY(10, 200, -10, 30)}h300`);
  });

  it("paints the rule at y(0) on a descending axis", () => {
    const svg = new Doc().createElementNS("http://www.w3.org/2000/svg", "svg");
    renderLineFrame(
      svg as unknown as SVGSVGElement,
      { ...frame(-5, 15, 5), yDescending: true },
      zeroGridPath,
    );
    // Descending: y(v) = top + height * (v - lo) / (hi - lo).
    expect(gridOf(svg).children[1]!.getAttribute("d")).toBe(
      `M40,${tenth(10 + (200 * 5) / 20)}h300`,
    );
  });

  it("gives a mixed-sign area layer its zero rule", () => {
    const env: RenderEnv = {
      width: 640,
      height: 300,
      locale: "en-US",
      theme: { values: {}, forcedColors: false },
    };
    const notes: Diagnostic[] = [];
    const result = cartesianDriver.prepare(
      {
        xDomain: [0, 3],
        yDomain: [-20, 40],
        layers: [{ kind: "area", x: [0, 1, 2, 3], y: [-12, 8, 30, -4] }],
      },
      { report: (d: Diagnostic) => void notes.push(d) },
    );
    if (!result.ok) throw new Error("Fixture rejected");
    const svg = new Doc().createElement("svg");
    cartesianDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
    const grid = gridOf(svg);
    expect(grid.children).toHaveLength(2);
    const label = svg
      .find((e) => e.getAttribute("class") === "axylo-axis axylo-y")!
      .children.find((t) => t.textContent === "0")!;
    // The y tick label sits 4 px below its rule.
    expect(rows(grid.children[1]!.getAttribute("d")!)).toEqual([
      tenth(Number(label.getAttribute("y")) - 4),
    ]);
  });
});

describe("line-base zero rule", () => {
  const line = baseLine;
  const size = { width: 320, height: 200 };
  function draw(values: number[], yDomain: [number, number]) {
    const doc = new Doc();
    const host = doc.createElement("div");
    doc.body.append(host);
    const chart = line(
      host as unknown as HTMLElement,
      { data: { x: regularX(0, 1, values.length), series: [{ name: "P&L", values }] }, yDomain },
      { size },
    );
    return { chart, host };
  }

  it("emphasizes zero for a series that crosses it", async () => {
    const { chart, host } = draw([-6, 2, 9, -3], [-10, 10]);
    try {
      await chart.ready;
      const grid = gridOf(host);
      expect(grid.children).toHaveLength(2);
      const zero = grid.children[1]!;
      expect(zero.getAttribute("stroke")).toContain("--axylo-axis");
      const label = host
        .find((e) => e.getAttribute("class") === "axylo-axis axylo-y")!
        .children.find((t) => t.textContent === "0")!;
      expect(Number(zero.getAttribute("y1"))).toBe(tenth(Number(label.getAttribute("y")) - 4));
      expect(zero.getAttribute("y2")).toBe(zero.getAttribute("y1"));
    } finally {
      chart.destroy();
    }
  });

  it("keeps a single hairline layer when zero is off the domain", async () => {
    const { chart, host } = draw([3, 5, 9, 7], [2, 10]);
    try {
      await chart.ready;
      expect(gridOf(host).children).toHaveLength(1);
    } finally {
      chart.destroy();
    }
  });
});
