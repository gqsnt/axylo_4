import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { funnelDriver, type FunnelOptions, type FunnelState } from "../src/charts/funnel";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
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

const env = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});
function draw(options: FunnelOptions, width = 640, height = 300) {
  const notes: Diagnostic[] = [];
  const result = funnelDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(JSON.stringify(notes));
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  funnelDriver.measureAndRender(
    result.state,
    env(width, height),
    svg as unknown as SVGSVGElement,
    31,
  );
  const has = (e: FakeElement, name: string) =>
    (e.getAttribute("class") ?? "").split(" ").includes(name);
  return {
    state: result.state as FunnelState,
    labels: svg.all((e) => has(e, "axylo-slice-label")),
    leaders: svg.all((e) => has(e, "axylo-funnel-leader")),
    anchors: svg.all((e) => e.tagName === "circle"),
  };
}
const num = (e: FakeElement, name: string) => Number(e.getAttribute(name));

// Side labels are 12 px text centred on their y; 14 px rows leave a 2 px gap between neighbours.
const ROW = 14;

describe("funnel side labels never collide", () => {
  it("spreads the thin apex bands of a pyramid into 14 px rows, leaders ending at each label", () => {
    // Bands of 2.8, 5.7, 8.5 and 267 px: the apex centres sit 4 to 7 px apart before dodging.
    const { labels, leaders, anchors } = draw({
      mode: "pyramid",
      categories: ["Vision", "Strategy", "Tactics", "Operations"],
      values: [1, 2, 3, 94],
    });
    expect(labels).toHaveLength(4);
    const ys = labels.map((l) => num(l, "y"));
    for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(ROW);
    expect(ys[0]).toBeGreaterThanOrEqual(8);
    labels.forEach((label, i) => {
      // The dot stays on its band; the leader bends to the label row.
      expect(num(leaders[i]!, "y1")).toBe(num(anchors[i]!, "cy"));
      expect(num(leaders[i]!, "y2")).toBe(num(label, "y"));
    });
    // The roomy base band keeps its own centre: only the crowded run moves.
    expect(ys[3]).toBeCloseTo(8 + (284 * 6) / 100 + (284 * 94) / 200);
  });

  it("names every third stage when 30 stages share 200 px", () => {
    const n = 30;
    const { labels, leaders, anchors } = draw(
      {
        categories: Array.from({ length: n }, (_, i) => `S${i}`),
        values: Array.from({ length: n }, (_, i) => n - i),
      },
      640,
      200,
    );
    // 184 px of plot fits floor(184 / 14) + 1 = 14 rows, so every third stage keeps its name.
    expect(labels.map((l) => l.textContent!.split(" ")[0])).toEqual(
      Array.from({ length: 10 }, (_, k) => `S${3 * k}`),
    );
    expect(leaders).toHaveLength(10);
    expect(anchors).toHaveLength(10);
  });

  it("for any stages, mode and size, side labels keep stage order, 14 px apart, inside the viewBox", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 1, maxLength: 40 }),
        fc.boolean(),
        fc.integer({ min: 120, max: 900 }),
        fc.integer({ min: 40, max: 700 }),
        (values, pyramid, width, height) => {
          const { labels, leaders } = draw(
            {
              mode: pyramid ? "pyramid" : "funnel",
              categories: values.map((_, i) => `S${i}`),
              values,
            },
            width,
            height,
          );
          const ys = labels.map((l) => num(l, "y"));
          const stage = labels.map((l) => Number(l.getAttribute("data-series")));
          for (let i = 1; i < ys.length; i++) {
            expect(stage[i]).toBeGreaterThan(stage[i - 1]!);
            expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(ROW - 1e-9);
          }
          for (const y of ys) {
            expect(y).toBeGreaterThanOrEqual(6);
            expect(y).toBeLessThanOrEqual(height - 6);
          }
          leaders.forEach((leader, i) => expect(num(leader, "y2")).toBe(ys[i]));
        },
      ),
    );
  });
});
