import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { resolveKeyMap } from "../src/charts/basic-core";
import { calendarDriver } from "../src/charts/calendar";
import { heatmapBucket, heatmapDriver, type HeatmapOptions } from "../src/charts/heatmap";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { calendarCells, decodeCalendarCells } from "./calendar-cells";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
const env = { width: 400, height: 300, dpr: 1 } as unknown as RenderEnv;
const svgOf = () => new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg") as unknown as FakeElement;
const all = (el: FakeElement): FakeElement[] => [el, ...el.children.flatMap(all)];
const byClass = (el: FakeElement, name: string) => all(el).filter((n) => n.getAttribute("class") === name);

function prep(options: HeatmapOptions) {
  const out = heatmapDriver.prepare(options, sink());
  if (!out.ok) throw new Error("prepare failed");
  return out.state;
}
function draw(options: HeatmapOptions, at: RenderEnv = env) {
  const el = svgOf(),
    s = prep(options);
  heatmapDriver.measureAndRender(s, at, el as unknown as SVGSVGElement, 31);
  return { el, s };
}

/** Rectangles of one `d` string: `M x0,y0 H x1 V y1 H x0 Z` per run. */
function rects(d: string): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const re = /M(-?[\d.]+),(-?[\d.]+)H(-?[\d.]+)V(-?[\d.]+)H(-?[\d.]+)Z/g;
  let total = 0;
  for (let m = re.exec(d); m; m = re.exec(d)) {
    const [x0, y0, x1, y1, back] = m.slice(1).map(Number) as [number, number, number, number, number];
    expect(back).toBe(x0);
    out.push([x0, y0, x1, y1]);
    total += m[0].length;
  }
  // Every byte of the path belongs to a well-formed run subpath.
  expect(total).toBe(d.length);
  return out;
}

/**
 * Paints every drawn run back onto a cols × rows grid by matching edges against the grid lines the spec defines
 * (left + c·w, top + r·h, rounded to 0.01), and returns the fill of each cell ("" when nothing covers it).
 */
function coverage(el: FakeElement, s: ReturnType<typeof prep>) {
  const plot = s.plot!,
    w = plot.width / s.cols,
    h = plot.height / s.rows,
    r2 = (v: number) => Math.round(v * 100) / 100,
    colAt = new Map<number, number>(),
    rowAt = new Map<number, number>();
  for (let c = 0; c <= s.cols; c++) colAt.set(r2(plot.left + c * w), c);
  for (let r = 0; r <= s.rows; r++) rowAt.set(r2(plot.top + r * h), r);
  const fill = new Array<string>(s.cols * s.rows).fill("");
  let runs = 0;
  for (const p of byClass(el, "axylo-cell")) {
    expect(p.tagName).toBe("path");
    for (const [x0, y0, x1, y1] of rects(p.getAttribute("d")!)) {
      runs++;
      const c0 = colAt.get(x0)!,
        c1 = colAt.get(x1)!,
        r0 = rowAt.get(y0)!,
        r1 = rowAt.get(y1)!;
      expect([c0, c1, r0, r1].every((v) => v !== undefined)).toBe(true);
      // Runs are horizontal: exactly one row tall, at least one column wide.
      expect(r1 - r0).toBe(1);
      expect(c1).toBeGreaterThan(c0);
      for (let c = c0; c < c1; c++) {
        expect(fill[r0 * s.cols + c]).toBe("");
        fill[r0 * s.cols + c] = p.getAttribute("fill")!;
      }
    }
  }
  return { fill, runs };
}

function expected(s: ReturnType<typeof prep>, values: ArrayLike<number>) {
  return Array.from(values, (v) =>
    Number.isFinite(v) ? s.palette[heatmapBucket(v, s.low, s.high, s.diverging ? s.mid : undefined)]! : "",
  );
}

