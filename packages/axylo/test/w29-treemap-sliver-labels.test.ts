import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { treemapDriver, type TreemapOptions } from "../src/charts/treemap";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL, DIRTY_SIZE } from "../src/shell/runtime";
import { fitLabel } from "../src/charts/hierarchy-core";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Treemap leaves on squarified slivers. Widths follow the brief's estimate of 6.5 px per glyph for an 11 px
// leaf line; a horizontal leaf needs a 34 x 18 tile, so the quarter-turned label needs the mirrored 18 x 34.
const PER_GLYPH = 6.5;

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

interface Leaf {
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly text: string | null;
  readonly turned: boolean;
  readonly cx: number;
  readonly cy: number;
}

/** Renders and pairs every leaf rect with its label (or null), read back from the written SVG only. */
function leaves(options: TreemapOptions, width: number, height: number): Leaf[] {
  const result = treemapDriver.prepare(options, { report() {} }, undefined);
  if (!result.ok) throw new Error("Rejected test fixture");
  const state = result.state;
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  treemapDriver.measureAndRender(
    state,
    viewport(width, height),
    svg as unknown as SVGSVGElement,
    DIRTY_ALL,
  );
  const m = state.model;
  const rects = svg.all((el) => el.tagName === "rect" && el.getAttribute("class") === "axylo-tile");
  const texts = svg.all((el) => el.getAttribute("class")?.includes("axylo-tile-label") === true);
  const out: Leaf[] = [];
  for (const r of rects) {
    const i = Number(r.getAttribute("data-index"));
    if (m.childStart[i + 1]! > m.childStart[i]! || i === 0) continue;
    const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => Number(r.getAttribute(k))) as [
      number,
      number,
      number,
      number,
    ];
    // Each fixture label starts with a unique glyph, so even a truncated label names its node.
    const label = m.labels[i]!;
    const t = texts.find((el) => el.textContent[0] === label[0]);
    const transform = t?.getAttribute("transform") ?? "";
    out.push({
      label,
      x,
      y,
      w,
      h,
      text: t ? t.textContent : null,
      turned: transform.startsWith("rotate(-90 "),
      cx: t ? Number(t.getAttribute("x")) : NaN,
      cy: t ? Number(t.getAttribute("y")) : NaN,
    });
  }
  return out;
}

const glyphs = (s: string) => Array.from(s).length;
/** The leaf label a horizontal-only rule draws: none below a 34 x 18 tile, else the name fitted across. */
const across = (l: Leaf) => (l.w >= 34 && l.h >= 18 ? fitLabel(l.label, l.w - 8, PER_GLYPH) : "");

// An editorial market-share treemap: a few dominant sectors and a long tail that squarifies into tall strips.
const sectors = [
  ["A Technology", 31],
  ["B Healthcare", 13],
  ["C Financials", 12],
  ["D Consumer", 10],
  ["E Industrials", 9],
  ["F Communication", 8],
  ["G Staples", 6],
  ["H Energy", 4],
  ["I Utilities", 2.5],
  ["J Materials", 2.3],
  ["K Real estate", 2.2],
] as const;
const market: TreemapOptions = {
  data: { label: "@ S&P 500", children: sectors.map(([label, value]) => ({ label, value })) },
};

