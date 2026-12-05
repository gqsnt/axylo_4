import fc from "fast-check";
import { expect, it } from "vitest";
import { renderXTicks } from "../src/charts/cartesian-core";
import { line } from "../src/charts/line";
import { AXYLO_CSS } from "../src/theme/css";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class ChartElement extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
}

class ChartDocument extends FakeDocument {
  override createElement(tag: string) {
    return new ChartElement(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new ChartElement(this, tag, ns);
  }
}

const timestamp = (minute: number) => `2026-12-05 12:${String(minute).padStart(2, "0")}`;

it("keeps the first timestamp, separates narrow-card X labels, and shows every point in the table", async () => {
  const root = new ChartDocument().createElement("div");
  const minutes = [0, 1, 25, 26, 40, 52];
  const chart = line(
    root as unknown as HTMLElement,
    {
      data: { x: minutes, series: [{ name: "Value", values: minutes }] },
      xAxis: { ticks: () => minutes, format: timestamp },
    },
    { size: { width: 320, height: 180 } },
  );
  try {
    await chart.ready;
    const ticks = root.find((el) => el.getAttribute("class") === "axylo-axis axylo-x")!.children;
    // At 5 px per minute, 12:25 leaves just 5 px after the first label, while 12:26 fits.
    expect(ticks.map((tick) => tick.textContent)).toEqual([timestamp(0), timestamp(26)]);
    let lastRight = 0;
    for (const tick of ticks) {
      expect(tick.tagName).toBe("text");
      const center = Number(tick.getAttribute("x"));
      const halfWidth = tick.textContent.length * 3.5;
      expect(center - halfWidth).toBeGreaterThanOrEqual(lastRight);
      expect(center + halfWidth).toBeLessThanOrEqual(320);
      lastRight = center + halfWidth + 6;
    }

    chart.openTable();
    const rows = root.find((el) => el.tagName === "tbody")!.children;
    expect(rows.map((row) => row.children.map((cell) => cell.textContent))).toEqual(
      minutes.map((minute) => [timestamp(minute), String(minute)]),
    );
  } finally {
    chart.destroy();
  }
});

it("keeps timestamps at their screen positions as pans pin and release the first label", () => {
  const plot = { left: 48, top: 12, width: 260, height: 140 };
  const x = { ticks: [0, 32], format: timestamp };
  fc.assert(
    fc.property(fc.array(fc.integer({ min: -8, max: 0 }), { maxLength: 12 }), (offsets) => {
      const axis = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "g");
      for (const lo of [-3, -2, 0, -2, ...offsets]) {
        renderXTicks(axis as unknown as Element, { plot, x, xDomain: [lo, lo + 64], dpr: 1 });
        const translate = axis.getAttribute("transform");
        const dx = translate === null ? 0 : Number(/^translate\(([^,]+),0\)$/.exec(translate)?.[1]);
        expect(axis.children.map((tick) => Number(tick.getAttribute("x")) + dx)).toEqual(
          x.ticks.map((t) => Math.max(56, plot.left + ((t - lo) / 64) * plot.width)),
        );
      }
    }),
  );
});

it("lets authors set the axis font size with a 12px fallback", () => {
  expect(AXYLO_CSS).toMatch(/\.axylo-axis\s*\{[^}]*font-size: var\(--axylo-axis-size, 12px\)/);
});
