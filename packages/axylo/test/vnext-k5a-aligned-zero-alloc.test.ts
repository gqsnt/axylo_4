import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { areaDriver, themeRiver } from "../src/charts/area";
import { barDriver } from "../src/charts/bar";
import { align } from "../src/charts/aligned-core";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { mount } from "../src/shell/index";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Capture the preset's options, then exercise the real driver and SVG frame in Node.
vi.mock("../src/shell/index.js", () => ({ mount: vi.fn() }));

class SvgElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName(): string {
    return this.tagName;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class SvgDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): SvgElement {
    return new SvgElement(this, tag, ns);
  }
}

const env: RenderEnv = {
  width: 160,
  height: 140,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const sink = () => {
  const notes: Diagnostic[] = [];
  return { notes, report: (d: Diagnostic) => void notes.push(d) };
};
function prepare<O, S, P>(
  driver: ChartDriver<O, S, P>,
  options: NoInfer<O>,
  diagnostics = sink(),
): S {
  const result = driver.prepare(options, diagnostics);
  if (!result.ok) throw new Error(`${driver.kind} rejected fixture`);
  return result.state;
}
function paths<O, S, P>(driver: ChartDriver<O, S, P>, state: NoInfer<S>, size = env) {
  const svg = new SvgDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, size, svg as unknown as SVGSVGElement, 31);
  return svg
    .all((el) => el.getAttribute("class") === `axylo-${driver.kind}`)
    .map((el) => el.getAttribute("d"));
}

function floatAllocations(run: () => void): number[] {
  const bytes: number[] = [];
  vi.stubGlobal(
    "Float64Array",
    new Proxy(Float64Array, {
      construct(target, args) {
        const array = Reflect.construct(target, args) as Float64Array;
        bytes.push(array.byteLength);
        return array;
      },
    }),
  );
  try {
    run();
  } finally {
    vi.unstubAllGlobals();
  }
  return bytes;
}

it("allocates no Float64Array for unstacked preparation at 100,000 rows and borrows every column", () => {
  const x = Float64Array.from({ length: 100_000 }, (_, i) => i);
  const a = Float64Array.from(x, (i) => (i % 5) - 2);
  const b = Float64Array.from(x, (i) => 1 - (i % 3));
  const data = { x, series: [{ values: a }, { values: b }] };
  expect(
    floatAllocations(() => {
      for (const state of [prepare(areaDriver, { data }), prepare(barDriver, { data })]) {
        expect(state.x).toBe(x);
        expect(state.order).toBeNull();
        expect(state.yDomain).toEqual([-2, 2]);
        expect(state.bands.map((band) => band.start)).toEqual([null, null]);
        expect(state.bands[0]!.end).toBe(a);
        expect(state.bands[1]!.end).toBe(b);
        expect(state.ys[0]).toBe(a);
        expect(state.ys[1]).toBe(b);
        expect(state.positive).toBeUndefined();
        expect(state.negative).toBeUndefined();
        expect(state.incomplete).toBeUndefined();
      }
    }),
  ).toEqual([]);
});

it("draws unstacked area from zero, picks endpoints and reads the original sorted samples", () => {
  const x = Float64Array.of(3, 0, 4, 1, 2);
  const series = [{ name: "A", values: Float64Array.of(0, 4, 2, -4, NaN) }];
  const diagnostics = sink();
  const state = prepare(areaDriver, { data: { x, series }, yDomain: [-4, 4] }, diagnostics);

  expect(diagnostics.notes).toEqual([
    {
      code: "AX103",
      severity: "warning",
      field: "series[0].values",
      index: 4,
      count: 1,
      message: "Non-finite values are drawn as gaps.",
    },
  ]);
  // The plot is 100 by 100, with zero at y=62 and x ticks 25 pixels apart.
  expect(paths(areaDriver, state)).toEqual([
    "M48,12L73,112L73,62L48,62ZM123,62L148,37L148,62L123,62Z",
  ]);
  const lookup = areaDriver.createLookup!(state);
  expect(lookup.hit(48, 12)).toEqual({ index: 0, distance: 0 });
  expect(lookup.hit(48, 37)).toEqual({ index: 0, distance: 25 });
  expect(lookup.hit(73, 112)).toEqual({ index: 1, distance: 0 });
  expect(lookup.hit(98, 62)).toBeNull();
  expect(lookup.hit(123, 62)).toEqual({ index: 3, distance: 0 });
  expect(lookup.hit(148, 37)).toEqual({ index: 4, distance: 0 });
  expect(lookup.hit(47, 12)).toBeNull();
  for (const [index, y] of [4, -4, NaN, 0, 2].entries()) {
    expect(areaDriver.readPoint(state, index)).toEqual({
      index,
      point: { seriesIndex: 0, seriesName: "A", pointIndex: [1, 3, 4, 0, 2][index], x: index, y },
      text: `${index}: A: ${Number.isNaN(y) ? "No data" : y}`,
    });
  }
  expect(areaDriver.table(state, 0, 5)).toEqual({
    columns: ["X", "A"],
    rows: [
      ["0", "4"],
      ["1", "-4"],
      ["2", "No data"],
      ["3", "0"],
      ["4", "2"],
    ],
    total: 5,
    page: 0,
    pageSize: 5,
  });
});

