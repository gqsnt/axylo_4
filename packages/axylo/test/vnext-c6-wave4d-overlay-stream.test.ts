import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { area } from "../src/charts/area";
import { bar } from "../src/charts/bar";
import { bubble } from "../src/charts/bubble";
import { encodeLinePath, renderXTicks, type Domain, type Plot } from "../src/charts/cartesian-core";
import { donut } from "../src/charts/donut";
import { line, type LineOptions } from "../src/charts/line";
import { pie } from "../src/charts/pie";
import { scatter } from "../src/charts/scatter";
import { toSvgString } from "../src/export";
import { annotations, legend } from "../src/features/chrome";
import { regularX } from "../src/features/regular-x";
import { zoom } from "../src/features/zoom";
import { mount } from "../src/shell/index";
import type { ChartDriver, ShellHost } from "../src/shell/contracts";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const SVG = "http://www.w3.org/2000/svg";
const DASH = "stroke-dasharray";

class ElementStub extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
  get localName() {
    return this.tagName;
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

  querySelectorAll(selector: string) {
    return this.all(
      (node) =>
        selector === "*" || (selector.startsWith("[") && node.hasAttribute(selector.slice(1, -1))),
    );
  }
  cloneNode(deep: boolean) {
    const node = new ElementStub(this.ownerDocument, this.tagName, this.namespaceURI);
    for (const [k, v] of this.attributes) node.setAttribute(k, v);
    node.textContent = this.textContent;
    if (deep && this.children.length) {
      node.textContent = "";
      for (const child of this.children) node.append((child as ElementStub).cloneNode(true));
    }
    return node;
  }
}

class DocumentStub extends FakeDocument {
  private frames: FrameRequestCallback[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
        XMLSerializer: class {
          serializeToString(node: FakeElement): string {
            return [node, ...node.all(() => true)]
              .map((el) =>
                [...el.attributes.values(), el.children.length ? "" : el.textContent].join(" "),
              )
              .join(" ");
          }
        },
      },
    });
  }
  override createElement(tag: string) {
    return new ElementStub(this, tag.toUpperCase());
  }
  override createElementNS(ns: string, tag: string) {
    return new ElementStub(this, tag, ns);
  }
  flush() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

function setup() {
  const doc = new DocumentStub();
  const root = doc.createElement("div");
  doc.body.append(root);
  return { doc, root, target: root as unknown as HTMLElement };
}

const hasClass = (node: FakeElement, name: string) =>
  node.getAttribute("class")?.split(" ").includes(name);

const size = { width: 640, height: 320 };
const readings = (offset: number) => ({
  x: Float64Array.of(0, 1, 2, 3),
  series: [{ name: "Revenue", values: Float64Array.of(1, 4 + offset, 3, 5) }],
});
const cloud = (offset: number) => ({
  series: [
    { x: Float64Array.of(0, 1, 2, 3), y: Float64Array.of(1, 3 + offset, 5, 6), size: [1, 2, 3, 4] },
  ],
});
const slices = (offset: number) => ({
  data: [
    { label: "North", value: 3 + offset },
    { label: "South", value: 5 },
  ],
});
const cart = {
  size,
  features: [
    annotations({ items: [{ kind: "line", axis: "x", value: 1, label: "Exported reference" }] }),
    zoom(),
  ],
} as const;

const mounts = {
  line: (target: HTMLElement) => line(target, { data: readings(0) }, cart),
  area: (target: HTMLElement) => area(target, { data: readings(0) }, cart),
  bar: (target: HTMLElement) => bar(target, { data: readings(0) }, cart),
  scatter: (target: HTMLElement) => scatter(target, cloud(0), cart),
  bubble: (target: HTMLElement) => bubble(target, cloud(0), cart),
  donut: (target: HTMLElement) => donut(target, slices(0), { size }),
  pie: (target: HTMLElement) => pie(target, slices(0), { size }),
};

const fixtures = {
  line: (offset: number) => ({ data: readings(offset) }),
  area: (offset: number) => ({ data: readings(offset) }),
  bar: (offset: number) => ({ data: readings(offset) }),
  scatter: cloud,
  bubble: cloud,
  donut: slices,
  pie: slices,
};

const svgFor = (chart: object) => internalsOf(chart)!.svg as unknown as ElementStub;

