import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { bubble, bubbleDriver, type BubbleOptions } from "../src/charts/bubble";
import { scatter, scatterDriver } from "../src/charts/scatter";
import { toCsv } from "../src/export";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { internalsOf, rawNumber } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const domains = { xDomain: [0, 340], yDomain: [0, 260] } as const;

function prepare<O, S, P>(
  driver: ChartDriver<O, S, P>,
  options: NoInfer<O>,
  diagnostics: Diagnostic[] = [],
): S {
  const result = driver.prepare(options, { report: (d) => diagnostics.push(d) });
  if (!result.ok) throw new Error("Fixture was rejected");
  return result.state;
}
class ChartElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get localName(): string {
    return this.tagName;
  }
}
class ChartDocument extends FakeDocument {
  override createElement(tag: string): ChartElement {
    return new ChartElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}
function fakeTarget() {
  const doc = new ChartDocument();
  const host = doc.createElement("div");
  doc.body.append(host);
  return { host, target: host as unknown as HTMLElement };
}
function stage(ratio = 1) {
  const doc = new ChartDocument();
  Object.defineProperty(doc, "defaultView", {
    value: {
      devicePixelRatio: ratio,
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    },
  });
  const node = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  return { node, svg: node as unknown as SVGSVGElement };
}
const marks = (node: FakeElement) => node.all((e) => e.getAttribute("class") === "axylo-point");
function disks(path: FakeElement) {
  const number = "(-?[0-9]+(?:\\.[0-9]+)?(?:e[+-]?[0-9]+)?)";
  const pattern = new RegExp(`M${number},${number}a${number},`, "g");
  return [...(path.getAttribute("d") ?? "").matchAll(pattern)].map(([, left, y, r]) => ({
    x: Number(left) + Number(r),
    y: Number(y),
    r: Number(r),
  }));
}
function geometricAlpha(paths: FakeElement[], x: number, y: number, paintAlpha = 1): number {
  let transparent = 1;
  for (const p of paths) {
    const ring = p.getAttribute("fill") === "none";
    if (
      disks(p).some((d) => {
        const distance = Math.hypot(d.x - x, d.y - y);
        return ring ? Math.abs(distance - d.r) < 0.5 : distance < d.r;
      })
    )
      transparent *=
        1 - paintAlpha * Number(p.getAttribute(ring ? "stroke-opacity" : "fill-opacity"));
  }
  return 1 - transparent;
}

it.each([10_000, 50_000, 100_000])(
  "reads %i sorted scatter rows directly from the borrowed columns",
  (count) => {
    const x = Float64Array.from({ length: count }, (_, i) => i);
    const y = new Float64Array(count).fill(130);
    const state = prepare(scatterDriver, {
      ...domains,
      xDomain: [0, count - 1],
      series: [{ x, y, color: "#357" }],
    });
    expect(state.series[0]?.x).toBe(x);
    expect(state.series[0]?.y).toBe(y);
    const bytes = [state.seriesAt, state.rowAt, state.order].reduce(
      (sum, a) => sum + (a?.byteLength ?? 0),
      0,
    );
    expect(bytes).toBe(0);
    expect(3 * count * Uint32Array.BYTES_PER_ELEMENT - bytes).toBe(count * 12);
    expect(scatterDriver.summary(state)).toBe(`Scatter chart: ${count} points, 1 series.`);
    expect(scatterDriver.navigate(state, 0, "End")).toBe(count - 1);
    expect(scatterDriver.readPoint(state, count - 1)?.point).toMatchObject({
      pointIndex: count - 1,
      x: count - 1,
      y: 130,
    });
    expect(scatterDriver.table(state, count / 10 - 1, 10, rawNumber).rows.at(-1)).toEqual([
      "Series 1",
      String(count - 1),
      "130",
    ]);

    const { node, svg } = stage();
    scatterDriver.measureAndRender(state, env, svg, 31);
    expect(marks(node).flatMap(disks)).toHaveLength(341);
    expect(scatterDriver.createLookup!(state).hit(388, 142)).toEqual({
      index: count - 1,
      distance: 0,
    });
  },
);

it("sorts equal-x rows by y and breaks coincident and equidistant picks by source order across series", () => {
  const diagnostics: Diagnostic[] = [];
  const state = prepare(
    scatterDriver,
    {
      ...domains,
      series: [
        { name: "A", x: [10, 10, 2, 10, 30], y: [2, 0, NaN, 0, 0] },
        { name: "B", x: [10, 20], y: [0, 0] },
      ],
    },
    diagnostics,
  );
  expect(diagnostics).toEqual([expect.objectContaining({ code: "AX103", index: 2, count: 1 })]);
  expect(scatterDriver.table(state, 0, 10, rawNumber).rows).toEqual([
    ["A", "10", "0"],
    ["A", "10", "0"],
    ["B", "10", "0"],
    ["A", "10", "2"],
    ["B", "20", "0"],
    ["A", "30", "0"],
  ]);
  expect(scatterDriver.readPoint(state, 1)?.point.pointIndex).toBe(3);
  expect(scatterDriver.readPoint(state, 2)?.text).toContain("Also at this position: A, A.");
  const { svg } = stage();
  scatterDriver.measureAndRender(state, env, svg, 31);
  const lookup = scatterDriver.createLookup!(state);
  expect(lookup.hit(58, 272)?.index).toBe(2);
  expect(lookup.hit(73, 272)?.index).toBe(4);
});

it("keeps source row indices through gaps and sorts shuffled scatter lexicographically", () => {
  fc.assert(
    fc.property(
      fc.array(
        fc.tuple(fc.integer({ min: 0, max: 10 }), fc.option(fc.integer({ min: 0, max: 10 }))),
        { maxLength: 80 },
      ),
      (coords) => {
        const columns = { x: coords.map(([x]) => x), y: coords.map(([, y]) => y ?? NaN) };
        const expected = coords
          .map(([x, y], i) => ({ x, y, i }))
          .filter((p) => p.y !== null)
          .sort((a, b) => a.x - b.x || a.y! - b.y! || a.i - b.i);
        const state = prepare(scatterDriver, { series: [columns] });
        expect(scatterDriver.table(state, 0, 80).total).toBe(expected.length);
        for (let rank = 0; rank < expected.length; rank++) {
          const { x, y, i } = expected[rank]!;
          expect(scatterDriver.readPoint(state, rank)?.point).toMatchObject({
            x,
            y,
            pointIndex: i,
          });
        }
      },
    ),
    { numRuns: 80 },
  );
  const state = prepare(scatterDriver, { series: [{ x: [0, 1, 2], y: [1, NaN, 1] }] });
  expect(state.order).toBeNull();
  expect(scatterDriver.readPoint(state, 1)?.point.pointIndex).toBe(2);
});

function denseFixture(count: number, xs: number[], y = 100) {
  const x = new Float64Array(count).fill(10_000);
  x.set(xs);
  return { x, y: new Float64Array(count).fill(y), size: new Float64Array(count).fill(1) };
}

it("culls opaque scatter by device pixel and keeps partial alpha overlaps and series independent", () => {
  const data = denseFixture(2_001, [-2, -1.99, 100, 100.1, 103]);
  const draw = (color: string, opacity = 1, ratio = 1.25) => {
    const { node, svg } = stage(ratio);
    scatterDriver.measureAndRender(
      prepare(scatterDriver, {
        ...domains,
        series: [
          { ...data, color, opacity },
          { x: [100], y: [100], color: "#852" },
        ],
      }),
      env,
      svg,
      31,
    );
    return marks(node);
  };
  const opaque = draw("#357");
  const centers = opaque.flatMap(disks).map((d) => d.x);
  expect(centers).toContain(46.4);
  expect(opaque.map((p) => disks(p).length)).toEqual([3, 1]);
  expect(draw("#357", 1, 100_000_000).flatMap(disks)).toHaveLength(6);
  const variable = draw("var(--paint)", 0.5).filter(
    (p) => p.getAttribute("fill") === "var(--paint)",
  );
  expect(variable.flatMap(disks)).toHaveLength(5);
  expect(geometricAlpha(variable, 149, 172, 0.5)).toBeCloseTo(1 - 0.75 ** 3, 12);
  expect(geometricAlpha(variable, 149, 172, 0.2)).toBeCloseTo(1 - 0.9 ** 3, 12);
});

it("keeps bubble radii distinct and computes exact source-over for repetitions and partial overlaps", () => {
  const data = denseFixture(1_001, [100, 100, 105, 105, 105]);
  const draw = (series: BubbleOptions["series"], maxRadius = 4, ratio = 1.25) => {
    const { node, svg } = stage(ratio);
    bubbleDriver.measureAndRender(
      prepare(bubbleDriver, { ...domains, maxRadius, series }),
      env,
      svg,
      31,
    );
    return marks(node);
  };
  const opacity = 0.0001;
  const paths = draw([{ ...data, opacity, color: "#357" }]);
  expect(paths.flatMap(disks)).toHaveLength(5);
  expect(geometricAlpha(paths, 147, 172)).toBeCloseTo(1 - (1 - opacity) ** 2, 13);
  expect(geometricAlpha(paths, 154, 172)).toBeCloseTo(1 - (1 - opacity) ** 3, 13);
  expect(geometricAlpha(paths, 150, 172)).toBeCloseTo(1 - (1 - opacity) ** 5, 13);
  const themed = draw([{ ...data, color: "var(--paint)" }]);
  expect(themed.every((p) => p.getAttribute("fill") === "var(--paint)")).toBe(true);
  expect(themed.map((p) => disks(p).length)).toEqual([2, 2, 1]);
  expect(geometricAlpha(themed, 147, 172, 0.4)).toBeCloseTo(1 - 0.6 ** 2, 13);
  expect(geometricAlpha(themed, 154, 172, 0.4)).toBeCloseTo(1 - 0.6 ** 3, 13);
  // Live paint retains the baseline compound-fill union within each copy layer.
  expect(geometricAlpha(themed, 150, 172, 0.4)).toBeCloseTo(1 - 0.6 ** 3, 13);
  const huge = draw([{ ...data, color: "#357", opacity: 0.4 }], 1e6);
  expect(geometricAlpha(huge, 150, 172)).toBeCloseTo(1 - 0.6 ** 1_001, 13);

  data.x.fill(-4, 0, 5);
  data.size[0] = data.size[1] = 4;
  const opaque = draw(
    [
      { ...data, color: "#357" },
      { x: [1], y: [100], size: [4], color: "#852" },
    ],
    8,
  );
  expect(opaque.flatMap(disks).map((d) => d.r)).toEqual([8, 4, 8]);
});

it("composes dense zero-size markers at their strokes and keeps the centers hollow", () => {
  const data = denseFixture(1_001, [100, 100, 103]);
  data.size.fill(0);
  const { node, svg } = stage();
  bubbleDriver.measureAndRender(
    prepare(bubbleDriver, {
      ...domains,
      series: [{ ...data, color: "#3578", opacity: 0.5 }],
    }),
    env,
    svg,
    31,
  );
  const paths = marks(node);
  const alpha = (0x88 / 255) * 0.5;
  expect(geometricAlpha(paths, 148, 172)).toBe(0);
  expect(geometricAlpha(paths, 146, 172)).toBeCloseTo(1 - (1 - alpha) ** 2, 13);
  const y = 172 + Math.sqrt(4 - 1.5 ** 2);
  expect(geometricAlpha(paths, 149.5, y)).toBeCloseTo(1 - (1 - alpha) ** 3, 13);
});

it("keeps invalid bubble rows in CSV and keyboard and picks use visible prepared rows", async () => {
  const { host, target } = fakeTarget();
  const chart = bubble(
    target,
    {
      ...domains,
      maxRadius: 24,
      series: [
        {
          name: "One",
          x: [20, 10, 10, 10, 13, NaN],
          y: [20, 10, 10, 10, 13, 5],
          size: [16, 4, 0, 1, -1, 2],
        },
      ],
    },
    { sink: { report() {} } },
  );
  chart.resize(400, 300);
  await chart.ready;
  const svg = host.find((e) => e.tagName === "svg")!;
  const inner = internalsOf(chart)!;
  const state = inner.state() as typeof prepared;
  const prepared = prepare(bubbleDriver, {
    ...domains,
    series: [{ x: [20, 10, 10, 10], y: [20, 10, 10, 10], size: [16, 4, 0, 1] }],
  });
  const drawing = stage();
  bubbleDriver.measureAndRender(prepared, env, drawing.svg, 31);
  expect(marks(drawing.node).map((p) => Number(p.getAttribute("r")))).toEqual([12, 6, 24]);
  expect(bubbleDriver.createLookup!(prepared).hit(58, 262)?.index).toBe(2);
  svg.dispatch("keydown", { key: "Home" });
  expect(chart.readout()?.point).toMatchObject({ pointIndex: 1, size: 4 });
  svg.dispatch("keydown", { key: "ArrowRight" });
  expect(chart.readout()?.point).toMatchObject({ pointIndex: 2, size: 0 });
  expect(toCsv(chart)).toBe(
    "Series,X,Y,Size\r\nOne,20,20,16\r\nOne,10,10,4\r\nOne,10,10,0\r\nOne,10,10,1\r\nOne,13,13,-1\r\nOne,,5,2\r\n",
  );
  expect(bubbleDriver.summary(state)).toContain("2 omitted for invalid values");
  chart.destroy();
  expect(host.children).toHaveLength(0);
  expect(svg.listenerCount()).toBe(0);
});

it.each(["scatter", "bubble"] as const)(
  "reuses and resets %s scratch across resize and releases it on destroy",
  async (kind) => {
    const { host, target } = fakeTarget();
    const series = [{ ...denseFixture(2_001, [100, 100, 103]), color: "#357" }];
    const chart =
      kind === "scatter"
        ? scatter(target, { ...domains, series })
        : bubble(target, { ...domains, series });
    chart.resize(400, 300);
    await chart.ready;
    const inner = internalsOf(chart)!;
    const state = inner.state() as { bits?: Uint8Array };
    const bits = state.bits;
    expect(bits).toBeInstanceOf(Uint8Array);
    expect(marks(host).flatMap(disks)).toHaveLength(2);
    chart.resize(350, 260);
    await vi.waitFor(() => expect(inner.svg.getAttribute("viewBox")).toBe("0 0 350 260"));
    expect(state.bits).toBe(bits);
    expect(marks(host).flatMap(disks)).toHaveLength(2);
    chart.destroy();
    chart.destroy();
    expect(state.bits).toBeUndefined();
    expect(internalsOf(chart)).toBeNull();
    expect(host.children).toHaveLength(0);
    expect((inner.svg as unknown as FakeElement).listenerCount()).toBe(0);
  },
);

it("exports scatter CSV in sorted order with exact finite values and source ties", async () => {
  const { target } = fakeTarget();
  const chart = scatter(
    target,
    { series: [{ name: "A", x: [3, 1, 1, 2], y: [0.123456789, 2, 1, NaN] }] },
    { sink: { report() {} } },
  );
  try {
    await chart.ready;
    expect(toCsv(chart)).toBe("Series,X,Y\r\nA,1,1\r\nA,1,2\r\nA,3,0.123456789\r\n");
  } finally {
    chart.destroy();
  }
});

it("keeps every rounded bubble radius and deduplicates its copies with or without a viable pixel grid", () => {
  const data = denseFixture(1_001, Array<number>(12).fill(100));
  data.size.set([1, 4, 9, 16, 25, 36, 1, 4, 9, 16, 25, 36]);
  for (const ratio of [1.25, 1e100]) {
    const { node, svg } = stage(ratio);
    const state = prepare(bubbleDriver, {
      ...domains,
      maxRadius: 6,
      series: [{ ...data, color: "#357" }],
    });
    bubbleDriver.measureAndRender(state, env, svg, 31);
    expect(
      marks(node)
        .flatMap(disks)
        .map((d) => d.r)
        .sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5, 6]);
    if (ratio === 1.25) expect(state.bits).toBeInstanceOf(Uint8Array);
    else expect(state.bits).toBeUndefined();
    expect(state.keys).toBeInstanceOf(Float64Array);
  }
});
