import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { area } from "../src/charts/area";
import { bar } from "../src/charts/bar";
import { donut } from "../src/charts/donut";
import { line, type LineOptions } from "../src/charts/line";
import { exportPng, toSvgString } from "../src/export";
import { internalsOf } from "../src/shell/runtime";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

class SvgNode extends FakeElement {
  get localName() {
    return this.tagName;
  }
  override get id() {
    return super.id;
  }
  override set id(value: string) {
    this.setAttribute("id", value);
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  querySelectorAll(selector: string) {
    return this.all((el) => selector === "*" || el.hasAttribute(selector.slice(1, -1)));
  }
  cloneNode(deep: boolean) {
    const node = new SvgNode(this.ownerDocument, this.tagName, this.namespaceURI);
    for (const [k, v] of this.attributes) node.setAttribute(k, v);
    if (!this.children.length) node.textContent = this.textContent;
    if (deep) for (const c of this.children) node.append((c as SvgNode).cloneNode(true));
    return node;
  }
  override getBoundingClientRect() {
    const [, , width = 0, height = 0] = this.getAttribute("viewBox")?.split(" ").map(Number) ?? [];
    return { left: 0, top: 0, width, height };
  }
}

class Doc extends FakeDocument {
  frames: FrameRequestCallback[] = [];
  constructor(dpr: number) {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        devicePixelRatio: dpr,
        requestAnimationFrame: (cb: FrameRequestCallback) => this.frames.push(cb),
        cancelAnimationFrame() {},
        getComputedStyle: (node: SvgNode) => ({
          getPropertyValue: (key: string) => {
            // Model SVG presentation attribute inheritance for the two stroke properties under test.
            for (let el: FakeElement | null = node; el; el = el.parentNode) {
              const value = el.getAttribute(key);
              if (value !== null) return value;
              if (key !== "stroke-linecap" && key !== "stroke-linejoin") break;
            }
            return "";
          },
        }),
        XMLSerializer: class {
          serializeToString(node: FakeElement): string {
            const attrs = [...node.attributes].map(([k, v]) => ` ${k}="${v}"`).join("");
            return `<${node.tagName}${attrs}>${node.children.map((c) => this.serializeToString(c)).join("")}</${node.tagName}>`;
          }
        },
      },
    });
  }
  override createElement(name: string) {
    return new SvgNode(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new SvgNode(this, name, ns);
  }
  frame() {
    for (const cb of this.frames.splice(0)) cb(0);
  }
}

const size = { width: 160, height: 140 };
const dataX = (n: number) => Float64Array.from({ length: n }, (_, i) => i);
const host = (doc: Doc) => doc.createElement("div") as unknown as HTMLElement;
const svgOf = (chart: object) => internalsOf(chart)!.svg as unknown as SvgNode;
const mark = (svg: FakeElement, css: string) =>
  svg.find((n) => n.getAttribute("class")?.split(" ").includes(css) ?? false)!;
const commands = (d: string) =>
  [...d.matchAll(/([ML])([^,]+),([^MLZ]+)/g)].map(([, command, x, y]) => ({
    command,
    x: Number(x),
    y: Number(y),
  }));
function noDuplicates(d: string) {
  const points = commands(d);
  expect(points.length).toBeGreaterThan(1);
  expect(
    points.filter(
      (p, i) =>
        p.command === "L" &&
        Math.round(p.x * 10) === Math.round(points[i - 1]!.x * 10) &&
        Math.round(p.y * 10) === Math.round(points[i - 1]!.y * 10),
    ),
  ).toEqual([]);
}

