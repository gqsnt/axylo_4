import { describe, expect, it } from "vitest";
import type { Diagnostic } from "../src/shell/contracts.js";
import { mount } from "../src/shell/index.js";
import { pageLocale } from "../src/shell/dom.js";
import { donutDriver } from "../src/charts/donut.js";
import { barDriver } from "../src/charts/bar.js";

const docWithLang = (lang: unknown) => ({ documentElement: { lang } }) as unknown as Document;

describe("a rejected mount says why (development builds)", () => {
  // Spec F8 / 3.5: a negative donut value is AX120. The driver reports it against `value[1]`.
  const negative = {
    data: [
      { label: "A", value: 3 },
      { label: "B", value: -2 },
    ],
  };

  it("names the code, the field and the reason without a sink", () => {
    let message = "";
    try {
      mount(undefined as unknown as HTMLElement, donutDriver, { options: negative });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message.startsWith("axylo/shell: options rejected: ")).toBe(true);
    expect(message).toContain("AX120 value[1]");
    expect(message).toContain("Polar slices cannot have negative values.");
  });

  it("repeats exactly what the sink was told, so the two never disagree", () => {
    const heard: Diagnostic[] = [];
    let message = "";
    try {
      mount(undefined as unknown as HTMLElement, donutDriver, {
        options: negative,
        sink: { report: (d) => heard.push(d) },
      });
    } catch (error) {
      message = (error as Error).message;
    }
    const errors = heard.filter((d) => d.severity === "error");
    expect(errors.length).toBeGreaterThan(0);
    for (const d of errors) {
      expect(message).toContain(d.code);
      expect(message).toContain(d.message!);
    }
  });

  it("covers a column-length mismatch on another driver (AX100)", () => {
    const call = () =>
      mount(undefined as unknown as HTMLElement, barDriver, {
        options: { categories: ["Q1", "Q2", "Q3"], series: [{ name: "Sales", values: [1, 2] }] },
      });
    expect(call).toThrow(/^axylo\/shell: options rejected: AX100\b/);
  });

  it("keeps the bare message when the driver reported nothing", () => {
    const silent = { prepare: () => ({ ok: false }) } as unknown as typeof donutDriver;
    const call = () => mount(undefined as unknown as HTMLElement, silent, { options: negative });
    expect(call).toThrow(/^axylo\/shell: options rejected$/);
  });
});

describe("pageLocale: the page language as a tag Intl accepts", () => {
  it.each([
    ["en_US", "en-US"],
    ["de_DE", "de-DE"],
    ["en-us", "en-US"],
    [" fr ", "fr"],
    ["de-CH", "de-CH"],
  ])("maps %j to %j", (lang, expected) => {
    expect(pageLocale(docWithLang(lang))).toBe(expected);
  });

  it.each([[""], ["*"], ["en-"], ["not a locale"], ["c"], [undefined], [null]])(
    "falls back to English for %j",
    (lang) => {
      expect(pageLocale(docWithLang(lang))).toBe("en");
    },
  );

  it.each([["en_US"], [""], ["*"], ["en-"], ["not a locale"], ["de_DE"], [" fr "]])(
    "returns a tag every Intl constructor accepts for %j",
    (lang) => {
      const locale = pageLocale(docWithLang(lang));
      expect(() => new Intl.NumberFormat(locale)).not.toThrow();
      expect(() => new Intl.DateTimeFormat(locale)).not.toThrow();
    },
  );
});
