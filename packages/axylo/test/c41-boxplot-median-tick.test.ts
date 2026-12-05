import fc from "fast-check";
import { expect, it } from "vitest";
import { boxplot } from "../src/charts/boxplot.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const size = { width: 640, height: 320 };

class ChartElement extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName() {
    return this.namespaceURI ? this.tagName : this.tagName.toLowerCase();
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
}

class ChartDocument extends FakeDocument {
  private readonly callbacks: FrameRequestCallback[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "2" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.callbacks.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(name: string) {
    return new ChartElement(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new ChartElement(this, name, ns);
  }
  frame() {
    for (const cb of this.callbacks.splice(0)) cb(0);
  }
}

const marks = (node: FakeElement, cls: string) =>
  node.all((child) => child.getAttribute("class")?.split(" ").includes(cls) ?? false);

interface Tick {
  readonly boxLeft: number;
  readonly boxRight: number;
  readonly boxTop: number;
  readonly boxBottom: number;
  readonly tickLeft: number;
  readonly tickRight: number;
  readonly tickY: number;
}

async function ticks(series: readonly { values: readonly number[] }[], width = size.width) {
  const doc = new ChartDocument(),
    host = doc.createElement("div");
  doc.body.append(host);
  const chart = boxplot(host as unknown as HTMLElement, { series }, { size: { ...size, width } });
  try {
    doc.frame();
    await chart.ready;
    const boxes = marks(host, "axylo-boxplot-iqr"),
      medians = marks(host, "axylo-boxplot-median");
    expect(medians).toHaveLength(boxes.length);
    return boxes.map((box, i): Tick => {
      const [, x, y, run] = /^M([-\d.e]+),([-\d.e]+)h([-\d.e]+)$/
          .exec(medians[i]!.getAttribute("d")!)!
          .map(Number),
        left = Number(box.getAttribute("x")),
        top = Number(box.getAttribute("y"));
      return {
        boxLeft: left,
        boxRight: left + Number(box.getAttribute("width")),
        boxTop: top,
        boxBottom: top + Number(box.getAttribute("height")),
        tickLeft: x!,
        tickRight: x! + run!,
        tickY: y!,
      };
    });
  } finally {
    chart.destroy();
  }
}

// Discrete ratings put the R-7 median on a hinge: [1,2,2,2,3,4,5] has Q1 = median = 2,
// [1,2,3,4,4,4,5] has median = Q3 = 4. A median drawn edge to edge then reads as a thicker hinge.
it("keeps a median that sits on a hinge visible as a tick wider than the box", async () => {
  const [low, high] = await ticks([
    { values: [1, 2, 2, 2, 3, 4, 5] },
    { values: [1, 2, 3, 4, 4, 4, 5] },
  ]);
  expect(low!.tickY).toBeCloseTo(low!.boxBottom);
  expect(high!.tickY).toBeCloseTo(high!.boxTop);
  for (const one of [low!, high!]) {
    expect(one.tickLeft).toBeLessThan(one.boxLeft - 1);
    expect(one.tickRight).toBeGreaterThan(one.boxRight + 1);
    // Centred on the box, so the overhang is symmetric.
    expect(one.boxLeft - one.tickLeft).toBeCloseTo(one.tickRight - one.boxRight);
  }
});

it("for any data and width, the median tick overhangs its box and stays inside its own category slot", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 12 }), {
        minLength: 1,
        maxLength: 12,
      }),
      fc.integer({ min: 200, max: 1200 }),
      async (groups, width) => {
        const all = await ticks(
          groups.map((values) => ({ values })),
          width,
        );
        for (let i = 0; i < all.length; i++) {
          const one = all[i]!;
          expect(one.tickLeft).toBeLessThan(one.boxLeft);
          expect(one.tickRight).toBeGreaterThan(one.boxRight);
          expect(one.tickY).toBeGreaterThanOrEqual(one.boxTop - 1e-9);
          expect(one.tickY).toBeLessThanOrEqual(one.boxBottom + 1e-9);
          const next = all[i + 1];
          if (next) expect(one.tickRight).toBeLessThan(next.tickLeft);
        }
      },
    ),
    { numRuns: 60 },
  );
});