describe.each([1, 2])("painted geometry at DPR %i", (dpr) => {
  it("uses the visible samples and excludes both clip neighbours at the CSS-pixel threshold", async () => {
    const x = dataX(100_000),
      doc = new Doc(dpr);
    const options = {
      data: { x, series: [{ values: x.map((i) => i % 11) }] },
      yDomain: [0, 10],
    } satisfies LineOptions;
    const chart = line(host(doc), options, { size });
    try {
      await chart.ready;
      const svg = svgOf(chart),
        path = mark(svg, "axylo-line"),
        group = path.parentNode!;
      const live = internalsOf(chart)!;
      const width = live.host.geometry!()!.plot.width;
      const ink = () => [
        path.getAttribute("stroke-linejoin"),
        group.getAttribute("stroke-linecap"),
      ];
      expect(ink()).toEqual(["bevel", "butt"]);
      expect(live.host.viewFast!([100, 100 + width - 1])).toBe(true);
      expect(ink()).toEqual(["round", "round"]);
      expect(live.host.viewFast!([100, 100 + width])).toBe(true);
      expect(ink()).toEqual(["bevel", "butt"]);
      expect(svg.all((n) => n.tagName === "canvas")).toEqual([]);
    } finally {
      chart.destroy();
    }
  });

  it("retains round caps and isolated dots, including a sparse series sharing a dense x column", async () => {
    const doc = new Doc(dpr),
      x = dataX(10_001),
      y = x.map((i) => i % 6);
    y[4999] = y[5001] = NaN;
    y[5000] = 9;
    const only = new Float64Array(x.length).fill(NaN);
    only[5000] = 9;
    const chart = line(
      host(doc),
      { data: { x, series: [{ values: y }, { values: only }] }, yDomain: [0, 10] },
      { size },
    );
    try {
      await chart.ready;
      const group = mark(svgOf(chart), "axylo-series");
      expect(group.getAttribute("stroke-linecap")).toBe("round");
      expect(group.children.map((p) => p.getAttribute("stroke-linejoin"))).toEqual([
        "bevel",
        "round",
      ]);
      const dot = "M98,22L98,22";
      expect(group.children[0]!.getAttribute("d")!.split("M").length - 1).toBe(3);
      expect(group.children[0]!.getAttribute("d")).toContain(dot + "M");
      expect(group.children[1]!.getAttribute("d")).toBe(dot);
      chart.update({ data: { x: [1], series: [{ values: [9] }] }, yDomain: [0, 10] });
      doc.frame();
      expect(group.getAttribute("stroke-linecap")).toBe("round");
      expect(group.children[0]!.getAttribute("stroke-linejoin")).toBe("round");
      expect(group.children[0]!.getAttribute("d")).toBe(dot);
    } finally {
      chart.destroy();
    }
  });

  it("keeps extrema in each physical column on the line and on both stacked band boundaries", async () => {
    // At 100 CSS px, one step is .01 px. Each half-pixel has its own pair of witnesses.
    const doc = new Doc(dpr),
      x = dataX(10_001);
    const a = x.map((i) => (i % 50 === 10 ? (i % 100 < 50 ? 3 : 4) : i % 50 === 30 ? 1 : 2));
    const b = x.map((i) => (i % 50 === 20 ? 4 : i % 50 === 40 ? 0 : 2));
    const chart = line(
      host(doc),
      { data: { x, series: [{ values: a }] }, yDomain: [0, 10] },
      { size },
    );
    const band = area(
      host(doc),
      { data: { x, series: [{ values: a }, { values: b }] }, stacked: true, yDomain: [0, 10] },
      { size },
    );
    try {
      await Promise.all([chart.ready, band.ready]);
      const d = mark(svgOf(chart), "axylo-line").getAttribute("d")!;
      const bandD = svgOf(band)
        .all((n) => n.getAttribute("class") === "axylo-area")[1]!
        .getAttribute("d")!;
      noDuplicates(d);
      noDuplicates(bandD);
      const points = new Set(commands(d).map((p) => p.x + "," + p.y));
      const boundaries = new Set(commands(bandD).map((p) => Math.round(p.x * 10) / 10 + "," + p.y));
      for (let i = 0; i < 10_000; i += 100 / dpr) {
        const highest = dpr === 1 ? i + 60 : i + 10,
          lowest = i + 30,
          sumHigh = i % 100 === 50 ? i + 10 : i + 20,
          sumLow = i + 40;
        for (const k of [highest, lowest]) {
          const point = [48 + k / 100, 112 - 10 * a[k]!].join(",");
          expect(points.has(point)).toBe(true);
          expect(boundaries.has(point)).toBe(true);
          expect(bandD).toContain(`${48 + (k / 10_000) * 100},${112 - (a[k]! / 10) * 100}`);
        }
        for (const k of [sumHigh, sumLow]) {
          const point = [48 + k / 100, 112 - 10 * (a[k]! + b[k]!)].join(",");
          // The second half's 4+2 and 2+4 tie. Each bucket keeps the earlier maximum.
          expect(boundaries.has(point)).toBe(true);
        }
      }
    } finally {
      chart.destroy();
      band.destroy();
    }
  });

  it("clips distant solid segments at their intersections and leaves dashed lengths and origins intact", async () => {
    const doc = new Doc(dpr),
      x = dataX(1001);
    x[0] = -1e8;
    x[1000] = 1e8;
    const y = x.map((i) => i / 100);
    const chart = line(
      host(doc),
      {
        data: { x, series: [{ values: y }, { values: y, dash: "6 3" }] },
        xDomain: [0, 1000],
        yDomain: [0, 10],
      },
      { size },
    );
    try {
      await chart.ready;
      const live = internalsOf(chart)!;
      const [solid, dashed] = mark(svgOf(chart), "axylo-series").children;
      for (const [lo, hi] of [
        [0, 1000],
        [0, 900],
      ] as const) {
        expect(live.host.viewFast!([lo, hi])).toBe(true);
        const points = commands(solid!.getAttribute("d")!);
        for (const p of points) {
          expect(p.x).toBeGreaterThanOrEqual(46);
          expect(p.x).toBeLessThanOrEqual(150);
          expect(p.y).toBeGreaterThanOrEqual(10);
          expect(p.y).toBeLessThanOrEqual(114);
        }
        expect(points[0]).toEqual({
          command: "M",
          x: 46,
          y: Math.round((112 + (2 * hi) / 1000) * 10) / 10,
        });
        const dash = commands(dashed!.getAttribute("d")!);
        expect(dash[0]).toEqual({
          command: "M",
          x: Math.round((48 - (1e8 * 100) / hi) * 10) / 10,
          y: 10_000_112,
        });
        expect(dashed!.getAttribute("stroke-dasharray")).toBe("6 3");
        // Source y=x/100 is a straight line. The only possible length variation comes from tenths rounding.
        const end = dash.at(-1)!;
        const chord = Math.hypot(end.x - dash[0]!.x, end.y - dash[0]!.y);
        const length = dash
          .slice(1)
          .reduce((s, p, i) => s + Math.hypot(p.x - dash[i]!.x, p.y - dash[i]!.y), 0);
        if (hi === 1000) expect(length).toBeCloseTo(chord, 5);
      }
    } finally {
      chart.destroy();
    }
  });
});

