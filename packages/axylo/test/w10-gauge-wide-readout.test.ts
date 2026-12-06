import { describe, expect, it } from "vitest";
import { gaugeDriver, type GaugeOptions } from "../src/charts/gauge";
import type { RenderEnv } from "../src/shell/contracts";
import { DIRTY_ALL } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// The readout's width depends on its text, not on the dial: a seven-digit value at the dial's 27 px bold
// spans well past the fixed 0.45R band that used to decide whether a range-end label sits on the readout's
// row. "0" and "2,000,000" then printed across "1,234,567.89" on a 320×240 dashboard tile.

const SVG_NS = "http://www.w3.org/2000/svg";
class Element extends FakeElement {
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
}
class Document extends FakeDocument {
  override createElementNS(ns: string, name: string) {
    return new Element(this, name, ns);
  }
}

interface Box {
  readonly text: string;
  readonly cls: string | null;
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

// Lower bounds on ink, so an overlap found here is real in any common sans-serif: digits are about 0.55em
// wide and separators 0.28em, so 0.45em per character under-counts every label below; digits and Latin
// capitals ink about ±0.36em around a "central" baseline. All labels are text-anchor="middle".
const ADVANCE = 0.45;
const INK = 0.36;

function labels(options: GaugeOptions, width: number, height: number): Box[] {
  const env: RenderEnv = {
    width,
    height,
    locale: "en",
    theme: { values: {}, forcedColors: false },
  };
  const result = gaugeDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Rejected test fixture");
  const svg = new Document().createElementNS(SVG_NS, "svg");
  gaugeDriver.measureAndRender(result.state, env, svg as unknown as SVGSVGElement, DIRTY_ALL);
  const out: Box[] = [];
  const walk = (el: FakeElement): void => {
    if (el.tagName === "text") {
      const text = el.textContent ?? "";
      const x = Number(el.getAttribute("x")),
        y = Number(el.getAttribute("y")),
        size = Number(el.getAttribute("font-size")),
        half = (text.length * ADVANCE * size) / 2;
      out.push({
        text,
        cls: el.getAttribute("class"),
        left: x - half,
        right: x + half,
        top: y - size * INK,
        bottom: y + size * INK,
      });
    }
    for (const child of el.children) walk(child as FakeElement);
  };
  walk(svg);
  return out;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

describe("gauge range-end labels clear a wide readout", () => {
  for (const [width, height] of [
    [320, 240],
    [280, 200],
    [640, 360],
  ] as const) {
    it(`keeps 0 and 2,000,000 off "1,234,567.89" at ${width}×${height}`, () => {
      const boxes = labels({ value: 1234567.89, max: 2000000, label: "Requests" }, width, height);
      const readout = boxes.find((b) => b.cls === "axylo-value")!;
      expect(readout.text).toBe("1,234,567.89");
      for (const end of ["0", "2,000,000"]) {
        const label = boxes.find((b) => b.cls === "axylo-tick" && b.text === end);
        expect(label, `range end ${end} is labelled`).toBeDefined();
        expect(overlaps(label!, readout), `${end} overlaps the readout`).toBe(false);
      }
    });
  }
});
