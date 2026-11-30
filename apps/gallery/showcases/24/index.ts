// Visitor Economy (tourism). Page 1 links arrivals corridors (geoFlow), visitor-origin share (pie) and monthly
// arrivals (line, zoomable) through one shared `origin` filter; page 2 shows seasonality (polar bar by month)
// against nightly spend (line). Clicking an origin button crossfilters every chart on both pages.
import { line, pie, polarBar, tooltip, zoom, type ShellChartBase } from 'axylo';
import { geoFlow } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { values } from '../../data/datasets.ts';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };

const ORIGINS: readonly RegionId[] = ['NW', 'NE', 'SW', 'SE'];
const DESTINATION: RegionId = 'SC';
const originName = (id: RegionId) => REGIONS.find(r => r.id === id)!.name;
const originChoices = ORIGINS.map(id => ({ value: id, label: originName(id) }));
const ARRIVALS_K = values(4, 40, 140, 241);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const picked = (ctx: PageContext): readonly RegionId[] => {
  const o = ctx.filter.origin as RegionId | undefined;
  return o && ORIGINS.includes(o) ? [o] : ORIGINS;
};
/** Monthly arrivals (thousands): a summer peak scaled by the origin's annual volume. */
const monthly = (i: number): Float64Array => {
  const out = new Float64Array(12);
  for (let m = 0; m < 12; m++) out[m] = Math.round((ARRIVALS_K[i]! / 12) * (1 + 0.6 * Math.sin((Math.PI * (m - 2)) / 6)));
  return out;
};

function arrivalsPage(ctx: PageContext): () => void {
  const d = disposer();
  const origins = picked(ctx);
  const map = panel('Arrival corridors', `Visitors (thousands) into ${originName(DESTINATION)} by origin region`, 'tall');
  const share = panel('Visitor origin share', 'Share of annual arrivals');
  const trend = panel('Monthly arrivals', 'Thousands · wheel with Ctrl to zoom');
  const idx = origins.map(o => ORIGINS.indexOf(o));
  const total = idx.reduce((s, i) => s + ARRIVALS_K[i]!, 0);
  const kpis = kpiStrip([
    { label: 'Annual arrivals', value: `${fmt.int.format(total)}k` },
    { label: 'Origins', value: String(origins.length) },
    { label: 'Peak month', value: 'Jul', delta: 'Summer season', trend: 'up' },
  ]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const flowChart = cast(geoFlow(map.host, { label: 'Arrival corridors (thousands)', ...geo, flows: idx.map(i => ({ from: ORIGINS[i]!, to: DESTINATION, value: ARRIVALS_K[i]! })) }, { features: [tooltip()] }));
  const pieChart = cast(pie(share.host, { label: 'Visitor origin share', data: idx.map(i => ({ label: originName(ORIGINS[i]!), value: ARRIVALS_K[i]! })) }, { features: [tooltip()] }));
  const lineChart = line(trend.host, { label: 'Monthly arrivals (thousands)', data: { x: Float64Array.from(MONTHS, (_, m) => m), series: idx.map(i => ({ name: originName(ORIGINS[i]!), values: monthly(i) })) }, xAxis: { label: 'Month', format: m => MONTHS[Math.round(m)] ?? '' }, yAxis: { label: 'Thousands' } }, { features: [tooltip(), zoom({ requireModifier: true })] });
  for (const c of [flowChart, pieChart, cast(lineChart)]) { d.add(c); sync.add(c); }
  trend.actions.append(actionButton('Reset zoom', () => lineChart.zoom.reset()));
  pieChart.on('focus', () => { share.status.textContent = pieChart.readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'origin', 'Origin', originChoices)), kpis.root, grid(2, map.root, share.root), grid(1, trend.root));
  return d.run;
}

function seasonPage(ctx: PageContext): () => void {
  const d = disposer();
  const idx = picked(ctx).map(o => ORIGINS.indexOf(o));
  const rose = panel('Seasonality rose', 'Arrivals (thousands) by month of year');
  const spend = panel('Average nightly spend', 'USD per visitor-night · wheel with Ctrl to zoom');
  const byMonth = MONTHS.map((_, m) => idx.reduce((s, i) => s + monthly(i)[m]!, 0));
  const spendSeries = new Float64Array(12);
  for (let m = 0; m < 12; m++) spendSeries[m] = Math.round(110 + 35 * Math.sin((Math.PI * (m - 2)) / 6) + idx.length * 2);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(polarBar(rose.host, { label: 'Arrivals by month (thousands)', categories: MONTHS, values: byMonth }, { features: [tooltip()] }));
  const b = line(spend.host, { label: 'Nightly spend (USD)', data: { x: Float64Array.from(MONTHS, (_, m) => m), series: [{ name: 'Spend per night', values: spendSeries }] }, xAxis: { label: 'Month', format: m => MONTHS[Math.round(m)] ?? '' }, yAxis: { label: 'USD' } }, { features: [tooltip(), zoom({ requireModifier: true })] });
  for (const c of [a, cast(b)]) { d.add(c); sync.add(c); }
  spend.actions.append(actionButton('Reset zoom', () => b.zoom.reset()));
  rose.status.textContent = `Peak ${fmt.int.format(Math.max(...byMonth))}k in ${MONTHS[byMonth.indexOf(Math.max(...byMonth))]}`;
  ctx.root.append(filterRow(filterBar(ctx, 'origin', 'Origin', originChoices)), grid(2, rose.root, spend.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '24',
  title: 'Visitor Economy',
  lede: 'Where visitors to the South Central coast come from, when they arrive and what they spend.',
  pages: [
    { id: 'arrivals', title: 'Arrivals', summary: 'Corridors, origin share and monthly arrivals filter together by origin region.', render: ctx => remountOnFilter(ctx, arrivalsPage) },
    { id: 'season', title: 'Seasonality', summary: 'A monthly rose beside nightly spend; zoom the spend line to a season.', render: ctx => remountOnFilter(ctx, seasonPage) },
  ],
};
export default showcase;
