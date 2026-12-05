import fc from "fast-check";
import { expect, it } from "vitest";
import { ensurePointOrder } from "../src/charts/basic-cartesian";
import { BUBBLE_RETAIN_CUTOFF, bubbleDriver, type BubbleOptions } from "../src/charts/bubble";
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

function fixture(hollow: boolean, perSeries = 100) {
  return ["#3698", paint[1]!].map((color, series) => {
    const x = Float64Array.from(
      { length: perSeries },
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
    expect(marks).toHaveLength(200);
    // Painter's order is largest first (N8b ledger); equal radii keep the x reading rank.
    const paintOrder = expected
      .map((_, rank) => rank)
      .sort((a, b) => expected[b]!.size - expected[a]!.size || a - b);
    for (let at = 0; at < marks.length; at++) {
      const rank = paintOrder[at]!;
      const { x, y, size, series } = expected[rank]!;
      expect(Object.fromEntries(marks[at]!.attributes)).toEqual({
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
      circleWrites: 4 * 200 + 5 * 2,
      shallowClones: 200,
      fragmentsCreated: 1,
      fragmentInserts: 1,
      directInserts: 0,
    });
  }
  const resized = render(430, 325);
  expect(resized.every((circle, index) => circle === cold[index])).toBe(true);
  if (doc instanceof BatchDocument) {
    expect(doc).toMatchObject({ shallowClones: 200, fragmentsCreated: 1, fragmentInserts: 1 });
  }
});

function expectedMarks(series: ReturnType<typeof fixture>) {
  return series
    .flatMap(({ x, y, size }, index) =>
      Array.from(x, (value, row) => ({
        x: value,
        y: y[row]!,
        size: size[row]!,
        series: index,
        row,
      })),
    )
    .sort((a, b) => a.x - b.x);
}

const pointMarks = (node: FakeElement) =>
  node.all((element) => element.getAttribute("class") === "axylo-point");

// Every subpath is `M{left},{y}a{r},{r} 0 1 0 {2r},0a{r},{r} 0 1 0 {-2r},0Z`, so its centre is left + r.
function disks(d: string): [number, number, number][] {
  return Array.from(d.matchAll(/M(-?[\d.]+),(-?[\d.]+)a([\d.]+),/g), (m) => {
    const r = Number(m[3]);
    return [Number(m[1]) + r, Number(m[2]), r];
  });
}

it("keeps 200 bubbles retained and draws 201 as compound paths", () => {
  expect(BUBBLE_RETAIN_CUTOFF).toBe(200);
  for (const count of [200, 201]) {
    const node = new MinimalDocument().createElementNS(svgNS, "svg");
    const x = Float64Array.from({ length: count }, (_, i) => i - count / 2);
    const state = prepare({ series: [{ x, y: x, size: x.map(() => 1) }] });
    bubbleDriver.measureAndRender(state, env, node as unknown as SVGSVGElement, 31);
    const tags = pointMarks(node).map((mark) => mark.tagName);
    expect(tags).toEqual(count > 200 ? ["path"] : Array<string>(count).fill("circle"));
  }
});

it.each([false, true])(
  "draws 1,000 bubbles as compound paths with exact geometry, hits and regime changes (hollow=%s)",
  (hollow) => {
    const doc = new BatchDocument();
    const node = doc.createElementNS(svgNS, "svg");
    const svg = node as unknown as SVGSVGElement;
    const domain = { maxRadius, xDomain: [-64, 64] as const, yDomain: [-64, 64] as const };
    const big = fixture(hollow, 500);
    const small = fixture(hollow, 75);
    const bigState = prepare({ series: big, ...domain });
    const smallState = prepare({ series: small, ...domain });
    expect(bigState.count).toBe(1_000);

    function renderDense(width: number, height: number) {
      bubbleDriver.measureAndRender(bigState, { ...env, width, height }, svg, 31);
      const marks = pointMarks(node);
      expect(marks.length).toBeGreaterThan(0);
      expect(marks.length).toBeLessThan(bigState.count);
      expect(marks.every((mark) => mark.tagName === "path")).toBe(true);
      expect(node.all((element) => element.tagName === "circle")).toHaveLength(0);
      expect(marks[0]!.parentNode!.hasAttribute("data-axylo-dense")).toBe(false);
      const expected = expectedMarks(big);
      for (const series of [0, 1]) {
        const own = marks.filter((mark) => mark.getAttribute("data-series") === String(series));
        expect(own.length).toBeGreaterThan(0);
        for (const mark of own) {
          expect(mark.getAttribute(hollow ? "stroke" : "fill")).toBe(paint[series]);
          expect(mark.getAttribute(hollow ? "fill" : "stroke")).toBe("none");
          expect(mark.hasAttribute(hollow ? "fill-opacity" : "stroke-opacity")).toBe(false);
          const opacity = Number(mark.getAttribute(hollow ? "stroke-opacity" : "fill-opacity"));
          // Coincident translucent disks may be merged into one path at their composite alpha.
          expect(opacity).toBeGreaterThanOrEqual(alpha[series]! - 1e-12);
          expect(opacity).toBeLessThanOrEqual(1);
        }
        const drawn = own.flatMap((mark) => disks(mark.getAttribute("d")!));
        const want = expected
          .filter((point) => point.series === series)
          .map((point) => [
            48 + ((point.x + 64) / 128) * (width - 60),
            height - 28 - ((point.y + 64) / 128) * (height - 40),
            hollow ? 2 : Math.round(maxRadius * Math.sqrt(point.size / 64) * 100) / 100,
          ]);
        expect(drawn).toHaveLength(500);
        // Each expected disk claims one drawn disk at the same radius within path rounding (0.02 px).
        const unclaimed = drawn.slice();
        for (const [cx, cy, r] of want) {
          const at = unclaimed.findIndex(
            (disk) =>
              disk[2] === r && Math.abs(disk[0] - cx!) <= 0.02 && Math.abs(disk[1] - cy!) <= 0.02,
          );
          expect(at, `disk ${cx},${cy} r=${r}`).toBeGreaterThanOrEqual(0);
          unclaimed.splice(at, 1);
        }
        expect(unclaimed).toHaveLength(0);
      }
      const lookup = bubbleDriver.createLookup!(bigState);
      for (const rank of [0, 499, 999]) {
        const point = expected[rank]!;
        const hit = lookup.hit(
          48 + ((point.x + 64) / 128) * (width - 60),
          height - 28 - ((point.y + 64) / 128) * (height - 40),
        );
        expect(hit?.distance).toBeCloseTo(0, 9);
        expect(bubbleDriver.readPoint(bigState, hit!.index)?.point).toMatchObject({
          x: point.x,
          y: point.y,
        });
      }
      const last = bubbleDriver.readPoint(bigState, 999)!.point;
      expect(last).toMatchObject({ x: expected[999]!.x, y: expected[999]!.y });
      return marks;
    }

    function renderRetained() {
      bubbleDriver.measureAndRender(smallState, env, svg, 31);
      const marks = pointMarks(node);
      expect(marks).toHaveLength(150);
      expect(marks.every((mark) => mark.tagName === "circle")).toBe(true);
      // Every reading rank is drawn once; DOM order is the largest-first painter's order.
      expect(
        marks.map((mark) => Number(mark.getAttribute("data-index"))).sort((a, b) => a - b),
      ).toEqual(Array.from({ length: 150 }, (_, rank) => rank));
      const radii = marks.map((mark) => Number(mark.getAttribute("r")));
      expect(radii.every((r, i) => !i || r <= radii[i - 1]!)).toBe(true);
      return marks;
    }

    const dense = renderDense(430, 325);
    const parent = dense[0]!.parentNode;
    const resized = renderDense(env.width, env.height);
    // Resizing can split batches of coincident bubbles and require additional paths.
    dense.forEach((mark, i) => {
      expect(resized[i]).toBe(mark);
      expect(mark.parentNode).toBe(parent);
    });
    const retained = renderRetained();
    const redrawn = renderDense(env.width, env.height);
    expect(retained.every((mark) => mark.parentNode === null)).toBe(true);
    renderRetained();
    expect(redrawn.every((mark) => mark.parentNode === null)).toBe(true);
  },
);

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
