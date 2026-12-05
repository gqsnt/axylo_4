// axylo/sync, axylo/export, the root entry and the family barrels, on mounted shell charts in a fake DOM.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { mount } from '../src/shell/index';
import type { ChartDriver, KeyboardReading, ShellChartBase } from '../src/shell/contracts';
import { createSyncGroup, syncCharts } from '../src/sync';
import { exportPng, toCsv, toSvgString } from '../src/export';
import { zoom, type ZoomCapability } from '../src/features/zoom';
import type { LineOptions } from '../src/charts/line';
import * as root from '../src/index';
import * as cartesianFamily from '../src/cartesian';
import * as financeFamily from '../src/finance';
import * as spatialFamily from '../src/spatial';
import * as hierarchyFamily from '../src/hierarchy';
import * as lineLeaf from '../src/charts/line';
import * as treemapLeaf from '../src/charts/treemap';
import * as candlestickLeaf from '../src/charts/candlestick';
import * as heatmapLeaf from '../src/charts/heatmap';
import * as bubbleLeaf from '../src/charts/bubble';
import * as sunburstLeaf from '../src/charts/sunburst';
import * as cartesianLeaf from '../src/charts/cartesian';
import { barDriver } from '../src/charts/bar';
import { scatterDriver } from '../src/charts/scatter';
import { internalsOf, rawNumber, type TableDriver } from '../src/shell/runtime';


type Listener = (event: { key: string; preventDefault(): void }) => void;
class FakeNode {
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<Listener>>();
  textContent: string | null = '';
  className = '';
  id = '';
  type = '';
  disabled = false;
  clientWidth = 400;
  clientHeight = 300;
  constructor(readonly tagName: string, readonly ownerDocument: FakeDocument) {}
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  append(...nodes: FakeNode[]): void { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  insertBefore(node: FakeNode, before: FakeNode | null): void {
    node.remove();
    node.parentNode = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, node);
  }
  replaceChildren(...nodes: FakeNode[]): void { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); }
  get parentElement(): FakeNode | null { return this.parentNode; }
  remove(): void { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this); this.parentNode = null; }
  addEventListener(t: string, l: Listener): void { let s = this.listeners.get(t); if (!s) this.listeners.set(t, (s = new Set())); s.add(l); this.ownerDocument.activeListeners++; }
  removeEventListener(t: string, l: Listener): void { if (this.listeners.get(t)?.delete(l)) this.ownerDocument.activeListeners--; }
  dispatch(t: string, key = ''): void { for (const l of [...(this.listeners.get(t) ?? [])]) l({ key, preventDefault() {} }); }
  focus(): void { this.ownerDocument.activeElement = this; }
  count(): number { return this.children.reduce((n, c) => n + 1 + c.count(), 0); }
  find(tag: string): FakeNode[] { return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.find(tag)]); }
}
class FakeDocument {
  activeListeners = 0;
  activeElement: FakeNode | null = null;
  reads = 0;
  log: string[] = [];
  observers = 0;
  documentElement: FakeNode;
  defaultView: Record<string, unknown>;
  constructor() {
    this.documentElement = new FakeNode('html', this);
    const doc = this;
    this.defaultView = {
      getComputedStyle: () => { doc.reads++; doc.log.push('style'); return { getPropertyValue: (n: string) => (n === '--axylo-stylesheet' ? '1' : '') }; },
      matchMedia: () => ({ matches: false, addEventListener: () => { doc.observers++; }, removeEventListener: () => { doc.observers--; } }),
      ResizeObserver: class { constructor(_cb: unknown) { doc.observers++; } observe() {} unobserve() {} disconnect() { doc.observers--; } },
      MutationObserver: class { constructor(_cb: unknown) { doc.observers++; } observe() {} disconnect() { doc.observers--; } },
    };
  }
  createElement(tag: string): FakeNode { return new FakeNode(tag, this); }
  createElementNS(_ns: string, tag: string): FakeNode { return new FakeNode(tag, this); }
}

