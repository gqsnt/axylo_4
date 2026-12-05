import sizeCaps from "../../../scripts/size-caps.json" with { type: "json" };
import { resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { rawNumber, type TableDriver } from "../src/shell/runtime";
import { waterfallDriver, type WaterfallOptions } from "../src/charts/waterfall";
import { lollipopDriver, type LollipopOptions } from "../src/charts/lollipop";
import { dumbbellDriver, type DumbbellOptions } from "../src/charts/dumbbell";
import { slopeDriver, type SlopeOptions } from "../src/charts/slope";
import { calendarDriver, civilFromDays, daysFromCivil, parseCivilDate, weekdayOf, type CalendarOptions } from "../src/charts/calendar";
import { calendarCells, decodeCalendarCells } from "./calendar-cells";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const { gzip9Bytes, sourceGzip9Bytes } = sizeCaps;

// The shared fake lacks the few members the cartesian frame touches (same shim as vnext-cartesian.test.ts).
class Node extends FakeElement {
  get localName(): string {
    return this.tagName;
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string): Node {
    return new Node(this, tag);
  }
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}

const env: RenderEnv = { width: 640, height: 300, locale: "en-US", theme: { values: {}, forcedColors: false } };
const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared<O, S, P>(driver: ChartDriver<O, S, P>, options: O, notes = sink()): S {
  const result = driver.prepare(options, notes);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function render<O, S, P>(driver: ChartDriver<O, S, P>, state: S): FakeElement {
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const byClass = (svg: FakeElement, name: string) => svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const csv = <O, S, P>(driver: ChartDriver<O, S, P>, s: S) => (driver as unknown as TableDriver<O, S, P>).table(s, 0, 1000, rawNumber).rows;

describe("waterfall", () => {
  const steps: WaterfallOptions = {
    steps: [
      { label: "Open", value: 100 },
      { label: "Sales", value: 40 },
      { label: "Costs", value: -65 },
      { label: "Mid", kind: "subtotal" },
      { label: "Tax", value: -5 },
      { label: "Close", kind: "total", value: 70 },
    ],
  };
  it("keeps exact running totals; checkpoints anchor at zero; connectors join adjacent bars", () => {
    const s = prepared(waterfallDriver, steps);
    expect(Array.from(s.total)).toEqual([100, 140, 75, 75, 70, 70]);
    expect(waterfallDriver.readPoint(s, 3)!.point).toMatchObject({ kind: "subtotal", total: 75 });
    const svg = render(waterfallDriver, s);
    expect(byClass(svg, "axylo-bar")).toHaveLength(6);
    expect(byClass(svg, "axylo-connector")).toHaveLength(1);
    expect(byClass(svg, "axylo-connector")[0]!.getAttribute("d")!.match(/M/g)).toHaveLength(5);
    expect(byClass(svg, "axylo-bar")[2]!.getAttribute("fill")).toContain("--axylo-series-2");
    expect(byClass(svg, "axylo-bar")[3]!.getAttribute("fill")).toContain("--axylo-series-3");
    expect(waterfallDriver.summary(s)).toContain("net change 70");
  });
  it("table, CSV and the three data forms agree", () => {
    const a = prepared(waterfallDriver, steps);
    const b = prepared(waterfallDriver, { data: { categories: ["Open", "Sales", "Costs", "Mid", "Tax", "Close"], values: [100, 40, -65, NaN, -5, 70], kinds: ["delta", "delta", "delta", "subtotal", "delta", "total"] } });
    expect(Array.from(b.total)).toEqual(Array.from(a.total));
    const t = waterfallDriver.table(a, 0, 10);
    expect(t.columns).toEqual(["Step", "Kind", "Delta", "Total"]);
    expect(csv(waterfallDriver, a)[2]).toEqual(["Costs", "delta", "-65", "75"]);
  });
  it("a disagreeing checkpoint is AX199: warning by default, error and rejected when strict", () => {
    const bad: WaterfallOptions = { steps: [{ label: "A", value: 1 }, { label: "T", kind: "total", value: 2 }] };
    const loose = sink();
    const s = prepared(waterfallDriver, bad, loose);
    expect(loose.list.map((d) => [d.code, d.severity])).toEqual([["AX199", "warning"]]);
    expect(s.total[1]).toBe(1);
    const strict = sink();
    expect(waterfallDriver.prepare({ ...bad, strict: true }, strict).ok).toBe(false);
    expect(strict.list[0]).toMatchObject({ code: "AX199", severity: "error" });
    const within = sink();
    prepared(waterfallDriver, { steps: [{ label: "A", value: 0.1 }, { label: "B", value: 0.2 }, { label: "T", kind: "total", value: 0.3 }] }, within);
    expect(within.list).toEqual([]);
  });
  it("non-finite deltas are gaps (AX103) and do not move the total; horizontal draws too", () => {
    const notes = sink();
    const s = prepared(waterfallDriver, { orientation: "horizontal", steps: [{ label: "A", value: 5 }, { label: "B", value: Infinity }, { label: "C", value: 2 }] }, notes);
    expect(notes.list.map((d) => d.code)).toEqual(["AX103"]);
    expect(Array.from(s.total)).toEqual([5, 5, 7]);
    expect(byClass(render(waterfallDriver, s), "axylo-bar")).toHaveLength(2);
    expect(waterfallDriver.table(s, 0, 5).rows[1]![2]).toBe("No data");
    expect(prepared(waterfallDriver, { steps: [] }).total.length).toBe(0);
  });
  it("mismatched columns are AX100; an overflowing step is a gap that keeps the running total", () => {
    const notes = sink();
    expect(waterfallDriver.prepare({ categories: ["a", "b"], values: [1] }, notes).ok).toBe(false);
    expect(notes.list[0]).toMatchObject({ code: "AX100", severity: "error" });
    const gaps = sink();
    const s = prepared(waterfallDriver, { categories: ["a", "b", "c"], values: [Number.MAX_VALUE, Number.MAX_VALUE, -1] }, gaps);
    expect(Array.from(s.total)).toEqual([Number.MAX_VALUE, Number.MAX_VALUE, Number.MAX_VALUE - 1]);
    expect(gaps.list.some((d) => d.code === "AX103")).toBe(true);
  });
  it("for any deltas the final total is their sum and every total is conserved", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: -1e6, max: 1e6 }), { maxLength: 40 }), (values) => {
        const s = prepared(waterfallDriver, { steps: [...values.map((value, i) => ({ label: `S${i}`, value })), { label: "T", kind: "total" as const }] });
        let sum = 0;
        values.forEach((v, i) => {
          sum += v;
          expect(s.total[i]).toBe(sum);
        });
        expect(s.total[values.length]).toBe(sum);
      }),
    );
  });
});

