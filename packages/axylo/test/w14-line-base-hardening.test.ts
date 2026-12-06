import fc from "fast-check";
import { expect, it } from "vitest";
import { line } from "../src/charts/line-base";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
}
class Doc extends FakeDocument {
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Node(this, name, ns);
  }
}

const size = { width: 300, height: 200 };
const frame = () => new Promise((done) => setTimeout(done, 40));
function data(n: number, seriesCount: number) {
  return {
    data: {
      x: Float64Array.from({ length: n }, (_, i) => i),
      series: Array.from({ length: seriesCount }, (_, s) => ({
        name: `S${s}`,
        values: Float64Array.from({ length: n }, (_, i) => s * 1000 + i),
      })),
    },
  };
}
async function mount(n: number, seriesCount: number) {
  const doc = new Doc();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = line(host as unknown as HTMLElement, data(n, seriesCount), { size });
  await chart.ready;
  return chart;
}

// Spec 3.4: keyboard focus names a (series, point); an update must not move it to another series.
it("keeps keyboard focus on its series when update() shrinks the point count", async () => {
  const chart = await mount(10, 2);
  try {
    chart.focus(7);
    expect(chart.readout()?.point).toMatchObject({ seriesName: "S0", pointIndex: 7 });
    chart.update(data(5, 2));
    await frame();
    // Series S0 survives; its rank 7 no longer exists, so the nearest rank (the last, 4) is kept.
    expect(chart.readout()?.point).toMatchObject({ seriesName: "S0", pointIndex: 4, y: 4 });
  } finally {
    chart.destroy();
  }
});

it("for any focused point and any resize of the data, focus stays on the same or last series and the nearest rank", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: 1, max: 12 }),
      fc.integer({ min: 1, max: 4 }),
      fc.nat(),
      async (n, seriesCount, nextN, nextSeries, pick) => {
        const chart = await mount(n, seriesCount);
        try {
          const series = pick % seriesCount,
            rank = Math.floor(pick / seriesCount) % n;
          chart.focus(series * n + rank);
          chart.update(data(nextN, nextSeries));
          await new Promise((done) => setTimeout(done, 20));
          const expectedSeries = Math.min(series, nextSeries - 1),
            expectedRank = Math.min(rank, nextN - 1);
          expect(chart.readout()?.point).toMatchObject({
            seriesName: `S${expectedSeries}`,
            pointIndex: expectedRank,
            y: expectedSeries * 1000 + expectedRank,
          });
        } finally {
          chart.destroy();
        }
      },
    ),
    { numRuns: 40 },
  );
});
