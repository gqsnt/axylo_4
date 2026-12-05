import { describe, expect, it } from "vitest";
import { barDriver, donutDriver, lineDriver } from "axylo";
import { line } from "axylo/charts/line-base";
import { renderToString, VirtualDocument } from "../src/index.js";

const TREND = {
  label: "Trend",
  data: { x: [1, 2, 3], series: [{ name: "A", values: [12345.5, 23456.5, 34567.5] }] },
};
const BARS = {
  label: "Bars",
  categories: ["Q1", "Q2"],
  series: [{ name: "Sales", values: [12345.5, 23456.5] }],
};

describe("@axylo/ssr survives malformed locales", () => {
  // Intl throws RangeError on each of these; they are what servers really pass (POSIX names, raw headers, unset).
  it.each([["en_US"], ["*"], [""], ["en-"], ["not a locale"], [" en "]])(
    "renders with locale %j instead of throwing",
    (locale) => {
      for (const [driver, options] of [
        [lineDriver, TREND],
        [barDriver, BARS],
      ] as const) {
        const res = renderToString(driver as never, options as never, {
          locale,
          idPrefix: "t",
          includeTable: true,
        });
        expect(res.svg).toMatch(/<(?:path|rect)\b/);
        expect(res.html).not.toMatch(/\bNaN\b|undefined/);
      }
    },
  );

  it("draws an unusable locale exactly as English", () => {
    const english = renderToString(lineDriver, TREND, {
      locale: "en",
      idPrefix: "t",
      includeTable: true,
    });
    for (const locale of ["*", "", "not a locale"]) {
      const res = renderToString(lineDriver, TREND, { locale, idPrefix: "t", includeTable: true });
      expect(res.svg).toBe(english.svg);
      expect(res.summary).toBe(english.summary);
    }
  });

  it("reads a POSIX-style name as its BCP 47 tag (spec F6: formatted for the page locale)", () => {
    const posix = renderToString(lineDriver, TREND, {
      locale: "de_DE",
      idPrefix: "t",
      includeTable: true,
    });
    const tag = renderToString(lineDriver, TREND, {
      locale: "de-DE",
      idPrefix: "t",
      includeTable: true,
    });
    expect(posix.svg).toBe(tag.svg);
    expect(posix.summary).toBe(tag.summary);
    // German groups with a period and uses a decimal comma.
    expect(posix.html).toContain("12.345,5");
  });

  it("keeps the locale the caller gave in the hydration marker", () => {
    const res = renderToString(lineDriver, TREND, { locale: "en_US", idPrefix: "t" });
    expect(res.html).toContain('data-axylo-driver="line 1 en_US"');
  });
});

describe("@axylo/ssr rejection errors name the field", () => {
  it("reports the code with its field and index (spec F8: negative donut value is AX120)", () => {
    const options = {
      data: [
        { label: "A", value: 3 },
        { label: "B", value: -2 },
      ],
    };
    expect(() => renderToString(donutDriver, options)).toThrow(
      /@axylo\/ssr: driver "donut" rejected options \(AX120 value\[1\]/,
    );
  });
});

describe("axylo/charts/line-base on a page with a malformed lang", () => {
  it.each([["en_US"], ["de_DE"], ["*"]])(
    "paints its first frame on <html lang=%j>",
    async (lang) => {
      const doc = new VirtualDocument({ locale: "en" });
      doc.documentElement.lang = lang;
      const host = doc.createElement("div");
      // Scientific notation is the value line-base always formats through Intl, even on English pages.
      const options = {
        label: "Trend",
        data: { x: [1, 2, 3], series: [{ name: "A", values: [1e21, 2e21, 3e21] }] },
      };
      const chart = line(host as unknown as HTMLElement, options, {
        size: { width: 640, height: 360 },
        focusable: false,
      });
      // The first frame is deferred; a formatter that throws there rejects `ready` and removes the chart.
      await expect(chart.ready).resolves.toBeUndefined();
      expect(host.toHTML()).toMatch(/<path\b/);
      chart.destroy();
    },
  );
});
