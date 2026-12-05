import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bubble } from "../src/charts/bubble";
import { candlestick } from "../src/charts/candlestick";
import { dumbbell } from "../src/charts/dumbbell";
import { lollipop } from "../src/charts/lollipop";
import { scatter } from "../src/charts/scatter";
import { slope } from "../src/charts/slope";
import { waterfall } from "../src/charts/waterfall";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class ElementStub extends FakeElement {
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
  closest(tag: string) {
    for (let node: FakeElement | null = this; node; node = node.parentNode)
      if (node.tagName.toLowerCase() === tag) return node;
    return null;
  }
  override remove() {
    if (this.parentNode && this.namespaceURI)
      (this.ownerDocument as DocumentStub).removed.push(this);
    super.remove();
  }
}

class DocumentStub extends FakeDocument {
  private readonly frames: FrameRequestCallback[] = [];
  readonly removed: FakeElement[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(tag: string) {
    return new ElementStub(this, tag.toUpperCase());
  }
  override createElementNS(ns: string, tag: string) {
    return new ElementStub(this, tag, ns);
  }
  frame() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

const extra = { size: { width: 640, height: 320 }, features: [] as const };
const values = [1, 4, 2, 5];
const categories = ["A", "B", "C", "D"];
const cloud = (n: number) => ({
  x: values.slice(0, n),
  y: values.slice(0, n),
});
const clouds = (n: number) => ({ series: [cloud(n)] });
const bubbles = (n: number) => ({ series: [{ ...cloud(n), size: values.slice(0, n) }] });
const denseClouds = (n: number) => {
  const xy = new Float64Array(n).fill(1);
  return { series: [{ x: xy, y: xy, size: xy, color: "#123", opacity: 1 }] };
};
const candles = (n: number) => ({
  x: [0, 1, 2, 3].slice(0, n),
  open: [2, 2, 3, 5].slice(0, n),
  high: [4, 5, 6, 6].slice(0, n),
  low: [1, 1, 2, 1].slice(0, n),
  close: [3, 4, 5, 2].slice(0, n),
  volume: [1, 2, 3, 4].slice(0, n),
});
const steps = (n: number) => ({ categories: categories.slice(0, n), values: values.slice(0, n) });
const ends = (n: number) => ({
  categories: categories.slice(0, n),
  start: values.slice(0, n),
  end: [2, 5, 3, 6].slice(0, n),
});
const slopes = (n: number) => ({
  columns: categories.slice(0, n),
  series: [{ values: values.slice(0, n) }],
});

function setup() {
  const doc = new DocumentStub();
  const target = doc.createElement("div") as unknown as HTMLElement;
  return { doc, target };
}

const svgOf = (chart: object) => internalsOf(chart)!.svg as unknown as FakeElement;
const byClass = (root: FakeElement, name: string) =>
  root.all((node) => node.getAttribute("class")?.split(" ").includes(name) ?? false);

function expectSame(actual: readonly FakeElement[], expected: readonly FakeElement[]) {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((node, i) => expect(node).toBe(expected[i]));
}

function fixture<O>(
  mount: (
    target: HTMLElement,
    options: O,
    config: typeof extra,
  ) => {
    resize(w: number, h: number): void;
    update(options: O): void;
    ready: Promise<unknown>;
    destroy(): void;
  },
  options: (n: number) => O,
  mark: string,
  counts: readonly [number, number],
) {
  return async () => {
    const { doc, target } = setup();
    const chart = mount(target, options(4), extra);
    doc.frame();
    await chart.ready;
    const svg = svgOf(chart);
    const marks = () => byClass(svg, mark);
    const before = marks();
    expect(before).toHaveLength(counts[0]);
    doc.removed.length = 0;
    chart.resize(680, 320);
    doc.frame();
    expect(svg.getAttribute("viewBox")).toBe("0 0 680 320");
    expectSame(marks(), before);
    expect(
      doc.removed.some(
        (node) => before.includes(node) || before.some((mark) => node.contains(mark)),
      ),
    ).toBe(false);

    chart.update(options(2));
    doc.frame();
    expect(marks()).toHaveLength(counts[1]);
    const kept = marks();
    kept.forEach((node) => expect(before.includes(node)).toBe(true));
    before
      .filter((node) => !kept.includes(node))
      .forEach((node) => expect(svg.contains(node)).toBe(false));
    chart.destroy();
  };
}

describe("C14 Cartesian mark reuse", () => {
  it("keeps and trims bubble circles", fixture(bubble, bubbles, "axylo-point", [4, 2]));
  it("keeps and trims scatter circles", fixture(scatter, clouds, "axylo-point", [4, 2]));
  it("keeps and trims candle bodies", fixture(candlestick, candles, "axylo-candle-up", [1, 1]));
  it("keeps and trims waterfall bars", fixture(waterfall, steps, "axylo-bar", [4, 2]));
  it("keeps and trims lollipop dots", fixture(lollipop, steps, "axylo-point", [4, 2]));
  it("keeps and trims dumbbell endpoints", fixture(dumbbell, ends, "axylo-point", [8, 4]));
  it("keeps and trims slope dots", fixture(slope, slopes, "axylo-point", [4, 2]));

  it("clears hollow bubble paint when the same dense path becomes filled", async () => {
    const { doc, target } = setup();
    const solid = denseClouds(201);
    const hollow = { series: [{ ...solid.series[0]!, size: new Float64Array(201) }] };
    const chart = bubble(target, hollow, { ...extra, sink: { report() {} } });
    doc.frame();
    await chart.ready;
    const svg = svgOf(chart);
    const [path] = byClass(svg, "axylo-point");
    expect(path?.tagName).toBe("path");
    expect(path?.getAttribute("stroke-opacity")).toBe("1");
    expect(path?.getAttribute("fill-opacity")).toBeNull();
    chart.update(solid);
    doc.frame();
    expectSame(byClass(svg, "axylo-point"), [path!]);
    expect(path!.getAttribute("stroke-opacity")).toBeNull();
    expect(path!.getAttribute("fill-opacity")).toBe("1");
    chart.destroy();
  });

  it("keeps the candlestick volume layer and removes obsolete price and volume paths", async () => {
    const { doc, target } = setup();
    const chart = candlestick(target, candles(4), extra);
    doc.frame();
    await chart.ready;
    const svg = svgOf(chart);
    const [layer] = byClass(svg, "axylo-volume");
    const [rising] = byClass(svg, "axylo-volume-up");
    const [falling] = byClass(svg, "axylo-volume-down");
    const [down] = byClass(svg, "axylo-candle-down");
    expect(layer?.parentNode).toBe(svg);
    expect(rising?.parentNode).toBe(layer);
    expect(falling?.parentNode).toBe(layer);
    expect(down?.tagName).toBe("path");

    doc.removed.length = 0;
    chart.resize(680, 320);
    doc.frame();
    expectSame(byClass(svg, "axylo-volume"), [layer!]);
    expectSame(byClass(svg, "axylo-volume-up"), [rising!]);
    expectSame(byClass(svg, "axylo-volume-down"), [falling!]);
    const detachedOnResize = doc.removed.includes(layer!);

    chart.update(candles(2));
    doc.frame();
    expectSame(byClass(svg, "axylo-volume-up"), [rising!]);
    expect(falling!.parentNode).toBeNull();
    expect(down!.parentNode).toBeNull();
    expect(byClass(svg, "axylo-candle-down")).toHaveLength(0);
    expect(byClass(svg, "axylo-volume-down")).toHaveLength(0);
    chart.update({ ...candles(2), volume: undefined });
    doc.frame();
    expect(layer!.parentNode).toBeNull();
    chart.destroy();
    expect(detachedOnResize).toBe(false);
  });

  it.each([
    ["bubble", 201, (target: HTMLElement, n: number) => bubble(target, denseClouds(n), extra)],
    ["scatter", 2001, (target: HTMLElement, n: number) => scatter(target, denseClouds(n), extra)],
  ] as const)(
    "%s retains a dense path and replaces it with clean sparse circles",
    async (_name, firstDense, mount) => {
      await fc.assert(
        fc.asyncProperty(fc.integer({ min: 1, max: 10 }), async (n) => {
          const { doc, target } = setup();
          const chart = mount(target, firstDense);
          doc.frame();
          await chart.ready;
          const svg = svgOf(chart);
          const marks = () => byClass(svg, "axylo-point");
          const before = marks();
          expect(before.map((node) => node.tagName)).toEqual(["path"]);
          chart.resize(680, 320);
          doc.frame();
          expectSame(marks(), before);
          // Both public options accept the same coordinates.
          chart.update(denseClouds(n));
          doc.frame();
          expect(before[0]!.parentNode).toBeNull();
          expect(marks()).toHaveLength(n);
          for (const node of marks()) {
            expect(node.tagName).toBe("circle");
            expect(node.getAttribute("d")).toBeNull();
          }
          chart.update(denseClouds(firstDense));
          doc.frame();
          expect(marks().map((node) => node.tagName)).toEqual(["path"]);
          expect(marks()[0]!.getAttribute("data-index")).toBeNull();
          expect(marks()[0]!.getAttribute("cx")).toBeNull();
          chart.destroy();
        }),
        { numRuns: 8 },
      );
    },
  );
});
