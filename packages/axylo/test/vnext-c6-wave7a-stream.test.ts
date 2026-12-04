import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { gzipSync } from "node:zlib";
import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { line, lineDriver, type LineOptions } from "../src/charts/line";
import { legend } from "../src/features/chrome";
import type { Diagnostic } from "../src/shell/contracts";
import { internalsOf } from "../src/shell/runtime";
import { AXYLO_CSS } from "../src/theme/css";
import { minifyCss } from "../src/theme/minify";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { sourceGzip9Bytes } = sizeCaps;

class ElementStub extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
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
      },
    });
  }
  override createElement(tag: string) {
    return new ElementStub(this, tag.toUpperCase());
  }
  override createElementNS(ns: string, tag: string) {
    return new ElementStub(this, tag, ns);
  }
  paint() {
    for (const frame of this.frames.splice(0)) frame(0);
  }
}

it("retains the painted y axis, grid and hidden path while a 600-point window slides", async () => {
  const doc = new DocumentStub();
  const x = Float64Array.from({ length: 901 }, (_, i) => i);
  const a = x.map((i) => i % 11);
  const b = x.map((i) => 10 - (i % 11));
  a[900] = 100;
  const format = vi.fn(String);
  const windowAt = (offset: number): LineOptions => ({
    data: {
      x: x.subarray(offset, offset + 600),
      series: [
        { name: "A", values: a.subarray(offset, offset + 600) },
        { name: "B", values: b.subarray(offset, offset + 600) },
      ],
    },
    yFormat: format,
  });
  const chart = line(doc.createElement("div") as unknown as HTMLElement, windowAt(0), {
    size: { width: 659, height: 240 },
    features: [legend()],
  });
  try {
    await chart.ready;
    const live = internalsOf(chart)!;
    const svg = live.svg as unknown as ElementStub;
    const grid = svg.children[1]!.children[0]!;
    const xAxis = svg.children[2]!,
      yAxis = svg.children[3]!,
      marks = svg.children[4]!;
    const ticks = [...yAxis.children],
      paths = [...marks.children];
    expect(ticks.map((t) => [t.textContent, t.getAttribute("y")])).toEqual(
      [0, 2, 4, 6, 8, 10].map((v) => [String(v), String(216 - 20 * v)]),
    );
    chart.legend.toggle(1);
    format.mockClear();
    for (const offset of [1, 2, 99, 100, 220, 300]) {
      chart.update(windowAt(offset));
      // Synchronous fast views must wait for the pending data to acquire a matching frame.
      expect(live.host.viewFast!([100, 200])).toBe(false);
      doc.paint();
      expect(svg.children[1]!.children[0]).toBe(grid);
      expect(grid.getAttribute("d")).toBe(
        "M48,212h599M48,172h599M48,132h599M48,92h599M48,52h599M48,12h599",
      );
      for (const [i, tick] of ticks.entries()) expect(yAxis.children[i]).toBe(tick);
      expect(format).not.toHaveBeenCalled();
      const xLabels = [];
      for (let t = Math.ceil(offset / 100) * 100; t < offset + 600; t += 100)
        // The last label may extend ten pixels past the plot. A digit occupies seven pixels.
        xLabels.push([String(t), String(Math.min(48 + t - offset, 657 - String(t).length * 3.5))]);
      expect(xAxis.children.map((t) => [t.textContent, t.getAttribute("x")])).toEqual(xLabels);
      for (const [s, values] of [a, b].entries()) {
        const path = marks.children[s]!;
        expect(path).toBe(paths[s]);
        expect(path.getAttribute("data-series")).toBe(String(s));
        expect(path.getAttribute("display")).toBe(s ? "none" : null);
        const expected = Array.from(
          { length: 600 },
          (_, i) => (i ? "L" : "M") + (48 + i) + "," + (212 - values[offset + i]! * 20),
        ).join("");
        expect(path.getAttribute("d")).toBe(expected);
      }
    }

    // The newly visible outlier expands the automatic domain, and leaving it contracts the domain.
    chart.update(windowAt(301));
    doc.paint();
    expect(live.host.geometry!()!.yDomain).toEqual([0, 100]);
    expect(yAxis.children.map((t) => t.textContent)).toEqual(["0", "20", "40", "60", "80", "100"]);
    expect(paths[0]!.getAttribute("d")).toMatch(/L647,12$/);

    const reset = windowAt(1);
    chart.update({
      ...reset,
      data: {
        ...reset.data,
        series: [
          { ...reset.data.series[0]!, color: "#123456", dash: "4 2" },
          ...reset.data.series.slice(1),
          { name: "C", values: reset.data.series[1]!.values },
        ],
      },
      xAxis: { ticks: (lo, hi) => [lo, hi], format: (v) => "old" + v },
      xFormat: (v) => "X" + v,
      yFormat: (v) => "Y" + v,
    });
    doc.paint();
    expect(live.host.geometry!()!.yDomain).toEqual([0, 10]);
    expect(xAxis.children.map((t) => t.textContent)).toEqual(["X1", "X600"]);
    expect(yAxis.children.map((t) => t.textContent)).toEqual(["Y0", "Y2", "Y4", "Y6", "Y8", "Y10"]);
    expect(marks.children).toHaveLength(3);
    expect(marks.children[0]!.getAttribute("stroke")).toBe("#123456");
    expect(marks.children[0]!.getAttribute("stroke-dasharray")).toBe("4 2");
    expect(marks.children[1]!.getAttribute("display")).toBe("none");
    expect(marks.children[2]!.getAttribute("data-series")).toBe("2");

    Object.assign(doc.documentElement, { lang: "de-DE" });
    chart.update({
      data: { ...reset.data, series: [reset.data.series[0]!] },
      yDomain: [0, 1],
      xAxis: { ticks: () => [1.5], format: (v) => "t=" + v },
    });
    doc.paint();
    expect(marks.children).toHaveLength(1);
    expect(paths[0]!.getAttribute("stroke-dasharray")).toBeNull();
    expect(xAxis.children.map((t) => t.textContent)).toEqual(["t=1.5"]);
    expect(yAxis.children.map((t) => t.textContent)).toEqual([
      "0",
      "0,2",
      "0,4",
      "0,6",
      "0,8",
      "1",
    ]);
  } finally {
    chart.destroy();
  }
});

