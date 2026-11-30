// Template B — Accessibility & Theming Lab. Every one of the 33 charts as a small multiple, grouped by family,
// plus keyboard tours, the accessible table view and the four edge states (empty, fatal, singleton,
// all-hidden). Forced colors and reduced motion are not toggles here: they come from the OS or the gate's
// emulation, and this page must read correctly under both. Each family page syncs its members on shared keys.
import {
  area, bar, bubble, bullet, calendar, candlestick, cartesian, chord, dendrogram, donut, dumbbell, funnel, gauge, graph,
  heatmap, histogram, icicle, line, lollipop, parallel, pie, polarBar, radar, sankey, scatter, slope, sunburst, tooltip,
  tree, treemap, waterfall, type ShellChartBase,
} from 'axylo';
import { legend } from 'axylo/features/chrome';
import { createSyncGroup } from 'axylo/sync';
import { choropleth, geoBubble, geoFlow } from '@axylo/geo';
import { actionButton, disposer, el, grid, panel, type PageContext, type ShowcaseDefinition, type ShowcasePage } from '../../shell/kit.ts';
import { dailyActivity, flows, gridLoad, hierarchy, matrix, network, normalSample, priceCandles, regionValues, values } from '../../data/datasets.ts';
import { CENTROIDS, REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS } from '../../data/geo-topology.ts';

type Chart = ShellChartBase<never, unknown>;
type Factory = (host: HTMLElement) => Chart;

const Q = ['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6'];
const ORG = hierarchy('Portfolio', [['Platform', ['API', 'Storage', 'Edge']], ['Product', ['Web', 'Mobile']], ['Growth', ['Ads', 'Partners', 'SEO']]]);
const TS = gridLoad(24, ['NW', 'NC']);
const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };
const cast = (c: unknown): Chart => c as Chart;