describe("treemap sliver leaves turn their label to the long side", () => {
  it("names a tall leaf too narrow for a horizontal line, reading bottom-to-top inside its tile", () => {
    // Two leaves at 90:10 in a 600 x 300 view: the small one is a full-height strip about 60 px wide.
    const opts: TreemapOptions = {
      data: {
        label: "@ root",
        children: [
          { label: "A Revenue", value: 97 },
          { label: "B Other income", value: 3 },
        ],
      },
    };
    const sliver = leaves(opts, 600, 300).find((l) => l.label === "B Other income")!;
    // Fixture guard: narrower than a horizontal name needs, tall enough for the whole name turned.
    expect(sliver.w).toBeLessThan(8 + glyphs(sliver.label) * PER_GLYPH);
    expect(sliver.w).toBeGreaterThanOrEqual(18);
    expect(sliver.h).toBeGreaterThanOrEqual(8 + glyphs(sliver.label) * PER_GLYPH);
    expect(sliver.text).toBe("B Other income");
    expect(sliver.turned).toBe(true);
    expect(sliver.cx).toBeCloseTo(sliver.x + sliver.w / 2, 9);
    expect(sliver.cy).toBeCloseTo(sliver.y + sliver.h / 2, 9);
  });

  it("drops the turn on a retained label when a resize gives the name room across", () => {
    const result = treemapDriver.prepare(
      {
        data: {
          label: "@ root",
          children: [
            { label: "A Revenue", value: 97 },
            { label: "B Other income", value: 3 },
          ],
        },
      },
      { report() {} },
      undefined,
    );
    if (!result.ok) throw new Error("Rejected test fixture");
    const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
    const label = () =>
      svg.find(
        (el) =>
          el.getAttribute("class")?.includes("axylo-tile-label") === true &&
          el.textContent[0] === "B",
      )!;
    const tile = () => svg.find((el) => el.getAttribute("data-index") === "2")!;
    treemapDriver.measureAndRender(
      result.state,
      viewport(600, 300),
      svg as unknown as SVGSVGElement,
      DIRTY_ALL,
    );
    const node = label();
    expect(node.getAttribute("transform")).toMatch(/^rotate\(-90 /);
    // A tall view lays the small leaf out as a wide strip; fixture guard, then the same node is reused upright.
    treemapDriver.measureAndRender(
      result.state,
      viewport(600, 1200),
      svg as unknown as SVGSVGElement,
      DIRTY_SIZE,
    );
    expect(Number(tile().getAttribute("width"))).toBeGreaterThanOrEqual(8 + 14 * PER_GLYPH);
    expect(Number(tile().getAttribute("height"))).toBeGreaterThanOrEqual(18);
    expect(label()).toBe(node);
    expect(node.textContent).toBe("B Other income");
    expect(node.hasAttribute("transform")).toBe(false);
  });

  it("keeps a leaf horizontal when its whole name already fits across", () => {
    const opts: TreemapOptions = {
      data: {
        label: "@ root",
        children: [
          { label: "A Tall", value: 1 },
          { label: "B Tall", value: 1 },
        ],
      },
    };
    // In a 400 x 300 view each half is at least 150 px on its short side and "A Tall" needs 8 + 39 px.
    for (const l of leaves(opts, 400, 300)) {
      expect(across(l)).toBe(l.label);
      expect(l.text).toBe(l.label);
      expect(l.turned).toBe(false);
    }
  });

  it("market-share fixture: names every sector in full whenever either orientation has room", () => {
    let fullAcross = 0,
      fullNow = 0;
    for (const [w, h] of [
      [640, 360],
      [480, 320],
      [360, 420],
    ] as const) {
      for (const l of leaves(market, w, h)) {
        if (across(l) === l.label) fullAcross++;
        if (l.text === l.label) fullNow++;
        // Whenever either orientation has room for the whole name, the whole name is drawn.
        const turnRoom =
          l.w >= 18 && l.h >= 34 && l.h > l.w ? Math.floor((l.h - 8) / PER_GLYPH) : 0;
        if (across(l) === l.label || turnRoom >= glyphs(l.label)) expect(l.text).toBe(l.label);
      }
    }
    // The long tail squarifies into strips too narrow for an 8–13 glyph name across.
    console.log(
      `market sectors named in full (3 views x 11): horizontal-only ${fullAcross}, now ${fullNow}`,
    );
    expect(fullNow).toBeGreaterThan(fullAcross);
  });

  it("for any tree and view, a leaf never shows fewer glyphs than a horizontal line could, and stays inside", () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0.01, max: 100, noNaN: true }), { minLength: 1, maxLength: 14 }),
        fc.integer({ min: 40, max: 900 }),
        fc.integer({ min: 40, max: 700 }),
        (values, width, height) => {
          const data = {
            label: "@ root",
            children: values.map((value, k) => ({
              label: `${String.fromCharCode(0x4e00 + k)} leaf ${"x".repeat(k % 9)}`,
              value,
            })),
          };
          for (const l of leaves({ data }, width, height)) {
            const n = l.text ? glyphs(l.text) : 0;
            expect(n).toBeGreaterThanOrEqual(glyphs(across(l)));
            // A name that already fits across is never turned.
            if (across(l) === l.label) expect(l.turned).toBe(false);
            if (!l.text) continue;
            if (l.turned) {
              // Turned only when the long side is the height and the line fits across the width.
              expect(l.h).toBeGreaterThan(l.w);
              expect(l.w).toBeGreaterThanOrEqual(18);
              expect(l.cy - (n * PER_GLYPH) / 2).toBeGreaterThanOrEqual(l.y);
              expect(l.cy + (n * PER_GLYPH) / 2).toBeLessThanOrEqual(l.y + l.h);
              expect(l.cx - 5.5).toBeGreaterThanOrEqual(l.x);
              expect(l.cx + 5.5).toBeLessThanOrEqual(l.x + l.w);
            } else {
              expect(l.cx - (n * PER_GLYPH) / 2).toBeGreaterThanOrEqual(l.x);
              expect(l.cx + (n * PER_GLYPH) / 2).toBeLessThanOrEqual(l.x + l.w);
              expect(l.cy - 5.5).toBeGreaterThanOrEqual(l.y);
              expect(l.cy + 5.5).toBeLessThanOrEqual(l.y + l.h);
            }
          }
        },
      ),
      { numRuns: 120 },
    );
  });
});
