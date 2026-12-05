import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { line as candidate } from "../src/charts/line-base";
import { line as current, type LineOptions } from "../src/charts/line";
import { regularX } from "../src/features/regular-x";
import type { Diagnostic } from "../src/shell/contracts";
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
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
}

class Doc extends FakeDocument {
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Node(this, name, ns);
  }
}

const size = { width: 68, height: 140 };
function target() {
  const doc = new Doc();
  const host = doc.createElement("div");
  doc.body.append(host);
  return { doc, host, element: host as unknown as HTMLElement };
}

function options(values: ArrayLike<number>): LineOptions {
  return {
    data: { x: regularX(0, 1, values.length), series: [{ name: "Signal", values }] },
    yDomain: [0, 10],
  };
}

function mark(host: FakeElement) {
  return host.find((e) => e.getAttribute("class") === "axylo-line")!.getAttribute("d")!;
}

describe.each([
  ["base prototype", candidate],
  ["public line", current],
] as const)("%s", (_name, line) => {
  it("announces an exact interior sample of a million-point column, including after a gap", async () => {
    const { host, element } = target();
    const values = new Float64Array(1_000_000).fill(5);
    values[899_999] = NaN;
    values[900_004] = 3.141592653589793;
    values[900_005] = 10;
    values[900_003] = 0;
    const c = line(element, { ...options(values), yFormat: String }, { size });
    try {
      await c.ready;
      const path = mark(host);
      expect(path.match(/M/g)).toHaveLength(2);
      expect(path.length).toBeLessThan(4000);
      // The exact keyboard sample lies between this column's extrema and is absent from the stroke.
      const piPixel = Math.round((112 - Math.PI * 10) * 10) / 10;
      expect([...path.matchAll(/,([\d.]+)/g)].map((m) => Number(m[1]))).not.toContain(piPixel);
      const svg = host.find((e) => e.tagName === "svg")!;
      c.focus(900_003);
      expect(svg.dispatch("keydown", { key: "ArrowRight" }).defaultPrevented).toBe(true);
      expect(c.readout()).toEqual({
        index: 900_004,
        point: {
          seriesIndex: 0,
          seriesName: "Signal",
          pointIndex: 900_004,
          x: 900_004,
          y: Math.PI,
        },
        text: "Signal, 900,004: 3.141592653589793",
      });
      expect(host.find((e) => e.getAttribute("aria-live") === "polite")?.textContent).toBe(
        c.readout()!.text,
      );
      c.openTable(9_000);
      expect(
        host.find((e) => e.tagName.toLowerCase() === "tbody")!.children[4]!.textContent,
      ).toContain(String(Math.PI));
      c.closeTable();
      c.destroy();
      expect(svg.listenerCount()).toBe(0);
      expect(host.children).toHaveLength(0);
    } finally {
      c.destroy();
    }
  });

  it("keeps every finite run and its range when runs far outnumber physical columns", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(
          fc.oneof(fc.integer({ min: 0, max: 10 }), fc.constantFrom(NaN, Infinity, -Infinity)),
          { minLength: 150, maxLength: 400 },
        ),
        async (values) => {
          const { element, host } = target();
          const c = line(element, { ...options(values), xDomain: [0, 100000] }, { size });
          try {
            await c.ready;
            const runs: number[][] = [];
            let gap = true;
            for (const y of values) {
              if (Number.isFinite(y)) {
                if (gap) runs.push([]);
                runs.at(-1)!.push(y);
              }
              gap = !Number.isFinite(y);
            }
            // The fixture projects every source sample into the first device column.
            // Inverse Y projection is exact here: top=12, height=100, domain=[0,10].
            const subpaths = mark(host).split("M").slice(1);
            expect(subpaths).toHaveLength(runs.length);
            for (const [j, run] of runs.entries()) {
              const ys = Array.from(
                subpaths[j]!.matchAll(/(?:^|L)[\d.-]+,([\d.-]+)/g),
                (match) => (112 - Number(match[1])) / 10,
              );
              expect([ys[0], Math.min(...ys), Math.max(...ys), ys.at(-1)]).toEqual([
                run[0],
                Math.min(...run),
                Math.max(...run),
                run.at(-1),
              ]);
            }
          } finally {
            c.destroy();
          }
        },
      ),
      { numRuns: 20, seed: 7500 },
    );
  });

  it("reports strict rejections to the sink and subscribers and preserves the previous data", async () => {
    const { element, host } = target();
    const seen: Diagnostic[] = [];
    const c = line(element, options([2, 5, 6]), { size, sink: { report: (d) => seen.push(d) } });
    try {
      await c.ready;
      const rejected = vi.fn();
      c.on("diagnostic", rejected);
      const previous = mark(host);
      c.focus(1);
      c.update({ ...options([NaN, Infinity, 4]), strict: true });
      expect(seen.at(-1)).toMatchObject({ code: "AX103", field: "series", count: 2 });
      expect(rejected).toHaveBeenLastCalledWith(seen.at(-1));
      expect(c.readout()?.point.y).toBe(5);
      expect(mark(host)).toBe(previous);
      c.update({ data: { x: [1, 1], series: [{ values: [0, 1] }] } });
      expect(rejected).toHaveBeenLastCalledWith(expect.objectContaining({ code: "AX108" }));
      c.update({ data: { x: [1, 2], series: [{ values: [1] }] } });
      expect(c.diagnostics().at(-1)).toMatchObject({ code: "AX100" });
    } finally {
      c.destroy();
    }
  });

  it("tears down a mount destroyed before ready and preserves its host siblings", async () => {
    const { doc, element, host } = target();
    const sibling = doc.createElement("p");
    host.append(sibling);
    const c = line(element, options([1, 2, 3]), { size });
    c.destroy();
    c.destroy();
    await expect(c.ready).rejects.toThrow("destroyed before ready");
    expect(host.children).toEqual([sibling]);
  });
});

