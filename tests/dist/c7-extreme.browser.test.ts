import fs from 'node:fs';
/**
 * Campaign 7 Wave 4E: the packed production bundle at extreme scale in system Chrome, under strict CSP
 * (style-src 'self'), on a Retina (dpr 2) context. Six representative charts: 100k line (hairline stroke and
 * device-pixel snapped vertices), 1k bubble (the 200-bubble cutoff into compound paths), 20k translucent
 * scatter (bounded paths), 1k-node tree, 200×200 run-merged heatmap and a dense chord (capped ribbons, full
 * table). Bounds are derived from the fixtures below, not from a run.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { Browser, BrowserContext, ConsoleMessage, Page } from 'playwright-core';
import { bundle, closeBrowser, cspPolicy, drawn, launch, problems, startServer, type Server, type Watched } from './browser';
import { fixture } from './paths';

const require = createRequire(import.meta.url);
const axeSource = require.resolve('axe-core/axe.min.js');

const IDS = ['line', 'bubble', 'scatter', 'tree', 'heatmap', 'chord'] as const;
const CHORD_GROUPS = 60;
let server: Server;
let chrome: Browser;
let bundleUrl = '';

beforeAll(async () => {
  server = await startServer();
  chrome = await launch();
  bundleUrl = (await bundle({
    name: 'c7-extreme',
    cwd: fixture('npm'),
    format: 'esm',
    conditions: ['production'],
    contents: `
      import { line, bubble, scatter, tree, heatmap, chord } from 'axylo';
      const el = (id: string) => document.getElementById(id)!;
      let seed = 7;
      const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
      const ramp = (n: number, f: (i: number) => number) => { const a = new Float64Array(n); for (let i = 0; i < n; i++) a[i] = f(i); return a; };
      type Node = { label: string; value?: number; children?: Node[] };
      const nodes: Node[] = Array.from({ length: 1023 }, (_, k) => ({ label: 'n' + k }));
      for (let k = 1; k < nodes.length; k++) (nodes[(k - 1) >> 1]!.children ??= []).push(nodes[k]!);
      for (const n of nodes) if (!n.children) n.value = 1;
      const g = ${CHORD_GROUPS};
      const charts = {
        line: line(el('line'), { label: 'Line 100k', data: { x: ramp(100000, i => i), series: [{ name: 'A', values: ramp(100000, i => Math.sin(i / 50) * 40 + 50 + rnd() * 5) }] } }),
        bubble: bubble(el('bubble'), { label: 'Bubble 1k', series: [{ name: 'B', x: ramp(1000, () => rnd() * 100), y: ramp(1000, () => rnd() * 100), size: ramp(1000, () => 1 + rnd() * 30) }] }),
        scatter: scatter(el('scatter'), { label: 'Scatter 20k', series: [{ name: 'P', x: ramp(20000, () => rnd() * 100), y: ramp(20000, () => rnd() * 100) }] }),
        tree: tree(el('tree'), { label: 'Tree 1k', data: nodes[0]! }),
        heatmap: heatmap(el('heatmap'), { label: 'Heatmap 200x200', rows: 200, cols: 200, values: ramp(40000, i => Math.floor(i / 7) % 5) }),
        chord: chord(el('chord'), { label: 'Dense chord', labels: Array.from({ length: g }, (_, i) => 'g' + i), matrix: Array.from({ length: g }, (_, i) => Array.from({ length: g }, (_, j) => (i === j ? 0 : 1 + ((i + j) % 5)))) }),
      };
      (window as unknown as Record<string, unknown>).__c7 = { charts };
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
  <title>Axylo C7 extreme scale</title>
  <link rel="stylesheet" href="/pages/page.css">
  <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
  <script src="/vendor/axe.min.js"></script>
</head>
<body>
  <main>
    <h1>Extreme-scale charts</h1>
    ${IDS.map(id => `<div class="chart" id="${id}"></div>`).join('\n    ')}
  </main>
  <script type="module" src="${bundleUrl}"></script>
</body>
</html>`;

/** Like open() in ./browser, but on a dpr-2 context so the Retina hairline path is exercised. */
async function openRetina(): Promise<Watched> {
  const context: BrowserContext = await chrome.newContext({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 2, locale: 'en-US', timezoneId: 'UTC' });
  const external: string[] = [];
  await context.route(url => !url.href.startsWith(server.origin), route => { external.push(route.request().url()); return route.abort(); });
  // Installed before any page script, so violations raised while the bundle mounts are seen.
  await context.addInitScript(() => {
    const g = window as unknown as { __violations: string[] };
    g.__violations = [];
    document.addEventListener('securitypolicyviolation', e => g.__violations.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  const page: Page = await context.newPage();
  const watched: Watched = { page, context, console: [], errors: [], external };
  page.on('console', (m: ConsoleMessage) => watched.console.push({ type: m.type(), text: m.text() }));
  page.on('pageerror', e => watched.errors.push(String(e)));
  return watched;
}

describe('C7 extreme-scale packed charts in system Chrome under strict CSP at dpr 2', () => {
  it('draws six high-scale charts bounded, accessible and clean', async () => {
    const at = '/c7/extreme.html';
    server.pages.set('/vendor/axe.min.js', { html: fs.readFileSync(axeSource, 'utf8'), headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    server.pages.set(at, { html: pageHtml(), headers: { 'content-security-policy': cspPolicy('c7-extreme') } });
    const w = await openRetina();
    try {
      await w.page.goto(`${server.origin}${at}`);
      for (const id of IDS) {
        const state = await drawn(w.page, `#${id}`, 30000);
        expect(state.figures, `#${id} figure`).toBe(1);
        expect(state.marks, `#${id} marks`).toBeGreaterThan(0);
        expect(state.errorState, `#${id} errorState`).toBe(false);
      }

      const seen = await w.page.evaluate(async (groups) => {
        const q = (sel: string) => Array.from(document.querySelectorAll(sel));
        const count = (id: string, tag: string) => q(`#${id} svg ${tag}`).length;
        const elements = (id: string) => q(`#${id} svg *`).length;
        const linePaths = q('#line svg path').filter(p => (p.getAttribute('d') ?? '').length > 1000);
        const longest = linePaths.sort((a, b) => (b.getAttribute('d') ?? '').length - (a.getAttribute('d') ?? '').length)[0];
        const d = longest?.getAttribute('d') ?? '';
        const nums = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
        // Only x snaps: at dpr 2 a device-column center is (floor(px * 2) + 0.5) / 2, a quarter
        // CSS pixel. The clipped exterior endpoints keep their exact x, so they are left out.
        const xs = nums.filter((_, i) => i % 2 === 0).slice(2, -2);
        const offGrid = xs.filter(x => Math.abs(x * 2 - 0.5 - Math.round(x * 2 - 0.5)) > 1e-6).length;
        const v = (window as unknown as { __c7: { charts: Record<string, { openTable(): void; closeTable(): void }> } }).__c7;
        v.charts.chord!.openTable();
        const chordRows = q('#chord table tbody tr').length;
        const chordTable = q('#chord table').length;
        const a = (window as unknown as { axe: { run(ctx: Element): Promise<{ violations: { id: string }[] }> } }).axe;
        const openAxe = (await a.run(document.querySelector('main')!)).violations.map(x => x.id);
        v.charts.chord!.closeTable();
        const closedAxe = (await a.run(document.querySelector('main')!)).violations.map(x => x.id);
        return {
          lineStroke: longest?.getAttribute('stroke-width') ?? getComputedStyle(longest ?? document.body).strokeWidth,
          lineNums: nums.length,
          offGrid,
          lineElements: elements('line'),
          bubbleMarks: count('bubble', 'circle') + count('bubble', 'path'),
          scatterPaths: count('scatter', 'path') + count('scatter', 'circle'),
          treeElements: elements('tree'),
          heatRects: count('heatmap', 'rect'),
          chordRibbons: count('chord', 'path'),
          chordRows,
          chordTable,
          groups,
          openAxe,
          closedAxe,
          styles: document.querySelectorAll('style').length,
          violations: (window as unknown as { __violations: string[] }).__violations,
        };
      }, CHORD_GROUPS);

      // H1/W0 Retina hairline: one CSS pixel stroke, vertices snapped to the device grid.
      expect(seen.lineStroke, 'line stroke-width').toBe('1');
      expect(seen.lineNums, 'line path coordinates').toBeGreaterThan(0);
      expect(seen.offGrid, 'line vertices off the dpr-2 grid').toBe(0);
      expect(seen.lineElements, 'line SVG bounded').toBeLessThan(1000);
      // 1k bubbles exceed the 200 cutoff, so they draw as compound paths instead of one mark each.
      expect(seen.bubbleMarks, 'bubble marks after cutoff').toBeLessThanOrEqual(200);
      // C4: 20k translucent points batch into a bounded number of paths.
      expect(seen.scatterPaths, 'scatter paths').toBeLessThan(200);
      // H4: 1023 nodes and 1022 links batch, far below one element per node.
      expect(seen.treeElements, 'tree SVG bounded').toBeLessThan(1023);
      // H3: runs of 7 equal values along each 200-cell row give at most ceil(200 / 7) + 1 = 30 runs per row.
      expect(seen.heatRects, 'heatmap merged runs').toBeLessThanOrEqual(200 * 30);
      // C3: 60 × 59 = 3540 non-zero pairs; ribbons are capped below that, the table lists every group.
      expect(seen.chordRibbons, 'chord ribbons capped').toBeLessThan(seen.groups * (seen.groups - 1));
      expect(seen.chordTable, 'chord table').toBe(1);
      expect(seen.chordRows, 'chord table rows').toBeGreaterThanOrEqual(seen.groups);

      expect(seen.openAxe, 'axe-core with chord table open').toEqual([]);
      expect(seen.closedAxe, 'axe-core').toEqual([]);
      expect(seen.styles, '<style> injections').toBe(0);
      expect(seen.violations, 'securitypolicyviolation events').toEqual([]);
      expect(server.reports.get('c7-extreme') ?? [], 'CSP reports').toEqual([]);
      expect(problems(w), 'console errors').toEqual([]);
      expect(w.external, 'external requests').toEqual([]);
    } finally {
      await w.context.close();
    }
  }, 180000);
});
