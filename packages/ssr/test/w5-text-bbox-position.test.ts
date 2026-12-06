import { describe, expect, it } from "vitest";
import { graphDriver, type GraphOptions } from "axylo/charts/graph";
import { renderToString, VirtualDocument } from "../src/index.js";

const SVG = "http://www.w3.org/2000/svg";

// The server has no glyphs, so a text box is an estimate: 7 px per character and 12 px tall (both already pinned
// in ssr.test.ts), sitting 10 px above the baseline like the graph driver's own no-measurement fallback. What is
// not an estimate is where the box is: SVG places it at the text's x / y, shifted by text-anchor.
function textBox(attrs: Record<string, string>, content: string) {
  const text = new VirtualDocument().createElementNS(SVG, "text");
  for (const [name, value] of Object.entries(attrs)) text.setAttribute(name, value);
  text.textContent = content;
  return text.getBBox();
}

describe("server text boxes sit where the text is drawn", () => {
  it("starts at x and rises from the baseline at y", () => {
    expect(textBox({ x: "100", y: "50" }, "Hello")).toEqual({
      x: 100,
      y: 40,
      width: 35,
      height: 12,
    });
  });

  it("ends at x when anchored at the end", () => {
    expect(textBox({ x: "100", y: "50", "text-anchor": "end" }, "Hello")).toEqual({
      x: 65,
      y: 40,
      width: 35,
      height: 12,
    });
  });

  it("gives two labels drawn apart boxes that do not overlap", () => {
    const a = textBox({ x: "31", y: "340" }, "Gateway");
    const b = textBox({ x: "609", y: "28", "text-anchor": "end" }, "Database");
    const overlap =
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
    expect(overlap).toBe(false);
  });
});

// Any driver that asks the DOM whether two labels collide gets its answer from these boxes. The graph is the
// one that does today: with every box at the origin, each label after the first collided with it and was dropped.
describe("a server-rendered graph keeps every label that has room", () => {
  const chain = (labels: readonly string[]): GraphOptions => ({
    label: "Service graph",
    nodes: labels.map((label, i) => ({ id: `n${i}`, label })),
    edges: labels.slice(1).map((_, i) => ({ source: `n${i}`, target: `n${i + 1}` })),
  });
  const labelsIn = (svg: string) =>
    [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]!).sort();

  for (const labels of [
    ["Gateway", "Auth"],
    ["Gateway", "Auth", "Database"],
    ["Gateway", "Auth", "Database", "Cache", "Queue"],
  ]) {
    it(`labels all ${labels.length} nodes of a ${labels.length}-node chain at 640 x 360`, () => {
      const { svg } = renderToString(graphDriver, chain(labels), {
        width: 640,
        height: 360,
        idPrefix: "t",
      });
      // The layout spreads a short chain across the frame; the circles prove the nodes are far apart.
      const circles = [...svg.matchAll(/<circle\b[^>]*\bcx="([\d.]+)"[^>]*\bcy="([\d.]+)"/g)].map(
        (match) => [Number(match[1]), Number(match[2])] as const,
      );
      expect(circles).toHaveLength(labels.length);
      for (let i = 0; i < circles.length; i++)
        for (let j = 0; j < i; j++)
          expect(
            Math.hypot(circles[i]![0] - circles[j]![0], circles[i]![1] - circles[j]![1]),
          ).toBeGreaterThan(100);
      expect(labelsIn(svg)).toEqual([...labels].sort());
    });
  }
});