describe("heatmap horizontal run merging (H3/M4)", () => {
  it("a smooth 100 × 100 ramp merges into far fewer subpaths than cells, and still covers every cell exactly", () => {
    const values = Float64Array.from({ length: 10_000 }, (_, i) => Math.floor(i / 100) + (i % 100) / 1000);
    const { el, s } = draw({ cols: 100, rows: 100, values });
    const { fill, runs } = coverage(el, s);
    expect(fill).toEqual(expected(s, values));
    // Each row's values span 0.099 of a 99.099 domain, so a row crosses at most one bucket boundary: ≤ 2 runs.
    expect(runs).toBeLessThanOrEqual(200);
    expect(runs).toBeGreaterThanOrEqual(100);
  });

  it("a banded heatmap merges each band run, and the path text is several times smaller than one box per cell", () => {
    const values = Float64Array.from({ length: 10_000 }, (_, i) => Math.floor((i % 100) / 25));
    const { el, s } = draw({ cols: 100, rows: 100, values });
    const { fill, runs } = coverage(el, s);
    expect(fill).toEqual(expected(s, values));
    expect(runs).toBe(400);
    const bytes = byClass(el, "axylo-cell").reduce((n, p) => n + p.getAttribute("d")!.length, 0);
    // One `M x,y h w v h h -w Z` box per cell is at least 20 bytes on this plot.
    expect(bytes * 3).toBeLessThan(10_000 * 20);
  });

  it("checkerboards, missing, non-finite, negative and fractional grids keep every cell's own colour (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 23, max: 41 }),
        fc.integer({ min: 23, max: 37 }),
        fc.array(fc.oneof(fc.double({ min: -50, max: 50, noNaN: true }), fc.constant(NaN), fc.constant(Infinity)), {
          minLength: 1,
          maxLength: 9,
        }),
        fc.integer({ min: 301, max: 997 }),
        (cols, rows, palette, width) => {
          const values = Float64Array.from({ length: cols * rows }, (_, i) =>
            (i + ((i / cols) | 0)) % 2 ? palette[i % palette.length]! : -palette[(i * 7) % palette.length]!,
          );
          const { el, s } = draw({ cols, rows, values }, { ...env, width, height: 211 } as RenderEnv);
          expect(coverage(el, s).fill).toEqual(expected(s, values));
          const bad = values.filter((v) => !Number.isNaN(v) && !Number.isFinite(v)).length,
            crossed = byClass(el, "axylo-cell-invalid")[0]?.getAttribute("d") ?? "";
          expect(crossed.match(/M/g)?.length ?? 0).toBe(bad);
        },
      ),
      { numRuns: 40 },
    );
  });

  it("an alternating checkerboard does not merge at all: one subpath per finite cell", () => {
    const values = Float64Array.from({ length: 50 * 40 }, (_, i) => (i + ((i / 50) | 0)) % 2);
    const { el, s } = draw({ cols: 50, rows: 40, values });
    expect(coverage(el, s).runs).toBe(2000);
  });

  it("writes ordered paths for each colour and the invalid cells before and after a resize", () => {
    const cols = 5,
      rows = 101,
      pattern = [0, 0, NaN, 1, 1, 1, Infinity, 0, NaN, 0],
      values = Float64Array.from({ length: cols * rows }, (_, i) => pattern[i % pattern.length]!);
    const s = prep({ cols, rows, values, color: { stops: ["#000000", "#ffffff"] } });
    const el = svgOf();
    const r2 = (v: number) => Math.round(v * 100) / 100;
    for (const width of [400, 539]) {
      heatmapDriver.measureAndRender(s, { ...env, width }, el as unknown as SVGSVGElement, 3);
      const plot = s.plot!,
        x = (c: number) => r2(plot.left + c * (plot.width / cols)),
        y = (r: number) => r2(plot.top + r * (plot.height / rows));
      const box = (row: number, from: number, to: number) =>
        `M${x(from)},${y(row)}H${x(to)}V${y(row + 1)}H${x(from)}Z`;
      let black = "",
        white = "",
        crossed = "";
      for (let r = 0; r < rows; r++) {
        if (r % 2) {
          black += box(r, 2, 3) + box(r, 4, 5);
          white += box(r, 0, 1);
          const w = r2(x(2) - x(1)),
            h = r2(y(r + 1) - y(r));
          crossed += `M${x(1)},${y(r)}l${w},${h}m0,${-h}l${-w},${h}`;
        } else {
          black += box(r, 0, 2);
          white += box(r, 3, 5);
        }
      }
      expect(byClass(el, "axylo-cell").map((p) => [p.getAttribute("fill"), p.getAttribute("d")])).toEqual([
        ["#000000", black],
        ["#ffffff", white],
      ]);
      expect(byClass(el, "axylo-cell-invalid").map((p) => p.getAttribute("d"))).toEqual([crossed]);
    }
  });

  it("extrema keep the end buckets inside merged runs", () => {
    const values = new Float64Array(30 * 30).fill(5);
    values[0] = -1000;
    values[899] = 1000;
    const { el, s } = draw({ cols: 30, rows: 30, values });
    const fills = coverage(el, s).fill;
    expect(fills[0]).toBe(s.palette[0]);
    expect(fills[899]).toBe(s.palette[23]);
  });

  it("hit-testing finds every cell at its drawn interior and either side of every shared edge", () => {
    const values = Float64Array.from({ length: 37 * 29 }, (_, i) => Math.floor(i / 200));
    const { el, s } = draw({ cols: 37, rows: 29, values }, { ...env, width: 613, height: 401 } as RenderEnv);
    const lookup = heatmapDriver.createLookup!(s),
      plot = s.plot!,
      w = plot.width / 37,
      h = plot.height / 29;
    void el;
    for (let r = 0; r < 29; r++)
      for (let c = 0; c < 37; c++) {
        const x0 = plot.left + c * w,
          y0 = plot.top + r * h;
        for (const [dx, dy] of [
          [0.02, 0.02],
          [w / 2, h / 2],
          [w - 0.02, h - 0.02],
        ] as const)
          expect(lookup.hit(x0 + dx, y0 + dy)?.index).toBe(r * 37 + c);
      }
  });
});