describe("central overlay handoff", () => {
  function verify<O>(
    name: string,
    make: (target: HTMLElement) => {
      ready: Promise<void>;
      focus(index: number): void;
      update(options: O): void;
      resize(width: number, height: number): void;
      destroy(): void;
      readout(): { index: number } | null;
      zoom?: { setDomain(domain: Domain): void };
    },
    options: (offset: number) => O,
  ) {
    it(`${name} retains the overlay through updates, resizes and supported views`, async () => {
      const { doc, target } = setup();
      const chart = make(target);
      try {
        await chart.ready;
        const svg = svgFor(chart);
        const host = internalsOf(chart)!.host;
        const overlay = host.overlay!() as unknown as ElementStub;
        const annotation = doc.createElementNS(SVG, "circle");
        annotation.id = "host-overlay-mark";
        overlay.append(annotation);

        chart.focus(0);
        doc.flush();
        expect(doc.activeElement).toBe(svg);
        expect(svg.getAttribute("tabindex")).toBe("0");
        expect(svg.dispatch("keydown", { type: "keydown", key: "Enter" }).defaultPrevented).toBe(
          true,
        );
        expect(chart.readout()?.index).toBe(0);
        expect(overlay.find((node) => node.hasAttribute("data-axylo-transient"))).toBeTruthy();

        const remove = vi.spyOn(overlay, "remove");
        const insert = vi.spyOn(svg, "insertBefore");
        const expectOverlay = () => {
          expect(svg.lastElementChild).toBe(overlay);
          expect(overlay.parentNode).toBe(svg);
          expect(annotation.parentNode).toBe(overlay);
          expect(doc.activeElement).toBe(svg);
        };
        for (const offset of [1, 2, 0]) {
          chart.update(options(offset));
          doc.flush();
          expectOverlay();
          chart.resize(630 + offset * 10, 300 + offset * 10);
          doc.flush();
          expectOverlay();
          chart.zoom?.setDomain([0.25, 2.5]);
          doc.flush();
          expectOverlay();
        }
        expect(remove).not.toHaveBeenCalled();
        expect(insert.mock.calls.some(([child]) => child === overlay)).toBe(false);

        const assertExport = () => {
          const markup = toSvgString(chart as Parameters<typeof toSvgString>[0]);
          expect(markup).toContain("host-overlay-mark");
          if (chart.zoom) expect(markup).toContain("Exported reference");
        };
        assertExport();

        chart.resize(0, 0);
        doc.flush();
        expectOverlay();
        expect(svg.children).toEqual([overlay]);
        chart.resize(size.width, size.height);
        doc.flush();
        expectOverlay();
        expect(svg.children.length).toBeGreaterThan(1);
        assertExport();
      } finally {
        chart.destroy();
      }
    });
  }

  verify("line", mounts.line, fixtures.line);
  verify("area", mounts.area, fixtures.area);
  verify("bar", mounts.bar, fixtures.bar);
  verify("scatter", mounts.scatter, fixtures.scatter);
  verify("bubble", mounts.bubble, fixtures.bubble);
  verify("donut", mounts.donut, fixtures.donut);
  verify("pie", mounts.pie, fixtures.pie);

  it("keeps the original detach and reattach handoff even for an external driver named line", async () => {
    const { target, doc } = setup();
    let host: ShellHost<number, number>;
    const parents: (Node | null)[] = [];
    const driver: ChartDriver<number, number, number> = {
      kind: "line",
      prepare: (state) => ({ ok: true, state, dirty: 1 }),
      measureAndRender(state, _env, svg) {
        parents.push(overlay.parentNode);
        const mark = svg.ownerDocument.createElementNS(SVG, "text");
        mark.textContent = String(state);
        svg.replaceChildren(mark);
      },
      summary: String,
      readPoint: () => null,
      navigate: (_state, current) => current,
      table: () => ({ columns: [], rows: [], total: 0, page: 0, pageSize: 1 }),
    };
    let overlay: SVGGElement;
    const chart = mount(target, driver, {
      options: 1,
      size,
      features: [
        {
          id: "capture",
          setup(h: ShellHost<number, number>) {
            host = h;
            overlay = h.overlay!();
          },
        },
      ],
    });
    try {
      await chart.ready;
      const svg = svgFor(chart);
      expect(parents).toEqual([null]);
      const node = overlay! as unknown as ElementStub;
      const remove = vi.spyOn(node, "remove");
      const append = vi.spyOn(svg, "append");
      chart.update(2);
      doc.flush();
      expect(parents).toEqual([null, null]);
      expect(host!.overlay!()).toBe(node);
      expect(svg.children[0]?.textContent).toBe("2");
      expect(svg.lastElementChild).toBe(node);
      expect(remove).toHaveBeenCalled();
      expect(append).toHaveBeenCalledExactlyOnceWith(node);
    } finally {
      chart.destroy();
    }
  });
});

