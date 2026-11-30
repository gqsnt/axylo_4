// Tier 4 · Reference. The specialised charts that real products use occasionally — hierarchy, flow, polar and
// multivariate — collected here with realistic data, so the everyday showcases stay free of them. Each chart offers
// its accessible table.
import { bubble, bullet, chord, graph, icicle, parallel, polarBar, radar, sankey, scatter, sunburst, tooltip, treemap } from 'axylo';
import { disposer, grid, panel, sectionTitle, tableToggle, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { hierarchy, normalSample } from '../../data/datasets.ts';

const BUDGET = hierarchy('Engineering budget', [['Platform', ['Compute', 'Storage', 'Networking']], ['Product', ['Web app', 'Mobile', 'Design']], ['Data', ['Warehouse', 'ML', 'BI']], ['Security', ['IAM', 'Audit']]]);

type Table = { openTable(): void; closeTable(): void; destroy(): void };

function card(d: ReturnType<typeof disposer>, title: string, sub: string, make: (host: HTMLElement) => Table): HTMLElement {
  const p = panel(title, sub);
  const c = make(p.host);
  d.add(c);
  p.actions.append(tableToggle(c));
  return p.root;
}

function structure(ctx: PageContext): () => void {
  const d = disposer();
  const f = [tooltip()] as const;
  ctx.root.append(
    sectionTitle('Hierarchy · one budget, three views'),
    grid(3,
      card(d, 'Treemap', 'Area = spend', h => treemap(h, { label: 'Engineering budget treemap', data: BUDGET }, { features: f })),
      card(d, 'Icicle', 'Depth left to right', h => icicle(h, { label: 'Engineering budget icicle', data: BUDGET }, { features: f })),
      card(d, 'Sunburst', 'Rings by level', h => sunburst(h, { label: 'Engineering budget sunburst', data: BUDGET }, { features: f }))),
    sectionTitle('Flow · energy and trade'),
    grid(2,
      card(d, 'Sankey', 'Primary energy to end use, TWh', h => sankey(h, { label: 'Energy flow (TWh)', links: [
        { source: 'Gas', target: 'Electricity', value: 120 }, { source: 'Wind', target: 'Electricity', value: 80 }, { source: 'Solar', target: 'Electricity', value: 45 },
        { source: 'Gas', target: 'Heating', value: 90 }, { source: 'Electricity', target: 'Homes', value: 110 }, { source: 'Electricity', target: 'Industry', value: 135 },
        { source: 'Heating', target: 'Homes', value: 70 }, { source: 'Heating', target: 'Industry', value: 20 },
      ] }, { features: f })),
      card(d, 'Chord', 'Trade between blocs, USD bn', h => chord(h, { label: 'Trade flows between blocs (USD bn)', labels: ['North America', 'Europe', 'Asia', 'Latin America'], matrix: [[0, 620, 910, 340], [580, 0, 870, 120], [1020, 790, 0, 260], [310, 140, 300, 0]] }, { features: f }))));
  return d.run;
}

function multivariate(ctx: PageContext): () => void {
  const d = disposer();
  const f = [tooltip()] as const;
  ctx.root.append(
    sectionTitle('Polar & targets'),
    grid(3,
      card(d, 'Radar', 'Laptop review scores, 0–10', h => radar(h, { label: 'Laptop review scores', axes: ['Battery', 'Display', 'Keyboard', 'Speed', 'Weight', 'Price'], series: [{ name: 'Model A', values: [9, 8, 7, 8, 6, 5] }, { name: 'Model B', values: [6, 9, 8, 9, 8, 4] }] }, { features: f })),
      card(d, 'Polar bar', 'Wind direction frequency, %', h => polarBar(h, { label: 'Wind direction frequency (%)', categories: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], values: [8, 6, 5, 9, 14, 22, 19, 17] }, { features: f })),
      card(d, 'Bullet', 'Q4 revenue vs target, USD M', h => bullet(h, { label: 'Q4 revenue vs target (USD M)', value: 52.4, target: 50, ranges: [35, 45, 60] }, { features: f }))),
    sectionTitle('XY, networks & many dimensions'),
    grid(2,
      card(d, 'Scatter', 'Height vs weight, 200 adults', h => scatter(h, { label: 'Height (cm) vs weight (kg)', series: [{ name: 'Adults', x: normalSample(200, 171, 9, 12), y: normalSample(200, 74, 12, 13) }] }, { features: f })),
      card(d, 'Bubble', 'Countries: GDP per capita, life expectancy, population', h => bubble(h, { label: 'GDP per capita (k USD) vs life expectancy', series: [{ name: 'Countries', x: [12, 45, 63, 9, 38, 52, 4, 28], y: [74, 81, 79, 71, 83, 82, 64, 77], size: [210, 67, 330, 1400, 125, 84, 220, 52] }] }, { features: f }))),
    grid(2,
      card(d, 'Graph', 'Service dependencies', h => graph(h, { label: 'Service dependency graph', nodes: ['Gateway', 'Auth', 'Orders', 'Payments', 'Search', 'Catalog', 'Database'].map(id => ({ id, label: id })), edges: [
        { source: 'Gateway', target: 'Auth', weight: 3 }, { source: 'Gateway', target: 'Orders', weight: 2 }, { source: 'Gateway', target: 'Search', weight: 2 },
        { source: 'Orders', target: 'Payments', weight: 2 }, { source: 'Orders', target: 'Database', weight: 3 }, { source: 'Search', target: 'Catalog', weight: 2 },
        { source: 'Catalog', target: 'Database', weight: 1 }, { source: 'Auth', target: 'Database', weight: 1 },
      ] }, { features: f })),
      card(d, 'Parallel coordinates', 'Five used cars on four specs', h => parallel(h, { label: 'Used car comparison', names: ['Civic', 'Golf', 'Corolla', 'Model 3', 'Mazda3'], dimensions: [{ label: 'Price (k USD)', values: [18, 21, 17, 32, 19] }, { label: 'Mileage (k mi)', values: [42, 35, 51, 18, 39] }, { label: 'MPG', values: [36, 33, 38, 120, 34] }, { label: 'Age (years)', values: [4, 3, 5, 2, 4] }] }, { features: f }))));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '14',
  title: 'Analytical & Specialized Charts',
  lede: 'A tidy reference for the less common charts, each with data that fits it, so you can inspect them one by one.',
  pages: [
    { id: 'structure', title: 'Hierarchy & flow', summary: 'Treemap, icicle, sunburst, sankey and chord.', render: structure },
    { id: 'multivariate', title: 'Polar, XY & networks', summary: 'Radar, polar bar, bullet, scatter, bubble, graph and parallel coordinates.', render: multivariate },
  ],
};
export default showcase;
