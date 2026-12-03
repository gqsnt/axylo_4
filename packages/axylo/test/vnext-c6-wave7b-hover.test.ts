import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { line, lineDriver } from "../src/charts/line";
import { legend } from "../src/features/chrome";
import { crosshair } from "../src/features/crosshair";
import { interactive } from "../src/features/interactive";
import { tooltip } from "../src/features/tooltip";
import { setSeriesVisible } from "../src/inspection/visibility";
import type { LookupIndex } from "../src/shell/contracts";
import { internalsOf, lookupOf, type ColumnReading } from "../src/shell/runtime";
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
  get viewBox() {
    return this.getAttribute("viewBox");
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth() {
    return 640;
  }
  override get clientHeight() {
    return 300;
  }
  override get offsetWidth() {
    return 100;
  }
  override get offsetHeight() {
    return 40;
  }
  matches(selector: string) {
    return this.className.split(" ").includes(selector.slice(1));
  }
  querySelector(selector: string) {
    return this.find((node) => (node as Node).matches(selector)) as Node | null;
  }
  after(node: Node) {
    const parent = this.parentNode!;
    parent.insertBefore(node, parent.children[parent.children.indexOf(this) + 1] ?? null);
  }
}

class Doc extends FakeDocument {
  readonly resizeObservers = new Map<Node, ResizeObserverCallback>();
  publishLegendChange?: () => void;
  constructor() {
    super();
    const doc = this;
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "", position: "absolute" }),
        ResizeObserver: class {
          private readonly targets = new Set<Node>();
          constructor(private readonly callback: ResizeObserverCallback) {}
          observe(node: Node) {
            this.targets.add(node);
            doc.resizeObservers.set(node, this.callback);
          }
          unobserve(node: Node) {
            this.targets.delete(node);
            doc.resizeObservers.delete(node);
          }
          disconnect() {
            for (const target of this.targets) this.unobserve(target);
          }
        },
        MutationObserver: class {
          constructor(private readonly callback: () => void) {}
          observe(_node: Node, options: MutationObserverInit) {
            if (options.attributeFilter?.includes("aria-pressed"))
              doc.publishLegendChange = this.callback;
          }
          disconnect() {
            if (doc.publishLegendChange === this.callback) doc.publishLegendChange = undefined;
          }
        },
      },
    });
  }
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(namespace: string, name: string) {
    return new Node(this, name, namespace);
  }
  observeBox(node: Node, ...sizes: [number, number][]) {
    const callback = this.resizeObservers.get(node)!;
    const entries = sizes.map(([inlineSize, blockSize]) => ({
      borderBoxSize: [{ inlineSize, blockSize }],
      get contentRect(): DOMRectReadOnly {
        throw new Error("The border-box entry supplies both dimensions");
      },
    }));
    callback(entries as unknown as ResizeObserverEntry[], {} as ResizeObserver);
  }
}

const seriesAt = (count: number, values: readonly number[]) =>
  values.map((value, i) => ({
    name: String.fromCharCode(65 + i),
    values: new Float64Array(count).fill(value),
  }));
const dataAt = (count: number, values: readonly number[]) => ({
  x: Float64Array.from({ length: count }, (_, i) => i),
  series: seriesAt(count, values),
});

function plotX(index: number, count: number) {
  return 48 + (580 * index) / (count - 1);
}

type Feature = ReturnType<typeof interactive>[number] | ReturnType<typeof legend>;
async function mount<const Features extends readonly Feature[]>(
  features: Features,
  data = dataAt(3, [5]),
) {
  const doc = new Doc();
  const host = doc.createElement("div");
  const options = { data, yDomain: [0, 10] as const };
  const chart = line(host as unknown as HTMLElement, options, { features });
  await chart.ready;
  const svg = host.querySelector(".axylo-svg")!;
  const tip = () => host.querySelector(".axylo-tooltip")!;
  const move = (clientX: number, clientY = 140) =>
    svg.dispatch("pointermove", { clientX, clientY });
  const lookup = () =>
    lookupOf(internalsOf(chart)!.host)! as LookupIndex & {
      describe(index: number): ColumnReading;
    };
  return { chart, host, svg, doc, options, move, tip, lookup };
}

