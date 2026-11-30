import fc from "fast-check";
import { afterEach, expect, it, vi } from "vitest";
import { encodeLinePath } from "../src/charts/cartesian-core.js";
import {
  line,
  lineDriver,
  type LineHost,
  type LineOptions,
  type LineState,
  type LineStreamDelta,
} from "../src/charts/line.js";
import { toCsv, toSvgString } from "../src/export.js";
import { stream, type StreamCapability } from "../src/features/stream.js";
import { zoom } from "../src/features/zoom.js";
import type { RenderEnv } from "../src/shell/contracts.js";
import { mount as mountShell } from "../src/shell/index.js";
import { internalsOf, lookupOf } from "../src/shell/runtime.js";

class Node {
  readonly children: Node[] = [];
  readonly attrs = new Map<string, string>();
  parentNode: Node | null = null;
  id = "";
  clientHeight = 300;
  isConnected = true;
  private content = "";
  constructor(
    readonly localName: string,
    readonly ownerDocument: Doc,
  ) {}
  get tagName(): string {
    return this.localName;
  }
  get lastElementChild(): Node | null {
    return this.children.at(-1) ?? null;
  }
  get textContent(): string {
    return this.content;
  }
  set textContent(value: string) {
    this.ownerDocument.mutations++;
    this.content = value;
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  getAttribute(key: string): string | null {
    return this.attrs.get(key) ?? null;
  }
  hasAttribute(key: string): boolean {
    return this.attrs.has(key);
  }
  setAttribute(key: string, value: string): void {
    this.ownerDocument.mutations++;
    this.attrs.set(key, value);
  }
  removeAttribute(key: string): void {
    this.ownerDocument.mutations++;
    this.attrs.delete(key);
  }
  append(...nodes: Node[]): void {
    for (const node of nodes) this.insertBefore(node, null);
  }
  insertBefore(node: Node, ref: Node | null): void {
    this.ownerDocument.mutations++;
    node.parentNode = this;
    this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, node);
  }
  remove(): void {
    if (!this.parentNode) return;
    this.ownerDocument.mutations++;
    this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  addEventListener(): void {}
  removeEventListener(): void {}
  focus(): void {}
  get clientWidth(): number {
    return this.ownerDocument.width;
  }
  getBoundingClientRect(): { width: number; height: number } {
    return { width: this.clientWidth, height: this.clientHeight };
  }
  matches(selector: string): boolean {
    if (selector.startsWith("[")) return this.hasAttribute(selector.slice(1, -1));
    const [tag, cls] = selector.split(".");
    return (
      selector === "*" ||
      ((!tag || tag === this.localName) &&
        (!cls || (this.getAttribute("class") ?? "").split(" ").includes(cls)))
    );
  }
  closest(selectors: string): Node | null {
    for (let el: Node | null = this; el; el = el.parentNode)
      if (selectors.split(", ").some((selector) => el!.matches(selector))) return el;
    return null;
  }
  querySelectorAll(selectors: string): Node[] {
    const descendants = this.children.flatMap((child) => [child, ...child.querySelectorAll("*")]);
    return descendants.filter((child) =>
      selectors.split(", ").some((selector) => {
        const [ancestor, tag] = selector.split(" ");
        return tag
          ? child.matches(tag) && !!child.parentNode?.closest(ancestor!)
          : child.matches(ancestor!);
      }),
    );
  }
  querySelector(selector: string): Node | null {
    const clip = /^\[id="([^"]+)"\] rect$/.exec(selector);
    return clip
      ? (this.querySelectorAll("clipPath").find((node) => node.id === clip[1])?.children[0] ?? null)
      : (this.querySelectorAll(selector)[0] ?? null);
  }
  cloneNode(deep: boolean): Node {
    const copy = new Node(this.localName, this.ownerDocument);
    for (const [key, value] of this.attrs) copy.attrs.set(key, value);
    copy.id = this.id;
    copy.content = this.content;
    if (deep) copy.append(...this.children.map((child) => child.cloneNode(true)));
    return copy;
  }
}

