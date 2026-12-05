// Node fake-DOM tests for the axylo/shell runtime (M1-A). Expected values follow the M1-A requirements.
import sizeCaps from '../../../scripts/size-caps.json' with { type: 'json' };
import { describe, expect, it, vi, afterEach } from 'vitest';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { mount } from '../src/shell/index';
import { servicesFor } from '../src/shell/services';
import type { ChartDriver, DiagnosticSink, NavigationResult, ShellHost } from '../src/shell/contracts';
import { lookupOf } from '../src/shell/runtime';
import { createSkeleton } from '../src/shell/dom';
import { clampPage } from '../src/shell/table';
import fc from 'fast-check';

const { sourceGzip9Bytes } = sizeCaps;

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
  append(...nodes: FakeNode[]): void { for (const n of nodes) { n.parentNode = this; this.children.push(n); } }
  replaceChildren(...nodes: FakeNode[]): void { for (const c of this.children) c.parentNode = null; this.children = []; this.append(...nodes); }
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
      ResizeObserver: class { private active = false; constructor(_cb: unknown) {} observe() { if (!this.active) doc.observers++; this.active = true; } unobserve() {} disconnect() { if (this.active) doc.observers--; this.active = false; } },
      MutationObserver: class { private active = false; constructor(_cb: unknown) {} observe() { if (!this.active) doc.observers++; this.active = true; } disconnect() { if (this.active) doc.observers--; this.active = false; } },
    };
  }
  createElement(tag: string): FakeNode { return new FakeNode(tag, this); }
  createElementNS(_ns: string, tag: string): FakeNode { return new FakeNode(tag, this); }
}

interface State { values: number[]; root: number }
interface Opts { values: number[] }
function makeDriver(doc: FakeDocument, extra: Partial<ChartDriver<Opts, State, number, number>> = {}) {
  const calls = { prepare: 0, render: 0, lookup: 0, patch: 0 };
  const driver: ChartDriver<Opts, State, number, number> = {
    kind: 'test',
    prepare: (o, sink: DiagnosticSink) => {
      calls.prepare++;
      if (o.values.length === 0) { sink.report({ code: 'AX100', severity: 'error' }); return { ok: false }; }
      return { ok: true, state: { values: o.values, root: 0 }, dirty: 1 };
    },
    measureAndRender: () => { calls.render++; doc.log.push('write'); },
    summary: (s) => `${s.values.length} points, last ${s.values[s.values.length - 1]}`,
    readPoint: (s, i) => (i >= 0 && i < s.values.length ? { index: i, point: s.values[i]!, text: `point ${i}: ${s.values[i]}` } : null),
    navigate: (s, i, key): NavigationResult => (key === 'ArrowRight' ? Math.min(s.values.length - 1, i + 1) : key === 'Enter' ? { focus: i, select: true, rootChanged: true, dirtyMask: 1 } : key === 'Escape' ? { focus: 0, rootChanged: true } : i),
    table: (s, page, size) => ({ columns: ['i', 'v'], rows: s.values.slice(page * size, page * size + size).map((v, i) => [String(i), String(v)]), page, pageSize: size, total: s.values.length }),
    createLookup: () => { calls.lookup++; return { hit: () => ({ index: 0, distance: 0 }) }; },
    ...extra,
  };
  return { driver, calls };
}
const host = (doc: FakeDocument) => doc.createElement('div') as unknown as HTMLElement;
const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => { vi.useRealTimers(); });

