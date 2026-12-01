import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts";
import { SERIES_PAINT } from "../src/charts/basic-core";
import { donutDriver, type DonutOptions } from "../src/charts/donut";
import { pieDriver } from "../src/charts/pie";
import { funnelDriver, type FunnelOptions } from "../src/charts/funnel";
import { INK, MUTED_INK, SURFACE_INK, angleWithin, toPolar } from "../src/charts/polar-core";
import { ROOT_FILL, SEPARATOR } from "../src/charts/hierarchy-core";
import { AXYLO_CSS } from "../src/theme/css";
import { DARK, LIGHT } from "../src/theme/palette";
import { FakeDocument, type FakeElement } from "./hierarchy/fake-dom";

const sink = () => {
  const list: Diagnostic[] = [];
  return { list, report: (d: Diagnostic) => void list.push(d) };
};
function prepared<O, S, P>(driver: ChartDriver<O, S, P>, options: O): S {
  const notes = sink(), result = driver.prepare(options, notes);
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes.list)}`);
  return result.state;
}
function render<O, S, P>(driver: ChartDriver<O, S, P>, state: S, width: number, height: number): FakeElement {
  const env: RenderEnv = { width, height, locale: "en-US", theme: { values: {}, forcedColors: false } };
  const svg = new FakeDocument().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(state, env, svg as unknown as SVGSVGElement, 31);
  return svg;
}
const hasClass = (e: FakeElement, name: string) => (e.getAttribute("class") ?? "").split(" ").includes(name);
const byClass = (svg: FakeElement, name: string) => svg.all((e) => hasClass(e, name));

// WCAG 2.x relative luminance and contrast ratio, written from the definition rather than imported.
function luminanceOf(hex: string): number {
  const h = hex.replace("#", ""), full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  const channel = (i: number) => {
    const v = parseInt(full.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}
const ratio = (a: string, b: string) => {
  const x = luminanceOf(a), y = luminanceOf(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};
/** Every literal colour a default series paint can resolve to: its hex fallback and both scheme palettes. */
const defaultPaints = (i: number): string[] => {
  const slot = i % SERIES_PAINT.length;
  return [/#[0-9a-f]{6}/i.exec(SERIES_PAINT[slot]!)![0], LIGHT.series[slot]!, DARK.series[slot]!];
};

// RTE éCO2mix-style French generation mix (shares in %), long labels on a thin ring.
const ECO2MIX: DonutOptions["data"] = [
  { label: "Nucléaire", value: 64.8 },
  { label: "Hydraulique", value: 11.9 },
  { label: "Éolien", value: 8.7 },
  { label: "Solaire", value: 5.1 },
  { label: "Gaz", value: 6.2 },
  { label: "Bioénergies", value: 2.1 },
  { label: "Fioul", value: 0.8 },
  { label: "Charbon", value: 0.4 },
];

/**
 * Spec geometry for the no-side-legend layout (width < 550): centre at the middle, outer = min(cx, cy) - 4,
 * inner = outer * ratio. A 12 px label is estimated at 7 px per character plus 8 px, 14 px tall.
 */
function assertLabelsInsideRing(svg: FakeElement, width: number, height: number, innerRatio: number): number {
  const cx = width / 2, cy = height / 2, outer = Math.min(cx, cy) - 4, inner = outer * innerRatio;
  const slices = byClass(svg, "axylo-slice");
  const labels = byClass(svg, "axylo-slice-label");
  for (const t of labels) {
    const x = Number(t.getAttribute("x")), y = Number(t.getAttribute("y"));
    const w = Array.from(t.textContent).length * 7 + 8;
    // The label's slice is the one whose sector holds the label centre.
    const [, centreAngle] = toPolar({ x: cx, y: cy }, x, y, 0);
    expect(Number.isFinite(centreAngle)).toBe(true);
    for (const [dx, dy] of [[-w / 2, -7], [w / 2, -7], [-w / 2, 7], [w / 2, 7], [0, -7], [0, 7], [-w / 2, 0], [w / 2, 0]] as const) {
      const r = Math.hypot(x + dx - cx, y + dy - cy);
      expect(r).toBeGreaterThanOrEqual(inner);
      expect(r).toBeLessThanOrEqual(outer);
    }
    expect(t.getAttribute("fill")).not.toBe("white");
    expect(slices.length).toBeGreaterThan(0);
  }
  return labels.length;
}

/** The ink of each inside label reaches 4.5:1 on every paint its slice can resolve to, or it carries the halo. */
function assertInkContrast(svg: FakeElement, data: DonutOptions["data"], width: number, height: number): void {
  const cx = width / 2, cy = height / 2;
  const slices = byClass(svg, "axylo-slice");
  for (const t of byClass(svg, "axylo-slice-label")) {
    const fill = t.getAttribute("fill")!;
    const [, angle] = toPolar({ x: cx, y: cy }, Number(t.getAttribute("x")), Number(t.getAttribute("y")), 0);
    // Slices are drawn in order from angle 0; find the drawn slice whose cumulative sweep holds the label.
    const total = data.reduce((sum, d) => sum + (d.value ?? 0), 0);
    let from = 0, index = -1;
    for (let i = 0; i < data.length; i++) {
      const to = from + ((data[i]!.value ?? 0) / total) * 2 * Math.PI;
      if (to > from && angleWithin(angle, from, to)) index = i;
      from = to;
    }
    expect(index).toBeGreaterThanOrEqual(0);
    const own = data[index]!.color;
    // A default paint resolves per scheme (fallback hex, light or dark palette) unseen by the driver: one fixed
    // ink cannot be proven on all three, so the label must take the theme ink with the page-colour halo.
    if (!own) expect(defaultPaints(index).every((p) => ratio("#111827", p) >= 4.5) || defaultPaints(index).every((p) => ratio("#ffffff", p) >= 4.5) || hasClass(t, "axylo-text-halo")).toBe(true);
    if (hasClass(t, "axylo-text-halo")) {
      expect(fill).toBe("var(--axylo-text, currentColor)");
      continue;
    }
    expect(["#111827", "#ffffff"]).toContain(fill);
    expect(ratio(fill, own!)).toBeGreaterThanOrEqual(4.5);
    expect(slices.some((s) => s.getAttribute("data-index") === String(index))).toBe(true);
  }
}

describe("C5.5 donut and pie slice labels", () => {
  it("a thin éCO2mix ring never spills a label outside its slice and never paints white text", () => {
    const options: DonutOptions = { data: ECO2MIX, innerRadiusRatio: 0.86 };
    const svg = render(donutDriver, prepared(donutDriver, options), 500, 300);
    assertLabelsInsideRing(svg, 500, 300, 0.86);
    assertInkContrast(svg, ECO2MIX, 500, 300);
    // Ring thickness is 146 - 125.56 ≈ 20 px. A label is kept only when its whole box fits inside its slice;
    // otherwise it is omitted (the tooltip and table keep the full name), never drawn across the ring edge.
    for (const t of byClass(svg, "axylo-slice-label")) expect(t.textContent.length).toBeGreaterThan(0);
    expect(svg.all((e) => e.tagName === "text" && e.getAttribute("fill") === "white")).toHaveLength(0);
  });

  it("a ring under 16 px thick draws no inside labels at all", () => {
    const svg = render(donutDriver, prepared(donutDriver, { data: ECO2MIX, innerRadiusRatio: 0.92 }), 500, 300);
    // outer 146, inner 134.32: 11.7 px thick.
    expect(byClass(svg, "axylo-slice-label")).toHaveLength(0);
  });

  it("a thick ring labels the dominant slice in full, legibly", () => {
    const svg = render(donutDriver, prepared(donutDriver, { data: ECO2MIX, innerRadiusRatio: 0.4 }), 500, 300);
    const texts = byClass(svg, "axylo-slice-label").map((t) => t.textContent);
    expect(texts).toContain("Nucléaire");
    assertLabelsInsideRing(svg, 500, 300, 0.4);
    assertInkContrast(svg, ECO2MIX, 500, 300);
  });

  it("pie labels follow the same rules (inner radius 0)", () => {
    const svg = render(pieDriver, prepared(pieDriver, { data: ECO2MIX }), 500, 300);
    expect(byClass(svg, "axylo-slice-label").map((t) => t.textContent)).toContain("Nucléaire");
    assertLabelsInsideRing(svg, 500, 300, 0);
    assertInkContrast(svg, ECO2MIX, 500, 300);
  });

  it("a known pastel slice gets dark ink; an unparseable custom paint gets the theme ink with a halo", () => {
    const data = [{ label: "Pâle", value: 60, color: "#fde68a" }, { label: "Marque", value: 40, color: "rgb(10 20 30)" }];
    const svg = render(donutDriver, prepared(donutDriver, { data, innerRadiusRatio: 0.3 }), 500, 300);
    const [pale, brand] = byClass(svg, "axylo-slice-label");
    expect(pale!.textContent).toBe("Pâle");
    expect(pale!.getAttribute("fill")).toBe("#111827");
    expect(ratio("#111827", "#fde68a")).toBeGreaterThanOrEqual(4.5);
    expect(brand!.textContent).toBe("Marque");
    expect(brand!.getAttribute("fill")).toBe("var(--axylo-text, currentColor)");
    expect(hasClass(brand!, "axylo-text-halo")).toBe(true);
  });

  it("for any slices and ring ratio, every inside label stays inside the ring with a legible ink", () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ label: fc.string({ minLength: 1, maxLength: 24 }), value: fc.integer({ min: 1, max: 1000 }) }), { minLength: 1, maxLength: 8 }),
        fc.double({ min: 0, max: 0.95, noNaN: true }),
        (raw, innerRatio) => {
          const data = raw.map((d, i) => ({ label: `${i}${d.label}`, value: d.value }));
          const svg = render(donutDriver, prepared(donutDriver, { data, innerRadiusRatio: innerRatio }), 500, 300);
          assertLabelsInsideRing(svg, 500, 300, innerRatio);
          assertInkContrast(svg, data, 500, 300);
        },
      ),
      { numRuns: 120 },
    );
  });

  it("the wide side legend gives each row an 8×8 swatch in its slice paint and theme-inherited text", () => {
    const svg = render(donutDriver, prepared(donutDriver, { data: ECO2MIX }), 640, 300);
    const swatches = byClass(svg, "axylo-swatch"), rows = byClass(svg, "axylo-slice-label");
    expect(swatches).toHaveLength(ECO2MIX.length);
    expect(rows).toHaveLength(ECO2MIX.length);
    swatches.forEach((r, i) => {
      expect(r.getAttribute("width")).toBe("8");
      expect(r.getAttribute("height")).toBe("8");
      expect(r.getAttribute("fill")).toBe(SERIES_PAINT[i % SERIES_PAINT.length]);
    });
    for (const t of rows) expect(t.getAttribute("fill")).toBeNull();
  });
});

describe("C5.5 base SVG text rule and halo (theme/css.ts)", () => {
  it("gives every .axylo .axylo-svg text an inherited theme fill, so none falls back to SVG's black", () => {
    // Set on the svg (nested under .axylo) and inherited: a fill attribute on the text or an ancestor, and the
    // .axylo-axis rule, still win, which a layered rule on text itself would not allow.
    const nested = AXYLO_CSS.slice(AXYLO_CSS.indexOf("  .axylo {\n    /*"));
    expect(nested).toMatch(/\.axylo-svg \{[^}]*fill: var\(--axylo-text, currentColor\); \}/);
  });
  it("fills .axylo-note (SVG text ignores color)", () => {
    expect(AXYLO_CSS).toMatch(/\.axylo-note \{[^}]*fill: var\(--axylo-muted, var\(--axylo-default-muted\)\);/);
  });
  it("defines the reusable halo and its forced-colors form", () => {
    expect(AXYLO_CSS).toContain(".axylo .axylo-text-halo { paint-order: stroke fill; stroke: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); stroke-width: 3.5px; stroke-linejoin: round; }");
    const forced = AXYLO_CSS.slice(AXYLO_CSS.indexOf("@media (forced-colors: active)"));
    expect(forced).toContain(".axylo .axylo-text-halo { fill: CanvasText; stroke: Canvas; forced-color-adjust: none; }");
    // Inside the cascade layer, so any unlayered page rule still wins.
    expect(AXYLO_CSS.indexOf(".axylo .axylo-text-halo")).toBeGreaterThan(AXYLO_CSS.indexOf("@layer axylo {"));
  });
});

describe("C5.5 driver tokens", () => {
  const src = (file: string) => readFileSync(resolve(import.meta.dirname, "../src/charts", file), "utf8");
  it("polar-core and hierarchy-core name only tokens the theme defines", () => {
    for (const file of ["polar-core.ts", "hierarchy-core.ts"]) {
      expect(src(file)).not.toMatch(/--axylo-ink\b|--axylo-ink-muted|--axylo-surface\b(?!-)/);
    }
    expect(INK).toBe("var(--axylo-text, currentColor)");
    expect(MUTED_INK).toMatch(/^var\(--axylo-muted, var\(--axylo-default-muted/);
    for (const paint of [SURFACE_INK, SEPARATOR]) expect(paint).toMatch(/^var\(--axylo-background, var\(--axylo-backdrop, var\(--axylo-default-background/);
    expect(ROOT_FILL).toContain("--axylo-default-grid");
  });
});

describe("C5.5 funnel stage labels", () => {
  it("cuts long stage labels to the right gutter so none runs past the viewBox", () => {
    const long = "Inscription confirmée par courriel après vérification du numéro de téléphone";
    const options: FunnelOptions = { stages: [{ name: long, value: 1000 }, { name: `${long} (2)`, value: 400 }, { name: "Achat", value: 90 }] };
    for (const width of [640, 360, 240]) {
      const svg = render(funnelDriver, prepared(funnelDriver, options), width, 300);
      const labels = byClass(svg, "axylo-slice-label");
      expect(labels.length).toBeGreaterThan(0);
      for (const t of labels) {
        const right = Number(t.getAttribute("x")) + Array.from(t.textContent).length * 7;
        expect(right).toBeLessThanOrEqual(width);
        expect(t.getAttribute("fill")).toBeNull();
      }
      expect(labels.some((t) => t.textContent.endsWith("…"))).toBe(true);
    }
  });
});
