import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { seamOf } from "../../src/export/contract";
import { sunburst, treemap, type HierarchyNode } from "../../src/hierarchy";
import { hierarchyCss } from "../../src/hierarchy/styles";
import { SUNBURST_DRIVER } from "../../src/hierarchy/sunburst/render";
import { buildHierarchy } from "../../src/hierarchy/tree";
import { FakeElement, fakeTarget } from "./fake-dom";

const KINDS = [
  ["treemap", treemap],
  ["sunburst", sunburst],
] as const;
const plotSize = { width: 960, height: 540 };
const equalLeaves = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: "L" + i, value: 1 }));
const square = { id: "Root", children: [{ id: "Family", children: equalLeaves(1024) }] };

function open(make: typeof treemap, data: HierarchyNode, size = plotSize) {
  const { host, target, doc } = fakeTarget(size);
  const chart = make(target, { title: "Inventory", data });
  const byClass = (name: string) =>
    host.find((e) => e.getAttribute("class")?.split(" ").includes(name) === true)!;
  return {
    host,
    chart,
    doc,
    marks: byClass("axylo-hierarchy-marks"),
    labels: byClass("axylo-hierarchy-labels"),
    plot: byClass("axylo-h-plot"),
    tip: byClass("axylo-h-tip"),
    probe: byClass("axylo-h-paint-probe"),
    svg: host.find((e) => e.tagName === "svg")!,
  };
}

function at(plot: FakeElement, event: string, x: number, y: number) {
  plot.dispatch(event, { clientX: x, clientY: y });
}

const moves = (d: string) => d.match(/M[^M]+/g) ?? [];

describe.each(KINDS)("%s dense marks", (kind, make) => {
  it("cuts at least 80% of SVG elements while retaining every positive mark, label layer and table row", () => {
    const families = kind === "treemap" ? 100 : 50;
    const leaves = families * 100;
    const data = {
      id: "Root",
      children: Array.from({ length: families }, (_, b) => ({
        id: "B" + b,
        children: Array.from({ length: 100 }, (_, i) => ({
          id: "L" + (100 * b + i),
          value: 1 + (i % 17),
        })),
      })),
    };
    const { chart, host, svg, marks, labels } = open(make, data);
    // The old representation had at least one SVG element per leaf, even ignoring its other elements.
    expect(svg.all(() => true).length).toBeLessThanOrEqual(leaves / 5);
    expect(
      marks.children.reduce(
        (n, el) => n + (el.tagName === "rect" ? 1 : moves(el.getAttribute("d")!).length),
        0,
      ),
    ).toBe(families + leaves + Number(kind === "sunburst"));
    expect(labels.children.length).toBeGreaterThan(0);
    expect(seamOf(chart)?.plot).toBe(svg);
    expect(chart.table?.rowCount).toBe(1 + families + leaves);
    expect(chart.table?.headers).toEqual(["Path", "Depth", "Value", "% of Parent", "% of Root"]);
    expect(chart.table?.row(families + leaves)?.slice(0, 3)).toEqual([
      `Root / B${families - 1} / L${leaves - 1}`,
      "2",
      "15",
    ]);
    expect(chart.diagnostics).toEqual([]);
    expect(host.find((e) => e.id.endsWith("-summary"))?.textContent).toContain(
      `${1 + families + leaves} nodes over 3 levels`,
    );
    chart.destroy();
    expect(host.children).toHaveLength(0);
  });

  it("uses individual marks for a sparse view even when the model has thousands of nodes", () => {
    const children = equalLeaves(3000);
    for (let i = 1; i < children.length; i++) children[i]!.value = 0;
    const { marks, chart } = open(make, { id: "Root", children });
    expect(marks.children.map((e) => e.getAttribute("data-node"))).toEqual(
      kind === "treemap" ? ["1"] : ["0", "1"],
    );
    expect(chart.table?.rowCount).toBe(3001);
    chart.destroy();
  });

  it("removes layer isolation after sparse and AX192 redraws", () => {
    const data = { id: "Root", children: [{ id: "Family", children: equalLeaves(8192) }] };
    const { chart, marks } = open(make, data);
    const isolation = () => marks.style.getPropertyValue("will-change");
    const heavy = () => marks.children.some((e) => (e.getAttribute("d")?.length ?? 0) >= 65_536);
    expect(heavy()).toBe(true);
    expect(isolation()).toBe("transform");
    chart.update({ data: { id: "Root", value: 2 } });
    expect(heavy()).toBe(false);
    expect(isolation()).toBe("");
    chart.update({ data });
    expect(isolation()).toBe("transform");
    chart.update({ data: { id: "Root", value: 0 } });
    expect(chart.diagnostics.map((d) => d.code)).toEqual(["AX192"]);
    expect(marks.children).toHaveLength(0);
    expect(isolation()).toBe("");
    chart.destroy();
  });

  it("keeps the same fitted labels, geometry and live paints in the export surface across separator opacity changes", () => {
    const data = {
      id: "Root",
      children: ["A", "B"].map((id) => ({
        id,
        children: Array.from({ length: 160 }, (_, i) => ({
          id: id + i,
          value: i === 159 ? 1e-9 : i + 1,
        })),
      })),
    };
    const { marks, labels, probe, chart, svg } = open(make, data);
    const labelContent = () =>
      labels.children.map((e) => [e.textContent, e.getAttribute("x"), e.getAttribute("y")]);
    const contours = () =>
      marks.children
        .flatMap((e) => {
          const attrs = (k: string) => e.getAttribute(k)!;
          const styles = [
            "fill",
            "stroke",
            "stroke-width",
            "fill-opacity",
            "stroke-linejoin",
            "vector-effect",
          ].map((k) => e.style.getPropertyValue(k));
          if (e.tagName === "rect") {
            const w = attrs("width"),
              h = attrs("height");
            if (+w === 0 || +h === 0) return [];
            return [[...styles, `M${attrs("x")},${attrs("y")}h${w}v${h}h-${w}Z`].join("|")];
          }
          return moves(attrs("d")).map((d) => [...styles, d].join("|"));
        })
        .sort();
    const geometry = contours(),
      text = labelContent(),
      count = marks.children.length;
    expect(count).toBeLessThan(40);
    const fill = "var(--axylo-forced-series, var(--axylo-series-2, var(--axylo-h-series-2)))";
    expect(marks.children.some((e) => e.style.getPropertyValue("fill") === fill)).toBe(true);
    expect(hierarchyCss()).toContain("--axylo-forced-series:CanvasText");
    const seam = seamOf(chart)!;
    // The fake DOM has no CSS cascade. Supply the two widths that CSS reports to the chart.
    let width = 1;
    Object.defineProperty(probe, "clientWidth", { get: () => width });
    expect(seam.plot).toBe(svg);
    expect(marks.children.length).toBeGreaterThan(256);
    const ordinals = marks.children.map((e) => Number(e.getAttribute("data-node")));
    expect(ordinals).toEqual([...ordinals].sort((a, b) => a - b));
    expect(contours()).toEqual(geometry);
    expect(labelContent()).toEqual(text);
    width = 2;
    expect(seam.plot).toBe(svg);
    expect(marks.children).toHaveLength(count);
    expect(contours()).toEqual(geometry);
    chart.destroy();
    expect(seam.plot).toBeNull();
  });
});