it.each([true, false])("base bare import emits zero bytes with __DEV__=%s", async (dev) => {
  const built = await build({
    stdin: {
      contents: "import './packages/axylo/src/charts/line-base.ts'",
      resolveDir: process.cwd(),
    },
    define: { __DEV__: String(dev) },
    minify: !dev,
    ignoreAnnotations: true,
    write: false,
    format: "esm",
    bundle: true,
    treeShaking: true,
  });
  expect(built.outputFiles[0]!.contents.length).toBe(0);
});

it("retains first, ordered extrema and last inside each fractional-DPR device column", async () => {
  const { doc, element, host } = target();
  const dpr = 1.5;
  Object.defineProperty(doc, "defaultView", { value: { devicePixelRatio: dpr } });
  // 8 CSS pixels, 12 device columns, 32 ascending samples per column.
  const values = Float64Array.from({ length: 384 }, (_, i) =>
    i % 32 === 12 ? 9 : i % 32 === 24 ? 1 : 5,
  );
  const c = candidate(element, { ...options(values), xDomain: [0, 384] }, { size });
  try {
    await c.ready;
    const bins = new Map<number, number[]>();
    for (const match of mark(host).matchAll(/[ML]([\d.]+),([\d.]+)/g)) {
      const col = Math.floor((Number(match[1]) - 48) * dpr);
      let ys = bins.get(col);
      if (!ys) bins.set(col, (ys = []));
      ys.push((112 - Number(match[2])) / 10);
    }
    expect([...bins.keys()]).toEqual(Array.from({ length: 12 }, (_, i) => i));
    for (const ys of bins.values()) {
      expect(ys[0]).toBe(5);
      expect(ys.at(-1)).toBe(5);
      expect([Math.min(...ys), Math.max(...ys)]).toEqual([1, 9]);
      expect(ys.indexOf(9)).toBeLessThan(ys.indexOf(1));
    }
  } finally {
    c.destroy();
  }
});