describe("sparse path and x tick reuse", () => {
  it("keeps the exact clipping neighbors and tenths for regular and borrowed epoch columns", () => {
    const plot: Plot = { left: 47.15, top: 3.75, width: 579.8, height: 259.4 };
    const rounded = (v: number) => String(Math.round(v * 10) / 10);
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 256 }),
        fc.integer({ min: 1, max: 100 }),
        fc.integer({ min: 1, max: 100 }),
        fc.array(fc.integer({ min: -532, max: 574 }), { minLength: 2, maxLength: 12 }),
        (stepUnits, before, after, values) => {
          const n = 600;
          const origin = 1.7e12,
            step = stepUnits / 64;
          const x = Float64Array.from({ length: n }, (_, i) => origin + i * step);
          const y = Float64Array.from(x, (_, i) => values[i % values.length]! / 100);
          const x0 = x[before]! + step / 4,
            x1 = x[n - after - 1]! - step / 4;
          const [y0, y1] = [-6, 6];
          const kx = plot.width / (x1 - x0),
            ky = plot.height / (y1 - y0);
          const bottom = plot.top + plot.height;
          let expected = "";
          for (let i = before; i < n - after; i++) {
            const xx = rounded(plot.left + (x[i]! - x0) * kx);
            const yy = rounded(bottom - (y[i]! - y0) * ky);
            expected += `${i === before ? "M" : "L"}${xx},${yy}`;
          }
          for (const xs of [x, regularX(origin, step, n)])
            expect(
              encodeLinePath(xs, y, null, n, x0, x1, y0, y1, plot, undefined, 0, 1, true),
            ).toBe(expected);
        },
      ),
      { numRuns: 1000 },
    );
  });

  it("keeps gap breaks in sorted and shuffled sparse data", () => {
    const plot = { left: 0, top: 0, width: 40, height: 20 };
    const base = 1.7e12;
    const x = Float64Array.of(base, base + 1, base + 2, base + 3, base + 4);
    const y = Float64Array.of(1, 2, NaN, 3, 4);
    const expected = "M0,15L10,10M30,5L40,0";
    expect(encodeLinePath(x, y, null, 5, base, base + 4, 0, 4, plot)).toBe(expected);
    expect(encodeLinePath(regularX(base, 1, 5), y, null, 5, base, base + 4, 0, 4, plot)).toBe(
      expected,
    );
    expect(
      encodeLinePath(
        x.slice().reverse(),
        y.slice().reverse(),
        Uint32Array.of(4, 3, 2, 1, 0),
        5,
        base,
        base + 4,
        0,
        4,
        plot,
      ),
    ).toBe(expected);
  });

  it("reuses tick text while reculling overlap and evicting values that leave the view", () => {
    const { doc } = setup();
    const group = doc.createElementNS(SVG, "g");
    const format = vi.fn((v: number) => (Object.is(v, -0) ? "negative zero" : String(v)));
    const ticks = [-0, 0, 0, 1, 2];
    const plot = { left: 55, top: 0, width: 27, height: 100 };
    const write = (domain: Domain, width = plot.width, label = format) =>
      renderXTicks(group as unknown as Element, {
        plot: { ...plot, width },
        x: { ticks, format: label },
        xDomain: domain,
      });
    const text = () => group.children.map((el) => el.textContent);
    write([0, 2]);
    expect(text()).toEqual(["negative zero"]);
    expect(format.mock.calls.map(([v]) => v)).toEqual([-0, 0, 1, 2]);
    write([0, 2], 400);
    expect(text()).toEqual(["negative zero", "1", "2"]);
    expect(format).toHaveBeenCalledTimes(4);
    write([1, 2], 400);
    expect(text()).toEqual(["1", "2"]);
    ticks[3] = 1.5;
    write([0, 2], 400);
    expect(text()).toEqual(["negative zero", "1.5", "2"]);
    expect(format.mock.calls.slice(4).map(([v]) => v)).toEqual([-0, 0, 1.5]);
    const next = vi.fn((v: number) => `v=${v}`);
    write([0, 2], 400, next);
    expect(text()).toEqual(["v=0", "v=1.5", "v=2"]);
    expect(next).toHaveBeenCalledTimes(4);
  });
});