describe("lollipop", () => {
  const multi: LollipopOptions = { categories: ["A", "B", "C"], series: [{ name: "X", values: [3, -2, 5] }, { name: "Y", values: [1, 4, NaN] }] };
  it("draws stems from zero and heads for finite values, dodging series", () => {
    const s = prepared(lollipopDriver, multi);
    const svg = render(lollipopDriver, s);
    expect(byClass(svg, "axylo-point")).toHaveLength(5);
    expect(byClass(svg, "axylo-stem")).toHaveLength(2);
    expect(s.cx[0]).not.toBe(s.cx[3]);
  });
  it("keyboard, table and CSV agree", () => {
    const s = prepared(lollipopDriver, multi);
    expect(lollipopDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(lollipopDriver.navigate(s, 0, "ArrowDown")).toBe(3);
    expect(lollipopDriver.readPoint(s, 4)!.text).toBe("Y, B: 4");
    expect(lollipopDriver.table(s, 0, 10).columns).toEqual(["Category", "X", "Y"]);
    expect(csv(lollipopDriver, s)).toEqual([["A", "3", "1"], ["B", "-2", "4"], ["C", "5", ""]]);
  });
  it("shuffled numeric x navigates in sorted order; duplicate x is AX108", () => {
    const s = prepared(lollipopDriver, { x: [30, 10, 20], values: [1, 2, 3] });
    expect(s.band).toBe(10);
    expect(lollipopDriver.navigate(s, 1, "ArrowRight")).toBe(2);
    expect(lollipopDriver.navigate(s, 2, "ArrowRight")).toBe(0);
    expect(lollipopDriver.navigate(s, 0, "ArrowLeft")).toBe(2);
    const notes = sink();
    expect(lollipopDriver.prepare({ x: [1, 2, 1], values: [1, 2, 3] }, notes).ok).toBe(false);
    expect(notes.list[0]).toMatchObject({ code: "AX108", severity: "error" });
  });
  it("numeric x, single values, and zero clamped into an explicit domain", () => {
    const s = prepared(lollipopDriver, { x: [10, 20, 30], values: [5, 6, 7], yDomain: [4, 8], orientation: "horizontal" });
    expect(lollipopDriver.table(s, 0, 5).columns[0]).toBe("X");
    const stems = byClass(render(lollipopDriver, s), "axylo-stem")[0]!.getAttribute("d")!;
    expect(stems).toMatch(/^M48,/);
  });
});

describe("dumbbell", () => {
  const options: DumbbellOptions = { categories: ["N", "S"], start: [10, 14], end: [16, 9.5], startLabel: "2023", endLabel: "2024" };
  it("reads exact signed change and pairs markers with a stem", () => {
    const s = prepared(dumbbellDriver, options);
    expect(dumbbellDriver.readPoint(s, 1)!.text).toBe("S: 2023 14, 2024 9.5, change -4.5");
    const svg = render(dumbbellDriver, s);
    expect(byClass(svg, "axylo-point")).toHaveLength(4);
    expect(byClass(svg, "axylo-stem")).toHaveLength(1);
    const fills = byClass(svg, "axylo-point").map((e) => e.getAttribute("fill"));
    expect(fills.filter((f) => f!.includes("--axylo-series-1"))).toHaveLength(2);
    expect(fills.filter((f) => f!.includes("--axylo-series-2"))).toHaveLength(2);
  });
  it("table and CSV agree; mismatched lengths are AX100", () => {
    const s = prepared(dumbbellDriver, { data: { categories: options.categories, start: options.start, end: options.end }, startLabel: "2023", endLabel: "2024", orientation: "vertical" });
    expect(dumbbellDriver.table(s, 0, 5).columns).toEqual(["Category", "2023", "2024", "Change"]);
    expect(csv(dumbbellDriver, s)).toEqual([["N", "10", "16", "6"], ["S", "14", "9.5", "-4.5"]]);
    const notes = sink();
    expect(dumbbellDriver.prepare({ categories: ["A"], start: [1, 2], end: [1] }, notes).ok).toBe(false);
    expect(notes.list[0]!.code).toBe("AX100");
  });
  it("for any pair, change is end − start exactly", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.double({ noNaN: true, min: -1e9, max: 1e9 }), fc.double({ noNaN: true, min: -1e9, max: 1e9 })), { minLength: 1, maxLength: 20 }), (pairs) => {
        const s = prepared(dumbbellDriver, { categories: pairs.map((_, i) => `C${i}`), start: pairs.map((p) => p[0]), end: pairs.map((p) => p[1]) });
        pairs.forEach((p, i) => expect(dumbbellDriver.readPoint(s, i)!.point.change).toBe(p[1] - p[0]));
      }),
    );
  });
});