class Doc {
  mutations = 0;
  color = "rgb(20, 30, 40)";
  readonly documentElement = new Node("html", this);
  private frames: (() => void)[] = [];
  constructor(readonly width: number) {}
  readonly defaultView = {
    getComputedStyle: (node: Node) => ({
      getPropertyValue: (key: string) => {
        const value = node.getAttribute(key) ?? "";
        return key === "stroke" && value.startsWith("var(") ? this.color : value;
      },
    }),
    requestAnimationFrame: (callback: () => void) => this.frames.push(callback),
    cancelAnimationFrame() {},
    XMLSerializer: class {
      serializeToString(node: Node): string {
        const attrs = [...node.attrs].map(([key, value]) => ` ${key}="${value}"`).join("");
        return `<${node.localName}${attrs}>${node.textContent}${node.children.map((child) => this.serializeToString(child)).join("")}</${node.localName}>`;
      }
    },
  };
  createElement(tag: string): Node {
    return new Node(tag, this);
  }
  createElementNS(_ns: string, tag: string): Node {
    return this.createElement(tag);
  }
  frame(): void {
    for (const callback of this.frames.splice(0)) callback();
  }
}

interface Stroke {
  series: string;
  polylines: number[][];
}
const adapter = "../../../bench/src/adapters/axylo-common.js";
const bench: {
  svgStrokes(
    root: Node,
    style: (path: Node) => { stroke: string; fill: string },
  ): {
    plot: { x: number; y: number; width: number; height: number } | null;
    strokes: Stroke[];
  };
  parsePolylines(d: string): number[][] | null;
  vnextMarkCount(svg: Node, kind: string): number;
  wrapLineDriver(base: typeof lineDriver): {
    driver: typeof lineDriver;
    newestX(): number;
    xDomain(): readonly [number, number] | null;
  };
} = await import(adapter);

const epoch = 1_700_000_000_000;
const time = (i: number): number => epoch + i * 60_000;
const xs = (n: number, from = 0): Float64Array =>
  Float64Array.from({ length: n }, (_, i) => time(from + i));
const ys = (n: number, value = 3): Float64Array => new Float64Array(n).fill(value);
const data = (n: number): LineOptions["data"] => ({
  x: xs(n),
  series: [{ name: "A", values: ys(n) }],
});
const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const destroy of cleanup.splice(0)) destroy();
});

function mount(keep: number, options: LineOptions, width = 640) {
  const doc = new Doc(width);
  const root = doc.createElement("div");
  let host!: LineHost;
  const chart = line(root as unknown as HTMLElement, options, {
    features: [
      stream({ keep }),
      zoom(),
      {
        id: "probe",
        setup(h: LineHost) {
          host = h;
        },
      },
    ],
  });
  cleanup.push(() => chart.destroy());
  const inner = internalsOf(chart)!;
  const svg = inner.svg as unknown as Node;
  return {
    chart,
    doc,
    root,
    svg,
    inner,
    series: () => svg.children[4]!,
    host,
    state: () => inner.state() as LineState,
  };
}

function canonical(series: Node, width = 1): void {
  expect(
    series.children.map((path) => [
      path.localName,
      path.getAttribute("class"),
      path.getAttribute("data-series"),
      path.getAttribute("stroke-width"),
    ]),
  ).toEqual(Array.from({ length: width }, (_, s) => ["path", "axylo-line", String(s), "2"]));
}
function feedStart(chart: { stream: StreamCapability }, seed: LineOptions["data"]): void {
  chart.stream.appendBatch(
    seed.x,
    seed.series.map((s) => s.values),
  );
}
function delta(x: number[], y: number[]): LineStreamDelta {
  return {
    x: Float64Array.from(x),
    series: [Float64Array.from(y)],
    count: x.length,
    xMin: x[0]!,
    xMax: x.at(-1)!,
    yMin: 0,
    yMax: 10,
  };
}

