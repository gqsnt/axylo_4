// Tier 4 · Full custom. Page 1: charts rendered to SVG markup with @axylo/ssr (as a server would at request time),
// shown immediately, then replaced by the live chart drawn on top once it is ready, so there is no blank frame.
// The markup is parsed with DOMParser (no innerHTML) and the SSR output never carries style attributes, so the swap
// stays inside `style-src 'self'`. Page 2: the same charts as <axylo-chart> custom elements, light DOM and shadow DOM,
// themed by CSS tokens on the element, beside compact() KPI sparklines.
import { bar, barDriver, compact, line, lineDriver, tooltip } from 'axylo';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { renderToString } from '@axylo/ssr';
import { registerAxyloChart, type AxyloChartElement } from '@axylo/web-components';
import { disposer, el, exportBar, grid, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const X = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
const ACTIVE = X.map(i => Math.round(3200 + 140 * i + 260 * Math.sin(i / 1.7)));
const lineOptions = { label: 'Daily active users', data: { x: X, series: [{ name: 'DAU', values: ACTIVE }] }, xFormat: (v: number) => `Day ${v}` };
const barOptions = { label: 'Sign-ups by source', categories: ['Docs', 'Search', 'Partner', 'Social'], series: [{ name: 'Sign-ups', values: [420, 310, 180, 95] }] };
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });

/** Parses SSR SVG markup into a node owned by this document; drops anything a strict CSP would reject. */
function staticSvg(markup: string): Element {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  for (const s of parsed.querySelectorAll('style, script')) s.remove();
  for (const n of [parsed, ...parsed.querySelectorAll('*')]) n.removeAttribute('style');
  return document.importNode(parsed, true);
}

function ssrPage(ctx: PageContext): () => void {
  const d = disposer();
  let alive = true;
  d.add(() => { alive = false; });
  const mount = <C extends { readonly ready: Promise<void>; destroy(): void }>(title: string, sub: string, markup: string, live: (host: HTMLElement) => C) => {
    const p = panel(title, sub);
    const frame = el('div', 'g-ssr-static');
    frame.append(staticSvg(markup));
    p.host.append(frame);
    p.status.textContent = 'Server-rendered markup (interactive soon)';
    const chart = live(p.host);
    d.add(chart);
    void chart.ready.then(() => { if (!alive) return; frame.remove(); p.status.textContent = 'Hydrated: hover, keyboard and export are live'; });
    return { p, chart };
  };
  const a = mount('Daily active users', 'SSR at 640 × 280, then hydrated', renderToString(lineDriver, lineOptions, { width: 640, height: 280, idPrefix: 'ssr-dau' }).svg, h => line(h, lineOptions, { features: [tooltip()] }));
  const b = mount('Sign-ups by source', 'SSR at 640 × 280, then hydrated', renderToString(barDriver, barOptions, { width: 640, height: 280, idPrefix: 'ssr-src' }).svg, h => bar(h, barOptions, { features: [tooltip()] }));
  a.p.actions.append(exportBar('daily-active-users', exporters(a.chart)));
  b.p.actions.append(exportBar('signups-by-source', exporters(b.chart)));
  ctx.root.append(grid(2, a.p.root, b.p.root), el('p', 'g-note', 'View source would show the SVG: search engines, RSS readers and no-JS clients get the chart too.'));
  return d.run;
}

function widgetPage(ctx: PageContext): () => void {
  const d = disposer();
  if (!customElements.get('axylo-chart')) registerAxyloChart('axylo-chart');
  const widget = (shadow: boolean, extraClass: string, driverKind: 'line' | 'bar'): AxyloChartElement => {
    const w = document.createElement('axylo-chart') as AxyloChartElement;
    w.className = `g-widget ${extraClass}`;
    if (shadow) w.setAttribute('shadow', '');
    if (driverKind === 'line') { w.driver = lineDriver; w.options = lineOptions; } else { w.driver = barDriver; w.options = barOptions; }
    w.features = [tooltip()];
    d.add(() => w.remove());
    return w;
  };
  const light = panel('<axylo-chart> · light DOM', 'Inherits the page’s tokens');
  const shadowed = panel('<axylo-chart shadow> · shadow DOM', 'Brand tokens set on the element itself');
  light.host.append(widget(false, '', 'line'));
  shadowed.host.append(widget(true, 'g-widget--brand', 'bar'));
  const card = (label: string, value: string, values: readonly number[], kind: 'line' | 'area' | 'bar') => {
    const spark = el('div', 'g-compact');
    d.add(compact(spark, { values, kind, label: `${label} trend`, height: 32 }));
    return el('div', 'g-kpi', el('p', 'g-kpi-label', label), el('p', 'g-kpi-value', value), spark);
  };
  ctx.root.append(
    el('div', 'g-kpis', card('Active users', '5,240', ACTIVE.slice(-8), 'line'), card('Sign-ups', '1,005', [120, 132, 128, 140, 151, 149, 162, 170], 'bar'), card('Churned', '38', [52, 49, 47, 44, 45, 41, 40, 38], 'area')),
    grid(2, light.root, shadowed.root),
    el('p', 'g-note', 'Drop the element into any framework or CMS: set driver and options as properties; size follows the element’s box.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '12',
  title: 'SSR Hydration & Embedded Widgets',
  lede: 'Charts that arrive with the HTML and come alive in place, plus drop-in widgets for any host page.',
  pages: [
    { id: 'ssr', title: 'Server-rendered & hydrated', summary: 'Static SVG first, live chart on top: no layout shift, no blank frame.', render: ssrPage },
    { id: 'widgets', title: 'Web components & sparklines', summary: 'The same charts as custom elements, in light and shadow DOM.', render: widgetPage },
  ],
};
export default showcase;