// Aligned columns (the shape line and area adopt) and a display formatter that rounds, like the reader's.
interface Aligned { x: Float64Array; ys: Float64Array[]; n: number; names: string[]; order: null }
const alignedDriver: ChartDriver<Aligned, Aligned, number> = {
  kind: 'aligned',
  prepare: (o) => ({ ok: true, state: o, dirty: 1 }),
  measureAndRender: () => {},
  summary: (s) => `${s.n} points`,
  readPoint: (s, i) => (i >= 0 && i < s.n ? { index: i, point: s.ys[0]![i]!, text: `p${i}` } : null),
  navigate: (_s, i) => i,
  // Display text is rounded; CSV passes its raw formatter as the internal fourth argument.
  table: (s, page, size, format: (v: number) => string = (v) => v.toPrecision(6)) => {
    const rows: string[][] = [];
    for (let i = page * size; i < Math.min(s.n, (page + 1) * size); i++) rows.push([format(s.x[i]!), ...s.ys.map((y) => format(y[i]!))]);
    return { columns: ['X', ...s.names], rows, page, pageSize: size, total: s.n };
  },
};
// A custom driver that only honours the frozen table contract.
interface Rows { cells: string[][] }
const tableDriver: ChartDriver<Rows, Rows, string> = {
  kind: 'custom',
  prepare: (o) => ({ ok: true, state: o, dirty: 1 }),
  measureAndRender: () => {},
  summary: () => '',
  readPoint: (s, i) => (i >= 0 && i < s.cells.length ? { index: i, point: s.cells[i]![0]!, text: s.cells[i]![0]! } : null),
  navigate: (_s, i) => i,
  // Caps the page size like a real driver may; CSV must follow the size it reports.
  table: (s, page, requested) => { const size = Math.min(40, requested); return { columns: ['name', 'note'], rows: s.cells.slice(page * size, (page + 1) * size), page, pageSize: size, total: s.cells.length }; },
};
const el = (doc: FakeDocument) => doc.createElement('div') as unknown as HTMLElement;
const aligned = (x: number[], y: number[]): Aligned => ({ x: Float64Array.from(x), ys: [Float64Array.from(y)], n: x.length, names: ['Value'], order: null });

describe('axylo/export toCsv', () => {
  it('writes every row of aligned columns at full precision, for a handle and for its host element', () => {
    fc.assert(fc.property(fc.array(fc.double({ noNaN: true, noDefaultInfinity: true }), { minLength: 1, maxLength: 300 }), (ys) => {
      const doc = new FakeDocument();
      const host = el(doc);
      const x = ys.map((_, i) => i + 0.123456789);
      const chart = mount(host, alignedDriver, { options: aligned(x, ys) });
      const lines = toCsv(chart).split('\r\n');
      expect(lines[0]).toBe('X,Value');
      expect(lines.length).toBe(ys.length + 2);
      for (let i = 0; i < ys.length; i++) {
        const [a, b] = lines[i + 1]!.split(',');
        expect(Number(a)).toBe(x[i]);
        expect(Object.is(Number(b), ys[i]! === 0 ? ys[i]! : ys[i]!) || Number(b) === ys[i]).toBe(true);
      }
      expect(toCsv(host)).toBe(toCsv(chart));
      chart.destroy();
    }), { numRuns: 30 });
  });

  it('follows update and stops resolving after destroy', () => {
    const doc = new FakeDocument();
    const host = el(doc);
    const chart = mount(host, alignedDriver, { options: aligned([1], [1.000000001]) });
    expect(toCsv(chart)).toBe('X,Value\r\n1,1.000000001\r\n');
    chart.update(aligned([1, 2], [3, 4.5]));
    expect(toCsv(host)).toBe('X,Value\r\n1,3\r\n2,4.5\r\n');
    chart.destroy();
    expect(() => toCsv(chart)).toThrow(/not a mounted chart/);
    expect(() => toCsv(host)).toThrow(/not a mounted chart/);
  });

  it('writes a custom driver from its table across every page, quoting cells, without opening the table', () => {
    const doc = new FakeDocument();
    const cells = Array.from({ length: 250 }, (_, i) => [`n${i}`, i === 7 ? 'a, "b"' : 'x']);
    const chart = mount(el(doc), tableDriver, { options: { cells } });
    const lines = toCsv(chart).trimEnd().split('\r\n');
    expect(lines.length).toBe(251);
    expect(lines[8]).toBe('n7,"a, ""b"""');
    expect(lines[250]).toBe('n249,x');
    expect(doc.documentElement.count()).toBe(0);
    chart.destroy();
  });

  it('keeps exact record boundaries when CSV batches split table pages', () => {
    const sparse = new Array<string>(3);
    sparse[1] = 'middle';
    const records = [
      { cells: ['a, "b"', 'line\r\nbreak'], csv: '"a, ""b""","line\r\nbreak"' },
      { cells: ['-12.5'], csv: '-12.5' },
      { cells: ['東京', '', '📈'], csv: '東京,,📈' },
      { cells: [], csv: '' },
      { cells: sparse, csv: ',middle,' },
      { cells: ['=1+1', ''], csv: "'=1+1," },
    ];
    // The driver uses 40-row pages. Exercise empty output, the last slot of a CSV
    // batch, and a final partial batch with both widening and narrowing rows.
    for (const count of [0, 498, 499, 500, 999, 1000, 1001]) {
      const rows = Array.from({ length: count }, (_, i) => records[i % records.length]!);
      const chart = mount(el(new FakeDocument()), tableDriver, {
        options: { cells: rows.map(row => row.cells) },
      });
      try {
        const expected = ['name,note', ...rows.map(row => row.csv), ''].join('\r\n');
        expect(toCsv(chart)).toBe(expected);
        expect(toCsv(chart, { formulas: 'keep' })).toBe(expected.replaceAll("'=1+1,", '=1+1,'));
      } finally {
        chart.destroy();
      }
    }
  });
});

