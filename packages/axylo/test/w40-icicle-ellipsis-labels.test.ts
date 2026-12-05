import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RenderEnv } from "../src/shell/contracts";
import { treeDriver, type TreeOptions } from "../src/charts/tree";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Icicle tile names use the 12 px label at an estimated 7 px per glyph with a 4 px inset each side, and need a
// 16 px band across. A name longer than its tile is cut with "…" so the tile still says which node it is, but
// only when at least 3 non-space characters survive the cut (C44's stub floor in hierarchy-core): a shorter
// stub ("A…") names nothing, so the tile stays unlabelled instead.
const PER_GLYPH = 7;
const INSET = 8;
const BAND = 16;
const STUB = 3;

class Node extends FakeElement {
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}
class Document extends FakeDocument {
  override createElementNS(ns: string, tag: string): Node {
    return new Node(this, tag, ns);
  }
}
const viewport = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});
const byClass = (svg: FakeElement, name: string) =>
  svg.all((e) => (e.getAttribute("class") ?? "").split(" ").includes(name));
const glyphs = (s: string) => Array.from(s).length;

/** The label the rule above allows for a name in a tile of this room and band, or null when it is omitted. */
function expected(name: string, room: number, band: number): string | null {
  if (band < BAND) return null;
  const slots = Math.floor(room / PER_GLYPH);
  if (slots < 2) return null;
  if (glyphs(name) <= slots) return name;
  // One slot goes to the ellipsis; trailing spaces in the kept prefix say nothing, so they do not count.
  const stub = Array.from(name).slice(0, slots - 1).join("").trimEnd();
  return glyphs(stub) >= STUB ? stub + "…" : null;
}

interface Tile {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly text: string | null;
}

/** Pairs every painted tile with the label drawn at its top-left inset, read back from the written SVG only. */
function tiles(options: TreeOptions, width: number, height: number): Tile[] {
  const result = treeDriver.prepare({ ...options, layout: "icicle" }, { report() {} });
  if (!result.ok) throw new Error("Rejected test fixture");
  const svg = new Document().createElementNS("http://www.w3.org/2000/svg", "svg");
  treeDriver.measureAndRender(
    result.state,
    viewport(width, height),
    svg as unknown as SVGSVGElement,
    31,
  );
  const labels = byClass(svg, "axylo-tile-label");
  return byClass(svg, "axylo-tile").map((r) => {
    const [x, y, w, h] = ["x", "y", "width", "height"].map((k) => Number(r.getAttribute(k))) as [
      number,
      number,
      number,
      number,
    ];
    const t = labels.find(
      (l) => Number(l.getAttribute("x")) === x + 4 && Number(l.getAttribute("y")) === y + 12,
    );
    return {
      name: result.state.model.labels[Number(r.getAttribute("data-index"))]!,
      x,
      y,
      w,
      h,
      text: t?.textContent ?? null,
    };
  });
}

// An editorial org-budget icicle: long department names over narrow tiles, the case a dashboard sees.
const budget: TreeOptions = {
  data: {
    label: "Operating budget",
    children: [
      {
        label: "Engineering",
        children: [
          { label: "Platform infrastructure", value: 18 },
          { label: "Developer productivity", value: 9 },
          { label: "Security engineering", value: 6 },
          { label: "Quality assurance", value: 4 },
        ],
      },
      {
        label: "Go-to-market",
        children: [
          { label: "Enterprise sales", value: 14 },
          { label: "Product marketing", value: 7 },
          { label: "Customer success", value: 5 },
        ],
      },
      { label: "General and administrative", value: 8 },
      { label: "Research", value: 5 },
    ],
  },
};

describe("icicle names too long for their tile are cut with an ellipsis instead of dropped", () => {
  it("labels every tile whose name fits whole or keeps a 3-char stub, and each label fits its tile at 7 px per glyph", () => {
    const all = tiles(budget, 640, 300);
    expect(all).toHaveLength(12);
    let cut = 0;
    for (const t of all) {
      const room = t.w - INSET;
      expect(t.h).toBeGreaterThanOrEqual(BAND);
      expect(t.text, t.name).toBe(expected(t.name, room, t.h));
      if (t.text === null) {
        // Omitted only when the name does not fit whole and fewer than 4 slots (3 chars + "…") remain.
        expect(glyphs(t.name) * PER_GLYPH).toBeGreaterThan(room);
        continue;
      }
      expect(glyphs(t.text!) * PER_GLYPH).toBeLessThanOrEqual(room);
      if (glyphs(t.name) * PER_GLYPH <= room) expect(t.text).toBe(t.name);
      else {
        cut++;
        expect(t.text!.endsWith("…")).toBe(true);
        expect(t.name.startsWith(t.text!.slice(0, -1))).toBe(true);
        expect(glyphs(t.text!.slice(0, -1).trim())).toBeGreaterThanOrEqual(STUB);
        expect(room).toBeGreaterThanOrEqual((STUB + 1) * PER_GLYPH);
      }
    }
    // Fixture guard: the old all-or-nothing rule dropped these names entirely.
    expect(cut).toBeGreaterThanOrEqual(4);
  });

  it("horizontal icicles cut a name to the depth band and keep the 16 px breadth floor", () => {
    const all = tiles({ ...budget, orientation: "horizontal" }, 640, 300);
    for (const t of all) {
      const room = t.w - INSET;
      expect(t.text, t.name).toBe(expected(t.name, room, t.h));
      if (t.text !== null) expect(glyphs(t.text) * PER_GLYPH).toBeLessThanOrEqual(room);
    }
    // 640 - 48 split into 3 depth bands of 197.3 px: 27 glyph slots, so "General and administrative" (26) fits whole.
    expect(all.find((t) => t.name === "General and administrative")!.text).toBe(
      "General and administrative",
    );
  });

  it("for any tree and viewport, a drawn label is the whole name or a 3+ char prefix plus …, and fits its tile", () => {
    const leaf = fc.record({
      label: fc.string({ minLength: 1, maxLength: 30 }),
      value: fc.integer({ min: 1, max: 50 }),
    });
    const branch = fc.record({
      label: fc.string({ minLength: 1, maxLength: 30 }),
      children: fc.array(leaf, { minLength: 1, maxLength: 6 }),
    });
    fc.assert(
      fc.property(
        fc.array(fc.oneof(leaf, branch), { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 120, max: 1200 }),
        fc.integer({ min: 80, max: 600 }),
        fc.boolean(),
        (children, width, height, vertical) => {
          const opts: TreeOptions = {
            data: { label: "Root", children },
            orientation: vertical ? "vertical" : "horizontal",
          };
          for (const t of tiles(opts, width, height)) {
            // Labels always run left to right, so the room is the tile width and the band its height.
            const room = t.w - INSET;
            if (t.text !== expected(t.name, room, t.h)) return false;
            if (t.text === null) continue;
            if (glyphs(t.text) * PER_GLYPH > room) return false;
            if (t.text !== t.name) {
              const stub = t.text.slice(0, -1);
              if (!t.text.endsWith("…") || !t.name.startsWith(stub)) return false;
              if (glyphs(stub.trimEnd()) < STUB) return false;
            }
          }
          return true;
        },
      ),
      { numRuns: 150 },
    );
  });
});
