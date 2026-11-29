/**
 * Spec DX8: creating, destroying and creating again on the same element works and leaks nothing, the sequence a
 * framework's strict or development mode produces. On the packed core, without any framework, by both routes
 * a page loads it: a bundled module (production condition) and the script-tag file.
 *
 * On one element: create, destroy, create again. Then one figure; the destroyed handle is inert (update,
 * append and zoom change nothing, and its listeners receive no focus events while the live chart's do). After the
 * final destroy the element is exactly as the page wrote it, and nothing responds to resize, the pointer or the keyboard: the
 * listeners, observers and animation frames registered since the first create are gone, as far as the page can
 * observe them (pages/instrument.js wraps the platform's registration calls before the library loads).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bundle, closeBrowser, drawn, launch, open, problems, startServer, type Server } from './browser';
import { fixture } from './paths';

let server: Server;
let module = '';
beforeAll(async () => {
  server = await startServer();
  await launch();
  module = (await bundle({ name: 'lifecycle-module', cwd: fixture('npm'), format: 'esm', conditions: ['production'], contents: `import * as A from 'axylo';\n(window as unknown as { Axylo: unknown }).Axylo = A;` })).url;
});
afterAll(async () => { await closeBrowser(); await server?.close(); });

const ROUTES = {
  'bundled module (production condition)': () => `<script type="module" src="${module}"></script>`,
  'script tag (axylo.iife.min.js)': () => '<script src="/script/node_modules/axylo/dist/axylo.iife.min.js"></script>',
};
const ELEMENT = '<div id="chart" class="card"></div>';

interface Live { listeners: string[]; observers: string[]; frames: number; requested: number }

describe.each(Object.entries(ROUTES))('%s', (label, route) => {
  it('create, destroy, create again on one element: one chart, the first inert; after destroy nothing is left that responds', async () => {
    const at = `/lifecycle/${label.replace(/\W+/g, '-')}.html`;
    server.pages.set(at, { html: `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>lifecycle</title><link rel="stylesheet" href="/pages/page.css"><link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css"><script src="/pages/instrument.js"></script></head><body>${ELEMENT}${route()}</body></html>` });
    const w = await open(server);
    await w.page.goto(`${server.origin}${at}`);
    await w.page.waitForFunction(() => typeof (window as unknown as { Axylo?: { line?: unknown } }).Axylo?.line === 'function');

    await w.page.evaluate(async () => {
      type Handle = { ready: Promise<void>; focus(i?: number): void; destroy(): void; on(e: string, l: (p: unknown) => void): () => void; update(p: object): void; stream: { append(x: number, ...ys: number[]): void }; zoom: { setDomain(d: [number, number]): void } };
      type AxyloGlobal = { line(t: Element, o: object, extra?: { features?: readonly unknown[] }): Handle; tooltip(): unknown; zoom(): unknown; stream(): unknown };
      const g = window as unknown as { Axylo: AxyloGlobal; __tracking: boolean; __charts: Handle[]; __events: number[] };
      const el = document.getElementById('chart')!;
      const options = { label: 'Monthly visitors', data: { x: [1, 2, 3, 4], series: [{ name: 'Visitors', values: [4210, 4685, 5302, 5127] }] } };
      const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      g.__tracking = true;
      g.__events = [0, 0];
      const first = g.Axylo.line(el, options, { features: [g.Axylo.tooltip(), g.Axylo.zoom(), g.Axylo.stream()] });
      first.on('focus', () => { g.__events[0]!++; });
      await first.ready;
      await frames();
      first.destroy();
      (g as unknown as { __between: string }).__between = el.outerHTML;
      const second = g.Axylo.line(el, options, { features: [g.Axylo.tooltip(), g.Axylo.zoom(), g.Axylo.stream()] });
      second.on('focus', () => { g.__events[1]!++; });
      await second.ready;
      await frames();
      g.__charts = [first, second];
    });
    expect(await w.page.evaluate(() => (window as unknown as { __between: string }).__between), 'the element between destroy and create').toBe(ELEMENT);
    expect((await drawn(w.page, '#chart')).marks).toBeGreaterThan(0);
    expect(await w.page.locator('#chart figure').count()).toBe(1);

    // The destroyed chart is inert.
    const stale = await w.page.evaluate(async () => {
      const g = window as unknown as { __charts: { focus(i?: number): void; update(p: object): void; stream: { append(x: number, ...ys: number[]): void }; zoom: { setDomain(d: [number, number]): void } }[] };
      const first = g.__charts[0]!;
      const before = document.getElementById('chart')!.innerHTML;
      first.update({ label: 'Stale', data: { x: [1, 2], series: [{ name: 'Stale', values: [1, 2] }] } });
      first.focus(0);
      first.stream.append(5, 1);
      first.zoom.setDomain([1, 2]);
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      return {
        figures: document.querySelectorAll('#chart figure').length,
        unchanged: document.getElementById('chart')!.innerHTML === before,
      };
    });
    expect(stale).toEqual({ figures: 1, unchanged: true });
    // The shell's keyboard surface: a pointerdown focuses svg.axylo-svg, arrow keys move focus and emit 'focus'.
    const surface = w.page.locator('#chart svg.axylo-svg');
    expect(await surface.count()).toBe(1);
    const plot = (await surface.boundingBox())!;
    await w.page.mouse.click(plot.x + plot.width * 0.5, plot.y + plot.height * 0.5);
    for (const key of ['ArrowRight', 'ArrowRight', 'ArrowLeft']) { await w.page.keyboard.press(key); await w.page.waitForTimeout(50); }
    const events = () => w.page.evaluate(() => (window as unknown as { __events: number[] }).__events);
    const [toFirst, toSecond] = await events();
    expect(toFirst, 'events reaching the destroyed chart').toBe(0);
    expect(toSecond, 'events reaching the live chart').toBeGreaterThan(0);
    const whileLive: Live = await w.page.evaluate(() => (window as unknown as { __live(): Live }).__live());
    // The instruments see the live chart's registrations, so an empty list after destroy means something.
    console.info(`${label}, live chart: ${whileLive.listeners.length} listeners, ${whileLive.observers.length} observers`);
    expect(whileLive.listeners.length).toBeGreaterThan(0);
    expect(whileLive.observers.length).toBeGreaterThan(0);

    // The final destroy: the element as written, and nothing left that responds.
    const beforeDestroy = (await events())[1];
    const after: Live & { element: string } = await w.page.evaluate(async () => {
      const g = window as unknown as { __charts: { destroy(): void }[]; __live(): Live };
      g.__charts[1]!.destroy();
      await new Promise(r => setTimeout(r, 100));
      return { ...g.__live(), element: document.getElementById('chart')!.outerHTML };
    });
    expect(after.element).toBe(ELEMENT);
    expect(after.listeners, 'listeners still registered').toEqual([]);
    expect(after.observers, 'observers still observing').toEqual([]);
    expect(after.frames, 'animation frames still pending').toBe(0);

    await w.page.setViewportSize({ width: 700, height: 600 });
    await w.page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await w.page.mouse.click(plot.x + plot.width * 0.5, plot.y + plot.height * 0.5);
    for (const key of ['ArrowRight', 'ArrowLeft']) { await w.page.keyboard.press(key); await w.page.waitForTimeout(50); }
    const later: Live & { element: string } = await w.page.evaluate(() => ({ ...(window as unknown as { __live(): Live }).__live(), element: document.getElementById('chart')!.outerHTML }));
    expect(later.requested, 'frames requested after destroy').toBe(after.requested);
    expect(later.element).toBe(ELEMENT);
    expect((await events())[1], 'events after destroy').toBe(beforeDestroy);
    expect(problems(w)).toEqual([]);
    await w.context.close();
  });
});
