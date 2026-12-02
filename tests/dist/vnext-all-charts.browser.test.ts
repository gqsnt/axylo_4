import fs from 'node:fs';
/**
 * Consolidated vNext packed browser suite:
 * - Renders all 13 vNext charts (line, area, bar, histogram, scatter, donut, pie, treemap,
 *   sunburst, cartesian, candlestick, heatmap, bubble) from the packed tarball in system Chrome.
 * - Verifies WCAG 2.1 AA via axe-core, keyboard navigation, accessible table open/close,
 *   strict CSP, forced-colors media emulation, axylo/sync, and axylo/export (SVG + CSV).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { bundle, closeBrowser, cspPolicy, drawn, launch, open, problems, startServer, type Server } from './browser';
import { fixture } from './paths';

const require = createRequire(import.meta.url);
const axeSource = require.resolve('axe-core/axe.min.js');

let server: Server;
let bundleUrl = '';

const ALL_CHARTS = [
  'line', 'area', 'bar', 'histogram', 'scatter',
  'donut', 'pie', 'treemap', 'sunburst',
  'cartesian', 'candlestick', 'heatmap', 'bubble',
  'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar',
  'radar', 'polarBar', 'gauge', 'bullet', 'funnel',
  'sankey', 'chord',
  'tree', 'dendrogram', 'icicle', 'graph',
  'parallel',
] as const;
// E1-A charts: each one is driven by keyboard (exact post-arrow readout + live text), figure name/summary,
// open-table axe-core, CSV, SVG export, and forced colours on its own.
const E1A = [
  { id: 'waterfall', label: 'Waterfall chart', key: 'ArrowRight', expectedReadout: 'Sales', cell: '35', mark: '.axylo-bar' },
  { id: 'lollipop', label: 'Lollipop chart', key: 'ArrowRight', expectedReadout: 'Q2', cell: '19', mark: '.axylo-point' },
  { id: 'dumbbell', label: 'Dumbbell chart', key: 'ArrowDown', expectedReadout: 'South', cell: '-4', mark: '.axylo-point' },
  { id: 'slope', label: 'Slope chart', key: 'ArrowRight', expectedReadout: '2024', cell: '12', mark: '.axylo-point' },
  { id: 'calendar', label: 'Calendar chart', key: 'ArrowDown', expectedReadout: '2024-02-28', cell: '2024-02-29', mark: '.axylo-cell' },
] as const;
// E1-B charts: the same checks, plus the exact post-arrow readout (derived from each fixture below) and the
// paint property that carries the mark's colour (the gauge progress arc is a stroke).
const E1B = [
  { id: 'radar', label: 'Radar chart', key: 'ArrowRight', expectedReadout: 'A, Power: 5', cell: '5', mark: '.axylo-point', prop: 'fill' },
  { id: 'polarBar', label: 'Polar bar chart', key: 'ArrowRight', expectedReadout: 'E: 9', cell: '9', mark: '.axylo-slice', prop: 'fill' },
  { id: 'gauge', label: 'Gauge chart', key: 'ArrowRight', expectedReadout: 'Target: 80 (value −8)', cell: '80', mark: '.axylo-arc', prop: 'stroke' },
  { id: 'bullet', label: 'Bullet chart', key: 'ArrowRight', expectedReadout: 'Profit: 22, target 26 of 30', cell: '26', mark: '.axylo-bar', prop: 'fill' },
  { id: 'funnel', label: 'Funnel chart', key: 'ArrowRight', expectedReadout: 'Cart: 500 (50% of top, 50% from previous)', cell: '500', mark: '.axylo-slice', prop: 'fill' },
] as const;
// E2-A flow charts, with exact readouts from the fixtures below. Sankey: A → B 3, A → C 1, B → C 2, so ArrowRight
// from node A moves to the next column's node B (in 3, out 2). Chord: A → A 1, A → B 2, B → A 3, so the second
// group B sends 3 and receives 2.
const E2A = [
  { id: 'sankey', label: 'Sankey chart', key: 'ArrowRight', expectedReadout: 'B: 3 (in 3, out 2)', cell: '3', mark: '.axylo-node', prop: 'fill' },
  { id: 'chord', label: 'Chord chart', key: 'ArrowRight', expectedReadout: 'B: outgoing 3, incoming 2', cell: '3', mark: '.axylo-arc', prop: 'fill' },
] as const;
// E2-B network charts. Tree modes share treeData (Root → Alpha 40, Beta 35, Gamma 25): Home focuses Root and
// ArrowRight enters its first child Alpha (depth 1, a leaf). Graph: A – B – C, so ArrowRight from A reaches B,
// whose degree is 2, with no direction, group or value to report.
const E2B = [
  { id: 'tree', label: 'Tree chart', key: 'ArrowRight', expectedReadout: 'Root / Alpha: 40, 40%, depth 1, 0 children.', cell: '40', mark: '.axylo-node', prop: 'fill', exact: true },
  { id: 'dendrogram', label: 'Dendrogram chart', key: 'ArrowRight', expectedReadout: 'Root / Alpha: 40, 40%, depth 1, 0 children.', cell: '40', mark: '.axylo-node', prop: 'fill', exact: true },
  { id: 'icicle', label: 'Icicle chart', key: 'ArrowRight', expectedReadout: 'Root / Alpha: 40, 40%, depth 1, 0 children.', cell: '40', mark: '.axylo-tile[data-index="1"]', prop: 'fill', exact: true },
  { id: 'graph', label: 'Graph chart', key: 'ArrowRight', expectedReadout: 'B: degree 2.', cell: '2', mark: '.axylo-node', prop: 'fill', exact: true },
] as const;
// E2-C parallel coordinates. Rows X (A 1, B 10), Y (A 5, B 30), Z (A 3, B 20): Home focuses row X on the first
// displayed axis A, and ArrowRight moves along the same row to axis B (the index encodes row and axis).
const E2C = [
  { id: 'parallel', label: 'Parallel chart', key: 'ArrowRight', expectedReadout: 'X, B: 10', cell: '30', mark: '.axylo-line', prop: 'stroke', exact: true },
] as const;

beforeAll(async () => {
  server = await startServer();
  await launch();
  bundleUrl = (await bundle({
    name: 'vnext-all-charts',
    cwd: fixture('npm'),
    format: 'esm',
    conditions: ['production'],
    contents: `
      import {
        line, area, bar, histogram, scatter, donut, pie,
        treemap, sunburst, cartesian, candlestick, heatmap, bubble,
        waterfall, lollipop, dumbbell, slope, calendar,
        radar, polarBar, gauge, bullet, funnel,
        sankey, chord,
        tree, dendrogram, icicle, graph,
        parallel,
        tooltip,
      } from 'axylo';
      import { createSyncGroup } from 'axylo/sync';
      import { toCsv, toSvgString } from 'axylo/export';

      const el = (id: string) => document.getElementById(id)!;
      const xs = [1, 2, 3, 4, 5];
      // Shapes follow the chart option types: line/area take data.{x,series}; histogram takes top-level
      // values; scatter/bubble take series; candlestick takes top-level columns; heatmap is row-major
      // values with cols/rows and labels; cartesian takes layers of x/y; hierarchy nodes use label.
      const lineData = { x: xs, series: [{ name: 'A', values: [10, 22, 18, 30, 26] }, { name: 'B', values: [14, 18, 24, 20, 28] }] };
      const treeData = { label: 'Root', children: [{ label: 'Alpha', value: 40 }, { label: 'Beta', value: 35 }, { label: 'Gamma', value: 25 }] };
      const opts = { features: [tooltip()] };
      const charts = {
        line: line(el('line'), { label: 'Line chart', data: lineData }, opts),
        area: area(el('area'), { label: 'Area chart', data: lineData, stacked: true }, opts),
        bar: bar(el('bar'), { label: 'Bar chart', data: { categories: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: 'Rev', values: [12, 19, 15, 24] }] } }, opts),
        histogram: histogram(el('histogram'), { label: 'Histogram chart', values: [1, 2, 2, 3, 3, 3, 4, 4, 5, 6] }, opts),
        scatter: scatter(el('scatter'), { label: 'Scatter chart', series: [{ name: 'Pts', x: [1, 2, 3, 4, 5], y: [2, 5, 3, 8, 6] }] }, opts),
        donut: donut(el('donut'), { label: 'Donut chart', data: [{ label: 'A', value: 45 }, { label: 'B', value: 35 }, { label: 'C', value: 20 }] }, opts),
        pie: pie(el('pie'), { label: 'Pie chart', data: [{ label: 'A', value: 45 }, { label: 'B', value: 35 }, { label: 'C', value: 20 }] }, opts),
        treemap: treemap(el('treemap'), { label: 'Treemap chart', data: treeData }, opts),
        sunburst: sunburst(el('sunburst'), { label: 'Sunburst chart', data: treeData }, opts),
        cartesian: cartesian(el('cartesian'), { label: 'Cartesian chart', layers: [{ kind: 'line', x: xs, y: [5, 10, 8, 14, 12] }, { kind: 'scatter', x: xs, y: [6, 9, 9, 13, 11] }] }, opts),
        candlestick: candlestick(el('candlestick'), { label: 'Candlestick chart', x: [1, 2, 3, 4], open: [10, 12, 11, 14], high: [13, 15, 14, 16], low: [9, 11, 10, 13], close: [12, 11, 14, 15] }, opts),
        heatmap: heatmap(el('heatmap'), { label: 'Heatmap chart', values: [1, 2, 3, 4, 5, 6], cols: 3, rows: 2, xLabels: ['A', 'B', 'C'], yLabels: ['R1', 'R2'] }, opts),
        bubble: bubble(el('bubble'), { label: 'Bubble chart', series: [{ name: 'Bub', x: [1, 2, 3], y: [4, 7, 5], size: [10, 25, 15] }] }, opts),
        waterfall: waterfall(el('waterfall'), { label: 'Waterfall chart', steps: [{ label: 'Start', value: 20 }, { label: 'Sales', value: 15 }, { label: 'Costs', value: -8 }, { label: 'End', kind: 'total' }] }, opts),
        lollipop: lollipop(el('lollipop'), { label: 'Lollipop chart', categories: ['Q1', 'Q2', 'Q3', 'Q4'], series: [{ name: 'Rev', values: [12, 19, 15, 24] }] }, opts),
        dumbbell: dumbbell(el('dumbbell'), { label: 'Dumbbell chart', categories: ['North', 'South', 'East'], start: [10, 14, 8], end: [16, 10, 12], startLabel: '2023', endLabel: '2024' }, opts),
        slope: slope(el('slope'), { label: 'Slope chart', columns: ['2023', '2024'], series: [{ name: 'A', values: [10, 22] }, { name: 'B', values: [18, 12] }] }, opts),
        calendar: calendar(el('calendar'), { label: 'Calendar chart', dates: ['2024-02-27', '2024-02-28', '2024-02-29', '2024-03-01', '2024-03-10'], values: [3, 5, 8, 2, 6], weekStart: 1 }, opts),
        radar: radar(el('radar'), { label: 'Radar chart', axes: ['Speed', 'Power', 'Range'], series: [{ name: 'A', values: [3, 5, 4] }, { name: 'B', values: [4, 2, 5] }] }, opts),
        polarBar: polarBar(el('polarBar'), { label: 'Polar bar chart', categories: ['N', 'E', 'S', 'W'], values: [4, 9, 1, 6] }, opts),
        gauge: gauge(el('gauge'), { label: 'Gauge chart', value: 72, target: 80, zones: [{ from: 0, to: 60, label: 'Normal' }, { from: 60, to: 100, label: 'High' }] }, opts),
        bullet: bullet(el('bullet'), { label: 'Bullet chart', items: [{ label: 'Revenue', value: 270, target: 250, ranges: [150, 225, 300] }, { label: 'Profit', value: 22, target: 26, ranges: [20, 25, 30] }] }, opts),
        funnel: funnel(el('funnel'), { label: 'Funnel chart', stages: [{ name: 'Visit', value: 1000 }, { name: 'Cart', value: 500 }, { name: 'Buy', value: 250 }] }, opts),
        sankey: sankey(el('sankey'), { label: 'Sankey chart', links: [{ source: 'A', target: 'B', value: 3 }, { source: 'A', target: 'C', value: 1 }, { source: 'B', target: 'C', value: 2 }] }, opts),
        chord: chord(el('chord'), { label: 'Chord chart', labels: ['A', 'B', 'C'], matrix: [[1, 2, 0], [3, 0, 0], [0, 0, 0]] }, opts),
        tree: tree(el('tree'), { label: 'Tree chart', data: treeData }, opts),
        dendrogram: dendrogram(el('dendrogram'), { label: 'Dendrogram chart', data: treeData }, opts),
        icicle: icicle(el('icicle'), { label: 'Icicle chart', data: treeData }, opts),
        graph: graph(el('graph'), { label: 'Graph chart', nodes: [{ id: 'A' }, { id: 'B' }, { id: 'C' }], edges: [{ source: 'A', target: 'B' }, { source: 'B', target: 'C' }] }, opts),
        parallel: parallel(el('parallel'), { label: 'Parallel chart', names: ['X', 'Y', 'Z'], dimensions: [{ label: 'A', values: [1, 5, 3] }, { label: 'B', values: [10, 30, 20] }] }, opts),
      };
      const sync = createSyncGroup();
      sync.add(charts.line);
      sync.add(charts.area);
      (window as unknown as Record<string, unknown>).__vnext = { charts, sync, toCsv, toSvgString };
    `,
  })).url;
});

afterAll(async () => {
  await closeBrowser();
  await server?.close();
});

const pageHtml = () => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Axylo vNext all ${ALL_CHARTS.length} charts</title>
  <link rel="stylesheet" href="/pages/page.css">
  <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
  <script src="/vendor/axe.min.js"></script>
</head>
<body>
  <main>
    <h1>All ${ALL_CHARTS.length} vNext charts</h1>
    ${ALL_CHARTS.map(id => `<div class="chart" id="${id}"></div>`).join('\n    ')}
  </main>
  <script type="module" src="${bundleUrl}"></script>
</body>
</html>`;

describe(`vNext all ${ALL_CHARTS.length} charts in system Chrome under strict CSP`, () => {
  it(`renders all ${ALL_CHARTS.length} charts, passes axe-core, keyboard navigation, accessible table, forced-colors, sync and export`, async () => {
    const at = '/vnext/all-charts.html';
    server.pages.set('/vendor/axe.min.js', { html: fs.readFileSync(axeSource, 'utf8'), headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    server.pages.set(at, { html: pageHtml(), headers: { 'content-security-policy': cspPolicy('vnext-all-charts') } });
    const w = await open(server);
    await w.page.goto(`${server.origin}${at}`);

    for (const id of ALL_CHARTS) {
      const state = await drawn(w.page, `#${id}`);
      expect(state.figures, `#${id} figure`).toBe(1);
      expect(state.marks, `#${id} marks`).toBeGreaterThan(0);
      expect(state.errorState, `#${id} errorState`).toBe(false);
    }

    type V = { charts: Record<string, { update(o: unknown): void; readout(): { text?: string } | null; openTable(): void; closeTable(): void }>; toCsv(c: unknown): string; toSvgString(c: unknown): string };
    // Keyboard: an arrow key on the focused line chart moves its reading, and sync moves the area peer.
    await w.page.locator('#line [tabindex="0"]').first().focus();
    await w.page.keyboard.press('ArrowRight');
    const keyed = await w.page.evaluate(() => {
      const v = (window as unknown as { __vnext: V }).__vnext;
      return { line: v.charts.line!.readout(), area: v.charts.area!.readout() };
    });
    expect(keyed.line, 'line keyboard readout').not.toBeNull();
    expect(keyed.area, 'area follows synced focus').not.toBeNull();

    // Table: real body rows for the five x positions, removed again on close.
    const table = await w.page.evaluate(() => {
      const v = (window as unknown as { __vnext: V }).__vnext;
      v.charts.line!.openTable();
      const rows = Array.from(document.querySelectorAll('#line table tbody tr')).map(r => r.textContent ?? '');
      v.charts.line!.closeTable();
      return { rows, open: document.querySelectorAll('#line table:not([hidden])').length };
    });
    expect(table.rows.length).toBeGreaterThanOrEqual(5);
    expect(table.rows.join(' ')).toContain('22');
    expect(table.open).toBe(0);

    // Export: the SVG is a standalone document with resolved paint; the CSV carries the series values.
    const exp = await w.page.evaluate(() => {
      const v = (window as unknown as { __vnext: V }).__vnext;
      return { svg: v.toSvgString(v.charts.line), csv: v.toCsv(v.charts.line) };
    });
    expect(exp.svg).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
    expect(exp.svg).not.toContain('var(--axylo-');
    expect(exp.csv).toContain('A');
    expect(exp.csv).toContain('22');
    expect(exp.csv.trim().split('\n').length).toBeGreaterThanOrEqual(6);

    // Forced colors: the line's stroke paint changes to a system colour while active.
    const stroke = () => w.page.evaluate(() => {
      const el = document.querySelector('#line .axylo-series path, #line path.axylo-line');
      return el ? getComputedStyle(el).stroke : '';
    });
    const normal = await stroke();
    await w.page.emulateMedia({ forcedColors: 'active' });
    await w.page.waitForTimeout(100);
    const forced = await stroke();
    await w.page.emulateMedia({ forcedColors: 'none' });
    expect(normal).not.toBe('');
    expect(forced).not.toBe(normal);

    for (const c of [...E1A.map(x => ({ ...x, prop: 'fill' as const, exact: false })), ...E1B.map(x => ({ ...x, exact: true })), ...E2A.map(x => ({ ...x, exact: true })), ...E2B, ...E2C]) {
      const { id, label, key, expectedReadout, cell, mark, prop, exact } = c;
      await w.page.locator(`#${id} [tabindex="0"]`).first().focus();
      await w.page.keyboard.press('Home');
      await w.page.keyboard.press(key);
      const got = await w.page.evaluate(async (id) => {
        const v = (window as unknown as { __vnext: V }).__vnext;
        const a = (window as unknown as { axe: { run(ctx: Element, opts?: Record<string, unknown>): Promise<{ violations: { id: string }[] }> } }).axe;
        const root = document.getElementById(id)!;
        const fig = root.querySelector('figure');
        const descId = fig?.getAttribute('aria-describedby') ?? '';
        const summary = descId ? document.getElementById(descId)?.textContent ?? '' : '';
        const live = root.querySelector('[aria-live]')?.textContent ?? '';
        const chart = v.charts[id]!;
        const readout = chart.readout();
        chart.openTable();
        const rows = Array.from(document.querySelectorAll(`#${id} table tbody tr`)).map(r => r.textContent ?? '');
        const ths = document.querySelectorAll(`#${id} table thead th`).length;
        const openAxe = (await a.run(root, { rules: { 'target-size': { enabled: true } } })).violations.map(x => x.id);
        chart.closeTable();
        return {
          ariaLabel: fig?.getAttribute('aria-label') ?? '',
          summary,
          live,
          readout,
          rows,
          ths,
          openAxe,
          open: document.querySelectorAll(`#${id} table:not([hidden])`).length,
          csv: v.toCsv(chart),
          svg: v.toSvgString(chart),
        };
      }, id);
      expect(got.ariaLabel, `${id} figure aria-label`).toBe(label);
      expect(got.summary.length, `${id} summary`).toBeGreaterThan(10);
      expect(got.readout?.text ?? '', `${id} post-arrow readout`).toContain(expectedReadout);
      expect(got.live, `${id} live region`).toContain(expectedReadout);
      if (exact) {
        expect(got.readout?.text, `${id} exact readout`).toBe(expectedReadout);
        expect(got.live, `${id} exact live region`).toBe(expectedReadout);
      }
      expect(got.ths, `${id} table headers`).toBeGreaterThanOrEqual(2);
      expect(got.openAxe, `${id} open-table axe`).toEqual([]);
      expect(got.rows.length, `${id} table rows`).toBeGreaterThan(0);
      expect(got.rows.join(' '), `${id} table`).toContain(cell);
      expect(got.open, `${id} table closed`).toBe(0);
      expect(got.csv, `${id} csv`).toContain(cell);
      expect(got.svg, `${id} export`).toMatch(/^<svg[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
      expect(got.svg, `${id} export paint`).not.toContain('var(--axylo-');
      const fill = () => w.page.evaluate(([sel, p]) => {
        const el = document.querySelector(sel!);
        return el ? getComputedStyle(el)[p as 'fill' | 'stroke'] : '';
      }, [`#${id} ${mark}`, prop] as const);
      const before = await fill();
      await w.page.emulateMedia({ forcedColors: 'active' });
      await w.page.waitForTimeout(100);
      const after = await fill();
      await w.page.emulateMedia({ forcedColors: 'none' });
      expect(before, `${id} paint`).not.toBe('');
      expect(after, `${id} forced-colors paint`).not.toBe(before);
    }

    // Parallel pointer brush under the strict CSP: drag on axis A from value 4 (a quarter down a 1..5 axis) past the
    // bottom (clamped to 1) keeps rows X (1) and Z (3); summary, table, readout and CSV all show exactly those rows.
    await w.page.locator('#parallel svg.axylo-svg').scrollIntoViewIfNeeded();
    const axisBox = async (n: number) =>
      w.page.evaluate((idx) => {
        const line = document.querySelectorAll('#parallel line.axylo-axis')[idx]!;
        const r = line.getBoundingClientRect();
        return { x: r.left, y: r.top, width: r.width, height: r.height };
      }, n);
    const a0 = await axisBox(0);
    await w.page.mouse.move(a0.x + a0.width / 2, a0.y + a0.height * 0.25);
    await w.page.mouse.down();
    await w.page.mouse.move(a0.x + a0.width / 2, a0.y + a0.height * 0.6, { steps: 3 });
    await w.page.mouse.move(a0.x + a0.width / 2, a0.y + a0.height + 20, { steps: 3 });
    await w.page.mouse.up();
    await w.page.waitForTimeout(100);
    const brushed = await w.page.evaluate(() => {
      const v = (window as unknown as { __vnext: V }).__vnext;
      const root = document.getElementById('parallel')!;
      const chart = v.charts.parallel!;
      chart.openTable();
      const rows = Array.from(root.querySelectorAll('table tbody tr')).map(r => Array.from(r.children, c => c.textContent ?? ''));
      chart.closeTable();
      const descId = root.querySelector('figure')?.getAttribute('aria-describedby') ?? '';
      return { rows, brush: root.querySelectorAll('rect.axylo-brush').length, summary: document.getElementById(descId)?.textContent ?? '', csv: v.toCsv(chart) };
    });
    expect(brushed.brush, 'parallel brush rect').toBe(1);
    expect(brushed.rows, 'parallel brushed table').toEqual([['X', '1', '10'], ['Z', '3', '20']]);
    expect(brushed.summary, 'parallel brushed summary').toContain('2 of 3 rows');
    expect(brushed.csv, 'parallel brushed csv').not.toContain('30');
    await w.page.locator('#parallel [tabindex="0"]').first().focus();
    // End reaches the last active row (Z); ArrowRight then lands on axis B whichever axis End kept.
    await w.page.keyboard.press('End');
    await w.page.keyboard.press('ArrowRight');
    const lastLive = await w.page.evaluate(() => document.querySelector('#parallel [aria-live]')?.textContent ?? '');
    expect(lastLive, 'parallel live text after brush').toBe('Z, B: 20');
    // Reorder: drag axis A's header onto axis B; the table's first data column becomes B.
    const a1 = await axisBox(1);
    await w.page.mouse.move(a0.x + a0.width / 2, a0.y - 6);
    await w.page.mouse.down();
    await w.page.mouse.move(a1.x + a1.width / 2, a0.y - 6, { steps: 4 });
    await w.page.mouse.up();
    await w.page.waitForTimeout(100);
    const reordered = await w.page.evaluate(() => {
      const chart = (window as unknown as { __vnext: V }).__vnext.charts.parallel!;
      chart.openTable();
      const ths = Array.from(document.querySelectorAll('#parallel table thead th'), t => t.textContent ?? '');
      chart.closeTable();
      return ths;
    });
    expect(reordered, 'parallel reordered headers').toEqual(['Row', 'B', 'A']);

    // Immediate exact readout/live reconciliation on accepted update (keep original row+dim, clamp when filtered, clear when empty).
    const threeAxis = {
      label: 'Parallel coordinates',
      names: ['X', 'Y', 'Z'],
      dimensions: [
        { label: 'A', values: [1, 5, 3] },
        { label: 'B', values: [10, 30, 20] },
        { label: 'C', values: [100, 300, 200] },
      ],
    };
    const reconciled = await w.page.evaluate((opts) => {
      const chart = (window as unknown as { __vnext: V }).__vnext.charts.parallel!;
      const live = () => document.querySelector('#parallel [aria-live]')?.textContent ?? '';
      chart.update(opts);
      const kept = { readout: chart.readout()?.text ?? null, live: live() };
      chart.update({ ...opts, brushes: { 0: [0, 2] } });
      const clamped = { readout: chart.readout()?.text ?? null, live: live() };
      chart.update({ ...opts, brushes: { 0: [99, 100] } });
      const empty = { readout: chart.readout()?.text ?? null, live: live() };
      chart.update(opts);
      return { kept, clamped, empty };
    }, threeAxis);
    expect(reconciled.kept, 'parallel immediate reconciled readout/live').toEqual({ readout: 'Z, B: 20', live: 'Z, B: 20' });
    expect(reconciled.clamped, 'parallel immediate clamped readout/live').toEqual({ readout: 'X, B: 10', live: 'X, B: 10' });
    expect(reconciled.empty, 'parallel immediate cleared readout/live').toEqual({ readout: null, live: '' });
    await w.page.waitForTimeout(100);

    // Mid-drag repaint: pause mid-brush so the svg repaints its children, then finish dragging without losing capture.
    const t0 = await axisBox(0);
    await w.page.mouse.move(t0.x + t0.width / 2, t0.y + t0.height * 0.25);
    await w.page.mouse.down();
    await w.page.mouse.move(t0.x + t0.width / 2, t0.y + t0.height * 0.5, { steps: 2 });
    await w.page.waitForTimeout(80);
    await w.page.mouse.move(t0.x + t0.width / 2, t0.y + t0.height + 20, { steps: 2 });
    await w.page.mouse.up();
    await w.page.waitForTimeout(100);
    const midDrag = await w.page.evaluate((opts) => {
      const chart = (window as unknown as { __vnext: V }).__vnext.charts.parallel!;
      chart.openTable();
      const rows = Array.from(document.querySelectorAll('#parallel table tbody tr')).map(r => r.firstElementChild?.textContent ?? '');
      chart.closeTable();
      chart.update(opts);
      return rows;
    }, threeAxis);
    expect(midDrag, 'parallel mid-drag repaint brush rows').toEqual(['X', 'Z']);
    await w.page.waitForTimeout(100);

    // Three-axis rapid reorder: drag A across B onto C in one gesture.
    const [r0, r1, r2] = [await axisBox(0), await axisBox(1), await axisBox(2)];
    await w.page.mouse.move(r0.x + r0.width / 2, r0.y - 6);
    await w.page.mouse.down();
    await w.page.mouse.move(r1.x + r1.width / 2, r0.y - 6, { steps: 2 });
    await w.page.mouse.move(r2.x + r2.width / 2, r0.y - 6, { steps: 2 });
    await w.page.mouse.up();
    await w.page.waitForTimeout(100);
    const rapidHeaders = await w.page.evaluate(() => {
      const chart = (window as unknown as { __vnext: V }).__vnext.charts.parallel!;
      chart.openTable();
      const ths = Array.from(document.querySelectorAll('#parallel table thead th'), t => t.textContent ?? '');
      chart.closeTable();
      return ths;
    });
    expect(rapidHeaders, 'parallel 3-axis rapid reorder headers').toEqual(['Row', 'B', 'C', 'A']);

    // axe-core from a same-origin external script, allowed by script-src 'self' under the strict CSP (WCAG 2.2 AA).
    const axe = await w.page.evaluate(async () => {
      const a = (window as unknown as { axe: { run(ctx: Element, opts?: Record<string, unknown>): Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> } }).axe;
      const r = await a.run(document.body, { rules: { 'target-size': { enabled: true } } });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    });
    expect(axe).toEqual([]);

    expect(server.reports.get('vnext-all-charts') ?? []).toEqual([]);
    expect(problems(w)).toEqual([]);
    await w.context.close();
  }, 60_000);
});