describe('shell runtime', () => {
  it('batches frame-1 reads before writes across 24 charts and resolves ready in the creating task', async () => {
    const doc = new FakeDocument();
    const charts = Array.from({ length: 24 }, () => { const { driver } = makeDriver(doc); return mount(host(doc), driver, { options: { values: [1, 2] } }); });
    let resolved = 0;
    for (const c of charts) void c.ready.then(() => resolved++);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(resolved).toBe(24);
    expect(doc.reads).toBe(1);
    expect(doc.log.lastIndexOf('style')).toBeLessThan(doc.log.indexOf('write'));
    expect(doc.log.filter((l) => l === 'write')).toHaveLength(24);
    for (const c of charts) c.destroy();
  });

  it('createSkeleton builds exactly the five frame-1 shell elements with no empty wrappers', () => {
    const doc = new FakeDocument();
    const s = createSkeleton(doc as unknown as Document, 'line', 'summary text') as unknown as Record<string, FakeNode>;
    const root = new FakeNode('div', doc);
    root.append(s.figure!);
    expect(root.count()).toBe(5);
    expect(s.figure!.children.map((c) => c.tagName)).toEqual(['p', 'div', 'div']);
    expect(s.stage!.children).toEqual([s.svg]);
    expect(s.svg!.getAttribute('tabindex')).toBe('0');
    expect(s.live!.getAttribute('aria-live')).toBe('polite');
    expect(s.summary!.textContent).toBe('summary text');
    expect(s.figure!.getAttribute('aria-describedby')).toBe(s.summary!.id);
  });

  it('frame-1 skeleton has at most 10 shell elements and no table', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver } = makeDriver(doc);
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1, 2, 3] } });
    await chart.ready;
    expect(el.count()).toBeLessThanOrEqual(10);
    expect(el.find('table')).toHaveLength(0);
    const p = el.find('p')[0]!;
    expect(p.textContent).toBe('3 points, last 3');
    expect(el.find('figure')[0]!.getAttribute('aria-describedby')).toBe(p.id);
    expect(p.id).toMatch(/^axylo-s-\d+$/);
    chart.destroy();
  });

  it('rejected prepare on update rolls back atomically and still delivers the diagnostic', async () => {
    const doc = new FakeDocument();
    const { driver, calls } = makeDriver(doc);
    const chart = mount(host(doc), driver, { options: { values: [1, 2] } });
    await chart.ready;
    const renders = calls.render;
    chart.update({ values: [] });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.render).toBe(renders);
    expect(chart.diagnostics().map((d) => d.code)).toEqual(['AX100']);
    chart.focus(1);
    expect(chart.readout()?.point).toBe(2);
    chart.destroy();
  });

  it('initial rejection throws, destroy before ready rejects ready', async () => {
    const doc = new FakeDocument();
    const { driver } = makeDriver(doc);
    expect(() => mount(host(doc), driver, { options: { values: [] } })).toThrow(/rejected/);
    const chart = mount(host(doc), driver, { options: { values: [1] } });
    chart.destroy();
    await expect(chart.ready).rejects.toThrow(/destroyed before ready/);
    expect(servicesFor(doc as unknown as Document).counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
  });

  it('patchFast true skips prepare, render and lookup and throttles the summary; false falls back to next()', async () => {
    vi.useFakeTimers();
    const doc = new FakeDocument();
    let accept = true;
    const { driver, calls } = makeDriver(doc, { patchFast: (s, d) => { calls.patch++; if (accept) s.values.push(d); return accept; } });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await vi.advanceTimersByTimeAsync(0);
    await chart.ready;
    const base = { ...calls };
    const el = (h.element as unknown as FakeNode);
    const [summary, live] = [el.find('p')[0]!, el.find('div').at(-1)!];
    const next = vi.fn(() => ({ values: [9] }));
    for (let i = 0; i < 60; i++) h.submit(i, next);
    expect(calls.prepare).toBe(base.prepare);
    expect(calls.render).toBe(base.render);
    expect(calls.lookup).toBe(0);
    expect(next).not.toHaveBeenCalled();
    expect(summary.textContent).toBe('1 points, last 1');
    expect(live.textContent).toBe('');
    // Leading update after the burst, then at most one per second with a trailing update.
    await vi.advanceTimersByTimeAsync(0);
    expect(summary.textContent).toBe('61 points, last 59');
    h.submit(100, next);
    await vi.advanceTimersByTimeAsync(500);
    expect(summary.textContent).toBe('61 points, last 59');
    await vi.advanceTimersByTimeAsync(600);
    expect(summary.textContent).toBe('62 points, last 100');
    accept = false;
    h.submit(1, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(calls.prepare).toBe(base.prepare + 1);
    // A pending full render blocks the fast path so patched DOM is not overwritten.
    accept = true;
    const patches = calls.patch;
    h.submit(2, next);
    expect(calls.patch).toBe(patches);
    expect(live.textContent).toBe('');
    chart.destroy();
  });

  it('builds the lookup lazily and invalidates it when state changes', async () => {
    const doc = new FakeDocument();
    const { driver, calls } = makeDriver(doc);
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await chart.ready;
    chart.update({ values: [1, 2] });
    chart.resize(10, 10);
    expect(calls.lookup).toBe(0);
    const a = lookupOf(h);
    expect(lookupOf(h)).toBe(a);
    expect(calls.lookup).toBe(1);
    chart.update({ values: [3] });
    lookupOf(h);
    expect(calls.lookup).toBe(2);
    chart.destroy();
  });

  it('installs capabilities, cleans up in reverse once even if a cleanup throws, and rolls back partial setup', () => {
    const doc = new FakeDocument();
    const { driver } = makeDriver(doc);
    const order: string[] = [];
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [
      { id: 'a', setup: () => ({ capability: { x: 1 }, cleanup: () => order.push('a') }) },
      { id: 'b', setup: () => () => { order.push('b'); throw new Error('b'); } },
      { id: 'c', setup: () => ({ capability: 3, cleanup: () => order.push('c') }) },
    ] as const });
    expect(chart.a.x).toBe(1);
    expect(chart.c).toBe(3);
    expect(Object.getOwnPropertyDescriptor(chart, 'a')?.writable).toBe(false);
    expect(() => chart.destroy()).toThrow('b');
    chart.destroy();
    expect(order).toEqual(['c', 'b', 'a']);
    const rolled: string[] = [];
    expect(() => mount(host(doc), driver, { options: { values: [1] }, features: [
      { id: 'x', setup: () => () => rolled.push('x') },
      { id: 'y', setup: () => { throw new Error('y'); } },
    ] })).toThrow('y');
    expect(rolled).toEqual(['x']);
  });

  it('rejects duplicate and base-colliding ids before any setup', () => {
    const doc = new FakeDocument();
    const { driver } = makeDriver(doc);
    for (const ids of [['p', 'p'], ['p', 'destroy']]) {
      const setup = vi.fn();
      const reports: string[] = [];
      const features = ids.map((id) => ({ id, setup })) as { id: string; setup: () => void }[];
      expect(() => mount(host(doc), driver, { options: { values: [1] }, features, sink: { report: (d) => reports.push(d.code) } })).toThrow();
      expect(setup).not.toHaveBeenCalled();
      expect(reports).toEqual(['AX199']);
    }
  });

  it('keyboard navigation announces, selects, re-renders on root change, and the table opens and closes', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver, calls } = makeDriver(doc);
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [5, 6, 7] } });
    await chart.ready;
    const svg = el.find('svg')[0]!;
    const live = el.find('div').at(-1)!;
    const focus: unknown[] = [], select: unknown[] = [];
    chart.on('focus', (d) => focus.push(d));
    chart.on('select', (d) => select.push(d));
    svg.dispatch('keydown', 'ArrowRight');
    expect(live.textContent).toBe('point 0: 5');
    svg.dispatch('keydown', 'ArrowRight');
    expect(chart.readout()?.index).toBe(1);
    const renders = calls.render;
    svg.dispatch('keydown', 'Enter');
    expect(select).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.render).toBe(renders + 1);
    svg.dispatch('keydown', 'Escape');
    expect(chart.readout()?.index).toBe(0);
    expect(focus.length).toBeGreaterThanOrEqual(3);
    chart.openTable();
    expect(el.find('table')).toHaveLength(1);
    // The first column is a row header (th scope=row); the rest are data cells.
    expect(el.find('th').filter((th) => th.getAttribute('scope') === 'row').map((t) => t.textContent)).toEqual(['0', '1', '2']);
    expect(el.find('td').map((t) => t.textContent)).toEqual(['5', '6', '7']);
    chart.closeTable();
    expect(el.find('table')).toHaveLength(0);
    expect(doc.activeElement).toBe(svg);
    chart.destroy();
  });

  it('the table pages 100 rows, clamps, keeps focus while paging, follows updates, and returns focus on close', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver } = makeDriver(doc);
    const values = Array.from({ length: 250 }, (_, i) => i);
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values } });
    await chart.ready;
    const shellCount = el.count();
    chart.openTable(99);
    // 250 rows at 100 per page: page 99 clamps to the last page, which holds rows 200..249.
    expect(el.find('tr')).toHaveLength(1 + 50);
    expect(el.find('caption')).toHaveLength(1);
    expect(el.find('th').every((th) => th.getAttribute('scope') === 'col' || th.getAttribute('scope') === 'row')).toBe(true);
    expect(el.find('th').filter((th) => th.getAttribute('scope') === 'row')).toHaveLength(50);
    const region = el.find('div').find((d) => d.className === 'axylo-table-scroll')!;
    expect(region.getAttribute('role')).toBe('region');
    expect((region as unknown as { tabIndex: number }).tabIndex).toBe(0);
    expect(el.find('span')[0]!.textContent).toBe('3 / 3');
    const previous = () => el.find('button').find((b) => b.textContent === 'Previous')!;
    previous().focus();
    previous().dispatch('click');
    expect(el.find('span')[0]!.textContent).toBe('2 / 3');
    expect(el.find('tr')).toHaveLength(1 + 100);
    expect(doc.activeElement).toBe(previous());
    previous().dispatch('click');
    // Previous is disabled on the first page, so focus moves to the scroll region rather than being lost.
    expect(previous().disabled).toBe(true);
    expect(doc.activeElement?.className).toBe('axylo-table-scroll');
    chart.openTable(1);
    chart.update({ values: values.slice(0, 120) });
    await new Promise((r) => setTimeout(r, 30));
    expect(el.find('table')).toHaveLength(1);
    expect(el.find('span')[0]!.textContent).toBe('2 / 2');
    expect(el.find('tr')).toHaveLength(1 + 20);
    chart.update({ values: [1, 2] });
    await new Promise((r) => setTimeout(r, 30));
    expect(el.find('span')[0]!.textContent).toBe('1 / 1');
    el.find('button').find((b) => b.textContent === 'Close')!.dispatch('click');
    expect(el.find('table')).toHaveLength(0);
    expect(el.count()).toBe(shellCount);
    expect(doc.activeElement).toBe(el.find('svg')[0]);
    chart.destroy();
  });

  it('100 mount/destroy cycles leave no listeners, observers or subscribers', async () => {
    const doc = new FakeDocument();
    const { driver } = makeDriver(doc);
    for (let i = 0; i < 100; i++) {
      const chart = mount(host(doc), driver, { options: { values: [1] } });
      if (i % 2) await chart.ready;
      chart.destroy();
    }
    expect(doc.activeListeners).toBe(0);
    expect(doc.observers).toBe(0);
    expect(servicesFor(doc as unknown as Document).counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    await tick();
  });

  it('bare import is 0 bytes in both flavours and the full runtime is within its gzip-9 cap', async () => {
    const entry = path.resolve(__dirname, '../src/shell/index.ts');
    for (const dev of ['true', 'false']) {
      const bare = await build({ stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: path.dirname(entry), loader: 'ts' }, bundle: true, format: 'esm', write: false, minify: dev === 'false', ignoreAnnotations: true, define: { __DEV__: dev } });
      expect(bare.outputFiles[0]!.contents.length).toBe(0);
    }
    const full = await build({ stdin: { contents: `export { mount } from ${JSON.stringify(entry)};`, resolveDir: path.dirname(entry), loader: 'ts' }, bundle: true, format: 'esm', write: false, minify: true, define: { __DEV__: 'false' } });
    const text = full.outputFiles[0]!.text;
    const gz = gzipSync(text, { level: 9 }).length;
    console.log(`shell prod raw ${text.length} B, gz9 ${gz} B`);
    expect(gz).toBeLessThanOrEqual(sourceGzip9Bytes['axylo/shell']);
    expect(text).not.toContain('style.css');
  });
});

