import { expect, it, vi } from "vitest";
import { visitLane } from "../src/charts/column-reduce.js";
import { horizonDriver } from "../src/charts/horizon.js";
import { ridgelineDriver } from "../src/charts/ridgeline.js";
import type { ChartDriver, RenderEnv } from "../src/shell/contracts.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

class SvgElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
}
class SvgDocument extends FakeDocument {
  override createElementNS(ns: string, name: string) {
    return new SvgElement(this, name, ns);
  }
}

function renderDenseLane<S, P>(
  driver: ChartDriver<{ x: Float64Array; series: { values: Float64Array }[] }, S, P>,
  check: (svg: FakeElement) => void,
) {
  const count = 100_000;
  const x = Float64Array.from({ length: count }, (_, i) => i);
  const values = new Float64Array(count).fill(1);
  // Two isolated points and the start of the long positive run share the first display column.
  values[1] = values[3] = NaN;
  values[2] = -1;
  const prepared = driver.prepare({ x, series: [{ values }] }, { report() {} });
  if (!prepared.ok) throw new Error("dense lane was rejected");
  const svg = new SvgDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  let bytes = 0;
  vi.stubGlobal(
    "Float64Array",
    new Proxy(Float64Array, {
      construct(target, args) {
        const column = Reflect.construct(target, args) as Float64Array;
        bytes += column.byteLength;
        return column;
      },
    }),
  );
  try {
    for (const width of [640, 320]) {
      bytes = 0;
      const env: RenderEnv = {
        width,
        height: 240,
        locale: "en",
        theme: { values: {}, forcedColors: false },
      };
      driver.measureAndRender(
        prepared.state,
        env,
        svg as unknown as SVGSVGElement,
        width === 640 ? 31 : 2,
      );
      expect(bytes).toBeLessThan(values.byteLength);
      check(svg);
    }
  } finally {
    vi.unstubAllGlobals();
  }
}

it("draws both horizon signs across gaps without allocating a row-sized projection on render or resize", () => {
  renderDenseLane(horizonDriver, (svg) => {
    const paths = svg.all((e) => e.getAttribute("class") === "axylo-horizon-band");
    for (const polarity of ["positive", "negative"]) {
      const sign = paths.filter((p) => p.getAttribute("data-polarity") === polarity);
      expect(sign).toHaveLength(3);
      for (const path of sign)
        expect(path.getAttribute("d")?.match(/M/g)).toHaveLength(polarity === "positive" ? 2 : 1);
    }
  });
});

it("draws isolated ridge points and the finite run without allocating a row-sized projection on render or resize", () => {
  renderDenseLane(ridgelineDriver, (svg) => {
    const moves = (cls: string) =>
      svg
        .find((e) => e.getAttribute("class") === cls)
        ?.getAttribute("d")
        ?.match(/M/g);
    expect(moves("axylo-ridgeline-point")).toHaveLength(2);
    expect(moves("axylo-ridgeline-stroke")).toHaveLength(1);
  });
});

it("keeps the first projected extrema in rank order and one marker for each gap", () => {
  const count = 128;
  const x = Uint32Array.from({ length: count }, (_, i) => count - 1 - i);
  const values = Float64Array.from(x, (rank) => {
    if ((rank >= 29 && rank <= 31) || rank === 33) return Infinity;
    if (rank === 32) return -2;
    if (rank === 2 || rank === 65) return 8.1;
    if (rank === 3) return 8.9;
    if (rank === 4 || rank === 68) return 1.2;
    if (rank === 6) return 1.1;
    return 5;
  });
  const emitted: [number, number][] = [];
  visitLane(
    x,
    values,
    x,
    1,
    (v) => v / count,
    (v) => -Math.floor(v),
    (px, y) => emitted.push([px * count, y]),
  );
  // The display column changes at rank 64. Ranks 3 and 6 tie earlier projected extrema.
  expect(emitted).toEqual([
    [0, -5],
    [2, -8],
    [4, -1],
    [28, -5],
    [29, NaN],
    [32, 2],
    [33, NaN],
    [34, -5],
    [63, -5],
    [64, -5],
    [65, -8],
    [68, -1],
    [127, -5],
  ]);
});