describe('axylo/sync', () => {
  it('moves peer focus to the same index without taking DOM focus, once per gesture, and cleans up', () => {
    const doc = new FakeDocument();
    const a = mount(el(doc), alignedDriver, { options: aligned([1, 2, 3], [1, 2, 3]) });
    const b = mount(el(doc), alignedDriver, { options: aligned([1, 2, 3], [4, 5, 6]) });
    const short = mount(el(doc), alignedDriver, { options: aligned([1], [9]) });
    const seen: (number | null)[] = [];
    b.on('focus', (r) => seen.push(r ? (r as KeyboardReading<number>).index : null));
    const group = syncCharts([a, b, short]);
    expect(group.size).toBe(3);
    a.focus(2);
    const active = doc.activeElement;
    expect(b.readout()?.index).toBe(2);
    expect(short.readout()?.index).toBeUndefined();
    expect(seen).toEqual([2]);
    b.focus(1);
    expect(a.readout()?.index).toBe(1);
    expect(short.readout()?.index).toBe(undefined);
    expect(doc.activeElement).not.toBe(active);
    group.remove(b);
    expect(group.has(b)).toBe(false);
    a.focus(0);
    expect(b.readout()?.index).toBe(1);
    group.destroy();
    group.add(b);
    expect(group.size).toBe(0);
    b.focus(2);
    expect(a.readout()?.index).toBe(0);
    for (const c of [a, b, short]) c.destroy();
  });

  it('the remover returned by add unlinks, and a destroyed member is skipped', () => {
    const doc = new FakeDocument();
    const a = mount(el(doc), alignedDriver, { options: aligned([1, 2], [1, 2]) });
    const b = mount(el(doc), alignedDriver, { options: aligned([1, 2], [1, 2]) });
    const group = createSyncGroup();
    group.add(a);
    const off = group.add(b);
    b.destroy();
    expect(() => a.focus(1)).not.toThrow();
    off();
    expect(group.size).toBe(1);
    a.destroy();
  });

  it('admits a peer index by readPoint, not by the table count, and a destroyed mount leaves the group', () => {
    const doc = new FakeDocument();
    // Like a hierarchy: readable reading indices beyond the rows its table shows.
    const deep: ChartDriver<Aligned, Aligned, number> = { ...alignedDriver, table: (s, page, size) => ({ ...alignedDriver.table(s, page, size), rows: [], total: 1 }) };
    const a = mount(el(doc), alignedDriver, { options: aligned([1, 2, 3, 4], [1, 2, 3, 4]) });
    const b = mount(el(doc), deep, { options: aligned([1, 2, 3, 4], [5, 6, 7, 8]) });
    const group = syncCharts([a, b]);
    a.focus(3);
    expect(b.readout()?.index).toBe(3);
    b.destroy();
    expect(group.has(b)).toBe(false);
    expect(group.size).toBe(1);
    expect(() => a.focus(1)).not.toThrow();
    a.destroy();
    expect(group.size).toBe(0);
  });

  it('a peer driven twice in one task is announced again afterwards: its live region returns to polite', async () => {
    const doc = new FakeDocument();
    const hostB = el(doc);
    // The fake node has no selector engine; sync only asks for the live region.
    const liveOf = (node: FakeNode): FakeNode | null => {
      for (const c of node.children) { const hit = c.attrs.has('aria-live') ? c : liveOf(c); if (hit) return hit; }
      return null;
    };
    (hostB as unknown as { querySelector: (s: string) => FakeNode | null }).querySelector = (s) => (s === '[aria-live]' ? liveOf(hostB as unknown as FakeNode) : null);
    const a = mount(el(doc), alignedDriver, { options: aligned([1, 2, 3, 4], [1, 2, 3, 4]) });
    const b = mount(hostB, alignedDriver, { options: aligned([1, 2, 3, 4], [5, 6, 7, 8]) });
    await a.ready;
    await b.ready;
    const live = liveOf(hostB as unknown as FakeNode)!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    const group = syncCharts([a, b]);
    for (const moves of [1, 2, 5]) {
      for (let i = 0; i < moves; i++) a.focus(i % 4);
      // Silent while the source's move is being mirrored, so only the source is heard.
      expect(live.getAttribute('aria-live')).toBe('off');
      await new Promise((done) => setTimeout(done, 5));
      expect(live.getAttribute('aria-live')).toBe('polite');
    }
    group.destroy();
    a.destroy();
    b.destroy();
  });

  it('a host keeps every live mount: destroying the newer one restores the older', () => {
    const doc = new FakeDocument();
    const host = el(doc);
    const older = mount(host, alignedDriver, { options: aligned([1], [10]) });
    const newer = mount(host, alignedDriver, { options: aligned([1], [20]) });
    expect(toCsv(host)).toContain('20');
    newer.destroy();
    expect(toCsv(host)).toContain('10');
    older.destroy();
    expect(() => toCsv(host)).toThrow();
  });

  it('links applied zoom domains between members that have zoom, and resets them', () => {
    const caps: ZoomCapability[] = [];
    const updates: (readonly [number, number] | undefined)[][] = [[], []];
    for (const k of [0, 1]) {
      let options: LineOptions = { data: { x: [0, 10], series: [{ values: [1, 2] }] } };
      const chart = { ready: new Promise<void>(() => {}), update: (o: LineOptions) => { options = o; updates[k]!.push(o.xDomain); }, on: () => () => {} } as unknown as ShellChartBase<LineOptions, unknown>;
      const installed = zoom().setup({ chart, options: () => options, element: {} as HTMLElement, sink: { report() {} }, submit() {} });
      caps.push(installed.capability);
      Object.assign(chart, { zoom: installed.capability });
      (caps as unknown as { charts?: object[] }).charts = [...((caps as unknown as { charts?: object[] }).charts ?? []), chart];
    }
    const [one, two] = (caps as unknown as { charts: ShellChartBase<never, unknown>[] }).charts;
    const group = createSyncGroup({ focus: false });
    group.add(one!);
    group.add(two!);
    caps[0]!.setDomain([2, 4]);
    expect(caps[1]!.domain()).toEqual([2, 4]);
    expect(updates[1]).toEqual([[2, 4]]);
    caps[1]!.reset();
    expect(caps[0]!.domain()).toBe(null);
    group.destroy();
    caps[0]!.setDomain([5, 6]);
    expect(caps[1]!.domain()).toBe(null);
  });
});