// One fixture per chart; the label doubles as the chart's accessible name.
const CHARTS: Readonly<Record<string, Factory>> = {
  line: h => cast(line(h, { label: 'Line · hourly load', data: TS }, { features: [tooltip(), legend()] })),
  area: h => cast(area(h, { label: 'Area · stacked load', data: TS, stacked: true }, { features: [tooltip()] })),
  cartesian: h => cast(cartesian(h, { label: 'Cartesian · bars + line', layers: [{ kind: 'bar', name: 'Units', x: [1, 2, 3, 4, 5, 6], y: values(6, 10, 30, 3) }, { kind: 'line', name: 'Target', x: [1, 2, 3, 4, 5, 6], y: [15, 17, 19, 21, 23, 25] }] }, { features: [tooltip()] })),
  candlestick: h => { const o = priceCandles(20); return cast(candlestick(h, { label: 'Candlestick · price', x: o.x, open: o.open, high: o.high, low: o.low, close: o.close }, { features: [tooltip()] })); },
  slope: h => cast(slope(h, { label: 'Slope · 2025 → 2026', columns: ['2025', '2026'], series: [{ name: 'North', values: [30, 52] }, { name: 'South', values: [48, 41] }, { name: 'East', values: [22, 35] }] }, { features: [tooltip()] })),
  bar: h => cast(bar(h, { label: 'Bar · quarterly sales', categories: Q, series: [{ name: 'Sales', values: values(6, 12, 40, 5) }] }, { features: [tooltip()] })),
  histogram: h => cast(histogram(h, { label: 'Histogram · latency (ms)', values: normalSample(400, 120, 25) }, { features: [tooltip()] })),
  waterfall: h => cast(waterfall(h, { label: 'Waterfall · cash bridge', steps: [{ label: 'Open', value: 100, kind: 'total' }, { label: 'Revenue', value: 45 }, { label: 'Costs', value: -28 }, { label: 'Tax', value: -7 }, { label: 'Close', kind: 'total' }] }, { features: [tooltip()] })),
  lollipop: h => cast(lollipop(h, { label: 'Lollipop · feature score', categories: ['Speed', 'Size', 'A11y', 'Docs'], values: [95, 88, 99, 72] }, { features: [tooltip()] })),
  dumbbell: h => cast(dumbbell(h, { label: 'Dumbbell · before vs after', categories: ['API', 'SSR', 'DOM'], start: [40, 65, 50], end: [85, 92, 88] }, { features: [tooltip()] })),
  calendar: h => cast(calendar(h, { label: 'Calendar · daily activity', entries: dailyActivity(91) }, { features: [tooltip()] })),
  heatmap: h => cast(heatmap(h, { label: 'Heatmap · load by day and shift', rows: 3, cols: 5, xLabels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], yLabels: ['Early', 'Day', 'Late'], values: values(15, 1, 20, 7) }, { features: [tooltip()] })),
  scatter: h => cast(scatter(h, { label: 'Scatter · size vs time', series: [{ name: 'Builds', x: normalSample(60, 50, 12, 3), y: normalSample(60, 30, 8, 4) }] }, { features: [tooltip()] })),
  bubble: h => cast(bubble(h, { label: 'Bubble · funds', series: [{ name: 'Funds', x: [1, 2, 3, 4, 5], y: [4, 7, 5, 8, 3], size: [10, 30, 20, 15, 25] }] }, { features: [tooltip()] })),
  donut: h => cast(donut(h, { label: 'Donut · market share', data: [{ label: 'Alpha', value: 40 }, { label: 'Beta', value: 35 }, { label: 'Gamma', value: 25 }] }, { features: [tooltip()] })),
  pie: h => cast(pie(h, { label: 'Pie · budget split', data: [{ label: 'R&D', value: 50 }, { label: 'Ops', value: 30 }, { label: 'Sales', value: 20 }] }, { features: [tooltip()] })),
  radar: h => cast(radar(h, { label: 'Radar · node profile', axes: ['CPU', 'Memory', 'IO', 'Network', 'Disk'], series: [{ name: 'Node A', values: [80, 65, 90, 75, 85] }, { name: 'Node B', values: [60, 85, 70, 55, 65] }] }, { features: [tooltip()] })),
  polarBar: h => cast(polarBar(h, { label: 'Polar bar · wind rose', categories: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], values: values(8, 5, 30, 9) }, { features: [tooltip()] })),
  gauge: h => cast(gauge(h, { label: 'Gauge · CPU load (%)', value: 72, min: 0, max: 100, target: 80, zones: [{ from: 0, to: 60, label: 'OK' }, { from: 60, to: 85, label: 'Warn' }, { from: 85, to: 100, label: 'Critical' }] }, { features: [tooltip()] })),
  bullet: h => cast(bullet(h, { label: 'Bullet · revenue vs target', value: 275, target: 250, ranges: [150, 225, 300] }, { features: [tooltip()] })),
  funnel: h => cast(funnel(h, { label: 'Funnel · signup', stages: [{ name: 'Visit', value: 1000 }, { name: 'Signup', value: 420 }, { name: 'Activate', value: 180 }, { name: 'Pay', value: 64 }] }, { features: [tooltip()] })),
  treemap: h => cast(treemap(h, { label: 'Treemap · portfolio', data: ORG }, { features: [tooltip()] })),
  sunburst: h => cast(sunburst(h, { label: 'Sunburst · portfolio', data: ORG }, { features: [tooltip()] })),
  tree: h => cast(tree(h, { label: 'Tree · portfolio', data: ORG }, { features: [tooltip()] })),
  dendrogram: h => cast(dendrogram(h, { label: 'Dendrogram · portfolio', data: ORG }, { features: [tooltip()] })),
  icicle: h => cast(icicle(h, { label: 'Icicle · portfolio', data: ORG }, { features: [tooltip()] })),
  sankey: h => cast(sankey(h, { label: 'Sankey · energy flow', links: flows(['Solar', 'Wind'], ['Grid'], ['Homes', 'Industry']) }, { features: [tooltip()] })),
  chord: h => cast(chord(h, { label: 'Chord · trade flows', labels: ['US', 'EU', 'APAC', 'LATAM'], matrix: matrix(4) }, { features: [tooltip()] })),
  graph: h => cast(graph(h, { label: 'Graph · services', ...network(['Gateway', 'Auth', 'Orders', 'Billing', 'Search', 'Database']) }, { features: [tooltip()] })),
  parallel: h => cast(parallel(h, { label: 'Parallel · model comparison', names: ['M1', 'M2', 'M3', 'M4'], dimensions: [{ label: 'Latency', values: [12, 24, 18, 30] }, { label: 'Accuracy', values: [0.91, 0.96, 0.94, 0.89] }, { label: 'Cost', values: [1.2, 3.5, 2.1, 0.8] }] }, { features: [tooltip()] })),
  choropleth: h => cast(choropleth(h, { label: 'Choropleth · regional index', ...geo, values: regionValues(20, 95) }, { features: [tooltip()] })),
  geoBubble: h => cast(geoBubble(h, { label: 'Geo bubble · hubs', ...geo, data: REGIONS.map((r, i) => ({ id: `hub-${r.id}`, name: `${r.name} hub`, lon: CENTROIDS[r.id][0], lat: CENTROIDS[r.id][1], value: 60 + i * 35 })) }, { features: [tooltip()] })),
  geoFlow: h => cast(geoFlow(h, { label: 'Geo flow · corridors', ...geo, flows: [{ from: 'NW', to: 'SE', value: 90 }, { from: 'NC', to: 'SW', value: 45 }, { from: 'NE', to: 'SC', value: 60 }] }, { features: [tooltip()] })),
};

