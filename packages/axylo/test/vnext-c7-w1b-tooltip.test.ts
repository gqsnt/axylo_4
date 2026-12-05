import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { line, lineDriver, type LineOptions } from "../src/charts/line";
import { beside } from "../src/features/readout";
import { tooltip, type TooltipOptions } from "../src/features/tooltip";
import { setSeriesVisible } from "../src/inspection/visibility";
import type { LookupIndex } from "../src/shell/contracts";
import { internalsOf, lookupOf, type ColumnReading } from "../src/shell/runtime";
import { adoptFeelCss, AXYLO_FEEL_CHROME_CSS, AXYLO_FEEL_READOUT_CSS } from "../src/theme/feel-css";
import { FakeDocument, FakeElement, FakeStyle } from "./hierarchy/fake-dom";

// The shared fake keeps text as a string; the readout's in-place write needs the one Text child a browser keeps.
class TextNode {
  readonly nodeType = 3;
  readonly nextSibling = null;
  constructor(public data: string) {}
}

class Box extends FakeElement {
  override readonly style = Object.assign(new FakeStyle(), { transform: "" });
  private textNode: TextNode | null = null;
  override get firstChild(): FakeElement | null {
    return this.children[0] ?? (this.textNode as unknown as FakeElement | null);
  }
  override get textContent(): string {
    return this.children.length ? super.textContent : (this.textNode?.data ?? "");
  }
  // As in a browser, assigning textContent drops the old Text child and makes a new one.
  override set textContent(value: string) {
    super.textContent = value;
    this.textNode = value ? new TextNode(value) : null;
  }
  override replaceChildren(...nodes: FakeElement[]): void {
    this.textNode = null;
    super.replaceChildren(...nodes);
  }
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
  get parentElement() {
    return this.parentNode;
  }
  get lastElementChild() {
    return this.children.at(-1) ?? null;
  }
  override get clientWidth() {
    return 640;
  }
  override get clientHeight() {
    return 300;
  }
  override get offsetWidth() {
    return 80;
  }
  override get offsetHeight() {
    return 24;
  }
}

class Doc extends FakeDocument {
  private frame = 0;
  private readonly queue = new Map<number, () => void>();
  private resized?: (entries: readonly { borderBoxSize: readonly ResizeObserverSize[] }[]) => void;

  constructor() {
    super();
    const doc = this;
    Object.defineProperty(this, "defaultView", {
      value: {
        getComputedStyle: () => ({ getPropertyValue: () => "" }),
        requestAnimationFrame: (cb: () => void) => {
          this.queue.set(++this.frame, cb);
          return this.frame;
        },
        cancelAnimationFrame: (id: number) => this.queue.delete(id),
        ResizeObserver: class {
          constructor(cb: Doc["resized"]) {
            doc.resized = cb;
          }
          observe() {}
          disconnect() {
            doc.resized = undefined;
          }
        },
      },
    });
  }

  override createElement(name: string) {
    return new Box(this, name);
  }
  override createElementNS(ns: string, name: string) {
    return new Box(this, name, ns);
  }

  flush() {
    const ready = [...this.queue.values()];
    this.queue.clear();
    for (const cb of ready) cb();
  }

  borderBox(inlineSize: number, blockSize: number) {
    this.resized!([{ borderBoxSize: [{ inlineSize, blockSize }] }]);
  }
}

const size = { width: 640, height: 300 };
const motion: LineOptions = {
  // The plot starts at x=48 and the domain has one unit per CSS pixel.
  data: {
    x: [0, 20, 40, 70, 480, 500, 520, 540, 560, 580],
    series: [{ name: "A", values: Array<number>(10).fill(5) }],
  },
  yDomain: [0, 10],
};
const multi: LineOptions = {
  data: {
    x: [0, 1, 2],
    series: [
      { name: "A", values: [2, 2, 2] },
      { name: "B", values: [5, 5, 5] },
      { name: "C", values: [8, 8, 8] },
    ],
  },
  yDomain: [0, 10],
};

