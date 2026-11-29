// Stage-1 Lane S1-W tests: W1 (Keyed Sync & Crossfilter), W2 (compact / sparkline), W3 (RegularX).
import { describe, expect, it } from "vitest";
import { createSyncGroup, syncCharts, type SyncKey } from "../src/sync";
import { compact, sparkline } from "../src/charts/compact";
import { SERIES_PAINT } from "../src/charts/basic-core";
import { isRegularX, regularX, type RegularX } from "../src/features/regular-x";
import {
  createAlignedLookup,
  encodeLinePath,
  resolveNumericX,
  scanExtent,
  xOrder,
  type Extent,
  type Plot,
} from "../src/charts/cartesian-core";
import { acceptedData, line, lineDriver } from "../src/charts/line";
import { area } from "../src/charts/area";
import { bar } from "../src/charts/bar";
import { mount } from "../src/shell/index";
import { internalsOf, rawNumber, type TableDriver } from "../src/shell/runtime";
import { zoom, type ZoomCapability } from "../src/features/zoom";
import type { ChartDriver, DiagnosticSink, KeyboardReading, ShellHost } from "../src/shell/contracts";

class FakeEl {
  localName: string;
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  textContent: string | null = "";
  style: Record<string, string> = {};
  isConnected = true;
  private _w: number;
  private _h: number;
  listeners = new Map<string, Set<(e: unknown) => void>>();
  constructor(public ownerDocument: FakeDoc, tag: string, w = 400, h = 240) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
    this._w = w;
    this._h = h;
  }
  get clientWidth(): number { return this._w; }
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
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) {
      const payload = { type, preventDefault() {}, ...event };
      if (typeof fn === "function") fn(payload);
      else (fn as { handleEvent(e: unknown): void }).handleEvent(payload);
    }
  }
  focus(): void { this.ownerDocument.activeElement = this; }
  count(): number { return this.children.reduce((n, c) => n + 1 + c.count(), 0); }
}

