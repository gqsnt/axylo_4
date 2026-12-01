/**
 * Campaign 3 packed ecosystem browser suite (real Chrome under strict CSP + axe-core WCAG 2.2 AA):
 * 1. @axylo/geo (choropleth, geoBubble, geoFlow)
 * 2. UX/Chrome & keyed sync v2 (tooltip, crosshair, zoom, brush, legend, title, annotations, compact, sync)
 * 3. @axylo/ssr (pure-Node HTML) -> @axylo/ssr/client hydrate() atomic zero-flash swap
 * 4. @axylo/web-components (<axylo-chart> Light DOM + Shadow DOM Constructable Stylesheets)
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundle, closeBrowser, cspPolicy, drawn, launch, open, problems, startServer, type Server } from './browser';
import { fixture } from './paths';

const require = createRequire(import.meta.url);
const axeSource = require.resolve('axe-core/axe.min.js');

let server: Server;
let bundleUrl = '';
let ssrLineHtml = '';
let ssrCompactHtml = '';

beforeAll(async () => {
  // Generate real SSR HTML in pure Node (zero DOM globals) from the packed @axylo/ssr tarball.
  const ssrScript = `
    import { renderToString, renderCompactToString } from '@axylo/ssr';
    import { lineDriver } from 'axylo/charts/line';
    const lineOut = renderToString(
      lineDriver,
      { label: 'SSR Hydrated Line', data: { x: [1, 2, 3, 4, 5], series: [{ name: 'Metric', values: [12, 18, 15, 27, 22] }] } },
      { width: 420, height: 220, idPrefix: 'ssr-line', includeTable: false }
    );
    const compactHtml = renderCompactToString(
      { label: 'SSR Sparkline', values: [3, 6, 4, 9, 7, 11], width: 120, height: 32 }
    );
    console.log(JSON.stringify({ lineHtml: lineOut.html, compactHtml }));
  `;
  const ssrRaw = execFileSync(process.execPath, ['--input-type=module', '-e', ssrScript], {
    cwd: fixture('npm'),
    encoding: 'utf8',
  });
  const ssrParsed = JSON.parse(ssrRaw.trim()) as { lineHtml: string; compactHtml: string };
  ssrLineHtml = ssrParsed.lineHtml;
  ssrCompactHtml = ssrParsed.compactHtml;

  server = await startServer();
  server.pages.set('/vendor/axe.min.js', {
    html: fs.readFileSync(axeSource, 'utf8'),
    headers: { 'content-type': 'text/javascript; charset=utf-8' },
  });
  await launch();

  bundleUrl = (await bundle({
    name: 'c3-ecosystem',
    cwd: fixture('npm'),
    format: 'esm',
    conditions: ['production'],
    contents: `
      import { line, lineDriver } from 'axylo/charts/line';
      import { area } from 'axylo/charts/area';
      import { compact } from 'axylo/charts/compact';
      import { tooltip } from 'axylo/features/tooltip';
      import { crosshair } from 'axylo/features/crosshair';
      import { zoom } from 'axylo/features/zoom';
      import { brush } from 'axylo/features/brush';
      import { legend, title, annotations } from 'axylo/features/chrome';
      import { createSyncGroup } from 'axylo/sync';
      import { choropleth } from '@axylo/geo/choropleth';
      import { geoBubble } from '@axylo/geo/bubble';
      import { geoFlow } from '@axylo/geo/flow';
      import { hydrate } from '@axylo/ssr/client';
      import { registerAxyloChart } from '@axylo/web-components';

      const el = (id: string) => document.getElementById(id)!;

      // 1. @axylo/geo (choropleth, geoBubble, geoFlow)
      const topology = {
        type: 'Topology' as const,
        arcs: [
          [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
          [[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]],
          [[0, 10], [10, 10], [10, 20], [0, 20], [0, 10]],
        ],
        objects: {
          regions: {
            type: 'GeometryCollection' as const,
            geometries: [
              { type: 'Polygon' as const, id: 'NW', properties: { name: 'Northwest' }, arcs: [[0]] },
              { type: 'Polygon' as const, id: 'NE', properties: { name: 'Northeast' }, arcs: [[1]] },
              { type: 'Polygon' as const, id: 'SW', properties: { name: 'Southwest' }, arcs: [[2]] },
            ],
          },
        },
      };
      const geoChoropleth = choropleth(
        el('geo-choropleth'),
        { label: 'Regional Revenue', topology, topologyOptions: { object: 'regions' }, values: { NW: 40, NE: 85, SW: 62 } },
        { features: [tooltip()] },
      );
      const geoBub = geoBubble(
        el('geo-bubble'),
        {
          label: 'City Volume',
          topology,
          topologyOptions: { object: 'regions' },
          data: [
            { id: 'c1', name: 'Alpha City', lon: 5, lat: 5, value: 120 },
            { id: 'c2', name: 'Beta City', lon: 15, lat: 5, value: 260 },
            { id: 'c3', name: 'Gamma City', lon: 5, lat: 15, value: 180 },
          ],
        },
        { features: [tooltip()] },
      );
      const geoFl = geoFlow(
        el('geo-flow'),
        {
          label: 'Trade Flows',
          topology,
          topologyOptions: { object: 'regions' },
          flows: [
            { from: 'NW', to: 'NE', fromName: 'Alpha', toName: 'Beta', value: 90 },
            { from: 'NE', to: 'SW', fromName: 'Beta', toName: 'Gamma', value: 45 },
          ],
        },
        { features: [tooltip()] },
      );

      // 2. Campaign 2 UX/chrome + keyed sync v2 + compact sparkline
      const xs = [1, 2, 3, 4, 5, 6];
      const sharedData = {
        x: xs,
        series: [
          { name: 'Orders', values: [12, 24, 19, 31, 28, 36] },
          { name: 'Returns', values: [3, 6, 4, 8, 5, 7] },
        ],
      };
      const uxLine = line(
        el('ux-line'),
        { label: 'Orders vs Returns', data: sharedData },
        {
          features: [
            tooltip(),
            crosshair(),
            zoom({ pan: true, wheel: true }),
            legend(),
            title({ title: 'Orders vs Returns', subtitle: 'Daily volume' }),
            annotations({
              items: [
                { kind: 'line', axis: 'y', value: 25, label: 'Target' },
                { kind: 'band', axis: 'x', from: 2, to: 4, label: 'Promo' },
                { kind: 'point', x: 4, y: 31, label: 'Peak' },
              ],
            }),
          ],
        },
      );
      let brushCount = 0;
      const uxArea = area(
        el('ux-area'),
        { label: 'Cumulative Volume', data: sharedData, stacked: true },
        {
          features: [
            tooltip(),
            brush({ mode: 'select', onChange: () => { brushCount++; } }),
          ],
        },
      );
      const sync = createSyncGroup();
      sync.add(uxLine);
      sync.add(uxArea);

      const spark = compact(el('ux-compact'), {
        label: 'Inline Spark',
        values: [4, 7, 5, 10, 8, 12, 9],
        width: 120,
        height: 32,
      });

      // 3. @axylo/ssr/client hydrate() — inspect pre-hydration SSR state before calling hydrate()
      const ssrHost = el('ssr-line-host');
      const ssrBeforeCount = ssrHost.querySelectorAll('[data-axylo-ssr]').length;
      const ssrHadSvgBefore = ssrHost.querySelectorAll('svg').length;
      const hydrated = hydrate(ssrHost, lineDriver, {
        options: {
          label: 'SSR Hydrated Line',
          data: { x: [1, 2, 3, 4, 5], series: [{ name: 'Metric', values: [12, 18, 15, 27, 22] }] },
        },
        features: [tooltip()],
      });

      // 4. @axylo/web-components (<axylo-chart> Light DOM & Shadow DOM)
      registerAxyloChart();
      const wcEvents: unknown[] = [];
      const wcWrap = el('wc-wrap');
      wcWrap.addEventListener('axylo-focus', (e: Event) => {
        wcEvents.push((e as CustomEvent).detail);
      });

      const wcLight = document.getElementById('wc-light') as HTMLElement & {
        driver: unknown;
        options: unknown;
        features: unknown;
        chart: unknown;
      };
      wcLight.driver = lineDriver;
      wcLight.features = [tooltip()];
      wcLight.options = {
        label: 'WC Light Line',
        data: { x: [1, 2, 3, 4], series: [{ name: 'Light', values: [5, 11, 8, 14] }] },
      };

      const wcShadow = document.getElementById('wc-shadow') as HTMLElement & {
        driver: unknown;
        options: unknown;
        features: unknown;
        chart: unknown;
      };
      wcShadow.driver = lineDriver;
      wcShadow.features = [tooltip(), legend()];
      wcShadow.options = {
        label: 'WC Shadow Line',
        data: { x: [1, 2, 3, 4], series: [{ name: 'Shadow', values: [7, 13, 9, 17], color: '#087e8b' }] },
      };

      (window as unknown as Record<string, unknown>).__c3 = {
        geoChoropleth,
        geoBub,
        geoFl,
        uxLine,
        uxArea,
        sync,
        spark,
        hydrated,
        ssrBeforeCount,
        ssrHadSvgBefore,
        wcLight,
        wcShadow,
        wcEvents,
        getBrushCount: () => brushCount,
      };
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
  <title>Axylo Campaign 3 Ecosystem</title>
  <link rel="stylesheet" href="/pages/page.css">
  <link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css">
  <script src="/vendor/axe.min.js"></script>
</head>
<body>
  <main>
    <h1>Axylo Campaign 3 Ecosystem</h1>
    <div class="chart" id="geo-choropleth"></div>
    <div class="chart" id="geo-bubble"></div>
    <div class="chart" id="geo-flow"></div>
    <div class="chart" id="ux-line"></div>
    <div class="chart" id="ux-area"></div>
    <div id="ux-compact"></div>
    <div class="chart" id="ssr-line-host">${ssrLineHtml}</div>
    <div id="ssr-compact-host">${ssrCompactHtml}</div>
    <div id="wc-wrap">
      <axylo-chart id="wc-light" width="420" height="220"></axylo-chart>
      <axylo-chart id="wc-shadow" shadow width="420" height="220"></axylo-chart>
    </div>
  </main>
  <script type="module" src="${bundleUrl}"></script>
</body>
</html>`;

describe('Campaign 3 packed ecosystem in real Chrome under strict CSP + axe-core', () => {
  it('positions and paints a shadow chart tooltip even when the document links the full stylesheet', async () => {
    const at = '/shadow-tooltip.html';
    server.pages.set(at, {
      html: pageHtml(),
      headers: { 'content-security-policy': cspPolicy('shadow-tooltip') },
    });
    const w = await open(server);
    try {
      await w.page.goto(`${server.origin}${at}`);
      const svg = w.page.locator('#wc-shadow .axylo-svg');
      const dot = w.page.locator('#wc-shadow .axylo-hover-dot');
      await svg.hover();
      const tip = w.page.locator('#wc-shadow .axylo-tooltip');
      await tip.waitFor({ state: 'visible' });
      const layout = await tip.evaluate((node: HTMLElement) => {
        const stage = node.closest('.axylo-stage')!;
        const bounds = node.getBoundingClientRect();
        const outer = stage.getBoundingClientRect();
        const css = getComputedStyle(node);
        const root = node.getRootNode() as ShadowRoot;
        return {
          absolute: css.position === 'absolute' && node.offsetParent === stage,
          inside: bounds.left >= outer.left && bounds.top >= outer.top
            && bounds.right <= outer.right && bounds.bottom <= outer.bottom,
          background: css.backgroundColor,
          linkedCss: getComputedStyle(document.documentElement).getPropertyValue('--axylo-stylesheet').trim(),
          legendDisplay: getComputedStyle(root.querySelector('.axylo-legend')!).display,
        };
      });
      expect(layout).toMatchObject({ absolute: true, inside: true, linkedCss: '1', legendDisplay: 'flex' });
      expect(layout.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(await tip.textContent()).toContain('Shadow');
      expect(await dot.evaluate(node => getComputedStyle(node).fill)).toBe('rgb(8, 126, 139)');
      expect(await dot.evaluate(node => getComputedStyle(node).stroke)).toBe('rgb(255, 255, 255)');
      expect(server.reports.get('shadow-tooltip') ?? []).toEqual([]);
      expect(problems(w)).toEqual([]);
    } finally {
      await w.context.close();
    }
  });

  it('verifies @axylo/geo, UX/chrome, keyed sync v2, @axylo/ssr hydration, and @axylo/web-components with 0 CSP and 0 axe violations', async () => {
    expect(ssrLineHtml).toContain('data-axylo-ssr="1"');
    expect(/\sstyle=/.test(ssrLineHtml)).toBe(false);
    expect(/\sstyle=/.test(ssrCompactHtml)).toBe(false);

    const at = '/c3/ecosystem.html';
    server.pages.set(at, {
      html: pageHtml(),
      headers: { 'content-security-policy': cspPolicy('c3-ecosystem') },
    });

    const w = await open(server);
    await w.page.goto(`${server.origin}${at}`);

    // Wait for all standard + geo + hydrated charts to render.
    for (const id of ['geo-choropleth', 'geo-bubble', 'geo-flow', 'ux-line', 'ux-area', 'ssr-line-host']) {
      const state = await drawn(w.page, `#${id}`);
      expect(state.figures, `#${id} figure`).toBe(1);
      expect(state.marks, `#${id} marks`).toBeGreaterThan(0);
      expect(state.errorState, `#${id} errorState`).toBe(false);
    }

    // Wait for web components' microtask-batched mount & ready promise.
    await w.page.waitForFunction(() => {
      const l = document.getElementById('wc-light');
      const s = document.getElementById('wc-shadow');
      return !!l?.querySelector('svg path') && !!s?.shadowRoot?.querySelector('svg path');
    });

    // 1. @axylo/geo keyboard readout + forced-colors check
    await w.page.locator('#geo-choropleth [tabindex="0"]').first().focus();
    await w.page.keyboard.press('Home');
    await w.page.keyboard.press('ArrowRight');
    const geoCheck = await w.page.evaluate(() => {
      const c3 = (window as unknown as { __c3: { geoChoropleth: { readout(): { text?: string } | null } } }).__c3;
      const el = document.querySelector('#geo-choropleth .axylo-geo-bin');
      return {
        readout: c3.geoChoropleth.readout()?.text ?? '',
        fill: el ? getComputedStyle(el).fill : '',
      };
    });
    expect(geoCheck.readout.length).toBeGreaterThan(3);
    expect(geoCheck.fill).not.toBe('');

    // 2. Campaign 2 UX/chrome + keyed sync v2 + compact sparkline
    const uxCheck = await w.page.evaluate(() => {
      const c3 = (window as unknown as {
        __c3: {
          uxLine: {
            zoom: { domain(): readonly [number, number] | null; setDomain(d: readonly [number, number]): void; reset(): void };
            legend: { visible(): readonly boolean[]; toggle(i: number): void };
            readout(): { text?: string } | null;
          };
          uxArea: { readout(): { text?: string } | null };
        };
      }).__c3;

      // Annotations rendered in SVG
      const annLines = document.querySelectorAll('#ux-line .axylo-annotation-line').length;
      const annBands = document.querySelectorAll('#ux-line .axylo-annotation-band').length;
      const annPts = document.querySelectorAll('#ux-line .axylo-annotation-point').length;
      const titleText = document.querySelector('#ux-line .axylo-title')?.textContent ?? '';

      // Legend toggle hides and restores series 1
      const beforeVis = [...c3.uxLine.legend.visible()];
      c3.uxLine.legend.toggle(1);
      const afterToggle = [...c3.uxLine.legend.visible()];
      c3.uxLine.legend.toggle(1);

      // Zoom domain programmatically + reset
      c3.uxLine.zoom.setDomain([2, 5]);
      const zoomed = c3.uxLine.zoom.domain();
      c3.uxLine.zoom.reset();

      // Compact sparkline has axylo + axylo-compact classes and zero tab stops
      const sparkSvg = document.querySelector('#ux-compact svg');
      const sparkClass = sparkSvg?.getAttribute('class') ?? '';
      const sparkTabStops = document.querySelectorAll('#ux-compact [tabindex]').length;

      return { annLines, annBands, annPts, titleText, beforeVis, afterToggle, zoomed, sparkClass, sparkTabStops };
    });
    expect(uxCheck.annLines).toBe(1);
    expect(uxCheck.annBands).toBe(1);
    expect(uxCheck.annPts).toBe(1);
    expect(uxCheck.titleText).toBe('Orders vs Returns');
    expect(uxCheck.beforeVis).toEqual([true, true]);
    expect(uxCheck.afterToggle).toEqual([true, false]);
    expect(uxCheck.zoomed).toEqual([2, 5]);
    expect(uxCheck.sparkClass).toContain('axylo');
    expect(uxCheck.sparkClass).toContain('axylo-compact');
    expect(uxCheck.sparkTabStops).toBe(0);

    // Keyboard focus on ux-line + Shift+ArrowRight pan preserves focus index
    await w.page.locator('#ux-line [tabindex="0"]').first().focus();
    await w.page.keyboard.press('Home');
    await w.page.keyboard.press('ArrowRight');
    const beforePan = await w.page.evaluate(() => {
      const c3 = (window as unknown as {
        __c3: {
          uxLine: { readout(): { text?: string } | null; zoom: { setDomain(d: readonly [number, number]): void } };
          uxArea: { readout(): { text?: string } | null };
        };
      }).__c3;
      const r1 = c3.uxLine.readout()?.text ?? '';
      const peer = c3.uxArea.readout()?.text ?? '';
      c3.uxLine.zoom.setDomain([1, 4]);
      return { r1, peer };
    });
    expect(beforePan.r1.length).toBeGreaterThan(0);
    expect(beforePan.peer.length).toBeGreaterThan(0);
    await w.page.keyboard.press('Shift+ArrowRight');
    const afterPan = await w.page.evaluate(() => {
      const c3 = (window as unknown as {
        __c3: {
          uxLine: { readout(): { text?: string } | null; zoom: { domain(): readonly [number, number] | null; reset(): void } };
        };
      }).__c3;
      const dom = c3.uxLine.zoom.domain();
      const r2 = c3.uxLine.readout()?.text ?? '';
      c3.uxLine.zoom.reset();
      return { dom, r2 };
    });
    expect(afterPan.r2).toBe(beforePan.r1);
    expect(afterPan.dom?.[0]).toBeGreaterThan(1);

    // 3. @axylo/ssr -> @axylo/ssr/client hydrate() zero-flash atomic swap
    await w.page.locator('#ssr-line-host [tabindex="0"]').first().focus();
    await w.page.keyboard.press('Home');
    await w.page.keyboard.press('ArrowRight');
    const ssrCheck = await w.page.evaluate(() => {
      const c3 = (window as unknown as {
        __c3: {
          ssrBeforeCount: number;
          ssrHadSvgBefore: number;
          hydrated: { readout(): { text?: string } | null };
        };
      }).__c3;
      return {
        ssrBeforeCount: c3.ssrBeforeCount,
        ssrHadSvgBefore: c3.ssrHadSvgBefore,
        leftoverSsr: document.querySelectorAll('#ssr-line-host [data-axylo-ssr]').length,
        figures: document.querySelectorAll('#ssr-line-host figure').length,
        readout: c3.hydrated.readout()?.text ?? '',
      };
    });
    expect(ssrCheck.ssrBeforeCount).toBe(1);
    expect(ssrCheck.ssrHadSvgBefore).toBe(1);
    expect(ssrCheck.leftoverSsr).toBe(0);
    expect(ssrCheck.figures).toBe(1);
    expect(ssrCheck.readout).toContain('Metric');

    // 4. @axylo/web-components Light DOM + Shadow DOM Constructable Stylesheets + bubbling axylo-focus
    await w.page.locator('#wc-light [tabindex="0"]').first().focus();
    await w.page.keyboard.press('Home');
    await w.page.keyboard.press('ArrowRight');
    const wcCheck = await w.page.evaluate(() => {
      const c3 = (window as unknown as { __c3: { wcEvents: unknown[] } }).__c3;
      const shadowHost = document.getElementById('wc-shadow')!;
      const sr = shadowHost.shadowRoot!;
      const adoptedCount = sr.adoptedStyleSheets.length;
      const styleTagsInShadow = sr.querySelectorAll('style').length;
      const styleTagsInDoc = document.querySelectorAll('style').length;
      const shadowMarks = sr.querySelectorAll('svg path').length;
      return {
        adoptedCount,
        styleTagsInShadow,
        styleTagsInDoc,
        shadowMarks,
        focusEvents: c3.wcEvents.length,
      };
    });
    expect(wcCheck.adoptedCount).toBeGreaterThan(0);
    expect(wcCheck.styleTagsInShadow).toBe(0);
    expect(wcCheck.styleTagsInDoc).toBe(0);
    expect(wcCheck.shadowMarks).toBeGreaterThan(0);
    expect(wcCheck.focusEvents).toBeGreaterThan(0);

    // axe-core WCAG 2.2 AA (including target-size >= 24x24) across the entire document under strict CSP
    const axe = await w.page.evaluate(async () => {
      const a = (window as unknown as {
        axe: { run(ctx: Element, opts?: Record<string, unknown>): Promise<{ violations: { id: string; impact: string | null; nodes: unknown[] }[] }> };
      }).axe;
      const r = await a.run(document.body, { rules: { 'target-size': { enabled: true } } });
      return r.violations.map(v => ({ id: v.id, impact: v.impact, nodes: v.nodes.length }));
    });
    expect(axe).toEqual([]);

    // Disconnect web components cleanly and verify zero errors
    await w.page.evaluate(() => {
      document.getElementById('wc-light')?.remove();
      document.getElementById('wc-shadow')?.remove();
    });

    expect(server.reports.get('c3-ecosystem') ?? []).toEqual([]);
    expect(problems(w)).toEqual([]);
    await w.context.close();
  }, 60_000);
});
