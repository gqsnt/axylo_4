import fc from "fast-check";
import { expect, it } from "vitest";
import { parallelDriver, type ParallelDimension } from "../src/charts/parallel";
import { annotations, type AnnotationItem } from "../src/features/chrome";
import { AXYLO_FEEL_READOUT_CSS, feelCss } from "../src/theme/feel-css";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

const svgNS = "http://www.w3.org/2000/svg";
const withClass = (root: FakeElement, name: string) =>
  root.all((el) => el.getAttribute("class")?.split(" ").includes(name) ?? false);
const attr = (node: FakeElement, key: string) => {
  const value = node.getAttribute(key);
  expect(value).not.toBeNull();
  return Number(value);
};

function drawParallel(width: number, dimensions: ParallelDimension[]) {
  const result = parallelDriver.prepare({ dimensions }, { report() {} });
  if (!result.ok) throw new Error("Valid dimensions rejected");
  const { state } = result;
  const svg = new FakeDocument().createElementNS(svgNS, "svg");
  const draw = (width: number) => {
    parallelDriver.measureAndRender(
      state,
      {
        width,
        height: 360,
        locale: "en",
        theme: { values: {}, forcedColors: false },
      },
      svg as unknown as SVGSVGElement,
      2,
    );
    return withClass(svg, "axylo-tick");
  };
  return { ticks: draw(width), state, draw };
}

function checkBounds(ticks: FakeElement[], width: number) {
  const rows = new Map<number, number>();
  for (const tick of ticks) {
    const y = attr(tick, "y");
    const x = attr(tick, "x");
    const estimated = tick.textContent.length * 7;
    const textLength = tick.getAttribute("textLength");
    const length = textLength === null ? estimated : Number(textLength);
    if (textLength !== null) {
      expect(length).toBeGreaterThan(0);
      expect(length).toBeLessThan(estimated);
      expect(tick.getAttribute("lengthAdjust")).toBe("spacingAndGlyphs");
    } else expect(tick.getAttribute("lengthAdjust")).toBeNull();
    const anchor = tick.getAttribute("text-anchor");
    const start = x - (anchor === "end" ? length : anchor === "middle" ? length / 2 : 0);
    expect(start).toBeGreaterThanOrEqual(rows.get(y) ?? 0);
    expect(start + length).toBeLessThanOrEqual(width);
    rows.set(y, start + length + 2);
  }
}

const dimensions = Array.from({ length: 7 }, (_, index) => ({
  label: `D${index + 1}`,
  values: Float64Array.of(12.3456789, 87.6543211),
}));
it.each([720, 360])(
  "fits all parallel ticks at %i px and keeps exact inspection and table values",
  (width) => {
    const { ticks, state } = drawParallel(width, dimensions);
    expect(ticks).toHaveLength(3 * dimensions.length);
    checkBounds(ticks, width);
    for (let d = 0; d < dimensions.length; d++) {
      const [lo, mid, hi] = ticks.slice(d * 3, d * 3 + 3).map((tick) => tick.textContent);
      expect(lo!.length).toBeLessThan("12.3456789".length);
      expect(Number(lo)).toBeCloseTo(12.3456789, 0);
      expect(Number(mid)).toBe(50);
      expect(Number(hi)).toBeCloseTo(87.6543211, 0);
      expect(parallelDriver.readPoint(state, d)).toMatchObject({
        point: { value: 12.3456789 },
        text: `Row 1, D${d + 1}: 12.3456789`,
      });
    }
    expect(parallelDriver.table(state, 0, 2).rows).toEqual([
      ["Row 1", ...dimensions.map(() => "12.3456789")],
      ["Row 2", ...dimensions.map(() => "87.6543211")],
    ]);
  },
);

it("uses the available width when rounding and confines custom tick text to its axis", () => {
  const narrow = drawParallel(360, dimensions).ticks[3]!.textContent;
  const wide = drawParallel(720, dimensions).ticks[3]!.textContent;
  expect(narrow.length).toBeLessThan(wide.length);
  const format = (v: number) => `Pressure reading ${v} kPa`;
  const { ticks } = drawParallel(
    360,
    dimensions.map((dim) => ({ ...dim, format })),
  );
  expect(ticks[0]!.textContent).toBe("Pressure reading 12.3456789 kPa");
  checkBounds(ticks, 360);
});

