import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { waterfallDriver, type WaterfallOptions } from "../src/charts/waterfall";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// A connector says "the running total is here". With an explicit yDomain a total can leave the scale; the value
// projection clamps it, so its connector used to be drawn along the plot edge, reading as a total of exactly the
// domain bound. Off-scale totals get no connector; in-scale ones keep theirs.

// The shared fake lacks the few members the cartesian frame touches (same shim as w17-waterfall-decrease-cue).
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
function draw(options: WaterfallOptions) {
  const notes: Diagnostic[] = [];
  const result = waterfallDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes)}`);
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  waterfallDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  return { svg, plot: result.state.plot! };
}
/** Every connector subpath: its value-axis coordinate and its painted length along the category axis. */
const subpaths = (svg: FakeElement, horizontal: boolean) => {
  const d =
    svg.all((e) => e.getAttribute("class") === "axylo-connector")[0]?.getAttribute("d") ?? "";
  return [...d.matchAll(/M(-?[\d.]+),(-?[\d.]+)[HV](-?[\d.]+)/g)].map((m) => ({
    at: Number(m[horizontal ? 1 : 2]),
    length: Math.abs(Number(m[3]) - Number(m[horizontal ? 2 : 1])),
  }));
};
// A zero-length subpath with butt caps paints nothing, so only the others are visible connectors.
const segments = (svg: FakeElement, horizontal: boolean) =>
  subpaths(svg, horizontal)
    .filter((p) => p.length > 0)
    .map((p) => p.at);

// Totals: 100, 160, 210 (above 150), 230 (above), 120, 40 (below 50), 90. Domain [50, 150].
const steps: WaterfallOptions = {
  yDomain: [50, 150],
  steps: [
    { label: "Open", value: 100 },
    { label: "A", value: 60 },
    { label: "B", value: 50 },
    { label: "C", value: 20 },
    { label: "D", value: -110 },
    { label: "E", value: -80 },
    { label: "Close", kind: "total" },
  ],
};

describe("waterfall connectors outside the value domain", () => {
  it.each([false, true])(
    "draws a connector only for in-scale totals, never on the plot edge (horizontal %s)",
    (horizontal) => {
      const { svg, plot } = draw({ ...steps, orientation: horizontal ? "horizontal" : "vertical" });
      // The entrance staggers connector k with step k + 1, so there is still one subpath per adjacent pair.
      expect(subpaths(svg, horizontal)).toHaveLength(6);
      const at = segments(svg, horizontal);
      // Steps 0..5 have a following bar; of their totals 100, 160, 210, 230, 120, 40 only 100 and 120 are in [50, 150].
      expect(at).toHaveLength(2);
      const [lo, hi] = horizontal
        ? [plot.left, plot.left + plot.width]
        : [plot.top, plot.top + plot.height];
      for (const v of at) {
        expect(v).toBeGreaterThan(lo + 1);
        expect(v).toBeLessThan(hi - 1);
      }
    },
  );

  it("keeps every connector when no total leaves the domain", () => {
    const { svg } = draw({ steps: steps.steps.map((s) => s) } as WaterfallOptions);
    expect(segments(svg, false)).toHaveLength(6);
  });

  it("keeps a connector on a total that sits exactly on a domain bound", () => {
    const { svg } = draw({
      yDomain: [0, 150],
      steps: [
        { label: "A", value: 150 },
        { label: "B", value: -50 },
      ],
    });
    expect(segments(svg, false)).toHaveLength(1);
  });
});
