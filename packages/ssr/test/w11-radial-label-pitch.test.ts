// Radial polar bars label each category at the middle of its band, end-anchored at the centre column, so every
// label shares one x and they are spaced only by the band pitch, R * 0.75 / n. Twelve months on a 320×240 tile
// put 12px axis labels 6px apart (and 9.75px apart even at 640×360): a column of text printed over itself.
import { describe, expect, it } from "vitest";
import { polarBarDriver } from "axylo";
import { renderToString } from "../src/index.js";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// The axis font is 12px (theme `.axylo-axis`); ring labels are laid out as 14px boxes, so two labels in one
// column whose centres are closer than the font size overlap in any typeface.
const FONT = 12;

function labelRows(categories: readonly string[], width: number, height: number, series = 1) {
  const { svg } = renderToString(
    polarBarDriver,
    {
      label: "Radial",
      categories,
      series: Array.from({ length: series }, (_, k) => ({
        name: `S${k}`,
        values: categories.map((_, i) => i + k + 1),
      })),
      mode: "radial",
    },
    { width, height },
  );
  return [
    ...svg.matchAll(
      /<text x="([^"]+)" y="([^"]+)"[^>]*class="axylo-axis-label[^"]*">([^<]*)<\/text>/g,
    ),
  ].map((m) => ({ x: Number(m[1]), y: Number(m[2]), text: m[3]! }));
}

describe("@axylo/ssr: radial polar bar category labels", () => {
  for (const [width, height, series] of [
    [280, 200, 1],
    [320, 240, 1],
    [320, 240, 3],
    [640, 360, 1],
  ] as const)
    it(`12 categories × ${series} series at ${width}×${height} keep labels in one column at least a line apart`, () => {
      const rows = labelRows(MONTHS, width, height, series);
      expect(rows.length).toBeGreaterThan(1);
      for (let i = 0; i < rows.length; i++)
        for (let j = i + 1; j < rows.length; j++)
          if (Math.abs(rows[i]!.x - rows[j]!.x) < 1)
            expect(
              Math.abs(rows[i]!.y - rows[j]!.y),
              `${rows[i]!.text} / ${rows[j]!.text}`,
            ).toBeGreaterThanOrEqual(FONT);
      // Every drawn label is a category name, and the innermost category keeps its label.
      for (const r of rows) expect(MONTHS).toContain(r.text);
      expect(rows.map((r) => r.text)).toContain("Jan");
    });

  it("a few categories with room keep every label", () => {
    expect(labelRows(["North", "South", "East"], 640, 360).map((r) => r.text)).toEqual([
      "North",
      "South",
      "East",
    ]);
  });
});