class FakeDoc {
  documentElement: FakeEl;
  defaultView: Record<string, unknown>;
  activeElement: FakeEl | null = null;
  resizeObservers = 0;
  resizeCallbacks: Array<() => void> = [];
  constructor(dpr = 1) {
    this.documentElement = new FakeEl(this, "html");
    this.documentElement.attrs.set("lang", "en");
    const doc = this;
    this.defaultView = {
      devicePixelRatio: dpr,
      getComputedStyle: () => ({ getPropertyValue: () => "1" }),
      ResizeObserver: class {
        private cb: () => void;
        constructor(cb: () => void) {
          this.cb = cb;
          doc.resizeObservers++;
          doc.resizeCallbacks.push(cb);
        }
        observe() {}
        unobserve() {}
        disconnect() {
          doc.resizeObservers--;
          doc.resizeCallbacks = doc.resizeCallbacks.filter((c) => c !== this.cb);
        }
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
    };
  }
  createElement(tag: string, w = 400, h = 240): FakeEl { return new FakeEl(this, tag, w, h); }
  createElementNS(_ns: string, tag: string): FakeEl { return new FakeEl(this, tag); }
  triggerResize(): void { for (const cb of [...this.resizeCallbacks]) cb(); }
}

const sink: DiagnosticSink = { report() {} };
const el = (doc: FakeDoc, w = 400, h = 240) => doc.createElement("div", w, h) as unknown as HTMLElement;

describe("W1: Keyed Linked Selection & Crossfilter (axylo/sync v2)", () => {
  it("resolves line (series-major) <-> area/bar (row-major) by datum key + seriesIndex without mismatch", async () => {
    const doc = new FakeDoc();
    const x = [10, 20, 30, 40];
    const series = [
      { name: "A", values: [1, 2, 3, 4] },
      { name: "B", values: [5, 6, 7, 8] },
    ];
    const lc = line(el(doc), { data: { x, series } }, { size: { width: 400, height: 240 } });
    const ac = area(el(doc), { data: { x, series } }, { size: { width: 400, height: 240 } });
    const bc = bar(el(doc), { data: { x, series } }, { size: { width: 400, height: 240 } });
    await Promise.all([lc.ready, ac.ready, bc.ready]);

    const group = syncCharts([lc, ac, bc]);

    // Series 1, rank 2 (x = 30) on line is index = 1 * 4 + 2 = 6.
    // On area & bar (row-major), x = 30, series 1 is index = 2 * 2 + 1 = 5!
    lc.focus(6);
    expect(lc.readout()?.point.x).toBe(30);
    expect(lc.readout()?.point.seriesIndex).toBe(1);
    expect(ac.readout()?.index).toBe(5);
    expect(ac.readout()?.point.x).toBe(30);
    expect(ac.readout()?.point.seriesIndex).toBe(1);
    expect(bc.readout()?.index).toBe(5);
    expect(bc.readout()?.point.x).toBe(30);
    expect(bc.readout()?.point.seriesIndex).toBe(1);

    // Reverse direction: focus bar at index 6 (rank 3, x = 40, series 0).
    // Line should move to index = 0 * 4 + 3 = 3!
    bc.focus(6);
    expect(bc.readout()?.point.x).toBe(40);
    expect(bc.readout()?.point.seriesIndex).toBe(0);
    expect(lc.readout()?.index).toBe(3);
    expect(lc.readout()?.point.x).toBe(40);
    expect(lc.readout()?.point.seriesIndex).toBe(0);

    // Clear focus propagates to peers.
    lc.focus(-1);
    expect(ac.readout()).toBeNull();
    expect(bc.readout()).toBeNull();

    group.destroy();
    lc.destroy();
    ac.destroy();
    bc.destroy();
  });

  it("does not fall back to ordinal index on keyed peers with disjoint domains, but falls back for legacy unkeyed drivers", async () => {
    const doc = new FakeDoc();
    const lc = line(el(doc), { data: { x: [10, 20, 30], series: [{ values: [1, 2, 3] }] } }, { size: { width: 300, height: 200 } });
    const disjointArea = area(el(doc), { data: { x: [100, 200, 300], series: [{ values: [4, 5, 6] }] } }, { size: { width: 300, height: 200 } });

    const legacyDriver: ChartDriver<number[], number[], number> = {
      kind: "legacy",
      prepare: (o) => ({ ok: true, state: o, dirty: 1 }),
      measureAndRender: () => {},
      summary: () => "",
      readPoint: (s, i) => (i >= 0 && i < s.length ? { index: i, point: s[i]!, text: `v${s[i]}` } : null),
      navigate: (_s, i) => i,
      table: (s) => ({ columns: ["v"], rows: s.map((v) => [String(v)]), page: 0, pageSize: 10, total: s.length }),
    };
    const legacy = mount(el(doc), legacyDriver, { options: [10, 20, 30], size: { width: 300, height: 200 } });
    await Promise.all([lc.ready, disjointArea.ready, legacy.ready]);

    const group = syncCharts([lc, disjointArea, legacy]);
    lc.focus(1); // x = 20
    expect(disjointArea.readout()).toBeNull(); // Keyed peer has no x=20: must NOT focus index 1 (x=200)!
    expect(legacy.readout()?.index).toBe(1); // Legacy driver lacks keyOf/resolveKey: graceful ordinal fallback.

    group.destroy();
    // Explicit mode: 'index' forces ordinal sync even between disjoint keyed charts.
    const idxGroup = syncCharts([lc, disjointArea], { mode: "index" });
    lc.focus(2);
    expect(disjointArea.readout()?.index).toBe(2);

    idxGroup.destroy();
    lc.destroy();
    disjointArea.destroy();
    legacy.destroy();
  });

  it("links hover events by key (when enabled) and respects hover: false", async () => {
    const doc = new FakeDoc();
    let hostA!: ShellHost<unknown, unknown, unknown>;
    const x = [10, 20, 30, 40];
    const series = [
      { values: [1, 2, 3, 4] },
      { values: [5, 6, 7, 8] },
    ];
    const lc = line(
      el(doc),
      { data: { x, series } },
      {
        size: { width: 300, height: 200 },
        features: [{ id: "probe", setup(h) { hostA = h as ShellHost<unknown, unknown, unknown>; } }],
      },
    );
    const ac = area(el(doc), { data: { x, series } }, { size: { width: 300, height: 200 } });
    await Promise.all([lc.ready, ac.ready]);

    const group = syncCharts([lc, ac]);
    const peerHovers: unknown[] = [];
    ac.on("hover", (r) => peerHovers.push(r));
    // Establish keyboard focus on area first; pointer hover on line must NOT clobber it or spam aria-live.
    ac.focus(0);
    const acLive = Array.from(internalsOf(ac)!.svg.parentElement?.parentElement?.children ?? []).find((c) => c.getAttribute("aria-live") === "polite");
    const liveBefore = acLive?.textContent;
    // Emit hover on line at series 1, rank 1 (x = 20 -> index 5).
    hostA.emit!("hover", { index: 5, point: { seriesIndex: 1, x: 20, y: 6 }, text: "B, 20: 6" });
    // Area row-major: rank 1 * 2 + series 1 = 3.
    const hovered = peerHovers[0] as { index: number; point: { x: number; seriesIndex: number } } | null;
    expect(hovered?.index).toBe(3);
    expect(hovered?.point.x).toBe(20);
    expect(hovered?.point.seriesIndex).toBe(1);
    expect(ac.readout()?.index).toBe(0); // Keyboard focus preserved!
    expect(acLive?.textContent).toBe(liveBefore); // Zero aria-live spam on hover!

    // Clear hover.
    hostA.emit!("hover", null);
    expect(peerHovers[1]).toBeNull();
    expect(ac.readout()?.index).toBe(0);
    group.destroy();

    // hover: false ignores hover events.
    const noHover = syncCharts([lc, ac], { hover: false });
    hostA.emit!("hover", { index: 5, point: { seriesIndex: 1 }, text: "" });
    expect(peerHovers.length).toBe(2);

    noHover.destroy();
    lc.destroy();
    ac.destroy();
  });

  it("propagates v2 'view' events via peer viewFast and zoom fallback without feedback loops", async () => {
    const doc = new FakeDoc();
    let hostA!: ShellHost<unknown, unknown, unknown>;
    let hostB!: ShellHost<unknown, unknown, unknown>;
    const data = { x: [0, 10, 20, 30, 40], series: [{ values: [1, 4, 2, 5, 3] }] };
    const a = line(
      el(doc),
      { data },
      {
        size: { width: 300, height: 200 },
        features: [{ id: "p", setup(h) { hostA = h as ShellHost<unknown, unknown, unknown>; } }],
      },
    );
    const b = line(
      el(doc),
      { data },
      {
        size: { width: 300, height: 200 },
        features: [{ id: "p", setup(h) { hostB = h as ShellHost<unknown, unknown, unknown>; } }],
      },
    );
    const c = line(el(doc), { data }, { size: { width: 300, height: 200 }, features: [zoom()] });
    await Promise.all([a.ready, b.ready, c.ready]);

    const viewCallsB: unknown[] = [];
    b.on("view", (d) => viewCallsB.push(d));

    const group = syncCharts([a, b, c]);
    expect(hostA.viewFast!([10, 30])).toBe(true);
    expect(hostB.geometry!()!.xDomain).toEqual([10, 30]);
    expect(viewCallsB).toEqual([[10, 30]]); // Single propagation, no bounce back!
    expect(internalsOf(c)!.host.geometry!()!.xDomain).toEqual([10, 30]);

    // Also test fallback to zoom.setDomain when peer lacks viewFast.
    let zDomain: readonly [number, number] | null = null;
    const zPeer = {
      ready: Promise.resolve(),
      update() {},
      on: () => () => {},
      zoom: {
        setDomain(d: readonly [number, number]) { zDomain = d; },
        reset() { zDomain = null; },
        domain: () => zDomain,
      } satisfies ZoomCapability,
    };
    group.add(zPeer as unknown as typeof a);
    expect(hostA.viewFast!([5, 25])).toBe(true);
    expect(zDomain).toEqual([5, 25]);

    group.destroy();
    a.destroy();
    b.destroy();
    c.destroy();
  });

  it("coordinates shared crossfilter selection bus via API and member 'select' events without feedback loops", async () => {
    const doc = new FakeDoc();
    const x = [10, 20, 30];
    const a = line(el(doc), { data: { x, series: [{ values: [1, 2, 3] }] } }, { size: { width: 300, height: 200 } });
    const b = area(el(doc), { data: { x, series: [{ values: [4, 5, 6] }] } }, { size: { width: 300, height: 200 } });
    await Promise.all([a.ready, b.ready]);

    const group = createSyncGroup();
    group.add(a);
    group.add(b);
    expect(group.selected()).toBeNull();

    const log: Array<SyncKey[] | null> = [];
    const off = group.onSelect((keys) => {
      log.push(keys ? [...keys] : null);
      // Touching peer focus inside an onSelect subscriber must not cause a feedback loop.
      if (keys?.has(20)) b.focus(1);
    });

    // Programmatic select & clear.
    group.select([10, 30]);
    expect([...group.selected()!]).toEqual([10, 30]);
    group.select(null);
    expect(group.selected()).toBeNull();

    // User keyboard activation ('Enter') on focused point x = 20 on chart a.
    a.focus(1);
    const svgA = internalsOf(a)!.svg as unknown as FakeEl;
    svgA.dispatch("keydown", { key: "Enter" });
    expect([...group.selected()!]).toEqual([20]);

    // Pressing Enter again on the same point toggles selection off.
    svgA.dispatch("keydown", { key: "Enter" });
    expect(group.selected()).toBeNull();

    // Pressing Space on x = 30 sets selection to {30}.
    a.focus(2);
    svgA.dispatch("keydown", { key: " " });
    expect([...group.selected()!]).toEqual([30]);

    expect(log).toEqual([[10, 30], null, [20], null, [30]]);
    off();
    group.select([10]);
    expect(log.length).toBe(5); // Unsubscribed.

    // selection: false ignores member select events.
    group.destroy();
    const noSel = syncCharts([a, b], { selection: false });
    svgA.dispatch("keydown", { key: "Enter" });
    expect(noSel.selected()).toBeNull();

    noSel.destroy();
    a.destroy();
    b.destroy();
  });
});

describe("W2: Native compact() / sparkline()", () => {
  it("aliases sparkline === compact, renders 2 DOM nodes with 0 tab stops synchronously, and skips ResizeObserver when sized", async () => {
    expect(sparkline).toBe(compact);
    const doc = new FakeDoc(1);
    const host = doc.createElement("div", 0, 0);
    const handle = compact(host as unknown as HTMLElement, {
      values: [10, 25, 15, 30, 20],
      width: 120,
      height: 32,
      label: "CPU usage",
    });

    // Synchronous render before awaiting ready:
    expect(host.count()).toBe(2); // <svg> + <path> ONLY!
    expect(doc.resizeObservers).toBe(0); // Fixed width/height skipped ResizeObserver!
    const svg = host.children[0]!;
    const path = svg.children[0]!;
    expect(svg.localName).toBe("svg");
    expect(svg.getAttribute("class")).toBe("axylo axylo-compact");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("CPU usage");
    expect(svg.getAttribute("tabindex")).toBeNull(); // Zero tab stops!
    expect(svg.getAttribute("viewBox")).toBe("0 0 120 32");
    expect(path.localName).toBe("path");
    expect(path.getAttribute("fill")).toBe("none");
    expect(path.getAttribute("stroke")).toBe(SERIES_PAINT[0]);
    expect(path.getAttribute("stroke-width")).toBe("1.5");
    expect(path.getAttribute("d")!.startsWith("M")).toBe(true);

    await handle.ready;

    // Update mutates in-place (still 2 DOM nodes!).
    handle.update({
      values: [5, 10, 15],
      kind: "area",
      color: "#ff0000",
      width: 120,
      height: 32,
      strokeWidth: 2,
      label: "Memory",
    });
    expect(host.count()).toBe(2);
    expect(svg.getAttribute("aria-label")).toBe("Memory");
    expect(path.getAttribute("fill")).toBe("#ff0000");
    expect(path.getAttribute("fill-opacity")).toBe("0.25");
    expect(path.getAttribute("d")!.endsWith("Z")).toBe(true);

    // Switch to bar kind.
    handle.update({ values: [3, -2, 5], kind: "bar", width: 120, height: 32 });
    expect(host.count()).toBe(2);
    expect(path.getAttribute("stroke")).toBe("none");
    expect((path.getAttribute("d")!.match(/Z/g) ?? []).length).toBe(3);

    handle.destroy();
    expect(host.count()).toBe(0);
    // Subsequent calls after destroy are no-ops.
    handle.update({ values: [1, 2, 3], width: 120, height: 32 });
    handle.resize(200, 40);
    expect(host.count()).toBe(0);
  });

  it("auto-sizes with fallback 120x32, attaches/disconnects ResizeObserver, and handles edge-case inputs", () => {
    const doc = new FakeDoc(1);
    const host = doc.createElement("div", 0, 0);
    const handle = sparkline(host as unknown as HTMLElement, { values: [5, 5, 5] });
    expect(doc.resizeObservers).toBe(1);
    const svg = host.children[0]!;
    const path = svg.children[0]!;
    expect(svg.getAttribute("viewBox")).toBe("0 0 120 32");
    expect(path.getAttribute("d")).not.toContain("NaN");

    // Host resizes via ResizeObserver.
    host.clientWidth = 200;
    host.clientHeight = 48;
    doc.triggerResize();
    expect(svg.getAttribute("viewBox")).toBe("0 0 200 48");

    // Explicit resize(w, h) disconnects observer.
    handle.resize(160, 40);
    expect(doc.resizeObservers).toBe(0);
    expect(svg.getAttribute("viewBox")).toBe("0 0 160 40");

    // Edge cases: empty, all-NaN, single point, NaN gap, explicit yDomain.
    handle.update({ values: [], width: 100, height: 30 });
    expect(path.getAttribute("d")).toBe("");

    handle.update({ values: [NaN, Infinity, -Infinity], width: 100, height: 30 });
    expect(path.getAttribute("d")).toBe("");

    handle.update({ values: [42], width: 100, height: 30 });
    expect(path.getAttribute("d")!.length).toBeGreaterThan(0);

    handle.update({ values: [1, 2, NaN, 4, 5], yDomain: [0, 10], width: 100, height: 30 });
    expect((path.getAttribute("d")!.match(/M/g) ?? []).length).toBe(2);

    handle.destroy();
    expect(doc.resizeObservers).toBe(0);
  });

  it("performs DPR-aware min/max column decimation when values.length > 2 * width * dpr", () => {
    const n = 4000;
    const vals = new Float64Array(n);
    for (let i = 0; i < n; i++) vals[i] = i % 2 === 0 ? 10 : -10;
    vals[2005] = 500;
    vals[2025] = 450;

    for (const kind of ["line", "area", "bar"] as const) {
      const doc1 = new FakeDoc(1);
      const doc2 = new FakeDoc(2);
      const h1 = doc1.createElement("div");
      const h2 = doc2.createElement("div");
      const c1 = compact(h1 as unknown as HTMLElement, { values: vals, kind, width: 100, height: 40 });
      const c2 = compact(h2 as unknown as HTMLElement, { values: vals, kind, width: 100, height: 40 });
      const d1 = h1.children[0]!.children[0]!.getAttribute("d")!;
      const d2 = h2.children[0]!.children[0]!.getAttribute("d")!;
      const cmds1 = (d1.match(/[MLZ]/g) ?? []).length;
      const cmds2 = (d2.match(/[MLZ]/g) ?? []).length;
      expect(cmds2).toBeGreaterThan(cmds1 * 1.5);
      expect(d1).not.toContain("NaN");
      expect(d2).not.toContain("NaN");
      c1.destroy();
      c2.destroy();
    }
  });

  it("mounts a 40-chart KPI dashboard with exactly 80 DOM nodes, 0 ResizeObservers, and 0 tab stops", () => {
    const doc = new FakeDoc(2);
    const values = Float64Array.from({ length: 120 }, (_, i) => Math.sin(i / 8) * 50 + 100);
    const hosts: FakeEl[] = [];
    const handles = Array.from({ length: 40 }, (_, i) => {
      const h = doc.createElement("div");
      hosts.push(h);
      return compact(h as unknown as HTMLElement, {
        values,
        kind: i % 3 === 0 ? "line" : i % 3 === 1 ? "area" : "bar",
        width: 120,
        height: 32,
        label: `KPI ${i + 1}`,
      });
    });
    const totalNodes = hosts.reduce((acc, h) => acc + h.count(), 0);
    const tabStops = hosts.filter((h) => h.children[0]!.getAttribute("tabindex") !== null).length;
    expect(totalNodes).toBe(80);
    expect(doc.resizeObservers).toBe(0);
    expect(tabStops).toBe(0);
    for (const h of handles) h.destroy();
  });
});

describe("W3: Implicit Regular X (regularX + cartesian-core + charts/line)", () => {
  it("validates regularX arguments, provides O(1) ArrayLike indexing, and checks isRegularX accurately", () => {
    const rx = regularX(10, 2.5, 4);
    expect(rx.start).toBe(10);
    expect(rx.step).toBe(2.5);
    expect(rx.length).toBe(4);
    expect(isRegularX(rx)).toBe(true);
    expect(rx[0]).toBe(10);
    expect(rx[1]).toBe(12.5);
    expect(rx[3]).toBe(17.5);
    expect(rx[4]).toBeUndefined();
    expect(0 in rx).toBe(true);
    expect(4 in rx).toBe(false);
    expect(Array.from(rx)).toEqual([10, 12.5, 15, 17.5]);

    const empty = regularX(0, 1, 0);
    expect(isRegularX(empty)).toBe(true);
    expect(Array.from(empty)).toEqual([]);

    expect(isRegularX({ start: 0, step: 1, length: 5 })).toBe(true);
    expect(isRegularX([0, 1, 2])).toBe(false);
    expect(isRegularX(new Float64Array([0, 1, 2]))).toBe(false);
    expect(isRegularX(null)).toBe(false);
    expect(isRegularX({ start: 0, step: 0, length: 5 })).toBe(false);
    expect(isRegularX({ start: 0, step: -1, length: 5 })).toBe(false);
    expect(isRegularX({ start: NaN, step: 1, length: 5 })).toBe(false);
    expect(isRegularX({ start: 0, step: 1, length: 1.5 })).toBe(false);
    expect(isRegularX({ start: 0, step: 1, length: -1 })).toBe(false);

    expect(() => regularX(NaN, 1, 5)).toThrow(RangeError);
    expect(() => regularX(0, 0, 5)).toThrow(RangeError);
    expect(() => regularX(0, -2, 5)).toThrow(RangeError);
    expect(() => regularX(0, Infinity, 5)).toThrow(RangeError);
    expect(() => regularX(0, 1, -1)).toThrow(RangeError);
    expect(() => regularX(0, 1, 2.5)).toThrow(RangeError);
    expect(() => regularX(1e308, 1e308, 5)).toThrow(RangeError);
  });

  it("matches Float64Array bit-for-bit in encodeLinePath, scanExtent, xOrder, lookup, and resolveNumericX with ZERO x[i] reads", () => {
    const n = 20_000;
    const start = 1000;
    const step = 0.5;
    const arrX = Float64Array.from({ length: n }, (_, i) => start + i * step);
    const y = Float64Array.from({ length: n }, (_, i) =>
      i === 5000 ? NaN : Math.sin(i * 0.013) * 100 + (i % 97 === 0 ? 250 : 0),
    );

    // Wrap a RegularX descriptor with a strict spy that fails if ANY numeric index is read!
    let indexReads = 0;
    const spyRx = new Proxy(
      { start, step, length: n },
      {
        get(t, p, r) {
          if (typeof p === "string" && /^\d+$/.test(p)) indexReads++;
          return Reflect.get(t, p, r);
        },
      },
    ) as unknown as RegularX;

    expect(isRegularX(spyRx)).toBe(true);
    expect(xOrder(spyRx, sink)).toBeNull();

    const extArr: Extent = { min: Infinity, max: -Infinity, count: 0 };
    const extReg: Extent = { min: Infinity, max: -Infinity, count: 0 };
    scanExtent(y, null, extArr, arrX);
    scanExtent(y, null, extReg, spyRx);
    expect(extReg).toEqual(extArr);
    expect(extReg.sorted).toBe(true);

    const plot: Plot = { left: 48, top: 12, width: 500, height: 200 };
    const domains: Array<readonly [number, number]> = [
      [start, start + (n - 1) * step],
      [start + 2000 * step, start + 14000 * step],
      [start + 4980 * step, start + 5020 * step], // small undecimated window around NaN gap
      [0, 100], // strictly left of data
      [1e9, 2e9], // strictly right of data
    ];
    const cacheArr: { indices?: undefined } = {};
    const cacheReg: { indices?: undefined } = {};
    for (const dpr of [1, 2]) {
      for (const [x0, x1] of domains) {
        const dArr = encodeLinePath(arrX, y, null, n, x0, x1, -120, 360, plot, cacheArr, 0, dpr);
        const dReg = encodeLinePath(spyRx, y, null, n, x0, x1, -120, 360, plot, cacheReg, 0, dpr);
        expect(dReg).toBe(dArr);
      }
    }

    // Aligned lookup parity (x mode & nearest mode):
    const lookArr = createAlignedLookup(arrX, [y], null, n, [start, start + (n - 1) * step], [-120, 360], plot);
    const lookReg = createAlignedLookup(spyRx, [y], null, n, [start, start + (n - 1) * step], [-120, 360], plot);
    for (const px of [48, 123.4, 298, 548]) {
      expect(lookReg.hit(px, 100, "x")).toEqual(lookArr.hit(px, 100, "x"));
      expect(lookReg.hit(px, 100, "nearest")).toEqual(lookArr.hit(px, 100, "nearest"));
    }

    // resolveNumericX parity (exact, midpoint tie, out of bounds):
    for (const key of [start - 1, start, start + 12.5, start + 12.75, start + (n - 1) * step, start + n * step]) {
      expect(resolveNumericX(spyRx, null, n, key)).toBe(resolveNumericX(arrX, null, n, key));
    }

    // CRITICAL: zero numeric index reads happened on RegularX across ALL operations!
    expect(indexReads).toBe(0);
  });

  it("integrates RegularX natively across lineDriver (prepare, readPoint, table, focusCoords, keyOf, resolveKey, acceptedData, viewFast, sync)", async () => {
    const doc = new FakeDoc(1);
    const n = 10_000;
    const rx = regularX(100, 5, n);
    const y = Float64Array.from({ length: n }, (_, i) => Math.sin(i / 50) * 10);

    // Prepare + driver methods directly:
    const p1 = lineDriver.prepare({ data: { x: rx, series: [{ name: "Sig", values: y }] } }, sink);
    expect(p1.ok).toBe(true);
    if (!p1.ok) return;
    expect(p1.state.xDomain).toEqual([100, 100 + (n - 1) * 5]);
    expect(p1.state.order).toBeNull();

    // O(1) sameData reuse with a freshly constructed structurally equal regularX:
    const p2 = lineDriver.prepare(
      { data: { x: regularX(100, 5, n), series: [{ name: "Sig", values: y }] }, label: "Renamed" },
      sink,
      p1.state,
    );
    expect(p2.ok).toBe(true);
    if (!p2.ok) return;
    expect(p2.dirty).toBe(1);

    // readPoint, table, keyOf, resolveKey:
    const pt = lineDriver.readPoint(p1.state, 42);
    expect(pt?.point.x).toBe(100 + 42 * 5);
    expect(pt?.point.y).toBe(y[42]);
    expect(lineDriver.keyOf!(p1.state, 42)).toBe(310);
    expect(lineDriver.resolveKey!(p1.state, 310, 0)).toBe(42);
    expect(lineDriver.resolveKey!(p1.state, 99, 0)).toBe(-1);

    const csvPage = (lineDriver as TableDriver<unknown, typeof p1.state, unknown>).table(p1.state, 0, 3, rawNumber);
    expect(csvPage.rows.map((r) => r[0])).toEqual(["100", "105", "110"]);

    // Full mounted line chart with RegularX + viewFast + focusCoords + acceptedData + keyed sync with area:
    const host = el(doc);
    const chart = line(host, { data: { x: rx, series: [{ values: y }] } }, { size: { width: 400, height: 240 } });
    const areaHost = el(doc);
    const peerArea = area(
      areaHost,
      { data: { x: [100, 310, 500], series: [{ values: [1, 2, 3] }] } },
      { size: { width: 400, height: 240 } },
    );
    await Promise.all([chart.ready, peerArea.ready]);

    const inner = internalsOf(chart)!;
    const dataSnapshot = acceptedData(inner.svg);
    expect(dataSnapshot?.x).toBe(rx); // Preserved without array allocation!

    expect(inner.host.viewFast!([200, 1200])).toBe(true);
    expect(inner.host.geometry!()!.xDomain).toEqual([200, 1200]);

    const group = syncCharts([chart, peerArea]);
    chart.focus(42); // x = 310
    expect(peerArea.readout()?.index).toBe(1);
    expect(peerArea.readout()?.point.x).toBe(310);

    const st = inner.state() as typeof p1.state;
    const fc = lineDriver.focusCoords!(st, 42);
    expect(fc).not.toBeNull();
    expect(Number.isFinite(fc!.x)).toBe(true);
    expect(Number.isFinite(fc!.y)).toBe(true);

    group.destroy();
    chart.destroy();
    peerArea.destroy();
  });
});