describe("line legend paint reuse", () => {
  it("skips the SVG walk on 300 visible windows and resyncs visibility, replacement and swatches", async () => {
    const { doc, root, target } = setup();
    const x = Float64Array.from({ length: 900 }, (_, i) => i);
    const first = Float64Array.from(x, (i) => i % 20);
    const second = Float64Array.from(x, (i) => i % 7);
    const options = (offset: number): LineOptions => ({
      yDomain: [0, 20],
      data: {
        x: x.subarray(offset, offset + 600),
        series: [
          { name: "A", values: first.subarray(offset, offset + 600) },
          { name: "B", values: second.subarray(offset, offset + 600), dash: "5 2" },
        ],
      },
    });
    const chart = line(target, options(0), { size, features: [legend()] });
    try {
      await chart.ready;
      const svg = svgFor(chart);
      const rootReads = vi.spyOn(svg, "getAttribute");
      const walked = () => rootReads.mock.calls.some(([attr]) => attr === "data-series");
      const marks = svg.children[4]!;
      const swatches = () =>
        root.all((el) => !!hasClass(el, "axylo-legend-swatch")).map((el) => el.children[0]!);
      const labels = () =>
        root.all((el) => !!hasClass(el, "axylo-legend-label")).map((el) => el.textContent);
      const summary = svg.parentNode!.parentNode!.children[0]!;
      expect(svg.parentNode!.parentNode!.getAttribute("aria-describedby")).toBe(summary.id);
      expect(swatches().map((el) => el.getAttribute(DASH))).toEqual([null, "5 2"]);

      for (let offset = 1; offset <= 300; offset++) {
        chart.update(options(offset));
        doc.flush();
        expect(summary.textContent).toContain(`x from ${offset} to ${offset + 599}`);
      }
      expect(walked()).toBe(false);

      chart.legend.toggle(0);
      expect(walked()).toBe(true);
      expect(marks.children[0]!.getAttribute("display")).toBe("none");
      marks.children[0]!.remove();
      rootReads.mockClear();
      chart.update(options(200));
      doc.flush();
      expect(walked()).toBe(true);
      expect(marks.children[0]!.getAttribute("display")).toBe("none");
      chart.legend.toggle(0);
      expect(marks.children[0]!.getAttribute("display")).toBeNull();

      const firstMark = marks.children[0]!;
      const secondMark = marks.children[1]!;
      secondMark.remove();
      rootReads.mockClear();
      chart.update(options(201));
      doc.flush();
      expect(marks.children[0]).toBe(firstMark);
      expect(marks.children[1]).not.toBe(secondMark);
      expect(walked()).toBe(true);
      expect(swatches()[1]!.getAttribute(DASH)).toBe("5 2");

      rootReads.mockClear();
      const next = options(202);
      chart.update({
        ...next,
        data: {
          ...next.data,
          series: [next.data.series[0]!, { ...next.data.series[1]!, dash: undefined }],
        },
      });
      doc.flush();
      expect(walked()).toBe(true);
      expect(swatches()[1]!.getAttribute(DASH)).toBeNull();
      expect(swatches()[1]!.getAttribute("stroke-linecap")).toBe("round");

      rootReads.mockClear();
      chart.update({
        ...next,
        data: {
          ...next.data,
          series: [{ ...next.data.series[0]!, name: "Renamed", color: "#123456" }],
        },
      });
      doc.flush();
      expect(walked()).toBe(true);
      expect(labels()).toEqual(["Renamed"]);
      expect(swatches()[0]!.getAttribute("stroke")).toBe("#123456");
    } finally {
      chart.destroy();
    }
  });
});
