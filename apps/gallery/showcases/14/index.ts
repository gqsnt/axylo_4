// Insurance Claims (insurance). Three pages crossfiltered by `region` and `line` (line of business): where
// claims arise (choropleth + pie), how severe they are (a brushable severity histogram driving a pie), and how
// they move through handling (funnel + year-on-year slope).
import { funnel, histogram, pie, slope, tooltip, type ShellChartBase } from 'axylo';
import { brush } from 'axylo/features/brush';
import { choropleth } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { normalSample, regionValues } from '../../data/datasets.ts';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};

const LINES = ['Motor', 'Home', 'Travel', 'Commercial'];
// Line mix of claim counts and mean severity ($k); commercial is rare but heavy-tailed.
const MIX: Readonly<Record<string, number>> = { Motor: 0.52, Home: 0.28, Travel: 0.12, Commercial: 0.08 };
const SEVERITY: Readonly<Record<string, readonly [number, number]>> = { Motor: [6, 2.2], Home: [11, 4], Travel: [1.8, 0.7], Commercial: [38, 12] };
const CLAIMS = regionValues(1800, 5200, 1414);
const regionName = (id: string): string => REGIONS.find(r => r.id === id)?.name ?? id;
const pickRegion = (ctx: PageContext): RegionId | undefined => REGIONS.find(r => r.id === ctx.filter.region)?.id;
const pickLine = (ctx: PageContext): string | undefined => (LINES.includes(ctx.filter.line ?? '') ? ctx.filter.line : undefined);
const regionTotal = (ctx: PageContext): number => { const r = pickRegion(ctx); return r ? CLAIMS[r] : REGIONS.reduce((s, x) => s + CLAIMS[x.id], 0); };
const toggle = (ctx: PageContext, key: string, value: string | null) => { if (value) ctx.setFilter(key, ctx.filter[key] === value ? null : value); };
const filters = (ctx: PageContext) => filterRow(
  filterBar(ctx, 'region', 'Region', REGIONS.map(r => ({ value: r.id, label: r.name }))),
  filterBar(ctx, 'line', 'Line', LINES.map(l => ({ value: l, label: l }))));

