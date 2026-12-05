// Spec F6: ticks may be compact; readouts keep the full decimal. Measurements in SI base units (a 5e-9 m
// feature, a 3e-30 C·m dipole, a 2e30 kg star) used to print their ticks as the whole decimal expansion,
// which the gutter cut through the middle, so axes for 1e-30 and 1e-97 carried the very same labels.
// A tick now keeps the exponent.
import { describe, expect, it } from "vitest";
import type { ChartDriver } from "axylo/shell";
import {
  barDriver,
  bubbleDriver,
  candlestickDriver,
  cartesianDriver,
  dumbbellDriver,
  histogramDriver,
  lollipopDriver,
  scatterDriver,
  slopeDriver,
  waterfallDriver,
} from "axylo";
import { renderToString } from "../src/index.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDriver = ChartDriver<any, any, any, never>;
const FIVE = ["a", "b", "c", "d", "e"];
const scaled = (k: number): number[] => [1, 3, 2, 5, 4].map((v) => v * k);

const CASES: readonly (readonly [string, AnyDriver, (k: number) => unknown])[] = [
  [
    "bar",
    barDriver,
    (k) => ({ label: "L", categories: FIVE, series: [{ name: "s", values: scaled(k) }] }),
  ],
  [
    "scatter",
    scatterDriver,
    (k) => ({ label: "L", series: [{ name: "s", x: scaled(k), y: scaled(k) }] }),
  ],
  [
    "bubble",
    bubbleDriver,
    (k) => ({ label: "L", series: [{ name: "s", x: scaled(k), y: scaled(k), size: scaled(k) }] }),
  ],
  ["histogram", histogramDriver, (k) => ({ label: "L", values: scaled(k) })],
  ["waterfall", waterfallDriver, (k) => ({ label: "L", categories: FIVE, values: scaled(k) })],
  ["lollipop", lollipopDriver, (k) => ({ label: "L", categories: FIVE, values: scaled(k) })],
  [
    "dumbbell",
    dumbbellDriver,
    (k) => ({ label: "L", categories: ["N", "S"], start: [k, 2 * k], end: [3 * k, 5 * k] }),
  ],
  [
    "slope",
    slopeDriver,
    (k) => ({ label: "L", columns: ["2025", "2026"], series: [{ name: "N", values: [k, 3 * k] }] }),
  ],
  [
    "candlestick",
    candlestickDriver,
    (k) => ({
      label: "L",
      x: [1, 2],
      open: [k, 2 * k],
      high: [3 * k, 4 * k],
      low: [k / 2, k],
      close: [2 * k, 3 * k],
    }),
  ],
  [
    "cartesian line layer",
    cartesianDriver,
    (k) => ({
      label: "L",
      layers: [{ kind: "line", name: "T", x: [1, 2, 3, 4, 5], y: scaled(k) }],
    }),
  ],
];

const render = (driver: AnyDriver, options: unknown) =>
  renderToString(driver, options, { width: 640, height: 360, idPrefix: "t" });
/** Every tick: the chart's text nodes that are a number, with or without an exponent. */
const ticks = (svg: string): string[] =>
  [...svg.matchAll(/<text[^>]*>([^<]+)</g)]
    .map((m) => m[1]!)
    .filter((t) => /^[-−]?[\d.,]*\d(E-?\d+)?$/.test(t) || t.includes("…"));

describe("ticks of values a double spells with an exponent", () => {
  for (const [name, driver, options] of CASES) {
    const drawn = (k: number): string[] => ticks(render(driver, options(k)).svg);

    for (const k of [1e-30, 1e-97, 1e30]) {
      it(`${name}: every tick at a scale of ${k} is short and whole`, () => {
        const labels = drawn(k);
        expect(labels.length).toBeGreaterThan(1);
        // The longest honest tick here is six digits, a point, a sign and "E-97".
        for (const label of labels) {
          expect(label).not.toContain("…");
          expect(label.length).toBeLessThanOrEqual(12);
        }
        expect(labels.some((label) => label.endsWith(`E${Math.log10(k)}`))).toBe(true);
      });
    }

    it(`${name}: axes sixty-seven orders of magnitude apart do not read the same`, () => {
      expect(drawn(1e-30)).not.toEqual(drawn(1e-97));
    });

    it(`${name}: ordinary magnitudes keep their plain decimals`, () => {
      for (const k of [1e-3, 1, 1e6]) expect(drawn(k).join(" ")).not.toContain("E");
    });
  }

  it("readouts keep the full decimal (F6): only the ticks change", () => {
    const res = render(barDriver, {
      label: "L",
      categories: FIVE,
      series: [{ name: "s", values: scaled(1e-30) }],
    });
    expect(res.summary).toContain(`0.${"0".repeat(29)}5`);
  });
});