/** Mounts each chart in its own small card; a chart that throws becomes a visible error card, never a blank. */
function multiples(ctx: PageContext, families: readonly (readonly [string, readonly string[]])[]): () => void {
  const d = disposer();
  for (const [family, kinds] of families) {
    const sync = createSyncGroup();
    d.add(() => sync.destroy());
    const cards = kinds.map(kind => {
      const p = panel(kind, family, 'short');
      try { const c = CHARTS[kind]!(p.host); d.add(c); sync.add(c); } catch (error) { p.status.textContent = `Failed: ${String(error)}`; }
      return p.root;
    });
    ctx.root.append(el('h3', 'g-family', `${family} · ${kinds.length}`), grid(3, ...cards));
  }
  return d.run;
}

function keyboardPage(ctx: PageContext): () => void {
  const d = disposer();
  const steps = el('ol', 'g-steps',
    el('li', '', 'Tab to a chart, then use the arrow keys to move between readings.'),
    el('li', '', 'Enter or Space pins the reading; Escape clears it and keeps focus on the chart.'),
    el('li', '', 'Each chart offers a data table with the same values as the marks.'));
  const tour = ['line', 'bar', 'donut', 'treemap'].map(kind => {
    const p = panel(`Keyboard tour · ${kind}`, 'Focus, then arrows / Enter / Escape');
    const c = CHARTS[kind]!(p.host);
    d.add(c);
    c.on('focus', () => { p.status.textContent = c.readout()?.text ?? ''; });
    let open = false;
    const t = actionButton('Show table', () => { open = !open; if (open) c.openTable(); else c.closeTable(); t.textContent = open ? 'Hide table' : 'Show table'; t.setAttribute('aria-pressed', String(open)); }, false);
    p.actions.append(t);
    return p.root;
  });
  ctx.root.append(steps, grid(2, ...tour));
  return d.run;
}

function statesPage(ctx: PageContext): () => void {
  const d = disposer();
  const make = (title: string, sub: string, mountIt: (h: HTMLElement) => Chart, expectEmpty = false) => {
    const p = panel(title, sub);
    p.root.toggleAttribute('data-expect-empty', expectEmpty);
    try { const c = mountIt(p.host); d.add(c); p.status.textContent = c.diagnostics().map(x => x.code).join(', ') || 'No diagnostics'; } catch (error) { p.status.textContent = `Fatal: ${String(error)}`; }
    return p.root;
  };
  ctx.root.append(grid(2,
    make('Empty', 'No rows: the chart says so instead of drawing axes over nothing', h => cast(line(h, { label: 'Empty series', data: { x: [], series: [{ name: 'None', values: [] }] } })), true),
    make('Fatal', 'Mismatched column lengths are reported, not guessed', h => cast(line(h, { label: 'Invalid input', data: { x: [1, 2, 3], series: [{ name: 'Bad', values: [1] }] } }))),
    make('Singleton', 'One point still gets a mark and a reading', h => cast(line(h, { label: 'Single reading', data: { x: [0], series: [{ name: 'Only', values: [42] }] } }, { features: [tooltip()] }))),
    make('All hidden', 'Every series toggled off from the legend', h => {
      const c = line(h, { label: 'All series hidden', data: TS }, { features: [tooltip(), legend()] });
      for (let i = 0; i < TS.series.length; i++) c.legend.toggle?.(i);
      return cast(c);
    })));
  return d.run;
}

const page = (id: string, title: string, summary: string, render: (ctx: PageContext) => () => void): ShowcasePage => ({ id, title, summary, render });

const showcase: ShowcaseDefinition = {
  id: '30',
  title: 'Accessibility & Theming Lab',
  lede: 'All 33 charts in light, dark and contrast themes, under forced colors and reduced motion, by keyboard and as tables.',
  pages: [
    page('continuous', 'Continuous & categorical', 'Twelve charts; hover and keyboard focus look the same.', ctx => multiples(ctx, [['Continuous', ['line', 'area', 'cartesian', 'candlestick', 'slope']], ['Categorical', ['bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap']]])),
    page('polar', 'XY, part-to-whole & polar', 'Nine charts; slices and points never move on hover.', ctx => multiples(ctx, [['XY', ['scatter', 'bubble']], ['Part-to-whole & polar', ['donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel']]])),
    page('structure', 'Hierarchy, flow & geo', 'Twelve charts; ancestors, links and features light up together.', ctx => multiples(ctx, [['Hierarchy', ['treemap', 'sunburst', 'tree', 'dendrogram', 'icicle']], ['Flow & network', ['sankey', 'chord', 'graph', 'parallel']], ['Geo', ['choropleth', 'geoBubble', 'geoFlow']]])),
    page('keyboard', 'Keyboard & tables', 'A keyboard tour over four families, each with its table view.', keyboardPage),
    page('states', 'Edge states', 'Empty, fatal, singleton and all-hidden charts.', statesPage),
  ],
};
export default showcase;
