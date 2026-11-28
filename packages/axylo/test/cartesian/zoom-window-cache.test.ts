import fc from "fast-check";
import { expect, it } from "vitest";
import { seriesExtrema } from "../../src/cartesian/dense";
import { buildCartesianScene } from "../../src/cartesian/scene";
import { buildCartesianView } from "../../src/cartesian/view";
import { type RectMark, type Scene, SLOT_GAP, SLOT_VALUE } from "../../src/core/contracts";
import { fullStatistics, seriesSlots } from "../../src/data/store-statistics";
import { drawBars, rectValues } from "../render/bar-render";
import { finish, measurer, prepare, style } from "./n4-pipeline";

const x = Float64Array.from({ length: 6200 }, (_, i) => i);
const options = (y: Float64Array, domain?: readonly [number, number]) => ({
  title: "Orders",
  data: { columns: { x, orders: y } },
  x: { field: "x", type: "number" },
  axes: { v: { position: "left", domain } },
  layers: [{ type: "bar", y: "orders", yAxis: "v" }],
});

function chart(y: Float64Array, domain?: readonly [number, number]) {
  const base = prepare(options(y, domain));
  const { stateRef, frame, ctx, layoutStage, sink } = base;
  let view = base.view;
  return (zoom: readonly [number, number] | null, height = 400) => {
    view = buildCartesianView(
      stateRef,
      frame,
      { kind: "line", zoom, previous: view, xField: ctx.resolved.x },
      sink,
    );
    const layout = layoutStage.compute(view, { width: 800, height }, { measurer, style }, ctx);
    if (
      layout.kind !== "plot" ||
      layout.projection.kind !== "xy" ||
      layout.projection.x.type === "band"
    )
      throw Error("expected xy axes");
    const scene = buildCartesianScene(stateRef, view, layout, 1);
    const { start, end } = view.visibleSlots;
    const { plot, projection } = layout;
    const zero = projection.y.map(0),
      expected = new Float32Array(4 * (end - start));
    // Even the narrowest tested window holds more rows than plot pixels, so its lane is two pixels wide.
    for (let i = start; i < end; i++) {
      const tip = Math.max(plot.y, Math.min(plot.y + plot.height, projection.y.map(y[i]!)));
      expected.set(
        [
          layout.projection.x.map(x[i]!) - 1,
          Math.min(tip, zero),
          2,
          Math.max(1, Math.abs(tip - zero)),
        ],
        4 * (i - start),
      );
    }
    return { scene, expected };
  };
}

const bars = (scene: Scene) => scene.marks.find((m): m is RectMark => m.type === "rects")!;
const bits = (q: Float32Array) => new Uint32Array(q.buffer, q.byteOffset, q.length);

it("preserves each committed box across zoom, axis refit, clipping and resize", () => {
  const y = x.map((v) => (v % 19 === 0 ? 0 : (v % 243) - 120.25));
  y[261] = -500;
  y[5003] = 700;
  for (const domain of [undefined, [-47, 80] as const]) {
    const draw = chart(y, domain);
    const scenes = [
      draw(null),
      draw([200, 5833]),
      draw([710, 4830]),
      draw(null),
      draw([710, 4830], 277),
    ];
    for (const { scene, expected } of scenes)
      expect(bits(bars(scene).xywh)).toEqual(bits(expected));
    if (domain) expect(bars(scenes[3]!.scene).xywh).toBe(bars(scenes[0]!.scene).xywh);
  }
});

it("repaints the zoomed scene with every original rectangle after an opacity or pattern change", () => {
  const draw = chart(
    x.map((i) => (i % 2 ? (i % 47) + 12 : -((i % 29) + 16))),
    [-70, 70],
  );
  draw(null);
  const { scene, expected } = draw([609, 4011]);
  const render = drawBars();
  const opaque = render(scene)[0]!.children.map(rectValues);
  expect(opaque.length).toBeLessThan(expected.length / 4);
  const exact = Array.from({ length: expected.length / 4 }, (_, i) =>
    Array.from(expected.subarray(i * 4, i * 4 + 4), (v) => Math.round(v * 100) / 100),
  );
  expect(render(scene, "rgba(12, 34, 56, 0.5)")[0]!.children.map(rectValues)).toEqual(exact);
  const patterned = {
    ...scene,
    marks: scene.marks.map((m) =>
      m.type === "rects" ? { ...m, pattern: "diagonal" as const } : m,
    ),
  };
  const children = render(patterned)[0]!.children;
  expect(children).toHaveLength(exact.length * 2);
  expect(children.slice(0, exact.length).map(rectValues)).toEqual(exact);
  expect(render(scene)[0]!.children.map(rectValues)).toEqual(opaque);
});

