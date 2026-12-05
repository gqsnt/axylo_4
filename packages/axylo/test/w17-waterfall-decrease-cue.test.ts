import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { waterfallDriver, type WaterfallOptions } from "../src/charts/waterfall";
import { DARK, LIGHT } from "../src/theme/palette";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// WCAG 1.4.1 (Use of Color): a waterfall's rise and fall must differ by more than hue. These tests pin the
// non-colour cue (an outlined, lightly tinted body for a decrease) and the geometry it must keep.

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

const env: RenderEnv = { width: 640, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
const svgOf = () => new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
function draw(options: WaterfallOptions, svg: FakeElement = svgOf()) {
  const notes: Diagnostic[] = [];
  const result = waterfallDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes)}`);
  waterfallDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return { svg, state: result.state };
}
const byClass = (svg: FakeElement, name: string) =>
  svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const num = (e: FakeElement, k: string) => Number(e.getAttribute(k));
const outlined = (e: FakeElement) =>
  e.getAttribute("stroke") !== null &&
  e.getAttribute("stroke") === e.getAttribute("fill") &&
  Number(e.getAttribute("fill-opacity")) < 0.5 &&
  num(e, "stroke-width") >= 1;
const plain = (e: FakeElement) =>
  e.getAttribute("stroke") === null && e.getAttribute("fill-opacity") === null && e.getAttribute("stroke-width") === null;
/** Value-axis coordinates of each connector segment, in order. */
const connectorValues = (svg: FakeElement, horizontal: boolean) =>
  [...byClass(svg, "axylo-connector")[0]!.getAttribute("d")!.matchAll(/M(-?[\d.]+),(-?[\d.]+)/g)].map((m) =>
    Number(m[horizontal ? 1 : 2]),
  );

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

const steps: WaterfallOptions = {
  steps: [
    { label: "Open", value: 100 },
    { label: "Sales", value: 40 },
    { label: "Costs", value: -65 },
    { label: "Mid", kind: "subtotal" },
    { label: "Tax", value: -5 },
    { label: "Close", kind: "total", value: 70 },
  ],
};

describe("waterfall decrease cue (WCAG 1.4.1)", () => {
  it("is needed: the default rise and fall paints are nearly equal in luminance in both schemes", () => {
    // Rises use series 1 and falls series 2. Below 1.2:1 they read as the same grey in print or grayscale,
    // and forced colours make them literally the same (CanvasText).
    expect(contrast(LIGHT.series[0]!, LIGHT.series[1]!)).toBeLessThan(1.2);
    expect(contrast(DARK.series[0]!, DARK.series[1]!)).toBeLessThan(1.2);
  });

  it("outlines falls only; rises, subtotals and totals stay solid", () => {
    const bars = byClass(draw(steps).svg, "axylo-bar");
    expect(bars).toHaveLength(6);
    expect(bars.map(outlined)).toEqual([false, false, true, false, true, false]);
    expect(bars.filter((_, i) => i !== 2 && i !== 4).every(plain)).toBe(true);
    // A fall keeps the fall colour for its outline and tint.
    expect(bars[2]!.getAttribute("stroke")).toContain("--axylo-series-2");
  });

  it("survives an identical colour: a rise and a fall painted alike still differ", () => {
    // This is what forced colours (every series -> CanvasText) and a single brand colour both do.
    const bars = byClass(
      draw({
        steps: [
          { label: "Up", value: 10, color: "#336699" },
          { label: "Down", value: -4, color: "#336699" },
        ],
      }).svg,
      "axylo-bar",
    );
    expect(bars[0]!.getAttribute("fill")).toBe(bars[1]!.getAttribute("fill"));
    expect(plain(bars[0]!)).toBe(true);
    expect(outlined(bars[1]!)).toBe(true);
  });

  it.each([false, true])("keeps value edges on the totals and the band as wide as a solid bar (horizontal %s)", (horizontal) => {
    const { svg } = draw({ ...steps, orientation: horizontal ? "horizontal" : "vertical" });
    const bars = byClass(svg, "axylo-bar");
    const totals = connectorValues(svg, horizontal);
    const [pos, len, cpos, clen] = horizontal ? ["x", "width", "y", "height"] : ["y", "height", "x", "width"];
    for (const i of [2, 4]) {
      const fall = bars[i]!;
      const lo = num(fall, pos!),
        hi = lo + num(fall, len!);
      // A fall spans from the total before it to the total after it, exactly (the stroke is centred on them).
      expect([lo, hi].sort((a, b) => a - b)).toEqual(
        [totals[i - 1]!, totals[i]!].sort((a, b) => a - b).map((v) => expect.closeTo(v, 1)),
      );
      // Across the band, the outline's outer edge lines up with a solid bar's edge: inset by half the stroke.
      const solid = bars[1]!,
        half = num(fall, "stroke-width") / 2;
      const centreOf = (e: FakeElement) => num(e, cpos!) + num(e, clen!) / 2;
      expect(num(fall, clen!) + 2 * half).toBeCloseTo(num(solid, clen!), 1);
      // Same slot spacing: the fall's centre sits where its slot centre is, as the solid bars' do.
      const pitch = centreOf(bars[1]!) - centreOf(bars[0]!);
      expect(centreOf(fall) - centreOf(bars[0]!)).toBeCloseTo(pitch * i, 0);
    }
  });

  it("clears the cue from a retained mark when its step turns into a rise", () => {
    const svg = svgOf();
    draw({ steps: [{ label: "A", value: 10 }, { label: "B", value: -4 }] }, svg);
    const before = byClass(svg, "axylo-bar")[1]!;
    expect(outlined(before)).toBe(true);
    draw({ steps: [{ label: "A", value: 10 }, { label: "B", value: 4 }] }, svg);
    const after = byClass(svg, "axylo-bar")[1]!;
    expect(after).toBe(before); // the node is reused, so stale attributes would show
    expect(plain(after)).toBe(true);
  });

  it("for any steps, a drawn bar is outlined exactly when its step falls", () => {
    fc.assert(
      fc.property(
        fc.array(fc.oneof(fc.integer({ min: -1000, max: -1 }), fc.integer({ min: 1, max: 1000 })), {
          minLength: 1,
          maxLength: 20, // keeps the band wide enough for an outline in either orientation
        }),
        fc.boolean(),
        (values, horizontal) => {
          const options: WaterfallOptions = {
            categories: values.map((_, i) => `s${i}`),
            values,
            orientation: horizontal ? "horizontal" : "vertical",
          };
          const { svg } = draw(options);
          for (const bar of byClass(svg, "axylo-bar")) {
            const i = num(bar, "data-index");
            // Bars too short for an outline (at most twice the stroke) stay solid; skip rounding's edge.
            const size = num(bar, horizontal ? "width" : "height");
            if (values[i]! > 0) expect(plain(bar)).toBe(true);
            else if (size > 3.1) expect(outlined(bar)).toBe(true);
            else if (size < 2.9) expect(plain(bar)).toBe(true);
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it("keeps the cue in dense mode, where bars are batched into one path per paint", () => {
    // Above the dense limit (500 visible marks) bars become batched paths; falls must get their own batch.
    const n = 520;
    const values = Array.from({ length: n }, (_, i) => (i % 2 ? -5 : 5));
    const wide: RenderEnv = { ...env, width: 6000 };
    const result = waterfallDriver.prepare({ categories: values.map((_, i) => `s${i}`), values }, { report() {} });
    if (!result.ok) throw new Error("rejected");
    const svg = svgOf();
    waterfallDriver.measureAndRender(result.state, wide, svg as unknown as SVGSVGElement, 31);
    const bars = byClass(svg, "axylo-bar");
    expect(bars.every((b) => b.tagName === "path")).toBe(true);
    expect(bars).toHaveLength(2);
    const [rises, falls] = bars as [FakeElement, FakeElement];
    expect(plain(rises)).toBe(true);
    expect(outlined(falls)).toBe(true);
    expect(rises.getAttribute("d")!.match(/M/g)).toHaveLength(n / 2);
    expect(falls.getAttribute("d")!.match(/M/g)).toHaveLength(n / 2);
  });
});
