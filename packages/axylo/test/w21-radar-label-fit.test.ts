import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { radarDriver, type RadarOptions } from "../src/charts/radar";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Element extends FakeElement {
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
}
class Document extends FakeDocument {
  override createElement(name: string) {
    return new Element(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}
const env = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});
function render(options: RadarOptions, width: number, height: number) {
  const result = radarDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("rejected");
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  radarDriver.measureAndRender(
    result.state,
    env(width, height),
    svg as unknown as SVGSVGElement,
    DIRTY_ALL,
  );
  const labels = svg.all(
    (el) => el.getAttribute("class")?.split(" ").includes("axylo-axis-label") === true,
  );
  return { state: result.state, labels };
}
const text = (labels: FakeElement[]) => labels.map((l) => l.textContent);

const num = (el: FakeElement, key: string) => Number(el.getAttribute(key));
// fitTick's width model: 7px a character (cartesian-core); the label sits 14px past the spoke tip.
const CHAR = 7;

describe("radar spoke labels fit the space reserved for them", () => {
  it("draws every short name whole in a square chart, inside the box and outside the web", () => {
    // Before: the reserve budgeted 6.5px a character, so "Power" and "Price" at 3 and 9 o'clock became "Po…r" and "Pr…e".
    const { labels, state } = render(
      { axes: ["Speed", "Power", "Range", "Price"], series: [{ values: [1, 2, 3, 4] }] },
      400,
      400,
    );
    expect(text(labels)).toEqual(["Speed", "Power", "Range", "Price"]);
    const g = state.geometry!;
    expect(num(labels[1]!, "x") + 5 * CHAR).toBeLessThanOrEqual(400 - 4);
    expect(num(labels[3]!, "x") - 5 * CHAR).toBeGreaterThanOrEqual(4);
    expect(num(labels[1]!, "x")).toBeGreaterThan(g.x + g.radius);
  });

  it("for any single-word names within the reserve cap, no label is cut or leaves the box", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 400, max: 900 }),
        fc.integer({ min: 0, max: 400 }),
        fc.integer({ min: 3, max: 9 }),
        fc.array(fc.stringMatching(/^[A-Za-z]{1,7}$/), { minLength: 9, maxLength: 9 }),
        (width, extra, n, pool) => {
          const height = width + extra,
            names = pool.slice(0, n).map((name, i) => name + i);
          // At most 8 characters (7 letters and an index digit): 8 * 7 + 19 = 75px stays under the 40% cap (80px at 400px).
          const { labels } = render(
            { axes: names, series: [{ values: names.map(() => 1) }] },
            width,
            height,
          );
          expect(text(labels)).toEqual(names);
          for (const [i, label] of labels.entries()) {
            const x = num(label, "x"),
              w = names[i]!.length * CHAR,
              anchor = label.getAttribute("text-anchor");
            const left = anchor === "start" ? x : anchor === "end" ? x - w : x - w / 2;
            expect(left).toBeGreaterThanOrEqual(4 - 1e-9);
            expect(left + w).toBeLessThanOrEqual(width - 4 + 1e-9);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("wraps a long name at a word gap before cutting letters", () => {
    // Before: "Price to value" at a lower-left spoke on a 320px phone became "Price … value".
    const axes = [
      "Battery life",
      "Customer satisfaction",
      "Build quality",
      "Price to value",
      "Design",
    ];
    const { labels, state } = render({ axes, series: [{ values: [1, 2, 3, 4, 5] }] }, 320, 480);
    const t = text(labels);
    // Split at the last word gap.
    const at = t.indexOf("Price to");
    expect(at).toBeGreaterThan(-1);
    expect(t[at + 1]).toBe("value");
    expect(t.some((line) => line!.includes("…") && line!.includes(" "))).toBe(false);
    const first = labels[at]!,
      second = labels[at + 1]!,
      g = state.geometry!;
    // Lower-left spoke (216 degrees): the two lines, 14px apart, centre on the single-line label point.
    const ly = g.y + Math.cos(Math.PI / 5) * (g.radius + 14);
    expect(num(first, "y")).toBeCloseTo(ly - 7, 9);
    expect(num(second, "y")).toBeCloseTo(ly + 7, 9);
    expect(second.getAttribute("x")).toBe(first.getAttribute("x"));
    expect(second.getAttribute("text-anchor")).toBe("end");
  });

  it("keeps both lines of a wrapped top label clear of the spoke tip", () => {
    // 31 characters (217px) in the 196px a top label may use on a 200px-wide chart.
    const top = "Annual recurring revenue growth";
    const { labels, state } = render(
      { axes: [top, "B", "C", "D"], series: [{ values: [1, 2, 3, 4] }] },
      200,
      400,
    );
    const g = state.geometry!,
      [a, b] = labels;
    expect([a!.textContent, b!.textContent]).toEqual(["Annual recurring revenue", "growth"]);
    // Centred on the label point 14px above the tip: lines at tip - 21 and tip - 7.
    expect(num(b!, "y")).toBeCloseTo(g.y - g.radius - 7, 9);
    expect(num(a!, "y")).toBeCloseTo(num(b!, "y") - 14, 9);
    // 12px text centred on its y: the lower line ends above the spoke tip and the upper one inside the box.
    expect(num(b!, "y") + 6).toBeLessThan(g.y - g.radius);
    expect(num(a!, "y")).toBeGreaterThanOrEqual(8);
    expect(text(labels).slice(2)).toEqual(["B", "C", "D"]);
  });
});