describe("dense geometry picking (I1)", () => {
  it("treemap selects a leaf at the half-open tile boundary and drills through the branch header", () => {
    // The 516 × 532 branch gives its 1024 equal children a 512 × 512 square after padding and header.
    // Squarify places 32 tiles of 16 × 16 in the first column, starting at (2, 18).
    const { chart, plot, tip, marks } = open(treemap, square, { width: 516, height: 532 });
    expect(marks.children.some((e) => e.tagName === "path")).toBe(true);
    const hover = vi.fn(),
      select = vi.fn(),
      drill = vi.fn();
    chart.on("hover", hover);
    chart.on("select", select);
    chart.on("drill", drill);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 31 }), fc.integer({ min: 0, max: 15 }), (row, dx) => {
        at(plot, "pointermove", 2 + dx, 18 + 16 * row);
        expect(tip.textContent).toContain("Root / Family / L" + row);
        expect(hover.mock.lastCall?.[0]).toMatchObject({ id: "L" + row, row: row + 2, value: 1 });
      }),
    );
    at(plot, "click", 10, 34);
    expect(select.mock.lastCall?.[0]).toMatchObject({ id: "L1", path: ["Root", "Family", "L1"] });
    expect(chart.focused?.id).toBe("L1");
    expect(chart.drilled.id).toBe("Root");
    at(plot, "pointermove", 516, 34);
    expect(hover.mock.lastCall?.[0]).toBeNull();
    at(plot, "click", 10, 17);
    expect(drill.mock.lastCall?.[0]).toMatchObject({ id: "Family", value: 1024 });
    expect(chart.breadcrumb.map((c) => c.label)).toEqual(["Root", "Family"]);
    expect(chart.focused?.id).toBe("L0");
    plot.dispatch("keydown", { key: "ArrowRight" });
    expect(chart.focused?.id).toBe("L1");
    chart.destroy();
    expect(plot.listenerCount()).toBe(0);
  });

  it("sunburst promotes the exact sliver and clicking its center ascends with focus continuity", () => {
    const { chart, plot, marks } = open(sunburst, square, { width: 516, height: 532 });
    const hover = vi.fn(),
      drill = vi.fn();
    chart.on("hover", hover);
    chart.on("drill", drill);
    // Center (258,266), outer radius 256. The family is a full annulus; each leaf gets 1/1024 turn.
    expect(
      marks.children.some(
        (e) =>
          moves(e.getAttribute("d")!).length === 2 &&
          e.getAttribute("d")!.match(/A/g)?.length === 4,
      ),
    ).toBe(true);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1023 }), fc.integer({ min: 172, max: 255 }), (i, r) => {
        const angle = (2 * Math.PI * (i + 0.5)) / 1024;
        at(plot, "pointermove", 258 + Math.sin(angle) * r, 266 - Math.cos(angle) * r);
        expect(hover.mock.lastCall?.[0]).toMatchObject({ id: "L" + i, row: i + 2, value: 1 });
      }),
    );
    at(plot, "click", 458, 266); // Exactly 3 o'clock opens L256, where L255 ends.
    expect(drill.mock.lastCall?.[0]).toMatchObject({ id: "L256" });
    expect(chart.breadcrumb.map((c) => c.label)).toEqual(["Root", "Family", "L256"]);
    at(plot, "click", 258, 266);
    expect(chart.drilled.id).toBe("Family");
    expect(chart.focused?.id).toBe("L256");
    at(plot, "click", 258, 266);
    expect(chart.drilled.id).toBe("Root");
    expect(chart.focused?.id).toBe("Family");
    chart.destroy();
    expect(plot.listenerCount()).toBe(0);
  });
});

