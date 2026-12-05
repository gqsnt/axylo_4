import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { bubble, bubbleDriver, type BubbleOptions } from "../src/charts/bubble";
import { scatter, scatterDriver } from "../src/charts/scatter";
import { toCsv } from "../src/export";
import { animate } from "../src/features/animate";
import { legend } from "../src/features/chrome";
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
const tokens = [
  "var(--axylo-series-1, var(--axylo-default-series-1, #1f77b4))",
  "var(--axylo-series-2, var(--axylo-default-series-2, #d62728))",
];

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
  querySelectorAll(selectors: string): FakeElement[] {
    const classes = selectors.split(",").map((selector) => selector.slice(1));
    return this.all((node) => classes.includes(node.getAttribute("class") ?? ""));
  }
  animate(keyframes: Keyframe[], options: KeyframeAnimationOptions): RecordedAnimation {
    const animation: RecordedAnimation = {
      target: this,
      keyframes,
      options,
      cancelled: false,
      cancel() {
        this.cancelled = true;
      },
    };
    (this.ownerDocument as ChartDocument).animations.push(animation);
    return animation;
  }
}
interface RecordedAnimation {
  readonly target: FakeElement;
  readonly keyframes: Keyframe[];
  readonly options: KeyframeAnimationOptions;
  cancelled: boolean;
  cancel(): void;
}
class ChartDocument extends FakeDocument {
  readonly animations: RecordedAnimation[] = [];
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
  return { doc, host, target: host as unknown as HTMLElement };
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
function circle(mark: FakeElement) {
  return {
    x: Number(mark.getAttribute("cx")),
    y: Number(mark.getAttribute("cy")),
    r: Number(mark.getAttribute("r")),
  };
}
function geometricAlpha(paths: FakeElement[], x: number, y: number, paintAlpha = 1): number {
  let transparent = 1;
  for (const p of paths) {
    const ring = p.getAttribute("fill") === "none";
    if (
      (p.tagName === "circle" ? [circle(p)] : disks(p)).some((d) => {
        const distance = Math.hypot(d.x - x, d.y - y);
        return ring ? Math.abs(distance - d.r) < 0.5 : distance < d.r;
      })
    )
      transparent *=
        1 - paintAlpha * Number(p.getAttribute(ring ? "stroke-opacity" : "fill-opacity"));
  }
  return 1 - transparent;
}

function renderAfter(
  chart: Pick<ReturnType<typeof bubble>, "on">,
  change: () => void,
): Promise<void> {
  return new Promise((resolve) => {
    const off = chart.on("render", () => {
      off();
      resolve();
    });
    change();
  });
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

it.each([199, 200, 201])("preserves bubble paint and animation at %i points", async (count) => {
  for (const hollow of [false, true]) {
    const { doc, host, target } = fakeTarget();
    const x = Float64Array.from({ length: count - 1 }, (_, i) =>
      i < 2 ? 100 : 130 + ((i - 2) % 40) * 5,
    );
    const y = Float64Array.from(x, (_, i) => (i < 2 ? 100 : 10 + Math.floor((i - 2) / 40) * 5));
    const size = new Float64Array(x.length).fill(hollow ? 0 : 1);
    const chart = bubble(
      target,
      {
        ...domains,
        maxRadius: 2,
        series: [
          { x, y, size, opacity: 0.5 },
          { x: [100], y: [100], size: [hollow ? 0 : 1], opacity: 0.25 },
        ],
      },
      { size: env, sink: { report() {} }, features: [animate()] },
    );
    try {
      await chart.ready;
      const points = marks(host),
        dense = count > 200;
      if (dense) {
        expect(points.map((p) => p.tagName)).toEqual(["path", "path", "path"]);
        expect(points.map((p) => p.getAttribute("data-series"))).toEqual(["0", "0", "1"]);
        expect(points.every((p) => !p.hasAttribute("data-index"))).toBe(true);
        // Motion policy v0: bubbles have no entrance.
        expect(doc.animations).toHaveLength(0);
      } else {
        expect(points).toHaveLength(count);
        expect(points.every((p) => p.tagName === "circle")).toBe(true);
        expect(points.map((p) => p.getAttribute("data-series"))).toEqual(
          Array.from({ length: count }, (_, rank) => (rank === 2 ? "1" : "0")),
        );
        expect(points.map((p) => p.getAttribute("data-index"))).toEqual(
          Array.from({ length: count }, (_, rank) => String(rank)),
        );
        // Motion policy v0: bubbles paint at once; only keyed updates move them.
        expect(doc.animations).toHaveLength(0);
      }
      for (const p of points) {
        const series = Number(p.getAttribute("data-series"));
        expect(p.getAttribute(hollow ? "stroke" : "fill")).toBe(tokens[series]);
        expect(p.getAttribute(hollow ? "fill" : "stroke")).toBe("none");
        expect(p.getAttribute(hollow ? "stroke-opacity" : "fill-opacity")).toBe(
          series ? "0.25" : "0.5",
        );
        expect(p.hasAttribute(hollow ? "fill-opacity" : "stroke-opacity")).toBe(false);
      }
      expect(points[0]!.parentNode!.hasAttribute("data-axylo-dense")).toBe(false);
      if (hollow) expect(geometricAlpha(points, 148, 172)).toBe(0);
      for (const paintAlpha of [1, 0.4]) {
        expect(geometricAlpha(points, hollow ? 146 : 148, 172, paintAlpha)).toBeCloseTo(
          1 - (1 - 0.5 * paintAlpha) ** 2 * (1 - 0.25 * paintAlpha),
          13,
        );
      }
      const state = internalsOf(chart)!.state() as Parameters<
        typeof bubbleDriver.measureAndRender
      >[0];
      const hit = bubbleDriver.createLookup!(state).hit(148, 172);
      expect(hit).toEqual({ index: 2, distance: 0 });
      expect(bubbleDriver.readPoint(state, hit!.index)?.point).toMatchObject({
        seriesIndex: 1,
        pointIndex: 0,
      });

      await renderAfter(chart, () => chart.resize(430, 325));
      // A resize is not a data update: with no entrance to cancel, nothing animates.
      expect(doc.animations).toHaveLength(0);
      if (!dense) {
        const resized = marks(host);
        expect(resized).toHaveLength(points.length);
        expect(resized.every((p, i) => p === points[i])).toBe(true);
        const first = circle(resized[0]!);
        expect(first.x).toBeCloseTo(48 + (100 / 340) * 370, 12);
        expect(first.y).toBeCloseTo(297 - (100 / 260) * 285, 12);
        expect(first.r).toBe(2);
      }
    } finally {
      chart.destroy();
    }
  }
});

it("reuses bubbles in paint order, updates their attributes, and clears marks on regime changes", async () => {
  const { doc, host, target } = fakeTarget();
  const chart = bubble(
    target,
    { ...domains, series: [denseFixture(200, [100, 100, 103])] },
    { size: env, sink: { report() {} }, features: [animate()] },
  );
  try {
    await chart.ready;
    const initial = marks(host);
    expect(initial).toHaveLength(3);
    // Motion policy v0: bubbles have no entrance.
    expect(doc.animations).toHaveLength(0);

    const expanded = denseFixture(199, [105, 103, 103, 102]);
    expanded.size.fill(0);
    await renderAfter(chart, () =>
      chart.update({
        ...domains,
        series: [{ ...expanded, color: "var(--bubble-stroke)", opacity: 0.7 }],
      }),
    );
    const rings = marks(host);
    expect(rings).toHaveLength(4);
    expect(rings.slice(0, 3).every((p, i) => p === initial[i])).toBe(true);
    expect(rings.map((p) => p.getAttribute("data-index"))).toEqual(["0", "1", "2", "3"]);
    expect(rings.map((p) => circle(p).x)).toEqual([150, 151, 151, 153]);
    for (const p of rings) {
      expect(circle(p).r).toBe(2);
      expect(p.getAttribute("fill")).toBe("none");
      expect(p.getAttribute("stroke")).toBe("var(--bubble-stroke)");
      expect(p.getAttribute("stroke-opacity")).toBe("0.7");
      expect(p.hasAttribute("fill-opacity")).toBe(false);
    }
    // Keyed (Gapminder) update: bubbles move by row identity, not by element, and only the three rows
    // already on screen have somewhere to move from; the new row paints at once.
    expect(doc.animations.length).toBeGreaterThan(0);
    expect(doc.animations.length).toBeLessThanOrEqual(3);
    expect(doc.animations.every((a) => rings.includes(a.target))).toBe(true);
    const moved = doc.animations.length;

    const redraw = (count: number) =>
      renderAfter(chart, () => chart.update({ ...domains, series: [denseFixture(count, [100])] }));
    await redraw(200);
    const filled = marks(host);
    expect(filled).toHaveLength(1);
    expect(filled[0]).toBe(initial[0]);
    expect(filled[0]!.getAttribute("fill")).toBe(tokens[0]);
    expect(filled[0]!.getAttribute("stroke")).toBe("none");
    expect(filled[0]!.getAttribute("fill-opacity")).toBe("1");
    expect(filled[0]!.hasAttribute("stroke-opacity")).toBe(false);
    expect(rings.slice(1).every((p) => p.parentNode === null)).toBe(true);
    // Row 0 stays on screen (ring -> filled), so at most that one entity moves.
    const filledMoves = doc.animations.length;
    expect(filledMoves).toBeLessThanOrEqual(moved + 1);

    await redraw(201);
    const batched = marks(host);
    expect(batched.map((p) => p.tagName)).toEqual(["path"]);
    expect(filled[0]!.parentNode).toBeNull();
    await redraw(200);
    expect(marks(host).map((p) => p.tagName)).toEqual(["circle"]);
    expect(batched[0]!.parentNode).toBeNull();
    // The batched path has no per-bubble identity, so neither regime change (circle -> path -> circle) moves anything.
    expect(doc.animations).toHaveLength(filledMoves);
  } finally {
    chart.destroy();
  }
});

it("clears legend visibility when an existing circle is reassigned to an unlisted series", async () => {
  const { host, target } = fakeTarget();
  const original = { name: "Listed", x: [100], y: [100], size: [1] };
  const chart = bubble(
    target,
    { ...domains, series: [original] },
    { size: env, sink: { report() {} }, features: [legend({ items: [{ name: "Listed" }] })] },
  );
  try {
    await chart.ready;
    const first = marks(host)[0]!;
    chart.legend.setVisible(0, false);
    expect(first.getAttribute("display")).toBe("none");
    await renderAfter(chart, () =>
      chart.update({
        ...domains,
        series: [
          { ...original, x: [10_000] },
          { ...original, name: "Unlisted" },
        ],
      }),
    );
    expect(marks(host)[0]).toBe(first);
    expect(first.getAttribute("data-series")).toBe("1");
    expect(first.hasAttribute("display")).toBe(false);
  } finally {
    chart.destroy();
  }
});

it.each([
  {
    name: "large offset",
    xDomain: [1e15, 1e15 + 3],
    yDomain: [-1e15, -1e15 + 3],
    x: 1e15 + 1,
    y: -1e15 + 2,
    at: [48 + 340 / 3, 272 - (2 * 260) / 3],
    snapped: [161.33, 98.67],
  },
  {
    name: "overflowed span and slope",
    xDomain: [-1e308, 1e308],
    yDomain: [0, 2 * Number.MIN_VALUE],
    x: 0,
    y: Number.MIN_VALUE,
    at: [218, 142],
    snapped: [218, 142],
  },
] as const)("projects $name domains on both circle and batched marks", (entry) => {
  const { xDomain, yDomain, x, y, at, snapped } = entry;
  for (const dense of [false, true]) {
    const check = (p: FakeElement) => {
      expect(p.getAttribute("fill")).toBe(tokens[0]);
      const projected = dense ? disks(p)[0]! : circle(p);
      expect(projected.x).toBeCloseTo((dense ? snapped : at)[0], 12);
      expect(projected.y).toBeCloseTo((dense ? snapped : at)[1], 12);
    };
    const make = (count: number) => ({
      x: new Float64Array(count).fill(x),
      y: new Float64Array(count).fill(y),
      size: new Float64Array(count).fill(1),
    });
    const options = { xDomain, yDomain, yAxis: { format: () => "" } };
    const s = stage();
    scatterDriver.measureAndRender(
      prepare(scatterDriver, { ...options, series: [make(dense ? 2_001 : 1)] }),
      env,
      s.svg,
      31,
    );
    check(marks(s.node)[0]!);
    const b = stage();
    bubbleDriver.measureAndRender(
      prepare(bubbleDriver, { ...options, series: [make(dense ? 1_001 : 1)] }),
      env,
      b.svg,
      31,
    );
    check(marks(b.node)[0]!);
  }
});

it("keeps circles whose radii reach the exact clip edge from outside the domain", () => {
  const maxRadius = (1 - 0.9) * 340;
  const options = { ...domains, xDomain: [1, 2] as const };
  const data = { x: [0.9], y: [130], size: [1] };
  const s = stage();
  scatterDriver.measureAndRender(
    prepare(scatterDriver, { ...options, series: [{ ...data, radius: maxRadius }] }),
    env,
    s.svg,
    31,
  );
  const b = stage();
  bubbleDriver.measureAndRender(
    prepare(bubbleDriver, { ...options, maxRadius, series: [data] }),
    env,
    b.svg,
    31,
  );
  for (const { node } of [s, b]) {
    const points = marks(node);
    expect(points).toHaveLength(1);
    expect(circle(points[0]!).x + circle(points[0]!).r).toBe(48);
  }
});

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
  // Largest first (N8b painter's order), so the 24 px disc cannot bury the rows at x = 10.
  expect(marks(drawing.node).map((p) => Number(p.getAttribute("r")))).toEqual([24, 12, 6]);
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

it("picks the nearest dense point even when both centers round to the same float32 pixel", () => {
  const x = new Float64Array(4_100).fill(1_000);
  x.set([100 + 1e-9, 100 + 1e-6]);
  const y = new Float64Array(x.length).fill(130);
  const size = new Float64Array(x.length).fill(1);
  const options = { ...domains, series: [{ x, y, size }] };
  const { svg } = stage();
  const scatterState = prepare(scatterDriver, options);
  const bubbleState = prepare(bubbleDriver, options);
  scatterDriver.measureAndRender(scatterState, env, svg, 31);
  bubbleDriver.measureAndRender(bubbleState, env, svg, 31);
  const px = 48 + (x[0]! / 340) * 340;
  expect(Math.fround(px)).toBe(Math.fround(48 + (x[1]! / 340) * 340));
  for (const lookup of [
    scatterDriver.createLookup!(scatterState),
    bubbleDriver.createLookup!(bubbleState),
  ]) {
    expect(lookup.hit(px, 142)).toEqual({ index: 0, distance: 0 });
  }
});

it("includes radius ties across a rounded cell boundary", () => {
  const { svg } = stage();
  const state = prepare(scatterDriver, { ...domains, series: [{ x: [10], y: [232] }] });
  scatterDriver.measureAndRender(state, env, svg, 31);
  const lookup = scatterDriver.createLookup!(state);
  expect(lookup.hit(58, 16 - 8 * Number.EPSILON)).toEqual({ index: 0, distance: 24 });
  expect(lookup.hit(58, 15.9999)).toBeNull();
});

it.each([65_535, 65_536])("picks the last source row at %i coincident points", (count) => {
  const { svg } = stage();
  const x = new Float64Array(count).fill(10),
    y = new Float64Array(count).fill(100);
  const state = prepare(scatterDriver, { ...domains, series: [{ x, y, color: "#369" }] });
  scatterDriver.measureAndRender(state, env, svg, 31);
  const hit = scatterDriver.createLookup!(state).hit(58, 172);
  expect(hit).toEqual({ index: count - 1, distance: 0 });
});

it("matches a brute-force 24 px pick after sorting, clipping, and skipping ineligible bubbles", () => {
  const coordinate = fc.oneof(fc.integer({ min: -2, max: 12 }), fc.constant(NaN));
  const points = fc.array(fc.tuple(coordinate, coordinate, fc.integer({ min: -1, max: 3 })), {
    maxLength: 45,
  });
  fc.assert(
    fc.property(points, points, fc.integer({ min: 70, max: 4_000 }), (a, b, width) => {
      const current = { ...env, width };
      const w = width - 60;
      const h = current.height - 40;
      const inputs = [a, b];
      const series = inputs.map((rows, i) => ({
        x: Float64Array.from(rows, ([x]) => x),
        y: Float64Array.from(rows, ([, y]) => y),
        size: Float64Array.from(rows, ([, , size]) => size),
        opacity: i === 1 && a.length % 2 ? 0 : 1,
      }));
      const options = { xDomain: [0, 10] as const, yDomain: [0, 10] as const, series };
      const { svg } = stage();
      const scatterState = prepare(scatterDriver, options);
      const bubbleState = prepare(bubbleDriver, options);
      scatterDriver.measureAndRender(scatterState, current, svg, 31);
      bubbleDriver.measureAndRender(bubbleState, current, svg, 31);
      const scattered = scatterDriver.createLookup!(scatterState);
      const bubbled = bubbleDriver.createLookup!(bubbleState);
      const rows = inputs.flatMap((rows, series) =>
        rows.map(([x, y, size], row) => ({ x, y, size, row, series })),
      );
      const finite = rows.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y));
      const project = ({ x, y }: (typeof rows)[number]) =>
        [48 + (x / 10) * w, 12 + h - (y / 10) * h] as const;
      const inside = (x: number, y: number) => x >= 48 && x <= 48 + w && y >= 12 && y <= 12 + h;
      const queries = finite.flatMap((row) => {
        const [px, py] = project(row);
        return [
          [px, py],
          [px - 24, py],
          [px + 24, py],
          [px + 3.75, py - 4.25],
        ];
      });
      queries.push([48, 12], [48 + w, 12 + h], [48 + w / 2, 12 + h / 2]);

      for (const [bubble, lookup] of [
        [false, scattered],
        [true, bubbled],
      ] as const) {
        const ranks = (bubble ? finite.filter(({ size }) => size >= 0) : finite.slice()).sort(
          (a, b) => a.x - b.x || a.y - b.y || a.series - b.series || a.row - b.row,
        );
        const hasSizes = ranks.some(({ size }) => size > 0);
        for (const [px, py] of queries) {
          let best = -1;
          let distance = 24 * 24;
          if (inside(px!, py!)) {
            for (let rank = 0; rank < ranks.length; rank++) {
              const p = ranks[rank]!;
              if (bubble && (!series[p.series]!.opacity || (hasSizes && !p.size))) continue;
              const [x, y] = project(p);
              if (!inside(x, y)) continue;
              const dx = px! - x,
                dy = py! - y;
              const d = dx * dx + dy * dy;
              const previous = ranks[best];
              if (
                d < distance ||
                (d === distance &&
                  (!previous ||
                    p.series > previous.series ||
                    (p.series === previous.series && p.row > previous.row)))
              ) {
                best = rank;
                distance = d;
              }
            }
          }
          expect(lookup.hit(px!, py!)).toEqual(
            best < 0 ? null : { index: best, distance: Math.sqrt(distance) },
          );
        }
      }
    }),
    { numRuns: 80 },
  );
});
