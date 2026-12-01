import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cachedNumberFormat,
  fastNumberFormatter,
  fastPercentFormatter,
  formatExact,
  formatFixed,
  formatPercent1,
  formatPercentExact,
  formatSig6,
} from "../src/format/fast";
import { createTimeAxis } from "../src/features/time";
import { donutDriver } from "../src/charts/donut";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";

// Reference formatters are built once, before any spy, straight from the specification's Intl options.
const en = (o: Intl.NumberFormatOptions) => new Intl.NumberFormat("en-US", o);
const S6 = en({ maximumSignificantDigits: 6 });
const S21 = en({ maximumSignificantDigits: 21 });
const P1 = en({ style: "percent", maximumFractionDigits: 1 });
const P21 = en({ style: "percent", maximumSignificantDigits: 21 });
const FIXED = Array.from({ length: 21 }, (_, d) => en({ maximumFractionDigits: d }));

/** Every double from its bit pattern, so subnormals, huge values and exact neighbours all appear. */
const anyDouble = fc
  .tuple(fc.integer({ min: 0, max: 0xffffffff }), fc.integer({ min: 0, max: 0xffffffff }))
  .map(([hi, lo]) => new Float64Array(Uint32Array.of(lo, hi).buffer)[0]!);
/** Values near decimal ties: short decimals plus or minus a few ulps-sized nudges. */
const nearTie = fc
  .tuple(
    fc.integer({ min: -9_999_999, max: 9_999_999 }),
    fc.integer({ min: 0, max: 9 }),
    fc.integer({ min: -2, max: 2 }),
  )
  .map(([n, scale, nudge]) => {
    const v = (n + 0.5) / 10 ** scale;
    return nudge ? v * (1 + nudge * Number.EPSILON) : v;
  });
const mixed = fc.oneof(anyDouble, nearTie, fc.double(), fc.integer().map(Number));

const TARGETED = [
  0,
  -0,
  NaN,
  Infinity,
  -Infinity,
  1,
  -1,
  1000,
  1234567,
  1234.567,
  0.001234567,
  999999.5,
  9999995,
  1.005,
  0.125,
  0.0005,
  0.00049999,
  0.95,
  0.995,
  0.9995,
  0.99995,
  0.1 + 0.2,
  12.345,
  0.012345,
  -0.00001,
  1e21,
  1e-7,
  5e-324,
  Number.MAX_VALUE,
  Number.MIN_VALUE,
  2 ** 53,
  2 ** 53 + 2,
  123456.5,
  0.0000015,
  99.95,
  -99.95,
  0.4,
  1 / 3,
  2 / 3,
  9.999999999999998,
  9.007199254740993,
  1.000005,
  -1.000005,
  999999499999999900000,
  999999500000000000000,
];

describe("format/fast English matches Intl en-US", () => {
  it("targeted ties, carries, signed zero and non-finite values", () => {
    for (const v of TARGETED) {
      expect(formatSig6(v)).toBe(S6.format(v));
      expect(formatExact(v)).toBe(S21.format(v));
      expect(formatPercent1(v)).toBe(P1.format(v));
      expect(formatPercentExact(v)).toBe(P21.format(v));
      for (let d = 0; d <= 20; d++) expect(formatFixed(v, d)).toBe(FIXED[d]!.format(v));
    }
    // Spot values stated in the task, independent of Intl.
    expect(formatSig6(1234567)).toBe("1,234,570");
    expect(formatSig6(1234.567)).toBe("1,234.57");
    expect(formatSig6(0.001234567)).toBe("0.00123457");
    expect(formatSig6(-0)).toBe("-0");
    expect(formatSig6(-Infinity)).toBe("-∞");
    expect(formatPercent1(0.4)).toBe("40%");
    expect(formatPercent1(0.1234)).toBe("12.3%");
    expect(formatPercent1(12.345)).toBe("1,234.5%");
    // Shortest-decimal rounding: binary 1.005 is below the tie, but Intl rounds the decimal spelling.
    expect(formatFixed(1.005, 2)).toBe("1.01");
  });

  it("property: any double, under every English spelling", () => {
    fc.assert(
      fc.property(
        mixed,
        fc.constantFrom(undefined, "", "en", "en-US", "EN-us"),
        fc.integer({ min: 0, max: 20 }),
        (v, l, d) => {
          expect(formatSig6(v, l)).toBe(S6.format(v));
          expect(formatExact(v, l)).toBe(S21.format(v));
          expect(formatPercent1(v, l)).toBe(P1.format(v));
          expect(formatPercentExact(v, l)).toBe(P21.format(v));
          expect(formatFixed(v, d, l)).toBe(FIXED[d]!.format(v));
        },
      ),
      { seed: 0x2a2a, numRuns: 4000 },
    );
  });

  it("rounds a 17-digit mantissa and honors Intl fraction-digit bounds", () => {
    expect(formatFixed(9.999999999999998, 15)).toBe("9.999999999999998");
    expect(formatFixed(9.999999999999998, 14)).toBe("10");
    expect(formatFixed(9.007199254740993, 14)).toBe("9.00719925474099");
    expect(formatFixed(9.007199254740993, 15)).toBe("9.007199254740993");
    expect(formatFixed(-0.001, 2.9)).toBe("-0");
    expect(formatFixed(-0, -0)).toBe("-0");
    for (const digits of [21, 99, 100]) {
      expect(formatFixed(1e-100, digits)).toBe(
        en({ maximumFractionDigits: digits }).format(1e-100),
      );
    }
    for (const digits of [-0.1, 100.1, NaN, Infinity, -Infinity]) {
      expect(() => formatFixed(1, digits)).toThrow(RangeError);
    }
  });

  it("formatter wrappers expose the same text", () => {
    expect(fastNumberFormatter().format(1234.5)).toBe("1,234.5");
    expect(fastPercentFormatter("en").format(0.12345)).toBe("12.3%");
  });
});