it("changes only path d and x ticks on same-Y zoom", async () => {
  const doc = new Doc(2),
    x = dataX(10_000);
  const opts = {
    data: { x, series: [{ values: x.map((i) => i % 11) }] },
    yDomain: [0, 10],
  } satisfies LineOptions;
  const chart = line(host(doc), opts, { size });
  try {
    await chart.ready;
    const svg = svgOf(chart),
      path = mark(svg, "axylo-line"),
      axis = mark(svg, "axylo-x");
    const writes = vi.spyOn(SvgNode.prototype, "setAttribute"),
      removes = vi.spyOn(SvgNode.prototype, "removeAttribute");
    try {
      for (const fast of [true, false]) {
        writes.mockClear();
        removes.mockClear();
        if (fast) expect(internalsOf(chart)!.host.viewFast!([200, 8200])).toBe(true);
        else {
          chart.update({ ...opts, xDomain: [500, 7500] });
          doc.frame();
        }
        const touched = writes.mock.calls
          .map(([key], i) => [writes.mock.contexts[i], key] as const)
          .filter(
            ([node]) => node instanceof FakeElement && svg.contains(node) && !axis.contains(node),
          );
        expect(touched.map(([node, key]) => [node === path, key])).toEqual([[true, "d"]]);
        expect(
          removes.mock.contexts.filter((node) => node instanceof FakeElement && svg.contains(node)),
        ).toEqual([]);
      }
    } finally {
      writes.mockRestore();
      removes.mockRestore();
    }
  } finally {
    chart.destroy();
  }
});

it("reconciles resized marks and definitions without writing identical attributes", async () => {
  const doc = new Doc(2);
  const charts = [
    area(host(doc), { data: { x: [0, 1, 2], series: [{ values: [2, 4, 3] }] } }, { size }),
    bar(host(doc), { categories: ["a", "b"], series: [{ values: [1, 4] }] }, { size }),
    donut(
      host(doc),
      {
        data: [
          { label: "a", value: 1 },
          { label: "b", value: 2 },
        ],
      },
      { size },
    ),
  ];
  try {
    await Promise.all(charts.map((c) => c.ready));
    const roots = charts.map(svgOf);
    const writes: string[] = [],
      equal: string[] = [];
    const set = SvgNode.prototype.setAttribute;
    const spy = vi.spyOn(SvgNode.prototype, "setAttribute").mockImplementation(function (
      this: SvgNode,
      key,
      value,
    ) {
      if (roots.some((root) => root.contains(this))) {
        writes.push(key);
        if (this.getAttribute(key) === value) equal.push(this.tagName + " " + key);
      }
      set.call(this, key, value);
    });
    try {
      for (const width of [200, 240, 200]) {
        for (const chart of charts) chart.resize(width, 140);
        doc.frame();
      }
      expect(writes).toContain("d");
      expect(writes).toContain("width");
      expect(equal).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  } finally {
    for (const chart of charts) chart.destroy();
  }
});

it("preserves the two endpoints of any dense horizontal run", async () => {
  const doc = new Doc(2),
    x = dataX(10_001);
  const chart = line(
    host(doc),
    { data: { x, series: [{ values: x.map(() => 1) }] }, yDomain: [0, 10] },
    { size },
  );
  try {
    await chart.ready;
    const path = mark(svgOf(chart), "axylo-line");
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3000 }),
        fc.integer({ min: 300, max: 6000 }),
        (lo, span) => {
          expect(internalsOf(chart)!.host.viewFast!([lo, lo + span])).toBe(true);
          const scale = 100 / span;
          const start = lo ? 48 - scale : 48;
          const end = 148 + scale;
          expect(commands(path.getAttribute("d")!)).toEqual([
            { command: "M", x: Math.round(start * 10) / 10, y: 102 },
            { command: "L", x: Math.round(end * 10) / 10, y: 102 },
          ]);
        },
      ),
    );
  } finally {
    chart.destroy();
  }
});