describe('shell focus, streaming and lookup repairs', () => {
  const settle = () => new Promise((r) => setTimeout(r, 40));
  const DIRTY_FOCUS = 8;

  it('a focus move, by key or by chart.focus(index), schedules a DIRTY_FOCUS paint', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const masks: number[] = [];
    const { driver } = makeDriver(doc, { measureAndRender: (_s, _e, _r, m) => { masks.push(m); } });
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [5, 6, 7] } });
    await chart.ready;
    masks.length = 0;
    el.find('svg')[0]!.dispatch('keydown', 'ArrowRight');
    await settle();
    expect(masks).toEqual([DIRTY_FOCUS]);
    masks.length = 0;
    chart.focus(2);
    await settle();
    expect(chart.readout()?.index).toBe(2);
    expect(masks).toEqual([DIRTY_FOCUS]);
    chart.destroy();
  });

  it('numeric Enter and Space select a readable point with one reading; hierarchy objects keep their own flags', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    let reads = 0;
    const { driver } = makeDriver(doc, {
      navigate: (s, i, key) => (key === 'ArrowRight' ? Math.min(s.values.length - 1, i + 1) : i),
    });
    const counted = { ...driver, readPoint: (s: State, i: number) => { reads++; return driver.readPoint(s, i); } };
    const chart = mount(el as unknown as HTMLElement, counted, { options: { values: [5, 6] } });
    await chart.ready;
    const svg = el.find('svg')[0]!;
    const select: unknown[] = [], focus: unknown[] = [];
    chart.on('select', (d) => select.push(d));
    chart.on('focus', (d) => focus.push(d));
    svg.dispatch('keydown', 'Enter');
    expect(select).toEqual([]); // index -1 has no reading, so nothing is activated
    reads = 0;
    svg.dispatch('keydown', 'ArrowRight');
    expect(reads).toBe(1);
    expect(focus).toHaveLength(1);
    reads = 0;
    svg.dispatch('keydown', 'Enter');
    svg.dispatch('keydown', ' ');
    expect(reads).toBe(2);
    expect(select).toEqual([{ index: 0, point: 5, text: 'point 0: 5' }, { index: 0, point: 5, text: 'point 0: 5' }]);
    svg.dispatch('keydown', 'Home');
    expect(select).toHaveLength(2);
    chart.destroy();

    // Hierarchy: an explicit select:false on Enter is honored; a root change moves focus and repaints data.
    const el2 = host(doc) as unknown as FakeNode;
    const masks: number[] = [];
    const { driver: tree } = makeDriver(doc, {
      navigate: (_s, i, key): NavigationResult => (key === 'Enter' ? { focus: i, select: false } : key === 'Escape' ? { focus: 1, select: true, rootChanged: true } : 0),
      measureAndRender: (_s, _e, _r, m) => { masks.push(m); },
    });
    const c2 = mount(el2 as unknown as HTMLElement, tree, { options: { values: [5, 6] } });
    await c2.ready;
    const sel2: unknown[] = [];
    c2.on('select', (d) => sel2.push(d));
    const svg2 = el2.find('svg')[0]!;
    svg2.dispatch('keydown', 'ArrowDown');
    svg2.dispatch('keydown', 'Enter');
    expect(sel2).toEqual([]);
    masks.length = 0;
    svg2.dispatch('keydown', 'Escape');
    expect(sel2).toEqual([{ index: 1, point: 6, text: 'point 1: 6' }]);
    await settle();
    expect(masks[0]! & 1).toBe(1);
    c2.destroy();
  });

  it('submit tries patchFast behind a size-only repaint and evaluates next only on decline', async () => {
    const doc = new FakeDocument();
    const { driver, calls } = makeDriver(doc, { patchFast: (s, d) => { calls.patch++; s.values.push(d); return true; } });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await chart.ready;
    chart.resize(50, 50);
    const next = vi.fn(() => ({ values: [9] }));
    const prepares = calls.prepare;
    h.submit(2, next);
    expect(calls.patch).toBe(1);
    expect(next).not.toHaveBeenCalled();
    expect(calls.prepare).toBe(prepares);
    chart.destroy();
  });

  it('deltas before the first paint or behind a pending update are kept and applied in order after it', async () => {
    const doc = new FakeDocument();
    const order: string[] = [];
    const { driver, calls } = makeDriver(doc, {
      patchFast: (s, d) => { order.push(`patch ${d}`); s.values.push(d); return true; },
      measureAndRender: () => { order.push('render'); },
    });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    const next = vi.fn(() => ({ values: [9] }));
    h.submit(2, next);
    h.submit(3, next);
    await chart.ready;
    expect(order).toEqual(['render', 'patch 2', 'patch 3']);
    expect(next).not.toHaveBeenCalled();
    chart.update({ values: [4] });
    h.submit(5, next);
    expect(order).toHaveLength(3);
    await settle();
    expect(order.slice(3)).toEqual(['render', 'patch 5']);
    expect(next).not.toHaveBeenCalled();
    expect(calls.prepare).toBe(2);
    chart.destroy();
  });

  it('queued declined deltas replay FIFO, each through its own options, pausing for each fallback render', async () => {
    const doc = new FakeDocument();
    const { driver, calls } = makeDriver(doc, { patchFast: () => false });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    const first = vi.fn(() => ({ values: [1, 2] }));
    const last = vi.fn(() => ({ values: [1, 2, 3] }));
    h.submit(2, first);
    h.submit(3, last);
    await chart.ready;
    // The first submission's own options are adopted; replay of the second waits for that fallback render.
    expect(first).toHaveBeenCalledTimes(1);
    await settle();
    expect(last).toHaveBeenCalledTimes(1);
    expect(calls.prepare).toBe(3);
    expect((h.element as unknown as FakeNode).find('p')[0]!.textContent).toBe('3 points, last 3');
    chart.destroy();
  });

  it('streams never write the live region', async () => {
    vi.useFakeTimers();
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver } = makeDriver(doc, { patchFast: (s, d) => { s.values.push(d); return true; } });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await vi.advanceTimersByTimeAsync(0);
    const live = el.find('div').at(-1)!;
    let writes = 0;
    Object.defineProperty(live, 'textContent', { get: () => '', set: () => { writes++; } });
    for (let i = 0; i < 120; i++) { h.submit(i, () => ({ values: [0] })); await vi.advanceTimersByTimeAsync(16); }
    expect(writes).toBe(0);
    chart.destroy();
  });

  it('the svg takes pointer events back from the shipped rule and focuses on pointerdown', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver } = makeDriver(doc);
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1] } });
    await chart.ready;
    const svg = el.find('svg')[0]!;
    expect(doc.activeElement).not.toBe(svg);
    svg.dispatch('pointerdown');
    expect(doc.activeElement).toBe(svg);
    chart.destroy();
  });

  it('opening or turning to page 2 formats only that page, and an out-of-range page is fetched once more at the last page', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const pages: number[] = [];
    const base = makeDriver(doc).driver.table;
    const { driver } = makeDriver(doc, { table: (s, p, n) => { pages.push(p); return base(s, p, n); } });
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: Array.from({ length: 250 }, (_, i) => i) } });
    await chart.ready;
    chart.openTable(2);
    expect(pages).toEqual([2]);
    expect(el.find('span')[0]!.textContent).toBe('3 / 3');
    pages.length = 0;
    el.find('button').find((b) => b.textContent === 'Previous')!.dispatch('click');
    expect(pages).toEqual([1]);
    expect(el.find('span')[0]!.textContent).toBe('2 / 3');
    pages.length = 0;
    // This driver does not clamp, so page 99 is followed by exactly one fetch of the last page (2).
    chart.openTable(99);
    expect(pages).toEqual([99, 2]);
    expect(el.find('tr')).toHaveLength(1 + 50);
    chart.destroy();
  });

  it('clampPage keeps any page inside [0, last page], flooring it and sending NaN to 0', () => {
    fc.assert(fc.property(fc.double(), fc.double(), fc.integer({ min: 1, max: 1000 }), (page, total, size) => {
      // The spec'd clamp: floor, NaN to 0, never below 0, never past the last page (page 0 when there are none).
      const reference = Math.min(Math.max(0, Math.floor(page) || 0), Math.max(0, Math.ceil(total / size) - 1));
      expect(Object.is(clampPage(page, total, size), reference) || clampPage(page, total, size) === reference).toBe(true);
    }));
    expect(clampPage(99, 250, 100)).toBe(2);
    expect(clampPage(-1, 250, 100)).toBe(0);
    expect(clampPage(1.7, 250, 100)).toBe(1);
    expect(clampPage(Number.NaN, 250, 100)).toBe(0);
    expect(clampPage(3, 0, 100)).toBe(0);
  });

  it('table refreshes keep the scroller, pager and focus connected', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    const { driver } = makeDriver(doc);
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: Array.from({ length: 250 }, (_, i) => i) } });
    await chart.ready;
    chart.openTable(0);
    const region = el.find('div').find((d) => d.className === 'axylo-table-scroll')!;
    const pager = el.find('div').find((d) => d.className === 'axylo-pager')!;
    const next = el.find('button').find((b) => b.textContent === 'Next')!;
    expect(doc.activeElement).toBe(region);
    next.dispatch('click');
    chart.update({ values: Array.from({ length: 220 }, (_, i) => i) });
    await new Promise((r) => setTimeout(r, 30));
    expect(el.find('div').find((d) => d.className === 'axylo-table-scroll')).toBe(region);
    expect(el.find('div').find((d) => d.className === 'axylo-pager')).toBe(pager);
    expect(el.find('button').find((b) => b.textContent === 'Next')).toBe(next);
    expect(el.find('span')[0]!.textContent).toBe('2 / 3');
    region.focus();
    chart.openTable(2);
    expect(doc.activeElement).toBe(region);
    expect(el.find('table')).toHaveLength(1);
    chart.destroy();
  });

  it('fast patches with an open table do zero prepares or full renders and one coalesced table refresh', async () => {
    const doc = new FakeDocument();
    const el = host(doc) as unknown as FakeNode;
    let tables = 0;
    const base = makeDriver(doc).driver.table;
    const { driver, calls } = makeDriver(doc, {
      patchFast: (s, d) => { calls.patch++; s.values.push(d); return true; },
      table: (s, p, n) => { tables++; return base(s, p, n); },
    });
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await chart.ready;
    chart.openTable();
    const region = el.find('div').find((d) => d.className === 'axylo-table-scroll')!;
    const { prepare, render } = calls;
    tables = 0;
    for (let i = 2; i <= 6; i++) h.submit(i, () => { throw new Error('next must not run'); });
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.patch).toBe(5);
    expect(calls.prepare).toBe(prepare);
    expect(calls.render).toBe(render);
    expect(calls.lookup).toBe(0);
    expect(tables).toBe(1);
    expect(el.find('td').map((t) => t.textContent)).toEqual(['1', '2', '3', '4', '5', '6']);
    expect(el.find('div').find((d) => d.className === 'axylo-table-scroll')).toBe(region);
    chart.destroy();
  });

  it('lookupOf gives frozen-host plugins the lazy index and stales it on geometry changes', async () => {
    const doc = new FakeDocument();
    const { driver, calls } = makeDriver(doc);
    let h!: ShellHost<Opts, number, number>;
    const chart = mount(host(doc), driver, { options: { values: [1] }, features: [{ id: 'grab', setup: (x: ShellHost<Opts, number, number>) => { h = x; } }] });
    await chart.ready;
    expect(calls.lookup).toBe(0);
    const a = lookupOf(h);
    expect(a).not.toBeNull();
    expect(lookupOf(h)).toBe(a);
    chart.focus(0);
    await settle();
    expect(lookupOf(h)).toBe(a); // a focus-only repaint keeps geometry
    chart.resize(20, 20);
    await settle();
    expect(lookupOf(h)).not.toBe(a);
    expect(calls.lookup).toBe(2);
    expect(lookupOf({ chart, submit: () => {}, options: () => ({ values: [] }), element: host(doc), sink: { report() {} } })).toBeNull();
    chart.destroy();
  });
});