it.each([undefined, -937016482])(
  "keeps exact finite extrema across gaps, plateaus and oversized batches (seed %s)",
  (seed) => {
    const column = fc.oneof(
      fc.integer({ min: -12, max: 12 }),
      fc.constantFrom(NaN, Infinity, -Infinity),
    );
    const samples = fc.tuple(column, column);
    const runs = fc.array(
      fc.oneof(
        fc.array(samples, { minLength: 1, maxLength: 38 }),
        fc
          .integer({ min: 1, max: 45 })
          .map((n) => Array.from({ length: n }, (_, i) => [i, -i] as const)),
        fc
          .tuple(fc.integer({ min: 1, max: 39 }), samples)
          .map(([n, point]) => Array.from({ length: n }, () => point)),
      ),
      { minLength: 1, maxLength: 20 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 40 }), runs, (keep, batches) => {
        const ring: (readonly [number, number])[] = [];
        let observed!: LineStreamDelta;
        let offset = 0;
        const host = {
          options: () => ({ data: { x: [], series: [{ values: [] }, { values: [] }] } }),
          submit(d: LineStreamDelta, next: () => LineOptions) {
            observed = d;
            next();
          },
        } as unknown as LineHost;
        const cap = stream({ keep }).setup(host).capability;
        for (const batch of batches) {
          if (batch.length === 1) cap.append(time(offset), ...batch[0]!);
          else
            cap.appendBatch(xs(batch.length, offset), [
              batch.map((p) => p[0]),
              batch.map((p) => p[1]),
            ]);
          offset += batch.length;
          ring.push(...batch);
          ring.splice(0, Math.max(0, ring.length - keep));
          const finite = ring.flat().filter(Number.isFinite);
          expect(observed.count).toBe(ring.length);
          expect(observed.x.subarray(0, observed.count)).toEqual(
            xs(ring.length, offset - ring.length),
          );
          expect(observed.yMin).toBe(Math.min(...finite));
          expect(observed.yMax).toBe(Math.max(...finite));
          for (let s = 0; s < 2; s++)
            expect(Array.from(observed.series[s]!.subarray(0, ring.length))).toEqual(
              ring.map((p) => p[s]),
            );
        }
      }),
      { numRuns: 1000, seed },
    );
  },
);

it("keeps the preferred signed zero until it expires from either deque", () => {
  let observed!: LineStreamDelta;
  const host = {
    options: () => ({ data: { x: [], series: [{ values: [] }] } }),
    submit(d: LineStreamDelta) {
      observed = d;
    },
  } as unknown as LineHost;
  const cap = stream({ keep: 3 }).setup(host).capability;
  const check = (lo: number, hi: number) => {
    expect(observed.yMin).toBe(lo);
    expect(observed.yMax).toBe(hi);
  };
  cap.appendBatch(xs(3), [[0, -0, 0]]);
  check(-0, 0);
  cap.append(time(3), NaN);
  check(-0, 0);
  cap.append(time(4), 0);
  check(0, 0);
  cap.appendBatch(xs(3, 5), [[-0, 0, -0]]);
  check(-0, 0);
  cap.append(time(8), Infinity);
  check(-0, 0);
  cap.append(time(9), -0);
  check(-0, -0);
});

it.each(["ticks", "format", "diagnostic", "fallback"] as const)(
  "keeps the newest stream commit when %s synchronously appends",
  async (callback) => {
    const keep = 64;
    const initial = data(keep);
    let append: (() => void) | undefined;
    const reenter = () => {
      const next = append;
      append = undefined;
      next?.();
    };
    const drawnDomains: number[] = [];
    const options: LineOptions = {
      data: initial,
      yDomain: callback === "fallback" ? undefined : [0, 10],
      xAxis: {
        ticks(lo, hi) {
          drawnDomains.push(hi);
          if (callback === "ticks") reenter();
          return [lo, hi];
        },
        format(value) {
          if (callback === "format") reenter();
          return String(value);
        },
      },
    };
    const { chart, doc, inner, root, series, state, svg } = mount(keep, options);
    await chart.ready;
    feedStart(chart, initial);
    chart.stream.append(time(64), 4);
    const irregular = callback === "diagnostic";
    const last = irregular ? 69 : 68;
    const outerY = callback === "diagnostic" || callback === "fallback" ? NaN : 4;
    if (callback === "fallback" || callback === "diagnostic") {
      chart.on("diagnostic", (detail) => {
        if ((detail as { code: string }).code === "AX103") reenter();
      });
    }
    append = () => {
      chart.stream.append(time(66), 5);
      chart.stream.appendBatch([time(67), time(last)], [[6, 7]]);
    };
    // The fallback case calls its listener from prepare, during FIFO replay after a full render.
    if (callback === "fallback") chart.update(options);
    chart.stream.append(time(65), outerY);
    if (callback === "fallback") {
      doc.frame();
      await Promise.resolve();
      doc.frame();
      doc.frame();
      doc.frame();
    }

    const verify = (first: number, end: number, y: number, chunked: boolean) => {
      const { plot, xDomain, yDomain, x, ys, n } = state();
      expect(xDomain).toEqual([time(first), time(end)]);
      expect(x[n - 1]).toBe(time(end));
      expect(ys[0]![n - 1]).toBe(y);
      expect(svg.children[2]!.children.map((node) => node.textContent)).toEqual(
        xDomain.map(String),
      );
      expect(inner.table(0, keep).rows.at(-1)?.[1]).toBe(String(y));
      chart.focus(keep - 1);
      expect(chart.readout()?.point).toMatchObject({ x: time(end), y });
      const encoded = encodeLinePath(x, ys[0]!, null, n, ...xDomain, ...yDomain, plot!);
      if (chunked) {
        expect(series().children[0]!.localName).toBe("g");
        const actual = bench.svgStrokes(root, (path) => ({
          fill: path.getAttribute("fill")!,
          stroke: path.getAttribute("stroke")!,
        }));
        const tail = actual.strokes[0]!.polylines.at(-1)!.slice(-2);
        const expected = bench.parsePolylines(encoded)!.at(-1)!.slice(-2);
        expect(Math.abs(tail[0]! - expected[0]!)).toBeLessThanOrEqual(0.15);
        expect(tail[1]).toBe(expected[1]);
      } else {
        canonical(series());
        expect(series().children[0]!.getAttribute("d")).toBe(encoded);
      }
    };
    expect(drawnDomains.slice(-3)).toEqual([65, 66, last].map(time));
    verify(5, last, 7, callback === "ticks" || callback === "format");
    const bank = state().x;
    const committed = Array.from(bank);
    chart.stream.append(time(last + 1), 8);
    if (callback === "fallback") doc.frame();
    expect(Array.from(bank)).toEqual(committed);
    verify(6, last + 1, 8, callback !== "fallback");
  },
);

