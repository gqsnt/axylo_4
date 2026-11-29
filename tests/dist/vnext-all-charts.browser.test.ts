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

const ALL_13 = [
  'line', 'area', 'bar', 'histogram', 'scatter',
  'donut', 'pie', 'treemap', 'sunburst',
  'cartesian', 'candlestick', 'heatmap', 'bubble',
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
  <title>Axylo vNext all 13 charts</title>
  <link rel="stylesheet" href="/pages/page.css">
  <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
  <script src="/vendor/axe.min.js"></script>
</head>
<body>
  <main>
    <h1>All 13 vNext charts</h1>
    ${ALL_13.map(id => `<div class="chart" id="${id}"></div>`).join('\n    ')}
  </main>
  <script type="module" src="${bundleUrl}"></script>
</body>
</html>`;

describe('vNext all 13 charts in system Chrome under strict CSP', () => {
  it('renders all 13 charts, passes axe-core, keyboard navigation, accessible table, forced-colors, sync and export', async () => {
    const at = '/vnext/all-13.html';
    server.pages.set('/vendor/axe.min.js', { html: fs.readFileSync(axeSource, 'utf8'), headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    server.pages.set(at, { html: pageHtml(), headers: { 'content-security-policy': cspPolicy('vnext-all-13') } });
    const w = await open(server);
    await w.page.goto(`${server.origin}${at}`);

    for (const id of ALL_13) {
      const state = await drawn(w.page, `#${id}`);
      expect(state.figures, `#${id} figure`).toBe(1);
      expect(state.marks, `#${id} marks`).toBeGreaterThan(0);
      expect(state.errorState, `#${id} errorState`).toBe(false);
    }

    type V = { charts: Record<string, { readout(): { text?: string } | null; openTable(): void; closeTable(): void }>; toCsv(c: unknown): string; toSvgString(c: unknown): string };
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

    // axe-core from a same-origin external script, allowed by script-src 'self' under the strict CSP.
    const axe = await w.page.evaluate(async () => {
      const a = (window as unknown as { axe: { run(ctx: Element): Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> } }).axe;
      const r = await a.run(document.body);
      return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    });
    expect(axe).toEqual([]);

    expect(server.reports.get('vnext-all-13') ?? []).toEqual([]);
    expect(problems(w)).toEqual([]);
    await w.context.close();
  }, 30_000);
});
