import fc from "fast-check";
import { expect, it } from "vitest";
import { ensurePointOrder } from "../src/charts/basic-cartesian";
import { bubbleDriver, type BubbleOptions } from "../src/charts/bubble";
import type { RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const svgNS = "http://www.w3.org/2000/svg";
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};

class ChartElement extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName(): string {
    return this.tagName;
  }
  get lastElementChild(): FakeElement | null {
    return this.children.at(-1) ?? null;
  }
}

class MinimalDocument extends FakeDocument {
  override createElementNS(ns: string, tag: string): ChartElement {
    return new ChartElement(this, tag, ns);
  }
}

class Fragment extends FakeElement {}

class BatchElement extends ChartElement {
  constructor(
    private readonly doc: BatchDocument,
    tag: string,
    ns: string,
  ) {
    super(doc, tag, ns);
  }

  cloneNode(deep: boolean): BatchElement {
    this.doc.shallowClones += Number(deep === false);
    const copy = new BatchElement(this.doc, this.tagName, this.namespaceURI!);
    for (const [name, value] of this.attributes) copy.attributes.set(name, value);
    return copy;
  }

  override setAttribute(name: string, value: string): void {
    if (this.tagName === "circle") this.doc.circleWrites++;
    super.setAttribute(name, value);
  }

  override appendChild(child: FakeElement): FakeElement {
    if (child instanceof Fragment) {
      this.doc.fragmentInserts++;
      for (const mark of child.children.slice()) super.appendChild(mark);
      return child;
    }
    if (child.tagName === "circle") this.doc.directInserts++;
    return super.appendChild(child);
  }
}

class BatchDocument extends MinimalDocument {
  circlesCreated = 0;
  circleWrites = 0;
  shallowClones = 0;
  fragmentsCreated = 0;
  fragmentInserts = 0;
  directInserts = 0;

  override createElementNS(ns: string, tag: string): ChartElement {
    if (tag === "circle") this.circlesCreated++;
    return new BatchElement(this, tag, ns);
  }

  createDocumentFragment(): Fragment {
    this.fragmentsCreated++;
    return new Fragment(this, "#document-fragment");
  }
}

function prepare(options: BubbleOptions) {
  const result = bubbleDriver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture was rejected");
  return result.state;
}

const paint = ["#369", "var(--bubble-paint)"];
const alpha = [0.75 * (8 / 15), 0.25];
const maxRadius = 9;

function fixture(hollow: boolean) {
  return ["#3698", paint[1]!].map((color, series) => {
    const x = Float64Array.from(
      { length: 500 },
      (_, i) => (((i * 29 + series * 13) % 197) - 98) / 4,
    );
    const y = Float64Array.from(x, (value) => 2 - value / 2);
    const size = Float64Array.from(x, (_, i) => (hollow ? 0 : (i % 64) + 1));
    return { x, y, size, color, opacity: series ? 0.25 : 0.75 };
  });
}

it.each([
  { doc: BatchDocument, mode: "cloning with a fragment", hollow: false },
  { doc: BatchDocument, mode: "cloning with a fragment", hollow: true },
  { doc: MinimalDocument, mode: "minimal DOM", hollow: false },
  { doc: MinimalDocument, mode: "minimal DOM", hollow: true },
])("preserves every circle on $mode (hollow=$hollow)", ({ doc: Document, hollow }) => {
  const doc = new Document();
  const node = doc.createElementNS(svgNS, "svg");
  const svg = node as unknown as SVGSVGElement;
  const series = fixture(hollow);
  const state = prepare({ series, maxRadius, xDomain: [-64, 64], yDomain: [-64, 64] });
  // Equal x in this fixture implies equal y, so stable source order determines the paint order.
  const expected = series
    .flatMap(({ x, y, size }, index) =>
      Array.from(x, (value, row) => ({
        x: value,
        y: y[row]!,
        size: size[row]!,
        series: index,
      })),
    )
    .sort((a, b) => a.x - b.x);

  function render(width: number, height: number) {
    bubbleDriver.measureAndRender(state, { ...env, width, height }, svg, 31);
    const marks = node.all((element) => element.tagName === "circle");
    expect(marks).toHaveLength(1_000);
    for (let rank = 0; rank < marks.length; rank++) {
      const { x, y, size, series } = expected[rank]!;
      expect(Object.fromEntries(marks[rank]!.attributes)).toEqual({
        cx: String(48 + ((x + 64) / 128) * (width - 60)),
        cy: String(height - 28 - ((y + 64) / 128) * (height - 40)),
        r: String(hollow ? 2 : maxRadius * Math.sqrt(size / 64)),
        class: "axylo-point",
        "data-series": String(series),
        "data-index": String(rank),
        fill: hollow ? "none" : paint[series],
        stroke: hollow ? paint[series] : "none",
        [hollow ? "stroke-opacity" : "fill-opacity"]: String(alpha[series]),
      });
    }
    return marks;
  }

  const cold = render(env.width, env.height);
  if (doc instanceof BatchDocument) {
    expect(doc).toMatchObject({
      circlesCreated: 2,
      circleWrites: 4 * 1_000 + 5 * 2,
      shallowClones: 1_000,
      fragmentsCreated: 1,
      fragmentInserts: 1,
      directInserts: 0,
    });
  }
  const resized = render(430, 325);
  expect(resized.every((circle, index) => circle === cold[index])).toBe(true);
  if (doc instanceof BatchDocument) {
    expect(doc).toMatchObject({ shallowClones: 1_000, fragmentsCreated: 1, fragmentInserts: 1 });
  }
});

it.each([1, 3])("sorts equal coordinates by source index across %i series", (count) => {
  const xs = fc.array(fc.integer({ min: -10, max: 10 }), { minLength: 4, maxLength: 60 });
  fc.assert(
    fc.property(fc.array(xs, { minLength: count, maxLength: count }), (columns) => {
      const series = columns.map((x) => ({ x, y: x.map((v) => -v), size: x.map(() => 1) }));
      const state = prepare({ series });
      const expected = columns
        .flat()
        .map((x, index) => ({ x, index }))
        .sort((a, b) => a.x - b.x || a.index - b.index)
        .map(({ index }) => index);
      const order = ensurePointOrder(state);
      expect(order ? Array.from(order) : expected.map((_, i) => i)).toEqual(expected);
      expect(ensurePointOrder(state)).toBe(order);
    }),
  );
});

it("keeps distinct y values in reading order within one x, including across source gaps", () => {
  const state = prepare({
    series: [
      { x: [-2, 1, -2, -2], y: [3, 0, -4, -4], size: [1, -1, 1, 1] },
      { x: [-2, 5], y: [-4, 1], size: [1, 1] },
    ],
  });
  expect(Array.from(ensurePointOrder(state)!)).toEqual([1, 2, 3, 0, 4]);
});
