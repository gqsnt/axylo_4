/**
 * Packed real-Chrome browser integration test for `axylo/export`:
 * verifies `toCsv`, `toSvgString`, `exportSvg` (Blob `.text()`), and `exportPng` (Blob `{ scale }`)
 * on a vNext `line` chart, including chart-handle and element-target parity, standalone SVG
 * (resolved paint, zero `var(--axylo-...)`), real decoded PNG dimensions, and exact CSV data
 * with the accessible table closed and open under a strict CSP.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundle, closeBrowser, cspPolicy, drawn, launch, open, problems, startServer, type Server } from './browser';
import { fixture } from './paths';

let server: Server;
let scriptUrl = '';

beforeAll(async () => {
  server = await startServer();
  await launch();
  scriptUrl = (await bundle({
    name: 'export-e2e',
    cwd: fixture('npm'),
    format: 'esm',
    conditions: ['production'],
    contents: `
      import { line } from 'axylo/charts/line';
      import { toCsv, toSvgString, exportSvg, exportPng } from 'axylo/export';

      const el = document.getElementById('chart')!;
      el.style.width = '600px';
      el.style.height = '300px';
      const chart = line(el, {
        label: 'Monthly Revenue',
        data: {
          x: [1, 2, 3],
          series: [
            { name: 'Revenue', values: [1200, 1450.5, 1380] },
            { name: 'Cost', values: [800, 910, 895] },
          ],
        },
      });
      (window as unknown as Record<string, unknown>).__exp = {
        chart, el, toCsv, toSvgString, exportSvg, exportPng,
      };
    `,
  })).url;
});

afterAll(async () => {
  await closeBrowser();
  await server?.close();
});

describe('axylo/export packed Chrome integration', () => {
  it('exports exact CSV, standalone SVG, and scaled PNG with handle and element parity', async () => {
    // Allow blob: / data: only for img-src so exportPng rasterization works alongside strict script-src/style-src 'self'.
    const policy = cspPolicy('export').replace("default-src 'self';", "default-src 'self'; img-src 'self' blob: data:;");
    server.pages.set('/export.html', {
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Export</title><link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css"></head><body><div id="chart"></div><script type="module" src="${scriptUrl}"></script></body></html>`,
      headers: { 'content-security-policy': policy },
    });

    const watched = await open(server);
    const { page } = watched;
    await page.goto(`${server.origin}/export.html`);
    try {
      const state = await drawn(page, '#chart');
      expect(state.figures).toBe(1);
      expect(state.marks).toBeGreaterThan(0);
      expect(state.errorState).toBe(false);

      type Api = {
        chart: { openTable(): void; closeTable(): void };
        el: HTMLElement;
        toCsv(t: unknown): string;
        toSvgString(t: unknown): string;
        exportSvg(t: unknown): Blob;
        exportPng(t: unknown, o?: { scale?: number; background?: string }): Promise<Blob>;
      };

      // 1. Standalone SVG + exportSvg Blob .text() + chart/element parity
      const svgResult = await page.evaluate(async () => {
        const api = (window as unknown as { __exp: Api }).__exp;
        const byHandle = api.toSvgString(api.chart);
        const byElement = api.toSvgString(api.el);
        const blob = api.exportSvg(api.chart);
        const blobText = await blob.text();
        return {
          parity: byHandle === byElement,
          blobType: blob.type,
          blobMatches: blobText === byHandle,
          startsSvg: byHandle.startsWith('<svg ') && byHandle.includes('xmlns="http://www.w3.org/2000/svg"'),
          hasVar: byHandle.includes('var(--axylo-'),
          hasPath: byHandle.includes('<path '),
          hasStroke: /stroke="(?:rgb|#)/.test(byHandle),
          length: byHandle.length,
        };
      });
      expect(svgResult.parity).toBe(true);
      expect(svgResult.blobType).toBe('image/svg+xml');
      expect(svgResult.blobMatches).toBe(true);
      expect(svgResult.startsSvg).toBe(true);
      expect(svgResult.hasVar).toBe(false);
      expect(svgResult.hasPath).toBe(true);
      expect(svgResult.hasStroke).toBe(true);
      expect(svgResult.length).toBeGreaterThan(300);

      // 2. PNG rasterization at 1x and 2x scale -> decoded image dimensions match SVG box * scale
      const pngResult = await page.evaluate(async () => {
        const api = (window as unknown as { __exp: Api }).__exp;
        const box = api.el.querySelector('svg')!.getBoundingClientRect();
        const decode = async (blob: Blob) => {
          const url = URL.createObjectURL(blob);
          try {
            return await new Promise<{ w: number; h: number }>((resolve, reject) => {
              const img = new Image();
              img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
              img.onerror = reject;
              img.src = url;
            });
          } finally {
            URL.revokeObjectURL(url);
          }
        };
        const png1 = await api.exportPng(api.chart, { scale: 1 });
        const png2 = await api.exportPng(api.el, { scale: 2, background: '#ffffff' });
        const d1 = await decode(png1);
        const d2 = await decode(png2);
        return {
          boxW: Math.round(box.width),
          boxH: Math.round(box.height),
          t1: png1.type,
          s1: png1.size,
          d1,
          t2: png2.type,
          s2: png2.size,
          d2,
        };
      });
      expect(pngResult.t1).toBe('image/png');
      expect(pngResult.t2).toBe('image/png');
      expect(pngResult.s1).toBeGreaterThan(200);
      expect(pngResult.s2).toBeGreaterThan(200);
      expect(pngResult.d1).toEqual({ w: pngResult.boxW, h: pngResult.boxH });
      expect(pngResult.d2).toEqual({ w: pngResult.boxW * 2, h: pngResult.boxH * 2 });

      // 3. CSV exact data (closed and open table, handle and element parity)
      const csvResult = await page.evaluate(() => {
        const api = (window as unknown as { __exp: Api }).__exp;
        const closedHandle = api.toCsv(api.chart);
        const closedElement = api.toCsv(api.el);
        api.chart.openTable();
        const tableRows = document.querySelectorAll('#chart table tbody tr').length;
        const openHandle = api.toCsv(api.chart);
        api.chart.closeTable();
        return { closedHandle, closedElement, openHandle, tableRows };
      });
      expect(csvResult.closedHandle).toBe(csvResult.closedElement);
      expect(csvResult.openHandle).toBe(csvResult.closedHandle);
      expect(csvResult.tableRows).toBe(3);
      expect(csvResult.closedHandle).toBe(
        'X,Revenue,Cost\r\n1,1200,800\r\n2,1450.5,910\r\n3,1380,895\r\n',
      );

      expect(problems(watched)).toEqual([]);
      expect(server.reports.get('export') ?? []).toEqual([]);
    } finally {
      await watched.context.close();
    }
  });
});