describe('shared scheduler phases', () => {
  it('cancels the queued frame when the last later job is cancelled, and a first frame does not steal it', async () => {
    const queued = new Map<number, () => void>();
    let next = 0;
    const cancelled: number[] = [];
    const view = {
      requestAnimationFrame: (cb: () => void) => { queued.set(++next, cb); return next; },
      cancelAnimationFrame: (id: number) => { cancelled.push(id); queued.delete(id); },
    };
    const doc = { defaultView: view } as unknown as Document;
    const services = servicesFor(doc);
    const order: string[] = [];
    const later = { read: () => order.push('later-read'), write: () => order.push('later-write'), fail: () => false };
    const first = { read: () => order.push('first-read'), write: () => order.push('first-write'), fail: () => false };
    services.schedule(later, false);
    services.schedule(first, true);
    await Promise.resolve();
    expect(order).toEqual(['first-read', 'first-write']);
    expect(queued.size).toBe(1);
    services.cancel(later);
    expect(cancelled).toEqual([1]);
    expect(queued.size).toBe(0);
    expect(services.counts().pending).toBe(0);
  });

  it('handles a failed read only after every sibling read, and does not re-report a consumed error', async () => {
    const doc = { defaultView: {} } as unknown as Document;
    const services = servicesFor(doc);
    const order: string[] = [];
    const boom = new Error('read failed');
    const bad = { read: () => { order.push('bad-read'); throw boom; }, write: () => order.push('bad-write'), fail: (e: unknown) => { order.push(e === boom ? 'bad-cleanup' : 'wrong'); return true; } };
    const sibling = { read: () => order.push('sibling-read'), write: () => order.push('sibling-write'), fail: () => false };
    services.schedule(bad, true);
    services.schedule(sibling, true);
    await Promise.resolve();
    expect(order).toEqual(['bad-read', 'sibling-read', 'bad-cleanup', 'sibling-write']);
  });

  // A fake DOM with connection state and live observer callbacks, for detach and shared-root tests.
  function liveDoc() {
    const doc = new FakeDocument();
    const mutations: (() => void)[] = [];
    const resizes: ((entries: { target: unknown; contentRect?: { width: number; height: number } }[]) => void)[] = [];
    const view = doc.defaultView;
    view.MutationObserver = class {
      cb: () => void;
      constructor(cb: () => void) { this.cb = cb; doc.observers++; }
      // Only the document-level watcher sees connection changes; theme observers see attribute changes.
      observe(target: unknown) { if (target === doc) mutations.push(this.cb); }
      disconnect() { doc.observers--; const i = mutations.indexOf(this.cb); if (i >= 0) mutations.splice(i, 1); }
    };
    view.ResizeObserver = class {
      cb: (typeof resizes)[number];
      constructor(cb: (typeof resizes)[number]) { this.cb = cb; doc.observers++; resizes.push(cb); }
      observe() {}
      unobserve() {}
      disconnect() { doc.observers--; resizes.splice(resizes.indexOf(this.cb), 1); }
    };
    const connected = new Set<FakeNode>();
    const node = () => {
      const n = doc.createElement('div') as FakeNode & { isConnected: boolean };
      Object.defineProperty(n, 'isConnected', { get: () => connected.has(n) });
      return n;
    };
    const setConnected = (n: FakeNode, on: boolean) => { if (on) connected.add(n); else connected.delete(n); for (const m of [...mutations]) m(); };
    return { doc, node, setConnected, mutations, resizes, services: servicesFor(doc as unknown as Document) };
  }
  const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };
  const swallow = () => { const h = () => {}; process.on('uncaughtException', h); return () => process.off('uncaughtException', h); };

  it('releases a chart that was attached and then detached, and keeps one mounted detached until it attaches and leaves', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const attached = node();
    setConnected(attached, true);
    const pending = node();
    const a = mount(attached as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    const b = mount(pending as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await Promise.all([a.ready, b.ready]);
    expect(services.counts()).toEqual({ size: 4, theme: 2, detach: 2, pending: 0 });
    setConnected(attached, false);
    expect(attached.find('figure')).toHaveLength(0);
    expect(services.counts()).toEqual({ size: 2, theme: 1, detach: 1, pending: 0 });
    // The detached-at-mount chart survives unrelated mutations, attaches, and is released only when it leaves.
    setConnected(pending, false);
    expect(pending.find('figure')).toHaveLength(1);
    setConnected(pending, true);
    expect(services.counts().detach).toBe(1);
    setConnected(pending, false);
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc.observers).toBe(0);
    expect(doc.activeListeners).toBe(0);
    a.destroy(); b.destroy();
  });

  it('shares one cache and invalidation fan-out across charts on a supplied ThemeRoot', async () => {
    const { doc, node, services } = liveDoc();
    let reads = 0, invalidations = 0;
    const root = { element: doc.documentElement as unknown as Element, read: () => { reads++; return { values: { '--axylo-stylesheet': '1' }, forcedColors: false }; }, invalidate: () => { invalidations++; } };
    const drivers = [makeDriver(doc), makeDriver(doc), makeDriver(doc)];
    const charts = drivers.map(({ driver }) => mount(node() as unknown as HTMLElement, driver, { options: { values: [1] }, theme: root }));
    await Promise.all(charts.map((c) => c.ready));
    expect(reads).toBe(1);
    const renders = drivers.map((d) => d.calls.render);
    services.theme(root).invalidate();
    expect(invalidations).toBe(1);
    await new Promise((r) => setTimeout(r, 30));
    expect(reads).toBe(2);
    expect(drivers.map((d) => d.calls.render)).toEqual(renders.map((n) => n + 1));
    expect(services.counts().theme).toBe(3);
    for (const c of charts) c.destroy();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc.observers).toBe(0);
  });

  it('a throwing resize subscriber neither skips its own invalidation nor blocks other targets', async () => {
    const restore = swallow();
    const { doc, node, resizes } = liveDoc();
    const els = [node(), node()];
    const ds = [makeDriver(doc), makeDriver(doc)];
    const charts = els.map((el, i) => mount(el as unknown as HTMLElement, ds[i]!.driver, { options: { values: [1] } }));
    await Promise.all(charts.map((c) => c.ready));
    charts[0]!.on('resize', () => { throw new Error('listener'); });
    resizes[0]!(els.map((target) => ({ target })));
    await new Promise((r) => setTimeout(r, 30));
    expect(ds.map((d) => d.calls.render)).toEqual([2, 2]);
    for (const c of charts) c.destroy();
    restore();
  });

  it('uses the host without stage layout and repaints when chrome resizes only the stage', async () => {
    const { doc, node, resizes, services } = liveDoc();
    const el = node();
    el.clientHeight = 360;
    let stageWidth = 400, stageHeight = 0, layoutReads = 0;
    const sizes: number[][] = [];
    const { driver } = makeDriver(doc, {
      measureAndRender: (_state, { width, height }) => { sizes.push([width, height]); },
    });
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1] } });
    try {
      await chart.ready;
      const stage = el.find('svg')[0]!.parentNode!;
      Object.defineProperties(stage, {
        clientWidth: { get: () => { layoutReads++; return stageWidth; } },
        clientHeight: { get: () => { layoutReads++; return stageHeight; } },
      });
      const notify = () => resizes[0]!([{ target: stage, contentRect: { width: stageWidth, height: stageHeight } }]);
      expect(sizes).toEqual([[400, 360]]);
      notify();
      expect(services.counts().pending).toBe(0);

      stageHeight = 332;
      let rendered = new Promise<void>(resolve => chart.on('render', () => resolve()));
      notify();
      await rendered;
      expect(sizes.at(-1)).toEqual([400, 332]);

      stageWidth = 380;
      stageHeight = 304;
      rendered = new Promise<void>(resolve => chart.on('render', () => resolve()));
      notify();
      await rendered;
      expect(sizes.at(-1)).toEqual([380, 304]);
      expect(el.clientHeight).toBe(360);

      const readsBeforeUpdate = layoutReads;
      rendered = new Promise<void>(resolve => chart.on('render', () => resolve()));
      chart.update({ values: [2] });
      chart.focus(0);
      await rendered;
      expect(layoutReads).toBe(readsBeforeUpdate);
    } finally {
      chart.destroy();
    }
    expect(services.counts().size).toBe(0);
    expect(resizes).toHaveLength(0);
  });

  const chrome = {
    id: 'chrome',
    setup({ figure }: ShellHost<Opts, number, number>) {
      figure!.append(figure!.ownerDocument.createElement('header'));
    },
  };

  it('keeps every SSR child until the replacement figure has rendered', async () => {
    const { doc, node, setConnected } = liveDoc();
    const el = node();
    setConnected(el, true);
    const before = doc.createElement('figure'), after = doc.createElement('div'), sibling = doc.createElement('p');
    before.setAttribute('data-axylo-ssr', '');
    after.setAttribute('data-axylo-ssr', '1');
    el.append(before, sibling, after);
    const { driver } = makeDriver(doc, {
      measureAndRender: (_state, _env, svg) => {
        expect(el.children).toEqual([before, sibling, after]);
        svg.setAttribute('data-drawn', '1');
      },
    });
    const chart = mount(el as unknown as HTMLElement, driver, { options: { values: [1] }, features: [chrome] });
    try {
      expect(el.children).toEqual([before, sibling, after]);
      await chart.ready;
      const newFigure = el.find('figure')[0]!;
      expect(el.children).toEqual([sibling, newFigure]);
      expect(newFigure.find('svg')[0]?.getAttribute('data-drawn')).toBe('1');
      expect(newFigure.find('header')).toHaveLength(1);
    } finally { chart.destroy(); }
  });

  it.each(['destroy', 'disconnect', 'render error'] as const)('rolls back connected chrome on %s before ready', async (failure) => {
    const { doc, node, setConnected, services } = liveDoc();
    const el = node();
    setConnected(el, true);
    const sibling = doc.createElement('p');
    el.append(sibling);
    const measureAndRender = vi.fn(() => { throw new Error('render error'); });
    const { driver } = makeDriver(doc, { measureAndRender });
    const cleanup = vi.fn();
    const chart = mount(el as unknown as HTMLElement, driver, {
      options: { values: [1] }, features: [chrome, { id: 'cleanup', setup: () => cleanup }],
    });
    expect(el.find('figure')).toHaveLength(1);
    if (failure === 'disconnect') setConnected(el, false);
    if (failure === 'destroy') chart.destroy();
    await expect(chart.ready).rejects.toThrow(failure === 'render error' ? /render error/ : /destroyed before ready/);
    expect(measureAndRender).toHaveBeenCalledTimes(failure === 'render error' ? 1 : 0);
    expect(el.children).toEqual([sibling]);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc.activeListeners).toBe(0);
  });

  it('a throwing feature setup rolls back a populated figure without replacing SSR', () => {
    const { doc, node, setConnected, services } = liveDoc();
    const el = node();
    setConnected(el, true);
    const ssr = doc.createElement('figure');
    ssr.setAttribute('data-axylo-ssr', '1');
    el.append(ssr);
    const { driver, calls } = makeDriver(doc);
    const cleanup = vi.fn();
    expect(() => mount(el as unknown as HTMLElement, driver, {
      options: { values: [1] },
      features: [chrome, { id: 'cleanup', setup: () => cleanup }, { id: 'throw', setup: () => { throw new Error('setup'); } }],
    })).toThrow('setup');
    expect(el.children).toEqual([ssr]);
    expect(calls.render).toBe(0);
    expect(cleanup).toHaveBeenCalledOnce();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc.activeListeners).toBe(0);
  });

  it.each([undefined, { width: 280, height: 190 }])('uses host fallback or explicit dimensions with a zero-size stage (%j)', async (size) => {
    const { doc, node, setConnected, services } = liveDoc();
    const el = node();
    setConnected(el, true);
    const hostWidth = vi.fn(() => 400), hostHeight = vi.fn(() => 300);
    const stageWidth = vi.fn(() => 340), stageHeight = vi.fn(() => 0);
    Object.defineProperties(el, { clientWidth: { get: hostWidth }, clientHeight: { get: hostHeight } });
    const dims: number[][] = [];
    const { driver } = makeDriver(doc, { measureAndRender: (_state, env) => { dims.push([env.width, env.height]); } });
    const chart = mount(el as unknown as HTMLElement, driver, {
      options: { values: [1] }, size,
      features: [chrome, { id: 'stageBox', setup({ svg }: ShellHost<Opts, number, number>) {
        Object.defineProperties(svg!.parentNode!, { clientWidth: { get: stageWidth }, clientHeight: { get: stageHeight } });
      } }],
    });
    try {
      await chart.ready;
      expect(dims).toEqual([size ? [size.width, size.height] : [400, 300]]);
      for (const read of [hostWidth, hostHeight, stageWidth, stageHeight]) expect(read).toHaveBeenCalledTimes(size ? 0 : 1);
      expect(services.counts().size).toBe(size ? 0 : 2);
    } finally { chart.destroy(); }
  });

  it('a chart removed inside nested shadow roots is released through a shadow-root mutation', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const observed: unknown[] = [];
    let fire: (() => void) | null = null;
    const base = doc.defaultView.MutationObserver as new (cb: () => void) => { observe(target: unknown): void };
    doc.defaultView.MutationObserver = class extends base {
      constructor(cb: () => void) { super(cb); fire = cb; }
      override observe(target: unknown) { observed.push(target); super.observe(target); }
    };
    const outer = { host: { getRootNode: () => doc } };
    const inner = { host: { getRootNode: () => outer } };
    const el = node();
    (el as unknown as { getRootNode: () => unknown }).getRootNode = () => inner;
    setConnected(el, true);
    const chart = mount(el as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chart.ready;
    expect(observed).toContain(inner);
    expect(observed).toContain(outer);
    // Removal inside the shadow tree: only the shadow-root registration reports it, not the document one.
    setConnected(el, false);
    fire!();
    await settle();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
  });

  it('a chart mounted detached and attached into a connected shadow root registers that root and is released by its callback', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const observed: unknown[] = [];
    let fire: (() => void) | null = null;
    const base = doc.defaultView.MutationObserver as new (cb: () => void) => { observe(target: unknown): void };
    doc.defaultView.MutationObserver = class extends base {
      constructor(cb: () => void) { super(cb); fire = cb; }
      override observe(target: unknown) { observed.push(target); super.observe(target); }
    };
    const shadow = { host: { getRootNode: () => doc } };
    const el = node();
    let root: unknown = el;
    (el as unknown as { getRootNode: () => unknown }).getRootNode = () => root;
    setConnected(el, false);
    const chart = mount(el as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chart.ready;
    expect(observed).not.toContain(shadow);
    // Attachment inside an already-connected shadow tree: no document callback fires, only the probe can see it.
    root = shadow;
    setConnected(el, true);
    await new Promise((r) => setTimeout(r, 250));
    expect(observed).toContain(shadow);
    expect(services.counts().detach).toBe(1);
    setConnected(el, false);
    fire!();
    await settle();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    // The probe stopped with its last target, so later polling cannot re-register anything.
    const before = observed.length;
    await new Promise((r) => setTimeout(r, 250));
    expect(observed.length).toBe(before);
  });

  it('a detached chart that enters and leaves a closed shadow root in one task is released via the persistent sentinel', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const observed: unknown[] = [];
    const base = doc.defaultView.MutationObserver as new (cb: () => void) => { observe(target: unknown): void };
    doc.defaultView.MutationObserver = class extends base {
      override observe(target: unknown) { observed.push(target); super.observe(target); }
    };
    const defined = new Map<string, { prototype: { disconnectedCallback(): void } }>();
    const view = doc.defaultView as unknown as Record<string, unknown>;
    view.HTMLElement = class {};
    view.customElements = { get: (n: string) => defined.get(n), define: (n: string, c: { prototype: { disconnectedCallback(): void } }) => { defined.set(n, c); } };
    const el = node();
    setConnected(el, false);
    const chart = mount(el as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chart.ready;
    const figure = (el as unknown as FakeNode).children[0]!;
    const marker = figure.children.find((c) => c.tagName === 'axylo-shell-sentinel')!;
    expect(marker).toBeDefined();
    expect(services.counts().detach).toBe(1);
    // No document-wide detach MutationObserver is installed when customElements is available.
    expect(observed).not.toContain(doc);
    // Same task: enter and leave closed shadow root -> disconnectedCallback fires and microtask sees !isConnected.
    setConnected(marker as unknown as FakeNode, false);
    defined.get('axylo-shell-sentinel')!.prototype.disconnectedCallback.call(marker);
    await settle();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    delete view.customElements;
    delete view.HTMLElement;
  });

  it('a second bundled shell copy reusing the first copy\'s registered sentinel class still releases on detach', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const defined = new Map<string, { prototype: { disconnectedCallback(): void } }>();
    const view = doc.defaultView as unknown as Record<string, unknown>;
    view.HTMLElement = class {};
    view.customElements = { get: (n: string) => defined.get(n), define: (n: string, c: { prototype: { disconnectedCallback(): void } }) => { defined.set(n, c); } };
    const first = node();
    setConnected(first, false);
    const chartA = mount(first as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chartA.ready;
    const ownerClass = defined.get('axylo-shell-sentinel')!;
    vi.resetModules();
    const copyIndex = await import('../src/shell/index');
    const copyServices = await import('../src/shell/services');
    expect(copyIndex.mount).not.toBe(mount);
    const el = node();
    setConnected(el, false);
    const chartB = copyIndex.mount(el as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chartB.ready;
    expect(defined.get('axylo-shell-sentinel')).toBe(ownerClass);
    const figureB = (el as unknown as FakeNode).children[0]!;
    const marker = figureB.children.find((c) => c.tagName === 'axylo-shell-sentinel')!;
    expect(marker).toBeDefined();
    setConnected(marker as unknown as FakeNode, false);
    ownerClass.prototype.disconnectedCallback.call(marker);
    await settle();
    expect(Object.getOwnPropertySymbols(marker)).not.toContain(Symbol.for('axylo-shell-sentinel'));
    expect(copyServices.servicesFor(doc as unknown as Document).counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    chartA.destroy();
    await settle();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    delete view.customElements;
    delete view.HTMLElement;
  });

  it('destroying a never-attached chart removes its connection sentinel', async () => {
    const { doc, node, setConnected, services } = liveDoc();
    const view = doc.defaultView as unknown as Record<string, unknown>;
    const defined = new Map<string, unknown>();
    view.HTMLElement = class {};
    view.customElements = { get: (n: string) => defined.get(n), define: (n: string, c: unknown) => { defined.set(n, c); } };
    const el = node();
    setConnected(el, false);
    const chart = mount(el as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    await chart.ready;
    chart.destroy();
    await settle();
    expect((el as unknown as FakeNode).children.some((c) => c.tagName === 'axylo-shell-sentinel')).toBe(false);
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    delete view.customElements;
    delete view.HTMLElement;
  });

  it('a throwing sink during the first-frame dev hint rejects ready and rolls the mount back', async () => {
    const restore = swallow();
    const { doc, node, services } = liveDoc();
    // No stylesheet token, so the dev hint fires on the first frame.
    (doc.defaultView as unknown as { getComputedStyle: () => unknown }).getComputedStyle = () => ({ getPropertyValue: () => '' });
    const el = node();
    let cleaned = 0;
    const chart = mount(el as unknown as HTMLElement, makeDriver(doc).driver, {
      options: { values: [1] },
      features: [{ id: 'probe', setup: () => () => { cleaned++; } }],
      sink: { report: (d) => { if (d.code === 'AX199') throw new Error('sink'); } },
    });
    await expect(chart.ready).rejects.toThrow('sink');
    expect(el.find('figure')).toHaveLength(0);
    expect(cleaned).toBe(1);
    await settle();
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    restore();
  });

  it('a failing first-frame read or render settles ready, removes the partial mount and lets other charts finish', async () => {
    const restore = swallow();
    const { doc, node, services } = liveDoc();
    const okEl = node(), renderEl = node(), readEl = node();
    const ok = mount(okEl as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } });
    const badRender = mount(renderEl as unknown as HTMLElement, makeDriver(doc, { measureAndRender: () => { throw new Error('render'); } }).driver, { options: { values: [1] } });
    Object.defineProperty(readEl, 'clientWidth', { get: () => { throw new Error('read'); } });
    let cleaned = 0;
    const badRead = mount(readEl as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] }, features: [{ id: 'probe', setup: () => () => { cleaned++; } }] });
    await expect(badRender.ready).rejects.toThrow('render');
    await expect(badRead.ready).rejects.toThrow('read');
    await ok.ready;
    expect(okEl.find('figure')).toHaveLength(1);
    expect(renderEl.find('figure')).toHaveLength(0);
    expect(readEl.find('figure')).toHaveLength(0);
    expect(cleaned).toBe(1);
    expect(services.counts()).toEqual({ size: 2, theme: 1, detach: 1, pending: 0 });
    ok.destroy();
    await settle();
    restore();
  });

  it('a throwing observer registration rolls back everything registered before it', () => {
    const { doc, node, services } = liveDoc();
    doc.defaultView.ResizeObserver = class { constructor() { doc.observers++; } observe() { throw new Error('observe'); } unobserve() {} disconnect() { doc.observers--; } };
    expect(() => mount(node() as unknown as HTMLElement, makeDriver(doc).driver, { options: { values: [1] } })).toThrow('observe');
    expect(services.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc.observers).toBe(0);
    expect(doc.activeListeners).toBe(0);
    const { doc: doc2, node: node2, services: s2 } = liveDoc();
    const mo = doc2.defaultView.MutationObserver as new (cb: () => void) => { observe(target?: unknown): void };
    let calls = 0;
    doc2.defaultView.MutationObserver = class extends mo { override observe(target?: unknown) { if (++calls === 2) throw new Error('mutation'); super.observe(target); } };
    expect(() => mount(node2() as unknown as HTMLElement, makeDriver(doc2).driver, { options: { values: [1] } })).toThrow('mutation');
    expect(s2.counts()).toEqual({ size: 0, theme: 0, detach: 0, pending: 0 });
    expect(doc2.observers).toBe(0);
    expect(doc2.activeListeners).toBe(0);
  });

  it('destroy before the first frame cancels the queued microtask job and a later frame', async () => {
    const { doc, node, services } = liveDoc();
    const { driver, calls } = makeDriver(doc);
    const chart = mount(node() as unknown as HTMLElement, driver, { options: { values: [1] } });
    expect(services.counts().pending).toBe(1);
    chart.destroy();
    await settle();
    expect(calls.render).toBe(0);
    const second = mount(node() as unknown as HTMLElement, driver, { options: { values: [1] } });
    await second.ready;
    second.resize(10, 10);
    expect(services.counts().pending).toBe(2);
    second.destroy();
    expect(services.counts().pending).toBe(0);
    await new Promise((r) => setTimeout(r, 30));
    expect(calls.render).toBe(1);
    await expect(chart.ready).rejects.toThrow(/destroyed/);
  });
});