describe("slope", () => {
  const options: SlopeOptions = { columns: ["2022", "2023", "2024"], series: [{ name: "A", values: [10, 12, 30] }, { name: "B", values: [20, NaN, 5] }, { name: "C", values: [7, NaN, NaN] }] };
  it("summary names the largest riser and faller; missing values break the line", () => {
    const s = prepared(slopeDriver, options);
    expect(slopeDriver.summary(s)).toContain("Largest increase: A +20");
    expect(slopeDriver.summary(s)).toContain("Largest decrease: B -15");
    const svg = render(slopeDriver, s);
    expect(byClass(svg, "axylo-line")).toHaveLength(3);
    expect(byClass(svg, "axylo-point")).toHaveLength(6);
  });
  it("keyboard, table and CSV agree; fewer than two columns is AX100", () => {
    const s = prepared(slopeDriver, options);
    expect(slopeDriver.navigate(s, 0, "ArrowDown")).toBe(3);
    expect(slopeDriver.navigate(s, 0, "ArrowRight")).toBe(1);
    expect(slopeDriver.table(s, 0, 5).columns).toEqual(["Series", "2022", "2023", "2024", "Change"]);
    expect(csv(slopeDriver, s)).toEqual([["A", "10", "12", "30", "20"], ["B", "20", "", "5", "-15"], ["C", "7", "", "", ""]]);
    expect(slopeDriver.prepare({ columns: ["only"], series: [] }, sink()).ok).toBe(false);
  });
  it("two-column change is last minus first", () => {
    fc.assert(
      fc.property(fc.integer(), fc.integer(), (a, b) => {
        const s = prepared(slopeDriver, { columns: ["x", "y"], series: [{ values: [a, b] }] });
        expect(s.change[0]).toBe(b - a);
      }),
    );
  });
  it("change needs both named endpoints, never a nearer finite value", () => {
    const s = prepared(slopeDriver, { columns: ["a", "b", "c"], series: [{ values: [NaN, 4, 9] }, { values: [1, 5, NaN] }, { values: [2, NaN, 8] }] });
    expect(Number.isNaN(s.change[0]!)).toBe(true);
    expect(Number.isNaN(s.change[1]!)).toBe(true);
    expect(s.change[2]).toBe(6);
  });
});

