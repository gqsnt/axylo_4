import fc from "fast-check";
import { expect, it } from "vitest";
import { ridgeline, type RidgelineOptions } from "../src/charts/ridgeline.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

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

const byClass = (node: FakeElement, cls: string) =>
  node.all((child) => child.getAttribute("class")?.split(" ").includes(cls) ?? false);

/** Every lane's baseline (from its area path) and the y of the label naming it. */
async function measure(options: RidgelineOptions, size: { width: number; height: number }) {
  const doc = new ChartDocument(),
    host = doc.createElement("div");
  doc.body.append(host);
  const chart = ridgeline(host as unknown as HTMLElement, options, { size });
  try {
    doc.frame();
    await chart.ready;
    const baselines = byClass(host, "axylo-ridgeline-area").map((el) =>
      Number(el.getAttribute("d")?.match(/V([\d.]+)H/)?.[1]),
    );
    const texts = byClass(host, "axylo-svg")[0]!.all((el) => el.tagName === "text");
    const labels = options.series.map((series) => {
      const text = texts.find((el) => el.textContent === series.name);
      return text ? Number(text.getAttribute("y")) : NaN;
    });
    return { baselines, labels };
  } finally {
    chart.destroy();
  }
}

const lanes = (count: number): RidgelineOptions["series"] =>
  Array.from({ length: count }, (_, i) => ({ name: `Lane ${i}`, values: [0, 2, 1, 0] }));

it("sets each ridge's name on its own baseline at the default overlap", async () => {
  // Default overlap 0.45 in a 280 px plot (320 tall, 20 px top and bottom margin per c15).
  const { baselines, labels } = await measure(
    { x: [0, 1, 2, 3], series: lanes(4) },
    { width: 640, height: 320 },
  );
  expect(baselines).toHaveLength(4);
  for (let i = 0; i < 4; i++) expect(labels[i]).toBeCloseTo(baselines[i]!, 0);
});

it("for any lane count and overlap, a label is nearer its own baseline than any other", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 2, max: 12 }),
      fc.double({ min: 0, max: 0.85, noNaN: true }),
      fc.integer({ min: 160, max: 900 }),
      async (count, overlap, height) => {
        const { baselines, labels } = await measure(
          { x: [0, 1, 2, 3], series: lanes(count), overlap },
          { width: 640, height },
        );
        for (let i = 0; i < count; i++) {
          const label = labels[i]!;
          // The axis may thin crowded category labels; a drawn one must still name the right ridge.
          if (Number.isNaN(label)) continue;
          const own = Math.abs(label - baselines[i]!);
          for (let j = 0; j < count; j++)
            if (j !== i) expect(own).toBeLessThan(Math.abs(label - baselines[j]!));
          // The name never drops below the ground line it labels.
          expect(label).toBeLessThanOrEqual(baselines[i]! + 0.5);
        }
      },
    ),
    { numRuns: 60 },
  );
});