describe("non-English locales and the bounded cache", () => {
  afterEach(() => vi.restoreAllMocks());

  it("de-DE and fr-FR give the locale's own text", () => {
    for (const l of ["de-DE", "fr-FR"]) {
      const v = 1234567.891;
      expect(formatSig6(v, l)).toBe(
        new Intl.NumberFormat(l, { maximumSignificantDigits: 6 }).format(v),
      );
      expect(formatExact(v, l)).toBe(
        new Intl.NumberFormat(l, { maximumSignificantDigits: 21 }).format(v),
      );
      expect(formatPercent1(0.1234, l)).toBe(
        new Intl.NumberFormat(l, { style: "percent", maximumFractionDigits: 1 }).format(0.1234),
      );
    }
    expect(formatSig6(1234.5, "de-DE")).toBe("1.234,5");
    expect(formatPercent1(0.5, "de-DE")).toBe("50\u00a0%");
  });

  it("holds at most 64 formatters, drops the oldest first, and reuses hits", () => {
    const spy = vi.spyOn(Intl, "NumberFormat");
    const locales = Array.from({ length: 65 }, (_, i) => `de-x-k${i}`);
    for (const l of locales) cachedNumberFormat(l, "s6", { maximumSignificantDigits: 6 });
    const built = spy.mock.calls.length;
    expect(built).toBe(65);
    // The 64 newest stay cached; asking again builds nothing.
    for (const l of locales.slice(1)) cachedNumberFormat(l, "s6", { maximumSignificantDigits: 6 });
    expect(spy.mock.calls.length).toBe(built);
    // The oldest was evicted, so it is rebuilt.
    cachedNumberFormat(locales[0], "s6", { maximumSignificantDigits: 6 });
    expect(spy.mock.calls.length).toBe(built + 1);
    // Option keys are part of the cache key.
    const a = cachedNumberFormat("fr-FR", "p1", { style: "percent", maximumFractionDigits: 1 });
    const b = cachedNumberFormat("fr-FR", "s21", { maximumSignificantDigits: 21 });
    expect(a).not.toBe(b);
    expect(cachedNumberFormat("fr-FR", "p1", { style: "percent" })).toBe(a);
  });
});

describe("time axis formatters are shared", () => {
  afterEach(() => vi.restoreAllMocks());
  it("reuses one Intl.DateTimeFormat per (locale, timeZone, options) across axes", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    const t = Date.UTC(2024, 0, 15, 12);
    const a = createTimeAxis({ locale: "en-GB", timeZone: "UTC" });
    const first = a.format(t);
    const n = spy.mock.calls.length;
    expect(n).toBeGreaterThan(0);
    const b = createTimeAxis({ locale: "en-GB", timeZone: "UTC" });
    expect(b.format(t)).toBe(first);
    expect(spy.mock.calls.length).toBe(n);
    // A different zone or locale is a different tuple and must not share the formatter.
    const tokyo = createTimeAxis({ locale: "en-GB", timeZone: "Asia/Tokyo" });
    const late = Date.UTC(2024, 0, 15, 20);
    expect(tokyo.format(late)).not.toBe(
      createTimeAxis({ locale: "en-GB", timeZone: "UTC" }).format(late),
    );
    expect(spy.mock.calls.length).toBeGreaterThan(n);
  });
});