const prepare = (xs: number[], ys: number[], strict = false) => {
  const diagnostics: Diagnostic[] = [];
  const result = lineDriver.prepare(
    { data: { x: Float64Array.from(xs), series: [{ values: Float64Array.from(ys) }] }, strict },
    { report: (d) => diagnostics.push(d) },
  );
  return { result, diagnostics };
};

it("validates fresh views including their last x, before reporting y gaps", () => {
  for (const [xs, code] of [
    [[3, 3, Infinity], "AX103"],
    [[1, 2, NaN], "AX103"],
    [[2, 1, 2], "AX108"],
  ] as const) {
    const { result, diagnostics } = prepare([...xs], [NaN, 0, 1]);
    expect(result.ok).toBe(false);
    expect(diagnostics).toMatchObject([{ code, severity: "error", field: "x", index: 2 }]);
  }
  const short = prepare([1, 2, 3], [1, 2]);
  expect(short.result.ok).toBe(false);
  expect(short.diagnostics).toMatchObject([{ code: "AX100", field: "series[0].values", count: 2 }]);
  for (const strict of [false, true]) {
    const { result, diagnostics } = prepare([0, 1, 2], [-3, NaN, 4], strict);
    expect(result.ok).toBe(!strict);
    if (result.ok) expect(result.state).toMatchObject({ gaps: 1, dataYMin: -3, dataYMax: 4 });
    expect(diagnostics).toMatchObject([
      { code: "AX103", severity: "warning", field: "series", count: 1 },
    ]);
  }
});

it("keeps the first signed zero on tied extrema and validates an otherwise empty series list", () => {
  for (const [first, second] of [
    [0, -0],
    [-0, 0],
  ] as const) {
    const { result } = prepare([0, 1, 2], [first, second, 1]);
    if (!result.ok) throw Error("Finite window rejected");
    expect(result.state.dataYMin).toBe(first);
  }
  const diagnostics: Diagnostic[] = [];
  const result = lineDriver.prepare(
    { data: { x: Float64Array.of(0, 0), series: [] } },
    { report: (d) => diagnostics.push(d) },
  );
  expect(result.ok).toBe(false);
  expect(diagnostics).toMatchObject([{ code: "AX108", field: "x", index: 1 }]);
});

it("keeps every finite shuffled x paired with its source y", () => {
  fc.assert(
    fc.property(fc.shuffledSubarray([0, 1, 2, 3, 4, 5], { minLength: 6 }), (xs) => {
      const { result, diagnostics } = prepare(
        xs,
        xs.map((x) => 10 - x),
      );
      expect(diagnostics).toEqual([]);
      if (!result.ok) throw Error("Unique finite x rejected");
      for (let rank = 0; rank < xs.length; rank++)
        expect(lineDriver.readPoint(result.state, rank)?.point).toMatchObject({
          x: rank,
          y: 10 - rank,
          pointIndex: xs.indexOf(rank),
        });
    }),
  );
});

it("contains visually hidden text within the base stylesheet budget", () => {
  expect(AXYLO_CSS).toMatch(
    /\.axylo-visually-hidden\s*\{[^}]*\bcontain:\s*strict\s*!important\s*;/,
  );
  expect(gzipSync(minifyCss(AXYLO_CSS), { level: 9 }).length).toBeLessThanOrEqual(sourceGzip9Bytes["base-css"]);
});
