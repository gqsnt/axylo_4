// Tier 4 · Full custom. A branded B2B analytics app: Indigo/Emerald brand tokens (`.g-brand-indigo`), money and
// percent formatters that the tooltip reuses, a shared `team` crossfilter across both pages, a synced line + area
// pair with zoom, legend toggles, a reset toolbar and SVG / CSV / PNG export on every chart.
import { area, bar, line, scatter, tooltip, zoom } from 'axylo';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { legend } from 'axylo/features/chrome';
import { crosshair } from 'axylo/features/crosshair';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, el, exportBar, filterBar, filterRow, grid, kpiStrip, monthLabel, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { normalSample } from '../../data/datasets.ts';

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });
const usd = (v: number): string => money.format(v * 1000);
const TEAMS = [{ value: 'emea', label: 'EMEA' }, { value: 'amer', label: 'Americas' }, { value: 'apac', label: 'APAC' }] as const;
const WEIGHT: Readonly<Record<string, number>> = { emea: 0.34, amer: 0.48, apac: 0.18 };
const X = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });
const weight = (ctx: PageContext): number => WEIGHT[ctx.filter.team ?? ''] ?? 1;
const scaled = (vs: readonly number[], w: number): number[] => vs.map(v => Math.round(v * w));

function pipeline(ctx: PageContext): () => void {
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const w = weight(inner);
    const won = panel('Bookings vs forecast', 'Monthly, USD · drag to zoom', 'tall');
    const pipe = panel('Open pipeline by stage', 'USD, stacked');
    const sync = createSyncGroup();
    d.add(() => sync.destroy());
    const bookings = scaled([820, 860, 910, 940, 1010, 1080, 1060, 1150, 1230, 1290, 1380, 1460], w);
    const l = line(won.host, { label: 'Bookings vs forecast (USD)', data: { x: X, series: [{ name: 'Bookings', values: bookings }, { name: 'Forecast', values: scaled([800, 850, 900, 960, 1010, 1060, 1110, 1160, 1220, 1280, 1340, 1400], w) }] }, xFormat: monthLabel, yFormat: usd }, {
      features: [tooltip(), legend(), crosshair(), zoom()],
    });
    const a = area(pipe.host, { label: 'Open pipeline by stage (USD)', data: { x: X, series: [
      { name: 'Qualified', values: scaled([1400, 1450, 1500, 1580, 1620, 1700, 1760, 1800, 1880, 1950, 2010, 2080], w) },
      { name: 'Proposal', values: scaled([620, 650, 700, 720, 760, 800, 830, 860, 900, 940, 990, 1030], w) },
      { name: 'Negotiation', values: scaled([280, 300, 310, 330, 360, 380, 400, 410, 440, 460, 490, 520], w) },
    ] }, stacked: true, xAxis: { format: monthLabel }, yAxis: { format: usd } }, { features: [tooltip(), legend(), crosshair(), zoom()] });
    d.add(l); d.add(a);
    sync.add(l); sync.add(a);
    const toolbar = el('div', 'g-card-actions', actionButton('Reset zoom', () => { l.zoom.reset(); a.zoom.reset(); }));
    won.actions.append(toolbar, exportBar('bookings', exporters(l)));
    pipe.actions.append(exportBar('pipeline', exporters(a)));
    const total = bookings.reduce((s, v) => s + v, 0);
    const k = kpiStrip([
      { label: 'Bookings YTD', value: usd(total), delta: '+21% YoY', trend: 'up' },
      { label: 'Forecast accuracy', value: '96.8%', delta: '+1.2 pts', trend: 'up' },
      { label: 'Win rate', value: '27%', delta: '−1 pt', trend: 'down' },
    ]);
    inner.root.append(el('div', 'g-brand-indigo', filterRow(filterBar(inner, 'team', 'Team', TEAMS)), k.root, grid(1, won.root), grid(1, pipe.root)));
    return d.run;
  });
}

function deals(ctx: PageContext): () => void {
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const w = weight(inner);
    const sc = panel('Deal size vs sales cycle', 'Closed-won deals, last 12 months', 'tall');
    const reps = panel('Top reps by bookings', 'USD');
    const n = Math.max(20, Math.round(160 * Math.min(w, 1)));
    const s = scatter(sc.host, { label: 'Deal size (USD) vs days to close', series: [{ name: 'Deals', x: normalSample(n, 48, 14, 5), y: normalSample(n, 42, 12, 6) }], xAxis: { label: 'Days to close' }, yAxis: { label: 'Deal size', format: usd } }, { features: [tooltip(), zoom()] });
    const b = bar(reps.host, { label: 'Top reps by bookings (USD)', categories: ['Ana', 'Ravi', 'Mei', 'Jonas', 'Lea'], series: [{ name: 'Bookings', values: scaled([1820, 1610, 1440, 1310, 1190], w) }] }, { features: [tooltip()] });
    d.add(s); d.add(b);
    sc.actions.append(actionButton('Reset zoom', () => s.zoom.reset()), exportBar('deals', exporters(s)));
    reps.actions.append(exportBar('top-reps', exporters(b)));
    inner.root.append(el('div', 'g-brand-indigo', filterRow(filterBar(inner, 'team', 'Team', TEAMS)), grid(2, sc.root, reps.root)));
    return d.run;
  });
}

const showcase: ShowcaseDefinition = {
  id: '13',
  title: 'Branded Analytics Suite',
  lede: 'A sales analytics product built on Axylo, in its own brand, with every interaction wired up.',
  pages: [
    { id: 'pipeline', title: 'Bookings & pipeline', summary: 'Bookings ran ahead of forecast from May; the team filter carries to the deals page.', render: pipeline },
    { id: 'deals', title: 'Deals & reps', summary: 'Bigger deals take longer to close; zoom in on the outliers.', render: deals },
  ],
};
export default showcase;
