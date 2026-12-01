/**
 * Campaign 5.5 text legibility in real Chrome under strict CSP, light and dark:
 * every visible <text> stays inside its <svg> box, no black text on the dark background,
 * and zero CSP, console and axe-core WCAG 2.2 AA problems.
 */
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundle, closeBrowser, cspPolicy, drawn, launch, open, problems, startServer, type Server } from './browser';
import { fixture } from './paths';

const require = createRequire(import.meta.url);
const axeSource = require.resolve('axe-core/axe.min.js');
const CHARTS = ['donut', 'pie', 'funnel', 'heatmap', 'icicle', 'radar', 'sankey', 'graph', 'parallel', 'bullet', 'gauge', 'annotated'];

let server: Server;
let bundleUrl = '';

beforeAll(async () => {
  server = await startServer();
  await launch();
  bundleUrl = (await bundle({
    name: 'svg-text',
    cwd: fixture('npm'),
    format: 'esm',
    conditions: ['production'],
    contents: `
      import { line, donut, pie, funnel, heatmap, icicle, radar, sankey, graph, parallel, bullet, gauge } from 'axylo';
      import { annotations } from 'axylo/features/chrome';
      const el = (id: string) => document.getElementById(id)!;
      const energy = [
        { label: 'Hydraulique', value: 12 }, { label: 'Nucléaire', value: 65 },
        { label: 'Solaire', value: 5 }, { label: 'Éolien terrestre', value: 9 }, { label: 'Gaz naturel', value: 9 },
      ];
      donut(el('donut'), { label: 'Electricity mix donut', data: energy, innerRadiusRatio: 0.85 });
      pie(el('pie'), { label: 'Electricity mix pie', data: energy });
      funnel(el('funnel'), { label: 'Signup funnel', stages: [{ name: 'Landing page visits', value: 1000 }, { name: 'Account created', value: 500 }, { name: 'Subscription purchased', value: 250 }] });
      heatmap(el('heatmap'), { label: 'Load heatmap', values: [1, 2, 3, 4, 5, 6], cols: 3, rows: 2, xLabels: ['Monday', 'Tuesday', 'Wednesday'], yLabels: ['Morning', 'Evening'] });
      icicle(el('icicle'), { label: 'Budget icicle', data: { label: 'Budget', children: [{ label: 'Operations', value: 40 }, { label: 'Research', value: 35 }, { label: 'Marketing', value: 25 }] } });
      radar(el('radar'), { label: 'Capability radar', axes: ['Throughput', 'Reliability', 'Latency budget', 'Cost efficiency', 'Maintainability'], series: [{ name: 'A', values: [3, 5, 4, 2, 4] }, { name: 'B', values: [4, 2, 5, 3, 3] }] });
      sankey(el('sankey'), { label: 'Energy sankey', links: [{ source: 'Hydraulique', target: 'Grid transmission', value: 3 }, { source: 'Nucléaire', target: 'Grid transmission', value: 6 }, { source: 'Grid transmission', target: 'Residential consumption', value: 5 }, { source: 'Grid transmission', target: 'Industrial consumption', value: 4 }] });
      graph(el('graph'), { label: 'Network graph', nodes: [{ id: 'Gateway service' }, { id: 'Authentication' }, { id: 'Billing ledger' }, { id: 'Notifications' }], edges: [{ source: 'Gateway service', target: 'Authentication' }, { source: 'Gateway service', target: 'Billing ledger' }, { source: 'Billing ledger', target: 'Notifications' }] });
      parallel(el('parallel'), { label: 'Parallel coordinates', names: ['X', 'Y', 'Z'], dimensions: [{ label: 'Acceleration', values: [1, 5, 3] }, { label: 'Horsepower', values: [10, 30, 20] }, { label: 'Fuel economy', values: [7, 2, 9] }] });
      bullet(el('bullet'), { label: 'Bullet chart', items: [{ label: 'Quarterly recurring revenue', value: 270, target: 250, ranges: [150, 225, 300] }, { label: 'Profit', value: 22, target: 26, ranges: [20, 25, 30] }] });
      gauge(el('gauge'), { label: 'Gauge chart', value: 72, target: 80, zones: [{ from: 0, to: 60, label: 'Normal' }, { from: 60, to: 100, label: 'High' }] });
      line(el('annotated'), { label: 'Annotated line', data: { x: [1, 2, 3, 4, 5], series: [{ name: 'A', values: [10, 22, 18, 30, 26] }] } },
        { features: [annotations({ items: [
          { kind: 'line', axis: 'y', value: 20, label: 'Target threshold for the quarter' },
          { kind: 'line', axis: 'x', value: 4.8, label: 'Release candidate frozen' },
          { kind: 'band', axis: 'x', from: 2, to: 3, label: 'Maintenance window' },
          { kind: 'point', x: 5, y: 26, label: 'Record peak demand' },
        ] })] });
    `,
  })).url;
});

