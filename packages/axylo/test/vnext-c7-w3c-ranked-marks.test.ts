import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { barDriver } from "../src/charts/bar";
import { candlestickDriver } from "../src/charts/candlestick";
import { dumbbellDriver } from "../src/charts/dumbbell";
import { lollipopDriver } from "../src/charts/lollipop";
import { slopeDriver } from "../src/charts/slope";
import { waterfallDriver, type WaterfallStep } from "../src/charts/waterfall";
import type { ChartDriver, PlotRect, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  get localName() {
    return this.tagName;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElementNS(ns: string, tag: string) {
    return new Node(this, tag, ns);
  }
}

const env: RenderEnv = {
  width: 640,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const makeSvg = () => new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
const byClass = (svg: FakeElement, name: string) =>
  svg.all((node) => node.getAttribute("class")?.split(" ").includes(name) ?? false);
const pathOf = (svg: FakeElement, name: string) => byClass(svg, name)[0]?.getAttribute("d") ?? "";
const moves = (node: FakeElement) => node.getAttribute("d")?.match(/M/g)?.length ?? 0;
const round2 = (n: number) => Math.round(n * 100) / 100;
const rectangle = (x: number, y: number, w: number, h: number) => `M${x},${y}h${w}v${h}h${-w}Z`;

function prepare<O, S, P>(driver: ChartDriver<O, S, P>, options: O): S {
  const result = driver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture was rejected");
  return result.state;
}
function render<O, S, P>(driver: ChartDriver<O, S, P>, state: S, svg = makeSvg(), viewport = env) {
  driver.measureAndRender(state, viewport, svg as unknown as SVGSVGElement, 31);
  return svg;
}

const n = 12_000;
const denseCount = 2_008;
const ink = ["#174c98", "#90371c"] as const;
const column = (f: (i: number) => number) => Float64Array.from({ length: n }, (_, i) => f(i));
const categories = Array.from({ length: denseCount }, (_, i) => `Category ${i}`);

function tracked(data: Float64Array) {
  let reads = 0;
  const values = new Proxy(data, {
    get(target, key) {
      if (typeof key === "string" && /^\d+$/.test(key)) reads++;
      return Reflect.get(target, key, target);
    },
  });
  return {
    values,
    reads: () => reads,
    reset: () => {
      reads = 0;
    },
  };
}

describe("sorted mark windows", () => {
  it("preserves grouped bar widths, both overlaps, rank order and retained paths", () => {
    const x = tracked(column((i) => i)),
      a = tracked(column((i) => 4 + (i % 3))),
      b = tracked(column((i) => 7 + (i % 3))),
      svg = makeSvg();
    let retained: FakeElement[] | undefined;
    fc.assert(
      fc.property(
        fc.integer({ min: 20, max: n - 30 }),
        fc.integer({ min: 6, max: 14 }),
        (start, width) => {
          const stop = start + width,
            xDomain = [start + 0.125, stop - 0.125] as const,
            state = prepare(barDriver, {
              x: x.values,
              series: [
                { values: a.values, color: ink[0] },
                { values: b.values, color: ink[1] },
              ],
              xDomain,
              yDomain: [0, 10],
            });
          for (const data of [x, a, b]) data.reset();
          render(barDriver, state, svg);
          const paths = byClass(svg, "axylo-bar"),
            plot = barDriver.geometry!(state)!.plot,
            spacing = plot.width / (xDomain[1] - xDomain[0]),
            band = 0.82 * spacing;
          expect(paths).toHaveLength(2);
          if (retained) paths.forEach((node, i) => expect(node).toBe(retained![i]));
          retained = paths;
          paths.forEach((node, series) => {
            expect(node.getAttribute("data-series")).toBe(String(series));
            expect(node.getAttribute("fill")).toBe(ink[series]);
            const reference: number[][] = [];
            for (let rank = 0; rank < n; rank++) {
              const center = plot.left + (rank - xDomain[0]) * spacing,
                left = center - band / 2 + (series * band) / 2,
                right = left + band / 2;
              if (left >= plot.left + plot.width || right <= plot.left) continue;
              const value = (series ? 7 : 4) + (rank % 3);
              reference.push(
                [
                  left,
                  right,
                  plot.top + plot.height,
                  plot.top + plot.height * (1 - value / 10),
                ].map(round2),
              );
            }
            // The two Q commands give the x-extrema and the capped value edge of each bar.
            const actual = node
              .getAttribute("d")!
              .split("M")
              .slice(1)
              .map((mark) => {
                const v = mark.match(/-?[\d.]+/g)!.map(Number);
                return [v[0], v[8], v[1], v[4]];
              });
            expect(actual).toEqual(reference);
            expect(actual).toHaveLength(width);
            if (series === 0) expect(actual.at(-1)![1]).toBeGreaterThan(plot.left + plot.width);
            else expect(actual[0]![0]).toBeLessThan(plot.left);
          });
          expect(x.reads()).toBeLessThan(100);
          expect(a.reads() + b.reads()).toBeLessThan(50);
          expect(barDriver.navigate(state, start * 2, "ArrowRight")).toBe((start + 1) * 2);
          const focus = barDriver.focusCoords!(state, (start + 1) * 2)!;
          expect(barDriver.createLookup!(state).hit(focus.x - band / 4, focus.y + 1)?.index).toBe(
            (start + 1) * 2,
          );
          expect(barDriver.readPoint(state, stop * 2 + 1)?.point.pointIndex).toBe(stop);
        },
      ),
      { numRuns: 20 },
    );
  });

  it("matches the full lollipop stem and dot scan and keeps source focus indices", () => {
    const x = tracked(column((i) => i)),
      a = tracked(column((i) => 3 + (i % 4))),
      b = tracked(column((i) => 7 + (i % 4))),
      xDomain = [4_123, 4_133] as const,
      state = prepare(lollipopDriver, {
        x: x.values,
        series: [
          { values: a.values, color: ink[0] },
          { values: b.values, color: ink[1] },
        ],
        xDomain,
        yDomain: [0, 12],
      });
    for (const data of [x, a, b]) data.reset();
    const svg = render(lollipopDriver, state);
    const plot = lollipopDriver.geometry!(state)!.plot,
      spacing = plot.width / (xDomain[1] - xDomain[0]),
      base = plot.top + plot.height,
      slot = 0.7 * spacing,
      radius = round2(Math.max(2, Math.min(6, slot / 6)));
    for (let series = 0; series < 2; series++) {
      const group = svg.find((node) => node.getAttribute("data-series") === String(series))!;
      const dots: string[][] = [];
      let stems = "";
      for (let i = 0; i < n; i++) {
        if (i < xDomain[0] || i > xDomain[1]) continue;
        const x = round2(
            plot.left + (i - xDomain[0]) * spacing + ((series === 0 ? -1 : 1) * slot) / 4,
          ),
          y = round2(base - (plot.height * ((series ? 7 : 3) + (i % 4))) / 12);
        dots.push([String(series * n + i), String(x), String(y), String(radius), ink[series]!]);
        stems += `M${x},${round2(base)}V${y}`;
      }
      expect(pathOf(group, "axylo-stem")).toBe(stems);
      expect(
        byClass(group, "axylo-point").map((node) =>
          ["data-index", "cx", "cy", "r", "fill"].map((attr) => node.getAttribute(attr)),
        ),
      ).toEqual(dots);
    }
    expect(x.reads()).toBeLessThan(70);
    expect(a.reads() + b.reads()).toBe(22);
    const hit = n + xDomain[0] + 1;
    const focus = lollipopDriver.focusCoords!(state, hit)!;
    expect(lollipopDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(hit);
    expect(lollipopDriver.navigate(state, hit, "ArrowRight")).toBe(hit + 1);
    expect(lollipopDriver.keyOf!(state, hit)).toBe(xDomain[0] + 1);
    expect(lollipopDriver.focusCoords!(state, xDomain[0] - 1)).toBeNull();
  });

  it("allocates lollipop geometry for the visible rows even when the input has a million rows", () => {
    const length = 1_000_000,
      first = 400_000,
      last = first + 699,
      x = Float64Array.from({ length }, (_, i) => i),
      a = new Float64Array(length).fill(2),
      b = new Float64Array(length).fill(3);
    b[first] = NaN;
    b[last] = 9;
    const state = prepare(lollipopDriver, {
      x,
      series: [{ values: a }, { values: b }],
      xDomain: [first, last],
      yDomain: [0, 10],
    });
    // Two centres and four box edges per visible point, across both series.
    expect(state.cx.byteLength + state.cy.byteLength + state.bounds.byteLength).toBe(700 * 2 * 6 * 8);
    const svg = makeSvg();
    for (const width of [640, 750]) {
      render(lollipopDriver, state, svg, { ...env, width });
      const lastIndex = length + last,
        focus = lollipopDriver.focusCoords!(state, lastIndex)!;
      expect(lollipopDriver.createLookup!(state).hit(focus.x, focus.y)).toEqual({
        index: lastIndex,
        distance: 0,
      });
      expect(lollipopDriver.focusCoords!(state, length + first)).toBeNull();
      expect(lollipopDriver.focusCoords!(state, lastIndex + 1)).toBeNull();
    }
    expect(lollipopDriver.readPoint(state, 0)?.point.value).toBe(2);
    expect(lollipopDriver.table(state, 0, 1).total).toBe(length);
  });

  it("keeps the closest box and original indices for any clipped, dodged lollipop series", () => {
    const value = fc.option(fc.integer({ min: -12, max: 12 }), { nil: NaN });
    fc.assert(
      fc.property(
        fc.array(fc.tuple(value, value), { minLength: 4, maxLength: 16 }),
        fc.boolean(),
        fc.integer({ min: 0, max: 100 }),
        fc.integer({ min: 0, max: 100 }),
        (rows, horizontal, u, v) => {
          const length = rows.length,
            x = Float64Array.from(rows, (_, i) => i),
            state = prepare(lollipopDriver, {
              x,
              series: [0, 1].map((k) => ({ values: rows.map((row) => row[k]!) })),
              xDomain: [0.5, length - 1.5],
              yDomain: [-8, 8],
              orientation: horizontal ? "horizontal" : "vertical",
            });
          render(lollipopDriver, state);
          const plot = lollipopDriver.geometry!(state)!.plot,
            extent = horizontal ? plot.height : plot.width,
            slot = (0.7 * extent) / (length - 2),
            radius = Math.max(2, Math.min(6, slot / 6)),
            start = horizontal ? plot.left : plot.top + plot.height,
            scale = horizontal ? plot.width : -plot.height,
            base = start + scale / 2,
            along = (horizontal ? plot.top : plot.left) + (u * extent) / 100,
            across = start + (v * scale) / 100;
          let selected = -1,
            distance = 8;
          for (let k = 0; k < 2; k++) {
            for (let i = 0; i < length; i++) {
              const y = rows[i]![k]!,
                index = k * length + i,
                focus = lollipopDriver.focusCoords!(state, index);
              if (!Number.isFinite(y) || i === 0 || i === length - 1) {
                expect(focus).toBeNull();
                continue;
              }
              const centre =
                  (horizontal ? plot.top : plot.left) + ((i - 0.5) / (length - 2)) * extent +
                  (k ? slot / 4 : -slot / 4),
                tip = start + ((Math.min(8, Math.max(-8, y)) + 8) * scale) / 16;
              expect(focus).toEqual({ x: horizontal ? tip : centre, y: horizontal ? centre : tip, r: 5 });
              const da = Math.max(0, centre - radius - along, along - (centre + radius)),
                db = Math.max(0, Math.min(base, tip) - radius - across, across - (Math.max(base, tip) + radius)),
                d = Math.sqrt(da * da + db * db);
              if (d <= distance) {
                distance = d;
                selected = index;
              }
            }
          }
          expect(
            lollipopDriver.createLookup!(state).hit(horizontal ? across : along, horizontal ? along : across),
          ).toEqual(selected < 0 ? null : { index: selected, distance });
        },
      ),
      { numRuns: 1000 },
    );
  });
});

interface Candle {
  x: number;
  left: number;
  width: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

// 48 px left and 12 px right margins leave a 10 px plot.
const DENSE_WIDTH = 70;

function candleReference(
  data: {
    x: Float64Array;
    open: Float64Array;
    close: Float64Array;
    high: Float64Array;
    low: Float64Array;
    volume: Float64Array;
  },
  plot: PlotRect,
  pane: number,
  domain: readonly [number, number],
  dense: boolean,
) {
  const byPixel = new Map<number, Candle>(),
    candles: Candle[] = [],
    visible = data.x.filter((x) => x >= domain[0] && x <= domain[1]).length,
    body = Math.max(1, (0.7 * plot.width) / Math.max(1, visible)),
    right = plot.left + plot.width;
  for (let i = 0; i < data.x.length; i++) {
    const x = data.x[i]!,
      open = data.open[i]!,
      close = data.close[i]!,
      high = data.high[i]!,
      low = data.low[i]!,
      volume = data.volume[i]!;
    if (!Number.isFinite(x) || !Number.isFinite(high) || high < Math.max(open, close)) continue;
    const dx = ((x - domain[0]) / (domain[1] - domain[0])) * plot.width;
    if (dense) {
      if (x < domain[0] || x > domain[1]) continue;
      const pixel = Math.min(Math.ceil(plot.width) - 1, Math.floor(dx));
      const prev = byPixel.get(pixel);
      if (prev) {
        prev.close = close;
        prev.high = Math.max(prev.high, high);
        prev.low = Math.min(prev.low, low);
        if (volume >= 0) prev.volume = Math.max(prev.volume, 0) + volume;
      } else {
        const left = plot.left + pixel;
        byPixel.set(pixel, { x: left + 0.5, left, width: 1, open, high, low, close, volume });
      }
    } else {
      const center = plot.left + dx,
        left = center - body / 2;
      if (left + body <= plot.left || left >= right) continue;
      candles.push({ x: center, left, width: body, open, high, low, close, volume });
    }
  }
  if (dense) candles.push(...byPixel.values());
  const largest = candles.reduce((max, candle) => Math.max(max, candle.volume), 0);
  const y = (v: number) => plot.top + plot.height * (1 - v / 20);
  const base = plot.top + plot.height + 4 + pane;
  const result = {
    wick: "",
    "candle-up": "",
    "candle-down": "",
    "volume-up": "",
    "volume-down": "",
  };
  for (const candle of candles) {
    const { x, left, width, open, high, low, close, volume } = candle;
    const top = y(Math.max(open, close)),
      height = Math.max(1, y(Math.min(open, close)) - top);
    const sign = close >= open ? "up" : "down";
    result.wick += `M${round2(x)},${round2(y(high))}V${round2(y(low))}`;
    result[`candle-${sign}`] += rectangle(round2(left), round2(top), round2(width), round2(height));
    if (volume < 0 || !largest) continue;
    const entering = x < plot.left || x > right,
      lo = entering ? Math.max(plot.left, left) : left,
      w = entering ? Math.min(right, left + width) - lo : width;
    result[`volume-${sign}`] +=
      `M${round2(lo)},${round2(base - (volume / largest) * pane)}h${round2(w)}V${base}h${-round2(w)}Z`;
  }
  return result;
}

it.each([true, false])("matches full-scan OHLC and volume at both edges (dense=%s)", (dense) => {
  const start = 6_000,
    stop = 6_012;
  const domain = dense ? ([start, stop] as const) : ([start + 0.0001, stop - 0.0001] as const);
  // Candle width follows the candles inside xDomain, so the dense case needs a plot
  // narrower than its 13 visible candles to reach the 1 px mode.
  const viewport = dense ? { ...env, width: DENSE_WIDTH } : { ...env, width: n + 200 };
  const columns = {
    x: column((i) =>
      i === n - 1 ? NaN : dense && i === start + 1 ? start : dense && i === stop - 1 ? stop : i,
    ),
    open: column((i) => 8 + (i % 2)),
    close: column((i) => 9 - (i % 2)),
    high: column((i) => (i === start + 3 ? NaN : 12 + (i % 3))),
    low: column((i) => 6 - (i % 3)),
    volume: column((i) => (i === start + 4 ? -1 : (i % 17) + 1)),
  };
  const x = tracked(columns.x),
    volume = tracked(columns.volume),
    high = tracked(columns.high);
  const state = prepare(candlestickDriver, {
    ...columns,
    x: x.values,
    volume: volume.values,
    high: high.values,
    xDomain: domain,
    yDomain: [0, 20],
    upColor: ink[0],
    downColor: ink[1],
  });
  for (const col of [x, volume, high]) col.reset();
  const svg = render(candlestickDriver, state, makeSvg(), viewport);
  const plot = candlestickDriver.geometry!(state)!.plot;
  const lookup = candlestickDriver.createLookup!(state);
  const leftHit = lookup.hit(plot.left, plot.top + 10)!;
  const rightHit = lookup.hit(plot.left + plot.width, plot.top + 10)!;
  expect(leftHit.index).toBe(start);
  expect(rightHit.index).toBe(dense ? stop - 1 : stop);
  expect(candlestickDriver.navigate(state, leftHit.index, "ArrowRight")).toBe(start + 1);
  expect(x.reads()).toBeLessThan(100);
  expect(volume.reads()).toBeLessThan(30);
  expect(high.reads()).toBeLessThan(15);
  const reference = candleReference(
    columns,
    plot,
    Math.round((viewport.height - 40) * 0.2),
    domain,
    dense,
  );
  for (const [name, path] of Object.entries(reference))
    expect(pathOf(svg, `axylo-${name}`)).toBe(path);
  const wicks = byClass(svg, "axylo-wick")[0]!;
  // Dense: 13 visible candles on a 10 px plot. The finite rows sit at x 6000, 6002, 6004..6010
  // and 6012, i.e. pixels 0, 1, 3, 4, 5, 5, 6, 7, 8, 9 (6006 and 6007 share pixel 5), so 9 wicks.
  expect(plot.width).toBe(dense ? 10 : plot.width);
  expect(moves(wicks)).toBe(dense ? 9 : 12);
  expect(byClass(svg, "axylo-candle-up")[0]?.getAttribute("fill")).toBe(ink[0]);
  expect(byClass(svg, "axylo-volume-down")[0]?.getAttribute("fill")).toBe(ink[1]);
});

const markClasses = ["axylo-point", "axylo-line", "axylo-stem", "axylo-bar", "axylo-connector"];
function compoundMarks(svg: FakeElement, count: number) {
  const marks = markClasses.flatMap((name) => byClass(svg, name));
  expect(marks).toHaveLength(count);
  expect(marks.every((mark) => mark.tagName === "path")).toBe(true);
}

describe("dense compound marks", () => {
  it("batches lollipop dots and stems by series and uses visible marks for the cutoff", () => {
    const x = Float64Array.from({ length: denseCount }, (_, i) => i);
    const a = Float64Array.from(x, () => 2),
      b = Float64Array.from(x, (_, i) => (i === denseCount - 1 ? 12 : 4));
    const state = prepare(lollipopDriver, {
      x,
      series: [
        { values: a, color: ink[0] },
        { values: b, color: ink[1] },
      ],
    });
    const svg = render(lollipopDriver, state);
    compoundMarks(svg, 4);
    for (let i = 0; i < 2; i++) {
      const group = svg.find((node) => node.getAttribute("data-series") === String(i))!;
      const points = byClass(group, "axylo-point")[0]!,
        stems = byClass(group, "axylo-stem")[0]!;
      expect(points.getAttribute("fill")).toBe(ink[i]);
      expect(stems.getAttribute("stroke")).toBe(ink[i]);
      expect(moves(points)).toBe(denseCount);
      expect(moves(stems)).toBe(denseCount);
      expect(group.children).toEqual([stems, points]);
    }
    const last = 2 * denseCount - 1,
      focus = lollipopDriver.focusCoords!(state, last)!;
    expect(lollipopDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(last);
    expect(lollipopDriver.navigate(state, last, "ArrowUp")).toBe(denseCount - 1);
    const narrow = prepare(lollipopDriver, { x, values: a, xDomain: [800, 1_299] });
    expect(
      byClass(render(lollipopDriver, narrow), "axylo-point").filter(
        (mark) => mark.tagName === "circle",
      ),
    ).toHaveLength(500);
  });

  it("keeps dumbbell endpoint paints, outlines, gaps and category hits", () => {
    const last = denseCount - 1;
    const start = Float64Array.from(categories, (_, i) => (i === 7 ? NaN : 4));
    const end = Float64Array.from(categories, (_, i) => (i === last ? 15 : 6));
    const state = prepare(dumbbellDriver, { categories, start, end });
    const svg = render(dumbbellDriver, state);
    compoundMarks(svg, 3);
    const [starts, ends] = byClass(svg, "axylo-point");
    expect(starts!.getAttribute("fill")).toContain("--axylo-series-1");
    expect(ends!.getAttribute("fill")).toContain("--axylo-series-2");
    expect(ends!.getAttribute("stroke")).toBe("currentColor");
    expect(ends!.getAttribute("stroke-width")).toBe("1");
    expect(moves(starts!)).toBe(last);
    expect(moves(ends!)).toBe(denseCount);
    const stems = byClass(svg, "axylo-stem")[0]!;
    expect(moves(stems)).toBe(last);
    expect(stems.parentNode?.parentNode?.getAttribute("data-series")).toBe("0");
    const focus = dumbbellDriver.focusCoords!(state, last)!;
    expect(dumbbellDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(last);
    expect(dumbbellDriver.navigate(state, last, "ArrowLeft")).toBe(last - 1);
    expect(dumbbellDriver.readPoint(state, 7)?.point.start).toBeNull();
  });

  it("batches slope series with matching paint and dashes without changing their hit indices", () => {
    const target = denseCount - 3;
    const series = categories.map((name, i) => ({
      name,
      color: ink[(i % 8) >> 2],
      values: Float64Array.of(10, i === 7 ? NaN : 14, i === target ? 99 : 20),
    }));
    const state = prepare(slopeDriver, { columns: ["A", "B", "C"], series });
    const svg = render(slopeDriver, state);
    compoundMarks(svg, 16);
    const seen: number[] = [];
    const dash = [null, "6 3", "2 2", "6 2 2 2"];
    for (const line of byClass(svg, "axylo-line")) {
      const indices = line.parentNode!.getAttribute("data-series")!.split(" ").map(Number);
      seen.push(...indices);
      const paint = series[indices[0]!]!.color,
        pattern = dash[indices[0]! % 4];
      expect(line.getAttribute("stroke")).toBe(paint);
      expect(line.getAttribute("stroke-dasharray")).toBe(pattern);
      expect(indices.every((i) => series[i]!.color === paint && dash[i % 4] === pattern)).toBe(
        true,
      );
      expect(moves(line)).toBe(indices.length + Number(indices.includes(7)));
      const points = byClass(line.parentNode!, "axylo-point")[0]!;
      expect(points.getAttribute("fill")).toBe(paint);
      expect(moves(points)).toBe(indices.length * 3 - Number(indices.includes(7)));
    }
    expect(seen.sort((a, b) => a - b)).toEqual(series.map((_, i) => i));
    const at = target * 3 + 2,
      focus = slopeDriver.focusCoords!(state, at)!;
    expect(slopeDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(at);
    expect(slopeDriver.navigate(state, at, "ArrowLeft")).toBe(at - 1);
    expect(slopeDriver.resolveKey!(state, "C", target)).toBe(at);
  });

  it("batches waterfall bars by paint across the full category domain", () => {
    const last = denseCount - 1;
    const steps: WaterfallStep[] = categories.map((label, i) =>
      i === 9
        ? { label, kind: "subtotal" }
        : {
            label,
            value: i === 7 ? NaN : i === last ? 2_000 : i % 2 ? -2 : 3,
            color: i === 36 ? ink[0] : undefined,
          },
    );
    const state = prepare(waterfallDriver, { steps, xDomain: [100, 110] });
    const svg = render(waterfallDriver, state);
    compoundMarks(svg, 5);
    const paths = byClass(svg, "axylo-bar");
    expect(paths.map((path) => path.getAttribute("fill"))).toEqual([
      expect.stringContaining("--axylo-series-1"),
      expect.stringContaining("--axylo-series-2"),
      expect.stringContaining("--axylo-series-3"),
      ink[0],
    ]);
    expect(paths.reduce((count, path) => count + moves(path), 0)).toBe(last);
    expect(moves(paths[3]!)).toBe(1);
    expect(paths.every((path) => path.parentNode?.getAttribute("data-series") === "0")).toBe(true);
    expect(moves(byClass(svg, "axylo-connector")[0]!)).toBe(last);
    expect(waterfallDriver.geometry!(state)!.xDomain).toEqual([-0.5, denseCount - 0.5]);
    const focus = waterfallDriver.focusCoords!(state, last)!;
    expect(waterfallDriver.createLookup!(state).hit(focus.x, focus.y)?.index).toBe(last);
    expect(waterfallDriver.navigate(state, last, "ArrowLeft")).toBe(last - 1);
    expect(waterfallDriver.readPoint(state, last)?.point.label).toBe(categories[last]);
    expect(waterfallDriver.focusCoords!(state, 7)).toBeNull();
  });
});
