import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { slopeDriver, type SlopeOptions } from "../src/charts/slope";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Same shim as vnext-e1a-cartesian.test.ts: the cartesian frame touches these members.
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

// The label gap the slope chart has always enforced between end labels (one 12 px text line plus leading).
const GAP = 14;
interface Drawn {
  readonly labels: Map<string, number>;
  readonly endY: number[];
  readonly top: number;
  readonly bottom: number;
}
function draw(ends: readonly number[], height = 300): Drawn {
  const list: Diagnostic[] = [];
  const options: SlopeOptions = {
    columns: ["2020", "2024"],
    yDomain: [0, 100],
    series: ends.map((v, k) => ({ name: `S${k}`, values: [50, v] })),
  };
  const result = slopeDriver.prepare(options, { report: (d) => void list.push(d) });
  if (!result.ok) throw new Error(JSON.stringify(list));
  const s = result.state as unknown as {
    cy: Float64Array;
    plot: { top: number; height: number } | null;
  };
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  const env: RenderEnv = {
    width: 640,
    height,
    locale: "en-US",
    theme: { values: {}, forcedColors: false },
  };
  slopeDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, 31);
  const labels = new Map<string, number>();
  for (const t of svg.all(
    (e) =>
      e.tagName === "text" && (e.getAttribute("class") ?? "").split(" ").includes("axylo-label"),
  ))
    labels.set(t.textContent ?? "", Number(t.getAttribute("y")));
  const plot = s.plot!;
  return {
    labels,
    endY: ends.map((_, k) => s.cy[k * 2 + 1]!),
    top: plot.top,
    bottom: plot.top + plot.height,
  };
}
function expectNoOverlap(ys: number[]): void {
  const sorted = ys.slice().sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++)
    expect(sorted[i]! - sorted[i - 1]!).toBeGreaterThanOrEqual(GAP - 0.01);
}

describe("slope end labels dodge instead of disappearing", () => {
  it("names every line when three of four endpoints nearly coincide", () => {
    // 50, 50.5 and 51 on a 0…100 domain land within ~3 px of each other at 300 px tall.
    const d = draw([50, 50.5, 51, 80]);
    expect([...d.labels.keys()].sort()).toEqual(["S0", "S1", "S2", "S3"]);
    expectNoOverlap([...d.labels.values()]);
    // Vertical order of names matches the order of the endpoints, so each name reads against its own line.
    const byValue = [0, 1, 2, 3].sort((a, b) => d.endY[a]! - d.endY[b]!).map((k) => `S${k}`);
    const byLabel = [...d.labels.entries()].sort((a, b) => a[1] - b[1]).map(([n]) => n);
    expect(byLabel).toEqual(byValue);
    // The crowded trio is spread around its own centre, not pushed one way off its points.
    const trio = [0, 1, 2];
    const meanLabel = trio.reduce((t, k) => t + d.labels.get(`S${k}`)!, 0) / 3;
    const meanEnd = trio.reduce((t, k) => t + d.endY[k]!, 0) / 3;
    expect(Math.abs(meanLabel - meanEnd)).toBeLessThan(0.5);
    // The isolated label stays exactly on its point.
    expect(d.labels.get("S3")).toBe(d.endY[3]);
  });

  it("leaves well separated labels on their endpoints", () => {
    const d = draw([10, 40, 70, 95]);
    for (let k = 0; k < 4; k++) expect(d.labels.get(`S${k}`)).toBe(d.endY[k]);
  });

  it("for any endpoints that fit, labels every line inside the plot, ordered and at least one gap apart", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 100, noNaN: true }), { minLength: 1, maxLength: 12 }),
        (ends) => {
          const d = draw(ends);
          expect(d.labels.size).toBe(ends.length);
          const ys = ends.map((_, k) => d.labels.get(`S${k}`)!);
          expectNoOverlap(ys);
          for (const y of ys) {
            expect(y).toBeGreaterThanOrEqual(d.top - 0.01);
            expect(y).toBeLessThanOrEqual(d.bottom + 0.01);
          }
          for (let a = 0; a < ends.length; a++)
            for (let b = 0; b < ends.length; b++)
              if (d.endY[a]! < d.endY[b]! - 0.01) expect(ys[a]!).toBeLessThan(ys[b]!);
        },
      ),
      { numRuns: 150 },
    );
  });

  it("when the names cannot all fit, still never overlaps the ones it draws", () => {
    const ends = Array.from({ length: 40 }, (_, k) => (k * 37) % 100);
    const d = draw(ends, 200);
    expect(d.labels.size).toBeGreaterThan(0);
    expect(d.labels.size).toBeLessThan(40);
    expectNoOverlap([...d.labels.values()]);
  });
});

describe("slope crowded fallback", () => {
  it("a missing first endpoint does not blank every other name", () => {
    const list: Diagnostic[] = [];
    const series = [
      { name: "Gap", values: [1, NaN] },
      ...Array.from({ length: 40 }, (_, k) => ({ name: `S${k}`, values: [50, (k * 37) % 100] })),
    ];
    const result = slopeDriver.prepare(
      { columns: ["a", "b"], yDomain: [0, 100], series },
      { report: (d) => void list.push(d) },
    );
    if (!result.ok) throw new Error(JSON.stringify(list));
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    slopeDriver.measureAndRender(
      result.state,
      { width: 640, height: 200, locale: "en-US", theme: { values: {}, forcedColors: false } },
      svg as unknown as SVGSVGElement,
      31,
    );
    const names = svg
      .all((e) => e.tagName === "text" && (e.getAttribute("class") ?? "").includes("axylo-label"))
      .map((t) => t.textContent);
    expect(names).not.toContain("Gap");
    expect(names.length).toBeGreaterThan(3);
  });
});
