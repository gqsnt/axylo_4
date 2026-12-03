import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { graphDriver, type GraphOptions, type GraphState } from "../src/charts/graph";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Font metrics the fake layout engine reads; a real browser resolves these from CSS.
interface Font { family: string; size: number }

class TextNode extends FakeElement {
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
  getBBox(): { x: number; y: number; width: number; height: number } {
    const doc = this.ownerDocument as LayoutDocument;
    doc.bboxCalls++;
    const { family, size } = doc.font;
    doc.measured.push(`${this.textContent}|${this.getAttribute("text-anchor")}|${family}|${size}`);
    // Wider family, wider glyphs: a family change alone must invalidate cached boxes.
    const width = this.textContent.length * size * (family === "wide" ? 0.9 : 0.6), height = size * 1.2;
    const x = Number(this.getAttribute("x")), y = Number(this.getAttribute("y"));
    return { x: this.getAttribute("text-anchor") === "end" ? x - width : x, y: y - size, width, height };
  }
}
class LayoutDocument extends FakeDocument {
  bboxCalls = 0;
  readonly measured: string[] = [];
  font: Font = { family: "sans", size: 11 };
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ fontFamily: this.font.family, fontSize: `${this.font.size}px`, fontWeight: "400", fontStyle: "normal" }),
      },
    });
  }
  override createElementNS(ns: string, tag: string): TextNode {
    return new TextNode(this, tag, ns);
  }
}

const env = (width: number, height: number): RenderEnv => ({ width, height, locale: "en-US", theme: { values: {}, forcedColors: false } });

function prepare(options: GraphOptions): GraphState {
  const notes: Diagnostic[] = [];
  const result = graphDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes)}`);
  return result.state;
}

// Labels as drawn: text, anchor and position, in document order (which is the collision-priority order).
const labels = (svg: FakeElement) =>
  svg
    .all((e) => e.tagName === "text")
    .map((e) => `${e.textContent}@${e.getAttribute("x")},${e.getAttribute("y")},${e.getAttribute("text-anchor")}`);

function draw(doc: LayoutDocument, s: GraphState, width: number, height: number, svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")) {
  graphDriver.measureAndRender(s, env(width, height), svg as unknown as SVGSVGElement, 31);
  return svg;
}

// Dense enough to collide (pre-cull path, > 64 nodes) and sparse (exact getBBox pass only); edge labels included.
const dense: GraphOptions = {
  layout: "circular",
  nodes: Array.from({ length: 90 }, (_, i) => ({ id: `n${i}`, label: `Node number ${i}` })),
  edges: Array.from({ length: 90 }, (_, i) => ({ source: i, target: (i * 7 + 3) % 90, label: i % 5 ? undefined : `edge ${i}` })),
};
const sparse: GraphOptions = {
  layout: "grid",
  nodes: Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, label: i % 3 ? `Station ${i}` : `Long station name ${i}` })),
  edges: Array.from({ length: 11 }, (_, i) => ({ source: i, target: i + 1, label: `link ${i}` })),
};

describe("graph label bounding boxes are measured once per text and font", () => {
  for (const [name, options] of [["dense", dense], ["sparse", sparse]] as const) {
    it(`${name}: a pure resize makes 0 getBBox calls and keeps the same winners as an uncached render`, () => {
      const doc = new LayoutDocument(), s = prepare(options);
      const svg = draw(doc, s, 640, 300);
      expect(doc.bboxCalls).toBeGreaterThan(0);
      const sizes = [[720, 340], [560, 260], [640, 300]] as const;
      // A resize can promote a label no earlier size drew (the dense pre-cull admits different candidates), and
      // that one label must be measured once; the first lap covers them, the second lap must measure nothing.
      for (const lap of [0, 1])
        for (const [w, h] of sizes) {
          const before = doc.bboxCalls;
          draw(doc, s, w, h, svg);
          if (lap || name === "sparse") expect(doc.bboxCalls - before).toBe(0);
          const fresh = new LayoutDocument();
          const reference = draw(fresh, prepare(options), w, h);
          expect(fresh.bboxCalls).toBeGreaterThan(0);
          expect(labels(svg)).toEqual(labels(reference));
          expect(labels(svg).length).toBeGreaterThan(0);
        }
      // No text, anchor and font is ever measured twice.
      expect(new Set(doc.measured).size).toBe(doc.measured.length);
    });
  }

  it("a font size or family change invalidates the cache and re-measures to the uncached result", () => {
    const doc = new LayoutDocument(), s = prepare(dense);
    const svg = draw(doc, s, 640, 300);
    const first = labels(svg);
    for (const font of [{ family: "sans", size: 16 }, { family: "wide", size: 16 }] as const) {
      doc.font = font;
      const before = doc.bboxCalls;
      draw(doc, s, 640, 300, svg);
      expect(doc.bboxCalls - before).toBeGreaterThan(0);
      const fresh = new LayoutDocument();
      fresh.font = font;
      expect(labels(svg)).toEqual(labels(draw(fresh, prepare(dense), 640, 300)));
      // Bigger boxes collide more, so fewer labels survive than at 11px.
      expect(labels(svg).length).toBeLessThan(first.length);
      const again = doc.bboxCalls;
      draw(doc, s, 640, 300, svg);
      expect(doc.bboxCalls - again).toBe(0);
    }
    expect(new Set(doc.measured).size).toBe(doc.measured.length);
    doc.font = { family: "sans", size: 11 };
    const back = doc.bboxCalls;
    draw(doc, s, 640, 300, svg);
    // Returning to a font already measured reuses those boxes.
    expect(doc.bboxCalls - back).toBe(0);
    expect(labels(svg)).toEqual(first);
  });
});
