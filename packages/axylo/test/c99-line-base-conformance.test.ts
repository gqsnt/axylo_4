import fc from "fast-check";
import { expect, it } from "vitest";
import { line } from "../src/charts/line-base";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class Node extends FakeElement {
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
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
}
class Doc extends FakeDocument {
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Node(this, name, ns);
  }
}

const frame = () => new Promise((done) => setTimeout(done, 40));
function nodes(root: FakeElement): FakeElement[] {
  return [root, ...root.children.flatMap((c) => nodes(c as FakeElement))];
}
function nanAttrs(root: FakeElement) {
  const bad: string[] = [];
  for (const el of nodes(root))
    for (const name of [
      "x",
      "y",
      "x1",
      "x2",
      "y1",
      "y2",
      "d",
      "width",
      "height",
      "transform",
      "viewBox",
      "cx",
      "cy",
    ]) {
      const v = el.getAttribute(name);
      if (v && /NaN|Infinity/.test(v)) bad.push(`${el.tagName}.${name}=${v}`);
    }
  return bad;
}
async function mount(options: object, size: object = { size: { width: 300, height: 200 } }) {
  const doc = new Doc();
  const host = doc.createElement("div");
  doc.body.append(host);
  const sink: { code: string }[] = [];
  const chart = line(
    host as unknown as HTMLElement,
    options as never,
    {
      ...size,
      onDiagnostic: (d: { code: string }) => sink.push(d),
    } as never,
  );
  let failure: unknown = null;
  await chart.ready.catch((error: unknown) => (failure = error));
  await frame();
  return { chart, host, sink, failure: () => failure };
}
const ok = { data: { x: [0, 1, 2], series: [{ name: "A", values: [1, 2, 3] }] } };

it("BigInt x and y cells do not throw", async () => {
  for (const options of [
    { data: { x: [0n, 1n, 2n], series: [{ values: [1, 2, 3] }] } },
    { data: { x: [0, 1, 2], series: [{ values: [1n, 2, 3] }] } },
    { data: { x: { start: 1n, step: 1n }, series: [{ values: [1, 2] }] } },
    { ...ok, yDomain: [0n, 5n] },
    { ...ok, xDomain: [0n, 5n] },
  ]) {
    try {
      (await mount(options)).chart.destroy();
    } catch (error) {
      expect(error).not.toBeInstanceOf(TypeError);
      expect(String(error)).toMatch(/AX1\d\d/);
    }
  }
});

it("degenerate resize values never write NaN attributes and recover", async () => {
  const { chart, host } = await mount(ok);
  for (const [w, h] of [
    [NaN, 200],
    [0, 0],
    [-1, -1],
    [Infinity, 200],
    [300, NaN],
  ] as const) {
    chart.resize(w, h);
    await frame();
    expect(nanAttrs(host as FakeElement)).toEqual([]);
  }
  chart.resize(300, 200);
  await frame();
  expect(nanAttrs(host as FakeElement)).toEqual([]);
  expect(nodes(host as FakeElement).some((e) => e.tagName.toLowerCase() === "path")).toBe(true);
  chart.destroy();
});

it("update({label}) replaces aria-label", async () => {
  const { chart, host } = await mount({ ...ok, label: "First" });
  chart.update({ ...ok, label: "Second" } as never);
  await frame();
  const labels = nodes(host as FakeElement)
    .map((e) => e.getAttribute("aria-label"))
    .filter(Boolean);
  expect(labels.join("|")).not.toContain("First");
  chart.destroy();
});

it("an xAxis.ticks callback that returns BigInt or non-finite ticks does not throw or write NaN", async () => {
  const { chart, host, failure } = await mount({ ...ok, xAxis: { ticks: () => [0n, 1n, NaN, 2] } });
  expect(failure()).toBeNull();
  expect(nanAttrs(host as FakeElement)).toEqual([]);
  // The usable finite tick (2) is still drawn on the x axis.
  const xAxis = nodes(host as FakeElement).find(
    (e) => e.getAttribute("class") === "axylo-axis axylo-x",
  )!;
  expect(xAxis.children.length).toBeGreaterThan(0);
  chart.destroy();
});

it("for any mix of BigInt and double ticks, the chart paints without NaN attributes", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.array(fc.oneof(fc.bigInt({ min: -5n, max: 5n }), fc.double()), { maxLength: 8 }),
      async (ticks) => {
        const { chart, host, failure } = await mount({ ...ok, xAxis: { ticks: () => ticks } });
        try {
          expect(failure()).toBeNull();
          expect(nanAttrs(host as FakeElement)).toEqual([]);
        } finally {
          chart.destroy();
        }
      },
    ),
    { numRuns: 25 },
  );
});
