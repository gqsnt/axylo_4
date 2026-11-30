// Election Night (media). Four pages share one `region` crossfilter: the results map (choropleth + geoBubble),
// the live count (bar + pie fed by a deterministic virtual clock, with pause), vote transfers (sankey + slope)
// and a print desk where every chart exports to SVG / CSV / PNG. Results are synthetic and seeded.
// Note: `@axylo/ssr` is not mapped by the gallery tsconfig paths or build.mjs, so the server-rendered first
// paint is not wired here; the lane report records it.
import { bar, pie, sankey, slope, tooltip, type ShellChartBase } from 'axylo';
import { choropleth, geoBubble } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { actionButton, disposer, el, exportBar, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { regionValues, values } from '../../data/datasets.ts';
import { CENTROIDS, REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });

const PARTIES = ['Civic', 'Labour', 'Green', 'Liberal'];
const regionChoices = REGIONS.map(r => ({ value: r.id, label: r.name }));
const CIVIC_SHARE = regionValues(30, 58, 271);
const TURNOUT = regionValues(54, 78, 272);
const ELECTORATE_K = regionValues(180, 620, 273);
/** Final votes (thousands) per region and party: Civic's share is fixed, the rest split by seeded weights. */
const FINAL: Readonly<Record<RegionId, readonly number[]>> = Object.fromEntries(REGIONS.map((r, i) => {
  const cast_ = Math.round((ELECTORATE_K[r.id] * TURNOUT[r.id]) / 100);
  const civic = Math.round((cast_ * CIVIC_SHARE[r.id]) / 100);
  const w = values(3, 10, 40, 280 + i);
  const wsum = w.reduce((s, v) => s + v, 0);
  const rest = w.map(v => Math.round(((cast_ - civic) * v) / wsum));
  return [r.id, [civic, ...rest]];
})) as unknown as Record<RegionId, readonly number[]>;

const regions = (ctx: PageContext): readonly RegionId[] => {
  const r = ctx.filter.region as RegionId | undefined;
  return r && REGIONS.some(g => g.id === r) ? [r] : REGIONS.map(g => g.id);
};
const totals = (ids: readonly RegionId[], fraction = 1) => PARTIES.map((_, p) => ids.reduce((s, id) => s + Math.round(FINAL[id][p]! * fraction), 0));
const scope = (ctx: PageContext) => (ctx.filter.region ? REGIONS.find(r => r.id === ctx.filter.region)!.name : 'National');

function mapPage(ctx: PageContext): () => void {
  const d = disposer();
  const ids = regions(ctx);
  const map = panel('Civic vote share by region', '% of votes cast · pick a region to filter every page', 'tall');
  const turn = panel('Turnout', 'Bubble area: votes cast (thousands) at each region’s count centre', 'tall');
  const t = totals(ids);
  const all = t.reduce((s, v) => s + v, 0);
  const kpis = kpiStrip([
    { label: `${scope(ctx)} votes`, value: `${fmt.int.format(all)}k` },
    { label: 'Leader', value: PARTIES[t.indexOf(Math.max(...t))]!, delta: fmt.pct.format(Math.max(...t) / all), trend: 'up' },
  ]);
  const shares = Object.fromEntries(ids.map(id => [id, CIVIC_SHARE[id]])) as Record<RegionId, number>;
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(choropleth(map.host, { label: 'Civic vote share (%)', ...geo, values: shares }, { features: [tooltip()] }));
  const b = cast(geoBubble(turn.host, { label: 'Votes cast (thousands)', ...geo, data: ids.map(id => ({ id: `count-${id}`, name: `${REGIONS.find(r => r.id === id)!.name} count`, lon: CENTROIDS[id][0], lat: CENTROIDS[id][1], value: FINAL[id].reduce((s, v) => s + v, 0) })) }, { features: [tooltip()] }));
  for (const c of [a, b]) { d.add(c); sync.add(c); }
  a.on('focus', () => { map.status.textContent = a.readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), kpis.root, grid(2, map.root, turn.root));
  return d.run;
}

