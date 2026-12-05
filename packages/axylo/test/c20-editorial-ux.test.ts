// C20 editorial defaults: reproduces the leaf's own label fitters (fitYAxis + fitTick) at 240/480/960/1600 px.
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  fitTick,
  fitYAxis,
  formatNumber,
  linearTicks,
  niceDomain,
} from "../src/charts/cartesian-core.js";
import { calendarAxis, compactNumber, relaxLabels, sizeOf } from "../src/features/editorial.js";
import { createTimeAxis } from "../src/features/time.js";

const WIDTHS = [240, 480, 960, 1600] as const;
const D = 864e5;

function yLabels(width: number, max: number, format: (v: number) => string): string[] {
  const plot = { left: 8, top: 8, width: width - 16, height: 200 };
  const count = Math.max(2, Math.floor(plot.height / 40));
  const ticks = linearTicks(...niceDomain(0, max, count), count);
  const axis = fitYAxis(plot as never, width, { ticks, format } as never);
  return axis.labels!.map((l) => fitTick(l, plot.left - 12));
}
function xLabels(
  width: number,
  axis: ReturnType<typeof calendarAxis>,
  min: number,
  max: number,
): string[] {
  const plotWidth = width - 100;
  const ticks = axis.ticks(min, max, Math.max(2, Math.floor(plotWidth / 80)));
  return ticks.map((t) => fitTick(axis.format(t), plotWidth + 110));
}
const ell = (a: string[]) => a.filter((l) => l.includes("…")).length;

describe("C20 step-aware compact ticks", () => {
  it("baseline leaf formatter truncates billions at 240 px; compact shows 0 ellipses at every width", () => {
    const baseline = WIDTHS.map((w) => ell(yLabels(w, 1.25e9, (v) => formatNumber(v))));
    const after = WIDTHS.map((w) => ell(yLabels(w, 1.25e9, (v) => compactNumber(v))));
    console.log("ellipsis y-ticks before", baseline, "after", after);
    expect(baseline[0]).toBeGreaterThan(0);
    expect(after).toEqual([0, 0, 0, 0]);
  });
  it("reads 1.2M / 12.5K / unit shorthand and stays exact for readouts", () => {
    expect(compactNumber(1.2e6)).toBe("1.2M");
    expect(compactNumber(12500)).toBe("12.5K");
    expect(compactNumber(-3e9, "$")).toBe("-$3B");
    expect(compactNumber(42, "%")).toBe("42%");
    expect(compactNumber(2.5e4, "kWh")).toBe("25K kWh");
    expect(compactNumber(1234567.89)).toBe("1.23456789M");
  });
  it("for any magnitude, compact y ticks never ellipsize at any width", () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 1e15, noNaN: true }),
        fc.constantFrom(...WIDTHS),
        (max, w) => ell(yLabels(w, max, (v) => compactNumber(v))) === 0,
      ),
    );
  });
});

describe("C20 calendar-context time axis", () => {
  it("puts month/year context on the first tick and boundaries, bare day numbers elsewhere, 0 ellipses", () => {
    const axis = calendarAxis("UTC", "en-US");
    for (const w of WIDTHS) {
      const labels = xLabels(w, axis, Date.UTC(2026, 0, 20), Date.UTC(2026, 1, 9));
      expect(ell(labels)).toBe(0);
      expect(labels[0]).toMatch(/2026/);
      expect(labels.slice(1).every((l) => /^\d+$/.test(l) || l === "Feb 2026")).toBe(true);
    }
    const days = calendarAxis("UTC", "en-US").ticks(Date.UTC(2026, 0, 28), Date.UTC(2026, 1, 3), 7);
    const a = calendarAxis("UTC", "en-US");
    a.ticks(Date.UTC(2026, 0, 28), Date.UTC(2026, 1, 3), 7);
    expect(days.map((t) => a.format(t))).toEqual([
      "Jan 2026",
      "29",
      "30",
      "31",
      "Feb 2026",
      "2",
      "3",
    ]);
    const y = calendarAxis("UTC", "en-US");
    const months = y.ticks(Date.UTC(2025, 9, 1), Date.UTC(2026, 3, 1), 6);
    // 6 months / 6 ticks = 30.3 d > 30 d, so timeTicks takes its 2-month step.
    expect(months.map((t) => y.format(t))).toEqual(["Nov 2025", "Jan 2026", "Mar"]);
  });
  it("axis and readout share one timezone (Asia/Tokyo), readout keeps full date", async () => {
    const axis = calendarAxis("Asia/Tokyo", "en-US");
    const x = Date.UTC(2026, 0, 13, 20); // 2026-01-14 05:00 in Tokyo, still the 13th in UTC
    const ticks = axis.ticks(Date.UTC(2026, 0, 10), Date.UTC(2026, 0, 20), 10);
    const tickOfDay = ticks.find((t) => t > x && t - x < D)!; // 2026-01-14T00:00Z = 09:00 Tokyo, same Tokyo day
    expect(axis.format(tickOfDay)).toBe("14");
    await Promise.resolve();
    const readout = axis.format(x);
    expect(readout).toBe("Jan 14, 2026, 05:00");
    expect(axis.format(tickOfDay)).toBe("Jan 14, 2026, 09:00"); // a later reading never gets the short tick label
  });

  it("shares formatters across 24 time axes with independent calendar labels", async () => {
    const locale = "en-US-x-dash",
      timeZone = "UTC";
    const constructors = vi.spyOn(Intl, "DateTimeFormat");
    try {
      const axis = Array.from({ length: 24 }, () => calendarAxis(timeZone, locale));
      const first = axis[0]!,
        second = axis[1]!,
        day = Date.UTC(2026, 0, 29),
        end = Date.UTC(2026, 1, 3);
      first.ticks(day - D, end, 6);
      expect(first.format(day)).toBe("29");
      expect(second.format(day)).toBe("Jan 29, 2026, 00:00");
      second.ticks(day, end, 5);
      expect(second.format(day)).toBe("Jan 2026");
      expect(first.format(day)).toBe("29");
      const lean = createTimeAxis({ locale, timeZone });
      expect(lean.format(day)).toBe("Jan 29");
      lean.ticks(day, Date.UTC(2026, 6, 1), 2);
      expect(lean.format(day)).toBe("Jan 2026");
      expect(constructors).toHaveBeenCalledTimes(7);

      const tokyo = calendarAxis("Asia/Tokyo", locale);
      expect(tokyo.format(day)).toBe("Jan 29, 2026, 09:00");
      expect(calendarAxis(timeZone, "en-GB").format(day)).toBe("29 Jan 2026, 00:00");
      expect(() => calendarAxis("invalid", locale)).toThrow(RangeError);

      await Promise.resolve();
      expect(first.format(day)).toBe("Jan 29, 2026, 00:00");
      expect(second.format(day)).toBe("Jan 29, 2026, 00:00");
    } finally {
      constructors.mockRestore();
    }
  });
});

