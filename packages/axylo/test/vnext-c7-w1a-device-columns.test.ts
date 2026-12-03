import fc from "fast-check";
import { expect, it, vi } from "vitest";
import { coordinate, encodeLinePath, type Plot } from "../src/charts/cartesian-core";
import { line, type LineOptions } from "../src/charts/line";
import { stream } from "../src/features/stream";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class SvgNode extends FakeElement {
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
}

class Doc extends FakeDocument {
  private frames: FrameRequestCallback[] = [];
  constructor(dpr: number) {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        devicePixelRatio: dpr,
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
      },
    });
  }
  override createElement(tag: string) {
    return new SvgNode(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new SvgNode(this, tag, ns);
  }
  frame() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

const ranks = (n: number) => Float64Array.from({ length: n }, (_, i) => i);
const target = (doc: Doc) => doc.createElement("div") as unknown as HTMLElement;
const marks = (chart: object) => internalsOf(chart)!.svg.children[4] as unknown as SvgNode;
const widthOf = (path: FakeElement) => path.getAttribute("stroke-width");
const size = { width: 360, height: 240 };

it.each([
  [500, 2, "2"],
  [1999, 2, "2"],
  [2000, 2, "1"],
  [100_000, 1, "2"],
  [100_000, 1.5, "2"],
  [100_000, 2, "1"],
] as const)("paints %i solid samples at DPR %f with width %s", async (n, dpr, expected) => {
  const doc = new Doc(dpr);
  const x = ranks(n);
  const chart = line(target(doc), { data: { x, series: [{ values: x }] } }, { size });
  try {
    await chart.ready;
    expect(widthOf(marks(chart).children[0]!)).toBe(expected);
  } finally {
    chart.destroy();
  }
});

it("recomputes the retained path width on fast zoom and full data or dash updates", async () => {
  const doc = new Doc(2);
  const x = ranks(100_000);
  const y = x.map((i) => i % 11);
  const options = { data: { x, series: [{ values: y }] }, yDomain: [0, 10] } satisfies LineOptions;
  const chart = line(target(doc), options, { size });
  try {
    await chart.ready;
    const path = marks(chart).children[0]!;
    const view = internalsOf(chart)!.host.viewFast!;
    expect(widthOf(path)).toBe("1");
    for (const [hi, expected] of [
      [2998, "2"],
      [2999, "1"],
      [1499, "2"],
    ] as const) {
      expect(view([1000, hi])).toBe(true);
      expect(widthOf(path)).toBe(expected);
    }

    chart.update({ ...options, data: { x, series: [{ values: y, dash: "4 2" }, { values: y }] } });
    doc.frame();
    expect(marks(chart).children.map(widthOf)).toEqual(["2", "1"]);
    const gapped = y.slice();
    gapped[55_555] = NaN;
    chart.update({ ...options, data: { x, series: [{ values: gapped }] } });
    doc.frame();
    expect(widthOf(path)).toBe("2");
    expect(path.getAttribute("d")!.match(/M/g)).toHaveLength(2);
    chart.update(options);
    doc.frame();
    expect(marks(chart).children[0]).toBe(path);
    expect(widthOf(path)).toBe("1");
    Object.assign(doc.defaultView!, { devicePixelRatio: 1 });
    chart.focus(100);
    doc.frame();
    expect(widthOf(path)).toBe("2");
  } finally {
    chart.destroy();
  }
});

it("snaps only the qualified Retina dense solid gap-free path to device-column centers", async () => {
  const xsOf = (d: string) => [...d.matchAll(/[ML](-?[\d.]+),/g)].map((m) => Number(m[1]));
  // A center (col + 0.5) / 2 is an odd number of quarter pixels.
  const centered = (d: string) => xsOf(d).filter((v) => Math.abs((v * 4) % 2) === 1).length;
  const doc = new Doc(2);
  const x = ranks(100_000);
  const y = x.map((i) => i % 11);
  const gapped = y.slice();
  gapped[55_555] = NaN;
  const chart = line(
    target(doc),
    {
      data: { x, series: [{ values: y }, { values: y, dash: "4 2" }] },
      yDomain: [0, 10],
    },
    { size },
  );
  // The gap count is chart-wide, so a gapped series lives in its own chart.
  const holes = line(
    target(doc),
    { data: { x, series: [{ values: gapped }] }, yDomain: [0, 10] },
    { size },
  );
  const thin = line(
    target(doc),
    { data: { x: ranks(1999), series: [{ values: ranks(1999).map((i) => i % 11) }] } },
    { size },
  );
  try {
    await Promise.all([chart.ready, holes.ready, thin.ready]);
    const [solid, dashed] = marks(chart).children.map((p) => p.getAttribute("d")!);
    const holed = marks(holes).children[0]!.getAttribute("d")!;
    expect(marks(chart).children.map(widthOf)).toEqual(["1", "2"]);
    expect(widthOf(marks(holes).children[0]!)).toBe("2");
    const all = xsOf(solid!);
    // Every vertex except the clip-neighbor ends sits on a physical column center.
    expect(centered(solid!)).toBeGreaterThanOrEqual(all.length - 4);
    for (const d of [dashed!, holed]) {
      expect(xsOf(d).every((v) => Math.round(v * 10) / 10 === v)).toBe(true);
      expect(centered(d)).toBeLessThan(xsOf(d).length / 2);
    }
    const thinD = marks(thin).children[0]!.getAttribute("d")!;
    expect(widthOf(marks(thin).children[0]!)).toBe("2");
    expect(xsOf(thinD).every((v) => Math.round(v * 10) / 10 === v)).toBe(true);
    Object.assign(doc.defaultView!, { devicePixelRatio: 1 });
    chart.focus(100);
    doc.frame();
    const flat = marks(chart).children[0]!.getAttribute("d")!;
    expect(widthOf(marks(chart).children[0]!)).toBe("2");
    expect(xsOf(flat).every((v) => Math.round(v * 10) / 10 === v)).toBe(true);
    expect(centered(flat)).toBeLessThan(xsOf(flat).length / 2);
  } finally {
    chart.destroy();
    holes.destroy();
    thin.destroy();
  }
});

it("uses the encoder's strict bucket threshold including clip neighbors", async () => {
  const doc = new Doc(2);
  const x = ranks(2002);
  const chart = line(
    target(doc),
    { data: { x, series: [{ values: x.map(() => 1) }] } },
    {
      size: { width: 560, height: 240 },
    },
  );
  try {
    await chart.ready;
    const live = internalsOf(chart)!;
    expect(live.host.geometry!()!.plot.width).toBe(500);
    const path = marks(chart).children[0]!;
    expect(live.host.viewFast!([1, 2000])).toBe(true);
    expect(widthOf(path)).toBe("1");
    chart.update({
      data: { x: x.subarray(1, 2001), series: [{ values: new Float64Array(2000) }] },
    });
    doc.frame();
    expect(widthOf(path)).toBe("2");
  } finally {
    chart.destroy();
  }
});

it("takes dense streams through the encoder and restores width 2 on every reused sparse chunk", async () => {
  const doc = new Doc(2);
  const x = ranks(2000);
  const y = x.map((i) => i % 11);
  const chart = line(
    target(doc),
    { data: { x, series: [{ values: y }] }, yDomain: [0, 10] },
    {
      size,
      features: [stream({ keep: x.length })],
    },
  );
  try {
    await chart.ready;
    const group = marks(chart);
    chart.stream.appendBatch(x, [y]);
    chart.stream.append(2000, 3);
    expect(group.children.map(widthOf)).toEqual(["1"]);
    chart.stream.append(2001, NaN);
    expect(group.children.map(widthOf)).toEqual(["2"]);
    chart.stream.appendBatch(
      x.map((i) => i + 2002),
      [y],
    );
    expect(group.children.map(widthOf)).toEqual(["1"]);
    chart.resize(1260, 240);
    doc.frame();
    expect(group.children.map(widthOf)).toEqual(["2"]);
    chart.stream.append(4002, 4);
    const chunks = group.children[0]!;
    expect(chunks.tagName).toBe("g");
    expect(chunks.children.length).toBeGreaterThan(1);
    expect(new Set(chunks.children.map(widthOf))).toEqual(new Set(["2"]));
    chart.resize(size.width, size.height);
    doc.frame();
    expect(group.children.map(widthOf)).toEqual(["1"]);
  } finally {
    chart.destroy();
  }
});

type Domain = readonly [number, number];
type Vertex = readonly [command: string, x: number, y: number];
const tenth = (v: number) => Math.round(v * 10) / 10;

// Linear source scan, with no index, binary search, or shared projection/formatting helpers.
function envelope(
  x: Float64Array,
  y: Float64Array,
  [x0, x1]: Domain,
  [y0, y1]: Domain,
  plot: Plot,
  dpr: number,
) {
  const lo = x.findIndex((v) => v >= x0);
  let last = x.length - 1;
  while (last >= 0 && x[last]! > x1) last--;
  const kx = plot.width / (x1 - x0),
    ky = plot.height / (y1 - y0);
  const px = (i: number) => plot.left + (x[i]! - x0) * kx;
  const kept: number[] = [],
    original: Vertex[] = [];
  let command = "M";
  let run: number[] = [];
  let column = NaN;
  function flush() {
    if (!run.length) return;
    const low = run.reduce((a, b) => (y[b]! < y[a]! ? b : a));
    const high = run.reduce((a, b) => (y[b]! > y[a]! ? b : a));
    for (const rank of [...new Set([run[0]!, low, high, run.at(-1)!])].sort((a, b) => a - b)) {
      const sourceX = tenth(px(rank));
      const sourceY = tenth(plot.top + plot.height - (y[rank]! - y0) * ky);
      original.push([command, sourceX, sourceY]);
      kept.push(rank);
      command = "L";
    }
    run = [];
  }
  for (let i = Math.max(0, lo - 1); i <= Math.min(x.length - 1, last + 1); i++) {
    if (!Number.isFinite(y[i])) {
      flush();
      command = "M";
    } else {
      const next = Math.floor(px(i) * dpr);
      if (next !== column) flush();
      column = next;
      run.push(i);
    }
  }
  flush();
  const snapped = original.map(([cmd, xx, yy], i): Vertex => {
    const rank = kept[i]!;
    const crossesLeft = cmd === "L" && kept[i - 1]! < lo;
    const crossesRight = original[i + 1]?.[0] === "L" && kept[i + 1]! > last;
    const edge = rank <= lo || rank >= last || crossesLeft || crossesRight;
    return [cmd, edge ? xx : (Math.floor(px(rank) * dpr) + 0.5) / dpr, yy];
  });
  return { snapped, original };
}

const vertices = (path: string): Vertex[] =>
  Array.from(path.matchAll(/([ML])([^,]+),([^ML]+)/g), ([, cmd, x, y]) => [
    cmd!,
    Number(x),
    Number(y),
  ]);
const diagonals = (points: Vertex[]) =>
  points.filter(
    ([cmd, x, y], i) => cmd === "L" && x !== points[i - 1]![1] && y !== points[i - 1]![2],
  ).length;

it("keeps every selected rank in order across gaps and clipped edges at device-column centers", () => {
  const x = ranks(100_000);
  const yd = [0, 100_003] as const;
  fc.assert(
    fc.property(
      fc.integer({ min: 100, max: 9000 }),
      fc.integer({ min: 1, max: 100_002 }),
      fc.constantFrom(1, 1.5, 2, 2.5, 3),
      fc.boolean(),
      (offset, stride, dpr, indexed) => {
        // 100003 is prime, so each y identifies its source rank after our unit y projection.
        const y = x.map((i) => (stride * i) % 100_003);
        y.fill(NaN, 32_767, 32_770);
        y[66_666] = Infinity;
        y[66_668] = -Infinity;
        const xd = [offset + 0.25, 99_999 - offset - 0.75] as const;
        const plot = { left: 47.125, width: 659.75, top: 0, height: yd[1] };
        const path = encodeLinePath(
          x,
          y,
          null,
          x.length,
          ...xd,
          ...yd,
          plot,
          indexed ? {} : undefined,
          0,
          dpr,
          false,
          true,
        );
        const actual = vertices(path);
        const expected = envelope(x, y, xd, yd, plot, dpr);
        expect(actual).toEqual(expected.snapped);
        expect(actual.filter(([cmd]) => cmd === "M")).toHaveLength(4);
      },
    ),
    { numRuns: 20 },
  );
});

it("removes more than half of the first zoom step's diagonals for 100k Retina waveforms", () => {
  const x = ranks(100_000);
  const plot = { left: 48, top: 12, width: 660, height: 320 };
  const xd = [5500, 94_499] as const;
  const yd = [30, 70] as const;
  fc.assert(
    fc.property(fc.integer({ min: 0, max: 3141 }), (milliradians) => {
      // Same frequencies, amplitudes, first zoom step and plot size as the reference zoom-1x100k workload.
      const phase = milliradians / 1000;
      const y = x.map((i) => 50 + 14 * Math.sin(i / 11 + phase) + 6 * Math.cos(i / 29 + phase));
      const expected = envelope(x, y, xd, yd, plot, 2);
      const actual = vertices(
        encodeLinePath(x, y, null, x.length, ...xd, ...yd, plot, {}, 0, 2, true, true),
      );
      expect(actual).toEqual(expected.snapped);
      expect(diagonals(actual)).toBeLessThan(diagonals(expected.original) / 2);
    }),
    { numRuns: 12 },
  );
});

it("formats every cached tenth and its negative identically", () => {
  for (let t = 0; t < 16_384; t++) {
    for (const v of [(t + 0.49) / 10, -(t + 0.49) / 10]) {
      if (coordinate(v) !== String(tenth(v))) throw new Error("Incorrect coordinate for " + v);
    }
  }
});

it("allocates a 1024-entry page only on first access to that page", async () => {
  vi.resetModules();
  const fresh = await import("../src/charts/cartesian-core");
  const sizes: number[] = [];
  vi.stubGlobal(
    "Array",
    new Proxy(Array, {
      construct(target, args) {
        sizes.push(args[0]);
        return Reflect.construct(target, args);
      },
    }),
  );
  try {
    for (const v of [0, 102.3, -102.3, 102.4, 204.7, 1638.4, Infinity, NaN]) fresh.coordinate(v);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(sizes).toEqual([1024, 1024]);
});