const categories = ["One", "Two", "Three", "Four", "Five"];
const values = [4, -4, NaN, 0, 2];
it("draws exact positive, negative and zero bar rectangles and skips the missing value", () => {
  const state = prepare(barDriver, {
    categories,
    series: [{ name: "A", values }],
    yDomain: [-4, 4],
  });
  // Each category owns 100 pixels, of which the rectangle occupies the central 82.
  expect(paths(barDriver, state, { ...env, width: 560 })).toEqual([
    "M57,62V15.5Q57,12 60.5,12H135.5Q139,12 139,15.5V62ZM157,62V108.5Q157,112 160.5,112H235.5Q239,112 239,108.5V62ZM357,62h82v0h-82ZM457,62V40.5Q457,37 460.5,37H535.5Q539,37 539,40.5V62Z",
  ]);
  const lookup = barDriver.createLookup!(state);
  expect(lookup.hit(98, 37)).toEqual({ index: 0, distance: 0 });
  expect(lookup.hit(198, 87)).toEqual({ index: 1, distance: 0 });
  expect(lookup.hit(298, 62)).toBeNull();
  expect(lookup.hit(398, 62)).toEqual({ index: 3, distance: 0 });
  expect(lookup.hit(398, 61)).toEqual({ index: 3, distance: 1 });
  expect(lookup.hit(498, 37)).toEqual({ index: 4, distance: 0 });
  for (const [index, y] of values.entries()) {
    const category = categories[index];
    expect(barDriver.readPoint(state, index)).toEqual({
      index,
      point: { seriesIndex: 0, seriesName: "A", pointIndex: index, x: index, y, category },
      text: `${category}: A: ${Number.isNaN(y) ? "No data" : y}`,
    });
  }
  expect(barDriver.table(state, 0, 5)).toEqual({
    columns: ["Category", "A"],
    rows: [
      ["One", "4"],
      ["Two", "-4"],
      ["Three", "No data"],
      ["Four", "0"],
      ["Five", "2"],
    ],
    total: 5,
    page: 0,
    pageSize: 5,
  });
});

it("keeps the grouped horizontal offsets in both the drawing and the hit index", () => {
  const state = prepare(barDriver, {
    categories,
    orientation: "horizontal",
    yDomain: [-4, 4],
    series: [{ values }, { values: [NaN, 2, -2, NaN, NaN] }],
  });
  expect(paths(barDriver, state, { ...env, height: 540 })).toEqual([
    "M98,21H144.5Q148,21 148,24.5V58.5Q148,62 144.5,62H98ZM98,121H51.5Q48,121 48,124.5V158.5Q48,162 51.5,162H98ZM98,321h0v41h0ZM98,421H119.5Q123,421 123,424.5V458.5Q123,462 119.5,462H98Z",
    "M98,162H119.5Q123,162 123,165.5V199.5Q123,203 119.5,203H98ZM98,262H76.5Q73,262 73,265.5V299.5Q73,303 76.5,303H98Z",
  ]);
  const lookup = barDriver.createLookup!(state);
  expect(lookup.hit(123, 41.5)).toEqual({ index: 0, distance: 0 });
  expect(lookup.hit(73, 141.5)).toEqual({ index: 2, distance: 0 });
  expect(lookup.hit(123, 182.5)).toEqual({ index: 3, distance: 0 });
  expect(lookup.hit(73, 282.5)).toEqual({ index: 5, distance: 0 });
  expect(lookup.hit(98, 341.5)).toEqual({ index: 6, distance: 0 });
});