describe("heatmap shared rounded edges", () => {
  it("adjacent sparse rects share boundaries exactly: right[c] === left[c + 1], bottom[r] === top[r + 1]", () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 22 }), fc.integer({ min: 2, max: 22 }), fc.integer({ min: 211, max: 977 }), (cols, rows, width) => {
        fc.pre(cols * rows <= 500);
        const values = Float64Array.from({ length: cols * rows }, (_, i) => i);
        const { el } = draw({ cols, rows, values }, { ...env, width, height: 337 } as RenderEnv);
        const cells = byClass(el, "axylo-cell");
        expect(cells).toHaveLength(cols * rows);
        expect(cells.every((n) => n.tagName === "rect")).toBe(true);
        const num = (n: FakeElement, k: string) => Number(n.getAttribute(k));
        const right = (n: FakeElement) => Math.round((num(n, "x") + num(n, "width")) * 100) / 100,
          bottom = (n: FakeElement) => Math.round((num(n, "y") + num(n, "height")) * 100) / 100;
        for (let r = 0; r < rows; r++)
          for (let c = 0; c < cols; c++) {
            const a = cells[r * cols + c]!;
            if (c + 1 < cols) expect(right(a)).toBe(num(cells[r * cols + c + 1]!, "x"));
            if (r + 1 < rows) expect(bottom(a)).toBe(num(cells[(r + 1) * cols + c]!, "y"));
          }
      }),
      { numRuns: 60 },
    );
  });

  it("dense runs end on the same x the next run starts on", () => {
    const values = Float64Array.from({ length: 60 * 30 }, (_, i) => Math.floor((i % 60) / 7));
    const { el } = draw({ cols: 60, rows: 30, values }, { ...env, width: 733 } as RenderEnv);
    const runs = byClass(el, "axylo-cell").flatMap((p) => rects(p.getAttribute("d")!));
    const rowsOf = new Map<number, [number, number][]>();
    for (const [x0, y0, x1] of runs) (rowsOf.get(y0) ?? rowsOf.set(y0, []).get(y0)!).push([x0, x1]);
    expect(rowsOf.size).toBe(30);
    for (const row of rowsOf.values()) {
      row.sort((a, b) => a[0] - b[0]);
      for (let i = 1; i < row.length; i++) expect(row[i]![0]).toBe(row[i - 1]![1]);
    }
  });

  it("a resize of the same state reuses the cell nodes, and a smaller new grid leaves no stale cells", () => {
    const values = Float64Array.from({ length: 6 }, (_, i) => i);
    const el = svgOf(),
      s = prep({ cols: 3, rows: 2, values });
    heatmapDriver.measureAndRender(s, env, el as unknown as SVGSVGElement, 31);
    const before = byClass(el, "axylo-cell");
    heatmapDriver.measureAndRender(s, { ...env, width: 520 } as RenderEnv, el as unknown as SVGSVGElement, 3);
    const after = byClass(el, "axylo-cell");
    expect(after).toHaveLength(6);
    after.forEach((n, i) => expect(n).toBe(before[i]));
    const small = prep({ cols: 2, rows: 1, values: [1, 2] });
    heatmapDriver.measureAndRender(small, env, el as unknown as SVGSVGElement, 31);
    expect(byClass(el, "axylo-cell")).toHaveLength(2);
    expect(all(el).filter((n) => n.getAttribute("class") === "axylo-heatmap")).toHaveLength(1);
  });
});

