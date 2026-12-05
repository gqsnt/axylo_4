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
import { donut, donutDriver } from "../src/charts/donut";
import { pie } from "../src/charts/pie";
import { legend } from "../src/features/chrome";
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

  it("evicts old formatter recipes when the shared pool fills", () => {
    const spy = vi.spyOn(Intl, "DateTimeFormat");
    const date = Date.UTC(2026, 0, 29);
    const axes = Array.from({ length: 65 }, (_, i) =>
      createTimeAxis({ locale: `en-US-x-pool${i}`, timeZone: "UTC" }),
    );
    for (const axis of axes) expect(axis.format(date)).toBe("Jan 29");
    expect(spy).toHaveBeenCalledTimes(65);
    for (const axis of axes.slice(1)) axis.format(date);
    expect(spy).toHaveBeenCalledTimes(65);
    axes[0]!.format(date);
    expect(spy).toHaveBeenCalledTimes(66);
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
  get parentNode() {
    return this.parent;
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  querySelector(selector: string): Node | null {
    return this.children.find((child) => selector === `:scope > .${child.className}`) ?? null;
  }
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
  documentElement = this.createElement("html");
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
  // Independent sector geometry from the fixture. The default layout centres the circle at
  // (width / 2, height / 2) with radius min(width, height) / 2 − 12; inner = radius · 0.58 (the default ratio).
  const sector = (cx: number, cy: number, R: number, r: number, from: number, to: number) => {
    const p = (rad: number, a: number) => `${cx + Math.sin(a) * rad},${cy - Math.cos(a) * rad}`;
    const large = +(to - from > Math.PI);
    return `M${p(R, from)}A${R},${R} 0 ${large} 1 ${p(R, to)}L${p(r, to)}A${r},${r} 0 ${large} 0 ${p(r, from)}Z`;
  };
  const T = 2 * Math.PI;
  const render = (o: Parameters<typeof donutDriver.prepare>[0], width = 640, height = 320) => {
    const s = prep(donutDriver, o);
    const { doc, svg } = root();
    donutDriver.measureAndRender(s, env("en", width, height), asSvg(svg), 31);
    return { doc, svg };
  };
  const byClass = (svg: Node, name: string) =>
    svg.all().filter((n) => (n.getAttribute("class") ?? "").split(" ").includes(name));

  it("wide layout: every slice path inserted exactly once, none removed, centred exact geometry", () => {
    const { doc, svg } = render({ data });
    const slices = doc.log.inserted.filter(
      (n) => n.getAttribute("class")?.includes("axylo-slice") && n.tagName === "path",
    );
    expect(slices).toHaveLength(3);
    expect(doc.log.removed.filter((n) => n.tagName === "path")).toHaveLength(0);
    // 640×320: centre (320, 160), radius 160 − 12 = 148.
    const R = 148,
      r = R * 0.58;
    expect(slices.map((n) => n.getAttribute("d"))).toEqual([
      sector(320, 160, R, r, 0, T / 4),
      sector(320, 160, R, r, T / 4, T / 4 + T / 2),
      sector(320, 160, R, r, T * 0.75, T),
    ]);
    // No side list under the default: no swatches, and every text is an inside slice label.
    expect(svg.all().filter((n) => n.tagName === "rect")).toHaveLength(0);
    expect(byClass(svg, "axylo-swatch")).toHaveLength(0);
  });

  it("tags every slice with data-series equal to its index, for legend() toggling", () => {
    const { svg } = render({ data });
    const slices = byClass(svg, "axylo-slice");
    expect(slices.map((n) => n.getAttribute("data-series"))).toEqual(["0", "1", "2"]);
    for (const n of slices)
      expect(n.getAttribute("data-series")).toBe(n.getAttribute("data-index"));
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

  it("reports a duplicate label even when its first row has no arc", () => {
    const diagnostics = sink();
    const data = [
      { label: "A", value: null },
      { label: "B", value: 0 },
      { label: "A", value: 1 },
    ];
    expect(donutDriver.prepare({ data }, diagnostics).ok).toBe(false);
    expect(diagnostics.list).toMatchObject([{ code: "AX108", field: "label", index: 2 }]);
  });

  it("narrow layout: centred, labels inside", () => {
    const { svg } = render({ data }, 400, 300);
    const first = svg.children[0]!.getAttribute("d")!;
    // 400×300: centre (200, 150), radius 150 − 12 = 138.
    expect(first.startsWith(`M${200 + Math.sin(0) * 138},${150 - Math.cos(0) * 138}`)).toBe(true);
    expect(byClass(svg, "axylo-slice-label").map((n) => n.text)).toEqual(["A", "B", "C"]);
  });

  it("fits a long inside label at a Unicode code point boundary", () => {
    // The full-circle label has room for 21 code points at 640 × 320, including its ellipsis.
    const prefix = "A".repeat(19) + "😀";
    const label = prefix + "\t \u00a0".repeat(500) + "Z";
    const { svg } = render({ data: [{ label, value: 1 }], labels: "inside" });
    expect(byClass(svg, "axylo-slice-label").map((n) => n.text)).toEqual([prefix + "…"]);
  });

  it.each(["donut", "pie"] as const)(
    "%s auto labels defer to the mounted legend and inside labels override it",
    async (kind) => {
      for (const [mode, showLegend, expected] of [
        [undefined, true, []],
        ["auto", true, []],
        ["auto", false, ["A", "B", "C"]],
        ["inside", true, ["A", "B", "C"]],
      ] as const) {
        const el = new Doc().createElement("div");
        const target = el as unknown as HTMLElement;
        const options = { data, labels: mode };
        const extras = {
          size: { width: 640, height: 320 },
          features: showLegend ? [legend()] : [],
        };
        const chart =
          kind === "donut" ? donut(target, options, extras) : pie(target, options, extras);
        try {
          await chart.ready;
          expect(byClass(el, "axylo-legend")).toHaveLength(showLegend ? 1 : 0);
          expect(byClass(el, "axylo-slice-label").map((label) => label.text)).toEqual(expected);
          expect(byClass(el, "axylo-slice")).toHaveLength(3);
        } finally {
          chart.destroy();
        }
      }
    },
  );

  it("the grouped legend offers recovery after hiding every drawn slice", async () => {
    const el = new Doc().createElement("div");
    const chart = donut(
      el as unknown as HTMLElement,
      { data: [1, 9, 8, 2, 7, 6, 5, 4, 3].map((value) => ({ label: `Slice ${value}`, value })) },
      { size: { width: 640, height: 320 }, features: [legend()] },
    );
    try {
      await chart.ready;
      const marks = byClass(el, "axylo-slice");
      const slice = marks.find((el) => el.getAttribute("data-series") === "9");
      expect(byClass(el, "axylo-legend-label").map((n) => n.text)).toEqual([
        "Slice 9",
        "Slice 8",
        "Slice 7",
        "Slice 6",
        "Slice 5",
        "Slice 4",
        "Slice 3",
        "Other (2)",
      ]);
      expect(slice).toBeDefined();
      chart.legend.toggle(9);
      expect(slice!.getAttribute("display")).toBe("none");
      expect(byClass(el, "axylo-legend-reset")).toHaveLength(0);
      for (const index of [1, 2, 4, 5, 6, 7, 8]) chart.legend.setVisible(index, false);
      expect(marks.map((n) => n.getAttribute("display"))).toEqual(Array(8).fill("none"));
      expect(byClass(el, "axylo-legend-reset").map((n) => n.text)).toEqual([
        "All series hidden. Show all",
      ]);
    } finally {
      chart.destroy();
    }
  });

  it("property: only positive slices count toward grouping, with ties kept in input order", () => {
    fc.assert(
      fc.property(
        fc.array(fc.option(fc.integer({ min: 0, max: 10 }), { nil: null }), { maxLength: 80 }),
        (values) => {
          const data = values.map((value, i) => ({ label: `Slice ${i}`, value }));
          const positive = data.map((_, i) => i).filter((i) => values[i]! > 0);
          const keep =
            positive.length > 8
              ? positive
                  .slice()
                  .sort((a, b) => values[b]! - values[a]! || a - b)
                  .slice(0, 7)
                  .sort((a, b) => a - b)
              : positive;
          const state = prep(donutDriver, { data });
          const grouped = positive.filter((i) => !keep.includes(i));
          expect([...state.shown]).toEqual(grouped.length ? [...keep, data.length] : keep);
          expect(donutDriver.table(state, 0, 1).total).toBe(data.length);
          if (grouped.length) {
            const value = grouped.reduce((sum, i) => sum + values[i]!, 0);
            const total = positive.reduce((sum, i) => sum + values[i]!, 0);
            expect(state.other?.label).toBe(`Other (${grouped.length})`);
            expect(state.other?.value).toBeCloseTo(value, 10);
            expect(state.other?.share).toBeCloseTo(value / total, 14);
          } else expect(state.other).toBeUndefined();
        },
      ),
      { numRuns: 1_000 },
    );
  });

  it("draws eight arcs for 100,000 rows, even when the largest value arrives last", () => {
    const n = 100_000;
    const data = Array.from({ length: n }, (_, i) => ({
      label: `Slice ${i}`,
      value: i === n - 1 ? 4 : i % 10_000 === 0 ? 2 : 1,
    }));
    const diagnostics = sink();
    const result = donutDriver.prepare({ data, labels: "none" }, diagnostics);
    if (!result.ok) throw new Error("Donut rejected the scale fixture");
    const { state } = result;
    const { svg } = root();
    donutDriver.measureAndRender(state, env("en"), asSvg(svg), 31);
    expect(byClass(svg, "axylo-slice").map((arc) => Number(arc.getAttribute("data-index")))).toEqual(
      [0, 10_000, 20_000, 30_000, 40_000, 50_000, n - 1, n],
    );
    expect(diagnostics.list).toMatchObject([{ code: "AX121", count: n }]);
    expect(state.other).toMatchObject({ label: `Other (${n - 7})`, value: n - 3 });
    expect(state.other?.share).toBe((n - 3) / (n + 13));
    expect(donutDriver.table(state, 0, 1).total).toBe(n);
  });

  it("keeps the grouped share finite when the total exceeds the largest double", () => {
    const largest = Number.MAX_VALUE;
    const data = Array.from({ length: 10 }, (_, i) => ({
      label: `Slice ${i}`,
      value: i < 7 ? largest : largest / 16,
    }));
    const state = prep(donutDriver, { data });
    expect(donutDriver.readPoint(state, 0)?.point.share).toBeCloseTo(16 / 115, 15);
    expect(state.other?.value).toBe((largest / 16) * 3);
    expect(state.other?.share).toBeCloseTo(3 / 115, 15);
    expect(state.ends[7]).toBe(T);
  });

  it('labels: "none" centres the circle and draws no slice text', () => {
    const { svg } = render({ data, labels: "none" });
    expect(byClass(svg, "axylo-slice")).toHaveLength(3);
    expect(svg.all().filter((n) => n.tagName === "text")).toHaveLength(0);
    expect(svg.children[0]!.getAttribute("d")).toBe(sector(320, 160, 148, 148 * 0.58, 0, T / 4));
  });

  it('labels: "side" centres the circle and list as a group and centres the rows vertically', () => {
    const { svg } = render({ data, labels: "side" });
    // List width min(640 · 0.4, 200) = 200, 16 px gutter; radius min((640 − 216) / 2, 160) − 12 = 148;
    // group width 2 · 148 + 16 + 200 = 512, so it starts at 64: centre x = 212, list x = 212 + 148 + 16 = 376.
    expect(svg.children[0]!.getAttribute("d")).toBe(sector(212, 160, 148, 148 * 0.58, 0, T / 4));
    const swatches = byClass(svg, "axylo-swatch");
    expect(swatches.map((n) => n.getAttribute("x"))).toEqual(["376", "376", "376"]);
    // Three 18 px rows centred on y = 160: they span 133…187, row centres at 142, 160, 178.
    const rows = byClass(svg, "axylo-slice-label");
    expect(rows.map((n) => Number(n.getAttribute("y")))).toEqual([142, 160, 178]);
    expect(swatches.map((n) => Number(n.getAttribute("y")) + 4)).toEqual([142, 160, 178]);
    expect(rows[0]!.text).toBe("A: 1 (25%)");
    expect(byClass(svg, "axylo-swatch").some((n) => Number(n.getAttribute("y")) < 100)).toBe(false);
  });

  it('labels: "callout" draws elbow leaders and name · share text that stay inside the viewport', () => {
    const many = [
      { label: "North", value: 40 },
      { label: "East", value: 5 },
      { label: "South", value: 3 },
      { label: "West", value: 2 },
      { label: "Centre with a long name", value: 2 },
      { label: "Islands", value: 1 },
    ];
    for (const [width, height] of [
      [640, 320],
      [360, 240],
    ] as const) {
      const { svg } = render({ data: many, labels: "callout" }, width, height);
      // Outer radius min(width · 0.28, height · 0.42), centred.
      const R = Math.min(width * 0.28, height * 0.42);
      expect(
        svg.children[0]!.getAttribute("d")!.startsWith(`M${width / 2},${height / 2 - R}`),
      ).toBe(true);
      const leaders = byClass(svg, "axylo-leader"),
        texts = byClass(svg, "axylo-slice-label");
      expect(leaders).toHaveLength(many.length);
      expect(texts).toHaveLength(many.length);
      for (const l of leaders) {
        const pts = l
          .getAttribute("d")!
          .slice(1)
          .split("L")
          .map((p) => p.split(",").map(Number));
        expect(pts).toHaveLength(3);
        const [p0, p1, p2] = pts as [number[], number[], number[]];
        // Starts 3 px off the ring; the shelf is horizontal and 10 px long.
        expect(Math.hypot(p0[0]! - width / 2, p0[1]! - height / 2)).toBeCloseTo(R + 3, 6);
        expect(p2[1]).toBe(p1[1]);
        expect(Math.abs(p2[0]! - p1[0]!)).toBe(10);
        for (const [x, y] of pts) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(width);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(height);
        }
      }
      const sides = new Map<string, number[]>();
      for (const t of texts) {
        const x = Number(t.getAttribute("x")),
          y = Number(t.getAttribute("y")),
          w = t.text.length * 7;
        const anchor = t.getAttribute("text-anchor")!;
        expect(t.text).toMatch(/ · /);
        if (anchor === "start") expect(x + w).toBeLessThanOrEqual(width);
        else expect(x - w).toBeGreaterThanOrEqual(0);
        expect(y - 6).toBeGreaterThanOrEqual(0);
        expect(y + 6).toBeLessThanOrEqual(height);
        sides.set(anchor, [...(sides.get(anchor) ?? []), y]);
      }
      // Rows on one side never sit closer than 15 px.
      for (const ys of sides.values()) {
        ys.sort((a, b) => a - b);
        for (let k = 1; k < ys.length; k++)
          expect(ys[k]! - ys[k - 1]!).toBeGreaterThanOrEqual(15 - 1e-9);
      }
    }
    const texts = byClass(render({ data, labels: "callout" }).svg, "axylo-slice-label").map(
      (t) => t.text,
    );
    expect(texts.sort()).toEqual(["A · 25%", "B · 50%", "C · 25%"]);
  });

  // Geometry of a callout layout, read back from the painted marks: each leader as points, each text as a box.
  const calloutGeometry = (svg: Node) => ({
    leaders: byClass(svg, "axylo-leader").map((l) =>
      l
        .getAttribute("d")!
        .slice(1)
        .split("L")
        .map((p) => p.split(",").map(Number) as [number, number]),
    ),
    boxes: byClass(svg, "axylo-slice-label").map((t) => {
      // 12 px text at about 7 px per character, 7 px above and below its middle baseline.
      const x = Number(t.getAttribute("x")),
        y = Number(t.getAttribute("y")),
        w = t.text.length * 7;
      const left = t.getAttribute("text-anchor") === "start" ? x : x - w;
      return { left, right: left + w, top: y - 7, bottom: y + 7 };
    }),
  });
  const segmentGap = (cx: number, cy: number, [x0, y0]: number[], [x1, y1]: number[]) => {
    const dx = x1! - x0!,
      dy = y1! - y0!;
    const t = Math.max(
      0,
      Math.min(1, ((cx - x0!) * dx + (cy - y0!) * dy) / (dx * dx + dy * dy || 1)),
    );
    return Math.hypot(x0! + t * dx - cx, y0! + t * dy - cy);
  };
  const boxGap = (
    cx: number,
    cy: number,
    b: { left: number; right: number; top: number; bottom: number },
  ) => Math.hypot(Math.max(b.left - cx, 0, cx - b.right), Math.max(b.top - cy, 0, cy - b.bottom));

  it("callout rows pushed level with the circle keep their text and leaders off the slices", () => {
    // Six 1% slices meet at the bottom of the circle, where only 23 px lie below the ring's 14 px reach:
    // the rows must climb up beside the circle, and before this fix their text was drawn over the slices.
    const data = [
      { label: "Big", value: 46 },
      ..."abcdef".split("").map((c) => ({ label: `Tiny ${c}`, value: 1 })),
      { label: "Rest", value: 48 },
    ];
    const { svg } = render({ data, labels: "callout" }, 640, 320);
    const R = Math.min(640 * 0.28, 320 * 0.42);
    const { leaders, boxes } = calloutGeometry(svg);
    expect(boxes).toHaveLength(8);
    for (const b of boxes) expect(boxGap(320, 160, b)).toBeGreaterThan(R);
    for (const pts of leaders) {
      expect(Math.hypot(pts[0]![0]! - 320, pts[0]![1]! - 160)).toBeCloseTo(R + 3, 6);
      for (let k = 1; k < pts.length; k++)
        expect(segmentGap(320, 160, pts[k - 1]!, pts[k]!)).toBeGreaterThan(R);
    }
  });

  it("for any slices, callout text never overlaps the circle", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 1, maxLength: 9 }),
        fc.integer({ min: 320, max: 900 }),
        fc.integer({ min: 120, max: 600 }),
        (values, width, height) => {
          const data = values.map((value, i) => ({ label: `Slice ${i}`, value }));
          const { svg } = render({ data, labels: "callout" }, width, height);
          const { leaders, boxes } = calloutGeometry(svg);
          if (!leaders.length) return;
          const R = Math.min(width * 0.28, height * 0.42),
            cx = width / 2,
            cy = height / 2;
          for (const b of boxes) expect(boxGap(cx, cy, b)).toBeGreaterThan(R);
        },
      ),
      { numRuns: 300 },
    );
  });

  it("falls back to inside labels when one side has too many callouts for the height", () => {
    // The seven small slices lie on the left. Their 105 px of rows exceed the 98 px available.
    const data = [{ label: "A", value: 70 }, ..."BCDEFGH"].map((item) =>
      typeof item === "string" ? { label: item, value: 1 } : item,
    );
    const { svg } = render({ data, labels: "callout", innerRadiusRatio: 0.1 }, 360, 114);
    expect(byClass(svg, "axylo-leader")).toHaveLength(0);
    expect(byClass(svg, "axylo-slice")).toHaveLength(8);
    expect(byClass(svg, "axylo-slice-label").map((n) => n.text)).toEqual(["A"]);
    expect(svg.children[0]!.getAttribute("d")).toMatch(/^M180,12A45,45/);
  });

  it("centerLabel draws a value and subtitle inside the donut hole, apart from slice labels", () => {
    const { svg } = render({ data, centerLabel: { value: "1,234", subtitle: "Total" } });
    const inner = 148 * 0.58;
    const [value] = byClass(svg, "axylo-value"),
      [sub] = byClass(svg, "axylo-tick");
    expect(value!.text).toBe("1,234");
    expect(value!.getAttribute("x")).toBe("320");
    expect(value!.getAttribute("y")).toBe("154");
    expect(value!.getAttribute("text-anchor")).toBe("middle");
    expect(value!.getAttribute("class")).not.toContain("axylo-slice-label");
    expect(sub!.text).toBe("Total");
    expect(sub!.getAttribute("y")).toBe("172");
    // The value box (about 0.6 em per character) fits inside the hole.
    const size = Number(value!.getAttribute("font-size"));
    expect(size).toBeGreaterThanOrEqual(12);
    expect(Math.hypot((0.6 * size * 5) / 2, 6 + size / 2)).toBeLessThanOrEqual(inner);
    const plain = render({ data, centerLabel: "42" }).svg;
    expect(byClass(plain, "axylo-value")[0]!.getAttribute("y")).toBe("160");
    expect(byClass(plain, "axylo-tick")).toHaveLength(0);
    // A hole under 32 px radius (148 · 0.2 = 29.6) gets no centre text.
    expect(
      byClass(render({ data, centerLabel: "42", innerRadiusRatio: 0.2 }).svg, "axylo-value"),
    ).toHaveLength(0);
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
