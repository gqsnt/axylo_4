import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { sankeyDriver } from "../src/charts/sankey";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// A middle-column label is drawn to the left of its node. It must stay inside the gutter between the
// previous column's nodes and this one, or it is printed across those nodes and their own labels.
// 7 px per character at 12 px is the advance that fitTick budgets with.
const ADVANCE = 7;

function render(
  options: Parameters<typeof sankeyDriver.prepare>[0],
  width: number,
  height: number,
) {
  const result = sankeyDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Rejected fixture");
  const doc = new FakeDocument();
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const env: RenderEnv = {
    width,
    height,
    locale: "en",
    theme: { values: {}, forcedColors: false },
  };
  sankeyDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 3);
  return svg as FakeElement;
}

/** Worst intrusion, in pixels, of any non-last-column label into the column to its left (0 = none). */
function intrusion(svg: FakeElement): number {
  const nodes = svg.all((e) => e.getAttribute("class")?.includes("axylo-node ") ?? false);
  const labels = svg.all((e) => e.getAttribute("class")?.includes("axylo-node-label") ?? false);
  const lefts = [...new Set(nodes.map((n) => Number(n.getAttribute("x"))))].sort((a, b) => a - b);
  const rights = new Map(
    nodes.map((n) => [
      Number(n.getAttribute("x")),
      Number(n.getAttribute("x")) + Number(n.getAttribute("width")),
    ]),
  );
  let worst = 0;
  for (const t of labels) {
    if (t.getAttribute("text-anchor") !== "end") continue;
    const end = Number(t.getAttribute("x")),
      start = end - t.textContent.length * ADVANCE;
    const nodeLeft = end + 4,
      column = lefts.indexOf(lefts.find((x) => Math.abs(x - nodeLeft) < 0.5)!);
    if (column <= 0) continue; // First column labels own the left margin.
    const previousRight = rights.get(lefts[column - 1]!)!;
    worst = Math.max(worst, previousRight - start);
  }
  return worst;
}

const long = (stem: string) => `${stem} — regional distribution and wholesale operations`;

describe("Sankey middle-column labels stay in their gutter", () => {
  it("does not print a long middle label across the previous column at 800 x 400", () => {
    const svg = render(
      {
        nodes: ["Imports", "Domestic", long("Hub"), long("Depot"), "Retail", "Export"],
        links: [
          { source: "Imports", target: long("Hub"), value: 40 },
          { source: "Domestic", target: long("Depot"), value: 30 },
          { source: long("Hub"), target: "Retail", value: 25 },
          { source: long("Hub"), target: "Export", value: 15 },
          { source: long("Depot"), target: "Retail", value: 30 },
        ],
      },
      800,
      400,
    );
    expect(intrusion(svg)).toBeLessThanOrEqual(0);
    // Labels still carry text: the truncation keeps both ends of the name.
    const hub = svg.all((e) => e.textContent.startsWith("Hub"))[0]!;
    expect(hub.textContent).toContain("…");
  });

  it("for any 3-5 column chain and width, no middle label crosses the previous column", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 3, max: 5 }),
        fc.integer({ min: 320, max: 1600 }),
        fc.integer({ min: 5, max: 60 }),
        (columns, width, length) => {
          const names = Array.from({ length: columns }, (_, k) => `N${k}${"x".repeat(length)}`);
          const links = names
            .slice(1)
            .map((target, k) => ({ source: names[k]!, target, value: 10 }));
          expect(intrusion(render({ nodes: names, links }, width, 300))).toBeLessThanOrEqual(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it("keeps short middle labels whole", () => {
    const svg = render(
      {
        nodes: ["A", "Hub", "B"],
        links: [
          { source: "A", target: "Hub", value: 1 },
          { source: "Hub", target: "B", value: 1 },
        ],
      },
      640,
      300,
    );
    expect(svg.all((e) => e.textContent === "Hub").length).toBeGreaterThan(0);
  });
});