it("navigates shuffled source columns across both axes and leaves modified arrows to the browser", async () => {
  const { element, host } = target();
  const c = candidate(
    element,
    {
      data: {
        x: [20, 10, 30],
        series: [
          { name: "A", values: [2, 1, 3] },
          { name: "B", values: [5, 4, NaN] },
        ],
      },
      xFormat: (v) => `x=${v}`,
      yFormat: (v) => `y=${v}`,
    },
    { size },
  );
  try {
    await c.ready;
    const svg = host.find((e) => e.tagName === "svg")!;
    expect(svg.dispatch("keydown", { key: "Home" }).defaultPrevented).toBe(true);
    expect(c.readout()?.point).toEqual({
      pointIndex: 1,
      x: 10,
      y: 1,
      seriesIndex: 0,
      seriesName: "A",
    });
    svg.dispatch("keydown", { key: "ArrowDown" });
    svg.dispatch("keydown", { key: "ArrowRight" });
    expect(c.readout()?.text).toBe("B, x=20: y=5");
    expect(svg.dispatch("keydown", { key: "ArrowRight", shiftKey: true }).defaultPrevented).toBe(
      false,
    );
    expect(c.readout()?.index).toBe(4);
    svg.dispatch("keydown", { key: "End" });
    expect(c.readout()?.text).toBe("B, x=30: No data");
  } finally {
    c.destroy();
  }
});

async function checkShuffledLine(xs: Float64Array, step: number, offset: number, focus: number) {
  const mask = xs.length - 1;
  const rank = (row: number) => (row * step + offset) & mask;
  const ys = Float64Array.from(xs, (_, i) => (i % 79 === 0 ? NaN : (i % 43) - 21));
  // The shuffled column borrows a view of a larger buffer.
  const x = new Float64Array(xs.length + 2).subarray(1, -1);
  const values = new Float64Array(xs.length);
  let source = -1;
  for (let i = 0; i < x.length; i++) {
    const r = rank(i);
    x[i] = xs[r]!;
    values[i] = ys[r]!;
    if (r === focus) source = i;
  }
  const sorted = target(),
    shuffled = target();
  const a = candidate(sorted.element, { data: { x: xs, series: [{ values: ys }] } }, { size });
  const b = candidate(shuffled.element, { data: { x, series: [{ values }] } }, { size });
  try {
    await Promise.all([a.ready, b.ready]);
    expect(mark(shuffled.host)).toBe(mark(sorted.host));
    b.focus(focus);
    expect(b.readout()?.point).toMatchObject({
      pointIndex: source,
      x: xs[focus],
      y: ys[focus],
    });
    expect(x.every((v, i) => Object.is(v, xs[rank(i)]))).toBe(true);
    expect(values.every((v, i) => Object.is(v, ys[rank(i)]))).toBe(true);
  } finally {
    a.destroy();
    b.destroy();
  }
}

it("keeps SVG and exact source rows for shuffled clocks with sub-bin jitter", async () => {
  const n = 4096;
  await fc.assert(
    fc.asyncProperty(
      fc.integer({ min: 1, max: n / 2 - 1 }),
      fc.integer({ min: 1, max: n - 1 }),
      fc.integer({ min: 0, max: n - 1 }),
      fc.integer({ min: 0, max: 400 }),
      async (stride, offset, focus, jitter) => {
        const x = Float64Array.from(
          { length: n },
          (_, i) =>
            1_720_000_000_000 + i * 1000 + (i && i < n - 1 ? ((i * jitter) % 401) - 200 : 0),
        );
        await checkShuffledLine(x, 2 * stride + 1, offset, focus);
      },
    ),
    { numRuns: 1000, seed: 7501 },
  );
});

it.each(["shuffled", "reversed"] as const)(
  "preserves rank and SVG for %s nonuniform signed doubles",
  async (order) => {
    const n = 32768;
    const x = Float64Array.from({ length: n }, (_, i) => {
      const offset = i - n / 2;
      return offset ? Math.sign(offset) * (offset ** 2 + Math.abs(offset) / 7) : -0;
    });
    x[0] = -Number.MAX_VALUE;
    x[n - 1] = Number.MAX_VALUE;
    x[n / 2 - 1] = -Number.MIN_VALUE;
    x[n / 2 + 1] = Number.MIN_VALUE;
    const [stride, offset] = order === "shuffled" ? [983, 457] : [n - 1, n - 1];
    await checkShuffledLine(x, stride, offset, n / 2);
  },
);

