import fc from "fast-check";
import { expect, it } from "vitest";
import { bubbleDriver } from "../src/charts/bubble";
import { scatterDriver, type ScatterSeries } from "../src/charts/scatter";
import type { ChartDriver, RenderEnv } from "../src/shell/contracts";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const svgNS = "http://www.w3.org/2000/svg";
const env: RenderEnv = {
  width: 400,
  height: 300,
  locale: "en-US",
  theme: { values: {}, forcedColors: false },
};
const domains = { xDomain: [0, 340], yDomain: [0, 260] } as const;
const count = 120_000;

class Element extends FakeElement {
  override get id(): string {
    return super.id;
  }
  override set id(id: string) {
    this.setAttribute("id", id);
  }
}

class MinimalDocument extends FakeDocument {
  override createElementNS(ns: string, name: string): Element {
    return new Element(this, name, ns);
  }
}

class Fragment extends FakeElement {}

class BatchElement extends Element {
  cloneNode(deep: boolean): BatchElement {
    expect(deep).toBe(false);
    const doc = this.ownerDocument as BatchDocument;
    doc.clones++;
    const clone = new BatchElement(doc, this.tagName, this.namespaceURI);
    for (const [name, value] of this.attributes) clone.attributes.set(name, value);
    return clone;
  }

  override appendChild(child: FakeElement): FakeElement {
    if (child instanceof Fragment) {
      for (const element of child.children.slice()) super.appendChild(element);
      return child;
    }
    return super.appendChild(child);
  }
}

class BatchDocument extends MinimalDocument {
  clones = 0;
  fragments = 0;

  override createElementNS(ns: string, name: string): BatchElement {
    return new BatchElement(this, name, ns);
  }

  createDocumentFragment(): Fragment {
    this.fragments++;
    return new Fragment(this, "#fragment");
  }
}

function prepare<O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>): S {
  const result = driver.prepare(options, { report() {} });
  if (!result.ok) throw new Error("Fixture was rejected");
  return result.state;
}

function stage(doc = new MinimalDocument()) {
  const node = doc.createElementNS(svgNS, "svg");
  return { node, svg: node as unknown as SVGSVGElement };
}

function scatterPaths(node: FakeElement): FakeElement[] {
  const marks = node.find((element) => element.getAttribute("class") === "axylo-series")!;
  return marks.all((element) => element.tagName === "path");
}

function scatterRender(series: ScatterSeries) {
  const { node, svg } = stage();
  const state = prepare(scatterDriver, { ...domains, series: [series] });
  scatterDriver.measureAndRender(state, env, svg, 31);
  return { node, state, paths: scatterPaths(node) };
}

const coordinates = /[ML](-?[\d.]+),(-?[\d.]+)/g;

function inkCount(paths: FakeElement[]): number {
  return paths.reduce((sum, path) => sum + path.getAttribute("d")!.split(/[ML]/).length - 1, 0);
}

function sourceOver(
  paths: FakeElement[],
  sample: readonly [number, number],
  paintAlpha: number,
  covers = (distance: number, radius: number) => distance < radius,
  opacityAttribute = "fill-opacity",
): number {
  let logTransmission = 0;
  for (const path of paths) {
    const marker = path.parentNode?.children.find((node) => node.tagName === "marker"),
      circle = marker?.children[0],
      alpha = paintAlpha * Number((circle ?? path).getAttribute(opacityAttribute) ?? 1);
    const d = path.getAttribute("d")!;
    let hits = 0;
    for (const point of d.matchAll(coordinates)) {
      const radius = circle
        ? Number(circle.getAttribute("r"))
        : Number(/^a([\d.]+)/.exec(d.slice(point.index + point[0].length))![1]);
      const x = Number(point[1]) + (marker ? 0 : radius);
      if (covers(Math.hypot(x - sample[0], Number(point[2]) - sample[1]), radius)) hits++;
    }
    // A filled compound disk path paints once at the sample. Markers paint at every vertex.
    if (hits) logTransmission += (marker ? hits : 1) * Math.log1p(-alpha);
  }
  return logTransmission ? -Math.expm1(logTransmission) : 0;
}

it("caps a hot projected cell within one 8-bit alpha step and keeps every row readable", () => {
  const x = new Float64Array(count).fill(100);
  const y = new Float64Array(count).fill(100);
  fc.assert(
    fc.property(fc.integer({ min: 20, max: 95 }), (percent) => {
      const opacity = percent / 100;
      const { state, paths } = scatterRender({ x, y, color: "#369", opacity });
      expect(paths.length).toBeLessThan(12);
      const depth = inkCount(paths);
      expect(depth).toBe(Math.ceil(Math.log(1 / 255) / Math.log(1 - opacity)));
      const painted = sourceOver(paths, [148, 172], 1);
      expect(1 - painted).toBeLessThanOrEqual(1 / 255);
      expect((1 - opacity) ** (depth - 1)).toBeGreaterThan(1 / 255);
      expect(scatterDriver.table(state, 0, 1).total).toBe(count);
    }),
    { numRuns: 20 },
  );
});

it("caps near-coincident rounded disks independently and keeps the unsaturated edge", () => {
  const x = new Float64Array(count).fill(100);
  for (let i = 1; i < count; i += 2) x[i] = 100.02;
  x[count - 1] = 101.5;
  const { paths } = scatterRender({
    x,
    y: new Float64Array(count).fill(100),
    color: "#3698",
    opacity: 0.75,
  });
  const alpha = 0.75 * (8 / 15);
  const depth = Math.ceil(Math.log(1 / 255) / Math.log(1 - alpha));
  expect(paths.length).toBeLessThan(12);
  expect(inkCount(paths)).toBe(2 * depth + 1);
  expect(sourceOver(paths, [148, 172], 8 / 15)).toBeCloseTo(1 - (1 - alpha) ** (2 * depth + 1), 12);
  expect(sourceOver(paths, [151.8, 172], 8 / 15)).toBeCloseTo(alpha, 12);
});

