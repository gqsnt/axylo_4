import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { bullet } from "../src/charts/bullet";
import { cartesian } from "../src/charts/cartesian";
import { funnel } from "../src/charts/funnel";
import { gauge } from "../src/charts/gauge";
import { histogram } from "../src/charts/histogram";
import { polarBar } from "../src/charts/polar-bar";
import { cursorPass, open as openCursor, put } from "../src/charts/polar-core";
import { radar } from "../src/charts/radar";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class ElementStub extends FakeElement {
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
  querySelector(selector: string) {
    const cls = selector.replace(":scope > .", "");
    return this.children.find((c) => c.getAttribute("class")?.split(" ").includes(cls)) ?? null;
  }
  closest(tag: string) {
    for (let node: FakeElement | null = this; node; node = node.parentNode)
      if (node.tagName.toLowerCase() === tag) return node;
    return null;
  }
  get localName() {
    return this.tagName;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
  override insertBefore(child: FakeElement, before: FakeElement | null) {
    if (child.namespaceURI) (this.ownerDocument as DocumentStub).created.add(child);
    return super.insertBefore(child, before);
  }
}

class DocumentStub extends FakeDocument {
  private readonly frames: FrameRequestCallback[] = [];
  created = new Set<FakeElement>();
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

interface Chart {
  ready: Promise<unknown>;
  resize(width: number, height: number): void;
  update(options: never): unknown;
  destroy(): void;
}
type Make = (target: HTMLElement, options: never, size: { width: number; height: number }) => Chart;

// Clip ids come from a global counter, so a fresh chart gets a different id than a retained one; only the
// reference structure is compared.
const serialize = (node: FakeElement): string => {
  const attrs = [...node.attributes]
    .map(([k, v]) => [k, k === "id" || k === "clip-path" ? "#" : v] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}="${v}"`)
    .join(" ");
  const inner = node.children.length ? node.children.map(serialize).join("") : node.textContent;
  return `<${node.tagName} ${attrs}>${inner}</${node.tagName}>`;
};

const svgOf = (chart: object) => internalsOf(chart)!.svg as unknown as ElementStub;
const marksOf = (svg: FakeElement): FakeElement[] =>
  svg.all(
    (n) => n !== svg && n.namespaceURI !== null && n.getAttribute("data-axylo-transient") !== "1",
  );

const size = { width: 480, height: 320 };
const open = async (make: Make, options: unknown, at = size) => {
  const doc = new DocumentStub(),
    root = doc.createElement("div");
  const chart = make(root as unknown as HTMLElement, options as never, at);
  await chart.ready;
  doc.frame();
  return { doc, chart, svg: svgOf(chart) };
};

const values = fc.array(fc.integer({ min: 1, max: 100 }), { minLength: 0, maxLength: 6 });
const names = (n: number) => Array.from({ length: n }, (_, i) => `C${i}`);

interface Driver {
  name: string;
  make: Make;
  // Mark selector: the nodes this driver owns and positions itself.
  marks: (svg: FakeElement) => FakeElement[];
  sample: fc.Arbitrary<unknown>;
  base: unknown;
}

const own = (svg: FakeElement) => marksOf(svg);
const cartesianMarks = (svg: FakeElement) =>
  svg.all(
    (n) =>
      n.getAttribute("class") === "axylo-cartesian-layer" ||
      n.parentNode?.getAttribute("class") === "axylo-cartesian-layer",
  );
const histogramMarks = (svg: FakeElement) =>
  svg.all((n) => n.getAttribute("class") === "axylo-bin");

const drivers: Driver[] = [
  {
    name: "gauge",
    make: (t, o, s) => gauge(t, o, { size: s }) as unknown as Chart,
    marks: own,
    base: {
      label: "CPU",
      value: 72,
      target: 80,
      unit: "%",
      zones: [
        { from: 0, to: 60 },
        { from: 60, to: 100 },
      ],
    },
    sample: fc.record({
      value: fc.integer({ min: 0, max: 100 }),
      zones: fc.constantFrom(
        [],
        [{ from: 0, to: 50 }],
        [
          { from: 0, to: 30 },
          { from: 30, to: 70 },
          { from: 70, to: 100 },
        ],
      ),
      target: fc.option(fc.integer({ min: 0, max: 100 }), { nil: undefined }),
      unit: fc.constantFrom(undefined, "%"),
    }),
  },
  {
    name: "bullet",
    make: (t, o, s) => bullet(t, o, { size: s }) as unknown as Chart,
    marks: own,
    base: {
      items: [
        { label: "Revenue", value: 270, target: 250, ranges: [150, 225, 300] },
        { label: "Profit", value: 22, target: 26, ranges: [10, 20, 30], max: 30 },
      ],
    },
    sample: values.map((v) => ({
      items: v.map((value, i) => ({
        label: `I${i}`,
        value,
        ...(i % 2 ? { target: value / 2 } : { ranges: [20, 60, 100] }),
        max: 100,
      })),
    })),
  },
  {
    name: "funnel",
    make: (t, o, s) => funnel(t, o, { size: s }) as unknown as Chart,
    marks: own,
    base: {
      stages: [
        { name: "Visit", value: 1000 },
        { name: "Cart", value: 500 },
        { name: "Buy", value: 250 },
      ],
    },
    sample: values.map((v) => ({
      stages: [...v].sort((a, b) => b - a).map((value, i) => ({ name: `S${i}`, value })),
    })),
  },
  {
    name: "radar",
    make: (t, o, s) => radar(t, o, { size: s }) as unknown as Chart,
    marks: own,
    base: {
      axes: [
        { name: "Speed", max: 10 },
        { name: "Power", max: 10 },
        { name: "Range", max: 10 },
        { name: "Armor", max: 10 },
      ],
      series: [
        { name: "A", values: [5, 10, 0, 2.5] },
        { name: "B", values: [10, 5, NaN, 7.5] },
      ],
    },
    sample: fc
      .record({ axes: fc.integer({ min: 3, max: 6 }), series: fc.array(values, { maxLength: 3 }) })
      .map(({ axes, series }) => ({
        axes: names(axes).map((name) => ({ name, max: 100 })),
        series: series.map((v, i) => ({
          name: `S${i}`,
          values: names(axes).map((_, k) => v[k] ?? NaN),
        })),
      })),
  },
  {
    name: "polar-bar",
    make: (t, o, s) => polarBar(t, o, { size: s }) as unknown as Chart,
    marks: own,
    base: { categories: ["N", "E", "S", "W"], values: [16, 4, 1, 0], mode: "rose" },
    sample: fc
      .record({ v: values, mode: fc.constantFrom(undefined, "rose") })
      .map(({ v, mode }) => ({
        categories: names(v.length),
        values: v,
        ...(mode ? { mode } : {}),
      })),
  },
  {
    name: "histogram",
    make: (t, o, s) => histogram(t, o, { size: s }) as unknown as Chart,
    marks: histogramMarks,
    base: { values: [1, 2, 2, 3, 3, 3, 4, 4, 5] },
    sample: fc.record({ values, bins: fc.integer({ min: 1, max: 8 }) }),
  },
  {
    name: "cartesian",
    make: (t, o, s) => cartesian(t, o, { size: s }) as unknown as Chart,
    marks: cartesianMarks,
    base: {
      xDomain: [0, 2],
      yDomain: [0, 10],
      yRightDomain: [0, 1000],
      layers: [
        { kind: "line", name: "rate", x: [0, 1, 2], y: [1, 5, 8] },
        { kind: "bar", x: [0, 1, 2], y: [2, 3, 4] },
        { kind: "scatter", x: [0, 1, 2], y: [800, 250, 800], yAxis: "right" },
        { kind: "band", x: [0, 1, 2], low: [1, 8, 3], high: [2, 5, 5] },
      ],
    },
    // Mixed layers on independent axes, shrinking, growing and reordering between passes.
    sample: fc
      .array(
        fc.record({
          kind: fc.constantFrom("line", "bar", "area", "scatter", "band"),
          right: fc.boolean(),
          y: fc.tuple(
            fc.integer({ min: 1, max: 9 }),
            fc.integer({ min: 1, max: 9 }),
            fc.integer({ min: 1, max: 9 }),
          ),
        }),
        { maxLength: 9 },
      )
      .map((ls) => ({
        xDomain: [0, 2],
        yDomain: [0, 10],
        ...(ls.some((l) => l.right) ? { yRightDomain: [0, 10] } : {}),
        layers: ls.map((l, i) => ({
          kind: l.kind,
          name: `L${i}`,
          x: [0, 1, 2],
          ...(l.kind === "band" ? { low: l.y.map((v) => v - 1), high: l.y } : { y: l.y }),
          ...(l.right ? { yAxis: "right" } : {}),
        })),
      })),
  },
];

describe("C7 W3H positional drivers adopt the shared SVG cursor", () => {
  for (const d of drivers) {
    it(`${d.name}: pure resize reuses every owned mark node in place`, async () => {
      const { doc, chart, svg } = await open(d.make, d.base);
      try {
        const before = d.marks(svg);
        expect(before.length).toBeGreaterThan(0);
        for (const [w, h] of [
          [500, 330],
          [470, 300],
          [480, 320],
        ] as const) {
          doc.created.clear();
          chart.resize(w, h);
          doc.frame();
          const after = d.marks(svg);
          expect(after).toHaveLength(before.length);
          after.forEach((node, i) => expect(node).toBe(before[i]));
          expect(before.filter((n) => doc.created.has(n))).toEqual([]);
        }
      } finally {
        chart.destroy();
      }
    });

    it(`${d.name}: retained A -> B serialises identically to fresh B (shrink, reorder, empty, zero size)`, async () => {
      await fc.assert(
        fc.asyncProperty(d.sample, d.sample, fc.boolean(), async (a, b, zero) => {
          const retained = await open(d.make, a);
          const fresh = await open(d.make, b);
          try {
            if (zero) {
              retained.chart.resize(0, 0);
              retained.doc.frame();
              fresh.chart.resize(0, 0);
              fresh.doc.frame();
            }
            retained.chart.update(b as never);
            retained.doc.frame();
            expect(serialize(retained.svg)).toBe(serialize(fresh.svg));
          } finally {
            retained.chart.destroy();
            fresh.chart.destroy();
          }
        }),
        { numRuns: 40 },
      );
    });
  }
});

describe("C8 P2 the polar cursor slot is released after every pass", () => {
  const env = {} as never;
  const svgOf = () =>
    new FakeDocument().createElementNS(
      "http://www.w3.org/2000/svg",
      "svg",
    ) as unknown as SVGSVGElement;
  const tags = (svg: SVGSVGElement) =>
    (svg as unknown as FakeElement).children.map((node) => node.tagName);
  // put() writes through the module slot, so it can only fail this way when no cursor (and no svg) is held.
  const expectReleased = () => expect(() => put("g", {})).toThrow(TypeError);

  it("holds no cursor after a normal draw", () => {
    const svg = svgOf();
    cursorPass(
      () => {
        openCursor(svg, 10, 10);
        put("g", {});
        put("path", {});
      },
      0,
      env,
      svg,
      0,
    );
    expect(tags(svg)).toEqual(["g", "path"]);
    expectReleased();
  });

  it("gives the outer pass its own cursor back after a nested pass", () => {
    const outer = svgOf();
    const inner = svgOf();
    cursorPass(
      () => {
        openCursor(outer, 10, 10);
        put("g", {});
        cursorPass(
          () => {
            openCursor(inner, 10, 10);
            put("rect", {});
          },
          0,
          env,
          inner,
          0,
        );
        put("path", {});
      },
      0,
      env,
      outer,
      0,
    );
    expect(tags(outer)).toEqual(["g", "path"]);
    expect(tags(inner)).toEqual(["rect"]);
    expectReleased();
  });

  it("holds no cursor after a draw that throws, alone or nested", () => {
    const svg = svgOf();
    const boom = new Error("draw failed");
    const failing = () => {
      openCursor(svg, 10, 10);
      put("g", {});
      throw boom;
    };
    expect(() => cursorPass(failing, 0, env, svg, 0)).toThrow(boom);
    expectReleased();

    const outer = svgOf();
    cursorPass(
      () => {
        openCursor(outer, 10, 10);
        put("g", {});
        expect(() => cursorPass(failing, 0, env, svg, 0)).toThrow(boom);
        put("path", {});
      },
      0,
      env,
      outer,
      0,
    );
    expect(tags(outer)).toEqual(["g", "path"]);
    expectReleased();
  });

  it("holds no cursor when removing a stale mark throws in finish()", () => {
    const svg = svgOf();
    const marks: Element[] = [];
    cursorPass(
      () => {
        openCursor(svg, 10, 10);
        marks.push(put("g", {}), put("path", {}));
      },
      0,
      env,
      svg,
      0,
    );
    const boom = new Error("remove failed");
    (marks[1] as unknown as FakeElement).remove = () => {
      throw boom;
    };
    // The second pass writes one mark, so finish() has to remove the stale path.
    expect(() =>
      cursorPass(
        () => {
          openCursor(svg, 10, 10);
          put("g", {});
        },
        0,
        env,
        svg,
        0,
      ),
    ).toThrow(boom);
    expectReleased();
  });
});
