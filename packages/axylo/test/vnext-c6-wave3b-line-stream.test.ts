import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { encodeLinePath, type Domain, type Plot } from "../src/charts/cartesian-core";
import { line, lineDriver, type LineOptions } from "../src/charts/line";
import { regularX } from "../src/features/regular-x";
import { fromRows } from "../src/features/rows";
import { internalsOf } from "../src/shell/runtime";
import type { Diagnostic } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// F5 groups the visible samples (including the two clipping neighbors) by run
// and device column, then keeps the earliest tied extremes in draw order.
function oracle(x: number[], y: number[], xd: Domain, yd: Domain, plot: Plot, dpr: number) {
  const ranks = x.map((_, i) => i).sort((a, b) => x[a]! - x[b]!);
  const lo = ranks.findIndex((i) => x[i]! >= xd[0]);
  let hi = ranks.length - 1;
  while (hi >= 0 && x[ranks[hi]!]! > xd[1]) hi--;
  if (lo < 0 || hi < 0) return "";
  const visible = ranks.slice(Math.max(0, lo - 1), hi + 2);
  const dense = visible.length > 2 * plot.width * dpr;
  const px = (i: number) => plot.left + (x[i]! - xd[0]) * (plot.width / (xd[1] - xd[0]));
  const py = (i: number) =>
    plot.top + plot.height - (y[i]! - yd[0]) * (plot.height / (yd[1] - yd[0]));
  const coord = (v: number) => String(Math.round(v * 10) / 10);
  let result = "",
    pen = "M",
    column = NaN;
  let bucket: number[] = [];
  function flush() {
    if (!bucket.length) return;
    const min = bucket.reduce((a, b) => (y[b]! < y[a]! ? b : a));
    const max = bucket.reduce((a, b) => (y[b]! > y[a]! ? b : a));
    const keep = new Set([bucket[0], min, max, bucket.at(-1)]);
    for (const i of bucket)
      if (keep.has(i)) {
        result += pen + coord(px(i)) + "," + coord(py(i));
        pen = "L";
      }
    bucket = [];
  }
  for (const i of visible) {
    const next = Math.floor(px(i) * dpr);
    if (!dense || next !== column || !Number.isFinite(y[i])) flush();
    if (Number.isFinite(y[i])) bucket.push(i);
    else pen = "M";
    column = next;
  }
  flush();
  return result;
}

const plot = { left: 3.125, top: 7, width: 23, height: 101 };
const yd: Domain = [-25, 30];

describe("device-column witnesses", () => {
  it.each([1, 2])("matches F5 for regular, typed and shuffled X at DPR %i", (dpr) => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: -4, max: 4 }), { minLength: 1, maxLength: 13 }),
        fc.integer({ min: -50, max: 120 }),
        fc.integer({ min: 1, max: 400 }),
        (pattern, from, span) => {
          const xs = Array.from({ length: 241 }, (_, i) => i - 30);
          const ys = xs.map((_, i) =>
            i === 132 ? 99 : i === 133 ? -80 : pattern[i % pattern.length]!,
          );
          const xd: Domain = [from + 0.25, from + span + 0.75];
          for (const gaps of [false, true]) {
            if (gaps) for (const k of [10, 12, 31, 32, 127, 131, 134, 200]) ys[k] = NaN;
            const expected = oracle(xs, ys, xd, yd, plot, dpr);
            for (const x of [
              regularX(-30, 1, xs.length),
              Float64Array.from(xs),
              Int32Array.from(xs),
              Float32Array.from(xs),
            ]) {
              expect(
                encodeLinePath(x, ys, null, x.length, ...xd, ...yd, plot, {}, 0, dpr, !gaps),
              ).toBe(expected);
            }
            const ranks = Uint32Array.from(xs, (_, i) => xs.length - 1 - i);
            expect(
              encodeLinePath(
                xs.slice().reverse(),
                ys.slice().reverse(),
                ranks,
                xs.length,
                ...xd,
                ...yd,
                plot,
                {},
                0,
                dpr,
              ),
            ).toBe(expected);
          }
        },
      ),
      { numRuns: 32 },
    );
  });

  it("preserves row nulls, isolated values, and an empty clipped view", () => {
    const data = fromRows(
      [null, 8, null, NaN, 6].map((v, i) => ({ i, v })),
      { x: "i", y: "v" },
    );
    const y = data.series[0]!.values;
    expect(
      encodeLinePath(data.x, y, null, 5, 0, 4, 0, 10, { left: 0, top: 0, width: 4, height: 10 }),
    ).toBe("M1,2M4,4");
    expect(encodeLinePath(data.x, y, null, 5, 5, 8, 0, 10, plot)).toBe("");
  });

  it("retains a bounded index from the validation pass, including the partial final block", () => {
    const n = 1_000_003;
    const backing = new Float64Array(n).fill(2);
    backing[31] = backing[1024] = -12;
    backing[2047] = backing[2048] = 15;
    backing[n - 1] = 18;
    let reads = 0;
    const values = new Proxy(backing, {
      get(target, key) {
        if (typeof key === "string" && Number.isInteger(+key)) reads++;
        return Reflect.get(target, key, target);
      },
    });
    const x = regularX(0, 1, n);
    const result = lineDriver.prepare({ data: { x, series: [{ values }] } }, { report() {} });
    if (!result.ok) throw Error("dense input rejected");
    expect(result.state).toMatchObject({ dataYMin: -12, dataYMax: 18, gaps: 0 });
    expect(reads).toBe(n);
    const blocks = result.state.indices![0]!;
    expect(blocks.byteLength).toBeLessThan(160 * 1024);
    for (const dpr of [1, 2]) {
      const xd: Domain = [0, n - 1];
      const d = encodeLinePath(
        x,
        values,
        null,
        n,
        ...xd,
        0,
        18,
        { left: 0, top: 0, width: 1, height: 18 },
        result.state,
        0,
        dpr,
        true,
      );
      expect(d).toBe(
        dpr === 1 ? "M0,16L0,30L0,3L1,16L1,0" : "M0,16L0,30L0,3L0.5,16L0.5,16L1,16L1,0",
      );
    }
    expect(reads - n).toBeLessThan(n / 64);
    expect(result.state.indices![0]).toBe(blocks);
  });

  it("reports invalid X before gaps and rejects duplicates with the original input index", () => {
    for (const [xs, code] of [
      [[2, 2, NaN], "AX103"],
      [[1, 4, Infinity], "AX103"],
      [[3, 1, 3], "AX108"],
    ] as const) {
      const diagnostics: Diagnostic[] = [];
      const prepared = lineDriver.prepare(
        { data: { x: Float64Array.from(xs), series: [{ values: [NaN, 0, 1] }] } },
        { report: (d) => diagnostics.push(d) },
      );
      expect(prepared.ok).toBe(false);
      expect(diagnostics).toMatchObject([{ code, severity: "error", field: "x", index: 2 }]);
    }
  });
});

