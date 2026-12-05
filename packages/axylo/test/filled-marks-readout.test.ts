import { expect, it } from "vitest";
import { areaDriver } from "../src/charts/area";
import { barDriver } from "../src/charts/bar";
import { donutDriver } from "../src/charts/donut";
import { pieDriver } from "../src/charts/pie";
import type { AlignedState } from "../src/charts/aligned-core";
import type { ColumnReading, TableDriver } from "../src/shell/runtime";
import type { Diagnostic } from "../src/shell/contracts";
import { AXYLO_CSS } from "../src/theme/css";
import { AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";
import { FakeDocument } from "./hierarchy/fake-dom";
import { paletteInk, slotInkRatio } from "./palette-ink";

it("lights every filled hover path with one translucent overlay and preserves holes", () => {
  const css = AXYLO_FEEL_READOUT_CSS;
  const hover = /\.axylo-hover\{([^}]+)\}/.exec(css)?.[1];
  expect(hover).toContain("fill:var(--axylo-hover-fill,#ffffff3d)");
  expect(hover).toContain("fill-rule:evenodd");
  expect(hover).toContain("stroke:var(--axylo-hover-stroke,var(--axylo-text,currentColor))");
  expect(hover).toContain("stroke-width:1.5");
  expect(hover).toContain("stroke-opacity:.42");
  expect(css).not.toMatch(/\.axylo-hover[^{}]*\[d\s*\*?=/);
  expect(css.split("@media (forced-colors: active)")[1]).toMatch(
    /\.axylo-hover\{stroke:Highlight!important;stroke-opacity:1;fill:none!important\}/,
  );
});

it.each([donutDriver, pieDriver])("$kind uses contour-free ink for each palette slot", (driver) => {
  const labels = Array.from("ABCDEFGH");
  const result = driver.prepare(
    { data: labels.map((label) => ({ label, value: 1 })) },
    { report() {} },
  );
  if (!result.ok) throw new Error("expected valid slices");
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(
    result.state,
    { width: 480, height: 480, locale: "en", theme: { values: {}, forcedColors: false } },
    svg as unknown as SVGSVGElement,
    31,
  );
  const texts = svg.all((node) => node.tagName === "text");
  expect(texts.map((node) => node.textContent)).toEqual(labels);
  // Each slot's ink is the one the palette calls for in each scheme (4.5:1 on the color that scheme paints),
  // not the ink for the hex inside the paint, which the stylesheet never paints.
  expect(texts.map((node) => node.getAttribute("fill"))).toEqual(labels.map((_, slot) => paletteInk(slot)));
  for (const [slot, node] of texts.entries())
    expect(slotInkRatio(node.getAttribute("fill")!, slot)).toBeGreaterThanOrEqual(4.5);

  for (const node of texts) {
    expect(node.getAttribute("class")).toBe("axylo-slice-label");
    expect(node.hasAttribute("style")).toBe(false);
  }
  expect(AXYLO_CSS).toMatch(/\.axylo-text-halo \{[^}]*stroke-width: 2\.5px; stroke-opacity: \.72/);
});

const x = 2007 + 10 / 12;
const data = { x: [x], series: [{ name: "FEDFUNDS", values: [0.00125] }] };
const plot = { left: 48, top: 12, width: 300, height: 200 };

function checkReadout<S extends AlignedState, P>(
  driver: TableDriver<{ data: typeof data; xAxis: { format?: (v: number) => string } }, S, P>,
) {
  for (const [format, header] of [
    [(v: number) => String(Math.floor(v)), "2007"],
    [undefined, "2,007.833"],
  ] as const) {
    const result = driver.prepare({ data, xAxis: { format } }, { report() {} });
    if (!result.ok) throw new Error("expected valid numeric x");
    result.state.plot = plot;
    // Both aligned drivers expose the same optional structured lookup to the tooltip feature.
    const lookup = driver.createLookup!(result.state) as unknown as {
      describe(index: number): ColumnReading;
    };
    expect(lookup.describe(0)).toMatchObject({
      header,
      rows: [{ name: "FEDFUNDS", value: "0.00125" }],
    });
    expect(driver.readPoint(result.state, 0)?.text).toBe(header + ": FEDFUNDS: 0.00125");
    expect(driver.table(result.state, 0, 1, String).rows[0]).toEqual([String(x), "0.00125"]);
  }
}

it("area shares formatted x between tooltip headers and keyboard readings", () =>
  checkReadout(areaDriver));
it("bar shares formatted x between tooltip headers and keyboard readings", () =>
  checkReadout(barDriver));

it("falls back to a rounded x and reports a throwing readout formatter once", () => {
  const diagnostics: Diagnostic[] = [];
  const result = areaDriver.prepare(
    {
      data,
      xAxis: {
        format() {
          throw new Error("fixture");
        },
      },
    },
    { report: (d) => diagnostics.push(d) },
  );
  if (!result.ok) throw new Error("expected valid data");
  for (let i = 0; i < 2; i++)
    expect(areaDriver.readPoint(result.state, 0)?.text).toBe("2,007.833: FEDFUNDS: 0.00125");
  expect(diagnostics).toMatchObject([{ code: "AX160", field: "xAxis.format" }]);
});
