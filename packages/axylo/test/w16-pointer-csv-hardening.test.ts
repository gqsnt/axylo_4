// Round 5 DX/SRE: secondary-button and context-menu gestures on zoom() and brush(), and CSV cells a
// spreadsheet would run as formulas. Expected values come from the pointer model (a pan of dx px over a
// plot W px wide shifts the domain by dx / W of its span) and from RFC 4180 plus the OWASP CSV-injection rule.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { line } from "../src/charts/line.js";
import { bar } from "../src/charts/bar.js";
import { zoom } from "../src/features/zoom.js";
import { brush, type BrushRange } from "../src/features/brush.js";
import { mount } from "../src/shell/index.js";
import type { ChartDriver } from "../src/shell/contracts.js";
import { internalsOf } from "../src/shell/runtime.js";
import { toCsv } from "../src/export.js";

class FakeEl {
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  textContent: string | null = "";
  style: Record<string, string> = {};
  id = "";
  type = "";
  hidden = false;
  disabled = false;
  tabIndex = -1;
  isConnected = true;
  localName: string;
  removedCount = 0;
  clientWidth: number;
  clientHeight: number;
  constructor(
    readonly tagName: string,
    readonly ownerDocument: FakeDoc,
    w = 640,
    h = 320,
  ) {
    this.localName = tagName.toLowerCase();
    this.clientWidth = w;
    this.clientHeight = h;
  }
  get className(): string {
    return this.attrs.get("class") ?? "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get parentElement(): FakeEl | null {
    return this.parentNode;
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  hasAttribute(k: string): boolean {
    return this.attrs.has(k);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  append(...nodes: FakeEl[]): void {
    for (const n of nodes) {
      if (n.parentNode) n.remove();
      n.parentNode = this;
      this.children.push(n);
    }
  }
  appendChild(n: FakeEl): FakeEl {
    this.append(n);
    return n;
  }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i < 0) this.children.push(n);
    else this.children.splice(i, 0, n);
    return n;
  }
  replaceChildren(...nodes: FakeEl[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.append(...nodes);
  }
  remove(): void {
    if (this.parentNode) {
      this.removedCount++;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
  }
  getBoundingClientRect() {
    return {
      left: 0,
      top: 0,
      width: this.clientWidth,
      height: this.clientHeight,
      right: this.clientWidth,
      bottom: this.clientHeight,
    };
  }
  addEventListener(t: string, l: (e: unknown) => void): void {
    let s = this.listeners.get(t);
    if (!s) this.listeners.set(t, (s = new Set()));
    s.add(l);
  }
  removeEventListener(t: string, l: (e: unknown) => void): void {
    this.listeners.get(t)?.delete(l);
  }
  dispatch(t: string, ev: Record<string, unknown> = {}): void {
    const e = { type: t, preventDefault() {}, ...ev };
    for (const l of [...(this.listeners.get(t) ?? [])]) {
      if (typeof l === "function") l(e);
      else (l as { handleEvent(x: unknown): void }).handleEvent(e);
    }
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  queryAll(pred: (el: FakeEl) => boolean, out: FakeEl[] = []): FakeEl[] {
    for (const c of this.children) {
      if (pred(c)) out.push(c);
      c.queryAll(pred, out);
    }
    return out;
  }
}

class FakeDoc {
  documentElement: FakeEl;
  activeElement: FakeEl | null = null;
  roCount = 0;
  observed = new Set<FakeEl>();
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeEl("html", this);
    const doc = this;
    this.defaultView = {
      devicePixelRatio: 1,
      getComputedStyle: () => ({
        getPropertyValue: (n: string) => (n === "--axylo-stylesheet" ? "1" : ""),
      }),
      matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
      ResizeObserver: class {
        constructor(_cb: unknown) {
          doc.roCount++;
        }
        observe(t: FakeEl) {
          doc.observed.add(t);
        }
        unobserve(t: FakeEl) {
          doc.observed.delete(t);
        }
        disconnect() {
          doc.roCount--;
        }
      },
      MutationObserver: class {
        observe() {}
        disconnect() {}
      },
    };
  }
  createElement(tag: string, w = 640, h = 320): FakeEl {
    return new FakeEl(tag, this, w, h);
  }
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(tag, this);
  }
}

const el = (doc: FakeDoc, w = 640, h = 320) =>
  doc.createElement("div", w, h) as unknown as HTMLElement;

const SIZE = { size: { width: 640, height: 320 } };
const data = { x: [0, 10, 20, 30, 40], series: [{ name: "A", values: [1, 3, 2, 5, 4] }] };
const svgOf = (chart: object) => internalsOf(chart as never)!.svg as unknown as FakeEl;
// A pan keeps the data under the pointer, so its unit is the plot's width, read from the chart's geometry.
const plotOf = (chart: object) =>
  (
    internalsOf(chart as never)!.host as {
      geometry?: () => { plot: { left: number; width: number } } | null;
    }
  ).geometry!()!.plot;
// The fake stage sits at the page origin, so clientX is an x in the chart's own pixels.
const at = (clientX: number, more: Record<string, unknown> = {}) => ({
  pointerId: 1,
  clientX,
  clientY: 100,
  ...more,
});

describe("zoom(): only a primary press pans", () => {
  it("a primary drag pans by the dragged share of the domain", async () => {
    const c = line(el(new FakeDoc()), { data }, { ...SIZE, features: [zoom()] });
    await c.ready;
    c.zoom.setDomain([10, 30]);
    const svg = svgOf(c);
    const { left, width } = plotOf(c);
    svg.dispatch("pointerdown", at(left + width, { button: 0 }));
    // Half the plot width to the left is half of the 20-unit span, towards higher x.
    svg.dispatch("pointermove", at(left + width / 2, { buttons: 1 }));
    svg.dispatch("pointerup", at(left + width / 2));
    const [from, to] = c.zoom.domain()!;
    expect(from).toBeCloseTo(20, 9);
    expect(to).toBeCloseTo(40, 9);
    c.destroy();
  });

  it("a secondary or middle press starts no pan, so the pointer cannot drag the view after the menu took the release", async () => {
    for (const button of [1, 2]) {
      const c = line(el(new FakeDoc()), { data }, { ...SIZE, features: [zoom()] });
      await c.ready;
      c.zoom.setDomain([10, 30]);
      const svg = svgOf(c);
      svg.dispatch("pointerdown", at(400, { button }));
      // No pointerup: the context menu received it. The pointer then only hovers.
      svg.dispatch("pointermove", at(80, { buttons: 0 }));
      svg.dispatch("pointermove", at(20, { buttons: 0 }));
      expect(c.zoom.domain(), `button ${button}`).toEqual([10, 30]);
      c.destroy();
    }
  });

  it("a context menu opened during a primary press ends the pan (Ctrl+click on macOS)", async () => {
    const c = line(el(new FakeDoc()), { data }, { ...SIZE, features: [zoom()] });
    await c.ready;
    c.zoom.setDomain([10, 30]);
    const svg = svgOf(c);
    svg.dispatch("pointerdown", at(400, { button: 0, ctrlKey: true }));
    svg.dispatch("contextmenu", at(400, { button: 0, ctrlKey: true }));
    svg.dispatch("pointermove", at(80, { buttons: 0 }));
    expect(c.zoom.domain()).toEqual([10, 30]);
    // The next real drag starts clean: a quarter of the plot is a quarter of the span.
    const { left, width } = plotOf(c);
    svg.dispatch("pointerdown", at(left + width, { button: 0 }));
    svg.dispatch("pointermove", at(left + width * 0.75, { buttons: 1 }));
    svg.dispatch("pointerup", at(left + width * 0.75));
    const [from, to] = c.zoom.domain()!;
    expect(from).toBeCloseTo(15, 9);
    expect(to).toBeCloseTo(35, 9);
    c.destroy();
  });
});

describe("zoom(): the starting domain of a chart without geometry", () => {
  // A driver that reports no plot geometry, so zoom reads the x extent from the options themselves.
  interface Clouds {
    series: { x: number[] }[];
    xDomain?: readonly [number, number];
  }
  const cloudDriver: ChartDriver<Clouds, Clouds, number> = {
    kind: "clouds",
    prepare: (o) => ({ ok: true, state: o, dirty: 1 }),
    measureAndRender: () => {},
    summary: () => "",
    readPoint: () => null,
    navigate: (_s, i) => i,
    table: (_s, page, size) => ({ columns: [], rows: [], page, pageSize: size, total: 0 }),
  };

  it("is the union of every series' x extent; a single-x or empty series adds nothing", async () => {
    const series = [{ x: [5, 0, 10] }, { x: [7] }, { x: [] }, { x: [40, Number.NaN, 5] }];
    const c = mount(el(new FakeDoc()), cloudDriver, {
      options: { series },
      ...SIZE,
      features: [zoom()],
    });
    await c.ready;
    // One step in keeps the midpoint of [0, 40] and divides the half-span 20 by the default factor 1.2.
    svgOf(c).dispatch("keydown", { key: "+" });
    const [from, to] = c.zoom.domain()!;
    expect(from).toBeCloseTo(20 - 20 / 1.2, 9);
    expect(to).toBeCloseTo(20 + 20 / 1.2, 9);
    c.destroy();
  });
});

describe("brush(): only a primary press selects", () => {
  const mounted = async () => {
    const changes: (BrushRange | null)[] = [];
    const c = line(
      el(new FakeDoc()),
      { data },
      { ...SIZE, features: [brush({ onChange: (r) => changes.push(r) })] },
    );
    await c.ready;
    return { c, svg: svgOf(c), changes };
  };
  const brushRect = (svg: FakeEl) =>
    svg.queryAll((n) => n.getAttribute("class") === "axylo-brush")[0];

  it("a primary drag still selects", async () => {
    const { c, svg, changes } = await mounted();
    svg.dispatch("pointerdown", at(200, { button: 0 }));
    svg.dispatch("pointermove", at(400, { buttons: 1 }));
    svg.dispatch("pointerup", at(400));
    expect(changes.length).toBe(1);
    const x = c.brush.range()!.x!;
    expect(x[0]).toBeLessThan(x[1]);
    c.destroy();
  });

  it("a secondary press neither selects nor leaves a preview following the pointer", async () => {
    const { c, svg, changes } = await mounted();
    svg.dispatch("pointerdown", at(200, { button: 2 }));
    svg.dispatch("pointermove", at(400, { buttons: 0 }));
    expect(brushRect(svg)?.getAttribute("display") ?? "none").toBe("none");
    // The click that dismisses the menu must not commit what the hover "dragged".
    svg.dispatch("pointerup", at(400));
    expect(c.brush.range()).toBeNull();
    expect(changes).toEqual([]);
    c.destroy();
  });

  it("right-clicking a brushed chart keeps the selection", async () => {
    const { c, svg, changes } = await mounted();
    c.brush.setRange({ x: [10, 20] });
    expect(changes).toEqual([{ x: [10, 20] }]);
    // Where the platform delivers the release (Windows), it is a zero-length drag.
    svg.dispatch("pointerdown", at(300, { button: 2 }));
    svg.dispatch("pointerup", at(300, { button: 2 }));
    expect(c.brush.range()).toEqual({ x: [10, 20] });
    expect(changes.length).toBe(1);
    c.destroy();
  });

  it("a context menu opened mid-drag drops the preview and keeps the earlier selection", async () => {
    const { c, svg, changes } = await mounted();
    c.brush.setRange({ x: [10, 20] });
    const shown = {
      x: brushRect(svg)!.getAttribute("x"),
      width: brushRect(svg)!.getAttribute("width"),
    };
    svg.dispatch("pointerdown", at(100, { button: 0, ctrlKey: true }));
    svg.dispatch("pointermove", at(500, { buttons: 1 }));
    svg.dispatch("contextmenu", at(500, { button: 0, ctrlKey: true }));
    svg.dispatch("pointermove", at(600, { buttons: 0 }));
    svg.dispatch("pointerup", at(600));
    expect(c.brush.range()).toEqual({ x: [10, 20] });
    expect(changes.length).toBe(1);
    // The shaded band is back on the selection, not on the abandoned drag.
    expect({
      x: brushRect(svg)!.getAttribute("x"),
      width: brushRect(svg)!.getAttribute("width"),
    }).toEqual(shown);
    expect(brushRect(svg)!.getAttribute("display")).toBeNull();
    c.destroy();
  });
});

// A custom driver that only honours the frozen table contract: cells reach the file exactly as given.
interface Rows {
  columns: string[];
  cells: string[][];
}
const tableDriver: ChartDriver<Rows, Rows, string> = {
  kind: "custom",
  prepare: (o) => ({ ok: true, state: o, dirty: 1 }),
  measureAndRender: () => {},
  summary: () => "",
  readPoint: (s, i) =>
    i >= 0 && i < s.cells.length
      ? { index: i, point: s.cells[i]![0]!, text: s.cells[i]![0]! }
      : null,
  navigate: (_s, i) => i,
  table: (s, page, size) => ({
    columns: s.columns,
    rows: s.cells.slice(page * size, (page + 1) * size),
    page,
    pageSize: size,
    total: s.cells.length,
  }),
};

/** RFC 4180 reader: quoted fields may hold commas, CRLF and doubled quotes. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r" && text[i + 1] === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
    } else field += ch;
  }
  return rows;
}
const csvOf = (columns: string[], cells: string[][], options?: Parameters<typeof toCsv>[1]) => {
  const chart = mount(el(new FakeDoc()), tableDriver, { options: { columns, cells }, ...SIZE });
  try {
    return toCsv(chart, options);
  } finally {
    chart.destroy();
  }
};
const TRIGGER = /^[=+\-@\t\r]/;

describe("axylo/export toCsv: formula cells", () => {
  it("writes a cell a spreadsheet would evaluate as text, and leaves numbers alone", () => {
    const csv = csvOf(
      ["=name", "note"],
      [
        ['=HYPERLINK("http://evil.example","x")', "ok"],
        ["+1+cmd|' /C calc'!A0", "@SUM(A1:A9)"],
        ["-2+3", "\t=1+1"],
        ["-5.25", "+3"],
        ["-1e-7", "a=b"],
        ["-", "—"],
      ],
    );
    expect(csv.split("\r\n")).toEqual([
      "'=name,note",
      `"'=HYPERLINK(""http://evil.example"",""x"")",ok`,
      "'+1+cmd|' /C calc'!A0,'@SUM(A1:A9)",
      "'-2+3,'\t=1+1",
      "-5.25,+3",
      "-1e-7,a=b",
      "'-,—",
      "",
    ]);
  });

  it("formulas: 'keep' writes every cell verbatim", () => {
    expect(csvOf(["name"], [["=1+1"], ["-Europe"], ["@x"]], { formulas: "keep" })).toBe(
      "name\r\n=1+1\r\n-Europe\r\n@x\r\n",
    );
  });

  it("a built-in chart's category labels are neutralised while its negative values stay numeric", () => {
    const c = bar(
      el(new FakeDoc()),
      {
        data: {
          categories: ["=SUM(A1:A9)", "-Europe", "Q3"],
          series: [{ name: "@rev", values: [-3, 4.5, -0.25] }],
        },
      },
      SIZE,
    );
    expect(toCsv(c)).toBe("Category,'@rev\r\n'=SUM(A1:A9),-3\r\n'-Europe,4.5\r\nQ3,-0.25\r\n");
    c.destroy();
  });

  it("for any cells: the file parses back to the same grid, and no text cell opens with a formula trigger", () => {
    const nasty = fc.oneof(
      fc.string({ maxLength: 12 }),
      fc.constantFrom(
        "=",
        "+",
        "-",
        "@",
        "\t",
        "\r",
        '"',
        ",",
        "\r\n",
        "\n",
        "'",
        "=1+1",
        "-1",
        "+1e3",
        "é",
        "\u{1F4C8}",
        "﻿",
      ),
      fc.double({ noNaN: true, noDefaultInfinity: true }).map(String),
    );
    const cellArb = fc.array(nasty, { minLength: 1, maxLength: 3 }).map((parts) => parts.join(""));
    fc.assert(
      fc.property(
        fc.array(fc.tuple(cellArb, cellArb), { minLength: 1, maxLength: 20 }),
        (cells) => {
          const grid = [["a", "b"], ...cells.map((r) => [...r])];
          const escaped = parseCsv(csvOf(grid[0]!, grid.slice(1)));
          expect(escaped.length).toBe(grid.length);
          escaped.forEach((row, r) =>
            row.forEach((got, c) => {
              const given = grid[r]![c]!;
              const number = Number.isFinite(Number(given));
              expect(got).toBe(TRIGGER.test(given) && !number ? "'" + given : given);
              if (!number) expect(TRIGGER.test(got)).toBe(false);
            }),
          );
          // Verbatim mode is a lossless round trip.
          expect(parseCsv(csvOf(grid[0]!, grid.slice(1), { formulas: "keep" }))).toEqual(grid);
        },
      ),
      { numRuns: 100 },
    );
  });
});
