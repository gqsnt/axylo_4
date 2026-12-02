import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { area, type AreaOptions } from "../src/charts/area";
import { bar, type BarOptions } from "../src/charts/bar";
import { donut } from "../src/charts/donut";
import { pie } from "../src/charts/pie";
import { legend } from "../src/features/chrome";
import { tooltip } from "../src/features/tooltip";
import { internalsOf, lookupOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const hasClass = (node: FakeElement, name: string) =>
  node.getAttribute("class")?.split(" ").includes(name) ?? false;

class ElementStub extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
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
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  querySelector(selector: string) {
    const childClass = selector.replace(":scope > .", "");
    return this.children.find((child) => hasClass(child, childClass)) ?? null;
  }
  closest(tag: string) {
    for (let node: FakeElement | null = this; node; node = node.parentNode)
      if (node.tagName.toLowerCase() === tag) return node;
    return null;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
  override insertBefore(child: FakeElement, before: FakeElement | null) {
    if (child.namespaceURI && !hasClass(child, "axylo-overlay"))
      (this.ownerDocument as DocumentStub).svgChanges++;
    return super.insertBefore(child, before);
  }
  override remove() {
    if (this.parentNode && this.namespaceURI && !hasClass(this, "axylo-overlay"))
      (this.ownerDocument as DocumentStub).svgChanges++;
    super.remove();
  }
}

class DocumentStub extends FakeDocument {
  private readonly frames: FrameRequestCallback[] = [];
  svgChanges = 0;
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

const size = { width: 640, height: 320 };
const setup = () => {
  const doc = new DocumentStub(),
    root = doc.createElement("div");
  return { doc, root, target: root as unknown as HTMLElement, size };
};
const svgOf = (chart: object) => internalsOf(chart)!.svg as unknown as ElementStub;
const byClass = (root: FakeElement, cls: string) => root.all((node) => hasClass(node, cls));
const one = (root: FakeElement, cls: string) => byClass(root, cls)[0]!;
const series = (root: FakeElement, cls: string, index: number) =>
  byClass(root, cls).find((node) => node.getAttribute("data-series") === String(index))!;
const geometry = (chart: object) => internalsOf(chart)!.host.geometry!()!.plot;
const lookup = (chart: object) => lookupOf(internalsOf(chart)!.host)!;
const focusOutline = (svg: FakeElement) =>
  svg.find((n) => n.getAttribute("data-axylo-transient") === "1")!;
function expectSame(actual: readonly FakeElement[], expected: readonly FakeElement[]) {
  expect(actual).toHaveLength(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBe(expected[i]);
}

function frameNodes(svg: FakeElement) {
  const [defs, grid, x, y, marks] = svg.children;
  return [defs!, defs!.children[0]!, defs!.children[0]!.children[0]!, grid!, x!, y!, marks!];
}

function expectFrame(svg: FakeElement, chart: object, frame: readonly FakeElement[]) {
  expectSame(frameNodes(svg), frame);
  const { left, top, width, height } = geometry(chart),
    clip = frame[2]!;
  expect(["x", "y", "width", "height"].map((attr) => Number(clip.getAttribute(attr)))).toEqual([
    left,
    top,
    width,
    height,
  ]);
  expect(frame[6]!.getAttribute("clip-path")).toBe(`url(#${frame[1]!.id})`);
  const firstGrid = frame[3]!.children[0]!;
  expect(firstGrid.tagName).toBe("line");
  expect(Number(firstGrid.getAttribute("x1"))).toBe(left);
  expect(Number(firstGrid.getAttribute("x2"))).toBe(left + width);
  expect(firstGrid.getAttribute("y1")).toBe(firstGrid.getAttribute("y2"));
}

const yAt = (plot: ReturnType<typeof geometry>, value: number) =>
  plot.top + ((10 - value) / 20) * plot.height;

describe("retained Cartesian geometry", () => {
  it("keeps Area definitions, stops, marks and frame through resizes and smaller datasets", async () => {
    const { doc, target, size } = setup();
    const first = { name: "North", color: "var(--north)", values: [2, 6, NaN, 8] };
    const second = { name: "South", color: "#434599", values: [-2, -4, -6, -8] };
    const options = {
      xDomain: [0, 3],
      yDomain: [-10, 10],
      xAxis: { format: (x: number) => `${x} s` },
      yAxis: { label: "Units" },
      data: { x: Float64Array.of(0, 1, 2, 3), series: [first, second] },
    } satisfies AreaOptions;
    const chart = area(target, options, { size, features: [legend()] });
    try {
      await chart.ready;
      const svg = svgOf(chart),
        frame = frameNodes(svg);
      const [defs, , , grid, xAxis, yAxis, marks] = frame;
      const rules = [...grid!.children],
        xTicks = [...xAxis!.children],
        yTicks = [...yAxis!.children];
      const fills = byClass(svg, "axylo-area"),
        lines = byClass(svg, "axylo-area-line");
      const gradients = byClass(defs!, "axylo-area-fade"),
        stops = [...gradients[0]!.children];
      const [north, south] = marks!.children;
      expect(fills[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(2);
      const plot = geometry(chart),
        x = plot.left,
        right = x + plot.width,
        baseline = yAt(plot, 0);
      const next = x + (1 / 3) * plot.width;
      expect(fills[0]!.getAttribute("d")).toBe(
        `M${x},${yAt(plot, 2)}L${next},${yAt(plot, 6)}L${next},${baseline}L${x},${baseline}Z` +
          `M${right},${yAt(plot, 8)}L${right},${baseline}Z`,
      );
      expect(stops.map((n) => n.getAttribute("stop-color"))).toEqual(Array(3).fill("var(--north)"));
      expect(fills[0]!.getAttribute("fill")).toBe(`url(#${gradients[0]!.id})`);
      expect(lines[0]!.getAttribute("stroke")).toBe("var(--north)");
      chart.legend.toggle(0);
      chart.focus(2);
      doc.frame();
      expect(chart.readout()?.point).toMatchObject({ seriesIndex: 1, x: 1, y: -4 });
      const ring = focusOutline(svg),
        changes = doc.svgChanges;
      let previousPath = fills[0]!.getAttribute("d");
      for (const width of [650, 645, 640]) {
        chart.resize(width, 320);
        doc.frame();
        expectFrame(svg, chart, frame);
        expectSame(grid!.children, rules);
        expectSame(xAxis!.children, xTicks);
        expectSame(yAxis!.children, yTicks);
        expectSame(byClass(defs!, "axylo-area-fade"), gradients);
        expectSame(gradients[0]!.children, stops);
        expectSame(byClass(svg, "axylo-area"), fills);
        expectSame(byClass(svg, "axylo-area-line"), lines);
        expect(fills[0]!.getAttribute("d")).not.toBe(previousPath);
        previousPath = fills[0]!.getAttribute("d");
        expect(north!.getAttribute("display")).toBe("none");
        expect(south!.getAttribute("display")).toBeNull();
        const plot = geometry(chart),
          x = plot.left + plot.width / 3;
        expect(lookup(chart).hit(x, yAt(plot, 6), "x")?.index).toBe(2);
        expect(focusOutline(svg)).toBe(ring);
        expect(ring.getAttribute("d")).toContain(`,${yAt(plot, -4)}a`);
      }
      expect(doc.svgChanges).toBe(changes);
      const update = {
        ...options,
        xAxis: { format: (x: number) => `${x} sec` },
        data: {
          ...options.data,
          series: [{ ...first, color: "var(--new-north)", values: [3, 5, NaN, 9] }, second],
        },
      } satisfies AreaOptions;
      chart.update(update);
      chart.resize(640, 140);
      doc.frame();
      expectFrame(svg, chart, frame);
      expect(grid!.children.length).toBeLessThan(rules.length);
      expect(grid!.children[0]).toBe(rules[0]);
      expect(yAxis!.children.at(-1)).toBe(yTicks.at(-1));
      expect(xAxis!.children[0]).toBe(xTicks[0]);
      expect(xAxis!.children[0]!.textContent).toBe("0 sec");
      expectSame(byClass(svg, "axylo-area"), fills);
      expectSame(byClass(svg, "axylo-area-line"), lines);
      expectSame(byClass(svg, "axylo-area-fade"), gradients);
      expectSame(gradients[0]!.children, stops);
      expect(stops[0]!.getAttribute("stop-color")).toBe("var(--new-north)");
      expect(Number(gradients[0]!.getAttribute("y1"))).toBeCloseTo(yAt(geometry(chart), 9));
      expect(north!.getAttribute("display")).toBe("none");
      expect(chart.readout()?.point).toMatchObject({ x: 1, y: -4 });

      chart.update({ ...update, data: { ...update.data, series: [second] } });
      doc.frame();
      expectSame(byClass(svg, "axylo-area"), [fills[0]!]);
      expectSame(byClass(svg, "axylo-area-fade"), [gradients[0]!]);
      expect(north!.getAttribute("display")).toBeNull();
      expect(south!.parentNode).toBeNull();
      chart.update({ ...update, stacked: true, baseline: "wiggle" });
      doc.frame();
      expect(byClass(svg, "axylo-area")[0]).toBe(fills[0]);
      expect(fills[0]!.getAttribute("fill-opacity")).toBe("0.65");
      expect(byClass(svg, "axylo-area-fade")).toHaveLength(0);
      expect(byClass(svg, "axylo-area-line")).toHaveLength(0);
    } finally {
      chart.destroy();
    }
  });

  it("keeps Bar's baseline and series through redraws, orientation, stacking and missing values", async () => {
    const { doc, target, size } = setup();
    const tall = { name: "Tall", values: [8, -8] },
      short = { name: "Short", values: [3, -3] };
    const options = {
      categories: ["A", "B"],
      series: [tall, short],
      yDomain: [-10, 10],
    } satisfies BarOptions;
    const chart = bar(target, options, { size, features: [legend()] });
    try {
      await chart.ready;
      const svg = svgOf(chart),
        frame = frameNodes(svg),
        zero = one(svg, "axylo-zero");
      const bars = byClass(svg, "axylo-bar");
      chart.legend.toggle(0);
      svg.dispatch("keydown", { key: "Home" });
      doc.frame();
      const ring = focusOutline(svg),
        changes = doc.svgChanges;
      const original = bars[1]!.getAttribute("d");
      for (const width of [645, 650, 640]) {
        chart.resize(width, 320);
        doc.frame();
        expectFrame(svg, chart, frame);
        expect(one(svg, "axylo-zero")).toBe(zero);
        expectSame(byClass(svg, "axylo-bar"), bars);
        expect(bars[0]!.getAttribute("display")).toBe("none");
        const plot = geometry(chart);
        expect(zero.getAttribute("d")).toBe(`M${plot.left},${yAt(plot, 0)}h${plot.width}`);
        expect(lookup(chart).hit(plot.left + 0.26 * plot.width, yAt(plot, 1))).toEqual({
          index: 1,
          distance: 0,
        });
        expect(lookup(chart).hit(plot.left + 0.26 * plot.width, yAt(plot, 5))).toBeNull();
        expect(chart.readout()?.point).toMatchObject({ seriesIndex: 1, category: "A", y: 3 });
        expect(focusOutline(svg)).toBe(ring);
        expect(bars[1]!.getAttribute("d")!.startsWith(ring.getAttribute("d")!)).toBe(true);
      }
      expect(doc.svgChanges).toBe(changes);
      expect(bars[1]!.getAttribute("d")).toBe(original);

      const horizontal = { ...options, orientation: "horizontal", mode: "stacked" } as const;
      chart.update(horizontal);
      doc.frame();
      expect(one(svg, "axylo-zero")).toBe(zero);
      expectSame(byClass(svg, "axylo-bar"), bars);
      expect(bars[0]!.getAttribute("display")).toBe("none");
      expect(bars[0]!.getAttribute("d")).not.toContain("Q");
      expect(bars[1]!.getAttribute("d")!.match(/Q/g)).toHaveLength(4);
      const plot = geometry(chart),
        cat = plot.top + plot.height / 4;
      expect(zero.getAttribute("d")).toBe(
        `M${plot.left + plot.width / 2},${plot.top}v${plot.height}`,
      );
      expect(lookup(chart).hit(plot.left + 0.975 * plot.width, cat)).toEqual({
        index: 1,
        distance: 0,
      });
      expect(
        lookup(chart).hit(plot.left + 0.975 * plot.width, plot.top + plot.height / 2),
      ).toBeNull();
      expect(bars[1]!.getAttribute("d")!.startsWith(ring.getAttribute("d")!)).toBe(true);
      chart.update({ ...horizontal, series: [{ ...tall, values: [NaN, NaN] }, short] });
      doc.frame();
      expectSame(byClass(svg, "axylo-bar"), [bars[1]!]);
      expect(bars[0]!.parentNode).toBeNull();
      expect(one(svg, "axylo-zero")).toBe(zero);
    } finally {
      chart.destroy();
    }
  });

  it("keeps the Bar path and exact signed hits when resizes switch drawing density", async () => {
    const x = Uint32Array.from({ length: 240 }, (_, i) => i);
    await fc.assert(
      fc.asyncProperty(
        fc.tuple(fc.integer({ min: 1, max: 10 }), fc.integer({ min: -10, max: -1 })),
        async ([positive, negative]) => {
          const { target, doc, size } = setup();
          const options = (first: number, last: number): BarOptions => ({
            yDomain: [-10, 10],
            data: { x, series: [{ values: Float64Array.from(x, (i) => (i % 2 ? last : first)) }] },
          });
          const chart = bar(target, options(positive, negative), { size });
          try {
            await chart.ready;
            const svg = svgOf(chart),
              mark = one(svg, "axylo-bar");
            expect(mark.getAttribute("d")).toContain("Q");
            chart.update(options(negative, positive));
            for (const width of [250, 680]) {
              chart.resize(width, 280);
              doc.frame();
              const plot = geometry(chart);
              expect(one(svg, "axylo-bar")).toBe(mark);
              expect(mark.getAttribute("d")?.includes("Q")).toBe(width === 680);
              expect(
                lookup(chart).hit(
                  plot.left + (0.5 / x.length) * plot.width,
                  yAt(plot, negative / 2),
                ),
              ).toEqual({ index: 0, distance: 0 });
              expect(
                lookup(chart).hit(
                  plot.left + (1 - 0.5 / x.length) * plot.width,
                  yAt(plot, positive / 2),
                ),
              ).toEqual({ index: x.length - 1, distance: 0 });
            }
          } finally {
            chart.destroy();
          }
        },
      ),
      { numRuns: 15 },
    );
  });
});

const slices = [
  { label: "A", value: 1, color: "#757575" },
  { label: "B", value: 2, color: "#ffffff" },
  { label: "C", value: 1, color: "var(--west)" },
] as const;

function atAngle(chart: object, angle: number) {
  const { left, top, width, height } = geometry(chart),
    radius = width * 0.4;
  return [
    left + width / 2 + Math.sin(angle) * radius,
    top + height / 2 - Math.cos(angle) * radius,
  ] as const;
}

function pointAt(
  doc: DocumentStub,
  svg: ElementStub,
  [clientX, clientY]: readonly [number, number],
) {
  svg.dispatch("pointermove", { clientX, clientY });
  doc.frame();
}

describe("retained polar geometry", () => {
  it.each(["donut", "pie"] as const)(
    "keeps %s slices and labels with live paint, exact hits and masked keyboard focus",
    async (kind) => {
      const { doc, root, target, size } = setup();
      const options = { data: slices, labels: "inside" } as const;
      const extra = { size, features: [legend(), tooltip()] } as const;
      const chart = kind === "donut" ? donut(target, options, extra) : pie(target, options, extra);
      try {
        await chart.ready;
        const svg = svgOf(chart),
          paths = byClass(svg, "axylo-slice"),
          labels = byClass(svg, "axylo-slice-label");
        expect(labels.map((label) => label.textContent)).toEqual(["A", "B", "C"]);
        expect(labels[0]!.getAttribute("fill")).toBe("#ffffff");
        expect(labels[1]!.getAttribute("fill")).toBe("#111827");
        pointAt(doc, svg, atAngle(chart, Math.PI / 4));
        const tip = one(root, "axylo-tooltip");
        expect(tip.textContent).toBe("A: 1 (25%)");
        chart.legend.toggle(0);
        pointAt(doc, svg, atAngle(chart, Math.PI / 4));
        expect(tip.hidden).toBe(true);
        svg.dispatch("keydown", { key: "Home" });
        doc.frame();
        expect(chart.readout()?.point).toMatchObject({ index: 1, label: "B", value: 2 });
        const ring = focusOutline(svg),
          changes = doc.svgChanges;
        let previous = paths[0]!.getAttribute("d");
        for (const [width, height] of [
          [680, 340],
          [650, 310],
          [640, 320],
        ] as const) {
          chart.resize(width, height);
          doc.frame();
          expectSame(byClass(svg, "axylo-slice"), paths);
          expectSame(byClass(svg, "axylo-slice-label"), labels);
          expect(paths[0]!.getAttribute("d")).not.toBe(previous);
          previous = paths[0]!.getAttribute("d");
          expect(paths[0]!.getAttribute("display")).toBe("none");
          expect(labels[0]!.getAttribute("display")).toBe("none");
          expect(lookup(chart).hit(...atAngle(chart, Math.PI / 4))).toEqual({
            index: 0,
            distance: 0,
          });
          expect(lookup(chart).hit(...atAngle(chart, Math.PI))).toEqual({ index: 1, distance: 0 });
          expect(focusOutline(svg)).toBe(ring);
          expect(ring.getAttribute("d")).toBe(paths[1]!.getAttribute("d"));
        }
        expect(doc.svgChanges).toBe(changes);
        chart.update({
          ...options,
          data: [slices[0], { ...slices[1], value: 3, color: "#111111" }, slices[2]],
        });
        doc.frame();
        expectSame(byClass(svg, "axylo-slice"), paths);
        expectSame(byClass(svg, "axylo-slice-label"), labels);
        expect(paths[0]!.getAttribute("display")).toBe("none");
        expect(labels[0]!.getAttribute("display")).toBe("none");
        expect(paths[1]!.getAttribute("fill")).toBe("#111111");
        expect(labels[1]!.getAttribute("fill")).toBe("#ffffff");
        expect(paths[2]!.getAttribute("fill")).toBe("var(--west)");
        expect(chart.readout()?.point).toMatchObject({ index: 1, value: 3, share: 0.6 });
        pointAt(doc, svg, atAngle(chart, Math.PI / 4));
        expect(tip.hidden).toBe(true);
        pointAt(doc, svg, atAngle(chart, Math.PI));
        expect(tip.textContent).toBe("B: 3 (60%)");
        chart.update({ ...options, data: [slices[1]] });
        doc.frame();
        const only = one(svg, "axylo-slice");
        expect(only.getAttribute("stroke")).toBeNull();
        expect(only.getAttribute("stroke-width")).toBeNull();
        expect(only.getAttribute("stroke-linejoin")).toBeNull();
        expect(only.getAttribute("display")).toBeNull();
      } finally {
        chart.destroy();
      }
    },
  );

  it("retains Donut center text and reconciles inside labels, elbow callouts and side swatches", async () => {
    const { doc, target, size } = setup();
    const options = { data: slices, centerLabel: { value: "4", subtitle: "Total" } };
    const chart = donut(target, { ...options, labels: "inside" }, { size });
    try {
      await chart.ready;
      const svg = svgOf(chart);
      const paths = byClass(svg, "axylo-slice"),
        labels = byClass(svg, "axylo-slice-label");
      const value = one(svg, "axylo-value"),
        subtitle = one(svg, "axylo-tick");
      chart.update({
        ...options,
        centerLabel: { value: "5", subtitle: "Count" },
        labels: "callout",
      });
      doc.frame();
      const leaders = byClass(svg, "axylo-leader");
      expect(leaders).toHaveLength(3);
      expect(series(svg, "axylo-slice-label", 0)).toBe(labels[0]);
      expect(labels[0]!.getAttribute("fill")).toBeNull();
      expect(labels[0]!.textContent).toBe("A · 25%");
      expect(value.textContent).toBe("5");
      expect(subtitle.textContent).toBe("Count");
      for (const [width, height] of [
        [690, 350],
        [600, 300],
      ] as const) {
        chart.resize(width, height);
        doc.frame();
        expectSame(byClass(svg, "axylo-slice"), paths);
        expectSame(byClass(svg, "axylo-leader"), leaders);
        expect(one(svg, "axylo-value")).toBe(value);
        expect(one(svg, "axylo-tick")).toBe(subtitle);
        expect(Number(value.getAttribute("x"))).toBe(width / 2);
        expect(Number(value.getAttribute("y"))).toBe(height / 2 - 6);
        for (const direction of ["start", "end"]) {
          const positions = labels
            .filter((node) => node.getAttribute("text-anchor") === direction)
            .map((node) => Number(node.getAttribute("y")))
            .sort((a, b) => a - b);
          for (let i = 1; i < positions.length; i++)
            expect(positions[i]! - positions[i - 1]!).toBeGreaterThanOrEqual(15);
        }
      }
      chart.update({ ...options, labels: "side", centerLabel: "4" });
      doc.frame();
      expectSame(byClass(svg, "axylo-slice"), paths);
      expectSame(byClass(svg, "axylo-slice-label"), labels);
      expect(byClass(svg, "axylo-leader")).toHaveLength(0);
      expect(byClass(svg, "axylo-swatch")).toHaveLength(3);
      expect(labels[0]!.getAttribute("text-anchor")).toBeNull();
      expect(one(svg, "axylo-value")).toBe(value);
      expect(subtitle.parentNode).toBeNull();
      chart.update({ ...options, labels: "inside" });
      doc.frame();
      expectSame(byClass(svg, "axylo-slice-label"), labels);
      expect(byClass(svg, "axylo-swatch")).toHaveLength(0);
      expect(labels[0]!.getAttribute("fill")).toBe("#ffffff");
      expect(labels[0]!.getAttribute("text-anchor")).toBe("middle");
      chart.resize(310, 120);
      doc.frame();
      expectSame(byClass(svg, "axylo-slice"), paths);
      expect(value.parentNode).toBeNull();
    } finally {
      chart.destroy();
    }
  });

  it.each(["donut", "pie"] as const)(
    "keeps %s Other keyed as its public index moves, and clears absent geometry",
    async (kind) => {
      const { doc, root, target, size } = setup();
      const data = [9, 8, 7, 6, 5, 4, 3, 2, 1].map((value) => ({ label: `Slice ${value}`, value }));
      const extra = { size, features: [legend({ minItems: 2 })] } as const;
      const chart =
        kind === "donut" ? donut(target, { data }, extra) : pie(target, { data }, extra);
      try {
        await chart.ready;
        const svg = svgOf(chart),
          stable = series(svg, "axylo-slice", 0),
          other = series(svg, "axylo-slice", 9);
        expect(byClass(svg, "axylo-slice")).toHaveLength(8);
        expect(byClass(svg, "axylo-slice-label")).toHaveLength(0);
        expect(geometry(chart)).toMatchObject({ left: 172, top: 12, width: 296, height: 296 });
        const otherAngle = 2 * Math.PI - Math.PI / 15;
        expect(lookup(chart).hit(...atAngle(chart, otherAngle))).toEqual({ index: 9, distance: 0 });
        svg.dispatch("keydown", { key: "End" });
        doc.frame();
        expect(chart.readout()?.point).toMatchObject({ index: 9, label: "Other (2)", value: 3 });
        expect(focusOutline(svg).getAttribute("d")).toBe(other.getAttribute("d"));
        chart.legend.toggle(9);
        chart.legend.toggle(0);
        chart.resize(700, 360);
        doc.frame();
        expect(series(svg, "axylo-slice", 9)).toBe(other);
        expect(other.getAttribute("display")).toBe("none");
        chart.update({ data: [...data, { label: "Missing", value: null }] });
        doc.frame();
        expect(series(svg, "axylo-slice", 10)).toBe(other);
        expect(other.getAttribute("data-index")).toBe("10");
        expect(other.getAttribute("display")).toBe("none");
        expect(stable.getAttribute("display")).toBe("none");
        expect(lookup(chart).hit(...atAngle(chart, otherAngle))).toEqual({
          index: 10,
          distance: 0,
        });
        svg.dispatch("keydown", { key: "End" });
        doc.frame();
        expect(chart.readout()?.point).toMatchObject({ index: 6, label: "Slice 3" });
        const legendNode = one(root, "axylo-legend");
        for (const i of [1, 2, 3, 4, 5, 6]) chart.legend.setVisible(i, false);
        const reset = one(legendNode, "axylo-legend-reset");
        expect(reset.textContent).toBe("All series hidden. Show all");
        legendNode.dispatch("click", { target: reset });
        expect(other.getAttribute("display")).toBeNull();
        expect(byClass(legendNode, "axylo-legend-reset")).toHaveLength(0);
        chart.legend.toggle(0);
        chart.update({ data: data.slice(0, 8) });
        doc.frame();
        expect(series(svg, "axylo-slice", 0)).toBe(stable);
        expect(stable.getAttribute("display")).toBe("none");
        expect(other.parentNode).toBeNull();
        expect(lookup(chart).hit(...atAngle(chart, 2 * Math.PI - Math.PI / 22))).toEqual({
          index: 7,
          distance: 0,
        });

        chart.update({ data: [] });
        doc.frame();
        const empty = svg.children[0]!;
        expect(empty.textContent).toBe("No data");
        const summary = root.find(
          (n) => n.id === root.children[0]!.getAttribute("aria-describedby"),
        );
        expect(summary?.textContent).toContain("No data.");
        expect(byClass(svg, "axylo-slice")).toHaveLength(0);
        expect(byClass(svg, "axylo-slice-label")).toHaveLength(0);
        expect(lookup(chart).hit(320, 100)).toBeNull();
        expect(chart.readout()).toBeNull();
        expect(focusOutline(svg).getAttribute("d")).toBe("");
        chart.resize(640, 320);
        doc.frame();
        expect(svg.children[0]).toBe(empty);
        expect([empty.getAttribute("x"), empty.getAttribute("y")]).toEqual(["320", "160"]);
        chart.update({ data });
        doc.frame();
        await Promise.resolve();
        expect(empty.parentNode).toBeNull();
        expect(byClass(svg, "axylo-slice")).toHaveLength(8);
        expect(byClass(svg, "axylo-slice-label")).toHaveLength(0);
        expect(lookup(chart).hit(...atAngle(chart, otherAngle))?.index).toBe(9);
        const first = series(svg, "axylo-slice", 0);
        chart.update({ data: [{ label: "A", value: 1 }] });
        doc.frame();
        await Promise.resolve();
        expect(series(svg, "axylo-slice", 0)).toBe(first);
        expect(legendNode.hidden).toBe(true);
        expect(byClass(svg, "axylo-slice-label").map((label) => label.textContent)).toEqual(["A"]);
      } finally {
        chart.destroy();
      }
    },
  );
});