async function mount(options: LineOptions, tooltipOptions?: TooltipOptions) {
  const doc = new Doc();
  const host = doc.createElement("div");
  doc.body.append(host);
  const chart = line(host as unknown as HTMLElement, options, {
    size,
    features: [tooltip(tooltipOptions)],
  });
  await chart.ready;
  const byClass = (name: string) =>
    host.find((node) => (node.getAttribute("class") ?? "").split(" ").includes(name)) as Box;
  const svg = byClass("axylo-svg");
  const move = (clientX: number, clientY = 140) => {
    svg.dispatch("pointermove", { clientX, clientY, pointerType: "mouse" });
    doc.flush();
  };
  const lookup = () =>
    lookupOf(internalsOf(chart)!.host) as LookupIndex & {
      describe(index: number): ColumnReading | null;
    };
  return { chart, doc, svg, move, lookup, byClass, tip: () => byClass("axylo-tooltip") };
}

const glide = "axylo-tooltip axylo-tip-glide";
const snap = "axylo-tooltip";

afterEach(() => vi.restoreAllMocks());

describe("Wave 1B tooltip", () => {
  it("uses the 98% surface and preserves the elevation and media rules", () => {
    const css = AXYLO_FEEL_READOUT_CSS;
    expect(css).not.toContain("backdrop-filter");
    expect(css).toContain("background:color-mix(in srgb,var(--axylo-tip-bg) 98%,transparent)");
    expect(css).toContain("border:1px solid #8884");
    expect(css).toContain("box-shadow:0 1px 2px #0002,0 8px 24px -6px #0003");
    expect(css).toContain(".axylo-pinned>.axylo-tooltip{box-shadow:inset");
    expect(css).toContain(".axylo-tip-glide{transition:transform 100ms cubic-bezier(.16,1,.3,1)}");
    expect(css).toMatch(
      /prefers-reduced-motion: reduce\)\{[^}]*\.axylo-tooltip[^}]*transition:none!important/,
    );
    expect(css).toMatch(
      /forced-colors: active\)\{[^}]*--axylo-readout-bg:Canvas!important;--axylo-readout-fg:CanvasText!important/,
    );
  });

  it("glides at 100 ms of rest and snaps on first show, rapid scrub, jumps, flips and pins", async () => {
    const { chart, move, svg, tip } = await mount(motion);
    const now = vi.spyOn(performance, "now");
    const at = (ms: number, x: number) => {
      now.mockReturnValue(ms);
      move(x);
      return tip().className;
    };
    try {
      expect(at(0, 48)).toBe(snap);
      expect(at(20, 68)).toBe(snap);
      expect(at(119, 88)).toBe(snap);
      expect(at(219, 108)).toBe(glide);
      expect(at(220, 118)).toBe(snap);
      expect(at(320, 540)).toBe(snap);
      expect(tip().style.transform).toBe("translate(552px,152px)");
      // The flip moves the box only 4px because it crosses the anchor from far away.
      expect(at(420, 640)).toBe(snap);
      expect(tip().style.transform).toBe("translate(548px,152px)");
      expect(at(520, 620)).toBe(glide);
      svg.dispatch("click", {});
      expect(tip().className).toBe(snap);
      expect(at(620, 600)).toBe(snap);
      expect(tip().style.transform).toBe("translate(528px,152px)");
    } finally {
      chart.destroy();
    }
  });

  it("snaps on resize, repaint and touch while spaced keyboard steps can glide", async () => {
    const { chart, doc, svg, move, tip } = await mount(motion);
    const now = vi.spyOn(performance, "now").mockReturnValue(0);
    try {
      chart.focus(0);
      doc.flush();
      expect(tip().className).toBe(snap);
      now.mockReturnValue(100);
      svg.dispatch("keydown", { type: "keydown", key: "ArrowRight" });
      doc.flush();
      expect(chart.readout()).toMatchObject({ index: 1, text: "A, 20: 5" });
      expect(tip().className).toBe(glide);

      chart.resize(640, 300);
      doc.flush();
      expect(tip().className).toBe(snap);
      now.mockReturnValue(200);
      move(88);
      expect(tip().className).toBe(snap);
      now.mockReturnValue(300);
      move(108);
      expect(tip().className).toBe(glide);

      chart.update(motion);
      doc.flush();
      expect(tip().className).toBe(snap);
      now.mockReturnValue(400);
      move(540);
      now.mockReturnValue(500);
      move(520);
      expect(tip().className).toBe(glide);
      now.mockReturnValue(600);
      svg.dispatch("pointerdown", {
        type: "pointerdown",
        pointerType: "touch",
        clientX: 500,
        clientY: 140,
      });
      expect(tip().className).toBe(snap);
    } finally {
      chart.destroy();
    }
  });

  it("keeps the anchor, rows and column dots while the active point changes 21 times", async () => {
    const { chart, lookup, move, tip, byClass } = await mount(multi);
    try {
      const describeColumn = vi.spyOn(lookup(), "describe");
      const dots = vi.spyOn(lineDriver, "hoverColumn");
      const hover = vi.fn();
      chart.on("hover", hover);
      // At rank 1, the three y values project to y=220, 142 and 64.
      move(338, 220);
      const anchor = tip().style.transform;
      const readHeader = vi.spyOn(tip().children[0]!, "textContent", "get");
      expect(tip().children.map((node) => node.textContent)).toEqual(["1", "A2", "B5", "C8"]);
      readHeader.mockClear();
      const last = ["A", "B", "C"];
      for (let i = 1; i <= 21; i++) {
        const s = i % 3;
        const y = 220 - 78 * s;
        move(338, y);
        expect(tip().style.transform).toBe(anchor);
        expect(hover.mock.lastCall?.[0]).toMatchObject({
          index: 3 * s + 1,
          point: { seriesIndex: s, x: 1 },
          reading: { text: `${last[s]}, 1: ${2 + 3 * s}` },
          px: 338,
          py: y,
          fx: 338,
          fy: y,
        });
      }
      expect(hover).toHaveBeenCalledTimes(22);
      expect(readHeader).not.toHaveBeenCalled();
      expect(describeColumn).toHaveBeenCalledTimes(1);
      expect(dots).toHaveBeenCalledTimes(1);
      expect(byClass("axylo-scrub-guide").getAttribute("x1")).toBe("338");
      expect(byClass("axylo-stage").getAttribute("data-axylo-emphasis")).toBe("");

      // Both masks hide one series. The changed membership must invalidate the rows and dots.
      setSeriesVisible(chart, 1, false);
      move(338, 64);
      expect(
        tip()
          .children.filter((node) => !node.hidden)
          .map((node) => node.textContent),
      ).toEqual(["1", "A2", "C8"]);
      setSeriesVisible(chart, 0, false);
      setSeriesVisible(chart, 1, true);
      move(338, 142);
      expect(
        tip()
          .children.filter((node) => !node.hidden)
          .map((node) => node.textContent),
      ).toEqual(["1", "B5", "C8"]);
      expect(describeColumn).toHaveBeenCalledTimes(1);
      expect(dots).toHaveBeenCalledTimes(3);
    } finally {
      chart.destroy();
    }
  });

  it("refreshes the same rank for a new render and plot geometry", async () => {
    const { chart, lookup, move, doc, tip, byClass } = await mount(multi);
    try {
      const before = vi.spyOn(lookup(), "describe");
      move(338, 220);
      chart.update({ ...multi, yFormat: (value) => `v${value}` });
      chart.resize(500, 300);
      doc.flush();
      const after = vi.spyOn(lookup(), "describe");
      // The resized plot has width 440, so rank 1 moves from x=338 to x=268.
      move(268, 220);
      expect(tip().children.map((row) => row.textContent)).toEqual(["1", "Av2", "Bv5", "Cv8"]);
      expect(byClass("axylo-scrub-guide").getAttribute("x1")).toBe("268");
      expect(before).toHaveBeenCalledTimes(1);
      expect(after).toHaveBeenCalledTimes(1);
    } finally {
      chart.destroy();
    }
  });

  it("uses the built-in point reading directly on a single-series line", async () => {
    const { chart, lookup, move, tip } = await mount(motion);
    try {
      const describeColumn = vi.spyOn(lookup(), "describe");
      move(48);
      expect(tip().textContent).toBe("A, 0: 5");
      expect(tip().children).toHaveLength(0);
      expect(describeColumn).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });

  it("rewrites the one Text child in place while a single-series reading changes", async () => {
    const { chart, move, tip } = await mount(motion);
    try {
      // The plot starts at x=48 with one unit per CSS pixel: 48, 68 and 88 are x = 0, 20 and 40.
      move(48);
      const text = tip().firstChild as unknown as TextNode;
      expect(text.nodeType).toBe(3);
      expect(text.data).toBe("A, 0: 5");
      move(68);
      expect(tip().firstChild).toBe(text);
      expect(text.data).toBe("A, 20: 5");
      move(88);
      expect(tip().firstChild).toBe(text);
      expect(tip().textContent).toBe("A, 40: 5");
    } finally {
      chart.destroy();
    }
  });

  it("keeps row Text children across columns and rebuilds cleanly between rows and plain text", async () => {
    const { chart, move, tip } = await mount(multi);
    try {
      const shown = () =>
        tip()
          .children.filter((node) => !node.hidden)
          .map((node) => node.textContent);
      // Ranks 0, 1 and 2 sit at x=48, 338 and 628.
      move(338, 220);
      expect(shown()).toEqual(["1", "A2", "B5", "C8"]);
      const head = tip().children[0]!;
      const headText = head.firstChild as unknown as TextNode;
      const cells = tip().children[1]!.children;
      const nameText = cells[1]!.firstChild;
      const valueText = cells[2]!.firstChild;
      expect(headText.nodeType).toBe(3);
      move(628, 220);
      expect(shown()).toEqual(["2", "A2", "B5", "C8"]);
      expect(tip().children[0]).toBe(head);
      expect(head.firstChild).toBe(headText);
      expect(headText.data).toBe("2");
      expect(cells[1]!.firstChild).toBe(nameText);
      expect(cells[2]!.firstChild).toBe(valueText);

      // One visible series leaves no column to list: the readout becomes that point's plain text.
      setSeriesVisible(chart, 1, false);
      setSeriesVisible(chart, 2, false);
      move(338, 220);
      expect(tip().children).toHaveLength(0);
      expect(tip().textContent).toBe("A, 1: 2");
      const plain = tip().firstChild as unknown as TextNode;
      expect(plain.nodeType).toBe(3);
      move(628, 220);
      expect(tip().firstChild).toBe(plain);
      expect(plain.data).toBe("A, 2: 2");

      // Back to rows: no stray text survives beside the row elements.
      setSeriesVisible(chart, 1, true);
      setSeriesVisible(chart, 2, true);
      move(338, 220);
      expect(shown()).toEqual(["1", "A2", "B5", "C8"]);
      expect(tip().children[0]).toBe(head);
      expect(tip().textContent).toBe("1A2B5C8");
    } finally {
      chart.destroy();
    }
  });

  it("marks the stage for coordinate readout only while the tooltip is bound", async () => {
    expect(AXYLO_FEEL_READOUT_CSS).toContain(
      "[data-axylo-coord] .axylo-line[data-axylo-dense]{pointer-events:none}",
    );
    // Sparse marks keep native hit-testing, so listeners a page puts on them still fire.
    expect(AXYLO_FEEL_READOUT_CSS.match(/pointer-events/g)).toHaveLength(1);
    const { chart, byClass } = await mount(motion);
    const stage = byClass("axylo-stage");
    expect(stage.getAttribute("data-axylo-coord")).toBe("");
    chart.destroy();
    expect(stage.getAttribute("data-axylo-coord")).toBeNull();
  });

  it("keeps nearest-mode emphasis and the active reading in step", async () => {
    const { chart, lookup, move, tip, byClass } = await mount(multi, { mode: "nearest" });
    try {
      const describeColumn = vi.spyOn(lookup(), "describe");
      const hover = vi.fn();
      chart.on("hover", hover);
      move(338, 220);
      expect(tip().textContent).toBe("A, 1: 2");
      expect(byClass("axylo-stage").getAttribute("data-axylo-emphasis")).toBe("0");
      move(338, 64);
      expect(tip().textContent).toBe("C, 1: 8");
      expect(byClass("axylo-stage").getAttribute("data-axylo-emphasis")).toBe("2");
      expect(hover.mock.lastCall?.[0]).toMatchObject({ index: 7, fx: 338, fy: 64 });
      expect(describeColumn).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });

  it("uses observed border-box sizes without a synchronous measure", async () => {
    const { chart, doc, move, tip } = await mount(motion);
    try {
      move(588);
      const w = vi.spyOn(tip(), "offsetWidth", "get");
      const h = vi.spyOn(tip(), "offsetHeight", "get");
      const clock = vi.spyOn(performance, "now");
      doc.borderBox(80.49, 24.49);
      expect(clock).not.toHaveBeenCalled();
      expect(tip().style.transform).toBe("translate(496px,152px)");
      doc.borderBox(100, 24);
      expect(tip().style.transform).toBe("translate(476px,152px)");
      expect(tip().className).toBe(snap);
      expect(w).not.toHaveBeenCalled();
      expect(h).not.toHaveBeenCalled();
    } finally {
      chart.destroy();
    }
  });

  it("shares the negative link probe across 24 setups and rechecks sheet changes", async () => {
    class Sheet {
      replaceSync(_text: string) {}
    }
    const root = {
      documentElement: {},
      styleSheets: [] as Sheet[],
      adoptedStyleSheets: [] as Sheet[],
      defaultView: {
        CSSStyleSheet: Sheet,
        getComputedStyle: vi.fn(() => ({
          getPropertyValue: () => (root.styleSheets.length ? "1" : ""),
        })),
      },
      createElement: vi.fn(),
    };
    const document = root as unknown as Document;
    const plugin = tooltip();
    const ready = Promise.resolve();
    for (let i = 0; i < 24; i++) {
      const cleanup = plugin.setup({
        chart: { ready },
        options: () => ({}),
        element: { ownerDocument: document } as HTMLElement,
      });
      expect(root.adoptedStyleSheets).toHaveLength(1);
      root.adoptedStyleSheets.pop();
      if (typeof cleanup === "function") cleanup();
    }
    await ready;
    expect(root.defaultView.getComputedStyle).toHaveBeenCalledTimes(1);

    expect(adoptFeelCss(document, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    root.styleSheets.push(new Sheet());
    expect(adoptFeelCss(document, AXYLO_FEEL_CHROME_CSS)).toBe(false);
    expect(root.adoptedStyleSheets).toHaveLength(1);
    root.styleSheets.pop();
    expect(adoptFeelCss(document, AXYLO_FEEL_CHROME_CSS)).toBe(true);
    expect(root.adoptedStyleSheets).toHaveLength(2);
    expect(root.createElement).not.toHaveBeenCalled();
  });

  it("caches the positive link probe and rechecks it when the sheet count changes", () => {
    class Sheet {
      replaceSync(_text: string) {}
    }
    const root = {
      documentElement: {},
      styleSheets: [new Sheet()] as Sheet[],
      adoptedStyleSheets: [] as Sheet[],
      defaultView: {
        CSSStyleSheet: Sheet,
        getComputedStyle: vi.fn(() => ({
          getPropertyValue: () => (root.styleSheets.length === 1 ? " 1 " : ""),
        })),
      },
    };
    const document = root as unknown as Document;
    for (let i = 0; i < 24; i++) expect(adoptFeelCss(document, AXYLO_FEEL_READOUT_CSS)).toBe(false);
    expect(root.defaultView.getComputedStyle).toHaveBeenCalledTimes(1);
    expect(root.adoptedStyleSheets).toHaveLength(0);
    // A second linked sheet expires the positive probe; here the marker is gone, so ours is adopted once.
    root.styleSheets.push(new Sheet());
    expect(adoptFeelCss(document, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(adoptFeelCss(document, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(root.defaultView.getComputedStyle).toHaveBeenCalledTimes(2);
    expect(root.adoptedStyleSheets).toHaveLength(1);
  });

  it("adopts feature CSS when the linked stylesheet has the base-only marker", () => {
    class Sheet {
      text = "";
      replaceSync(text: string) {
        this.text = text;
      }
    }
    const root = {
      documentElement: {},
      styleSheets: [new Sheet()],
      adoptedStyleSheets: [] as Sheet[],
      defaultView: {
        CSSStyleSheet: Sheet,
        getComputedStyle: () => ({ getPropertyValue: () => "2" }),
      },
    };
    expect(adoptFeelCss(root as unknown as Document, AXYLO_FEEL_READOUT_CSS)).toBe(true);
    expect(root.adoptedStyleSheets.map((sheet) => sheet.text)).toEqual([AXYLO_FEEL_READOUT_CSS]);
  });

  it("writes the tip class, guide span and dot paints only when they change", async () => {
    const { chart, move, tip, byClass } = await mount(multi);
    try {
      move(338, 220);
      const el = tip();
      const guide = byClass("axylo-scrub-guide");
      const scrub = byClass("axylo-scrub");
      const circles = (scrub.children as Box[]).slice(1);
      expect(circles).toHaveLength(6);
      const tipWrites = vi.spyOn(el, "setAttribute");
      const guideWrites = vi.spyOn(guide, "setAttribute");
      const scrubWrites = vi.spyOn(scrub, "setAttribute");
      const paintWrites = circles.map((c) => vi.spyOn(c, "setAttribute"));
      const xs = new Set<string | null>();
      for (let i = 0; i < 12; i++) {
        move([48, 338, 628][i % 3]!, 142);
        xs.add(guide.getAttribute("x1"));
      }
      expect(xs.size).toBe(3);
      expect(el.className).toBe(snap);
      expect(tipWrites.mock.calls.filter(([name]) => name === "class")).toEqual([]);
      expect(guideWrites.mock.calls.filter(([name]) => name === "y1" || name === "y2")).toEqual([]);
      expect(scrubWrites.mock.calls.filter(([name]) => name === "display")).toEqual([]);
      for (const spy of paintWrites)
        expect(spy.mock.calls.filter(([name]) => name === "fill" || name === "stroke")).toEqual([]);
    } finally {
      chart.destroy();
    }
  });
});

// A finger covers the contact point and the hand spreads below it, so a readout placed below-right of a touch
// (the mouse placement) is hidden exactly while the user scrubs. Fixture: an 80 x 24 tip in a 640 x 300 stage.
describe("W12 touch readout clears the finger", () => {
  const box = (transform: string) => {
    const [x, y] = transform.match(/-?[\d.]+/g)!.map(Number);
    return { left: x!, top: y!, right: x! + 80, bottom: y! + 24 };
  };
  const touch = (svg: Box, type: string, clientX: number, clientY: number) =>
    svg.dispatch(type, { type, pointerType: "touch", clientX, clientY });

  it("puts the touch readout 32 px above the contact, and the mouse one below-right", async () => {
    const { chart, doc, svg, move, tip } = await mount(motion);
    try {
      move(300, 140);
      // Mouse: 12 px right of and below the pointer, as before.
      expect(tip().style.transform).toBe("translate(312px,152px)");
      touch(svg, "pointerdown", 500, 140);
      doc.flush();
      // Beside as before: 500 + 12. Above: 140 - 24 - 32.
      expect(tip().style.transform).toBe("translate(512px,84px)");
      expect(box(tip().style.transform).bottom).toBeLessThanOrEqual(140 - 32);
      // A horizontal scrub keeps it above the finger.
      touch(svg, "pointermove", 300, 140);
      doc.flush();
      expect(tip().style.transform).toBe("translate(312px,84px)");
      // The mouse returns: the readout returns below-right of the pointer.
      move(300, 140);
      expect(tip().style.transform).toBe("translate(312px,152px)");
    } finally {
      chart.destroy();
    }
  });

  it("drops below the finger only when the top edge leaves no room, and stays inside the stage", async () => {
    const { chart, doc, svg, tip } = await mount(motion);
    try {
      touch(svg, "pointerdown", 60, 20);
      doc.flush();
      // 20 - 24 - 32 < 0, so it goes 32 px below: 20 + 32.
      expect(tip().style.transform).toBe("translate(72px,52px)");
      // At the right edge it flips left of the contact as before: 630 - 80 - 12.
      touch(svg, "pointermove", 630, 20);
      doc.flush();
      expect(tip().style.transform).toBe("translate(538px,52px)");
      expect(box(tip().style.transform).right).toBeLessThanOrEqual(640);
    } finally {
      chart.destroy();
    }
  });

  it("for any contact with room above, the lifted box ends 32 px above it and stays in the span", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 400 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 2000 }),
        (size, extra, at0) => {
          const span = size + extra;
          const at = at0 % (span + 1);
          const y = beside(at, size, span, true);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(Math.max(0, span - size));
          if (at - size - 32 >= 0) expect(y + size).toBeLessThanOrEqual(at - 32);
          else if (at + 32 + size <= span) expect(y).toBeGreaterThanOrEqual(at + 32);
          // Without lift the mouse placement is unchanged: 12 px after, else 12 px before.
          const m = beside(at, size, span);
          if (at + 12 + size <= span) expect(m).toBe(at + 12);
        },
      ),
    );
  });
});
