import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { parallelDriver, type ParallelOptions } from "../src/charts/parallel";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const NS = "http://www.w3.org/2000/svg";
const SIZE = 2; // DIRTY_SIZE: a pure resize.
const envOf = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});
type State = Parameters<typeof parallelDriver.summary>[0];

const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared(options: ParallelOptions, previous?: State): State {
  const notes = sink(),
    result = parallelDriver.prepare(options, notes, previous);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function surface(): { doc: FakeDocument; svg: FakeElement; created: () => number } {
  const doc = new FakeDocument();
  let created = 0;
  const make = doc.createElementNS.bind(doc);
  doc.createElementNS = (ns: string, tag: string) => (created++, make(ns, tag));
  return { doc, svg: make(NS, "svg"), created: () => created };
}
const paint = (s: State, svg: FakeElement, env: RenderEnv, dirty = 31): void =>
  parallelDriver.measureAndRender(s, env, svg as unknown as SVGSVGElement, dirty);
const byClass = (svg: FakeElement, name: string) =>
  svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
function html(node: FakeElement): string {
  let out = `<${node.tagName}`;
  for (const [key, value] of [...node.attributes].sort()) out += ` ${key}="${value}"`;
  return `${out}>${node.children.length ? node.children.map(html).join("") : node.textContent}</${node.tagName}>`;
}

// A deterministic LCG so the dense fixture is the same on every run; a few NaNs exercise the finite-pair rule.
function denseColumns(rows: number, dims: number, seed = 7): Float64Array[] {
  let x = seed >>> 0;
  const next = () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0), x / 2 ** 32);
  return Array.from({ length: dims }, () => {
    const col = new Float64Array(rows);
    for (let r = 0; r < rows; r++) col[r] = next() < 0.01 ? NaN : Math.round(next() * 1000);
    return col;
  });
}

// ---- Independent source-row reference (spec: min-max band and median per adjacent axis pair, finite rows only) ----
const PLOT_INSET = { left: 32, top: 28, right: 32, bottom: 24 };
const round2 = (v: number) => Math.round(v * 100) / 100;
const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b),
    m = s.length >> 1;
  return s.length & 1 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
/** Expected `d` of the band and median paths, from the options alone (explicit domains keep the scale independent). */
function reference(
  o: ParallelOptions,
  width: number,
  height: number,
): { band: string; median: string } {
  const dims = o.dimensions,
    m = dims.length,
    rows = dims[0]!.values.length,
    order = o.order ?? dims.map((_, i) => i);
  const left = PLOT_INSET.left,
    top = PLOT_INSET.top,
    w = width - 64,
    h = height - 52;
  const x = (p: number) => round2(left + (p * w) / (m - 1));
  const y = (d: number, v: number) => {
    const [lo, hi] = dims[d]!.domain!;
    let t = (v - lo) / (hi - lo);
    if (dims[d]!.invert) t = 1 - t;
    return round2(top + h * (1 - t));
  };
  const active: number[] = [];
  for (let r = 0; r < rows; r++) {
    let ok = true;
    for (const k in o.brushes) {
      const [a, b] = o.brushes[+k]!,
        v = dims[+k]!.values[r]!;
      if (!(v >= Math.min(a, b) && v <= Math.max(a, b))) ok = false;
    }
    if (ok) active.push(r);
  }
  let band = "",
    med = "";
  for (let p = 0; p + 1 < m; p++) {
    const dl = order[p]!,
      dr = order[p + 1]!,
      L: number[] = [],
      R: number[] = [];
    for (const r of active) {
      const u = dims[dl]!.values[r]!,
        v = dims[dr]!.values[r]!;
      if (Number.isFinite(u) && Number.isFinite(v)) (L.push(u), R.push(v));
    }
    if (!L.length) continue;
    const la = y(dl, Math.min(...L)),
      lb = y(dl, Math.max(...L)),
      ra = y(dr, Math.min(...R)),
      rb = y(dr, Math.max(...R));
    band += `M${x(p)},${Math.max(la, lb)}L${x(p + 1)},${Math.max(ra, rb)}L${x(p + 1)},${Math.min(ra, rb)}L${x(p)},${Math.min(la, lb)}Z`;
    med += `M${x(p)},${y(dl, median(L))}L${x(p + 1)},${y(dr, median(R))}`;
  }
  return { band, median: med };
}
const drawnPaths = (svg: FakeElement) => ({
  band: byClass(svg, "axylo-band")[0]?.getAttribute("d") ?? "",
  median: byClass(svg, "axylo-median")[0]?.getAttribute("d") ?? "",
});