describe('root and family entry points', () => {
  it('the root and leaf line charts behave the same with an explicit empty feature list', async () => {
    expect(typeof root.line).toBe('function');
    expect(typeof lineLeaf.line).toBe('function');
    const doc = new FakeDocument();
    const options = { data: { x: [0, 1], series: [{ name: 'Value', values: [2, 3] }] } };
    const rootChart = root.line(el(doc), options, { features: [] });
    const leafChart = lineLeaf.line(el(doc), options, { features: [] });
    try {
      await Promise.all([rootChart.ready, leafChart.ready]);
      for (const chart of [rootChart, leafChart]) {
        expect(toCsv(chart)).toBe('X,Value\r\n0,2\r\n1,3\r\n');
        const svg = internalsOf(chart)!.svg as unknown as FakeNode;
        expect(svg.listeners.has('pointermove')).toBe(false);
      }
    } finally {
      rootChart.destroy();
      leafChart.destroy();
    }
  });

  it('shares drivers and family re-exports with the leaves', () => {
    expect(root.lineDriver).toBe(lineLeaf.lineDriver);
    expect(root.zoom).toBe(zoom);
    expect(cartesianFamily.cartesian).toBe(cartesianLeaf.cartesian);
    expect(cartesianFamily.line).toBe(lineLeaf.line);
    expect(financeFamily.candlestick).toBe(candlestickLeaf.candlestick);
    expect(spatialFamily.heatmap).toBe(heatmapLeaf.heatmap);
    expect(spatialFamily.bubble).toBe(bubbleLeaf.bubble);
    expect(hierarchyFamily.treemap).toBe(treemapLeaf.treemap);
    expect(hierarchyFamily.sunburst).toBe(sunburstLeaf.sunburst);
    for (const name of ['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'mount', 'tooltip', 'zoom', 'stream', 'timeAxis', 'fromRows', 'styles', 'installStyles'])
      expect(typeof (root as Record<string, unknown>)[name]).toBe('function');
    // Internal helpers stay off the root.
    for (const name of ['acceptedData', 'ownSvg', 'deltaAccepted', 'internalsOf', 'onZoomDomain'])
      expect((root as Record<string, unknown>)[name]).toBeUndefined();
  });
});

describe('built-in driver tables under the CSV formatter', () => {
  const sink = { report: () => {} };
  const csvTable = <O, S, P>(driver: ChartDriver<O, S, P>, options: NoInfer<O>) => {
    const result = driver.prepare(options, sink);
    if (!result.ok) throw new Error(`${driver.kind} rejected fixture`);
    return (driver as unknown as TableDriver<O, S, P>).table(result.state, 0, 100, rawNumber);
  };

  it('scatter keeps full double precision that display text rounds', () => {
    const page = csvTable(scatterDriver, { series: [{ name: 'S', x: [0.1 + 0.2, 1e-9], y: [123456.789012345, -0] }] });
    expect(page.columns).toEqual(['Series', 'X', 'Y']);
    const xs = page.rows.map((r) => r[1]);
    expect(xs).toContain('0.30000000000000004');
    expect(page.rows.flat()).toContain('123456.789012345');
  });

  it('bar keeps categorical labels and both signed stack totals', () => {
    const page = csvTable(barDriver, { categories: ['January', 'February'], series: [{ name: 'A', values: [4.25, -3] }, { name: 'B', values: [-2, 6.5] }], mode: 'stacked' });
    expect(page.columns).toEqual(['Category', 'A', 'B', 'Stack']);
    expect(page.rows[0]!.slice(0, 3)).toEqual(['January', '4.25', '-2']);
    expect(page.rows[0]![3]).toContain('4.25');
    expect(page.rows[0]![3]).toContain('-2');
    expect(page.rows[1]!.slice(0, 3)).toEqual(['February', '-3', '6.5']);
  });
});

describe('axylo/export toSvgString url() and clip-path', () => {
  // A minimal serializer stub around a mounted chart's svg: computed styles are supplied per element.
  const run = (computed: Record<string, string>, url = 'https://app.test/page?q=1#top') => {
    const doc = new FakeDocument();
    const host = el(doc);
    const chart = mount(host, alignedDriver, { options: aligned([1], [1]) });
    const svg = internalsOf(chart)!.svg;
    const out = new Map<string, string>();
    const copy = { getAttribute: () => null, setAttribute: (k: string, v: string) => out.set(k, v), removeAttribute: () => {}, style: { length: 0, removeProperty: () => {} }, querySelectorAll: () => [] };
    Object.assign(svg, { cloneNode: () => copy, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0 }) });
    Object.assign(doc, { URL: url });
    doc.defaultView.getComputedStyle = () => ({ getPropertyValue: (n: string) => computed[n] ?? '' });
    doc.defaultView.XMLSerializer = class { serializeToString() { return [...out].map(([k, v]) => `${k}=${v}`).join(';'); } };
    const text = toSvgString(chart);
    chart.destroy();
    return text;
  };

  it('turns same-document paint and class-driven clip-path into fragments, keeps external and fragment-only refs', () => {
    const text = run({ fill: 'url("https://app.test/page?q=1#grad")', stroke: 'url("https://cdn.test/sprite.svg#g")', 'clip-path': 'url("https://app.test/page?q=1#clip")', opacity: '0.5' });
    expect(text).toContain('fill=url(#grad)');
    expect(text).toContain('clip-path=url(#clip)');
    expect(text).toContain('stroke=url("https://cdn.test/sprite.svg#g")');
    expect(text).toContain('opacity=0.5');
    expect(run({ fill: 'url(#local)' })).toContain('fill=url(#local)');
  });

  it('bakes inherited computed paint over an inline style', () => {
    expect(run({ fill: 'rgb(1, 2, 3)' })).toContain('fill=rgb(1, 2, 3)');
  });
});

