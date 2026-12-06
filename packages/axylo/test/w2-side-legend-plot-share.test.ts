import { describe, expect, it } from "vitest";
import { AXYLO_FEEL_LEGEND_LAYOUT_CSS } from "../src/theme/feel-css.js";

// A side legend makes the figure a wrapping flex row: stage, then legend. Flexbox breaks lines on each item's
// hypothetical size: its flex basis clamped by min-width, percentages resolved against the figure. The legend's
// basis is its max-content width. When stage + legend fit on one line, the stage gets only what the legend
// leaves. A 0 basis, as before, left a 20 px plot beside a 300 px legend in a 320 px figure. A legend that
// does not fit beside the stage's share wraps under a full-width plot instead.
function stageRule(css: string): string {
  const rule = /&\[data-legend-side\]\s*>\s*\.axylo-stage\s*\{([^}]*)\}/.exec(css);
  expect(rule).not.toBeNull();
  return rule![1]!;
}

function px(value: string | undefined, figure: number): number {
  if (!value) return 0;
  const n = Number.parseFloat(value);
  return value.trim().endsWith("%") ? (n / 100) * figure : n;
}

/** The stage's width on a figure `figure` px wide beside a legend `legend` px wide at max-content. */
function plotWidth(css: string, figure: number, legend: number): number {
  const rule = stageRule(css);
  const flex = /(?:^|;)\s*flex:\s*([^;]+)/.exec(rule)?.[1]?.trim().split(/\s+/) ?? [];
  const basis = px(flex[2], figure);
  const floor = px(/min-width:\s*([^;]+)/.exec(rule)?.[1], figure);
  const hypothetical = Math.max(basis, floor);
  // The legend wraps to its own line, so the stage is alone on its line and grows to the whole width.
  if (hypothetical + legend > figure) return figure;
  return figure - legend;
}

describe("side legend keeps the plot readable on a narrow figure", () => {
  it("never leaves the plot less than half of a 320 px figure, for any legend width", () => {
    for (let legend = 0; legend <= 400; legend += 10) {
      expect(plotWidth(AXYLO_FEEL_LEGEND_LAYOUT_CSS, 320, legend)).toBeGreaterThanOrEqual(160);
    }
  });

  it("keeps a short side legend beside the plot on a wide figure", () => {
    expect(plotWidth(AXYLO_FEEL_LEGEND_LAYOUT_CSS, 800, 150)).toBe(650);
  });

  it("still lets the stage shrink below its content", () => {
    // The svg is absolutely positioned; an auto minimum would pin the stage to the spacer's min-content.
    expect(stageRule(AXYLO_FEEL_LEGEND_LAYOUT_CSS)).toMatch(/min-width:\s*0\s*;/);
  });
});
