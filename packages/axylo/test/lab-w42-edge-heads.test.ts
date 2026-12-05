import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver, RenderEnv } from "../src/shell/contracts";
import { lollipopDriver } from "../src/charts/lollipop";
import { dumbbellDriver } from "../src/charts/dumbbell";
import { slopeDriver } from "../src/charts/slope";
import { waterfallDriver } from "../src/charts/waterfall";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// The shared fake lacks the few members the cartesian frame touches (same shim as vnext-e1a-cartesian.test.ts).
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
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string): Node {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

function render<O, S, P>(driver: ChartDriver<O, S, P>, options: O): FakeElement {
  const result = driver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture rejected");
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}

type Box = readonly [number, number, number, number];
const num = (e: FakeElement, name: string) => Number(e.getAttribute(name));

/** Share of `box` left visible by every clip-path on the element and its ancestors (1 = fully drawn). */
function visibleShare(svg: FakeElement, el: FakeElement, box: Box): number {
  let [x0, y0, x1, y1] = box;
  const area = (x1 - x0) * (y1 - y0);
  for (let at: FakeElement | null = el; at; at = at.parentNode) {
    const ref = at.getAttribute("clip-path");
    if (!ref) continue;
    const id = /#([^)]+)\)/.exec(ref)![1]!;
    const rect = svg.find((e) => e.getAttribute("id") === id)!.children[0]!;
    const cx = num(rect, "x"),
      cy = num(rect, "y");
    x0 = Math.max(x0, cx);
    y0 = Math.max(y0, cy);
    x1 = Math.min(x1, cx + num(rect, "width"));
    y1 = Math.min(y1, cy + num(rect, "height"));
  }
  return x1 <= x0 || y1 <= y0 ? 0 : ((x1 - x0) * (y1 - y0)) / area;
}

const heads = (svg: FakeElement) => svg.all((e) => e.tagName === "circle");
const headShares = (svg: FakeElement) =>
  heads(svg).map((c) => {
    const x = num(c, "cx"),
      y = num(c, "cy"),
      r = num(c, "r");
    return visibleShare(svg, c, [x - r, y - r, x + r, y + r]);
  });

describe("value heads on a domain edge are drawn whole", () => {
  // Shares of 0 and 100 are the everyday case: the nice domain is exactly [0, 100], so the 0 head sits on the
  // bottom edge and the 100 head on the top edge of the plot.
  it("lollipop: 0 % and 100 % heads (vertical and horizontal)", () => {
    for (const orientation of ["vertical", "horizontal"] as const) {
      const svg = render(lollipopDriver, {
        orientation,
        categories: ["A", "B", "C"],
        values: [0, 50, 100],
      });
      expect(heads(svg)).toHaveLength(3);
      expect(headShares(svg)).toEqual([1, 1, 1]);
    }
  });
  it("dumbbell: start and end dots on both edges", () => {
    const svg = render(dumbbellDriver, { categories: ["A", "B"], start: [0, 40], end: [60, 100] });
    expect(heads(svg).length).toBe(4);
    expect(headShares(svg).every((share) => share === 1)).toBe(true);
  });
  it("slope: endpoint dots and the topmost series name stay whole", () => {
    const svg = render(slopeDriver, {
      columns: ["2023", "2024"],
      series: [
        { name: "Top", values: [20, 100] },
        { name: "Bottom", values: [0, 10] },
      ],
    });
    expect(headShares(svg).every((share) => share === 1)).toBe(true);
    // Names are centred on their y with 14 px spacing; the top name must keep its upper half of that line.
    for (const t of svg.all(
      (e) => e.tagName === "text" && (e.getAttribute("class") ?? "").includes("axylo-label"),
    )) {
      const y = num(t, "y"),
        x = num(t, "x");
      expect(visibleShare(svg, t, [x, y - 7, x + 1, y + 7])).toBe(1);
    }
  });
  it("waterfall: an outlined decrease from the domain top keeps its whole top stroke", () => {
    const svg = render(waterfallDriver, { categories: ["Open", "Drop"], values: [100, -30] });
    const bars = svg.all((e) => (e.getAttribute("class") ?? "") === "axylo-bar");
    for (const b of bars) {
      const x = num(b, "x"),
        y = num(b, "y"),
        w = num(b, "width"),
        h = num(b, "height"),
        half = Number(b.getAttribute("stroke-width") ?? 0) / 2;
      expect(visibleShare(svg, b, [x - half, y - half, x + w + half, y + h + half])).toBe(1);
    }
  });
  it("for any values and domain, every lollipop head is fully visible", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -1000, max: 1000 }), { minLength: 1, maxLength: 24 }),
        fc.boolean(),
        fc.option(fc.tuple(fc.integer({ min: -500, max: 0 }), fc.integer({ min: 1, max: 500 })), {
          nil: undefined,
        }),
        (values, horizontal, yDomain) => {
          const svg = render(lollipopDriver, {
            orientation: horizontal ? "horizontal" : "vertical",
            categories: values.map((_, i) => `C${i}`),
            values,
            ...(yDomain ? { yDomain } : {}),
          });
          expect(heads(svg)).toHaveLength(values.length);
          for (const share of headShares(svg)) expect(share).toBe(1);
        },
      ),
      { numRuns: 120 },
    );
  });
});