function livePage(ctx: PageContext): () => void {
  const d = disposer();
  const ids = regions(ctx);
  const tally = panel(`Live count · ${scope(ctx)}`, 'Votes (thousands) as precincts report · one batch per second');
  const share = panel('Share of counted votes', 'Updates with each batch');
  const STEPS = 20;
  let step = 1;
  let paused = false;
  const barOptions = (f: number) => ({ label: 'Votes counted (thousands)', categories: PARTIES, series: [{ name: 'Votes', values: totals(ids, f) }] });
  const pieOptions = (f: number) => ({ label: 'Share of counted votes', data: PARTIES.map((p, i) => ({ label: p, value: totals(ids, f)[i]! })) });
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const b = bar(tally.host, barOptions(step / STEPS), { features: [tooltip()] });
  const p = pie(share.host, pieOptions(step / STEPS), { features: [tooltip()] });
  for (const c of [cast(b), cast(p)]) { d.add(c); sync.add(c); }
  const report = () => { tally.status.textContent = `${fmt.pct.format(step / STEPS)} of precincts reporting`; };
  report();
  // A fixed virtual clock: batch n reveals n/20 of every precinct's final count, never wall time.
  const timer = setInterval(() => {
    if (paused || step >= STEPS) return;
    step++;
    b.update(barOptions(step / STEPS));
    p.update(pieOptions(step / STEPS));
    report();
  }, 1000);
  d.add(() => clearInterval(timer));
  const pause = actionButton('Pause', () => { paused = !paused; pause.textContent = paused ? 'Resume' : 'Pause'; pause.setAttribute('aria-pressed', String(paused)); }, false);
  tally.actions.append(pause, exportBar('live-count', exporters(b)));
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), grid(2, tally.root, share.root));
  return d.run;
}

function transfersPage(ctx: PageContext): () => void {
  const d = disposer();
  const ids = regions(ctx);
  const flow = panel('Vote transfers since 2022', 'Thousands of voters, 2022 party → 2026 party', 'tall');
  const sl = panel('Share change 2022 → 2026', '% of votes cast');
  const now = totals(ids);
  const sum = now.reduce((s, v) => s + v, 0);
  // 2022 shares are fixed offsets from 2026 so the slope reads as a story (Civic up, Labour down).
  const before = [-6, 5, -2, 3];
  const links = PARTIES.flatMap((from, i) => PARTIES.map((to, j) => ({ source: `${from} 2022`, target: `${to} 2026`, value: Math.round(now[j]! * (i === j ? 0.7 : 0.1)) })));
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(sankey(flow.host, { label: 'Vote transfers (thousands)', links }, { features: [tooltip()] }));
  const b = cast(slope(sl.host, { label: 'Vote share (%)', columns: ['2022', '2026'], series: PARTIES.map((name, i) => { const s26 = Math.round((now[i]! / sum) * 1000) / 10; return { name, values: [Math.round((s26 + before[i]!) * 10) / 10, s26] }; }) }, { features: [tooltip()] }));
  for (const c of [a, b]) { d.add(c); sync.add(c); }
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), grid(2, flow.root, sl.root));
  return d.run;
}

function deskPage(ctx: PageContext): () => void {
  const d = disposer();
  const ids = regions(ctx);
  const t = totals(ids);
  const seats = panel(`Results table · ${scope(ctx)}`, 'Final votes (thousands) · export for the print desk');
  const share = panel('Final share', 'For the front page graphic');
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const b = bar(seats.host, { label: `Final votes, ${scope(ctx)} (thousands)`, categories: PARTIES, series: [{ name: 'Votes', values: t }] }, { features: [tooltip()] });
  const p = pie(share.host, { label: `Final share, ${scope(ctx)}`, data: PARTIES.map((label, i) => ({ label, value: t[i]! })) }, { features: [tooltip()] });
  for (const c of [cast(b), cast(p)]) { d.add(c); sync.add(c); }
  seats.actions.append(exportBar('final-votes', exporters(b)));
  share.actions.append(exportBar('final-share', exporters(p)));
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), grid(2, seats.root, share.root), el('p', 'g-note', 'Exports use the same values as the charts and their tables.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '27',
  title: 'Election Night',
  lede: 'A newsroom results desk: the map, the live count, vote transfers and print-ready exports, filtered by region.',
  pages: [
    { id: 'map', title: 'Results map', summary: 'Civic share and votes cast by region; the region filter follows you to every page.', render: ctx => remountOnFilter(ctx, mapPage) },
    { id: 'live', title: 'Live count', summary: 'A virtual clock reports one batch of precincts per second; pause to read the tally.', render: ctx => remountOnFilter(ctx, livePage) },
    { id: 'transfers', title: 'Transfers', summary: 'Where 2022 voters went, and how party shares moved.', render: ctx => remountOnFilter(ctx, transfersPage) },
    { id: 'desk', title: 'Print desk', summary: 'Final figures with SVG, CSV and PNG export for each chart.', render: ctx => remountOnFilter(ctx, deskPage) },
  ],
};
export default showcase;
