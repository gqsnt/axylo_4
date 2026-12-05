import { describe, expect, it } from "vitest";
import { heatmapDriver, type HeatmapOptions } from "../src/charts/heatmap";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const all = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(all)];
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function render(options: HeatmapOptions, width: number, height: number) {
  const r = heatmapDriver.prepare(options, { report() {} });
  if (!r.ok) throw new Error("prepare failed");
  const svg = new FakeDocument().createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  ) as unknown as FakeElement;
  heatmapDriver.measureAndRender(
    r.state,
    { width, height, dpr: 1 } as unknown as RenderEnv,
    svg as unknown as SVGSVGElement,
    31,
  );
  const plot = r.state.plot!;
  // Column names are the axis texts centred under the grid.
  const columns = all(svg)
    .filter((n) => n.tagName.toLowerCase() === "g" && n.getAttribute("text-anchor") === "middle")
    .flatMap((g) => g.children)
    .map((n) => ({
      text: n.textContent ?? "",
      x: Number(n.getAttribute("x")),
      y: Number(n.getAttribute("y")),
    }));
  return { plot, columns };
}

describe("heatmap column labels (xLabels)", () => {
  it("names every column under its own cells when the cells have room", () => {
    const { plot, columns } = render(
      { xLabels: DAYS, yLabels: ["AM", "PM"], values: Float64Array.from({ length: 14 }, (_, i) => i) },
      640,
      240,
    );
    expect(columns.map((c) => c.text)).toEqual(DAYS);
    const w = plot.width / DAYS.length;
    columns.forEach((c, i) => {
      // Centred on the column, and below the grid but inside the 28 px bottom margin.
      expect(Math.abs(c.x - (plot.left + (i + 0.5) * w))).toBeLessThanOrEqual(0.5);
      expect(c.y).toBeGreaterThan(plot.top + plot.height);
      expect(c.y).toBeLessThanOrEqual(240 - 6);
    });
  });

  it("thins columns too narrow for their names so neighbours never overlap (7 px per glyph)", () => {
    for (const width of [320, 480, 800, 1400]) {
      const xLabels = Array.from({ length: 60 }, (_, i) => `Week ${i + 1}`),
        { columns } = render({ xLabels, values: new Float64Array(120) }, width, 200);
      expect(columns.length).toBeGreaterThan(1);
      for (let i = 1; i < columns.length; i++) {
        const a = columns[i - 1]!,
          b = columns[i]!;
        expect(a.x + (a.text.length * 7) / 2).toBeLessThanOrEqual(b.x - (b.text.length * 7) / 2);
      }
      // A kept name is shown whole or ellipsised, never a different column's name.
      for (const c of columns) expect(xLabels.some((l) => l === c.text || c.text.includes("…"))).toBe(true);
    }
  });
});