describe("heatmap row/column key maps (H7)", () => {
  it("resolves labels, numeric strings and first duplicates with one map per axis, never per cell", () => {
    const cols = 1000,
      rows = 1000,
      xLabels = Array.from({ length: cols }, (_, i) => `c${i}`),
      yLabels = Array.from({ length: rows }, (_, i) => `r${i}`);
    xLabels[700] = "c3"; // duplicate: the first occurrence (3) wins
    yLabels[5] = "12"; // a label that looks numeric outranks the index reading
    const s = prep({ xLabels, yLabels, values: new Float64Array(cols * rows) });
    expect(heatmapDriver.resolveKey!(s, "r9:c3")).toBe(9 * cols + 3);
    expect(heatmapDriver.resolveKey!(s, "12:c0")).toBe(5 * cols);
    expect(heatmapDriver.resolveKey!(s, "13:999")).toBe(13 * cols + 999);
    expect(heatmapDriver.resolveKey!(s, "1000:0")).toBe(-1);
    expect(heatmapDriver.resolveKey!(s, "c42", 7)).toBe(7 * cols + 42);
    expect(heatmapDriver.resolveKey!(s, "r8")).toBe(8 * cols);
    expect(heatmapDriver.resolveKey!(s, "nope")).toBe(-1);
    expect(heatmapDriver.resolveKey!(s, 3)).toBe(-1);
    // The cached maps hold one entry per distinct label: rows + cols, not rows × cols.
    const rowMap = resolveKeyMap(s, 0, () => null),
      colMap = resolveKeyMap(s.palette, 0, () => null);
    expect(rowMap.size).toBe(rows);
    expect(colMap.size).toBe(cols - 1);
    const t0 = performance.now();
    for (let i = 0; i < 100_000; i++) heatmapDriver.resolveKey!(s, `r${i % rows}:c${i % 999}`);
    // 100,000 lookups on a 1M-cell grid; a linear label scan would take seconds.
    expect(performance.now() - t0).toBeLessThan(1500);
  });

  it("every keyOf round-trips through resolveKey (property)", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 1, max: 9 }),
        fc.boolean(),
        fc.array(fc.constantFrom("a", "b", "7", "0", "x:y"), { minLength: 9, maxLength: 9 }),
        (cols, rows, labelled, pool) => {
          const xLabels = labelled ? pool.slice(0, cols) : undefined;
          const s = prep({ cols, rows, xLabels, values: new Float64Array(cols * rows) });
          for (let i = 0; i < cols * rows; i++) {
            const key = heatmapDriver.keyOf!(s, i)!,
              back = heatmapDriver.resolveKey!(s, key);
            // With duplicate labels the key names the first matching column of the same row.
            const r = (i / cols) | 0,
              label = xLabels?.[i % cols];
            if (label !== undefined && label.includes(":")) continue;
            const c = label === undefined ? i % cols : xLabels!.indexOf(label);
            expect(back).toBe(r * cols + c);
          }
        },
      ),
    );
  });
});