// Add SVG tag names and measurable layout reads to the shared Node DOM fixture.
class ElementStub extends FakeElement {
  get localName() {
    return this.tagName;
  }
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth() {
    (this.ownerDocument as DocumentStub).reads++;
    return 720;
  }
  override get clientHeight() {
    (this.ownerDocument as DocumentStub).reads++;
    return 360;
  }
}
class DocumentStub extends FakeDocument {
  reads = 0;
  frames: FrameRequestCallback[] = [];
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
    return new ElementStub(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new ElementStub(this, tag, ns);
  }
  frame() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

it("commits 300 fresh rolling views and 60 zooms with current marks, axes and readings", async () => {
  const doc = new DocumentStub(),
    root = doc.createElement("div");
  const x = Float64Array.from({ length: 900 }, (_, i) => i);
  const y = Float64Array.from(x, (v) => (v * 13) % 31);
  const options = (offset: number): LineOptions => ({
    data: {
      x: x.subarray(offset, offset + 600),
      series: [{ name: "A", dash: "5 3", values: y.subarray(offset, offset + 600) }],
    },
    xAxis: { ticks: (lo, hi) => [lo, hi] },
    yDomain: [0, 30],
  });
  const chart = line(root as unknown as HTMLElement, options(0));
  try {
    await chart.ready;
    const live = internalsOf(chart)!;
    const svg = live.svg as unknown as ElementStub,
      plot = live.host.geometry!()!.plot;
    const figure = root.children[0]!,
      summary = figure.find((el) => el.id === figure.getAttribute("aria-describedby"))!;
    const clip = svg.children[0]!.children[0]!,
      grid = svg.children[1]!,
      xAxis = svg.children[2]!,
      axis = svg.children[3]!;
    const path = svg.children[4]!.children[0]!,
      ticks = [...xAxis.children];
    const stable = [clip, ...clip.children, grid, ...grid.children, axis, ...axis.children];
    const reads = doc.reads;
    const spies = stable.flatMap((el) => [
      vi.spyOn(el, "getAttribute"),
      vi.spyOn(el, "setAttribute"),
    ]);
    let renders = 0;
    chart.on("render", () => renders++);
    const ys = Array.from(y),
      xs = Array.from(x);
    function check(offset: number, lo: number, hi: number) {
      expect(svg.children[0]!.children[0]).toBe(clip);
      expect(svg.children[1]).toBe(grid);
      expect(svg.children[3]).toBe(axis);
      expect(svg.children[4]!.children[0]).toBe(path);
      expect(xAxis.children[0]).toBe(ticks[0]);
      expect(xAxis.children[1]).toBe(ticks[1]);
      expect(xAxis.children.map((el) => el.textContent)).toEqual([String(lo), String(hi)]);
      expect(path.getAttribute("d")).toBe(
        oracle(
          xs.slice(offset, offset + 600),
          ys.slice(offset, offset + 600),
          [lo, hi],
          [0, 30],
          plot,
          1,
        ),
      );
      expect(path.getAttribute("stroke-dasharray")).toBe("5 3");
      expect(summary.textContent).toBe(
        `Line chart: 1 series, 600 points each, x from ${lo} to ${hi}, y from 0 to 30.`,
      );
      expect(live.host.geometry!()!.xDomain).toEqual([lo, hi]);
      expect(live.table(0, 1).rows).toEqual([[String(offset), String(y[offset])]]);
      expect(live.host.lookup!()!.hit(plot.left, plot.top, "x")?.index).toBe(lo - offset);
      expect(live.readPoint(lo - offset)?.point).toMatchObject({ x: lo, y: y[lo] });
    }
    for (let i = 1; i <= 300; i++) {
      chart.update(options(i));
      doc.frame();
      expect(renders).toBe(i);
      check(i, i, i + 599);
    }
    const last = options(300);
    for (let i = 1; i <= 60; i++) {
      chart.update({ ...last, xDomain: [300 + i, 899 - i] });
      doc.frame();
      expect(renders).toBe(300 + i);
      check(300, 300 + i, 899 - i);
    }
    expect(doc.reads).toBe(reads);
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    const view = vi.fn();
    chart.on("view", view);
    expect(live.host.viewFast!([425, 775])).toBe(true);
    expect(view.mock.calls).toEqual([[[425, 775]]]);
    check(300, 425, 775);
  } finally {
    chart.destroy();
  }
});