afterEach(() => vi.restoreAllMocks());

describe("Wave 7B hover", () => {
  it("remeasures the initial tooltip once and repositions from changed border-box entries only", async () => {
    const { chart, doc, move, tip } = await mount([tooltip()]);
    try {
      const width = vi.spyOn(Node.prototype, "offsetWidth", "get");
      const height = vi.spyOn(Node.prototype, "offsetHeight", "get");
      move(600, 265);
      expect(tip()).toBeTruthy();
      expect(width).toHaveBeenCalledTimes(1);
      expect(height).toHaveBeenCalledTimes(1);
      const transform = vi.fn();
      let actual = "translate(488px,213px)";
      expect(Reflect.get(tip().style, "transform")).toBe(actual);
      Object.defineProperty(tip().style, "transform", {
        get: () => actual,
        set: (value: string) => {
          actual = value;
          transform(value);
        },
      });
      width.mockClear();
      height.mockClear();
      const css = vi.spyOn(tip(), "setAttribute");
      doc.observeBox(tip(), [150, 50], [100.25, 39.75]);
      const hundredths = fc.integer({ min: -49, max: 49 });
      fc.assert(
        fc.property(hundredths, hundredths, (dw, dh) => {
          doc.observeBox(tip(), [100 + dw / 100, 40 + dh / 100]);
        }),
      );
      expect(css).not.toHaveBeenCalled();
      expect(transform).not.toHaveBeenCalled();
      doc.observeBox(tip(), [112, 48]);
      expect(transform.mock.calls).toEqual([["translate(476px,205px)"]]);
      doc.observeBox(tip(), [112, 48]);
      move(600, 265);
      expect(transform).toHaveBeenCalledTimes(1);
      expect(width).not.toHaveBeenCalled();
      expect(height).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });

  it("skips column formatting on a 100k single-series line, retains pointer coordinates and refreshes on update", async () => {
    const data = dataAt(100_000, [5]);
    const { chart, host, lookup, move, options, tip } = await mount(
      [tooltip(), crosshair({ axis: "y" })],
      data,
    );
    try {
      const read = vi.spyOn(lineDriver, "readPoint");
      const describeColumn = vi.spyOn(lookup(), "describe");
      const hover = vi.spyOn(internalsOf(chart)!, "hover");
      const event = vi.fn();
      chart.on("hover", event);
      const x = plotX(50_000, data.x.length);
      move(x);
      expect(tip().textContent).toBe("A, 50,000: 5");
      move(x);
      const text = vi.spyOn(FakeElement.prototype, "textContent", "set");
      const textReads = vi.spyOn(FakeElement.prototype, "textContent", "get");
      const svgWrites = vi.spyOn(FakeElement.prototype, "setAttribute");
      move(x);
      expect(read).toHaveBeenCalledTimes(1);
      expect(hover).toHaveBeenCalledTimes(1);
      expect(describeColumn).not.toHaveBeenCalled();
      expect(text).not.toHaveBeenCalled();
      expect(textReads).not.toHaveBeenCalled();
      expect(svgWrites).not.toHaveBeenCalled();
      move(x, 141);
      expect(event.mock.lastCall?.[0]).toMatchObject({ px: x, py: 141 });
      expect(host.querySelector(".axylo-crosshair")!.getAttribute("y1")).toBe("141");
      expect(read).toHaveBeenCalledTimes(1);
      const rendered = new Promise<void>((done) => {
        const off = chart.on("render", () => {
          off();
          done();
        });
      });
      chart.update({ ...options, data: { x: data.x, series: seriesAt(data.x.length, [8]) } });
      await rendered;
      expect(tip().textContent).toBe("A, 50,000: 8");
      read.mockClear();
      move(x);
      expect(read).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });

  it("reuses the 3×120 readout and guide, including when a render or legend toggle leaves geometry unchanged", async () => {
    const count = 120;
    const { chart, host, lookup, doc, move, options, tip } = await mount(
      [legend(), ...interactive({ crosshair: { axis: "both" } })],
      dataAt(count, [2, 5, 8]),
    );
    try {
      const describeColumn = vi.spyOn(lookup(), "describe");
      const read = vi.spyOn(lineDriver, "readPoint");
      const scrub = vi.spyOn(lineDriver, "hoverColumn");
      const x = plotX(60, count);
      move(x);
      move(x);
      const names = () =>
        tip()
          .children.slice(1)
          .filter((row) => !row.hidden)
          .map((row) => row.children[1]!.textContent);
      expect(tip().children[0]!.textContent).toBe("60");
      expect(names()).toEqual(["A", "B", "C"]);
      const guide = host.querySelector(".axylo-scrub-guide")!;
      const dot = host.querySelector(".axylo-scrub-dot")!;
      const crosshair = host.querySelector(".axylo-crosshair")!;
      expect(Number(guide.getAttribute("x1"))).toBeCloseTo(x);
      expect(crosshair.getAttribute("display")).toBe("none");
      const horizontal = host.all((n) => (n as Node).matches(".axylo-crosshair"))[1]!;
      const nodes = [guide, dot, crosshair, horizontal];
      const writes = nodes.map((node) => vi.spyOn(node, "setAttribute"));
      const reads = nodes.map((node) => vi.spyOn(node, "getAttribute"));
      move(x, 141);
      expect(describeColumn).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
      expect(scrub).toHaveBeenCalledTimes(1);
      for (const spy of [...writes, ...reads]) expect(spy).not.toHaveBeenCalled();

      const rendered = new Promise<void>((done) => {
        const off = chart.on("render", () => {
          off();
          done();
        });
      });
      chart.update({ ...options, data: { ...options.data } });
      await rendered;
      for (const spy of [...writes, ...reads]) expect(spy).not.toHaveBeenCalled();

      chart.legend.setVisible(0, false);
      expect(names()).toEqual(["B", "C"]);
      chart.legend.setVisible(0, true);
      doc.publishLegendChange?.();
      expect(names()).toEqual(["A", "B", "C"]);

      setSeriesVisible(chart, 0, false);
      move(x);
      expect(names()).toEqual(["B", "C"]);
      setSeriesVisible(chart, 1, false);
      move(x);
      expect(tip().textContent).toBe("C, 60: 8");
      expect(host.querySelector(".axylo-scrub")!.getAttribute("display")).toBe("none");
    } finally {
      chart.destroy();
    }
  });

  it("keeps a standalone crosshair stationary without reading or rewriting its attributes", async () => {
    const { chart, host, svg, move, tip } = await mount([crosshair({ axis: "both" })]);
    try {
      move(100, 110);
      const guides = host.all((node) => (node as Node).matches(".axylo-crosshair"));
      expect(guides.map((node) => [node.getAttribute("x1"), node.getAttribute("y1")])).toEqual([
        ["100", "12"],
        ["48", "110"],
      ]);
      const reads = guides.map((node) => vi.spyOn(node, "getAttribute"));
      const writes = guides.map((node) => vi.spyOn(node, "setAttribute"));
      move(100, 110);
      for (const spy of [...reads, ...writes]) expect(spy).not.toHaveBeenCalled();
      expect(tip()).toBeNull();
      svg.dispatch("pointerleave", {});
      move(100, 110);
      expect(guides.every((node) => node.getAttribute("display") === null)).toBe(true);
    } finally {
      chart.destroy();
    }
  });

  it("keeps custom text live and preserves pin, Escape dismissal and keyboard focus", async () => {
    let text: string | null = "open";
    const { chart, svg, doc, move, tip } = await mount([tooltip({ text: () => text })]);
    try {
      move(338);
      expect(tip().textContent).toBe("open");
      text = "changed";
      move(338);
      expect(tip().textContent).toBe("changed");
      svg.dispatch("click", {});
      text = "later";
      move(628);
      expect(tip().textContent).toBe("changed");
      svg.dispatch("keydown", { key: "Escape" });
      expect(tip().hidden).toBe(true);
      expect(doc.activeElement).toBe(svg);
      move(338);
      expect(tip().hidden).toBe(true);
      svg.dispatch("keydown", { key: "ArrowRight" });
      expect(tip().hidden).toBe(false);
      expect(tip().textContent).toBe("later");
      text = null;
      move(628);
      expect(tip().hidden).toBe(true);
    } finally {
      chart.destroy();
    }
  });
});
