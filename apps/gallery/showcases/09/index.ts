// Subscription Ops (SaaS). Three pages around one shared `plan` filter: the MRR bridge and trend, the
// acquisition funnel by channel, and cohort retention with churn reasons. Every primary chart has an export bar
// (SVG / CSV / PNG) and a tooltip; selections write the shared filter so sibling charts re-derive from it.
import { bar, funnel, heatmap, line, sunburst, tooltip, waterfall, type ShellChartBase } from 'axylo';
import { createSyncGroup } from 'axylo/sync';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { disposer, el, exportBar, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { hierarchy, values } from '../../data/datasets.ts';
import { rng, round } from '../../data/rng.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;

const PLANS = [{ value: 'starter', label: 'Starter' }, { value: 'growth', label: 'Growth' }, { value: 'enterprise', label: 'Enterprise' }] as const;
// Share of total MRR per plan; the unfiltered view is the sum (factor 1).
const PLAN_SHARE: Readonly<Record<string, number>> = { starter: 0.18, growth: 0.37, enterprise: 0.45 };
const CHANNELS = ['Organic', 'Paid search', 'Partners', 'Outbound', 'Referral'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const planFactor = (ctx: PageContext): number => PLAN_SHARE[ctx.filter.plan ?? ''] ?? 1;
const planName = (ctx: PageContext): string => PLANS.find(p => p.value === ctx.filter.plan)?.label ?? 'All plans';
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};
const planBar = (ctx: PageContext) => filterRow(filterBar(ctx, 'plan', 'Plan', PLANS));

/** Monthly MRR ($k) with steady expansion; deterministic from the seed. */
function mrrSeries(factor: number): Float64Array {
  const next = rng(909);
  const out = new Float64Array(MONTHS.length);
  let v = 820;
  for (let i = 0; i < out.length; i++) { v += 18 + next() * 22; out[i] = round(v * factor, 1); }
  return out;
}

function revenuePage(ctx: PageContext): () => void {
  const d = disposer();
  const f = planFactor(ctx);
  const bridge = panel('MRR bridge · Q4', `$k from October opening to December close · ${planName(ctx)}`);
  const trend = panel('Monthly recurring revenue', '$k · new vs churned ARR overlaid', 'tall');
  const mrr = mrrSeries(f);
  const churned = Float64Array.from(mrr, (v, i) => round(v * (0.021 + (i % 4) * 0.002), 1));
  const opening = mrr[8]!;
  const steps = [
    { label: 'Opening MRR', value: opening, kind: 'total' as const },
    { label: 'New', value: round(96 * f, 1) },
    { label: 'Expansion', value: round(71 * f, 1) },
    { label: 'Contraction', value: round(-24 * f, 1) },
    { label: 'Churn', value: round(-49 * f, 1) },
    { label: 'Closing MRR', kind: 'total' as const },
  ];
  const w = waterfall(bridge.host, { label: 'Q4 MRR bridge ($k)', steps }, { features: [tooltip()] });
  const l = line(trend.host, {
    label: 'MRR and churned MRR ($k)',
    data: { x: Float64Array.from(MONTHS, (_, i) => i), series: [{ name: 'MRR', values: mrr }, { name: 'Churned MRR', values: churned }] },
    xAxis: { label: 'Month', format: (v: number) => MONTHS[Math.round(v)] ?? '' }, yAxis: { label: '$k' },
  }, { features: [tooltip()] });
  d.add(w); d.add(l);
  bridge.actions.append(exportBar('mrr-bridge', exporters(w)));
  trend.actions.append(exportBar('mrr-trend', exporters(l)));
  w.on('select', det => { bridge.status.textContent = det ? `Step: ${w.readout()?.text ?? ''}` : ''; });
  l.on('select', det => { trend.status.textContent = det ? `Pinned ${l.readout()?.text ?? ''}` : ''; });
  const net = 96 + 71 - 24 - 49;
  const kpis = kpiStrip([
    { label: 'Closing MRR', value: fmt.money.format((opening + net * f) * 1000) },
    { label: 'Net new MRR', value: fmt.money.format(net * f * 1000), delta: 'Q4', trend: 'up' },
    { label: 'Gross churn', value: fmt.pct.format(49 / 820), delta: 'of opening', trend: 'down' },
  ]);
  ctx.root.append(planBar(ctx), kpis.root, grid(2, bridge.root, trend.root));
  return d.run;
}

function acquisitionPage(ctx: PageContext): () => void {
  const d = disposer();
  const f = planFactor(ctx);
  const channel = ctx.filter.channel;
  const byChannel = values(CHANNELS.length, 400, 1600, 919).map(v => Math.round(v * f));
  const chosen = channel ? CHANNELS.indexOf(channel) : -1;
  const visits = chosen >= 0 ? byChannel[chosen]! * 10 : byChannel.reduce((s, v) => s + v, 0) * 10;
  const ladder = panel('Trial-to-paid funnel', `${channel ?? 'All channels'} · ${planName(ctx)} · last 90 days`);
  const mix = panel('Signups by channel', 'Select a bar to focus the funnel on that channel; select it again to clear');
  const fn = funnel(ladder.host, {
    label: `Trial funnel · ${channel ?? 'all channels'}`,
    stages: [{ name: 'Site visits', value: visits }, { name: 'Trial started', value: Math.round(visits * 0.11) }, { name: 'Activated', value: Math.round(visits * 0.062) }, { name: 'Paid', value: Math.round(visits * 0.021) }],
  }, { features: [tooltip()] });
  const b = bar(mix.host, { label: 'Signups by channel', categories: CHANNELS, series: [{ name: 'Signups', values: byChannel }] }, { features: [tooltip()] });
  d.add(fn); d.add(b);
  const sync = createSyncGroup();
  sync.add(cast(fn)); sync.add(cast(b));
  d.add(() => sync.destroy());
  b.on('select', det => {
    const cat = pointField(det, 'category');
    if (cat) ctx.setFilter('channel', cat === channel ? null : cat);
  });
  ladder.actions.append(exportBar('trial-funnel', exporters(fn)));
  mix.actions.append(exportBar('signups-by-channel', exporters(b)));
  mix.status.textContent = channel ? `Filtered to ${channel}` : 'No channel filter';
  ctx.root.append(planBar(ctx), filterRow(filterBar(ctx, 'channel', 'Channel', CHANNELS.map(c => ({ value: c, label: c })))), grid(2, mix.root, ladder.root));
  return d.run;
}

const REASONS = hierarchy('Churned accounts', [
  ['Price', ['Budget cut', 'Cheaper rival', 'Seat cost']],
  ['Product', ['Missing feature', 'Performance', 'Integrations']],
  ['Company', ['Acquired', 'Shut down']],
], 929);

function retentionPage(ctx: PageContext): () => void {
  const d = disposer();
  const f = planFactor(ctx);
  const cohorts = panel('Cohort retention', `% of accounts still paying by months since signup · ${planName(ctx)}`, 'tall');
  const reasons = panel('Churn reasons', 'Exit-survey answers · select a ring segment to read it');
  const rows = 6, cols = 6;
  const next = rng(939);
  const cells: number[] = [];
  // Retention decays with age; enterprise (f > 0.4) keeps more, so the plan filter changes the shape, not just scale.
  const keep = f === 1 ? 0.93 : 0.88 + f * 0.15;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push(c > cols - 1 - r ? Number.NaN : round(100 * keep ** c - next() * 3, 1));
  const h = heatmap(cohorts.host, {
    label: 'Cohort retention (%)', rows, cols,
    xLabels: ['M0', 'M1', 'M2', 'M3', 'M4', 'M5'], yLabels: ['Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'], values: cells,
  }, { features: [tooltip()] });
  const s = sunburst(reasons.host, { label: 'Churn reasons', data: REASONS }, { features: [tooltip()] });
  d.add(h); d.add(s);
  cohorts.actions.append(exportBar('cohort-retention', exporters(h)));
  reasons.actions.append(exportBar('churn-reasons', exporters(s)));
  h.on('select', det => { cohorts.status.textContent = det ? `Cohort ${pointField(det, 'rowLabel') ?? ''}, ${pointField(det, 'colLabel') ?? ''}: ${h.readout()?.text ?? ''}` : ''; });
  s.on('select', det => { reasons.status.textContent = det ? `Reason: ${pointField(det, 'path') ?? pointField(det, 'label') ?? ''}` : ''; });
  ctx.root.append(planBar(ctx), grid(2, cohorts.root, reasons.root), el('p', 'g-note', 'Empty cells are cohorts too young to have reached that month.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '09',
  title: 'Subscription Ops',
  lede: 'Recurring revenue, acquisition and retention for a B2B SaaS book. The plan filter follows you across pages; every chart exports.',
  pages: [
    { id: 'revenue', title: 'Revenue', summary: 'The Q4 MRR bridge and the monthly trend, both scaled to the selected plan.', render: ctx => remountOnFilter(ctx, revenuePage) },
    { id: 'acquisition', title: 'Acquisition', summary: 'Select a channel bar to focus the trial funnel on it; select it again or press All to clear.', render: ctx => remountOnFilter(ctx, acquisitionPage) },
    { id: 'retention', title: 'Retention', summary: 'Cohort retention by month and why accounts left.', render: ctx => remountOnFilter(ctx, retentionPage) },
  ],
};
export default showcase;
