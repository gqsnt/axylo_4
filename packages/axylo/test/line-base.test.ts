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
