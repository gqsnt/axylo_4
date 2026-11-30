// Embedded Widgets Kit (platform). One page of drop-in widgets a host product embeds: plan mix (pie), seat
// usage (donut), API calls (line), errors by endpoint (bar) and quota (gauge). A `tenant` filter re-scopes all
// five at once; a `theme` filter previews the widgets in light / dark / contrast (and restores the gallery's
// own choice on leave); a state row shows what an embedded widget does with no data, one reading or bad input.
// Note: `@axylo/web-components` is not mapped by the gallery tsconfig paths or build.mjs, so the widgets mount
// the drivers directly instead of through <axylo-chart>; the lane report records it.
import { bar, donut, gauge, line, pie, tooltip, type ShellChartBase } from 'axylo';
import { createSyncGroup } from 'axylo/sync';
import { disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { values } from '../../data/datasets.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;

const TENANTS = [{ value: 'acme', label: 'Acme Retail' }, { value: 'orbit', label: 'Orbit Health' }, { value: 'tern', label: 'Tern Logistics' }];
const THEMES = [{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'contrast', label: 'Contrast' }];
const ENDPOINTS = ['/search', '/orders', '/auth', '/export', '/webhooks'];
const DAYS = 30;

/** Per-tenant scale so every widget changes together; index -1 means all tenants combined. */
const tenantIndex = (ctx: PageContext) => TENANTS.findIndex(t => t.value === ctx.filter.tenant);
const scaleOf = (i: number) => (i < 0 ? 3 : [1.4, 0.8, 0.8][i]!);

function widgetsPage(ctx: PageContext): () => void {
  const d = disposer();
  // The preview theme is a page-scoped override of the shell's `data-theme`; the previous value comes back on leave.
  const html = document.documentElement;
  const previous = html.dataset.theme;
  const preview = ctx.filter.theme;
  if (preview === 'light' || preview === 'dark' || preview === 'contrast') html.dataset.theme = preview;
  d.add(() => { if (previous === undefined) delete html.dataset.theme; else html.dataset.theme = previous; });

  const ti = tenantIndex(ctx);
  const k = scaleOf(ti);
  const seed = 290 + Math.max(ti, 0);
  const plans = panel('Plan mix', 'Active workspaces by plan', 'short');
  const seats = panel('Seat usage', 'Assigned vs free seats', 'short');
  const quota = panel('Monthly API quota', '% of contracted calls used', 'short');
  const calls = panel('API calls', 'Thousands per day, last 30 days');
  const errors = panel('Errors by endpoint', '5xx responses, last 30 days');
  const x = Float64Array.from({ length: DAYS }, (_, i) => i);
  const noise = values(DAYS, -6, 6, seed);
  const daily = Float64Array.from(x, i => Math.round((40 + 12 * Math.sin((2 * Math.PI * i) / 7) + noise[i]!) * k));
  const used = daily.reduce((s, v) => s + v, 0);
  const contracted = Math.round(1500 * k);
  const assigned = Math.round(220 * k), free = Math.round(60 * k);
  const errs = values(ENDPOINTS.length, 3, 40, seed + 10).map(v => Math.round(v * k));
  const kpis = kpiStrip([
    { label: 'Tenant', value: ti < 0 ? 'All tenants' : TENANTS[ti]!.label },
    { label: 'Calls (30 d)', value: `${fmt.int.format(used)}k` },
    { label: 'Error rate', value: fmt.pct.format(errs.reduce((s, v) => s + v, 0) / (used * 1000)), trend: 'flat', delta: 'SLO 0.1%' },
  ]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const widgets = [
    cast(pie(plans.host, { label: 'Plan mix (workspaces)', data: [{ label: 'Free', value: Math.round(120 * k) }, { label: 'Team', value: Math.round(64 * k) }, { label: 'Business', value: Math.round(22 * k) }, { label: 'Enterprise', value: Math.round(6 * k) }] }, { features: [tooltip()] })),
    cast(donut(seats.host, { label: 'Seat usage', data: [{ label: 'Assigned', value: assigned }, { label: 'Free', value: free }] }, { features: [tooltip()] })),
    cast(gauge(quota.host, { label: 'API quota used (%)', value: Math.round((used / contracted) * 100), min: 0, max: 100, target: 80, zones: [{ from: 0, to: 70, label: 'Healthy' }, { from: 70, to: 90, label: 'Approaching' }, { from: 90, to: 100, label: 'Throttling' }] }, { features: [tooltip()] })),
    cast(line(calls.host, { label: 'API calls (thousands per day)', data: { x, series: [{ name: 'Calls', values: daily }] }, xAxis: { label: 'Day', format: i => `D${Math.round(i) + 1}` }, yAxis: { label: 'Thousands' } }, { features: [tooltip()] })),
    cast(bar(errors.host, { label: '5xx errors by endpoint', categories: ENDPOINTS, series: [{ name: 'Errors', values: errs }] }, { features: [tooltip()] })),
  ];
  for (const w of widgets) { d.add(w); sync.add(w); }
  quota.status.textContent = `${fmt.int.format(used)}k of ${fmt.int.format(contracted)}k calls`;
  seats.status.textContent = `${fmt.pct.format(assigned / (assigned + free))} of seats assigned`;

  // Embedded widgets must degrade visibly; each state card reports the diagnostics codes it raised.
  const state = (title: string, sub: string, mountIt: (h: HTMLElement) => Chart, expectEmpty = false) => {
    const p = panel(title, sub, 'short');
    p.root.toggleAttribute('data-expect-empty', expectEmpty);
    try { const c = mountIt(p.host); d.add(c); p.status.textContent = c.diagnostics().map(g => g.code).join(', ') || 'No diagnostics'; } catch (error) { p.status.textContent = `Fatal: ${String(error)}`; }
    return p.root;
  };
  const states = grid(3,
    state('New tenant (no data)', 'A widget with no rows says so', h => cast(bar(h, { label: 'Errors by endpoint, new tenant', categories: [], series: [{ name: 'Errors', values: [] }] })), true),
    state('First day', 'One reading still draws and reads out', h => cast(line(h, { label: 'API calls, day one', data: { x: [0], series: [{ name: 'Calls', values: [daily[0]!] }] } }, { features: [tooltip()] }))),
    state('Bad payload', 'Mismatched lengths are reported, not guessed', h => cast(line(h, { label: 'API calls, malformed feed', data: { x: [0, 1, 2], series: [{ name: 'Calls', values: [1] }] } }))));

  ctx.root.append(
    filterRow(filterBar(ctx, 'tenant', 'Tenant', TENANTS), filterBar(ctx, 'theme', 'Widget theme', THEMES)),
    kpis.root, grid(3, plans.root, seats.root, quota.root), grid(2, calls.root, errors.root),
    el('h3', 'g-family', 'Widget states'), states);
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '29',
  title: 'Embedded Widgets Kit',
  lede: 'Five drop-in usage widgets for a SaaS admin console, scoped per tenant, themable, with honest empty and error states.',
  pages: [
    { id: 'widgets', title: 'Widgets', summary: 'Switch tenant to re-scope all five widgets; switch theme to preview them; the bottom row shows the edge states.', render: ctx => remountOnFilter(ctx, widgetsPage) },
  ],
};
export default showcase;
