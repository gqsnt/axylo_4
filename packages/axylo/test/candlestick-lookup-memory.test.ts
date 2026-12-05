import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { candlestickDriver, type CandlestickOptions } from "../src/charts/candlestick";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL, DIRTY_SIZE, DIRTY_THEME } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const env: RenderEnv = {
  width: 120,
  height: 240,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class SvgElement extends FakeElement {
  get localName() {
    return this.tagName;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
}

class SvgDocument extends FakeDocument {
  override createElementNS(namespace: string, tag: string) {
    return new SvgElement(this, tag, namespace);
  }
}

function render(options: CandlestickOptions) {
  const result = candlestickDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Candlestick fixture rejected");
  const { state } = result;
  const svg = new SvgDocument().createElementNS(
    "http://www.w3.org/2000/svg",
    "svg",
  ) as unknown as SVGSVGElement;
  candlestickDriver.measureAndRender(state, env, svg, DIRTY_ALL);
  return { state, svg, plot: candlestickDriver.geometry!(state)!.plot };
}

it("allocates a bit per source row and a rank slot per omission on large candles", () => {
  const rows = 100_003;
  const x = Float64Array.from({ length: rows }, (_, i) => i);
  const open = new Float64Array(rows).fill(10);
  const high = new Float64Array(rows).fill(12);
  const low = new Float64Array(rows).fill(9);
  const missing = [7, 8, 9, 32_767, 32_768, rows - 2];
  for (const i of missing) high[i] = NaN;
  const allocated = { mask: 0, ranks: 0 };
  vi.stubGlobal(
    "Uint8Array",
    new Proxy(Uint8Array, {
      construct(target, args, newTarget) {
        const array = Reflect.construct(target, args, newTarget) as Uint8Array;
        if (typeof args[0] === "number") allocated.mask += array.byteLength;
        return array;
      },
    }),
  );
  vi.stubGlobal(
    "Uint32Array",
    new Proxy(Uint32Array, {
      construct(target, args, newTarget) {
        const array = Reflect.construct(target, args, newTarget) as Uint32Array;
        if (typeof args[0] === "number") allocated.ranks += array.byteLength;
        return array;
      },
    }),
  );
  try {
    const end = 131_072;
    const { state, svg, plot } = render({ x, open, high, low, close: open, xDomain: [0, end] });
    const lookup = candlestickDriver.createLookup!(state);
    const px = (value: number) => plot.left + (value / end) * plot.width;
    expect(lookup.hit(px(8), plot.top + 10)?.index).toBe(6);
    expect(lookup.hit(px(32_768), plot.top + 10)?.index).toBe(32_769);
    expect(lookup.hit(px(rows - 1), plot.top + 10)?.index).toBe(rows - 1);
    candlestickDriver.measureAndRender(state, env, svg, DIRTY_THEME);
    expect(candlestickDriver.createLookup!(state).hit(px(8), plot.top + 10)?.index).toBe(6);
    expect(allocated.mask).toBeLessThanOrEqual(Math.ceil(rows / 8));
    const rankBytes = missing.length * Uint32Array.BYTES_PER_ELEMENT;
    expect(allocated.ranks).toBeLessThanOrEqual(rankBytes);

    candlestickDriver.measureAndRender(state, { ...env, width: 240 }, svg, DIRTY_SIZE);
    const resized = candlestickDriver.geometry!(state)!.plot;
    const atGap = resized.left + (8 / end) * resized.width;
    const hit = candlestickDriver.createLookup!(state).hit(atGap, resized.top + 10);
    expect(hit).toEqual({ index: 6, distance: (2 / end) * resized.width });
    expect(allocated.ranks).toBeLessThanOrEqual(2 * rankBytes);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("matches nearest x over drawable ranks for shuffled candles with gaps and ties", () => {
  const sample = fc.record({
    x: fc.oneof(fc.integer({ min: -8, max: 24 }), fc.constant(NaN)),
    badPrice: fc.boolean(),
  });
  fc.assert(
    fc.property(
      fc.array(sample, { minLength: 65, maxLength: 78 }),
      fc.integer({ min: -4, max: 20 }),
      (rows, start) => {
        const domain = [start, start + 4] as const;
        const n = rows.length;
        const open = new Float64Array(n).fill(10);
        const { state, plot } = render({
          x: Float64Array.from(rows, (row) => row.x),
          open,
          high: Float64Array.from(rows, (row) => (row.badPrice ? 9 : 12)),
          low: new Float64Array(n).fill(8),
          close: open,
          xDomain: domain,
        });
        const ranked = rows
          .map((row, source) => ({ ...row, source }))
          .filter((row) => Number.isFinite(row.x))
          .sort((a, b) => a.x - b.x || a.source - b.source)
          .map((row, rank) => ({ ...row, rank }));
        // C47: body width and dense/sparse mode count every finite candle inside xDomain (bad
        // prices included, since they still occupy a slot), not the whole series.
        const inView = Math.max(
          1,
          ranked.filter((row) => row.x >= domain[0] && row.x <= domain[1]).length,
        );
        const dense = inView > plot.width;
        const body = Math.max(1, (plot.width / inView) * 0.7);
        const centreOf = (x: number) => plot.left + ((x - domain[0]) / 4) * plot.width;
        // Dense bars only take centres inside the domain; a sparse body that crosses a plot edge
        // is still drawn, so its centre may sit up to half a body outside.
        const visible = ranked.filter(
          (row) =>
            !row.badPrice &&
            (dense
              ? row.x >= domain[0] && row.x <= domain[1]
              : centreOf(row.x) > plot.left - body / 2 &&
                centreOf(row.x) < plot.left + plot.width + body / 2),
        );
        const lookup = candlestickDriver.createLookup!(state);
        for (let p = 0; p <= 8; p++) {
          const px = plot.left + (p / 8) * plot.width;
          const target = domain[0] + ((px - plot.left) / plot.width) * 4;
          const actual = lookup.hit(px, plot.top + 10);
          if (!visible.length) {
            expect(actual).toBeNull();
            continue;
          }
          // Compare the two neighbouring visible ranks. Equal distances choose the earlier rank;
          // at an exact timestamp the first visible occurrence is the right neighbour.
          const right = visible.findIndex((row) => row.x >= target);
          const i = right < 0 ? visible.length - 1 : right;
          const current = visible[i]!;
          const before = visible[i - 1];
          const expected =
            before && target - before.x <= Math.abs(current.x - target) ? before : current;
          expect(actual?.index).toBe(expected.rank);
          expect(candlestickDriver.readPoint(state, expected.rank)?.point.index).toBe(
            expected.source,
          );
          const center = plot.left + ((expected.x - domain[0]) / 4) * plot.width;
          expect(actual?.distance).toBeCloseTo(Math.abs(center - px), 12);
        }
        expect(lookup.hit(plot.left - 1, plot.top + 10)).toBeNull();
      },
    ),
    { numRuns: 1_000 },
  );
});