// XMLSerializer writes character data as the DOM holds it, escaping only markup (DOM Parsing and Serialization,
// "serializing a Text node" without the require-well-formed flag). XML 1.0 production [2] Char excludes the C0
// controls other than tab, line feed and carriage return, and U+FFFE/U+FFFF, so a label holding one serialized
// into a file no XML parser accepts: the .svg does not open and the PNG image never loads.
describe('axylo/export toSvgString with labels XML cannot spell', () => {
  const NOT_XML_CHAR = /[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/;
  const run = (serialized: string) => {
    const doc = new FakeDocument();
    const host = el(doc);
    const chart = mount(host, alignedDriver, { options: aligned([1], [1]) });
    const svg = internalsOf(chart)!.svg;
    const copy = { getAttribute: () => null, setAttribute: () => {}, removeAttribute: () => {}, style: { length: 0, removeProperty: () => {} }, querySelectorAll: () => [] };
    Object.assign(svg, { cloneNode: () => copy, querySelectorAll: () => [], getBoundingClientRect: () => ({ width: 0, height: 0 }) });
    doc.defaultView.getComputedStyle = () => ({ getPropertyValue: () => '' });
    doc.defaultView.XMLSerializer = class { serializeToString() { return serialized; } };
    try {
      return toSvgString(chart);
    } finally {
      chart.destroy();
    }
  };

  it('drops the characters, reads a soft line break as a space, and leaves the rest of the file alone', () => {
    const text = run('<svg aria-label="Revenue\x0Bby region\x01"><text>North\x0BEast</text><text>South\x0CWest</text><text>Padded\0\0</text><text>Field\x1FSep</text><text>Edge\uFFFE\uFFFF</text><text>Tab\tline\r\n&amp; é 😀 \x7F</text></svg>');
    expect(NOT_XML_CHAR.test(text)).toBe(false);
    expect(text).toBe('<svg aria-label="Revenue by region"><text>North East</text><text>South West</text><text>Padded</text><text>FieldSep</text><text>Edge</text><text>Tab\tline\r\n&amp; é 😀 \x7F</text></svg>');
  });
});

// A chart in a hidden tab or a collapsed panel has no layout box (`display: none` measures 0 x 0). Drivers
// write `viewBox="0 0 width height"` when they draw, and the ones that keep their last paint at 0 x 0 still
// carry it. Export uses the box when there is one and that drawn size when there is none.
describe('axylo/export size of a chart without layout', () => {
  const run = async (box: { width: number; height: number }, viewBox: string | null, scale?: number, encodes = true) => {
    const doc = new FakeDocument();
    const host = el(doc);
    const chart = mount(host, alignedDriver, { options: aligned([1], [1]) });
    const svg = internalsOf(chart)!.svg;
    if (viewBox !== null) svg.setAttribute('viewBox', viewBox);
    const out = new Map<string, string>();
    const copy = { getAttribute: (k: string) => out.get(k) ?? null, setAttribute: (k: string, v: string) => out.set(k, v), removeAttribute: () => {}, style: { length: 0, removeProperty: () => {} }, querySelectorAll: () => [] };
    Object.assign(svg, { cloneNode: () => copy, querySelectorAll: () => [], getBoundingClientRect: () => box });
    const canvas = { width: 0, height: 0, drawn: [] as number[], getContext: () => ({ drawImage: (_i: unknown, ...at: number[]) => { canvas.drawn = at; } }), toBlob: (done: (b: Blob | null) => void) => done(encodes ? new Blob(['png']) : null) };
    const urls: string[] = [];
    Object.assign(doc, { createElement: (tag: string) => (tag === 'canvas' ? canvas : new FakeNode(tag, doc)) });
    Object.assign(doc.defaultView, {
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      XMLSerializer: class { serializeToString() { return ''; } },
      URL: { createObjectURL: () => { urls.push('blob:1'); return 'blob:1'; }, revokeObjectURL: () => { urls.pop(); } },
      Image: class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(v: string) { if (v) queueMicrotask(() => this.onload?.()); } },
    });
    try {
      await exportPng(chart, scale === undefined ? {} : { scale });
      toSvgString(chart);
      return { canvas: [canvas.width, canvas.height], drawn: canvas.drawn, width: out.get('width'), height: out.get('height'), urls: urls.length };
    } finally {
      chart.destroy();
    }
  };

  it('a hidden chart exports at the size it was drawn at, not as a 1 x 1 image', async () => {
    const hidden = await run({ width: 0, height: 0 }, '0 0 640 360');
    // Default scale is 2 device pixels per CSS pixel.
    expect(hidden.canvas).toEqual([1280, 720]);
    expect(hidden.drawn).toEqual([0, 0, 1280, 720]);
    // The standalone file states its size, so an image decoder has intrinsic dimensions to rasterise.
    expect([hidden.width, hidden.height]).toEqual(['640', '360']);
    expect(hidden.urls).toBe(0);
    expect((await run({ width: 0, height: 0 }, '0,0,300.5,150', 1)).canvas).toEqual([301, 150]);
  });

  it('a scale that is not a finite positive number falls back to 2 instead of sizing the canvas to Infinity', async () => {
    for (const scale of [Infinity, -Infinity, NaN, 0, -1]) {
      expect((await run({ width: 400, height: 300 }, null, scale)).canvas, String(scale)).toEqual([800, 600]);
    }
  });

  it('a canvas the browser refuses to encode says how big it was asked to be', async () => {
    await expect(run({ width: 400, height: 300 }, null, 100, false)).rejects.toThrow(/encoding failed \(canvas 40000 x 30000 px/);
  });

  it('a laid-out chart keeps exporting its CSS box', async () => {
    const shown = await run({ width: 400, height: 300 }, '0 0 640 360');
    expect(shown.canvas).toEqual([800, 600]);
    expect([shown.width, shown.height]).toEqual(['400', '300']);
  });

  it('a chart with neither a box nor a drawn size still resolves, at the 1 px floor, and writes no size', async () => {
    for (const viewBox of [null, '', '0 0 0 0', '0 0 NaN 10', 'none']) {
      const none = await run({ width: 0, height: 0 }, viewBox);
      expect(none.canvas, String(viewBox)).toEqual([1, 1]);
      expect([none.width, none.height], String(viewBox)).toEqual([undefined, undefined]);
    }
  });
});
