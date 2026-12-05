import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RenderEnv } from "../src/shell/contracts";
import { scatterDriver, type ScatterOptions } from "../src/charts/scatter";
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
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const all = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(all)];

function render(
  options: ScatterOptions,
  svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg"),
) {
  const result = scatterDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture rejected");
  scatterDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}

/** Share of each point's disk left visible by the clip rects on its ancestors (1 = whole disk). */
function shares(svg: FakeElement): number[] {
  return all(svg)
    .filter((n) => n.getAttribute("class") === "axylo-point")
    .map((point) => {
      const cx = Number(point.getAttribute("cx")),
        cy = Number(point.getAttribute("cy")),
        r = Number(point.getAttribute("r") ?? 3);
      let [x0, y0, x1, y1] = [cx - r, cy - r, cx + r, cy + r];
      for (let at: FakeElement | null = point; at; at = at.parentNode) {
        const ref = at.getAttribute("clip-path");
        if (!ref) continue;
        const rect = all(svg).find((n) => n.getAttribute("id") === ref.slice(5, -1))!.children[0]!;
        const left = Number(rect.getAttribute("x")),
          top = Number(rect.getAttribute("y"));
        x0 = Math.max(x0, left);
        y0 = Math.max(y0, top);
        x1 = Math.min(x1, left + Number(rect.getAttribute("width")));
        y1 = Math.min(y1, top + Number(rect.getAttribute("height")));
      }
      // Box overlap is enough here: a corner point keeps a quarter of its box exactly when it keeps a quarter disk.
      return (Math.max(0, x1 - x0) * Math.max(0, y1 - y0)) / (4 * r * r);
    });
}

describe("scatter points on the edge of a fitted domain are drawn whole", () => {
  it("the extremes of round data sit on the plot corners and keep their full disk", () => {
    // x and y run 0–10, so the fitted domain is exactly [0, 10]: (0, 0) and (10, 10) land on two plot corners,
    // where the plot clip used to leave a quarter of each disk.
    const svg = render({ series: [{ name: "A", x: [0, 5, 10], y: [0, 5, 10] }] });
    expect(shares(svg)).toEqual([1, 1, 1]);
  });

  it("for any data without an explicit domain, every point is drawn whole", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.integer({ min: -50, max: 50 }), fc.integer({ min: -50, max: 50 })), {
          minLength: 1,
          maxLength: 30,
        }),
        (pairs) => {
          const svg = render({
            series: [{ x: pairs.map((p) => p[0]), y: pairs.map((p) => p[1]) }],
          });
          // Float noise in the box arithmetic only; an edge clip leaves 0.5 or 0.25.
          expect(shares(svg).every((share) => share > 0.999)).toBe(true);
        },
      ),
    );
  });

  it("an explicit domain keeps the plot clip, also after an unclipped render of the same chart", () => {
    // A zoom or brush narrows the view through xDomain / yDomain; points beyond it must stay cut at the plot edge.
    const svg = render({ series: [{ x: [0, 5, 10], y: [0, 5, 10] }] });
    const clipped = () =>
      all(svg).filter(
        (n) => n.getAttribute("class") === "axylo-series" && n.getAttribute("clip-path"),
      ).length;
    expect(clipped()).toBe(0);
    render({ series: [{ x: [0, 5, 10], y: [0, 5, 10] }], xDomain: [2, 8] }, svg);
    expect(clipped()).toBe(1);
    render({ series: [{ x: [0, 5, 10], y: [0, 5, 10] }], yDomain: [2, 8] }, svg);
    expect(clipped()).toBe(1);
  });
});
