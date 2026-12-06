import { expect, it, vi } from "vitest";
import fc from "fast-check";
import { areaDriver } from "axylo/charts/area";
import { barDriver } from "axylo/charts/bar";
import { donutDriver, type DonutOptions } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import type { ChartDriver } from "axylo/shell";
import { SVG_NS, VirtualDocument, type VirtualElement } from "../src/vdom.js";

const sink = { report() {} };
const fresh = () => new VirtualDocument().createElementNS(SVG_NS, "svg");
const target = (svg: VirtualElement) => svg as unknown as SVGSVGElement;
const env = (width: number, height = 200) => ({
  width,
  height,
  dpr: 1,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});
const normalized = (svg: VirtualElement) =>
  svg.toHTML().replace(/axylo-(clip|area-fade)-\d+/g, "axylo-$1-id");
const cartesian = {
  data: { x: [0, 1, 2, 3], series: [{ values: [-2, 0, 6, 8] }] },
  yDomain: [-10, 10] as readonly [number, number],
  yAxis: { label: "Widgets", format: (v: number) => v + " widgets" },
};

function checkWidths<S, P, D>(driver: ChartDriver<typeof cartesian, S, P, D>) {
  const svg = fresh();
  const prepare = (options: typeof cartesian, previous?: S) => {
    const result = driver.prepare(options, sink, previous);
    if (!result.ok) throw new Error("Valid fixture was rejected");
    return result.state;
  };
  let options = cartesian;
  let state = prepare(options);
  const draw = (width: number, dirty: number) => {
    driver.measureAndRender(state, env(width), target(svg), dirty);
    const cold = fresh(),
      reference = prepare(options);
    driver.measureAndRender(reference, env(width), target(cold), 31);
    expect(normalized(svg)).toBe(normalized(cold));
    expect(driver.geometry!(state)).toEqual(driver.geometry!(reference));
  };
  draw(640, 31);
  const yTick = svg.children[3]!.children[0]!;
  const reads = vi.spyOn(yTick, "getAttribute");
  draw(500, 2);
  expect(reads).not.toHaveBeenCalled();
  draw(146, 2);
  expect(reads).toHaveBeenCalled();
  expect(svg.children[3]!.children[0]!.textContent).toContain("…");
  draw(640, 2);
  options = { ...options, yAxis: { label: "Hours", format: (v) => v + "h" }, yDomain: [-5, 25] };
  state = prepare(options, state);
  draw(320, 3);
  expect(svg.children[3]!.textContent).toContain("Hours");
}

it("fits the line gutter again when the viewport clips its Y labels", () =>
  checkWidths(lineDriver));
it("preserves bar caps and grid endpoints through gutter and domain changes", () =>
  checkWidths(barDriver));
it("keeps the area fill, outline and gradients aligned with the live axes", () =>
  checkWidths(areaDriver));

const polar = {
  data: [
    { label: "First", value: 3 },
    { label: "Second", value: 1 },
  ],
  labels: "inside",
  centerLabel: { value: "4", subtitle: "Total" },
} satisfies DonutOptions;

function donut(options: DonutOptions) {
  const p = donutDriver.prepare(options, sink);
  if (!p.ok) throw new Error("Valid donut was rejected");
  return p.state;
}

it("recentres retained arcs and labels, leaves overlays in stage coordinates and picks at the new centre", () => {
  fc.assert(
    fc.property(fc.integer({ min: 225, max: 1000 }), (width) => {
      const svg = fresh(),
        state = donut(polar);
      const paint = (w: number, dirty: number) =>
        donutDriver.measureAndRender(state, env(w), target(svg), dirty);
      paint(450, 31);
      const arc = svg.children[0]!;
      const overlay = svg.ownerDocument.createElementNS(SVG_NS, "g");
      svg.append(overlay);
      paint(400, 2);
      const layer = arc.parentNode!;
      const arcWrite = vi.spyOn(arc, "setAttribute");
      paint(width, 2);
      expect(arcWrite).not.toHaveBeenCalled();
      expect(layer).not.toBe(svg);
      expect(layer.getAttribute("transform")).toBe(`translate(${width / 2},0)`);
      expect(overlay.parentNode).toBe(svg);
      expect(overlay.getAttribute("transform")).toBeNull();
      // At height 200 the outer radius is 88 and the arc starts at twelve o'clock.
      expect(arc.getAttribute("d")).toMatch(/^M0,12A88,88 /);
      expect(donutDriver.geometry!(state)?.plot.left).toBe(width / 2 - 88);
      expect(donutDriver.createLookup!(state).hit(width / 2 + 70, 100)).toEqual({
        index: 0,
        distance: 0,
      });
      const resized = donut({ ...polar, labels: "callout" });
      for (const w of [360, 145, 410]) {
        donutDriver.measureAndRender(resized, env(w), target(svg), w === 360 ? 31 : 2);
        const cold = fresh();
        donutDriver.measureAndRender(donut(resized.options), env(w), target(cold), 31);
        expect(layer.getAttribute("transform")).toBeNull();
        expect(layer.children.map((n) => n.toHTML())).toEqual(cold.children.map((n) => n.toHTML()));
      }
    }),
    { numRuns: 12 },
  );
});