it("rejects sectors too thin for the label padding before measuring text", () => {
  const { doc, target } = fakeTarget(plotSize);
  const m = buildHierarchy(square, "Inventory", { add: () => {} });
  const group = () => target.ownerDocument.createElementNS("http://www.w3.org/2000/svg", "g");
  const measure = vi.fn((s: string) => s.length * 7);
  SUNBURST_DRIVER.render({
    doc: target.ownerDocument,
    model: m,
    root: 0,
    ...doc.plotSize,
    marks: group(),
    labels: group(),
    lineHeight: 14,
    measure,
  });
  // The outer arc is at most 268 × 2π/1024 px, below the 4 px needed even by a zero-width glyph.
  expect(measure.mock.calls.map(([s]) => s)).toEqual(["Root", "Family"]);
});

it("keeps subpixel sunburst slivers around a nearly full ring in input paint order", () => {
  const children = equalLeaves(320);
  children.splice(160, 0, { id: "Large", value: 1e13 });
  const { chart, marks, plot } = open(sunburst, { id: "Root", children });
  const large = marks.children.findIndex((e) => e.getAttribute("data-node") === "161");
  expect(large).toBeGreaterThan(1);
  expect(large).toBeLessThan(marks.children.length - 1);
  const before = marks.children.slice(1, large).flatMap((e) => moves(e.getAttribute("d")!));
  const after = marks.children.slice(large + 1).flatMap((e) => moves(e.getAttribute("d")!));
  expect(before).toHaveLength(160);
  expect(after).toHaveLength(160);
  // Both windings of the almost-full ring use two half arcs; an SVG arc cannot close on itself.
  const ring = marks.children[large]!.getAttribute("d")!;
  expect(ring.match(/ 0 1 1 /g)).toHaveLength(2);
  expect(ring.match(/ 0 1 0 /g)).toHaveLength(2);
  expect(moves(ring)).toHaveLength(2);
  // The first tiny leaf occupies [0, 2π/(10^13+320)). Its projected endpoints round to the same
  // SVG coordinates, but the exact geometry and value remain available through pointer picking.
  const angle = Math.PI / (1e13 + 320),
    r = 200;
  at(plot, "click", 480 + r * Math.sin(angle), 270 - r * Math.cos(angle));
  expect(chart.drilled).toMatchObject({ id: "L0", value: 1 });
  chart.destroy();
});

it("skips the first same-size observer delivery, redraws on resize and disconnects on destroy", () => {
  const { doc, host, target } = fakeTarget({ ...plotSize });
  const disconnect = vi.fn();
  let notify: () => void = () => {
    throw new Error("observer was not installed");
  };
  Object.defineProperty(doc, "defaultView", {
    value: {
      ResizeObserver: class {
        constructor(callback: () => void) {
          notify = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    },
  });
  const chart = treemap(target, { title: "Inventory", data: square });
  const marks = host.find((e) => e.getAttribute("class") === "axylo-hierarchy-marks")!;
  const first = marks.children.at(-1)!;
  notify();
  expect(marks.children.at(-1)).toBe(first);
  doc.plotSize.width += 20;
  notify();
  expect(marks.children.at(-1)!.getAttribute("d")).not.toBe(first.getAttribute("d"));
  chart.destroy();
  expect(disconnect).toHaveBeenCalledOnce();
  notify();
  expect(host.children).toHaveLength(0);
});
