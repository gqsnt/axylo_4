import fc from "fast-check";
import { expect, it } from "vitest";
import { dumbbellDriver } from "../src/charts/dumbbell.js";
import type { ChartDriver, Diagnostic, RenderEnv } from "../src/shell/contracts.js";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom.js";

const env: RenderEnv = {
  width: 640,
  height: 360,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class Element extends FakeElement {
  constructor(doc: FakeDocument, tag: string, ns?: string) {
    super(doc, tag, ns);
    // CSSOM property writes also make it into serialized markup.
    for (const property of [
      "willChange",
      "position",
      "display",
      "outlineOffset",
      "right",
      "bottom",
    ]) {
      Object.defineProperty(this.style, property, {
        set: (value: string) => this.setAttribute("style", `${property}: ${value}`),
      });
    }
  }
  get localName() {
    return this.tagName;
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  override get clientWidth() {
    return env.width;
  }
  override get clientHeight() {
    return env.height;
  }
}
class Document extends FakeDocument {
  override createElement(tag: string) {
    return new Element(this, tag);
  }
  override createElementNS(ns: string, tag: string) {
    return new Element(this, tag, ns);
  }
}

function draw<O, S, P, D>(
  driver: ChartDriver<O, S, P, D>,
  options: O,
  svg = new Document().createElement("svg"),
  renderEnv = env,
) {
  const diagnostics: Diagnostic[] = [];
  const prepared = driver.prepare(options, { report: (d) => diagnostics.push(d) });
  if (!prepared.ok) throw new Error("Chart rejected fixture");
  driver.measureAndRender(
    prepared.state,
    renderEnv,
    svg as unknown as SVGSVGElement,
    prepared.dirty,
  );
  return { svg, state: prepared.state, diagnostics };
}

const num = (node: FakeElement, name: string) => Number(node.getAttribute(name));
const dots = (root: FakeElement) =>
  root.all((node) => node.tagName === "circle" && node.getAttribute("class") === "axylo-point");

// Share of the start disk not painted over by the end disk, sampled on a 0.1px grid; the end dot draws later.
function startVisibleShare(svg: FakeElement, index: number): number {
  const [start, end] = dots(svg).filter((d) => d.getAttribute("data-index") === String(index));
  const sx = num(start!, "cx"),
    sy = num(start!, "cy"),
    sr = num(start!, "r");
  const ex = num(end!, "cx"),
    ey = num(end!, "cy"),
    er = num(end!, "r");
  let inside = 0,
    seen = 0;
  for (let x = -sr; x <= sr; x += 0.1)
    for (let y = -sr; y <= sr; y += 0.1) {
      if (x * x + y * y > sr * sr) continue;
      inside++;
      if ((sx + x - ex) ** 2 + (sy + y - ey) ** 2 > er * er) seen++;
    }
  return seen / inside;
}

it("keeps an unchanged row's start dot visible under its end dot", () => {
  const { svg } = draw(dumbbellDriver, {
    categories: ["Flat", "Moved"],
    start: [40, 10],
    end: [40, 90],
  });
  expect(startVisibleShare(svg, 0)).toBeGreaterThan(0.5);
  // Rows far apart keep the full-size end dot.
  expect(
    dots(svg)
      .filter((d) => d.getAttribute("data-index") === "1")
      .map((d) => num(d, "r")),
  ).toEqual([5, 5]);
});

it("for any pair of values both dots of every row stay readable", () => {
  fc.assert(
    fc.property(
      fc.array(fc.tuple(fc.integer({ min: 0, max: 1000 }), fc.integer({ min: 0, max: 1000 })), {
        minLength: 1,
        maxLength: 12,
      }),
      (rows) => {
        const { svg } = draw(dumbbellDriver, {
          categories: rows.map((_, i) => `c${i}`),
          start: rows.map((r) => r[0]),
          end: rows.map((r) => r[1]),
          orientation: rows.length % 2 ? "vertical" : "horizontal",
        });
        for (let i = 0; i < rows.length; i++)
          expect(startVisibleShare(svg, i)).toBeGreaterThan(0.5);
      },
    ),
    { numRuns: 60 },
  );
});