it("reports the second source row of a signed-zero duplicate and validates non-finite x first", () => {
  const n = 32768;
  const { element, host } = target();
  const x = Float64Array.from({ length: n }, (_, i) => n - i);
  const values = new Float64Array(n);
  const seen: Diagnostic[] = [];
  const extra = { size, sink: { report: (d: Diagnostic) => seen.push(d) } };
  x[100] = 0;
  x[400] = -0;
  x[640] = 0;
  expect(() => candidate(element, { data: { x, series: [{ values }] } }, extra)).toThrow();
  expect(seen).toMatchObject([{ code: "AX108", field: "x", index: 400 }]);
  seen.length = 0;
  x[n - 1] = NaN;
  expect(() => candidate(element, { data: { x, series: [{ values }] } }, extra)).toThrow();
  expect(seen).toMatchObject([{ code: "AX103", field: "x", index: n - 1 }]);
  expect(host.children).toHaveLength(0);
});

it("disconnects resize and detach observers and cancels an outstanding repaint on host removal", async () => {
  const { doc, host, element } = target();
  let detached!: (records: MutationRecord[]) => void;
  const sizeDisconnect = vi.fn(),
    detachDisconnect = vi.fn(),
    cancel = vi.fn();
  const observeSize = vi.fn();
  const frame = vi.fn(() => 23);
  Object.defineProperty(doc, "defaultView", {
    value: {
      ResizeObserver: class {
        observe = observeSize;
        disconnect = sizeDisconnect;
      },
      MutationObserver: class {
        constructor(fn: typeof detached) {
          detached = fn;
        }
        observe() {}
        disconnect = detachDisconnect;
      },
      requestAnimationFrame: frame,
      cancelAnimationFrame: cancel,
    },
  });
  const c = candidate(element, options([0, 1]));
  try {
    // An unrelated document mutation before first paint cannot count as a detachment.
    detached([]);
    await c.ready;
    expect(observeSize).toHaveBeenCalledTimes(2);
    const svg = host.find((e) => e.tagName === "svg")!;
    c.update(options([1, 0]));
    c.update(options([1, 1]));
    expect(frame).toHaveBeenCalledTimes(1);
    host.remove();
    detached([]);
    expect(cancel).toHaveBeenCalledWith(23);
    expect(sizeDisconnect).toHaveBeenCalledTimes(1);
    expect(detachDisconnect).toHaveBeenCalledTimes(1);
    expect(host.children).toHaveLength(0);
    expect(svg.listenerCount()).toBe(0);
  } finally {
    c.destroy();
  }
});

it("releases borrowed columns and DOM while the destroyed handle is retained", async () => {
  const create = async () => {
    const { element, host } = target();
    const values = new Float64Array(4096);
    const c = candidate(element, options(values), { size });
    await c.ready;
    const refs = [values, host.find((e) => e.tagName === "svg")!, host].map(
      (value) => new WeakRef(value),
    );
    c.focus(120);
    c.destroy();
    return { c, refs };
  };
  const { c, refs } = await create();
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setImmediate(resolve));
    globalThis.gc!();
    if (refs.every((ref) => !ref.deref())) break;
  }
  expect(refs.map((ref) => !!ref.deref())).toEqual([false, false, false]);
  expect(c.ready).toBeInstanceOf(Promise);
});

it("delivers axis-callback failures and rolls back a failed first paint", async () => {
  const { element, host } = target();
  const fail = () => {
    throw new Error("custom axis");
  };
  const notices: Diagnostic[] = [];
  const c = candidate(
    element,
    { ...options([2, 5]), xFormat: fail, xAxis: { ticks: fail } },
    {
      size,
      sink: {
        report(d) {
          notices.push(d);
          if (d.field === "xFormat") throw new Error("sink failed");
        },
      },
    },
  );
  const emitted = vi.fn();
  c.on("diagnostic", emitted);
  await expect(c.ready).rejects.toThrow("sink failed");
  expect(notices).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ code: "AX199", field: "xAxis.ticks" }),
      expect.objectContaining({ code: "AX160", field: "xFormat" }),
    ]),
  );
  expect(emitted).toHaveBeenCalledWith(expect.objectContaining({ field: "xAxis.ticks" }));
  expect(host.children).toHaveLength(0);
  c.resize();
  c.destroy();
});
