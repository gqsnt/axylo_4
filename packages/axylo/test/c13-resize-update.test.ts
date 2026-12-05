import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bar } from "../src/charts/bar";
import { heatmap } from "../src/charts/heatmap";
import { area, line } from "../src/index";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

const hasClass = (node: FakeElement, name: string) =>
  node.getAttribute("class")?.split(" ").includes(name) ?? false;

class ElementStub extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get localName() {
    return this.tagName;
  }
  get className() {
    return this.getAttribute("class") ?? "";
  }
  set className(value: string) {
    this.setAttribute("class", value);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  querySelector(selector: string) {
    const childClass = selector.replace(":scope > .", "");
    return this.children.find((child) => hasClass(child, childClass)) ?? null;
  }
  closest(tag: string) {
    for (let node: FakeElement | null = this; node; node = node.parentNode)
      if (node.tagName.toLowerCase() === tag) return node;
    return null;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
  override insertBefore(child: FakeElement, before: FakeElement | null) {
    if (child.namespaceURI && !hasClass(child, "axylo-overlay"))
      (this.ownerDocument as DocumentStub).svgChanges++;
    return super.insertBefore(child, before);
  }
  override remove() {
    if (this.parentNode && this.namespaceURI && !hasClass(this, "axylo-overlay"))
      (this.ownerDocument as DocumentStub).svgChanges++;
    super.remove();
  }
}

class DocumentStub extends FakeDocument {
  private readonly frames: FrameRequestCallback[] = [];
  svgChanges = 0;
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
      },
    });
  }
  override createElement(tag: string) {
    return new ElementStub(this, tag.toUpperCase());
  }
  override createElementNS(ns: string, tag: string) {
    return new ElementStub(this, tag, ns);
  }
  frame() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

const size = { width: 640, height: 320 };
const setup = () => {
  const doc = new DocumentStub(),
    root = doc.createElement("div");
  return { doc, root, target: root as unknown as HTMLElement, size };
};
const svgOf = (chart: object) => internalsOf(chart)!.svg as unknown as ElementStub;
const nodes = (root: FakeElement) => root.all(() => true);

// Resizing keeps every SVG node: each mark and axis element is the same object, with no inserts or removals.
async function expectRetainedResize(
  doc: DocumentStub,
  chart: { resize(w: number, h: number): void; ready: Promise<unknown> },
) {
  doc.frame();
  await chart.ready;
  const svg = svgOf(chart),
    before = nodes(svg),
    viewBox = svg.getAttribute("viewBox"),
    changes = doc.svgChanges;
  for (const width of [660, 650, 640]) {
    chart.resize(width, 320);
    doc.frame();
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${width} 320`);
  }
  expect(svg.getAttribute("viewBox")).toBe(viewBox);
  expect(doc.svgChanges).toBe(changes);
  const after = nodes(svg);
  expect(after.length).toBe(before.length);
  after.forEach((node, i) => expect(node).toBe(before[i]));
}

describe("C13 resize and update node reuse", () => {
  it.each(["line", "area"] as const)(
    "root %s reuses sparse marks across equal-height shrinks and repaints on data change",
    async (kind) => {
      const { doc, target, size } = setup();
      const options = {
        data: { x: [0, 1, 2], series: [{ name: "A", values: [1, 3, 2] }] },
        yDomain: [0, 5] as const,
      };
      const chart = kind === "line" ? line(target, options, { size }) : area(target, options, { size });
      try {
        await chart.ready;
        const svg = svgOf(chart);
        const mark = svg.children[4]!.children[0]!;
        const stroke = kind === "line" ? mark : mark.children[1]!;
        const initial = stroke.getAttribute("d");
        expect(initial).toBeTruthy();

        chart.resize(520, size.height);
        doc.frame();
        const scale = (520 - 60) / (size.width - 60);
        expect(mark.getAttribute("transform")).toBe(`matrix(${scale} 0 0 1 ${48 - scale * 48} 0)`);
        expect(stroke.getAttribute("vector-effect")).toBe("non-scaling-stroke");
        expect(stroke.getAttribute("d")).toBe(initial);

        chart.update({
          ...options,
          data: { ...options.data, series: [{ name: "A", values: [2, 4, 1] }] },
        });
        doc.frame();
        expect(svg.children[4]!.children[0]).toBe(mark);
        expect(mark.getAttribute("transform")).toBeNull();
        expect(stroke.getAttribute("vector-effect")).toBeNull();
        expect(stroke.getAttribute("d")).not.toBe(initial);
      } finally {
        chart.destroy();
      }
    },
  );

  it("bar keeps every SVG node across size-only resizes", async () => {
    const { doc, target, size } = setup();
    const chart = bar(
      target,
      { x: [0, 1, 2], series: [{ name: "A", values: [1, 3, 2] }] },
      { size, features: [] },
    );
    await expectRetainedResize(doc, chart);
  });

  it("heatmap keeps every SVG node across size-only resizes", async () => {
    const { doc, target, size } = setup();
    const chart = heatmap(
      target,
      { values: [1, 2, 3, 4, 5, 6], cols: 3, rows: 2 },
      { size, features: [] },
    );
    await expectRetainedResize(doc, chart);
  });

  it("bar update with identical data keeps nodes, and a real data change repaints the marks", async () => {
    const { doc, target, size } = setup();
    const options = { x: [0, 1, 2], series: [{ name: "A", values: [1, 3, 2] }] };
    const chart = bar(target, options, { size, features: [] });
    doc.frame();
    await chart.ready;
    const svg = svgOf(chart),
      before = nodes(svg),
      changes = doc.svgChanges,
      paths = () =>
        nodes(svg)
          .filter((n) => n.tagName === "path")
          .map((n) => n.getAttribute("d"));
    const shapes = paths();
    chart.update({ ...options });
    doc.frame();
    expect(doc.svgChanges).toBe(changes);
    nodes(svg).forEach((node, i) => expect(node).toBe(before[i]));
    expect(paths()).toEqual(shapes);
    chart.update({ x: [0, 1, 2], series: [{ name: "A", values: [1, 1, 3] }] });
    doc.frame();
    expect(paths()).not.toEqual(shapes);
  });
});