// ---- A fake SVG that counts insertions and removals. ----
class Node {
  children: Node[] = [];
  parent: Node | null = null;
  attrs = new Map<string, string>();
  text = "";
  constructor(
    readonly ownerDocument: Doc,
    readonly tagName: string,
    readonly log: { inserted: Node[]; removed: Node[] },
  ) {}
  setAttribute(k: string, v: string) {
    this.attrs.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  hasAttribute(k: string) {
    return this.attrs.has(k);
  }
  addEventListener() {}
  removeEventListener() {}
  appendChild(c: Node) {
    c.remove();
    c.parent = this;
    this.children.push(c);
    this.log.inserted.push(c);
    return c;
  }
  insertBefore(c: Node, before: Node | null) {
    c.remove();
    c.parent = this;
    const at = before ? this.children.indexOf(before) : -1;
    if (at < 0) this.children.push(c);
    else this.children.splice(at, 0, c);
    this.log.inserted.push(c);
    return c;
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
    this.log.removed.push(this);
  }
  get lastElementChild(): Node | null {
    return this.children.at(-1) ?? null;
  }
  get firstElementChild(): Node | null {
    return this.children[0] ?? null;
  }
  get firstChild(): Node | null {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get textContent() {
    return this.text;
  }
  set textContent(v: string) {
    for (const c of [...this.children]) c.remove();
    this.text = v;
  }
  get style() {
    return { setProperty() {}, removeProperty() {} };
  }
  replaceChildren(...n: Node[]) {
    for (const c of [...this.children]) c.remove();
    for (const c of n) this.appendChild(c);
  }
  append(...n: Node[]) {
    for (const c of n) this.appendChild(c);
  }
  all(): Node[] {
    return this.children.flatMap((c) => [c, ...c.all()]);
  }
}
class Doc {
  log = { inserted: [] as Node[], removed: [] as Node[] };
  createElementNS(_: string, tag: string) {
    return new Node(this, tag, this.log);
  }
  createElement(tag: string) {
    return new Node(this, tag, this.log);
  }
}
const root = () => {
  const doc = new Doc();
  return { doc, svg: doc.createElementNS("", "svg") };
};
const asSvg = (n: Node) => n as unknown as SVGSVGElement;
const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
const env = (locale: string, width = 640, height = 320): RenderEnv => ({
  width,
  height,
  locale,
  theme: { values: {}, forcedColors: false },
});
const prep = <O, S, P>(d: ChartDriver<O, S, P>, o: NoInfer<O>): S => {
  const r = d.prepare(o, sink());
  if (!r.ok) throw new Error(`${d.kind} rejected fixture`);
  return r.state;
};

describe("donut draws each slice once", () => {
  const data = [
    { label: "A", value: 1 },
    { label: "B", value: 2 },
    { label: "C", value: 1 },
  ];
  // Independent sector geometry from the fixture: side layout at 640×320 puts the legend in
  // min(640·0.44, 180) = 180 px, so the centre is x = (640 − 180)/2 = 230, y = 160, and the radius is
  // min(230, 160) − 4 = 156, inner = 156 · 0.58 (the default inner radius ratio).
  const sector = (cx: number, cy: number, R: number, r: number, from: number, to: number) => {
    const p = (rad: number, a: number) => `${cx + Math.sin(a) * rad},${cy - Math.cos(a) * rad}`;
    const large = +(to - from > Math.PI);
    return `M${p(R, from)}A${R},${R} 0 ${large} 1 ${p(R, to)}L${p(r, to)}A${r},${r} 0 ${large} 0 ${p(r, from)}Z`;
  };

  it("wide layout: every slice path inserted exactly once, none removed, exact geometry", () => {
    const s = prep(donutDriver, { data });
    const { doc, svg } = root();
    donutDriver.measureAndRender(s, env("en"), asSvg(svg), 31);
    const slices = doc.log.inserted.filter(
      (n) => n.getAttribute("class")?.includes("axylo-slice") && n.tagName === "path",
    );
    expect(slices).toHaveLength(3);
    expect(doc.log.removed.filter((n) => n.tagName === "path")).toHaveLength(0);
    const T = 2 * Math.PI;
    const R = 156,
      r = R * 0.58;
    expect(slices.map((n) => n.getAttribute("d"))).toEqual([
      sector(230, 160, R, r, 0, T / 4),
      sector(230, 160, R, r, T / 4, T / 4 + T / 2),
      sector(230, 160, R, r, T * 0.75, T),
    ]);
    // Markup order: slices first, then the side legend (swatch rect + text per row).
    expect(svg.children.map((n) => n.tagName)).toEqual([
      "path",
      "path",
      "path",
      "rect",
      "text",
      "rect",
      "text",
      "rect",
      "text",
    ]);
    expect(svg.children[3]!.getAttribute("x")).toBe(String(640 - 180 + 4));
  });

  it("wide layout without positive values keeps the centred placeholder", () => {
    const s = prep(donutDriver, { data: [{ label: "Z", value: 0 }] });
    const { svg } = root();
    donutDriver.measureAndRender(s, env("en"), asSvg(svg), 31);
    const note = svg.children[0]!;
    expect(note.text).toBe("No positive values");
    expect(note.getAttribute("x")).toBe("320");
    expect(note.getAttribute("y")).toBe("160");
  });

  it("narrow layout is unchanged: centred, labels inside", () => {
    const s = prep(donutDriver, { data });
    const { svg } = root();
    donutDriver.measureAndRender(s, env("en", 400, 300), asSvg(svg), 31);
    const first = svg.children[0]!.getAttribute("d")!;
    expect(first.startsWith(`M${200 + Math.sin(0) * 146},${150 - Math.cos(0) * 146}`)).toBe(true);
  });
});

describe("Intl.NumberFormat constructions under English locales", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([undefined, "en", "en-US"])(
    "uses no Intl on first use with locale %s",
    async (locale) => {
      vi.resetModules();
      const spy = vi.spyOn(Intl, "NumberFormat");
      const [
        { lineDriver },
        { areaDriver },
        { barDriver },
        { histogramDriver },
        { donutDriver },
        { radarDriver },
        { sankeyDriver },
        { chordDriver },
        { treeDriver },
        { graphDriver },
        { parallelDriver },
      ] = await Promise.all([
        import("../src/charts/line"),
        import("../src/charts/area"),
        import("../src/charts/bar"),
        import("../src/charts/histogram"),
        import("../src/charts/donut"),
        import("../src/charts/radar"),
        import("../src/charts/sankey"),
        import("../src/charts/chord"),
        import("../src/charts/tree"),
        import("../src/charts/graph"),
        import("../src/charts/parallel"),
      ]);

      const run = <O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>, index = 0) => {
        const state = prep(driver, options);
        const { svg } = root();
        driver.measureAndRender(state, env(locale ?? "en"), asSvg(svg), 31);
        expect(svg.childElementCount, driver.kind).toBeGreaterThan(0);
        expect(driver.readPoint(state, index)?.text, driver.kind).toBeTruthy();
        expect(driver.summary(state), driver.kind).toBeTruthy();
        expect(driver.table(state, 0, 10).rows.length, driver.kind).toBeGreaterThan(0);
        expect(spy, driver.kind).not.toHaveBeenCalled();
      };

      const data = {
        x: Float64Array.of(0, 1, 2, 3),
        series: [{ name: "A", values: Float64Array.of(1.5, 2, 3.25, 4) }],
      };
      run(lineDriver, { data });
      run(areaDriver, { data });
      run(barDriver, { data });
      run(histogramDriver, { values: [0, 1, 2, 4, 5], bins: 2 });
      run(donutDriver, {
        data: [
          { label: "A", value: 1 },
          { label: "B", value: 3 },
        ],
        locale,
      });
      run(radarDriver, {
        axes: [
          { name: "Speed", max: 10 },
          { name: "Power", max: 10 },
          { name: "Range", max: 10 },
          { name: "Armor", max: 10 },
        ],
        series: [
          { name: "A", values: [5, 10, 0, 2.5] },
          { name: "B", values: [10, 5, NaN, 7.5] },
        ],
        locale,
      });
      run(
        sankeyDriver,
        {
          links: [
            { source: "A", target: "B", value: 3 },
            { source: "A", target: "C", value: 1 },
            { source: "B", target: "C", value: 2 },
          ],
          locale,
        },
        3,
      );
      run(chordDriver, {
        labels: ["A", "B", "C"],
        matrix: [
          [1, 2, 0],
          [3, 0, 0],
          [0, 0, 0],
        ],
        locale,
      });
      run(
        treeDriver,
        {
          data: {
            label: "R",
            children: [
              {
                label: "A",
                children: [
                  { label: "a1", value: 2 },
                  { label: "a2", value: 3 },
                ],
              },
              { label: "B", value: 5 },
            ],
          },
          locale,
        },
        2,
      );
      run(graphDriver, {
        nodes: [
          { id: "a", group: "g1", value: 1 },
          { id: "b", group: "g1" },
          { id: "c", group: "g2" },
          { id: "d" },
          { id: "e", label: "E" },
        ],
        edges: [
          { source: "a", target: "b" },
          { source: "b", target: "c" },
          { source: "c", target: "a" },
          { source: "a", target: "d", directed: true },
          { source: 3, target: 3 },
        ],
        locale,
      });
      run(parallelDriver, {
        names: ["a", "b", "c", "d"],
        dimensions: [
          { label: "Power", values: [100, 200, 150, NaN] },
          { label: "Weight", values: [1.5, 2.5, 2, 1] },
          { label: "Price", values: [10, 40, 30, 20] },
        ],
        locale,
      });
    },
  );
});
