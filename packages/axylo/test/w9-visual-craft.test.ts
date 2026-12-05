// W9 visual craft: editorial frame CSS, end-label halo in dark mode, and end-label glyph geometry per size bucket.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { EDITORIAL_CSS, relaxLabels, sizeOf } from "../src/features/editorial.js";
import { DARK, LIGHT } from "../src/theme/palette.js";
import { AXYLO_BASE_CSS } from "../src/theme/css.js";
import { line } from "../src/defaults/line.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

/** Declarations of the last rule whose selector list contains `selector` exactly. */
function rule(css: string, selector: string): string {
  let found = "";
  for (const m of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g))
    if (m[1]!.split(",").some((s) => s.trim() === selector)) found += m[2] + ";";
  return found;
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
};

describe("W9 editorial frame CSS", () => {
  it("title, subtitle and source wrap long words instead of overflowing a narrow figure", () => {
    for (const cls of [".axylo-ed-title", ".axylo-ed-sub", ".axylo-ed-source"])
      expect(rule(EDITORIAL_CSS, cls)).toContain("overflow-wrap:anywhere");
  });
  it("source line keeps an 11 px floor and separates its rule from the glyphs", () => {
    const source = rule(EDITORIAL_CSS, ".axylo-ed-source");
    const size = /font-size:max\((\d+)px,([\d.]+)em\)/.exec(source);
    expect(size).not.toBeNull();
    // The figure's own size is max(12px, 1em): at its smallest the source is max(floor, 12 * em).
    expect(Math.max(+size![1]!, 12 * +size![2]!)).toBeGreaterThanOrEqual(11);
    expect(source).toMatch(/padding-top:\.?\d/);
    expect(source).toContain("border-top:1px solid");
  });
  it("end-label halo follows the scheme like .axylo-text-halo: no bare white fallback, round joins", () => {
    const label = rule(EDITORIAL_CSS, ".axylo-ed-label");
    expect(label).not.toMatch(/var\(--axylo-background,#fff\)/);
    const stroke = (decls: string) =>
      /(?:^|;)\s*stroke:\s*([^;]+)/.exec(decls)?.[1]!.replace(/\s+/g, "");
    // Same chain as the base halo, plus a system-colour fallback for pages without the opt-in base sheet.
    const base = stroke(rule(AXYLO_BASE_CSS, ".axylo .axylo-text-halo"))!;
    expect(base).toContain("var(--axylo-default-background)");
    expect(stroke(label)).toBe(
      base.replace("var(--axylo-default-background)", "var(--axylo-default-background,Canvas)"),
    );
    expect(label).toContain("stroke-linejoin:round");
    // The default it lands on is the scheme background in both schemes.
    expect(AXYLO_BASE_CSS).toContain(
      `--axylo-default-background: light-dark(${LIGHT.background},${DARK.background});`,
    );
  });
  it("every dark series label reaches 3:1 on the dark halo, which a white halo would not give", () => {
    const halo = DARK.background;
    for (const ink of DARK.series) expect(contrast(ink, halo)).toBeGreaterThanOrEqual(3);
    // The old #fff fallback: at least one dark-scheme ink sits under 3:1 against it.
    expect(Math.min(...DARK.series.map((ink) => contrast(ink, "#ffffff")))).toBeLessThan(3);
  });
});

describe("W9 end-label glyph geometry", () => {
  // EDITORIAL_CSS font sizes; a sans-serif's ascent and descent are about 0.8 em and 0.2 em, the halo is 3 px wide.
  const fontOf = (size: "s" | "m" | "l") => (size === "l" ? 13 : 11);
  const HALO = 1.5;
  it("label font sizes in the CSS match the geometry assumed here", () => {
    expect(rule(EDITORIAL_CSS, ".axylo-ed-label")).toContain("font-size:11px");
    expect(rule(EDITORIAL_CSS, "[data-axylo-size=l] .axylo-ed-label")).toContain("font-size:13px");
    expect([480, 960, 1600].map(sizeOf)).toEqual(["s", "m", "l"]);
  });
  it("for any end values and size, no label's halo touches another label's glyphs and none clips the plot top", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("s" as const, "m" as const, "l" as const),
        fc.array(fc.double({ min: -50, max: 350, noNaN: true }), { minLength: 1, maxLength: 24 }),
        (size, want) => {
          const font = fontOf(size),
            gap = size === "l" ? 16 : 13,
            top = 0,
            bottom = 300;
          const ys = relaxLabels(Float64Array.from(want), gap, top + gap - 3, bottom);
          if (!ys) return want.length * gap > bottom - (top + gap - 3);
          const sorted = Array.from(ys).sort((a, b) => a - b);
          for (let i = 0; i < sorted.length; i++) {
            // Glyph box of label i: [baseline - 0.8 em, baseline + 0.2 em].
            if (sorted[i]! - 0.8 * font < top - 1e-9) return false;
            if (i && sorted[i - 1]! + 0.2 * font + HALO > sorted[i]! - 0.8 * font + 1e-9)
              return false;
          }
          return true;
        },
      ),
    );
  });
  it("the pre-W9 13 px pitch would let 13 px labels touch at the l bucket", () => {
    expect(13 - 13 * (0.8 + 0.2) - HALO).toBeLessThan(0);
    expect(16 - 13 * (0.8 + 0.2) - HALO).toBeGreaterThan(0);
  });
});

// Real root mount in the repo's fake DOM (same harness as c20-editorial-ux): the pitch the feature actually draws.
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

describe("W9 crowded end labels at the s/m/l buckets", () => {
  it.each([
    [600, 13],
    [960, 13],
    [1600, 16],
  ] as const)("width %i: four tied series ends use a %i px pitch", async (w, gap) => {
    W = w;
    const doc = new SizedDocument();
    const host = doc.createElement("div");
    doc.body.append(host);
    const x = Float64Array.from({ length: 20 }, (_, i) => i);
    // Equal end values force every label onto the same wanted y, so the relaxation sets the pitch exactly.
    const series = [0, 1, 2, 3].map((s) => ({
      name: `Series ${s}`,
      values: x.map((_, i) => (i === 19 ? 50 : i * (s + 1))),
    }));
    const chart = line(host as unknown as HTMLElement, {
      label: "Tied ends",
      data: { x, series },
    });
    try {
      await chart.ready;
      await Promise.resolve();
      const ys = host
        .all((e) => e.getAttribute("class") === "axylo-ed-label")
        .map((e) => +e.getAttribute("y")!)
        .sort((a, b) => a - b);
      expect(ys.length).toBe(4);
      for (let i = 1; i < ys.length; i++) expect(ys[i]! - ys[i - 1]!).toBeCloseTo(gap, 10);
    } finally {
      chart.destroy();
    }
  });
});
