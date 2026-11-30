// Tier 4 · Full custom. A regional sales map that drives the rest of the page: clicking a region (or the segmented
// control) sets a shared `region` filter in the URL; bar and line follow. Brand colours come from `.g-brand-retail`;
// every chart exports SVG / CSV / PNG.
import { bar, line, tooltip } from 'axylo';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { legend } from 'axylo/features/chrome';
import { choropleth, geoBubble, geoFlow } from '@axylo/geo';
import { disposer, el, exportBar, filterBar, filterRow, grid, kpiStrip, monthLabel, panel, remountOnFilter, split, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { CENTROIDS, REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';

const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };
const SALES: Readonly<Record<RegionId, number>> = Object.fromEntries(REGIONS.map((r, i) => [r.id, 4.2 + ((i * 37) % 11) * 0.9])) as Record<RegionId, number>;
const choices = REGIONS.map(r => ({ value: r.id, label: r.name }));
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });
const pick = (ctx: PageContext): RegionId | undefined => REGIONS.find(r => r.id === ctx.filter.region)?.id;
const X = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function regions(ctx: PageContext): () => void {
  return remountOnFilter(ctx, inner => {
    const d = disposer();
    const region = pick(inner);
    const name = region ? REGIONS.find(r => r.id === region)!.name : 'All regions';
    const map = panel('Net sales by region', 'FY26, USD millions · select a region', 'tall');
    const cats = panel(`Category mix · ${name}`, 'USD millions');
    const trend = panel(`Monthly sales · ${name}`, 'USD millions');
    const m = choropleth(map.host, { label: 'Net sales by region (USD M)', ...geo, values: SALES }, { features: [tooltip()] });
    const scale = region ? SALES[region] / 10 : 1;
    const b = bar(cats.host, { label: `Category sales, ${name} (USD M)`, categories: ['Grocery', 'Home', 'Apparel', 'Electronics', 'Garden'], series: [{ name: 'FY26', values: [21, 14, 11, 9, 5].map(v => Math.round(v * scale * 10) / 10) }] }, { features: [tooltip()] });
    const l = line(trend.host, { label: `Monthly sales, ${name} (USD M)`, data: { x: X, series: [{ name: 'FY26', values: X.map(i => Math.round((5 + 1.4 * Math.sin(i / 2) + (i >= 11 ? 2.5 : 0)) * scale * 10) / 10) }, { name: 'FY25', values: X.map(i => Math.round((4.6 + 1.2 * Math.sin(i / 2) + (i >= 11 ? 2 : 0)) * scale * 10) / 10) }] }, xFormat: monthLabel }, { features: [tooltip(), legend()] });
    d.add(m); d.add(b); d.add(l);
    m.on('select', () => {
      const id = m.readout()?.point.id;
      if (typeof id === 'string') inner.setFilter('region', id === region ? null : id);
    });
    map.actions.append(exportBar('regional-sales-map', exporters(m)));
    cats.actions.append(exportBar('category-mix', exporters(b)));
    const k = kpiStrip([
      { label: 'Net sales', value: `$${(region ? SALES[region] : Object.values(SALES).reduce((a, v) => a + v, 0)).toFixed(1)}M`, delta: '+6.8% YoY', trend: 'up' },
      { label: 'Stores', value: region ? '42' : '318' },
      { label: 'Holiday share', value: '24%', delta: 'Nov–Dec', trend: 'flat' },
    ]);
    inner.root.append(el('div', 'g-brand-retail', filterRow(filterBar(inner, 'region', 'Region', choices)), k.root, split(map.root, cats.root), grid(1, trend.root)));
    return d.run;
  });
}

function supply(ctx: PageContext): () => void {
  const d = disposer();
  const hubs = panel('Distribution hubs', 'Weekly throughput, pallets', 'tall');
  const lanes = panel('Supply lanes', 'Weekly pallets moved between regions', 'tall');
  const hb = geoBubble(hubs.host, { label: 'Distribution hubs by throughput', ...geo, data: REGIONS.map((r, i) => ({ id: `hub-${r.id}`, name: `${r.name} DC`, lon: CENTROIDS[r.id][0], lat: CENTROIDS[r.id][1], value: 1200 + ((i * 53) % 9) * 340 })) }, { features: [tooltip()] });
  const ids = REGIONS.map(r => r.id);
  const gf = geoFlow(lanes.host, { label: 'Supply lanes (pallets per week)', ...geo, flows: ids.slice(1).map((to, i) => ({ from: ids[0]!, to, value: 400 + i * 120 })) }, { features: [tooltip()] });
  d.add(hb); d.add(gf);
  hubs.actions.append(exportBar('distribution-hubs', exporters(hb)));
  lanes.actions.append(exportBar('supply-lanes', exporters(gf)));
  ctx.root.append(el('div', 'g-brand-retail', grid(2, hubs.root, lanes.root), el('p', 'g-note', `All lanes originate at the ${REGIONS[0]!.name} import hub.`)));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '11',
  title: 'Regional Sales & Supply Map',
  lede: 'A retailer’s regional view: where sales come from, and how goods reach the stores.',
  pages: [
    { id: 'regions', title: 'Sales by region', summary: 'Pick a region on the map; category mix and monthly trend follow.', render: regions },
    { id: 'supply', title: 'Hubs & supply lanes', summary: 'Distribution centres sized by throughput and the lanes that feed them.', render: supply },
  ],
};
export default showcase;