it.each([
  [1234, 1238, ["1,234", "1,236", "1,238"]],
  [120, 180, ["120", "150", "180"]],
  [1_234_560, 1_234_564, ["1,234,560", "1,234,562", "1,234,564"]],
] as const)("keeps all three ticks distinct for %s to %s across 12 axes", (lo, hi, labels) => {
  const dimensions = Array.from({ length: 12 }, (_, i) => ({
    label: `D${i + 1}`,
    values: Float64Array.of(lo, hi),
  }));
  const { ticks } = drawParallel(600, dimensions);
  expect(ticks.map((tick) => tick.textContent)).toEqual(dimensions.flatMap(() => labels));
  checkBounds(ticks, 600);
});

it("clears retained tick compression when the text fits or the available width is zero", () => {
  const dimensions = Array.from({ length: 12 }, (_, i) => ({
    label: `D${i + 1}`,
    values: Float64Array.of(1234, 1238),
  }));
  const { ticks, draw } = drawParallel(360, dimensions);
  const tick = ticks[3]!;
  expect(attr(tick, "textLength")).toBeGreaterThan(0);
  for (const width of [600, 80]) {
    expect(draw(width)[3]).toBe(tick);
    expect(tick.getAttribute("textLength")).toBeNull();
    expect(tick.getAttribute("lengthAdjust")).toBeNull();
  }
});

function annotationSurface() {
  const doc = new FakeDocument();
  const overlay = doc.createElementNS(svgNS, "g");
  const installed = annotations().setup({
    chart: { ready: Promise.resolve() },
    options: () => ({}),
    element: doc.body as unknown as HTMLElement,
    overlay: () => overlay as unknown as SVGGElement,
    geometry: () => ({
      plot: { left: 0, top: 0, width: 300, height: 160 },
      projectX: (x) => x,
      projectY: (y) => y,
    }),
  });
  const draw = (items: AnnotationItem[]) => {
    installed.capability.set(items);
    return withClass(overlay, "axylo-annotation-label");
  };
  return { draw, overlay, cleanup: installed.cleanup };
}

it("separates nearby horizontal reference labels without moving the lines, including at the edges", () => {
  const surface = annotationSurface();
  try {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 158 }), fc.boolean(), (y, reverse) => {
        const positions = reverse ? [y + 2, y] : [y, y + 2];
        const labels = surface.draw(
          positions.map((value, i) => ({
            kind: "line",
            axis: "y",
            value,
            label: `Limit ${i + 1}`,
          })),
        );
        expect(
          withClass(surface.overlay, "axylo-annotation-line").map((el) => attr(el, "y1")),
        ).toEqual(positions);
        expect(labels.map((label) => label.textContent)).toEqual(["Limit 1", "Limit 2"]);
        const [a, b] = labels.map((label) => attr(label, "y"));
        expect(Math.abs(a! - b!)).toBeGreaterThanOrEqual(13);
        for (const baseline of [a!, b!]) {
          expect(baseline).toBeGreaterThanOrEqual(11);
          expect(baseline).toBeLessThanOrEqual(160);
        }
      }),
      {
        examples: [
          [0, false],
          [158, true],
        ],
      },
    );
  } finally {
    surface.cleanup?.();
  }
});

it("staggers flipped band labels while a distant label can share their original baseline", () => {
  const surface = annotationSurface();
  try {
    const labels = surface.draw(
      [5, 283, 286].map((from) => ({
        kind: "band",
        axis: "x",
        from,
        to: from + 3,
        label: "Window",
      })),
    );
    expect(labels).toHaveLength(3);
    expect(labels.slice(1).map((el) => el.getAttribute("text-anchor"))).toEqual(["end", "end"]);
    const [a, b, c] = labels.map((el) => attr(el, "y"));
    expect(a).toBe(b);
    expect(Math.abs(b! - c!)).toBeGreaterThanOrEqual(13);
  } finally {
    surface.cleanup?.();
  }
});

it("ships vertical touch panning and native pinch zoom in the readout and linked stylesheets", () => {
  for (const css of [AXYLO_FEEL_READOUT_CSS, feelCss()])
    expect(css).toMatch(/\.axylo-stage\s*\{[^}]*touch-action:\s*pan-y\s+pinch-zoom\s*[;}]/);
});
