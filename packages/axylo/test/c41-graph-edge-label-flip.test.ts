import { describe, expect, it } from "vitest";
import type { Diagnostic, RenderEnv } from "../src/shell/contracts";
import { graphDriver, type GraphOptions, type GraphState } from "../src/charts/graph";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Node labels sit to the right of their dot; near the right edge they must flip to the dot's left side
// (text-anchor end) instead of growing leftwards from the right-hand anchor across their own dot.
const PER_CHAR = 6.6; // 11 px text at 0.6 em per glyph

class TextNode extends FakeElement {
  getBBox(): { x: number; y: number; width: number; height: number } {
    const width = this.textContent.length * PER_CHAR;
    const x = Number(this.getAttribute("x")),
      y = Number(this.getAttribute("y"));
    return {
      x: this.getAttribute("text-anchor") === "end" ? x - width : x,
      y: y - 11,
      width,
      height: 13.2,
    };
  }
}
class MeasuringDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): TextNode {
    return new TextNode(this, tag, ns);
  }
}

const env = (width: number, height: number): RenderEnv => ({
  width,
  height,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
});

function prepare(options: GraphOptions): GraphState {
  const notes: Diagnostic[] = [];
  const result = graphDriver.prepare(options, { report: (d) => void notes.push(d) });
  if (!result.ok) throw new Error(`Fixture rejected: ${JSON.stringify(notes)}`);
  return result.state;
}

function draw(doc: FakeDocument, options: GraphOptions, width: number, height: number) {
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  graphDriver.measureAndRender(
    prepare(options),
    env(width, height),
    svg as unknown as SVGSVGElement,
    31,
  );
  return svg;
}

interface Placed {
  text: string;
  x: number;
  y: number;
  end: boolean;
}
const nodeLabels = (svg: FakeElement): Placed[] =>
  svg
    .all((e) => e.tagName === "text" && !e.getAttribute("class")!.includes("axylo-edge-label"))
    .map((e) => ({
      text: e.textContent,
      x: Number(e.getAttribute("x")),
      y: Number(e.getAttribute("y")),
      end: e.getAttribute("text-anchor") === "end",
    }));
const circles = (svg: FakeElement) =>
  svg
    .all((e) => e.tagName === "circle")
    .map((e) => ({
      i: Number(e.getAttribute("data-index")),
      cx: Number(e.getAttribute("cx")),
      cy: Number(e.getAttribute("cy")),
      r: Number(e.getAttribute("r")),
    }));

// Horizontal overlap between a drawn label and its own node's dot.
function selfOverlap(svg: FakeElement, names: readonly string[]): number {
  const dots = circles(svg);
  let worst = 0;
  for (const label of nodeLabels(svg)) {
    const dot = dots.find((c) => names[c.i] === label.text)!;
    const left = label.end ? label.x - label.text.length * PER_CHAR : label.x;
    const right = label.end ? label.x : label.x + label.text.length * PER_CHAR;
    worst = Math.max(worst, Math.min(right, dot.cx + dot.r) - Math.max(left, dot.cx - dot.r));
  }
  return worst;
}

const names = (n: number, at: (i: number) => string) => Array.from({ length: n }, (_, i) => at(i));

describe("graph node labels flip to the far side of their dot near the right edge", () => {
  const sparseNames = names(9, (i) => `Distribution hub ${i}`);
  const sparse: GraphOptions = {
    layout: "grid",
    nodes: sparseNames.map((label, i) => ({ id: `s${i}`, label })),
    edges: names(8, (i) => `${i}`).map((_, i) => ({ source: i, target: i + 1 })),
  };

  for (const [width, height] of [
    [640, 300],
    [760, 360],
    [900, 420],
  ] as const) {
    it(`measured layout ${width}x${height}: flipped labels clear their own dot`, () => {
      const svg = draw(new MeasuringDocument(), sparse, width, height);
      const placed = nodeLabels(svg);
      expect(placed.some((l) => l.end)).toBe(true);
      expect(selfOverlap(svg, sparseNames)).toBeLessThanOrEqual(0);
      for (const l of placed.filter((p) => p.end)) {
        const dot = circles(svg).find((c) => sparseNames[c.i] === l.text)!;
        expect(l.x).toBeLessThan(dot.cx - dot.r);
      }
    });
  }

  it("without getBBox (SSR) a right-column label is still drawn, on the dot's left", () => {
    const svg = draw(new FakeDocument(), sparse, 640, 300);
    const dots = circles(svg);
    const rightmost = Math.max(...dots.map((c) => c.cx));
    const rightNames = dots.filter((c) => c.cx === rightmost).map((c) => sparseNames[c.i]);
    const drawn = new Set(nodeLabels(svg).map((l) => l.text));
    expect(rightNames.length).toBeGreaterThan(0);
    for (const name of rightNames) expect(drawn.has(name!)).toBe(true);
    expect(selfOverlap(svg, sparseNames)).toBeLessThanOrEqual(0);
  });

  it("dense (pre-cull) layout keeps right-edge labels and none covers its own dot", () => {
    const denseNames = names(80, (i) => `Station ${i}`);
    const dense: GraphOptions = {
      layout: "circular",
      nodes: denseNames.map((label, i) => ({ id: `d${i}`, label })),
      edges: [],
    };
    const svg = draw(new MeasuringDocument(), dense, 900, 900);
    const placed = nodeLabels(svg);
    expect(placed.filter((l) => l.end).length).toBeGreaterThan(0);
    expect(selfOverlap(svg, denseNames)).toBeLessThanOrEqual(0);
  });
});