it("bakes resolved line ink, gradients, bars and slices and supplies the same SVG to PNG", async () => {
  const doc = new Doc(2),
    x = dataX(10_000);
  const charts = [
    line(host(doc), { data: { x, series: [{ values: x.map((i) => i % 11) }] } }, { size }),
    line(host(doc), { data: { x: [0, 1], series: [{ values: [0, 1] }] } }, { size }),
    area(host(doc), { data: { x: [0, 1, 2], series: [{ values: [1, 4, 2] }] } }, { size }),
    bar(host(doc), { categories: ["A", "B"], series: [{ values: [1, 2] }] }, { size }),
    donut(
      host(doc),
      {
        data: [
          { label: "A", value: 1 },
          { label: "B", value: 2 },
        ],
      },
      { size },
    ),
  ] as const;
  try {
    await Promise.all(charts.map((c) => c.ready));
    for (const [i, chart] of charts.entries()) {
      const svg = svgOf(chart);
      for (const type of ["class", "data-axylo-transient"]) {
        const overlay = doc.createElementNS(svg.namespaceURI!, "g");
        overlay.setAttribute(type, type === "class" ? "hover axylo-transient-svg" : "1");
        overlay.setAttribute("id", "hover-crosshair");
        svg.append(overlay);
      }
      const output = toSvgString(chart);
      expect(output).not.toContain("hover-crosshair");
      for (const p of svg.all((el) => el.tagName === "path"))
        expect(output).toContain(`d="${p.getAttribute("d")}"`);
      if (i < 2) {
        const path = output.match(/<path[^>]*data-series="0"[^>]*>/)![0]!;
        expect(path).toContain(`stroke-linejoin="${i === 0 ? "bevel" : "round"}"`);
        expect(path).toContain(`stroke-linecap="${i === 0 ? "butt" : "round"}"`);
      } else if (i === 2) {
        expect(output).toContain(`fill="url(#${mark(svg, "axylo-area-fade").id})"`);
        expect(output.match(/<stop /g)).toHaveLength(3);
      }
      // Capture the decoder input and exercise the 2× draw, encoding and URL cleanup in Node.
      const drawImage = vi.fn(),
        revokeObjectURL = vi.fn();
      let captured: Blob | undefined;
      Object.assign(doc.defaultView!, {
        URL: {
          createObjectURL(blob: Blob) {
            captured = blob;
            return "blob:chart";
          },
          revokeObjectURL,
        },
        Image: class {
          onload?: () => void;
          set src(url: string) {
            if (url) this.onload?.();
          }
        },
      });
      const canvas = Object.assign(doc.createElement("canvas"), {
        width: 0,
        height: 0,
        getContext: () => ({ drawImage }),
        toBlob: (done: (blob: Blob) => void, type: string) => done(new Blob([], { type })),
      });
      const create = vi.spyOn(doc, "createElement").mockReturnValue(canvas);
      try {
        expect((await exportPng(chart)).type).toBe("image/png");
        expect(create).toHaveBeenCalledExactlyOnceWith("canvas");
        expect([canvas.width, canvas.height]).toEqual([320, 280]);
        expect(drawImage).toHaveBeenCalledExactlyOnceWith(expect.anything(), 0, 0, 320, 280);
        expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:chart");
      } finally {
        create.mockRestore();
      }
      expect(await captured!.text()).toBe(output);
    }
  } finally {
    for (const chart of charts) chart.destroy();
  }
});
