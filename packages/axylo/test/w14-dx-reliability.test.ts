// A reading index names one datum. `chart.focus(index)` is public, so callers reach it with computed values
// such as `focus(n / 2)`; an index that names no datum has no reading and therefore no focus mark either.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { area, bar } from "../src/index.js";
import { internalsOf } from "../src/shell/runtime.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

class ChartElement extends FakeElement {
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth(): number {
    return 800;
  }
  override get clientHeight(): number {
    return 500;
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

// Three categories by two series: reading indices 0..5, series-interleaved (index = category * 2 + series).
const CATEGORIES = ["Q1", "Q2", "Q3"];
const SERIES = [
  { name: "North", values: [4, 7, 5] },
  { name: "South", values: [2, 3, 6] },
];
const COUNT = CATEGORIES.length * SERIES.length;
const CASES = [
  {
    kind: "bar",
    mount: (host: HTMLElement) =>
      bar(host, { label: "Bar", data: { categories: CATEGORIES, series: SERIES } }),
  },
  {
    kind: "area",
    mount: (host: HTMLElement) =>
      area(host, { label: "Area", data: { x: [1, 2, 3], series: SERIES } }),
  },
] as const;

const frame = () => new Promise((done) => setTimeout(done, 40));

for (const c of CASES)
  describe(`${c.kind}: a reading index that names no datum`, () => {
    const mounted = async () => {
      const doc = new ChartDocument();
      const host = doc.createElement("div");
      doc.body.append(host);
      const chart = c.mount(host as unknown as HTMLElement);
      await chart.ready;
      const inner = internalsOf(chart)!;
      const coords = (index: number) => inner.driver.focusCoords!(inner.state(), index);
      return { chart, inner, coords };
    };

    it("places every real datum and nothing else", async () => {
      const { chart, inner, coords } = await mounted();
      for (let i = 0; i < COUNT; i++) {
        expect(inner.readPoint(i), `reading ${i}`).not.toBeNull();
        expect(coords(i), `focus coordinates ${i}`).not.toBeNull();
      }
      for (const index of [1.5, 0.5, COUNT - 0.5, -1, COUNT, NaN, Infinity, -Infinity]) {
        expect(inner.readPoint(index), `reading ${index}`).toBeNull();
        expect(() => coords(index), `focus coordinates ${index}`).not.toThrow();
        expect(coords(index), `focus coordinates ${index}`).toBeNull();
      }
      chart.destroy();
    });

    it("never marks an index it cannot read (any number)", async () => {
      const { chart, inner, coords } = await mounted();
      fc.assert(
        fc.property(
          fc.oneof(
            fc.double(),
            fc.integer({ min: -3, max: COUNT + 3 }),
            fc.double({ min: 0, max: COUNT, noNaN: true }),
          ),
          (index) => {
            const at = coords(index);
            if (inner.readPoint(index) === null) expect(at).toBeNull();
            else expect(Number.isFinite(at!.x + at!.y)).toBe(true);
          },
        ),
      );
      chart.destroy();
    });

    it("chart.focus(1.5) leaves the chart rendering: no frame throws and later updates still paint", async () => {
      const { chart } = await mounted();
      const thrown: unknown[] = [];
      const onError = (error: unknown) => thrown.push(error);
      process.on("uncaughtException", onError);
      try {
        let renders = 0;
        chart.on("render", () => renders++);
        chart.focus(1.5);
        await frame();
        expect(chart.readout()).toBeNull();
        // The focus repaint is a frame like any other: it must reach its 'render' event.
        expect(renders).toBe(1);
        chart.focus(1);
        await frame();
        expect(chart.readout()?.index).toBe(1);
        expect(renders).toBe(2);
        expect(thrown.map((e) => (e as Error).message)).toEqual([]);
      } finally {
        process.off("uncaughtException", onError);
        chart.destroy();
      }
    });
  });