it("keeps first extrema across 256-row boundaries, ties, empty blocks and distinct masks over borrowed values", () => {
  const y = x.map((i) => (i % 2 ? -0 : 0));
  y[255] = y[512] = -8;
  y[511] = y[1024] = 13;
  const series = prepare(options(y)).frame.series[0]!;
  expect(series.y).toBe(y);
  expect(seriesSlots(series)).toBeNull();
  expect(fullStatistics.get(series)?.ordered).toMatchObject({ min: -8, max: 13 });
  const sparse = {
    field: "orders",
    key: "orders",
    label: "Orders",
    unit: null,
    valueScale: null,
    drawable: true,
    row: null,
    y,
    slot: Uint8Array.from(x, (i) => (i < 512 || i % 7 === 0 ? SLOT_GAP : SLOT_VALUE)),
  };
  const empty = { ...sparse, slot: new Uint8Array(x.length).fill(SLOT_GAP) };

  fc.assert(
    fc.property(
      fc.integer({ min: 0, max: 2048 }),
      fc.integer({ min: 0, max: 3500 }),
      (start, length) => {
        const end = start + length;
        for (const s of [series, sparse, empty, sparse, series]) {
          const states = seriesSlots(s);
          let min = Infinity,
            max = -Infinity;
          for (let i = start; i < end; i++) {
            if (states && states[i] !== SLOT_VALUE) continue;
            const value = y[i]!;
            if (value < min) min = value;
            if (value > max) max = value;
          }
          const result = seriesExtrema(s, start, end);
          expect(result.min).toBe(min);
          expect(result.max).toBe(max);
        }
      },
    ),
    {
      examples: [
        [0, 512],
        [256, 256],
        [513, 512],
        [1025, 769],
        [1026, 768],
      ],
    },
  );
  expect(seriesSlots(series)).toBeNull();
});

it("moves exact grouped bars to their new lanes when visible series change", () => {
  const y = x.map((i) => (i % 53) + 5);
  const base = prepare({
    ...options(y, [0, 60]),
    data: { columns: { x, a: y, b: y, c: y } },
    layers: [{ type: "bar", y: ["a", "b", "c"], yAxis: "v" }],
  });
  function drawPair(hidden: string) {
    const view = buildCartesianView(
      base.stateRef,
      base.frame,
      {
        kind: "line",
        xField: base.ctx.resolved.x,
        hidden: new Set([hidden]),
      },
      base.sink,
    );
    const layout = base.layoutStage.compute(
      view,
      { width: 800, height: 400 },
      { measurer, style },
      base.ctx,
    );
    if (
      layout.kind !== "plot" ||
      layout.projection.kind !== "xy" ||
      layout.projection.x.type === "band"
    )
      throw Error("expected xy axes");
    const marks = buildCartesianScene(base.stateRef, view, layout, 1).marks;
    const b = marks.find((m): m is RectMark => m.type === "rects" && m.series === 1)!;
    return { boxes: b.xywh, scale: layout.projection.x };
  }
  const second = drawPair("c"),
    first = drawPair("a");
  // B moves from the right of two one-pixel lanes to the left, on the same x projection.
  for (const [draw, offset] of [
    [first, 0],
    [second, 1],
  ] as const) {
    expect(draw.boxes.length).toBe(4 * x.length);
    for (const i of [0, 255, 256, 1488, x.length - 1]) {
      expect(draw.boxes[4 * i]).toBe(Math.fround(draw.scale.map(x[i]!) - 1 + offset));
      expect(draw.boxes[4 * i + 2]).toBe(1);
    }
  }
});

it("reads the exact window extrema, last sample and off-scale values after a dense bar draw", () => {
  const y = new Float64Array(x.length).fill(7);
  y[511] = -9999;
  y[513] = -1234;
  y[899] = 2718;
  y[1535] = 31;
  y[1536] = 8888;
  const base = prepare(options(y, [-40, 40]));
  finish(base, 800, 400);
  const view = buildCartesianView(
    base.stateRef,
    base.frame,
    {
      kind: "line",
      zoom: [512, 1535],
      previous: base.view,
      xField: base.ctx.resolved.x,
    },
    base.sink,
  );
  const { reader, lookup, formatters } = finish({ ...base, view }, 800, 400);
  const text = (v: number) => formatters.value(0, v);
  expect(reader.summary).toContain(
    `minimum ${text(-1234)}, maximum ${text(2718)}, last ${text(31)}`,
  );
  expect(reader.table!.rowCount).toBe(1024);
  expect(reader.table!.row(1)).toContain(text(-1234));
  expect(lookup.tooltip({ kind: "x", x: 899 }).rows[0]!.value).toBe(text(2718));
  expect(lookup.step({ kind: "aligned", seriesKey: "orders", x: 898 }, "next")).toEqual({
    kind: "aligned",
    seriesKey: "orders",
    x: 899,
  });
});