const typedSort = Object.getPrototypeOf(Int8Array.prototype) as {
  sort: (...a: unknown[]) => unknown;
};
afterEach(() => vi.restoreAllMocks());

describe("C7 W3D H2: dense resizes reuse cached pairwise stats", () => {
  const cols = denseColumns(10_000, 6);
  const options: ParallelOptions = {
    dimensions: cols.map((values, i) => ({
      label: `D${i + 1}`,
      values,
      domain: [0, 1000] as const,
      invert: i === 2,
    })),
    brushes: { 1: [100, 900] },
  };

  it("50 pure resizes of a 10,000 × 6 dense chart call no sort at all after the first paint", () => {
    const s = prepared(options),
      { svg, created } = surface();
    paint(s, svg, envOf(640, 300));
    expect(s.active.length).toBeGreaterThan(1500); // dense mode, so the band and median are drawn
    expect(byClass(svg, "axylo-median")).toHaveLength(1);
    const arraySort = vi.spyOn(Array.prototype, "sort"),
      tSort = vi.spyOn(typedSort, "sort");
    const nodes = created(),
      sample = s.drawn;
    for (let i = 0; i < 50; i++) paint(s, svg, envOf(400 + 7 * i, 200 + 3 * i), SIZE);
    expect(arraySort).not.toHaveBeenCalled();
    expect(tSort).not.toHaveBeenCalled();
    // Same row set, same sample array, and the positional layer reused every node.
    expect(s.drawn).toBe(sample);
    expect(created() - nodes).toBe(0);
  });

  it("a reused resized layer serialises exactly like a fresh paint at that size (no stale attributes)", () => {
    const s = prepared(options),
      reused = surface();
    paint(s, reused.svg, envOf(640, 300));
    for (const [w, h] of [
      [900, 500],
      [300, 120],
      [10, 10],
      [520, 260],
    ] as const) {
      paint(s, reused.svg, envOf(w, h), SIZE);
      const fresh = surface();
      paint(prepared(options), fresh.svg, envOf(w, h));
      // Children only: the svg's own viewBox is outside the owned layer (a too-small pass leaves it, as before).
      expect(reused.svg.children.map(html)).toEqual(fresh.svg.children.map(html));
    }
    // A non-dense chart with a brush that later disappears must not keep the brush rect.
    const sparse: ParallelOptions = {
      dimensions: options.dimensions.map((d) => ({
        ...d,
        values: Array.from(d.values).slice(0, 20),
      })),
    };
    const a = surface(),
      withBrush = prepared({ ...sparse, brushes: { 0: [0, 1000] } });
    paint(withBrush, a.svg, envOf(640, 300));
    expect(byClass(a.svg, "axylo-brush")).toHaveLength(1);
    paint(prepared(sparse, withBrush), a.svg, envOf(640, 300));
    const b = surface();
    paint(prepared(sparse), b.svg, envOf(640, 300));
    expect(byClass(a.svg, "axylo-brush")).toHaveLength(0);
    expect(html(a.svg)).toBe(html(b.svg));
  });

  it("dense band and median match the independent source-row calculation through resizes", () => {
    const s = prepared(options),
      { svg } = surface();
    for (const [w, h] of [
      [640, 300],
      [480, 220],
      [1000, 600],
    ] as const) {
      paint(s, svg, envOf(w, h), w === 640 ? 31 : SIZE);
      expect(drawnPaths(svg)).toEqual(reference(options, w, h));
    }
  });

  it("brushing, inverting, reordering and new data invalidate the cache; each matches the source rows", () => {
    const { svg } = surface();
    const steps: ParallelOptions[] = [
      options,
      { ...options, brushes: { 1: [100, 900], 4: [0, 400] } },
      {
        ...options,
        brushes: { 4: [0, 400] },
        dimensions: options.dimensions.map((d, i) => ({ ...d, invert: i === 0 || i === 5 })),
      },
      { ...options, order: [5, 3, 1, 0, 2, 4] },
      {
        ...options,
        order: [5, 3, 1, 0, 2, 4],
        dimensions: denseColumns(10_000, 6, 99).map((values, i) => ({
          label: `E${i}`,
          values,
          domain: [0, 1000] as const,
        })),
      },
      { ...options, brushes: {} },
    ];
    let prev: State | undefined,
      before = "";
    for (const o of steps) {
      const s = prepared(o, prev);
      paint(s, svg, envOf(640, 300));
      paint(s, svg, envOf(700, 320), SIZE);
      const got = drawnPaths(svg);
      expect(got).toEqual(reference(o, 700, 320));
      expect(got.median).not.toBe(before);
      before = got.median;
      prev = s;
    }
  });

  it("for any small dense data, brush, order and inversion, the median path matches the source rows", () => {
    const value = fc.oneof(
      { weight: 9, arbitrary: fc.integer({ min: 0, max: 100 }) },
      { weight: 1, arbitrary: fc.constant(NaN) },
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 2, max: 30 }).chain((rows) =>
          fc.record({
            cols: fc.array(fc.array(value, { minLength: rows, maxLength: rows }), {
              minLength: 3,
              maxLength: 3,
            }),
            inv: fc.array(fc.boolean(), { minLength: 3, maxLength: 3 }),
            order: fc.constantFrom([0, 1, 2], [2, 0, 1], [1, 2, 0], [2, 1, 0]),
            brush: fc.option(
              fc.tuple(fc.integer({ min: 0, max: 100 }), fc.integer({ min: 0, max: 100 })),
              { nil: undefined },
            ),
          }),
        ),
        ({ cols, inv, order, brush }) => {
          const o: ParallelOptions = {
            maxLines: 1,
            order,
            dimensions: cols.map((values, i) => ({
              label: `C${i}`,
              values,
              domain: [0, 100] as const,
              invert: inv[i]!,
            })),
            ...(brush ? { brushes: { 1: brush } } : {}),
          };
          const s = prepared(o),
            { svg } = surface();
          paint(s, svg, envOf(640, 300));
          if (s.active.length <= 1) return; // not dense: no band is drawn
          paint(s, svg, envOf(500, 260), SIZE);
          expect(drawnPaths(svg)).toEqual(reference(o, 500, 260));
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("C7 W3D H7: lazy first-match key lookup", () => {
  const counted = (names: string[]) => {
    let reads = 0;
    const proxy = new Proxy(names, {
      get(target, key, recv) {
        if (typeof key === "string" && /^\d+$/.test(key)) reads++;
        return Reflect.get(target, key, recv) as unknown;
      },
    });
    return { proxy, reads: () => reads };
  };

  it("builds the index once, then resolves each string key without scanning rows", () => {
    const n = 5000,
      names = Array.from({ length: n }, (_, i) => `r${i}`),
      { proxy, reads } = counted(names);
    const s = prepared({
      names: proxy,
      dimensions: [
        { label: "A", values: new Float64Array(n) },
        { label: "B", values: new Float64Array(n) },
      ],
    });
    expect(parallelDriver.resolveKey!(s, "r4999")).toBe(4999 * 2);
    const built = reads();
    expect(built).toBeLessThanOrEqual(n);
    for (let i = 0; i < 1000; i++)
      expect(parallelDriver.resolveKey!(s, `r${(i * 37) % n}`)).toBe(((i * 37) % n) * 2);
    expect(parallelDriver.resolveKey!(s, "missing")).toBe(-1);
    expect(reads()).toBe(built);
  });

  it("keeps first-duplicate semantics, default names, numeric keys and keyOf round trips", () => {
    const names = ["a", "b", "a", "c", "b"];
    const o: ParallelOptions = {
      names,
      dimensions: [
        { label: "A", values: [1, 2, 3, 4, 5] },
        { label: "B", values: [5, 4, 3, 2, 1] },
        { label: "C", values: [0, 0, 0, 0, 0] },
      ],
    };
    const s = prepared(o);
    expect(parallelDriver.resolveKey!(s, "a")).toBe(0);
    expect(parallelDriver.resolveKey!(s, "b")).toBe(3);
    expect(parallelDriver.resolveKey!(s, "c")).toBe(9);
    expect(parallelDriver.resolveKey!(s, 2)).toBe(6);
    expect(parallelDriver.resolveKey!(s, 7)).toBe(-1);
    for (let i = 0; i < 5; i++) {
      const key = String(parallelDriver.keyOf!(s, i * 3));
      expect(parallelDriver.resolveKey!(s, key)).toBe(names.indexOf(key) * 3);
    }
    // A brush that drops row 0 makes the later duplicate the first match among active rows; a new state never reads the old index.
    const brushed = prepared({ ...o, brushes: { 0: [2, 5] } }, s);
    expect(parallelDriver.resolveKey!(brushed, "a")).toBe(1 * 3);
    expect(parallelDriver.resolveKey!(brushed, "b")).toBe(0);
    const unnamed = prepared({ dimensions: o.dimensions });
    expect(parallelDriver.resolveKey!(unnamed, "Row 4")).toBe(9);
    expect(parallelDriver.resolveKey!(unnamed, "a")).toBe(-1);
  });
});