it("reuses dense horizontal envelope scratch and clears it between series", () => {
  const diagnostics = sink();
  const state = prepare(
    barDriver,
    {
      x: [0, 1, 2, 3, 4, 5, 6, 7],
      orientation: "horizontal",
      yDomain: [-4, 4],
      series: [
        { values: [4, 2, -4, NaN, 0, 2, -2, NaN] },
        { values: [NaN, NaN, NaN, NaN, -4, 0, NaN, NaN] },
      ],
    },
    diagnostics,
  );
  let geometry: ReturnType<typeof paths> = [];
  const allocations = floatAllocations(() => {
    geometry = paths(barDriver, state, { ...env, height: 42 });
  });
  // Two pixel rows with separate positive and negative extrema.
  expect(allocations).toEqual([32, 32]);
  expect(geometry).toEqual([
    "M98,12h50v1h-50ZM98,13h25v1h-25ZM48,12h50v1h-50ZM73,13h25v1h-25Z",
    "M98,13h0v1h0ZM48,13h50v1h-50Z",
  ]);
  expect(barDriver.createLookup!(state).hit(98, 13.875)).toBeNull();
  expect(diagnostics.notes.filter(({ code }) => code === "AX132")).toEqual([
    {
      code: "AX132",
      severity: "hint",
      message: "Bars share device columns. Each column shows the range of its bars.",
    },
  ]);
});

const signedData = {
  x: [2, 0, 1],
  series: [
    { name: "A", values: [1, 3, NaN] },
    { name: "B", values: [-1, -2, 8] },
    { name: "C", values: [-3, 5, 4] },
  ],
};
it("preserves diverging stack bounds, rendered geometry and incomplete readouts", () => {
  const yDomain = [-4, 12] as const;
  const area = prepare(areaDriver, { data: signedData, stacked: true, yDomain });
  const bar = prepare(barDriver, {
    data: signedData,
    mode: "stacked",
    xDomain: [-0.5, 3.5],
    yDomain,
  });
  for (const state of [area, bar]) {
    expect(
      state.bands.map(({ start, end }) => [start && Array.from(start), Array.from(end)]),
    ).toEqual([
      [
        [0, 0, 0],
        [1, 3, NaN],
      ],
      [
        [0, 0, 0],
        [-1, -2, 8],
      ],
      [
        [-1, 3, 8],
        [-4, 8, 12],
      ],
    ]);
    expect(state.positive).toEqual(Float64Array.of(1, 8, 12));
    expect(state.negative).toEqual(Float64Array.of(-4, -2, 0));
    expect(state.incomplete).toEqual(Uint8Array.of(0, 0, 1));
  }
  expect(paths(areaDriver, area, { ...env, height: 168 })).toEqual([
    "M48,84L48,108ZM148,100L148,108Z",
    "M48,124L48,108ZM98,44L98,108ZM148,116L148,108Z",
    "M48,44L98,12L98,44L48,84ZM148,140L148,116Z",
  ]);
  expect(paths(barDriver, bar, { ...env, width: 460, height: 168 })).toEqual([
    "M57,84h82v24h-82ZM257,108V103.5Q257,100 260.5,100H335.5Q339,100 339,103.5V108Z",
    "M57,108V120.5Q57,124 60.5,124H135.5Q139,124 139,120.5V108ZM157,44h82v64h-82ZM257,108h82v8h-82Z",
    "M57,84V47.5Q57,44 60.5,44H135.5Q139,44 139,47.5V84ZM157,44V15.5Q157,12 160.5,12H235.5Q239,12 239,15.5V44ZM257,116V136.5Q257,140 260.5,140H335.5Q339,140 339,136.5V116Z",
  ]);
  const expectedRows = [
    ["0", "3", "-2", "5", "Positive 8, negative -2"],
    ["1", "No data", "8", "4", "Total 12 (incomplete)"],
    ["2", "1", "-1", "-3", "Positive 1, negative -4"],
  ];
  expect(areaDriver.table(area, 0, 3).rows).toEqual(expectedRows);
  expect(barDriver.table(bar, 0, 3).rows).toEqual(expectedRows);
  const reading = {
    index: 3,
    point: {
      seriesIndex: 0,
      seriesName: "A",
      pointIndex: 2,
      x: 1,
      y: NaN,
      positiveTotal: 12,
      negativeTotal: 0,
      incomplete: true,
    },
    text: "1: A: No data, B: 8, C: 4; Total 12 (incomplete)",
  };
  expect(areaDriver.readPoint(area, 3)).toEqual(reading);
  expect(barDriver.readPoint(bar, 3)).toEqual(reading);
  expect(areaDriver.createLookup!(area).hit(98, 12)).toEqual({ index: 5, distance: 0 });
  expect(barDriver.createLookup!(bar).hit(198, 24)).toEqual({ index: 5, distance: 0 });
});

