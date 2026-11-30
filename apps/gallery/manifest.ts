// The catalog of all 30 showcases (plan §3.2). Metadata is fixed here once; each showcase's code lives in
// showcases/<NN>/index.ts and is found by the glob import below, so a C4-5 lane adds its folder and never edits
// this file. The inventory test checks every built showcase against its row.
import type { ShowcaseDefinition } from './shell/kit.ts';

export const CHART_KINDS = [
  'line', 'area', 'cartesian', 'candlestick', 'slope',
  'bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap',
  'scatter', 'bubble',
  'donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel',
  'treemap', 'sunburst', 'tree', 'dendrogram', 'icicle',
  'sankey', 'chord', 'graph', 'parallel',
  'choropleth', 'geoBubble', 'geoFlow',
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const FAMILIES: Readonly<Record<string, readonly ChartKind[]>> = {
  Continuous: ['line', 'area', 'cartesian', 'candlestick', 'slope'],
  Categorical: ['bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap'],
  XY: ['scatter', 'bubble'],
  'Part-to-whole & polar': ['donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel'],
  Hierarchy: ['treemap', 'sunburst', 'tree', 'dendrogram', 'icicle'],
  'Flow & network': ['sankey', 'chord', 'graph', 'parallel'],
  Geo: ['choropleth', 'geoBubble', 'geoFlow'],
};

export const FEATURES = [
  'tooltip', 'crosshair', 'zoom', 'brush', 'legend', 'annotations', 'sync', 'stream', 'export', 'crossfilter',
  'drill', 'ssr', 'web-components', 'table', 'theme', 'keyboard', 'states', 'log-scale', 'deep-link',
] as const;
export type Feature = (typeof FEATURES)[number];

export interface ShowcaseEntry {
  /** Two-digit id; also the folder name under showcases/. */
  readonly id: string;
  readonly title: string;
  readonly domain: string;
  readonly pages: number;
  readonly charts: readonly ChartKind[];
  readonly features: readonly Feature[];
  readonly template?: 'A' | 'B';
}

const e = (id: string, title: string, domain: string, pages: number, charts: readonly ChartKind[], features: readonly Feature[], template?: 'A' | 'B'): ShowcaseEntry =>
  template ? { id, title, domain, pages, charts, features, template } : { id, title, domain, pages, charts, features };

export const CATALOG: readonly ShowcaseEntry[] = [
  e('01', 'Grid Dispatch', 'energy', 3, ['line', 'area', 'cartesian', 'candlestick', 'bullet', 'gauge'], ['stream', 'brush', 'zoom', 'crosshair', 'annotations', 'sync', 'legend', 'export', 'tooltip', 'deep-link'], 'A'),
  e('02', 'Trading Desk', 'markets', 3, ['candlestick', 'line', 'cartesian', 'heatmap', 'waterfall', 'bullet'], ['crosshair', 'sync', 'zoom', 'brush', 'log-scale', 'annotations']),
  e('03', 'Web Analytics', 'growth', 4, ['area', 'bar', 'funnel', 'sankey', 'calendar', 'choropleth'], ['crossfilter', 'brush', 'deep-link']),
  e('04', 'SRE Observability', 'ops', 3, ['line', 'heatmap', 'histogram', 'gauge', 'graph', 'icicle', 'waterfall'], ['stream', 'annotations', 'theme']),
  e('05', 'Hospital Capacity', 'health', 2, ['calendar', 'gauge', 'sankey', 'dumbbell'], ['crossfilter', 'tooltip']),
  e('06', 'Watershed Ops', 'utilities', 2, ['choropleth', 'line', 'area', 'waterfall'], ['ssr', 'sync']),
  e('07', 'Retail Trading', 'retail', 3, ['geoBubble', 'bar', 'treemap', 'slope', 'donut'], ['legend', 'crossfilter']),
  e('08', 'Factory Quality', 'manufacturing', 2, ['histogram', 'scatter', 'heatmap', 'lollipop', 'dendrogram'], ['brush', 'crossfilter']),
  e('09', 'Subscription Ops', 'SaaS', 3, ['waterfall', 'line', 'funnel', 'bar', 'heatmap', 'sunburst'], ['export', 'tooltip']),
  e('10', 'Port Logistics', 'shipping', 2, ['geoFlow', 'sankey', 'chord', 'calendar', 'histogram'], ['crossfilter', 'tooltip']),
  e('11', 'Building Performance', 'real estate', 2, ['bubble', 'bullet', 'radar', 'line'], ['crossfilter', 'crosshair']),
  e('12', 'Research Funding', 'public sector', 3, ['sunburst', 'bar', 'graph', 'chord', 'tree'], ['drill', 'keyboard']),
  e('13', 'Wind Cooperative', 'energy', 2, ['polarBar', 'calendar', 'scatter', 'dumbbell'], ['crossfilter', 'legend']),
  e('14', 'Insurance Claims', 'insurance', 3, ['choropleth', 'histogram', 'funnel', 'slope', 'pie'], ['crossfilter', 'brush']),
  e('15', 'Delivery Ops', 'logistics', 2, ['geoBubble', 'heatmap', 'parallel', 'bar', 'tree'], ['crossfilter', 'brush']),
  e('16', 'Public Budget', 'government', 3, ['icicle', 'waterfall', 'bullet', 'lollipop', 'treemap'], ['ssr', 'table', 'drill']),
  e('17', 'Ecological Monitoring', 'science', 2, ['dendrogram', 'heatmap', 'radar', 'bubble'], ['crossfilter', 'tooltip']),
  e('18', 'Product Adoption', 'product', 3, ['funnel', 'line', 'heatmap', 'donut', 'slope'], ['crossfilter', 'legend']),
  e('19', 'Bundle Explorer', 'dev tools', 1, ['treemap', 'icicle', 'sunburst', 'bar'], ['drill', 'keyboard']),
  e('20', 'University Planning', 'education', 2, ['tree', 'slope', 'heatmap', 'bullet'], ['web-components', 'table']),
  e('21', 'District Heating', 'utilities', 2, ['choropleth', 'cartesian', 'gauge', 'area', 'polarBar'], ['crossfilter', 'brush']),
  e('22', 'Investment Attribution', 'finance', 3, ['treemap', 'donut', 'waterfall', 'scatter', 'candlestick', 'radar'], ['sync', 'crossfilter', 'log-scale']),
  e('23', 'Sports Performance', 'sport', 2, ['parallel', 'dumbbell', 'radar', 'calendar', 'lollipop'], ['web-components', 'legend']),
  e('24', 'Visitor Economy', 'tourism', 2, ['geoFlow', 'pie', 'polarBar', 'line'], ['crossfilter', 'zoom']),
  e('25', 'Telecom Capacity', 'network', 2, ['chord', 'graph', 'heatmap', 'line'], ['crosshair', 'sync']),
  e('26', 'Food Laboratory', 'lab', 2, ['dendrogram', 'scatter', 'parallel', 'histogram'], ['brush', 'tooltip']),
  e('27', 'Election Night', 'media', 4, ['choropleth', 'geoBubble', 'bar', 'pie', 'sankey', 'slope'], ['stream', 'crossfilter', 'ssr', 'export']),
  e('28', 'Freight Procurement', 'procurement', 3, ['bubble', 'funnel', 'geoFlow', 'bullet', 'sankey'], ['export', 'crossfilter']),
  e('29', 'Embedded Widgets Kit', 'platform', 1, ['pie', 'donut', 'line', 'bar', 'gauge'], ['web-components', 'theme', 'states']),
  e('30', 'Accessibility & Theming Lab', 'accessibility', 5, [...CHART_KINDS], ['theme', 'keyboard', 'table', 'states', 'legend', 'tooltip'], 'B'),
];

export const catalogEntry = (id: string): ShowcaseEntry | undefined => CATALOG.find(s => s.id === id);

/**
 * Loads a showcase's definition on demand. The template literal is an esbuild glob import: every
 * showcases/<NN>/index.ts present at build time becomes its own lazy chunk, e.g. `import('./showcases/01/index.ts')`.
 * Resolves to null for a slot whose folder has not landed yet.
 */
export async function loadShowcase(id: string): Promise<ShowcaseDefinition | null> {
  if (!/^\d\d$/.test(id)) return null;
  try {
    const mod = (await import(`./showcases/${id}/index.ts`)) as { readonly default: ShowcaseDefinition };
    return mod.default;
  } catch {
    return null;
  }
}
