/**
 * Spec DX8, the browser half: the packed files under a strict Content Security Policy sent as a real
 * response header, with no 'unsafe-inline' and no 'unsafe-eval' for scripts or styles (browser.ts, cspPolicy):
 *
 *   default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; report-uri /csp-report/<page>
 *
 * Validates both stylesheet delivery modes: linked `style.css` and explicit `styles()` feature adoption.
 * Every page draws line, area, bar, scatter, donut and compact charts with markup-like strings in labels
 * and data names, opens each accessible table, and must produce no `securitypolicyviolation` event, no CSP
 * report, no console/page error, no created markup elements, and no error-severity diagnostics.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import fs from 'node:fs';
import { bundle, closeBrowser, cspPolicy, drawn, figureName, launch, open, startServer, type Server } from './browser';
import { fixture, here } from './paths';

const IMG = '<img src=x onerror="window.__xss=(window.__xss||0)+1">';
const SCRIPT = '<script>window.__xss=(window.__xss||0)+1</script>';
const CHARTS = ['line', 'area', 'bar', 'scatter', 'donut', 'compact'] as const;
const TITLES: Record<(typeof CHARTS)[number], string> = {
  line: `Sessions ${IMG}`,
  area: `Stacked ${SCRIPT}`,
  bar: `Revenue ${IMG}`,
  scatter: `Latency ${SCRIPT}`,
  donut: `Browsers ${IMG}`,
  compact: `Compact ${IMG}`,
};

let server: Server;
const scripts: Record<string, string> = {};
const pages = path.join(here, 'pages');

beforeAll(async () => {
  server = await startServer();
  await launch();
  for (const useStyles of [false, true]) {
    const suffix = useStyles ? 'styles' : 'linked';
    scripts[`classic-${suffix}`] = (await bundle({
      name: `csp-charts-classic-${suffix}`,
      cwd: pages,
      contents: `import { makeCharts, type Library } from './charts';\nmakeCharts((window as unknown as { Axylo: Library }).Axylo, ${useStyles});`,
    })).url;
    for (const condition of ['production', 'development']) {
      scripts[`module-${condition}-${suffix}`] = (await bundle({
        name: `csp-charts-module-${condition}-${suffix}`,
        cwd: fixture('npm'),
        format: 'esm',
        conditions: [condition],
        allow: [pages],
        contents: `import * as A from 'axylo';\nimport { makeCharts } from ${JSON.stringify(path.join(pages, 'charts'))};\nmakeCharts(A, ${useStyles});`,
      })).url;
    }
  }
});
afterAll(async () => { await closeBrowser(); await server?.close(); });

const declaredSeries1 = (): string => {
  const css = fs.readFileSync(fixture('npm', 'node_modules/axylo/dist/style.css'), 'utf8');
  const m = /--axylo-default-series-1\s*:\s*([^;}]+)/.exec(css);
  if (!m) throw new Error('style.css: missing --axylo-default-series-1');
  const raw = m[1]!.trim();
  const pair = /^light-dark\(\s*(#[0-9a-fA-F]{6})\s*,/.exec(raw);
  return (pair ? pair[1]! : raw).toLowerCase();
};

const PAGES: string[] = [];

const LOADERS = {
  'script tag, production (axylo.iife.min.js)': (linked: boolean) =>
    `<script src="/script/node_modules/axylo/dist/axylo.iife.min.js"></script><script src="${scripts[`classic-${linked ? 'linked' : 'styles'}`]}"></script>`,
  'script tag, development (axylo.iife.js)': (linked: boolean) =>
    `<script src="/script/node_modules/axylo/dist/axylo.iife.js"></script><script src="${scripts[`classic-${linked ? 'linked' : 'styles'}`]}"></script>`,
  'bundled module, production condition': (linked: boolean) =>
    `<script type="module" src="${scripts[`module-production-${linked ? 'linked' : 'styles'}`]}"></script>`,
  'bundled module, development condition': (linked: boolean) =>
    `<script type="module" src="${scripts[`module-development-${linked ? 'linked' : 'styles'}`]}"></script>`,
};

function html(loader: string, linked: boolean): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Axylo under a strict policy</title>
<link rel="stylesheet" href="/pages/page.css">
${linked ? '<link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">' : ''}
<script src="/pages/observe.js"></script>
</head><body>
<h1>Charts under a strict policy</h1>
${CHARTS.map(id => `<div class="${id === 'compact' ? 'tile' : 'chart'}" id="${id}"></div>`).join('\n')}
${loader}
</body></html>`;
}

interface Seen {
  violations: unknown[];
  created: string[];
  xss: unknown;
  diagnostics: { chart: number; code: string; severity: string }[];
  adopted: number;
  styleElements: number;
  linkedActive: boolean;
}

let counter = 0;
describe.each(Object.entries(LOADERS))('%s', (_label, loader) => {
  describe.each([['explicit styles() feature', false], ['linked style.css', true]] as const)('stylesheet %s', (_how, linked) => {
    it('draws every chart type, opens tables, inserts text literally, with no violation or console error', async () => {
      const id = `page-${++counter}`;
      const at = `/csp/${id}.html`;
      PAGES.push(id);
      server.pages.set(at, { html: html(loader(linked), linked), headers: { 'content-security-policy': cspPolicy(id) } });
      const w = await open(server);
      try {
        const response = await w.page.goto(`${server.origin}${at}`);
        expect(response?.headers()['content-security-policy']).toBe(cspPolicy(id));

        for (const chartId of CHARTS) {
          const state = await drawn(w.page, `#${chartId}`);
          expect(state.figures, `#${chartId} figures`).toBe(1);
          expect(state.marks, `#${chartId} marks`).toBeGreaterThan(0);
          expect(state.errorState, `#${chartId} error state`).toBe(false);
          expect(await figureName(w.page, `#${chartId}`), `#${chartId} name`).toContain(TITLES[chartId].slice(0, 20));
        }

        // The stylesheet took effect: --axylo-default-series-1 resolves from style.css or adopted styles().
        const hex = declaredSeries1();
        const style = await w.page.evaluate(() => {
          const figure = document.querySelector('#line figure')!;
          return {
            series1: getComputedStyle(figure).getPropertyValue('--axylo-default-series-1').trim(),
          };
        });
        expect(style.series1.toLowerCase()).toMatch(new RegExp(`^(${hex}|light-dark\\(\\s*${hex}\\s*,.*\\))$`));

        // Accessible tables open and render markup payloads literally as text.
        const tableTexts = await w.page.evaluate(() => {
          const charts = (window as unknown as { __charts: { openTable(): void; closeTable(): void }[] }).__charts;
          const out: string[] = [];
          for (let i = 0; i < 5; i++) {
            charts[i]!.openTable();
            const table = document.querySelectorAll('table')[0];
            out.push(table?.textContent ?? '');
            charts[i]!.closeTable();
          }
          return out;
        });
        for (let i = 0; i < 5; i++) {
          expect(tableTexts[i]!.length, `table ${i} text`).toBeGreaterThan(0);
          expect(tableTexts[i]!, `table ${i} literal payload`).toMatch(/<img src=x onerror=|<script>/);
        }

        await w.page.waitForTimeout(250);
        const seen: Seen = await w.page.evaluate(() => {
          const g = window as unknown as Record<string, unknown>;
          const charts = (g.__charts as { diagnostics(): { code: string; severity: string }[] }[] | undefined) ?? [];
          const link = Array.from(document.styleSheets).find(s => s.href?.endsWith('/style.css'));
          return {
            violations: g.__violations as unknown[],
            created: g.__created as string[],
            xss: g.__xss ?? null,
            diagnostics: charts.flatMap((c, chart) => c.diagnostics().map(d => ({ chart, code: d.code, severity: d.severity }))),
            adopted: document.adoptedStyleSheets.length,
            styleElements: document.querySelectorAll('style').length,
            linkedActive: !!link && !link.disabled,
          };
        });
        const errors = [...w.errors, ...w.console.filter(m => m.type === 'error').map(m => m.text)];

        expect(seen.violations, 'securitypolicyviolation events').toEqual([]);
        expect(server.reports.get(id) ?? [], 'reports sent to this page report URI').toEqual([]);
        expect(errors, 'console errors and page errors').toEqual([]);
        expect(seen.created, 'elements created from markup in text').toEqual([]);
        expect(seen.xss, 'payload ran').toBeNull();
        expect(seen.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        expect(seen.styleElements, 'the library creates no <style> element').toBe(0);
        if (linked) {
          expect(seen.linkedActive).toBe(true);
          expect(seen.adopted, 'nothing adopted when the page links style.css').toBe(0);
        } else {
          expect(seen.adopted, 'the stylesheet adopted via styles()').toBeGreaterThanOrEqual(1);
        }

        // Removing that stylesheet removes its custom properties.
        const without = await w.page.evaluate(linkedPage => {
          if (linkedPage) Array.from(document.styleSheets).find(x => x.href?.endsWith('/style.css'))!.disabled = true;
          else document.adoptedStyleSheets = [];
          return getComputedStyle(document.querySelector('#line figure')!).getPropertyValue('--axylo-default-series-1').trim();
        }, linked);
        expect(without).toBe('');
        expect(w.external).toEqual([]);
      } finally {
        await w.context.close();
      }
    });
  });
});

describe.each(Object.entries(LOADERS))('Trusted Types enforced, %s', (_label, loader) => {
  it('charts, tooltips, legends and tables cause no Trusted Types or CSP violation', async ctx => {
    const id = `page-${++counter}`;
    const at = `/csp/${id}.html`;
    PAGES.push(id);
    const policy = cspPolicy(id, { trustedTypes: true });
    server.pages.set(at, { html: html(loader(false), false), headers: { 'content-security-policy': policy } });
    const w = await open(server);
    try {
      const response = await w.page.goto(`${server.origin}${at}`);
      expect(response?.headers()['content-security-policy']).toBe(policy);
      if (!(await w.page.evaluate(() => 'trustedTypes' in window))) ctx.skip();
      for (const chartId of CHARTS) {
        const state = await drawn(w.page, `#${chartId}`);
        expect(state.marks, `#${chartId} marks`).toBeGreaterThan(0);
        expect(state.errorState, `#${chartId} error state`).toBe(false);
        // Hover across the plot so the tooltip renders its (markup-bearing) series/label text.
        const box = await w.page.locator(`#${chartId} svg`).first().boundingBox();
        if (box) for (const f of [0.3, 0.5, 0.7]) await w.page.mouse.move(box.x + box.width * f, box.y + box.height / 2);
      }
      const shown = await w.page.evaluate(() => {
        const charts = (window as unknown as { __charts: { openTable(): void; closeTable(): void }[] }).__charts;
        const texts: string[] = [];
        for (let i = 0; i < 5; i++) {
          charts[i]!.openTable();
          texts.push(document.querySelectorAll('table')[0]?.textContent ?? '');
          charts[i]!.closeTable();
        }
        return { texts, tooltips: document.querySelectorAll('.axylo-tooltip').length, legends: document.querySelectorAll('.axylo-legend').length };
      });
      expect(shown.tooltips, 'tooltip rendered under Trusted Types').toBeGreaterThan(0);
      for (const t of shown.texts) expect(t).toMatch(/<img src=x onerror=|<script>/);
      await w.page.waitForTimeout(250);
      const seen = await w.page.evaluate(() => {
        const g = window as unknown as Record<string, unknown>;
        return { violations: g.__violations as unknown[], created: g.__created as string[], xss: g.__xss ?? null };
      });
      const errors = [...w.errors, ...w.console.filter(m => m.type === 'error').map(m => m.text)];
      expect(seen.violations, 'securitypolicyviolation events (incl. require-trusted-types-for)').toEqual([]);
      expect(server.reports.get(id) ?? [], 'reports sent to this page report URI').toEqual([]);
      expect(errors, 'console errors and page errors').toEqual([]);
      expect(seen.created).toEqual([]);
      expect(seen.xss).toBeNull();
    } finally {
      await w.context.close();
    }
  });
});

describe('the instruments themselves', () => {
  it('catch text inserted as HTML: the observer records the element, and each report names its directive and page', async () => {
    const id = 'negative-control';
    const at = `/csp/${id}.html`;
    server.pages.set(at, {
      html: '<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>control</title><script src="/pages/observe.js"></script></head><body><script src="/pages/inject.js"></script></body></html>',
      headers: { 'content-security-policy': cspPolicy(id) },
    });
    const w = await open(server);
    try {
      await w.page.goto(`${server.origin}${at}`);
      await expect.poll(() => (server.reports.get(id) ?? []).length, { timeout: 5000 }).toBe(2);
      const seen = await w.page.evaluate(() => {
        const g = window as unknown as Record<string, unknown>;
        return { created: g.__created as string[], violations: (g.__violations as { effective: string }[]).map(v => v.effective).sort(), xss: g.__xss ?? null };
      });
      const reports = (server.reports.get(id) as { 'csp-report': Record<string, string> }[]).map(r => r['csp-report']);
      expect(reports.map(r => r['effective-directive'] ?? r['violated-directive']).sort()).toEqual(['script-src-attr', 'style-src-attr']);
      for (const r of reports) expect(r['document-uri']).toBe(`${server.origin}${at}`);
      expect(seen.violations).toEqual(['script-src-attr', 'style-src-attr']);
      expect(seen.created.some(e => e.startsWith('<img'))).toBe(true);
      expect(seen.xss).toBeNull();
    } finally {
      await w.context.close();
    }
  });

  it('no page has received a report since its test ended', async () => {
    await new Promise(r => setTimeout(r, 500));
    expect(PAGES.length).toBe(12);
    expect(Object.fromEntries(PAGES.map(p => [p, server.reports.get(p) ?? []]))).toEqual(Object.fromEntries(PAGES.map(p => [p, []])));
    expect([...server.reports.keys()].filter(k => !PAGES.includes(k) && k !== 'negative-control')).toEqual([]);
  });
});