describe("calendar keeps civil-date validation with the positional cursor", () => {
  const prepCal = (o: Parameters<typeof calendarDriver.prepare>[0]) => {
    const out = sink(),
      r = calendarDriver.prepare(o, out);
    return { r, codes: out.list.map((d) => d.code) };
  };
  it("rejects impossible dates and ranges of 100 years or more, accepts leap days", () => {
    expect(prepCal({ dates: ["2023-02-29"], values: [1] }).codes).toEqual(["AX199"]);
    expect(prepCal({ dates: ["1900-02-29"], values: [1] }).r.ok).toBe(false);
    expect(prepCal({ dates: ["2000-02-29"], values: [1] }).r.ok).toBe(true);
    expect(prepCal({ dates: ["2024-04-31"], values: [1] }).r.ok).toBe(false);
    expect(prepCal({ dates: ["2024-1-01"], values: [1] }).r.ok).toBe(false);
    // 1 Jan 2000 + 36,599 days is the last day of a 100-year span (36,600 days) and is still allowed.
    expect(prepCal({ dates: ["2000-01-01", "2100-03-16"], values: [1, 2] }).r.ok).toBe(true);
    expect(prepCal({ dates: ["2000-01-01", "2100-03-17"], values: [1, 2] }).r.ok).toBe(false);
    expect(prepCal({ dates: ["2024-01-02", "2024-01-02"], values: [1, 2] }).codes).toEqual(["AX108"]);
    expect(prepCal({ dates: ["2024-01-02"], values: [1], startDate: "2024-01-05" }).codes).toEqual(["AX199"]);
  });
  it("a resize reuses the opacity paths; a new range leaves no stale cells", () => {
    const { r } = prepCal({
      startDate: "2024-01-01",
      endDate: "2024-03-30",
      dates: ["2024-01-01", "2024-01-02", "2024-01-03", "2024-03-30"],
      values: [0, 0, NaN, 10],
    });
    if (!r.ok) throw new Error("prepare failed");
    const el = svgOf();
    const observations = new Map([[0, 0], [1, 0], [89, 10]]);
    calendarDriver.measureAndRender(r.state, { ...env, width: 900 }, el as unknown as SVGSVGElement, 31);
    const before = byClass(el, "axylo-cell");
    expect(before).toHaveLength(3);
    expect(decodeCalendarCells(before)).toEqual(calendarCells(900, 300, 1, 90, observations, 0, 10));
    calendarDriver.measureAndRender(r.state, { ...env, width: 640, height: 60 }, el as unknown as SVGSVGElement, 3);
    const after = byClass(el, "axylo-cell");
    expect(after).toHaveLength(before.length);
    after.forEach((n, i) => expect(n).toBe(before[i]));
    expect(decodeCalendarCells(after)).toEqual(calendarCells(640, 60, 1, 90, observations, 0, 10));
    const next = prepCal({ dates: ["2024-03-01", "2024-03-03"], values: [1, 2] }).r;
    if (!next.ok) throw new Error("prepare failed");
    calendarDriver.measureAndRender(next.state, env, el as unknown as SVGSVGElement, 31);
    expect(decodeCalendarCells(byClass(el, "axylo-cell"))).toEqual(calendarCells(400, 300, 5, 3, new Map([[0, 1], [2, 2]]), 1, 2));
    expect(all(el).filter((n) => n.getAttribute("class") === "axylo-calendar")).toHaveLength(1);
  });
});
