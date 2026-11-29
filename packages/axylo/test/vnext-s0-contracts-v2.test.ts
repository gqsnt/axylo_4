import { describe, expect, it } from "vitest";
import { encodeLinePath, createAlignedLookup, type Plot } from "../src/charts/cartesian-core";
import { lineDriver, line } from "../src/charts/line";
import { areaDriver } from "../src/charts/area";
import { barDriver } from "../src/charts/bar";
import { mount } from "../src/shell/index";
import { internalsOf } from "../src/shell/runtime";
import { servicesFor } from "../src/shell/services";
import type { DiagnosticSink, ShellHost } from "../src/shell/contracts";

class FakeEl {
  localName: string;
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  textContent: string | null = "";
  style: Record<string, string> = {};
  isConnected = true;
  clientWidthReads = 0;
  private _w = 400;
  private _h = 240;
  listeners = new Map<string, Set<(e: unknown) => void>>();
  constructor(public ownerDocument: FakeDoc, tag: string) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
  }
  get clientWidth(): number { this.clientWidthReads++; return this._w; }
  set clientWidth(v: number) { this._w = v; }
  get clientHeight(): number { return this._h; }
  set clientHeight(v: number) { this._h = v; }
  get className(): string { return this.attrs.get("class") ?? ""; }
  set className(v: string) { this.attrs.set("class", v); }
  get id(): string { return this.attrs.get("id") ?? ""; }
  set id(v: string) { this.attrs.set("id", v); }
  get lastElementChild(): FakeEl | null { return this.children[this.children.length - 1] ?? null; }
  get parentElement(): FakeEl | null { return this.parentNode; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  append(...nodes: FakeEl[]): void { for (const n of nodes) this.insertBefore(n, null); }
  appendChild(n: FakeEl): FakeEl { return this.insertBefore(n, null); }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i >= 0) this.children.splice(i, 0, n);
    else this.children.push(n);
    return n;
  }
  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let s = this.listeners.get(type);
    if (!s) this.listeners.set(type, (s = new Set()));
    s.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  focus(): void {}
}

