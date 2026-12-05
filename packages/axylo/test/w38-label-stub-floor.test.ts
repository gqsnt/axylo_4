import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { fitLabel } from "../src/charts/hierarchy-core";
import { sunburstDriver } from "../src/charts/sunburst";
import { treemapDriver } from "../src/charts/treemap";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// A cut label must still name its node: editorial practice (and Axylo's funnel side labels) keep at least three
// glyphs before the ellipsis and otherwise omit the label, because "A…" or "Fi…" reads as noise, not a name.
const FLOOR = 3;
const glyphs = (s: string) => Array.from(s).length;
const stub = (s: string) => s.endsWith("…") && glyphs(s) - 1 < FLOOR;

class Element extends FakeElement {
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
}
class Document extends FakeDocument {
  override createElement(name: string) {
    return new Element(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}

const viewport = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en",
  theme: { values: {}, forcedColors: false },
});

type Driver = typeof sunburstDriver | typeof treemapDriver;
function labels(driver: Driver, data: unknown, width: number, height: number): string[] {
  const result = driver.prepare({ data }, { report() {} }, undefined);
  if (!result.ok) throw new Error("Rejected test fixture");
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  driver.measureAndRender(
    result.state,
    viewport(width, height),
    svg as unknown as SVGSVGElement,
    DIRTY_ALL,
  );
  return svg
    .all((el) => el.tagName === "text" && /-label/.test(el.getAttribute("class") ?? ""))
    .map((el) => el.textContent);
}

// A two-level budget breakdown with long department names and a long tail of small programmes.
const budget = {
  label: "Federal budget",
  children: [
    ["Social Security", [420, 180, 90]],
    ["Health and Human Services", [300, 120, 60, 30]],
    ["Defense", [260, 140, 50]],
    ["Treasury", [120, 40]],
    ["Veterans Affairs", [80, 30, 12]],
    ["Agriculture", [60, 20, 8, 5]],
    ["Education", [45, 25, 6]],
    ["Transportation", [40, 15, 7, 4]],
    ["Homeland Security", [30, 12, 5]],
    ["Housing and Urban Development", [28, 10, 4, 3]],
    ["Justice", [18, 8, 3]],
    ["Energy", [14, 6, 2]],
    ["Commerce", [9, 4, 2]],
    ["Interior", [8, 3, 2]],
  ].map(([label, parts]) => ({
    label,
    children: (parts as number[]).map((value, k) => ({
      label: `${label as string} programme ${k + 1}`,
      value,
    })),
  })),
};
const SIZES = [
  [200, 200],
  [240, 240],
  [280, 280],
  [360, 220],
  [320, 320],
  [480, 360],
  [640, 480],
  [960, 640],
] as const;

describe("hierarchy labels never shrink to an unreadable stub", () => {
  it("cuts with at least three glyphs before the ellipsis, or omits the label", () => {
    // 6.2 px per glyph: 19 px holds 3 glyphs (a 2-glyph stub + ellipsis), 25 px holds 4 (3 + ellipsis).
    expect(fitLabel("Financials", 19, 6.2)).toBe("");
    expect(fitLabel("Financials", 25, 6.2)).toBe("Fin…");
    expect(fitLabel("Financials", 32, 6.2)).toBe("Fina…");
    expect(fitLabel("Fin", 19, 6.2)).toBe("Fin");
    expect(fitLabel("Ox", 13, 6.2)).toBe("Ox");
    // Trailing spaces trimmed off the cut must not slip a stub past the floor.
    expect(fitLabel("Ab    Cdefgh", 32, 6.2)).toBe("");
  });

  it("for any text and room, the result is the whole text, a cut of three or more glyphs, or nothing", () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 30 }), fc.integer({ min: 0, max: 80 }), (text, room) => {
        const out = fitLabel(text, room, 6.2);
        expect(glyphs(out) * 6.2).toBeLessThanOrEqual(room + 1e-9);
        if (out && out !== text) {
          expect(out.endsWith("…")).toBe(true);
          expect(glyphs(out.slice(0, -1).trimEnd())).toBeGreaterThanOrEqual(FLOOR);
          expect(text.startsWith(out.slice(0, -1))).toBe(true);
        }
      }),
    );
  });

  it("an editorial sunburst and treemap draw no stub label at any common size", () => {
    let total = 0;
    const found: string[] = [];
    for (const [w, h] of SIZES)
      for (const driver of [sunburstDriver, treemapDriver]) {
        const all = labels(driver, budget, w, h);
        total += all.length;
        found.push(...all.filter(stub).map((t) => `${driver.kind} ${w}x${h}: ${t}`));
      }
    expect(total).toBeGreaterThan(0);
    expect(found).toEqual([]);
  });
});