afterAll(async () => {
  await closeBrowser();
  await server?.close();
});

const pageHtml = (dark: boolean) => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>Axylo SVG text legibility (${dark ? 'dark' : 'light'})</title>
  <link rel="stylesheet" href="/pages/page.css">
  <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
  ${dark ? '<link rel="stylesheet" href="/svg-text/dark.css">' : ''}
  <script src="/vendor/axe.min.js"></script>
</head>
<body>
  <main>
    <h1>SVG text legibility</h1>
    ${CHARTS.map(id => `<div class="chart" id="${id}"></div>`).join('\n    ')}
  </main>
  <script type="module" src="${bundleUrl}"></script>
</body>
</html>`;

describe('SVG text legibility in system Chrome under strict CSP', () => {
  for (const dark of [false, true]) {
    it(`keeps every label inside its SVG and legible (${dark ? 'dark' : 'light'})`, async () => {
      const name = `svg-text-${dark ? 'dark' : 'light'}`;
      const at = `/svg-text/${name}.html`;
      server.pages.set('/vendor/axe.min.js', { html: fs.readFileSync(axeSource, 'utf8'), headers: { 'content-type': 'text/javascript; charset=utf-8' } });
      server.pages.set('/svg-text/dark.css', {
        html: ':root{color-scheme:dark;background:#16181d;color:#e6e6e6}body{background:#16181d;color:#e6e6e6}',
        headers: { 'content-type': 'text/css; charset=utf-8' },
      });
      server.pages.set(at, { html: pageHtml(dark), headers: { 'content-security-policy': cspPolicy(name) } });
      const w = await open(server);
      await w.page.emulateMedia({ colorScheme: dark ? 'dark' : 'light' });
      await w.page.goto(`${server.origin}${at}`);
      for (const id of CHARTS) {
        const state = await drawn(w.page, `#${id}`);
        expect(state.marks, `#${id} marks`).toBeGreaterThan(0);
        expect(state.errorState, `#${id} errorState`).toBe(false);
      }

      const texts = await w.page.evaluate(() => {
        const out: { chart: string; text: string; clipped: boolean; fill: string; contrastInk: boolean }[] = [];
        for (const t of Array.from(document.querySelectorAll<SVGTextElement>('svg text'))) {
          const style = getComputedStyle(t);
          if (style.display === 'none' || style.visibility === 'hidden' || !(t.textContent ?? '').trim()) continue;
          const svg = t.ownerSVGElement;
          if (!svg) continue;
          const b = t.getBoundingClientRect(), s = svg.getBoundingClientRect();
          if (b.width === 0 && b.height === 0) continue;
          out.push({
            chart: t.closest('.chart')?.id ?? '?', text: t.textContent ?? '',
            clipped: b.left < s.left - 2 || b.right > s.right + 2 || b.top < s.top - 2 || b.bottom > s.bottom + 2,
            fill: style.fill,
            contrastInk: (t.getAttribute('fill') ?? '').startsWith('contrast-color('),
          });
        }
        return out;
      });
      expect(texts.length).toBeGreaterThan(CHARTS.length);
      expect(texts.filter(t => t.clipped).map(t => `${t.chart}: ${t.text}`)).toEqual([]);
      if (dark) expect(texts.filter(t => t.fill === 'rgb(0, 0, 0)' && !t.contrastInk).map(t => `${t.chart}: ${t.text}`)).toEqual([]);

      const axe = await w.page.evaluate(async () => {
        const a = (window as unknown as {
          axe: { run(ctx: Element, opts?: Record<string, unknown>): Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> };
        }).axe;
        const r = await a.run(document.body, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
        return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
      });
      expect(axe).toEqual([]);
      expect(server.reports.get(name) ?? []).toEqual([]);
      expect(problems(w)).toEqual([]);
      await w.context.close();
    }, 60_000);
  }
});
