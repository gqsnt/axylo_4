import { expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  encodeLinePath,
  renderXTicks,
  type FrameAxis,
  type Plot,
} from "../src/charts/cartesian-core";
import { line, lineDriver, type LineOptions, type LineState } from "../src/charts/line";
import type { Diagnostic } from "../src/shell/contracts";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override setAttribute(name: string, value: string) {
    super.setAttribute(name, value);
    const doc = this.ownerDocument as Doc;
    if (
      this.tagName === "text" &&
      name === "x" &&
      this.parentNode?.getAttribute("class") === "axylo-axis axylo-x"
    )
      doc.writes++;
    if (this.getAttribute("class") === "axylo-axis axylo-x" && name === "transform") doc.moves++;
  }
}

class Doc extends FakeDocument {
  writes = 0;
  moves = 0;
  private frames: FrameRequestCallback[] = [];
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        devicePixelRatio: 1,
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(tag: string) {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new Node(this, tag, ns);
  }
  paint() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

const size = { width: 720, height: 360 };
const env = { ...size, locale: "en-US", dpr: 1, theme: { values: {}, forcedColors: false } };
const sink = {
  report(d: Diagnostic) {
    throw new Error(d.code);
  },
};
const svgOf = (node: FakeElement) => node as unknown as SVGSVGElement;
const makeSvg = (doc: Doc) => doc.createElementNS("http://www.w3.org/2000/svg", "svg");
const asOptions = (x: ArrayLike<number>, values: ArrayLike<number>): LineOptions => ({
  data: { x, series: [{ values }] },
});

function prepared(
  options: LineOptions,
  prev?: LineState,
  report: (d: Diagnostic) => void = sink.report,
) {
  const result = lineDriver.prepare(options, { report }, prev);
  if (!result.ok) throw new Error("expected drawable input");
  return result.state;
}

function screenTicks(axis: FakeElement) {
  const transform = axis.getAttribute("transform");
  const dx = transform === null ? 0 : Number(/^translate\(([^,]+),0\)$/.exec(transform)?.[1]);
  return axis.children.map((tick) => {
    expect(tick.tagName).toBe("text");
    return { label: tick.textContent, x: Number(tick.getAttribute("x")) + dx };
  });
}

function expectSameTicks(actual: FakeElement, fresh: FakeElement) {
  expect(fresh.getAttribute("transform")).toBeNull();
  expect(screenTicks(actual)).toEqual(screenTicks(fresh));
}

it.each(["stream-w600", "strictly interior", "titled"] as const)(
  "matches every fresh %s frame and its tick mutation budget",
  async (mode) => {
    const fixtures = new URL("../../../bench/ref/spec/v2/fixtures.mjs", import.meta.url);
    const { fixture } = await import(fixtures.href);
    const {
      x: xs,
      ys: [ys],
    } = fixture("line", 600, 1, 300) as { x: Float64Array; ys: [Float64Array] };
    // The six custom ticks stay inside for a full 100-window run. Replacing them
    // shifts their origins by 99 samples, so every changed base has distinct coordinates.
    const interiorTicks = (lo: number) =>
      [120, 190, 260, 330, 400, 470].map((t) => t + 99 * Math.floor((lo - 1) / 100));
    const options = (offset: number): LineOptions => ({
      ...asOptions(xs.subarray(offset, offset + 600), ys.subarray(offset, offset + 600)),
      xAxis:
        mode === "titled"
          ? { label: "Sample" }
          : mode === "strictly interior"
            ? { ticks: interiorTicks }
            : undefined,
    });
    const doc = new Doc(),
      reference = new Doc();
    const chart = line(doc.createElement("div") as unknown as HTMLElement, options(0), { size });
    try {
      await chart.ready;
      const axis = (internalsOf(chart)!.svg as unknown as Node).children[2]!;
      const nodes = [...axis.children];
      const title = mode === "titled" ? nodes.at(-1) : undefined;
      if (title) expect(title.getAttribute("class")).toBe("axylo-axis-title");
      const titleX = title?.getAttribute("x");
      doc.writes = doc.moves = 0;
      const rebases: number[] = [];
      const edgeCorrections: number[] = [];
      for (let offset = 1; offset <= 300; offset++) {
        const current = options(offset),
          before = doc.writes,
          moves = doc.moves;
        chart.update(current);
        doc.paint();
        const svg = makeSvg(reference);
        lineDriver.measureAndRender(prepared(current), env, svgOf(svg), 3);
        expectSameTicks(axis, svg.children[2]!);
        expect(axis.children).toHaveLength(nodes.length);
        for (let i = 0; i < nodes.length; i++) expect(axis.children[i]).toBe(nodes[i]);
        if (title) {
          expect(title.getAttribute("x")).toBe(titleX);
          expect(title.getAttribute("transform")).toBeNull();
          expect(axis.getAttribute("transform")).toBeNull();
        } else if (axis.getAttribute("transform") === null) {
          rebases.push(offset);
        } else {
          expect(doc.moves - moves).toBe(1);
          // The half-pixel clamp releases on the frame after a three-digit tick enters.
          if (doc.writes !== before) {
            expect(doc.writes - before).toBe(1);
            edgeCorrections.push(offset);
          }
        }
      }
      if (title) {
        expect([doc.writes, doc.moves]).toEqual([1800, 0]);
      } else {
        expect(doc.writes).toBeLessThanOrEqual(30);
        expect(rebases).toEqual([1, 101, 201]);
        expect(edgeCorrections).toEqual(mode === "stream-w600" ? [2, 102, 202] : []);
        // Repeated entries share the same six base positions apart from the clamped tick.
        expect([doc.writes, doc.moves]).toEqual([mode === "stream-w600" ? 11 : 18, 297]);
      }
    } finally {
      chart.destroy();
    }
  },
);

const plot: Plot = { left: 48, top: 12, width: 660, height: 320 };
const label = (v: number) => String(v);
const interior: FrameAxis = { ticks: [100, 250, 400], format: label };

it("rebases on clamp, cull, membership, formatter, title, span, plot and DPR changes", () => {
  const doc = new Doc();
  const initial = { plot, x: interior, xDomain: [0, 599] as const, dpr: 1 };
  const shifted = { ...initial, xDomain: [1, 600] as const };
  for (const next of [
    { ...shifted, xDomain: [-199, 400] as const }, // right edge clamps by half a pixel
    { ...shifted, x: { ...interior, ticks: [110, 111, 250] } },
    { ...shifted, x: { ...interior, ticks: [110, 250, 400] } },
    { ...shifted, x: { ...interior, ticks: [250, 100, 400] } },
    { ...shifted, x: { ...interior, format: (v: number) => v.toString() } },
    { ...shifted, x: { ...interior, labels: ["one", "two", "three"] } },
    { ...shifted, x: { ...interior, label: "New title" } },
    { ...shifted, xDomain: [1, 580] as const },
    { ...shifted, dpr: 2 },
    ...(["left", "top", "width", "height"] as const).map((key) => ({
      ...shifted,
      plot: { ...plot, [key]: plot[key] + 1 },
    })),
  ]) {
    const axis = makeSvg(doc),
      fresh = makeSvg(doc);
    renderXTicks(svgOf(axis), initial);
    renderXTicks(svgOf(axis), shifted);
    expect(axis.getAttribute("transform")).not.toBeNull();
    renderXTicks(svgOf(axis), next);
    renderXTicks(svgOf(fresh), next);
    expect(axis.getAttribute("transform")).toBeNull();
    expectSameTicks(axis, fresh);
    if (next.x.label) expect(axis.children.at(-1)!.textContent).toBe(next.x.label);
  }
});

it("keeps the first label at the plot boundary when it fits inside the SVG gutter", () => {
  const doc = new Doc(),
    axis = makeSvg(doc),
    fresh = makeSvg(doc);
  const initial = { plot, x: interior, xDomain: [0, 599] as const, dpr: 1 };
  const atLeft = { ...initial, xDomain: [100, 699] as const };
  renderXTicks(svgOf(axis), initial);
  renderXTicks(svgOf(axis), atLeft);
  renderXTicks(svgOf(fresh), atLeft);
  expect(axis.getAttribute("transform")).not.toBeNull();
  expect(screenTicks(axis)[0]).toEqual({ label: "100", x: plot.left });
  expectSameTicks(axis, fresh);
});

it("never translates away from a clamped or culled base", () => {
  for (const ticks of [
    [100, 599],
    [100, 101, 300],
  ]) {
    const doc = new Doc(),
      axis = makeSvg(doc);
    const draw = (lo: number) =>
      renderXTicks(svgOf(axis), {
        x: { ...interior, ticks },
        xDomain: [lo, lo + 599],
        plot,
        dpr: 1,
      });
    draw(0);
    draw(20);
    expect(axis.getAttribute("transform")).toBeNull();
  }
});

it("slides from a fixed base through reversals and fractional-pixel pans", () => {
  fc.assert(
    fc.property(
      fc.array(fc.integer({ min: -20, max: 20 }), { minLength: 3, maxLength: 20 }),
      (offsets) => {
        const doc = new Doc(),
          axis = makeSvg(doc);
        for (const offset of [0, ...offsets]) {
          const lo = offset / 7;
          const frame = { plot, x: interior, xDomain: [lo, lo + 512] as const, dpr: 2 };
          const fresh = makeSvg(doc);
          renderXTicks(svgOf(axis), frame);
          renderXTicks(svgOf(fresh), frame);
          expectSameTicks(axis, fresh);
        }
      },
    ),
    { numRuns: 20 },
  );
});

// Independently encode the first occurrence of each extremum within each complete block.
function referenceIndex(y: Float64Array) {
  const size = 256;
  const index = new Int32Array(Math.floor(y.length / size));
  for (let j = 0; j < index.length; j++) {
    const start = j * size;
    let low = start,
      high = start,
      finite = true;
    for (let i = start; i < start + size; i++) {
      const v = y[i]!;
      if (!Number.isFinite(v)) finite = false;
      if (v < y[low]!) low = i;
      if (v > y[high]!) high = i;
    }
    index[j] = finite ? ((low - start) << 10) | (high - start) : -1;
  }
  return index;
}

function checkPath(state: LineState, x: Float64Array, y: Float64Array) {
  const svg = makeSvg(new Doc());
  lineDriver.measureAndRender(state, env, svgOf(svg), 3);
  const reference = encodeLinePath(
    x,
    y,
    null,
    x.length,
    ...state.xDomain,
    ...state.yDomain,
    state.plot!,
    undefined,
    0,
    1,
    !state.gaps,
    // A dense solid line is a hairline, which snaps to column centers at DPR 1 too.
    true,
  );
  expect(svg.children[4]!.children[0]!.getAttribute("d")).toBe(
    reference.replace(/M([^ML]+)(?=M|$)/g, "$&L$1"),
  );
}

it.each([false, true])(
  "indexes all 1M irregular samples at a nonzero view offset (gaps=%s)",
  (gaps) => {
    const n = 1_000_000;
    const x = Float64Array.from({ length: n + 4 }, (_, i) => i * 1.5 + (i % 7) / 8).subarray(
      3,
      n + 3,
    );
    const y = x.map((_, i) => (i % 23) - 11);
    if (gaps) for (const i of [31, 32, 1023, 1024, n - 1]) y[i] = NaN;
    const values = new Float64Array(n + 7).fill(Infinity);
    values.set(y, 5);
    const view = values.subarray(5, n + 5);
    const diagnostics: Diagnostic[] = [];
    const state = prepared(asOptions(x, view), undefined, (d) => {
      diagnostics.push(d);
    });
    expect(state.x).toBe(x);
    expect(state.ys[0]).toBe(view);
    expect([state.order, state.dataYMin, state.dataYMax, state.gaps]).toEqual([
      null,
      -11,
      11,
      gaps ? 5 : 0,
    ]);
    expect(diagnostics.map(({ code, field, count }) => [code, field, count])).toEqual(
      gaps ? [["AX103", "series", 5]] : [],
    );
    const index = state.indices![0]!;
    expect(index.byteLength).toBe(15_624);
    expect(Buffer.from(index.buffer).equals(Buffer.from(referenceIndex(view).buffer))).toBe(true);
    checkPath(state, x, y);
  },
);

it("keeps x and y paired after sorting and revalidates replacement views of the same buffers", () => {
  const n = 1_000_000;
  const x = Float64Array.from({ length: n }, (_, i) => i + (i % 7) / 8);
  const y = x.map((_, i) => i % 11);
  const sorted = prepared(asOptions(x, y));
  const reversedX = x.slice().reverse(),
    reversedY = y.slice().reverse();
  const shuffled = prepared(asOptions(reversedX, reversedY), sorted);
  expect(shuffled.order?.length).toBe(n);
  expect(shuffled.indices).toBeUndefined();
  checkPath(shuffled, x, y);
  x[401] = x[400]!;
  const diagnostics: Diagnostic[] = [];
  const result = lineDriver.prepare(
    asOptions(x.subarray(), y.subarray()),
    { report: (d) => diagnostics.push(d) },
    sorted,
  );
  expect(result.ok).toBe(false);
  expect(diagnostics).toMatchObject([{ code: "AX108", field: "x", index: 401 }]);
});

it("preserves diagnostic precedence, strict rejection and the first signed zero on ties", () => {
  const n = 65_543;
  const x = Float64Array.from({ length: n }, (_, i) => i);
  const y = new Float64Array(n);
  y[0] = -0;
  const state = prepared(asOptions(x, y));
  expect(Object.is(state.dataYMin, -0)).toBe(true);
  expect(Object.is(state.dataYMax, -0)).toBe(true);
  const errors = (values: Float64Array) => {
    const ds: Diagnostic[] = [];
    expect(
      lineDriver.prepare({ ...asOptions(x, values), strict: true }, { report: (d) => ds.push(d) })
        .ok,
    ).toBe(false);
    return ds;
  };
  y[n - 1] = -Infinity;
  expect(errors(y)).toMatchObject([
    { code: "AX103", severity: "warning", field: "series", count: 1 },
  ]);
  x[3] = 2;
  for (const bad of [Infinity, -Infinity, NaN]) {
    x[n - 1] = bad;
    expect(errors(y)).toMatchObject([
      { code: "AX103", severity: "error", field: "x", index: n - 1 },
    ]);
  }
  expect(errors(y.subarray(1))).toMatchObject([
    { code: "AX100", field: "series[0].values", count: n - 1 },
  ]);
});

it("visits x beside the first y once per sample and constructs every state field before drawing", () => {
  const n = 65_536,
    xs = Float64Array.from({ length: n }, (_, i) => i);
  let xReads = 0,
    yReads = 0,
    lead = 0;
  const counted = (isX: boolean) =>
    new Proxy(xs, {
      get(target, key) {
        if (typeof key === "string" && /^\d+$/.test(key)) {
          if (isX) xReads++;
          else yReads++;
          lead = Math.max(lead, Math.abs(xReads - yReads));
        }
        return Reflect.get(target, key, target);
      },
    });
  const state = prepared({ ...asOptions(counted(true), counted(false)), xDomain: [0, n - 1] });
  expect([xReads, yReads, lead]).toEqual([n, n, 1]);
  const keys = Object.keys(state);
  expect(keys).toEqual(
    expect.arrayContaining(["delta", "dpr", "formats", "indices", "locale", "plot", "spec"]),
  );
  lineDriver.measureAndRender(state, { ...env, dpr: 2 }, svgOf(makeSvg(new Doc())), 31);
  expect(Object.keys(state)).toEqual(keys);
  expect(Object.keys(prepared(asOptions(xs, xs), state))).toEqual(keys);
});

it("preserves Retina hairlines and device-column centers on an eager indexed view", () => {
  const n = 1_000_000;
  const x = Float64Array.from({ length: n }, (_, i) => i);
  const state = prepared(asOptions(x, x));
  const svg = makeSvg(new Doc());
  lineDriver.measureAndRender(state, { ...env, dpr: 2 }, svgOf(svg), 3);
  const path = svg.children[4]!.children[0]!;
  expect(path.getAttribute("stroke-width")).toBe("1");
  const vertices = Array.from(path.getAttribute("d")!.matchAll(/[ML]([.\d-]+),/g), (m) =>
    Number(m[1]),
  );
  expect(vertices.length).toBeGreaterThan(plot.width * 2);
  // Only the two ends adjoining the viewport boundary can retain unsnapped coordinates.
  expect(vertices.slice(1, -1).every((px) => (px * 4) % 2 === 1)).toBe(true);
});

it("keeps the tenths cache paged across positive and negative label coordinates", async () => {
  vi.resetModules();
  const { coordinate } = await import("../src/charts/cartesian-core");
  const allocations: number[] = [];
  vi.stubGlobal(
    "Array",
    new Proxy(Array, {
      construct(target, args) {
        allocations.push(args[0]);
        return Reflect.construct(target, args);
      },
    }),
  );
  let actual: string[];
  try {
    actual = [102.3, -102.3, 102.4, -102.4, 1638.4].map(coordinate);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(actual).toEqual(["102.3", "-102.3", "102.4", "-102.4", "1638.4"]);
  expect(allocations).toEqual([1024, 1024]);
});