it("validates external active prefixes, preserves explicit Y clipping, and collapses accepted replacements", async () => {
  const initial = data(64);
  const { chart, host, series, state, doc } = mount(64, { data: initial });
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(time(64), 3);
  const group = series().children[0]!;
  expect(group.localName).toBe("g");
  const before = state().x;
  const reject = vi.fn(() => ({ data: { x: [0], series: [{ values: [] }] } }));
  for (const bad of [
    delta([1, 3, 2, 4], [3, 3, 3, 3]),
    delta([1, NaN, 4], [3, 3, 3]),
    delta([1, 2, 4], [3, Infinity, 3]),
    delta([1, 2, 4], [3, 50, 3]),
  ]) {
    // Forged metadata and plausible summaries cannot suppress scans of the active columns.
    host.submit({ ...bad, yMin: 3, yMax: 3, ...{ trusted: true, appended: 1 } }, reject);
    expect(state().x).toBe(before);
    expect(series().children[0]).toBe(group);
  }
  expect(reject).toHaveBeenCalledTimes(4);

  host.submit(
    { ...delta([1, 2, 4, NaN], [3, 3.1, 3, Infinity]), count: 3, xMax: 4, yMin: 3, yMax: 3.1 },
    reject,
  );
  canonical(series());
  expect(state().dataYMax).toBe(3.1);
  chart.update({ data: initial, yDomain: [0, 10] });
  doc.frame();
  const external = delta([1, 2, 3], [-20, 4, 50]);
  host.submit(external, reject);
  expect(reject).toHaveBeenCalledTimes(4);
  expect(state().dataYMin).toBe(-20);
  expect(state().dataYMax).toBe(50);
  chart.update({ data: { x: external.x, series: [{ values: external.series[0]! }] } });
  expect(state().yDomain[0]).toBeLessThanOrEqual(-20);
  expect(state().yDomain[1]).toBeGreaterThanOrEqual(50);
});

it("validates same-mount submissions from a host outside the line mount", async () => {
  const keep = 4;
  const initial = data(keep);
  const { chart, host, state, series } = mount(keep, { data: initial });
  await chart.ready;
  const before = state().x;
  const fallback = vi.fn(() => ({ data: { x: [0], series: [{ values: [] }] } }));
  const otherHost: LineHost = {
    ...host,
    submit(delta) {
      delta.series[0]![1] = 50;
      host.submit(delta, fallback);
    },
  };
  stream({ keep })
    .setup(otherHost)
    .capability.appendBatch(initial.x, [ys(keep)]);
  expect(fallback).toHaveBeenCalledOnce();
  expect(state().x).toBe(before);
  canonical(series());
});