function geographyPage(ctx: PageContext): () => void {
  const d = disposer();
  const line = pickLine(ctx), region = pickRegion(ctx);
  const share = line ? MIX[line]! : 1;
  const map = panel('Claims by region', `Open claims this quarter · ${line ?? 'all lines'} · select a region to filter`, 'tall');
  const split = panel('Claims by line of business', `${region ? regionName(region) : 'All regions'} · select a slice to filter`);
  const values = {} as Record<RegionId, number>;
  for (const r of REGIONS) values[r.id] = Math.round(CLAIMS[r.id] * share);
  const m = choropleth(map.host, { label: `Open claims · ${line ?? 'all lines'}`, topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS, values }, { features: [tooltip()] });
  const total = regionTotal(ctx);
  const p = pie(split.host, { label: 'Claims by line', data: LINES.map(l => ({ label: l, value: Math.round(total * MIX[l]!) })) }, { features: [tooltip()] });
  d.add(m); d.add(p);
  const sync = createSyncGroup();
  sync.add(cast(m)); sync.add(cast(p));
  d.add(() => sync.destroy());
  m.on('select', det => toggle(ctx, 'region', pointField(det, 'id')));
  p.on('select', det => toggle(ctx, 'line', pointField(det, 'label')));
  map.status.textContent = region ? `Filtered to ${regionName(region)}` : '';
  split.status.textContent = line ? `Filtered to ${line}` : '';
  const kpis = kpiStrip([
    { label: 'Open claims', value: fmt.int.format(Math.round(total * share)) },
    { label: 'Highest region', value: regionName(REGIONS.reduce((a, b) => (CLAIMS[b.id] > CLAIMS[a.id] ? b : a)).id) },
    { label: 'Line share', value: fmt.pct.format(share), delta: line ?? 'All lines' },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(2, map.root, split.root));
  return d.run;
}

function severityPage(ctx: PageContext): () => void {
  const d = disposer();
  const line = pickLine(ctx);
  const total = regionTotal(ctx);
  const lines = line ? [line] : LINES;
  // One severity sample per line, sized by its claim count, so the brush can attribute a range to lines.
  const samples = lines.map((l, i) => normalSample(Math.max(40, Math.round((total * MIX[l]!) / 10)), SEVERITY[l]![0], SEVERITY[l]![1], 1420 + i));
  const all = new Float64Array(samples.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const s of samples) { for (let i = 0; i < s.length; i++) all[o + i] = Math.max(0.1, s[i]!); o += s.length; }
  const sev = panel('Claim severity', '$k per settled claim · brush a range to break it down by line', 'tall');
  const split = panel('Brushed claims by line', 'Share of claims inside the brushed severity range');
  const pieData = (lo: number, hi: number) => lines.map((l, i) => ({ label: l, value: samples[i]!.reduce((n, v) => n + (v >= lo && v <= hi ? 1 : 0), 0) }));
  const p = pie(split.host, { label: 'Claims in range by line', data: pieData(-Infinity, Infinity) }, { features: [tooltip()] });
  const h = histogram(sev.host, { label: 'Claim severity ($k)', values: all }, {
    features: [tooltip(), brush({ mode: 'select', onChange: r => {
      const [lo, hi] = r?.x ?? [-Infinity, Infinity];
      p.update({ label: r?.x ? `Claims $${fmt.num.format(lo)}k–$${fmt.num.format(hi)}k by line` : 'Claims in range by line', data: pieData(lo, hi) });
      const n = all.reduce((c, v) => c + (v >= lo && v <= hi ? 1 : 0), 0);
      sev.status.textContent = r?.x ? `${fmt.int.format(n)} claims between $${fmt.num.format(lo)}k and $${fmt.num.format(hi)}k` : '';
    } })],
  });
  d.add(h); d.add(p);
  const sync = createSyncGroup();
  sync.add(cast(h)); sync.add(cast(p));
  d.add(() => sync.destroy());
  p.on('select', det => toggle(ctx, 'line', pointField(det, 'label')));
  sev.actions.append(actionButton('Clear brush', () => h.brush.clear()));
  const sorted = Float64Array.from(all).sort();
  const kpis = kpiStrip([
    { label: 'Settled claims', value: fmt.int.format(all.length) },
    { label: 'Median severity', value: `$${fmt.num.format(sorted[Math.floor(sorted.length / 2)] ?? 0)}k` },
    { label: '95th percentile', value: `$${fmt.num.format(sorted[Math.floor(sorted.length * 0.95)] ?? 0)}k`, trend: 'up', delta: 'Tail' },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(1, sev.root), grid(1, split.root));
  return d.run;
}

function pipelinePage(ctx: PageContext): () => void {
  const d = disposer();
  const line = pickLine(ctx);
  const total = Math.round(regionTotal(ctx) * (line ? MIX[line]! : 1));
  const flow = panel('Claims handling funnel', `${line ?? 'All lines'} · ${pickRegion(ctx) ? regionName(pickRegion(ctx)!) : 'all regions'} · this quarter`);
  const yoy = panel('Settled within 30 days', '% of claims, 2025 → 2026 by line · select a line to filter');
  const f = funnel(flow.host, { label: 'Claims handling', stages: [
    { name: 'Notified', value: total }, { name: 'Assessed', value: Math.round(total * 0.86) },
    { name: 'Approved', value: Math.round(total * 0.71) }, { name: 'Paid', value: Math.round(total * 0.66) },
  ] }, { features: [tooltip()] });
  const rates: Readonly<Record<string, readonly [number, number]>> = { Motor: [58, 66], Home: [44, 49], Travel: [81, 79], Commercial: [22, 31] };
  const s = slope(yoy.host, { label: 'Settled within 30 days (%)', columns: ['2025', '2026'], series: (line ? [line] : LINES).map(l => ({ name: l, values: [...rates[l]!] })) }, { features: [tooltip()] });
  d.add(f); d.add(s);
  const sync = createSyncGroup();
  sync.add(cast(f)); sync.add(cast(s));
  d.add(() => sync.destroy());
  s.on('select', det => toggle(ctx, 'line', pointField(det, 'series')));
  f.on('select', det => { flow.status.textContent = det ? f.readout()?.text ?? '' : ''; });
  ctx.root.append(filters(ctx), grid(2, flow.root, yoy.root), el('p', 'g-note', 'Travel is the only line that slowed: a supplier change in March.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '14',
  title: 'Insurance Claims',
  lede: 'A general insurer\'s claims book by region, line of business, severity and handling stage, crossfiltered end to end.',
  pages: [
    { id: 'geography', title: 'Geography', summary: 'Select a region on the map or a slice of the pie: both filters carry to the other pages.', render: ctx => remountOnFilter(ctx, geographyPage) },
    { id: 'severity', title: 'Severity', summary: 'Brush the severity histogram to see which lines the claims in that range come from.', render: ctx => remountOnFilter(ctx, severityPage) },
    { id: 'pipeline', title: 'Pipeline', summary: 'How claims move from notification to payment, and settlement speed year on year.', render: ctx => remountOnFilter(ctx, pipelinePage) },
  ],
};
export default showcase;