it("gives wiggle and ThemeRiver the same weighted baseline and unshifted totals", () => {
  const data = {
    x: [0, 1],
    series: [
      { name: "A", values: [2, 4] },
      { name: "B", values: [4, 4] },
    ],
  };
  const yDomain = [-2, 8] as const;
  const target = {} as HTMLElement;
  themeRiver(target, { data, yDomain, stacked: false, baseline: "zero" });
  expect(mount).toHaveBeenCalledWith(target, areaDriver, {
    options: { data, yDomain, stacked: true, baseline: "wiggle" },
  });
  const preset = vi.mocked(mount).mock.lastCall![2].options as Parameters<
    typeof areaDriver.prepare
  >[0];

  for (const options of [{ data, yDomain, baseline: "wiggle" } as const, preset]) {
    const state = prepare(areaDriver, options);
    // At x=1 both layers have weight 4. Their weighted slopes are 1 and 2, so the baseline drops 1.5.
    expect(
      state.bands.map(({ start, end }) => [start && Array.from(start), Array.from(end)]),
    ).toEqual([
      [
        [0, -1.5],
        [2, 2.5],
      ],
      [
        [2, 2.5],
        [6, 6.5],
      ],
    ]);
    expect(paths(areaDriver, state)).toEqual([
      "M48,72L148,67L148,107L48,92Z",
      "M48,32L148,27L148,67L48,72Z",
    ]);
    expect(areaDriver.table(state, 0, 2).rows).toEqual([
      ["0", "2", "4", "Total 6"],
      ["1", "4", "4", "Total 8"],
    ]);
    expect(areaDriver.createLookup!(state).hit(148, 27)).toEqual({ index: 3, distance: 0 });
    expect(areaDriver.readPoint(state, 3)?.point).toEqual({
      seriesIndex: 1,
      seriesName: "B",
      pointIndex: 1,
      x: 1,
      y: 4,
      positiveTotal: 8,
      negativeTotal: 0,
      incomplete: false,
    });
  }
});

it("clamps stack overflow on both signs and rejects it in strict mode", () => {
  const max = Number.MAX_VALUE;
  const data = { x: [0, 1], series: [{ values: [max, -max] }, { values: [max, -max] }] };
  const diagnostics = sink();
  const area = prepare(areaDriver, { data, stacked: true }, diagnostics);
  const bar = prepare(barDriver, { data, mode: "stacked" }, diagnostics);
  for (const state of [area, bar]) {
    expect(state.yDomain).toEqual([-max, max]);
    expect(state.bands[1]!.start).toEqual(Float64Array.of(max, -max));
    expect(state.bands[1]!.end).toEqual(Float64Array.of(max, -max));
    expect(state.incomplete).toEqual(Uint8Array.of(0, 0));
  }
  expect(areaDriver.prepare({ data, stacked: true, strict: true }, diagnostics)).toEqual({
    ok: false,
  });
  expect(barDriver.prepare({ data, mode: "stacked", strict: true }, diagnostics)).toEqual({
    ok: false,
  });
  expect(diagnostics.notes).toHaveLength(4);
  for (const note of diagnostics.notes) {
    expect(note).toEqual({
      code: "AX103",
      severity: "warning",
      field: "series",
      count: 2,
      message:
        "Some stack coordinates exceeded the numeric range and were limited to the largest finite magnitude.",
    });
  }
});

it("conserves signed totals and tracks missing components for generated stacks", () => {
  fc.assert(
    fc.property(
      fc.array(fc.oneof(fc.integer({ min: -100, max: 100 }), fc.constant(NaN)), {
        minLength: 1,
        maxLength: 8,
      }),
      (values) => {
        const series = values.map((value) => ({ values: Float64Array.of(value) }));
        const state = align({}, sink(), [0], undefined, series, true)!;
        let positive = 0;
        let negative = 0;
        let incomplete = false;
        for (const [i, value] of values.entries()) {
          const { start, end } = state.bands[i]!;
          expect(start).toBeInstanceOf(Float64Array);
          if (Number.isNaN(value)) {
            incomplete = true;
            expect(end[0]).toBeNaN();
          } else if (value < 0) {
            expect(start![0]).toBe(negative);
            negative += value;
            expect(end[0]).toBe(negative);
          } else {
            expect(start![0]).toBe(positive);
            positive += value;
            expect(end[0]).toBe(positive);
          }
        }
        expect(state.positive![0]).toBe(positive);
        expect(state.negative![0]).toBe(negative);
        expect(state.incomplete![0]).toBe(Number(incomplete));
        expect(state.yDomain[0]).toBeLessThanOrEqual(negative);
        expect(state.yDomain[1]).toBeGreaterThanOrEqual(positive);
      },
    ),
    { seed: 505, numRuns: 1000 },
  );
});