it.each([false, true])(
  "streams a 600-point public mount with the adapter wrapper enabled=%s",
  async (wrapped) => {
    const keep = 600;
    const initial = data(keep);
    const doc = new Doc(800);
    const root = doc.createElement("div");
    const createLookup = vi.fn(lineDriver.createLookup!);
    const base = { ...lineDriver, createLookup };
    const tracker = bench.wrapLineDriver(base);
    const options: LineOptions = { data: initial };
    const chart = mountShell(root as unknown as HTMLElement, wrapped ? tracker.driver : base, {
      options: { ...options },
      features: [stream({ keep })],
    });
    cleanup.push(() => chart.destroy());
    await chart.ready;
    const inner = internalsOf(chart)!;
    const svg = inner.svg as unknown as Node;
    const series = svg.children[4]!;
    feedStart(chart, initial);
    canonical(series);
    for (let i = keep; i < keep + 300; i++) {
      chart.stream.append(time(i), 3);
      const group = series.children[0]!;
      expect(group.localName).toBe("g");
      expect(group.children.length).toBeLessThanOrEqual(Math.ceil(keep / 32) + 2);
      expect(inner.readPoint(keep - 1)?.point).toMatchObject({ x: time(i) });
      if (wrapped) {
        expect(tracker.newestX()).toBe(time(i));
        expect(tracker.xDomain()).toEqual([time(i - keep + 1), time(i)]);
      }
    }
    expect(createLookup).toHaveBeenCalledTimes(0);
  },
);

it("translates short windows with fractional-step scale jitter without exceeding the rounding budget", async () => {
  const keep = 12;
  const step = 0.1;
  const initial = {
    x: Float64Array.from({ length: keep }, (_, i) => i * step),
    series: [{ values: ys(keep) }],
  };
  const { chart, root, series, state } = mount(keep, { data: initial, yDomain: [0, 10] });
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(keep * step, 4);
  const group = series().children[0]!;
  expect(group.localName).toBe("g");
  expect(group.children[0]!.getAttribute("stroke-width")).toBe("2");
  for (let i = keep + 1; i <= 325; i++) {
    chart.stream.append(i * step, i % 10);
    expect(series().children[0]).toBe(group);
    expect(group.children.length).toBeLessThanOrEqual(Math.ceil(keep / 32) + 2);
    const { plot, xDomain, yDomain, x, ys, n } = state();
    const want = bench.parsePolylines(
      encodeLinePath(x, ys[0]!, null, n, ...xDomain, ...yDomain, plot!),
    )![0]!;
    const actual = bench.svgStrokes(root, (path) => ({
      fill: path.getAttribute("fill")!,
      stroke: path.getAttribute("stroke")!,
    }));
    const seen = new Map<number, [number, number]>();
    for (const vertices of actual.strokes[0]!.polylines) {
      for (let at = 0; at < vertices.length; at += 2) {
        const px = vertices[at]!;
        const rank = Math.round(((px - plot!.left) * (keep - 1)) / plot!.width);
        if (rank >= 0 && rank < keep) seen.set(rank, [px, vertices[at + 1]!]);
      }
    }
    expect(seen.size).toBe(keep);
    for (let rank = 0; rank < keep; rank++) {
      const [px, py] = seen.get(rank)!;
      expect(Math.abs(px - want[2 * rank]!)).toBeLessThanOrEqual(0.15);
      expect(py).toBe(want[2 * rank + 1]);
    }
  }
});

it("collapses when an almost equal tiny slope would move visible points by more than a tenth", async () => {
  const keep = 4;
  const step = 1e12;
  const initial = { x: [0, step, 2 * step, 3 * step], series: [{ values: ys(keep) }] };
  const { chart, series } = mount(keep, { data: initial });
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(4 * step, 3);
  expect(series().children[0]!.localName).toBe("g");
  chart.stream.append(6 * step, 3);
  canonical(series());
});

