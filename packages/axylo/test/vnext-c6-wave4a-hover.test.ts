import { afterEach, describe, expect, it, vi } from "vitest";
import { line, lineDriver } from "../src/charts/line";
import { bubble, scatter } from "../src/defaults/index";
import { crosshair } from "../src/features/crosshair";
import { interactive } from "../src/features/interactive";
import { tooltip } from "../src/features/tooltip";
import { setSeriesVisible } from "../src/inspection/visibility";
import { internalsOf, lookupOf } from "../src/shell/runtime";
import { toSvgString } from "../src/export";
import { FakeDocument, FakeElement } from "./hierarchy/fake-dom";

// Model the SVG viewport and its sibling insertion separately from the legacy single-SVG adapters.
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
  get viewBox() {
    if (this.tagName !== "svg") return undefined;
    const [, , width, height] = (this.getAttribute("viewBox") ?? "").split(" ").map(Number);
    return { baseVal: { width, height } };
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  get parentElement() {
    return this.parentNode;
  }
  override get clientWidth() {
    return 640;
  }
  override get clientHeight() {
    return 300;
  }
  override get offsetWidth() {
    return 100;
  }
  override get offsetHeight() {
    return 40;
  }
  matches(sel: string) {
    return this.className.split(" ").includes(sel.slice(1));
  }
  querySelectorAll(sel: string) {
    return this.all(
      (n) =>
        sel === "*" ||
        (sel.startsWith("[") ? n.hasAttribute(sel.slice(1, -1)) : (n as Node).matches(sel)),
    );
  }
  querySelector(sel: string) {
    return this.find((n) => (n as Node).matches(sel)) as Node | null;
  }
  after(node: Node) {
    const parent = this.parentNode!;
    parent.insertBefore(node, parent.children[parent.children.indexOf(this) + 1] ?? null);
  }
  cloneNode(deep: boolean) {
    const node = new Node(this.ownerDocument, this.tagName);
    for (const [k, v] of this.attributes) node.setAttribute(k, v);
    if (deep) for (const child of this.children) node.append((child as Node).cloneNode(true));
    return node;
  }
}
class Doc extends FakeDocument {
  frame = 0;
  queued = new Map<number, () => void>();
  constructor() {
    super();
    Object.defineProperty(this, "defaultView", {
      value: {
        requestAnimationFrame: (cb: () => void) => {
          this.queued.set(++this.frame, cb);
          return this.frame;
        },
        cancelAnimationFrame: (id: number) => this.queued.delete(id),
        getComputedStyle: () => ({ getPropertyValue: () => "", position: "absolute" }),
        XMLSerializer: class {
          serializeToString(node: Node) {
            return [node, ...node.all(() => true)]
              .map((n) => [...n.attributes.values()].join(" "))
              .join(" ");
          }
        },
      },
    });
  }
  override createElement(name: string) {
    return new Node(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Node(this, name, ns);
  }
  flush() {
    const batch = [...this.queued.values()];
    this.queued.clear();
    for (const cb of batch) cb();
  }
}

it.each([
  { kind: "scatter", r: 5 },
  { kind: "bubble", r: 27 },
] as const)(
  "paints dense pointer highlights through one canvas and keeps native focus",
  async ({ kind, r }) => {
    const arcs: number[][] = [];
    let clears = 0;
    let forced = false;
    class CloudDoc extends Doc {
      override createElement(name: string) {
        const el = super.createElement(name);
        if (name === "canvas")
          Object.assign(el, {
            getContext: () => ({
              canvas: el,
              clearRect: () => clears++,
              setTransform() {},
              beginPath() {},
              arc: (...args: number[]) => arcs.push(args),
              fill() {},
              stroke() {},
            }),
          });
        return el;
      }
    }
    const doc = new CloudDoc();
    const css = vi.fn(() => ({
      getPropertyValue: () => "",
      position: "absolute",
      fill: "#357",
      stroke: "#fff",
      strokeWidth: "2",
      opacity: "1",
      fillOpacity: "1",
      strokeOpacity: "1",
    }));
    Object.assign(doc.defaultView as unknown as Window, {
      getComputedStyle: css,
      matchMedia: (query: string) => ({
        get matches() {
          return query.includes("forced-colors") && forced;
        },
      }),
    });
    const host = doc.createElement("div");
    doc.body.append(host);
    const x = new Float64Array(2_100).fill(1_000);
    x.set([40, 110]);
    const y = new Float64Array(x.length).fill(20);
    const size = new Float64Array(x.length).fill(1);
    const target = host as unknown as HTMLElement;
    const options = {
      xDomain: [0, 580],
      yDomain: [0, 260],
      series: [{ x, y, size, color: "#357" }],
    } as const;
    const handle = kind === "scatter" ? scatter(target, options) : bubble(target, options);
    await handle.ready;
    const svg = host.querySelector(".axylo-svg")!;
    const move = (clientX: number) => {
      svg.dispatch("pointermove", { clientX, clientY: 252 });
      doc.flush();
    };
    expect(host.querySelector(".axylo-cloud-hover")).toBeNull();
    move(88);
    const canvas = host.querySelector(".axylo-cloud-hover")!;
    expect(canvas.getAttribute("aria-hidden")).toBe("true");
    expect(arcs[0]?.slice(0, 3)).toEqual([88, 252, r]);
    const box = vi.spyOn(svg, "getBoundingClientRect");
    css.mockClear();
    move(158);
    expect(arcs[1]?.slice(0, 3)).toEqual([158, 252, r]);
    expect(host.querySelector(".axylo-cloud-hover")).toBe(canvas);
    expect(host.querySelector(".axylo-tooltip")?.textContent).toContain("110");
    expect(host.querySelector(".axylo-hover-dot")).toBeNull();
    expect(box).not.toHaveBeenCalled();
    expect(css).not.toHaveBeenCalled();
    expect(clears).toBe(1);

    svg.dispatch("pointerdown", {
      type: "pointerdown",
      pointerType: "touch",
      clientX: 88,
      clientY: 252,
    });
    expect(doc.activeElement).toBe(svg);
    expect(arcs).toHaveLength(2);
    expect(host.querySelector(".axylo-hover-dot")?.getAttribute("d")).toContain(`M${88 - r},252`);
    expect(host.querySelector(".axylo-tooltip")?.textContent).toContain("40");

    svg.blur();
    forced = true;
    move(88);
    expect(arcs).toHaveLength(2);
    expect(host.querySelector(".axylo-hover-dot")?.getAttribute("d")).toContain("252");
    forced = false;
    handle.focus(1);
    expect(arcs).toHaveLength(2);
    expect(handle.readout()?.point).toMatchObject({ x: 110 });
    handle.destroy();
    expect(canvas.parentNode).toBeNull();
    expect(svg.listenerCount()).toBe(0);
  },
);

const options = {
  data: {
    x: [10, 20, 30],
    series: [
      { name: "A", values: [2, 4, 6] },
      { name: "B", values: [8, 8, 8] },
      { name: "C", values: [1, 1, 1] },
    ],
  },
  yDomain: [0, 10] as const,
};
type Feature = ReturnType<typeof interactive>[number];

async function mount(features: readonly Feature[], data = options.data) {
  const doc = new Doc();
  const host = doc.createElement("div");
  const chart = line(host as unknown as HTMLElement, { ...options, data }, { features });
  await chart.ready;
  const svg = host.querySelector(".axylo-svg")!;
  const move = (clientX: number, clientY = 140) =>
    svg.dispatch("pointermove", { clientX, clientY });
  const tip = () => host.querySelector(".axylo-tooltip")!;
  return { doc, host, chart, svg, move, tip };
}

afterEach(() => vi.restoreAllMocks());

describe("Wave 4A hover dispatch", () => {
  it("uses one listener, frame, hit, driver reading and focus projection per applied sample", async () => {
    const add = vi.spyOn(Node.prototype, "addEventListener");
    const { chart, svg, move, doc, host } = await mount(interactive());
    try {
      expect(add.mock.calls.filter(([name]) => name === "pointermove")).toHaveLength(1);
      const box = vi.spyOn(svg, "getBoundingClientRect");
      const probe = vi.spyOn(lookupOf(internalsOf(chart)!.host)!, "hit");
      const read = vi.spyOn(lineDriver, "readPoint");
      const project = vi.spyOn(lineDriver, "focusCoords");
      const seen = vi.fn();
      chart.on("hover", seen);
      move(48);
      move(338);
      move(628);
      expect(doc.queued.size).toBe(1);
      expect(seen).toHaveBeenCalledTimes(1);
      doc.flush();
      expect(seen).toHaveBeenCalledTimes(2);
      expect(seen.mock.lastCall?.[0]).toMatchObject({ px: 628, fx: 628 });
      expect(probe).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenCalledTimes(2);
      expect(project).toHaveBeenCalledTimes(2);
      expect(box).toHaveBeenCalledTimes(1);
      expect(host.querySelector(".axylo-crosshair")!.getAttribute("display")).toBe("none");
      move(338);
      expect(doc.queued.size).toBe(1);
    } finally {
      chart.destroy();
    }
    expect(doc.queued.size).toBe(0);
  });

  it("pools row children and reuses their measured bounds across equal-length readings", async () => {
    const { doc, chart, move, tip } = await mount(interactive());
    try {
      const width = vi.spyOn(Node.prototype, "offsetWidth", "get");
      const height = vi.spyOn(Node.prototype, "offsetHeight", "get");
      move(48);
      const rows = tip().children.slice(1);
      const [swatch, name, value] = rows[0]!.children;
      const replace = vi.spyOn(tip(), "replaceChildren");
      const append = vi.spyOn(tip(), "append");
      const color = vi.spyOn(swatch!.children[0]!, "setAttribute");
      const label = vi.spyOn(name!, "textContent", "set");
      doc.flush();
      move(338);
      expect(tip().children[1]).toBe(rows[0]);
      expect(rows[0]!.children[2]).toBe(value);
      expect(value!.textContent).toBe("4");
      expect(name!.textContent).toBe("A");
      expect(label).not.toHaveBeenCalled();
      expect(color).not.toHaveBeenCalled();
      expect(replace).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
      expect(width).toHaveBeenCalledTimes(1);
      expect(height).toHaveBeenCalledTimes(1);

      setSeriesVisible(chart, 1, false);
      doc.flush();
      move(628);
      expect(rows[1]!.children[1]!.textContent).toBe("C");
      expect(rows[2]!.hidden).toBe(true);
      setSeriesVisible(chart, 1, true);
      doc.flush();
      move(338);
      expect(tip().children[3]).toBe(rows[2]);
      expect(rows[2]!.hidden).toBe(false);
      expect(rows[1]!.children[1]!.textContent).toBe("B");
      expect(width).toHaveBeenCalledTimes(3);
    } finally {
      chart.destroy();
    }
  });

  it("isolates scrub, crosshair and focus writes while keeping exportable ink on the primary SVG", async () => {
    const { chart, host, svg, move, doc } = await mount(
      interactive({ crosshair: { axis: "both" } }),
    );
    try {
      expect(host.querySelector(".axylo-transient-svg")).toBeNull();
      const annotation = doc.createElementNS("http://www.w3.org/2000/svg", "path");
      annotation.id = "export-me";
      internalsOf(chart)!.host.overlay!().append(annotation as unknown as Element);
      move(338);
      const layer = host.querySelector(".axylo-transient-svg")!;
      expect(svg.parentElement).toBe(layer.parentElement);
      expect(layer.getAttribute("viewBox")).toBe(svg.getAttribute("viewBox"));
      expect(layer.getAttribute("aria-hidden")).toBe("true");
      expect(layer.getAttribute("pointer-events")).toBe("none");
      expect(layer.hasAttribute("style")).toBe(false);
      expect(layer.hasAttribute("tabindex")).toBe(false);
      expect(svg.getAttribute("tabindex")).toBe("0");
      for (const cls of [".axylo-hover-dot", ".axylo-scrub", ".axylo-crosshair"]) {
        expect(layer.querySelector(cls)).toBeTruthy();
        expect(svg.querySelector(cls)).toBeNull();
      }
      expect(toSvgString(chart)).toContain("export-me");
      expect(toSvgString(chart)).not.toContain("axylo-scrub");
      doc.flush();
      move(338); // The second placement enables the glide class on the HTML tooltip.
      doc.flush();
      const writes = vi.spyOn(Node.prototype, "setAttribute");
      move(338);
      expect(writes).not.toHaveBeenCalled();
      doc.flush();
      chart.resize(320, 200);
      doc.flush();
      expect(layer.getAttribute("viewBox")).toBe("0 0 320 200");
      expect(host.all((n) => n.tagName === "style")).toHaveLength(0);
    } finally {
      chart.destroy();
    }
  });

  it("keeps click pinning, Escape dismissal and keyboard readout on the focused chart", async () => {
    const { chart, svg, doc, move, tip } = await mount(interactive());
    try {
      move(338);
      svg.dispatch("click", {});
      doc.flush();
      move(628);
      svg.dispatch("pointerleave", {});
      expect(tip().hidden).toBe(false);
      expect(tip().children[0]!.textContent).toBe("20");
      svg.dispatch("keydown", { key: "Escape" });
      expect(tip().hidden).toBe(true);
      expect(doc.activeElement).toBe(svg);
      move(338);
      expect(tip().hidden).toBe(true);
      svg.dispatch("keydown", { key: "ArrowRight" });
      expect(tip().hidden).toBe(false);
      expect(tip().children[0]!.textContent).toBe("30");
    } finally {
      chart.destroy();
    }
  });

  it("keeps the free guide on a miss and respects a scaled stage", async () => {
    const { chart, host, svg, move } = await mount(interactive({ tooltip: { text: () => null } }));
    try {
      const bounds = vi
        .spyOn(svg, "getBoundingClientRect")
        .mockReturnValue({ left: 40, top: 20, width: 1280, height: 600 });
      move(240, 260);
      expect(host.querySelector(".axylo-crosshair")!.getAttribute("x1")).toBe("100");
      expect(bounds).toHaveBeenCalledTimes(1);
      expect(host.querySelector(".axylo-tooltip")).toBeNull();
    } finally {
      chart.destroy();
    }
  });

  it("standalone crosshair follows the cursor without a lookup and standalone tooltip reads without a guide", async () => {
    const guide = await mount([crosshair({ axis: "both" })]);
    try {
      const read = vi.spyOn(lineDriver, "readPoint");
      guide.move(100, 110);
      const lines = guide.host.all((n) => n.getAttribute("class") === "axylo-crosshair");
      expect(lines.map((n) => [n.getAttribute("x1"), n.getAttribute("y1")])).toEqual([
        ["100", "12"],
        ["48", "110"],
      ]);
      expect(read).not.toHaveBeenCalled();
      expect(guide.tip()).toBeNull();
      guide.svg.dispatch("pointerleave", {});
      expect(lines.every((n) => n.getAttribute("display") === "none")).toBe(true);
    } finally {
      guide.chart.destroy();
    }
    const reader = await mount([tooltip()], { ...options.data, series: [options.data.series[0]!] });
    try {
      reader.move(338);
      expect(reader.tip().textContent).toBe("A, 20: 4");
      expect(reader.host.querySelector(".axylo-crosshair")).toBeNull();
    } finally {
      reader.chart.destroy();
    }
  });
});