describe("calendar", () => {
  it("a repeated date is AX108 even when its first value is missing", () => {
    const notes = sink();
    expect(calendarDriver.prepare({ dates: ["2025-01-01", "2025-01-01"], values: [NaN, 3] }, notes).ok).toBe(false);
    expect(notes.list.some((d) => d.code === "AX108" && d.index === 1)).toBe(true);
  });
  it("validates civil dates strictly", () => {
    expect(parseCivilDate("2024-02-29")).not.toBeNull();
    for (const bad of ["2025-02-29", "2026-04-31", "1900-02-29", "2024-13-01", "2024-1-01", "2024-01-00"]) expect(parseCivilDate(bad)).toBeNull();
    expect(parseCivilDate("2000-02-29")).not.toBeNull();
    const notes = sink();
    expect(calendarDriver.prepare({ dates: ["2025-02-29"], values: [1] }, notes).ok).toBe(false);
    expect(notes.list[0]).toMatchObject({ code: "AX199", severity: "error" });
  });
  it("weekdays come from integer math (known dates) and do not drift across DST changes", () => {
    expect(daysFromCivil(1970, 1, 1)).toBe(0);
    expect(weekdayOf(daysFromCivil(2024, 2, 29))).toBe(4); // Thursday
    expect(weekdayOf(daysFromCivil(2000, 1, 1))).toBe(6); // Saturday
    // US spring-forward (2025-03-09) and fall-back (2025-11-02): consecutive civil days stay one apart.
    expect(parseCivilDate("2025-03-10")! - parseCivilDate("2025-03-09")!).toBe(1);
    expect(parseCivilDate("2025-11-03")! - parseCivilDate("2025-11-02")!).toBe(1);
    const s = prepared(calendarDriver, { dates: ["2025-03-08", "2025-03-09", "2025-03-10"], values: [1, 2, 3] });
    expect(calendarDriver.table(s, 0, 5).rows.map((r) => r[0])).toEqual(["2025-03-08", "2025-03-09", "2025-03-10"]);
  });
  it("for any day number, civil round-trips and the weekday advances by one", () => {
    fc.assert(
      fc.property(fc.integer({ min: -800000, max: 800000 }), (z) => {
        const [y, m, d] = civilFromDays(z);
        expect(daysFromCivil(y, m, d)).toBe(z);
        expect(weekdayOf(z + 1)).toBe((weekdayOf(z) + 1) % 7);
        if (y >= 0 && y <= 9999) expect(parseCivilDate(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`)).toBe(z);
      }),
    );
  });
  it("lays out week columns by weekStart, spans years, and navigates by day and week", () => {
    const options: CalendarOptions = { entries: [{ date: "2024-12-30", value: 1 }, { date: "2025-01-05", value: 4 }], startDate: "2024-12-29" };
    const sunday = prepared(calendarDriver, options);
    const monday = prepared(calendarDriver, { ...options, weekStart: 1 });
    expect(sunday.lead).toBe(0); // 2024-12-29 is a Sunday
    expect(monday.lead).toBe(6);
    expect(calendarDriver.summary(sunday)).toContain("2024-12-29 to 2025-01-05, 2 days with data");
    const observations = new Map([[1, 1], [7, 4]]);
    for (const [state, lead] of [[sunday, 0], [monday, 6]] as const) {
      const paths = byClass(render(calendarDriver, state), "axylo-cell");
      expect(paths).toHaveLength(3);
      expect(decodeCalendarCells(paths)).toEqual(calendarCells(640, 300, lead, 8, observations, 1, 4));
    }
    expect(calendarDriver.navigate(sunday, 0, "ArrowRight")).toBe(7);
    expect(calendarDriver.navigate(sunday, 0, "ArrowDown")).toBe(1);
    expect(calendarDriver.navigate(sunday, 3, "End")).toBe(7);
    expect(csv(calendarDriver, sunday)[1]).toEqual(["2024-12-30", "1"]);
    expect(csv(calendarDriver, sunday)[2]).toEqual(["2024-12-31", ""]);
    const lookup = calendarDriver.createLookup!(sunday);
    const p = sunday.plot!;
    const size = p.height / 7;
    expect(lookup.hit(p.left + size * 1.5, p.top + size * 0.5)).toEqual({ index: 7, distance: 0 });
  });
});

describe("source bundles", () => {
  const bundle = (src: string, prod: boolean) =>
    build({
      stdin: { contents: src, resolveDir: process.cwd() },
      bundle: true,
      write: false,
      format: "esm",
      minify: prod,
      treeShaking: true,
      ignoreAnnotations: true,
      metafile: true,
      define: { __DEV__: String(!prod), __BENCH__: "false" },
      logLevel: "silent",
    });
  for (const name of ["waterfall", "lollipop", "dumbbell", "slope", "calendar"] as const)
    it(`charts/${name}: bare import 0 B, within its gzip-9 cap, and line stays free of it`, async () => {
      const entry = resolve(`packages/axylo/src/charts/${name}.ts`);
      for (const prod of [true, false]) expect((await bundle(`import '${entry}';`, prod)).outputFiles[0]!.contents.byteLength).toBe(0);
      const used = await bundle(`export * from '${entry}';`, true);
      const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
      console.log(`${name} source production ${bytes} B gz9`);
      expect(bytes).toBeLessThanOrEqual(sourceGzip9Bytes[`axylo/charts/${name}`]);
    });
  it("charts/line does not reach the extension modules and stays within the gzip-9 cap", async () => {
    const used = await bundle(`export * from '${resolve("packages/axylo/src/charts/line.ts")}';`, true);
    expect(Object.keys(used.metafile.inputs).filter((f) => /waterfall|lollipop|dumbbell|slope|calendar|extension-core/.test(f))).toEqual([]);
    const bytes = gzipSync(used.outputFiles[0]!.contents, { level: 9 }).byteLength;
    console.log(`line source production ${bytes} B gz9`);
    expect(bytes).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });
  it("strips diagnostic prose in production bundles for waterfall and calendar", async () => {
    const wf = await bundle(`export * from '${resolve("packages/axylo/src/charts/waterfall.ts")}';`, true);
    const cal = await bundle(`export * from '${resolve("packages/axylo/src/charts/calendar.ts")}';`, true);
    const wfCode = wf.outputFiles[0]!.text;
    const calCode = cal.outputFiles[0]!.text;
    expect(wfCode).not.toContain("differs from the running total");
    expect(calCode).not.toContain("not a valid YYYY-MM-DD");
  });
});

describe("E1-A review regressions: dense calendar, observed summary, geometry hit-testing, slope labels/dashes", () => {
  it("dense multi-year 320px calendar emits positive cell widths, non-colliding labels, and observed summary bounds", () => {
    const notes = sink();
    const s = prepared(
      calendarDriver,
      { startDate: "2023-01-01", endDate: "2025-12-31", dates: ["2023-06-15", "2024-02-29"], values: [3, 5], colorRange: [0, 100] },
      notes,
    );
    expect(notes.list).toEqual([]);
    // Summary reports observed extrema (3 to 5), not colorRange (0 to 100).
    const sum = calendarDriver.summary(s);
    expect(sum).toContain("3");
    expect(sum).toContain("5");
    expect(sum).not.toContain("100");
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    calendarDriver.measureAndRender(s, { ...env, width: 320, height: 140 }, svg as unknown as SVGSVGElement, 31);
    const paths = byClass(svg, "axylo-cell");
    expect(paths).toHaveLength(3);
    // June 15 is day 165 of 2023; Feb 29 is day 59 of 2024, after 365 days of 2023.
    const observations = new Map([[165, 3], [365 + 59, 5]]);
    expect(decodeCalendarCells(paths)).toEqual(calendarCells(320, 140, 0, 365 + 366 + 365, observations, 0, 100));
    const monthLabels = svg.all((e) => e.tagName === "text" && e.getAttribute("y") === "12");
    for (let i = 1; i < monthLabels.length; i++) {
      expect(Number(monthLabels[i]!.getAttribute("x")) - Number(monthLabels[i - 1]!.getAttribute("x"))).toBeGreaterThanOrEqual(27.9);
    }
  });

  it("geometry-aware hit-testing hits painted bars/stems/endpoints and skips missing gaps", () => {
    const narrowEnv: RenderEnv = { ...env, width: 400, height: 240 };
    // Waterfall: gap at index 1 must never be hit even right where it would sit.
    const wf = prepared(waterfallDriver, { steps: [{ label: "A", value: 10 }, { label: "Gap", value: NaN }, { label: "C", value: 15 }] });
    const wfSvg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    waterfallDriver.measureAndRender(wf, narrowEnv, wfSvg as unknown as SVGSVGElement, 31);
    const wfLookup = waterfallDriver.createLookup!(wf);
    expect(wfLookup.hit(wf.cx[0]!, wf.cy[0]!)?.index).toBe(0);
    expect(wfLookup.hit(wf.cx[2]!, wf.cy[2]!)?.index).toBe(2);
    expect(wfLookup.hit(0, 0)).toBeNull();
    // Dumbbell: pointing directly at category 0's start endpoint selects 0, and missing row 2 is never hit.
    const db = prepared(dumbbellDriver, { categories: ["A", "B", "Missing"], start: [0, 45, NaN], end: [100, 55, NaN] });
    const dbSvg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    dumbbellDriver.measureAndRender(db, narrowEnv, dbSvg as unknown as SVGSVGElement, 31);
    const dbLookup = dumbbellDriver.createLookup!(db);
    const circles = dbSvg.all((e) => e.tagName === "circle");
    const aStart = circles[0]!;
    expect(dbLookup.hit(Number(aStart.getAttribute("cx")), Number(aStart.getAttribute("cy")))?.index).toBe(0);
    expect(Number.isNaN(db.bounds[2 * 4]!)).toBe(true);
    // Slope: missing last-column value gets no direct label at the last column, and second series gets a stroke-dasharray.
    const sl = prepared(slopeDriver, {
      columns: ["A", "B", "C"],
      series: [{ name: "MissingEnd", values: [1, 100, NaN] }, { name: "Complete", values: [5, 10, 20] }],
    });
    const slSvg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    slopeDriver.measureAndRender(sl, { ...env, width: 500, height: 240 }, slSvg as unknown as SVGSVGElement, 31);
    const labels = byClass(slSvg, "axylo-label").map((e) => e.textContent);
    expect(labels).not.toContain("MissingEnd");
    const lines = byClass(slSvg, "axylo-line");
    expect(lines[1]?.getAttribute("stroke-dasharray")).toBeTruthy();
  });
});