it("returns the same visible vertices and gap-separated segments through 1,100 translations", async () => {
  const keep = 128;
  const sample = (i: number, s: number): number => {
    if ((i + s * 13) % 37 < 3 || (i >= 300 && i < 450 && s === 1))
      return [NaN, Infinity, -Infinity][i % 3]!;
    return (i * (s + 3)) % 11;
  };
  const initial = {
    x: xs(keep),
    series: [0, 1].map((s) => ({
      values: Float64Array.from({ length: keep }, (_, i) => sample(i, s)),
    })),
  };
  const { chart, root, svg, series, state } = mount(keep, { data: initial, yDomain: [0, 10] }, 271);
  await chart.ready;
  feedStart(chart, initial);
  let i = keep - 1;
  for (let update = 0; update < 1100; update++) {
    if (update % 67 === 1) {
      const start = i + 1;
      chart.stream.appendBatch(
        xs(7, start),
        [0, 1].map((s) => xs(7).map((_, k) => sample(start + k, s))),
      );
      i += 7;
    } else {
      i++;
      chart.stream.append(time(i), sample(i, 0), sample(i, 1));
    }
    expect(series().children.map((g) => g.getAttribute("data-series"))).toEqual(["0", "1"]);
    for (const g of series().children)
      expect(g.children.length).toBeLessThanOrEqual(Math.ceil(keep / 32) + 2);
    const actual = bench.svgStrokes(root, (p) => ({
      fill: p.getAttribute("fill")!,
      stroke: p.getAttribute("stroke")!,
    }));
    const { plot, xDomain, yDomain } = state();
    expect(actual.plot).toEqual({
      x: plot!.left,
      y: plot!.top,
      width: plot!.width,
      height: plot!.height,
    });
    expect(bench.vnextMarkCount(svg, "line")).toBe(
      series()
        .querySelectorAll("path")
        .filter((p) => p.getAttribute("d")!.length > 2).length,
    );
    for (let s = 0; s < 2; s++) {
      const x = xs(keep, i - keep + 1);
      const y = Float64Array.from({ length: keep }, (_, k) => sample(i - keep + 1 + k, s));
      const expected =
        bench.parsePolylines(encodeLinePath(x, y, null, keep, ...xDomain, ...yDomain, plot!)) ?? [];
      const lines = actual.strokes.find((stroke) => stroke.series === String(s))?.polylines ?? [];
      // The encoder and transform each round to tenths. Key the clipped witnesses by their source rank.
      const visible = (polylines: number[][]) => {
        const vertices = new Map<number, [number, number]>();
        const edges: number[] = [];
        for (const poly of polylines) {
          let previous = -1;
          for (let k = 0; k < poly.length; k += 2) {
            const px = poly[k]!;
            const rank = Math.round(((px - plot!.left) * (keep - 1)) / plot!.width) + 0;
            if (rank < 0 || rank >= keep) continue;
            vertices.set(rank, [px, poly[k + 1]!]);
            if (previous >= 0) {
              if (rank !== previous + 1) throw new Error("a segment bridges a gap");
              edges.push(previous);
            }
            previous = rank;
          }
        }
        return { vertices, edges };
      };
      const got = visible(lines);
      const want = visible(expected);
      expect(got.edges).toEqual(want.edges);
      expect([...got.vertices.keys()]).toEqual([...want.vertices.keys()]);
      for (const [rank, [px, py]] of want.vertices) {
        const [qx, qy] = got.vertices.get(rank)!;
        if (Math.abs(px - qx) > 0.15 || py !== qy)
          throw new Error(`projection differs at sample ${i}, series ${s}, rank ${rank}`);
      }
    }
  }
});

it("collapses chunks on Y expansion, viewport changes, scale changes and complete ring replacement", async () => {
  const keep = 64;
  const initial = data(keep);
  const { chart, doc, series, state } = mount(keep, { data: initial });
  await chart.ready;
  feedStart(chart, initial);

  chart.stream.append(time(64), 3);
  expect(series().children[0]!.localName).toBe("g");
  chart.stream.append(time(65), 100);
  doc.frame();
  canonical(series());
  expect(state().yDomain[1]).toBeGreaterThanOrEqual(100);

  chart.stream.append(time(66), 3);
  expect(series().children[0]!.localName).toBe("g");
  chart.resize(480, 260);
  doc.frame();
  canonical(series());

  chart.stream.append(time(67), 3);
  expect(series().children[0]!.localName).toBe("g");
  const committed = state().x;
  chart.zoom.setDomain([time(10), time(40)]);
  doc.frame();
  canonical(series());
  expect(state().x).toBe(committed);
  expect(state().xDomain).toEqual([time(10), time(40)]);
  chart.zoom.reset();
  doc.frame();
  canonical(series());

  chart.stream.append(time(68), 3);
  chart.stream.append(time(69), 3);
  expect(series().children[0]!.localName).toBe("g");
  chart.stream.append(time(71), 3);
  canonical(series());
  expect(state().xDomain).toEqual([time(7), time(71)]);

  chart.stream.appendBatch(xs(keep, 200), [ys(keep)]);
  canonical(series());
  chart.stream.append(time(264), 3);
  expect(series().children[0]!.localName).toBe("g");
  chart.stream.append(time(263.5), 3);
  doc.frame();
  canonical(series());
  expect(state().order).not.toBeNull();
});

