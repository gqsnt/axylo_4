import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { heatmapBucket, heatmapDriver, type HeatmapOptions } from "../src/charts/heatmap";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { DARK, LIGHT } from "../src/theme/palette";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// WCAG 2.x relative luminance and contrast, written out here from the definition rather than taken from the
// library, so the test does not grade the implementation with its own ruler.
const channel = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (hex: string) => {
  const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(full.slice(i, i + 2), 16)));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
/** [light, dark] of a `light-dark(a,b)` value; a plain colour is the same in both schemes. */
const schemes = (paint: string): [string, string] => {
  const m = /^light-dark\((#[0-9a-f]{3,6}),(#[0-9a-f]{3,6})\)$/i.exec(paint);
  return m ? [m[1]!, m[2]!] : [paint, paint];
};

const BG = { light: LIGHT.background, dark: DARK.background } as const;
const env = { width: 600, height: 400, dpr: 1 } as unknown as RenderEnv;
const svgOf = () =>
  new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as FakeElement;
const all = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(all)];
const byClass = (el: FakeElement, name: string) =>
  all(el).filter((n) => n.getAttribute("class") === name);
function prep(options: HeatmapOptions) {
  const list: Diagnostic[] = [];
  const out = heatmapDriver.prepare(options, { report: (d: Diagnostic) => void list.push(d) });
  if (!out.ok) throw new Error("prepare failed");
  return out.state;
}
const ramp = (scheme: "sequential" | "diverging") =>
  prep({ cols: 2, rows: 1, values: Float64Array.of(0, 1), color: { scheme } }).palette;

describe("heatmap default ramps follow the colour scheme (dark mode)", () => {
  it("every default bucket carries a fill for each scheme", () => {
    for (const scheme of ["sequential", "diverging"] as const)
      for (const paint of ramp(scheme))
        expect(paint).toMatch(/^light-dark\(#[0-9a-f]{6},#[0-9a-f]{6}\)$/);
  });

  for (const which of ["light", "dark"] as const) {
    const pick = (paint: string) => schemes(paint)[which === "light" ? 0 : 1];

    it(`${which}: sequential low end sits near the background and "more" moves steadily away from it`, () => {
      const fills = ramp("sequential").map(pick),
        steps = fills.map((f) => contrast(f, BG[which]));
      // The quiet end is close to the page (no glaring empty-ish cells); the loud end is a 3:1 graphic.
      expect(steps[0]!).toBeLessThan(1.25);
      expect(steps.at(-1)!).toBeGreaterThanOrEqual(3);
      for (let b = 1; b < steps.length; b++) expect(steps[b]!).toBeGreaterThan(steps[b - 1]!);
    });

    it(`${which}: diverging neutral sits near the background, both ends reach 3:1 and grow away from it`, () => {
      const steps = ramp("diverging")
        .map(pick)
        .map((f) => contrast(f, BG[which]));
      const mid = steps.length >> 1;
      expect(steps[mid]!).toBeLessThan(1.3);
      expect(steps[0]!).toBeGreaterThanOrEqual(3);
      expect(steps.at(-1)!).toBeGreaterThanOrEqual(3);
      for (let b = mid; b > 0; b--) expect(steps[b - 1]!).toBeGreaterThan(steps[b]!);
      for (let b = mid; b < steps.length - 1; b++) expect(steps[b + 1]!).toBeGreaterThan(steps[b]!);
    });
  }

  it("value text reaches 4.5:1 on its own cell in each scheme, for any values", () => {
    fc.assert(
      fc.property(
        // Magnitudes below 1e-6 print as 20+ digit decimals that cannot fit a cell, so no label is drawn for
        // them (pinned below); collapse them to 0 so every generated grid has labels whose contrast is checked.
        fc.array(
          fc
            .double({ min: -1e3, max: 1e3, noNaN: true })
            .map((v) => (Math.abs(v) < 1e-6 ? 0 : v)),
          { minLength: 4, maxLength: 4 },
        ),
        fc.constantFrom("sequential" as const, "diverging" as const),
        (vals, scheme) => {
          const values = Float64Array.from(vals),
            s = prep({ cols: 2, rows: 2, values, showValues: true, color: { scheme } }),
            el = svgOf();
          heatmapDriver.measureAndRender(s, env, el as unknown as SVGSVGElement, 31);
          const cells = byClass(el, "axylo-cell"),
            texts = byClass(el, "axylo-cell-value");
          expect(cells.length).toBe(4);
          expect(texts.length).toBeGreaterThan(0);
          for (const t of texts) {
            // Text order follows cell order; match by position to the cell beneath it.
            const x = +t.getAttribute("x")!,
              y = +t.getAttribute("y")!,
              cell = cells.find(
                (c) =>
                  +c.getAttribute("x")! <= x &&
                  x <= +c.getAttribute("x")! + +c.getAttribute("width")! &&
                  +c.getAttribute("y")! <= y &&
                  y <= +c.getAttribute("y")! + +c.getAttribute("height")!,
              )!;
            const [fl, fd] = schemes(cell.getAttribute("fill")!),
              [il, id] = schemes(t.getAttribute("fill")!);
            expect(contrast(il, fl)).toBeGreaterThanOrEqual(4.5);
            expect(contrast(id, fd)).toBeGreaterThanOrEqual(4.5);
          }
        },
      ),
      { numRuns: 60 },
    );
  });

  it("pinned: ±1e-97 prints as a 99-character decimal that cannot fit a cell, so no value label is drawn", () => {
    for (const scheme of ["sequential", "diverging"] as const) {
      const s = prep({
          cols: 2,
          rows: 2,
          values: Float64Array.of(-1e-97, 1e-97, 1e-97, 1e-97),
          showValues: true,
          color: { scheme },
        }),
        el = svgOf();
      heatmapDriver.measureAndRender(s, env, el as unknown as SVGSVGElement, 31);
      // Cells (270 px wide here) are still drawn; only the labels, at 7 px a character, are omitted.
      expect(byClass(el, "axylo-cell").length).toBe(4);
      expect(byClass(el, "axylo-cell-value").length).toBe(0);
    }
  });

  it("author stops are used as given in every scheme, and cell fills come from the bucket palette", () => {
    const s = prep({
      cols: 3,
      rows: 1,
      values: Float64Array.of(0, 1, 2),
      color: { stops: ["#000000", "#ffffff"] },
    });
    expect(s.palette.every((p) => /^#[0-9a-f]{6}$/.test(p))).toBe(true);
    const el = svgOf();
    heatmapDriver.measureAndRender(s, env, el as unknown as SVGSVGElement, 31);
    expect(byClass(el, "axylo-cell").map((c) => c.getAttribute("fill"))).toEqual(
      [0, 1, 2].map((v) => s.palette[heatmapBucket(v, s.low, s.high)]),
    );
  });
});