describe("C20 direct end labels and responsive size", () => {
  it("for any end values, relaxed labels never overlap (0 px) and stay inside the plot, or fall back", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 300, noNaN: true }), { maxLength: 30 }),
        (ys) => {
          const out = relaxLabels(Float64Array.from(ys), 13, 10, 300);
          if (!out) return ys.length * 13 > 290;
          const s = Array.from(out).sort((p, q) => p - q);
          return s.every(
            (v, i) => v >= 10 - 1e-9 && v <= 300 + 1e-9 && (i === 0 || v - s[i - 1]! >= 13 - 1e-9),
          );
        },
      ),
    );
  });
  it("uses the 240/480/960/1600 breakpoints and never hides an axis", () => {
    expect(WIDTHS.map(sizeOf)).toEqual(["xs", "s", "m", "l"]);
    for (const w of WIDTHS)
      expect(yLabels(w, 1e6, (v) => compactNumber(v)).length).toBeGreaterThan(1);
  });
});

// Real root mount in the repo's fake DOM (from c4-defaults-entries): the leaf's own tick fitter and the feature's labels.
import { line } from "../src/defaults/line.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

let W = 640;
class SizedElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(v: string) {
    this.setAttribute("id", v);
  }
  get localName(): string {
    return this.tagName.toLowerCase();
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  get className(): string {
    return this.getAttribute("class") ?? "";
  }
  set className(v: string) {
    this.setAttribute("class", v);
  }
  get parentElement(): FakeElement | null {
    return this.parentNode;
  }
  override get clientWidth(): number {
    return W;
  }
  override get clientHeight(): number {
    return 320;
  }
}
class SizedDocument extends FakeDocument {
  override createElement(tag: string): SizedElement {
    return new SizedElement(this, tag);
  }
  override createElementNS(ns: string, tag: string): SizedElement {
    return new SizedElement(this, tag, ns);
  }
}

describe("C20 root mount at 240/480/960/1600 px", () => {
  it.each(WIDTHS)(
    "width %i: 0 ellipsis ticks, 0 px label overlap, frame + legend kept",
    async (w) => {
      W = w;
      const doc = new SizedDocument();
      const host = doc.createElement("div");
      doc.body.append(host);
      const x = Float64Array.from({ length: 40 }, (_, i) => Date.UTC(2025, 11, 20) + i * D);
      const series = [0, 1, 2, 3].map((s) => ({
        name: `Region ${s}`,
        values: x.map((_, i) => 1.2e9 + s * 1e6 + i * 1e5),
      }));
      const chart = line(host as unknown as HTMLElement, {
        label: "Revenue",
        data: { x, series },
        time: { timeZone: "UTC", locale: "en-US" },
        unit: "$",
        title: "Revenue by region",
        source: "Source: test fixture",
      });
      try {
        await chart.ready;
        await Promise.resolve();
        const texts = host.all((e) => e.tagName.toLowerCase() === "text").map((e) => e.textContent);
        const labels = host.all((e) => e.getAttribute("class") === "axylo-ed-label");
        const ys = labels.map((e) => +e.getAttribute("y")!).sort((a, b) => a - b);
        const overlap = ys.reduce((o, y, i) => (i ? Math.max(o, 13 - (y - ys[i - 1]!)) : 0), 0);
        console.log(
          `w=${w} texts=${texts.length} ellipsis=${texts.filter((t) => t.includes("…")).length} labels=${labels.length} overlapPx=${Math.max(0, overlap)} size=${host.getAttribute("data-axylo-size")}`,
          texts.slice(0, 12).join(" | "),
        );
        expect(texts.filter((t) => t.includes("…"))).toEqual([]);
        expect(Math.max(0, overlap)).toBe(0);
        expect(labels.length).toBe(w < 480 ? 0 : 4);
        expect(texts.some((t) => /\$1\.2\d*B/.test(t))).toBe(true);
        expect(texts.some((t) => /20\d\d/.test(t))).toBe(true);
        expect(host.all((e) => e.getAttribute("class") === "axylo-ed-title").length).toBe(1);
        expect(host.all((e) => e.tagName.toLowerCase() === "button").length).toBeGreaterThanOrEqual(
          4,
        );
        expect(labels.every((e) => e.parentNode?.getAttribute("aria-hidden") === "true")).toBe(
          true,
        );
      } finally {
        chart.destroy();
      }
    },
  );
});