it("preserves canonical pixel-envelope witnesses when the window is dense", async () => {
  const keep = 640;
  const initial = {
    x: xs(keep),
    series: [{ values: Float64Array.from({ length: keep }, (_, i) => i % 17) }],
  };
  const { chart, series, state } = mount(keep, { data: initial, yDomain: [0, 20] }, 112);
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(time(keep), 12);
  canonical(series());
  const { plot, xDomain, yDomain } = state();
  const expected = encodeLinePath(
    xs(keep, 1),
    Float64Array.from({ length: keep }, (_, i) => (i + 1 === keep ? 12 : (i + 1) % 17)),
    null,
    keep,
    ...xDomain,
    ...yDomain,
    plot!,
  );
  expect(bench.parsePolylines(expected)![0]!.length).toBeLessThan(2 * keep);
  expect(series().children[0]!.getAttribute("d")).toBe(expected);
});

it("rebases large translations and keeps CSS-bound chunk strokes in standalone SVG", async () => {
  const keep = 64;
  const initial = data(keep);
  const { chart, doc, inner, series, state } = mount(
    keep,
    { data: initial, yDomain: [0, 10] },
    4_000_060,
  );
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(time(64), 3);
  const first = series().children[0]!;
  chart.stream.append(time(65), 4);
  expect(Number(first.getAttribute("transform")!.match(/\(([^,]+)/)![1])).toBeCloseTo(
    -4_000_000 / 63,
    0,
  );
  chart.stream.append(time(66), 5);
  const rebased = series().children[0]!;
  expect(first.parentNode).toBeNull();
  expect(rebased.getAttribute("transform")).toBe("translate(0,0)");
  expect(rebased.children[0]!.getAttribute("d")).toMatch(/^M48,194/);
  expect(rebased.children.at(-1)!.getAttribute("d")).toMatch(/L4000048,142$/);
  chart.stream.append(time(67), 5);
  const transform = rebased.getAttribute("transform")!;
  expect(transform).not.toBe("translate(0,0)");
  expect(rebased.children[0]!.getAttribute("stroke")).toMatch(/^var\(--axylo-series-1,/);
  const before = doc.mutations;
  const themeOnly: RenderEnv = {
    width: doc.width,
    height: 300,
    locale: "en",
    theme: { values: {}, forcedColors: false },
  };
  doc.color = "rgb(40, 50, 60)";
  lineDriver.measureAndRender(state(), themeOnly, inner.svg, 4);
  expect(doc.mutations).toBe(before);
  expect(series().children[0]).toBe(rebased);

  const markup = toSvgString(chart);
  expect(markup).toContain(`data-series="0" transform="${transform}"`);
  expect(markup).toContain('stroke="rgb(40, 50, 60)"');
  expect(markup).toContain('clip-path="url(#axylo-clip-');
});

it("retains independent FIFO snapshots and reports exact gap counts in committed readback", async () => {
  const keep = 4;
  const initial = { data: data(keep) };
  const { chart, doc, inner, state, host, series } = mount(keep, initial);
  chart.stream.appendBatch(xs(keep, 10), [[2, 2, 100, 2]]);
  chart.stream.append(time(14), NaN);
  chart.stream.appendBatch(xs(2, 15), [[Infinity, 2]]);
  await chart.ready; // First queued batch expands Y and defers the other submissions to the next frame.
  expect(Array.from(state().x)).toEqual(Array.from(xs(4, 10)));
  doc.frame();
  expect(Array.from(state().x)).toEqual(Array.from(xs(4, 13)));
  canonical(series());
  expect(state().gaps).toBe(2);
  expect(state().dataYMin).toBe(2);
  expect(state().dataYMax).toBe(2);
  expect(
    chart
      .diagnostics()
      .filter((d) => d.code === "AX103")
      .map((d) => d.count),
  ).toEqual([1, 2]);
  expect(inner.table(0, 4).rows.map((row) => row[1])).toEqual(["2", "No data", "No data", "2"]);
  expect(toCsv(chart)).toBe(
    `X,A\r\n${time(13)},2\r\n${time(14)},\r\n${time(15)},\r\n${time(16)},2\r\n`,
  );
  chart.focus(3);
  expect(chart.readout()?.point).toMatchObject({ x: time(16), y: 2 });
  expect(lookupOf(host)?.hit(628, 265)?.index).toBe(3);

  const borrowed = state().x;
  chart.update({ data: initial.data, strict: true });
  chart.stream.append(time(17), 3);
  chart.stream.appendBatch(xs(2, 17), [[3, 4]]);
  expect(chart.stream.length()).toBe(keep);
  expect(Array.from(borrowed)).toEqual(Array.from(xs(keep, 13)));
  expect(
    chart
      .diagnostics()
      .filter((d) => d.code === "AX103")
      .map((d) => d.count),
  ).toEqual([1, 2, 2, 1]);
  chart.stream.appendBatch(xs(keep + 4, 20), [ys(keep + 4)]);
  doc.frame();
  expect(Array.from(state().x)).toEqual(Array.from(xs(keep, 24)));
  expect(state().gaps).toBe(0);
});

it("does not use an incremental patch after a same-scale replacement and preflights invalid batches", async () => {
  const keep = 64;
  const initial = data(keep);
  let abort = false;
  const { chart, state, series, doc } = mount(keep, {
    data: initial,
    yDomain: [0, 10],
    xAxis: {
      ticks: (lo) => {
        if (abort) throw Error("ticks failed");
        return [lo];
      },
    },
  });
  await chart.ready;
  feedStart(chart, initial);
  chart.stream.append(time(64), 3);
  const old = state().x;
  chart.update({ ...state().options, data: { x: old, series: [{ values: ys(keep, 4) }] } });
  doc.frame();
  chart.stream.append(time(65), 3);
  canonical(series());
  expect(state().ys[0]![0]).toBe(3);
  chart.stream.append(time(66), 3);
  expect(series().children[0]!.localName).toBe("g");

  const bank = state().x;
  const oldValues = Array.from(bank);
  // Batch input can expose getters. A bad value leaves both the ring and the live bank intact.
  expect(() =>
    chart.stream.appendBatch(xs(2, 67), [
      {
        0: 3,
        get 1(): number {
          throw Error("bad column");
        },
        length: 2,
      },
    ]),
  ).toThrow("bad column");
  chart.stream.appendBatch([time(67), time(66)], [[3, 3]]);
  expect(Array.from(bank)).toEqual(oldValues);
  expect(state().x).toBe(bank);
  expect(chart.diagnostics().at(-1)?.code).toBe("AX108");
  abort = true;
  chart.stream.append(time(67), 3);
  expect(chart.diagnostics().at(-1)?.code).toBe("AX199");
  expect(state().x[keep - 1]).toBe(time(67));
});

it("only formats new X ticks and invalidates labels when the formatter changes", async () => {
  const keep = 64;
  const initial = data(keep);
  const fixed = [20, 30, 40, 50].map(time);
  const format = vi.fn((v: number) => String(v));
  const ticks = (_lo: number, hi: number) => [...fixed, hi];
  const xAxis = { ticks, format };
  // Leave enough room for all five timestamp labels so this test isolates the formatter cache.
  const { chart, doc, svg, state } = mount(keep, { data: initial, xAxis }, 960);
  await chart.ready;
  const nodes = [...svg.children[2]!.children];
  feedStart(chart, initial);
  for (let i = keep; i < 80; i++) chart.stream.append(time(i), 3);
  expect(format.mock.calls.map(([value]) => value)).toEqual([
    ...fixed,
    ...Array.from({ length: 17 }, (_, i) => time(63 + i)),
  ]);
  expect(svg.children[2]!.children).toEqual(nodes);
  const changed = vi.fn((v: number) => {
    if (v === fixed[0]) throw Error("bad label");
    return `t${v}`;
  });
  const st = state();
  chart.update({
    ...st.options,
    data: { x: st.x, series: [{ values: st.ys[0]! }] },
    xAxis: { ...xAxis, format: changed },
  });
  doc.frame();
  expect(changed).toHaveBeenCalledTimes(5);
  expect(svg.children[2]!.children[1]!.textContent).toBe(`t${fixed[1]}`);
  expect(chart.diagnostics().filter((d) => d.code === "AX160")).toHaveLength(1);
});