it("shares one overflow path after the projected-cell table fills", () => {
  // There are more distinct cells than can fit in the bounded table. The spacing exceeds
  // the diameter, and x/y domains match the plot span so each point lands in its own cell.
  const total = 270_000;
  const x = Float64Array.from({ length: total }, (_, i) => 2 + (i % 1_000) / 8);
  const y = Float64Array.from(x, (_, i) => 20 + Math.floor(i / 1_000) / 8);
  const { paths } = scatterRender({ x, y, color: "#369", radius: 0.01, opacity: 0.5 });
  expect(paths.length).toBeLessThan(12);
  const overflow = paths.filter((path) => path.hasAttribute("marker-mid"));
  expect(overflow).toHaveLength(1);
  expect(inkCount(overflow)).toBeGreaterThanOrEqual(total - (1 << 18));
  expect(inkCount(paths)).toBe(total);
});

it.each([
  ["var(--host-paint)", 50_000],
  ["var(--host-paint)", count],
  ["none", count],
] as const)("preserves every layer of %s for %i points", (color, count) => {
  const x = new Float64Array(count).fill(100);
  const y = new Float64Array(count).fill(100);
  const { node, paths } = scatterRender({ x, y, color, opacity: 0.5 });
  const marker = node.find((element) => element.tagName === "marker")!;
  const ref = `url(#${marker.getAttribute("id")})`;
  const overflow = paths.filter((path) => path.hasAttribute("marker-mid"));
  expect(overflow).toHaveLength(1);
  if (color === "none") expect(paths).toHaveLength(1);
  else {
    expect(paths.length).toBeLessThanOrEqual(12);
    expect(inkCount(overflow)).toBe(count - 8);
  }
  expect(overflow[0]!.getAttribute("marker-start")).toBe(ref);
  expect(overflow[0]!.getAttribute("marker-mid")).toBe(ref);
  expect(overflow[0]!.getAttribute("fill")).toBe("none");
  expect(overflow[0]!.getAttribute("stroke")).toBe("none");
  expect(marker.children[0]!.getAttribute("fill")).toBe(color);
  expect(marker.children[0]!.getAttribute("fill-opacity")).toBe("0.5");
  expect(inkCount(paths)).toBe(count);
  // A low effective alpha exposes any merging of coincident live fills or styled strokes.
  const alpha = 0.00001;
  if (color === "none") {
    const stroke = (distance: number, radius: number) => Math.abs(distance - radius) < 0.5;
    expect(sourceOver(paths, [148, 172], alpha, stroke, "stroke-opacity")).toBe(0);
    expect(sourceOver(paths, [151, 172], alpha, stroke, "stroke-opacity")).toBeCloseTo(
      1 - (1 - alpha) ** count,
      10,
    );
  } else {
    expect(sourceOver(paths, [148, 172], 2 * alpha)).toBeCloseTo(1 - (1 - alpha) ** count, 10);
  }
});

it.each([BatchDocument, MinimalDocument])("retains small scatter circles with %s", (Document) => {
  const doc = new Document();
  const { node, svg } = stage(doc);
  const state = prepare(scatterDriver, {
    xDomain: [0, 10],
    yDomain: [0, 10],
    series: [
      { x: [8, 2], y: [3, 5], color: "#369" },
      { x: [4, -0.1], y: [8, 6], color: "var(--paint)" },
    ],
  });
  const render = (width: number) => {
    scatterDriver.measureAndRender(state, { ...env, width }, svg, 31);
    return node.all((element) => element.tagName === "circle");
  };

  const initial = render(400);
  expect(initial.map((mark) => mark.getAttribute("data-index"))).toEqual(["3", "1", "2"]);
  const previousX = initial[0]!.getAttribute("cx");
  const resized = render(300);
  expect(resized).toHaveLength(4);
  expect(resized[0]!.getAttribute("cx")).not.toBe(previousX);
  initial.forEach((mark, i) => expect(resized[i]).toBe(mark));
  const clipped = render(400);
  expect(clipped).toHaveLength(3);
  initial.forEach((mark, i) => expect(clipped[i]).toBe(mark));
  expect(resized[3]!.parentNode).toBeNull();
  if (doc instanceof BatchDocument) expect([doc.clones, doc.fragments]).toEqual([4, 2]);
});

it.each([200, 201])("keeps the hollow bubble cutoff at 200 (count=%s)", (n) => {
  const { node, svg } = stage();
  const x = Float64Array.from({ length: n }, (_, i) => i);
  const state = prepare(bubbleDriver, {
    ...domains,
    series: [{ x, y: x, size: new Float64Array(n), color: "#369" }],
  });
  bubbleDriver.measureAndRender(state, env, svg, 31);
  const marks = node.all((element) => element.getAttribute("class") === "axylo-point");
  expect(marks.every((mark) => mark.getAttribute("fill") === "none")).toBe(true);
  expect(marks.every((mark) => mark.getAttribute("stroke") === "#369")).toBe(true);
  expect(marks.filter((mark) => mark.tagName === "circle")).toHaveLength(n === 200 ? n : 0);
  expect(marks.some((mark) => mark.tagName === "path")).toBe(n === 201);
});