class FakeDoc {
  documentElement: FakeEl;
  defaultView: Record<string, unknown>;
  resizeObservers = 0;
  constructor(dpr = 1) {
    this.documentElement = new FakeEl(this, "html");
    this.documentElement.attrs.set("lang", "en");
    const doc = this;
    this.defaultView = {
      devicePixelRatio: dpr,
      getComputedStyle: () => ({ getPropertyValue: () => "1" }),
      ResizeObserver: class {
        constructor() { doc.resizeObservers++; }
        observe() {}
        unobserve() {}
        disconnect() { doc.resizeObservers--; }
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
    };
  }
  createElement(tag: string): FakeEl { return new FakeEl(this, tag); }
  createElementNS(_ns: string, tag: string): FakeEl { return new FakeEl(this, tag); }
}

const sink: DiagnosticSink = { report() {} };

describe("S0 contracts v2 & core hygiene", () => {
  it("encodeLinePath buckets honestly at DPR 2 vs DPR 1 (Spec F5)", () => {
    // 4000 points across a 100 CSS px plot: DPR 1 has ~100 columns, DPR 2 has ~200 device columns.
    const n = 4000;
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      x[i] = i;
      y[i] = i % 2 === 0 ? 10 : -10;
    }
    // Inject two distinct spikes in the two physical halves of CSS pixel column 50 (x = 2005 and x = 2025).
    y[2005] = 500;
    y[2025] = 450;
    const plot: Plot = { left: 0, top: 0, width: 100, height: 100 };
    const d1 = encodeLinePath(x, y, null, n, 0, n - 1, -20, 520, plot, undefined, 0, 1);
    const d2 = encodeLinePath(x, y, null, n, 0, n - 1, -20, 520, plot, undefined, 0, 2);
    const segs1 = (d1.match(/[ML]/g) ?? []).length;
    const segs2 = (d2.match(/[ML]/g) ?? []).length;
    expect(segs2).toBeGreaterThan(segs1 * 1.6);
  });

  it("createAlignedLookup supports mode='x' returning horizontal distance (fixes hover-100k)", () => {
    const x = new Float64Array([0, 10, 20, 30]);
    const y = new Float64Array([0, 100, 0, 100]);
    const plot: Plot = { left: 0, top: 0, width: 300, height: 200 };
    const lookup = createAlignedLookup(x, [y], null, 4, [0, 30], [0, 100], plot);
    // Pointer at x=100 (exact x=10), y=180 (far vertically from y=100 at top=0).
    const nearest = lookup.hit(100, 180, "nearest")!;
    const xMode = lookup.hit(100, 180, "x")!;
    expect(nearest.index).toBe(1);
    expect(nearest.distance).toBeGreaterThan(150);
    expect(xMode.index).toBe(1);
    expect(xMode.distance).toBeLessThan(1);
  });

  it("line, area, and bar share compatible keyOf/resolveKey across different index layouts", () => {
    const x = [10, 20, 30, 40];
    const lp = lineDriver.prepare({ data: { x, series: [{ values: [1, 2, 3, 4] }, { values: [5, 6, 7, 8] }] } }, sink);
    const ap = areaDriver.prepare({ data: { x, series: [{ values: [1, 2, 3, 4] }, { values: [5, 6, 7, 8] }] } }, sink);
    const bp = barDriver.prepare({ data: { x, series: [{ values: [1, 2, 3, 4] }, { values: [5, 6, 7, 8] }] } }, sink);
    expect(lp.ok && ap.ok && bp.ok).toBe(true);
    if (!lp.ok || !ap.ok || !bp.ok) return;
    // Focus series 1, rank 2 (x = 30) on line: index = 1 * 4 + 2 = 6.
    const key = lineDriver.keyOf!(lp.state, 6);
    expect(key).toBe(30);
    // Resolve on area (row-major: rank * seriesCount + series = 2 * 2 + 1 = 5):
    const areaIdx = areaDriver.resolveKey!(ap.state, key!, 1);
    expect(areaDriver.readPoint(ap.state, areaIdx)!.point.x).toBe(30);
    expect(areaDriver.readPoint(ap.state, areaIdx)!.point.seriesIndex).toBe(1);
    // Resolve on bar:
    const barIdx = barDriver.resolveKey!(bp.state, key!, 1);
    expect(barDriver.readPoint(bp.state, barIdx)!.point.x).toBe(30);
    expect(barDriver.readPoint(bp.state, barIdx)!.point.seriesIndex).toBe(1);
  });

  it("preserves .axylo-overlay across redraws, paints focus ring, skips clientWidth on data update, and supports fixed size", async () => {
    const doc = new FakeDoc(2);
    const container = doc.createElement("div");
    let capturedHost!: ShellHost<unknown, unknown, unknown>;
    const chart = line(
      container as unknown as HTMLElement,
      { data: { x: [0, 1, 2, 3], series: [{ values: [10, 20, 15, 25] }] } },
      {
        size: { width: 400, height: 240 },
        features: [{
          id: "probe",
          setup(h) {
            capturedHost = h as ShellHost<unknown, unknown, unknown>;
          },
        }],
      },
    );
    await chart.ready;
    // Fixed size skips ResizeObserver completely.
    expect(doc.resizeObservers).toBe(0);
    expect(servicesFor(doc as unknown as Document).counts().size).toBe(0);
    // Mount an overlay node and verify it survives a full data update and stays last child of svg.
    const overlay = capturedHost.overlay!();
    const mark = doc.createElementNS("http://www.w3.org/2000/svg", "line");
    mark.setAttribute("class", "test-marker");
    overlay.append(mark as unknown as SVGElement);

    const readsBefore = container.clientWidthReads;
    chart.update({ data: { x: [0, 1, 2, 3], series: [{ values: [12, 22, 18, 28] }] } });
    await new Promise((r) => setTimeout(r, 25));
    // Data-only update skipped clientWidth read.
    expect(container.clientWidthReads).toBe(readsBefore);
    const svg = internalsOf(chart)!.svg as unknown as FakeEl;
    expect(svg.lastElementChild).toBe(overlay as unknown as FakeEl);
    expect((overlay as unknown as FakeEl).children.some((c) => c.getAttribute("class") === "test-marker")).toBe(true);

    // Focusing index 1 paints a transient focus ring inside overlay.
    chart.focus(1);
    await new Promise((r) => setTimeout(r, 25));
    expect((overlay as unknown as FakeEl).children.some((c) => c.getAttribute("data-axylo-transient") === "1")).toBe(true);

    // viewFast updates xDomain in place without full prepare.
    expect(capturedHost.viewFast!([0.5, 2.5])).toBe(true);
    expect(capturedHost.geometry!()!.xDomain).toEqual([0.5, 2.5]);
    chart.destroy();
  });

  it("supports focusable: false (0 tab stops) for compact/sparkline mounts", async () => {
    const doc = new FakeDoc(1);
    const container = doc.createElement("div");
    const chart = mount(container as unknown as HTMLElement, lineDriver, {
      options: { data: { x: [0, 1], series: [{ values: [1, 2] }] } },
      size: { width: 120, height: 32 },
      focusable: false,
    });
    await chart.ready;
    const svg = internalsOf(chart)!.svg as unknown as FakeEl;
    expect(svg.getAttribute("tabindex")).toBeNull();
    expect(svg.getAttribute("role")).toBe("img");
    chart.destroy();
  });
});
