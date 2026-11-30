// The catalog of the 14 showcases, grouped by how much Axylo configuration each one uses: Default (the two-argument
// call), Small tweak (formats, tokens, legend, annotations), Medium (sync, zoom, brush, stream, tables) and Full custom
// (brand themes, geo, SSR, web components, export). Each showcase's code lives in showcases/<folder>/index.ts and is
// found by the glob import below. The inventory test checks every built showcase against its row.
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

export const FEATURES = [
  'tooltip', 'crosshair', 'zoom', 'brush', 'legend', 'annotations', 'sync', 'stream', 'export', 'crossfilter',
  'ssr', 'web-components', 'table', 'theme', 'format', 'compact', 'deep-link',
] as const;
export type Feature = (typeof FEATURES)[number];

export const TIERS = [
  { id: 'default', label: 'Default', blurb: 'The two-argument call: host and data, nothing else.' },
  { id: 'tweak', label: 'Small tweak', blurb: 'Number formats, colour tokens, a legend or a target line.' },
  { id: 'medium', label: 'Medium', blurb: 'Linked charts: sync, zoom, brush, live streams and tables.' },
  { id: 'custom', label: 'Full custom', blurb: 'Brand themes, maps, server rendering, widgets and export.' },
] as const;
export type Tier = (typeof TIERS)[number]['id'];

/** Page layouts the shell maps to classes in style.css. */
export type Layout = 'dashboard' | 'editorial' | 'hero-split' | 'report';

export interface ShowcaseEntry {
  /** Two-digit id; the route key. */
  readonly id: string;
  /** Folder under showcases/, `<id>-<slug>`. */
  readonly folder: string;
  readonly title: string;
  readonly domain: string;
  readonly tier: Tier;
  readonly layout: Layout;
  readonly pages: number;
  readonly charts: readonly ChartKind[];
  readonly features: readonly Feature[];
  /** The concise call pattern shown in the "How it's configured" panel. */
  readonly dx: string;
}

export const CATALOG: readonly ShowcaseEntry[] = [
  {
    id: '01', folder: '01-saas-overview', title: 'SaaS Revenue & Growth', domain: 'SaaS', tier: 'default', layout: 'dashboard', pages: 2,
    charts: ['line', 'bar', 'area', 'donut'], features: ['tooltip'],
    dx: "line(host, { label: 'MRR', data: { x: months, series: [{ name: 'MRR', values }] } });\nbar(host, { label: 'Signups', categories, series });",
  },
  {
    id: '02', folder: '02-personal-finance', title: 'Personal Spending & Savings', domain: 'consumer finance', tier: 'default', layout: 'hero-split', pages: 2,
    charts: ['bar', 'line', 'donut'], features: ['tooltip'],
    dx: "bar(host, { label: 'Income vs spending', categories: months, series: [income, spending] });\ndonut(host, { label: 'Where it went', data: [{ label: 'Rent', value: 1450 }, …] });",
  },
  {
    id: '03', folder: '03-web-traffic', title: 'Product Traffic & Engagement', domain: 'web analytics', tier: 'default', layout: 'dashboard', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip'],
    dx: "area(host, { label: 'Daily sessions', data });\nbar(host, { label: 'Top channels', categories, series });\nline(host, { label: 'Bounce rate', data });",
  },
  {
    id: '04', folder: '04-quarterly-report', title: 'Quarterly Board Report', domain: 'corporate finance', tier: 'tweak', layout: 'report', pages: 2,
    charts: ['line', 'bar', 'waterfall'], features: ['tooltip', 'format', 'legend', 'annotations'],
    dx: "line(host, { label, data, yFormat: v => `$${v}M` }, {\n  features: [tooltip(), legend(), annotations({ items: [{ kind: 'line', axis: 'y', value: 48, label: 'FY target' }] })],\n});",
  },
  {
    id: '05', folder: '05-climate-weather', title: 'City Weather & Seasonal Normals', domain: 'climate', tier: 'tweak', layout: 'hero-split', pages: 2,
    charts: ['cartesian', 'area', 'bar', 'lollipop'], features: ['tooltip', 'format', 'theme', 'annotations'],
    dx: "// .g-palette-weather sets --axylo-series-1/2 on the card\ncartesian(host, { label, layers: [{ kind: 'bar', … }, { kind: 'line', … }], yAxis: { format: v => `${v} °C` } });",
  },
  {
    id: '06', folder: '06-conversion-funnel', title: 'E-Commerce Checkout Funnel', domain: 'e-commerce', tier: 'tweak', layout: 'dashboard', pages: 1,
    charts: ['funnel', 'bar', 'line'], features: ['tooltip', 'format', 'annotations'],
    dx: "funnel(host, { label: 'Checkout', stages });\nline(host, { label, data, yFormat: v => `${v}%` }, { features: [tooltip(), annotations({ items: [target] })] });",
  },
  {
    id: '07', folder: '07-live-telemetry', title: 'Live API & Infrastructure Telemetry', domain: 'operations', tier: 'medium', layout: 'dashboard', pages: 2,
    charts: ['line', 'gauge', 'area', 'bar'], features: ['tooltip', 'stream', 'compact', 'sync', 'zoom', 'crosshair'],
    dx: "const live = line(host, opts, { features: [tooltip(), crosshair(), stream({ keep: 120 })] });\nlive.stream.append(t, p50, p99);\nconst sync = createSyncGroup(); sync.add(latency); sync.add(errors);",
  },
  {
    id: '08', folder: '08-cohort-retention', title: 'Customer Retention & Usage', domain: 'product analytics', tier: 'medium', layout: 'hero-split', pages: 2,
    charts: ['heatmap', 'line', 'bar', 'slope'], features: ['tooltip', 'crossfilter', 'table', 'deep-link', 'legend'],
    dx: "filterBar(ctx, 'segment', 'Segment', choices);   // shared, kept in the URL\nchart.openTable();                                // accessible data table",
  },
  {
    id: '09', folder: '09-trading-desk', title: 'Equity Price & Volume Desk', domain: 'markets', tier: 'medium', layout: 'report', pages: 2,
    charts: ['candlestick', 'bar', 'line', 'histogram'], features: ['tooltip', 'brush', 'sync', 'zoom', 'crosshair'],
    dx: "candlestick(host, ohlc, { features: [tooltip(), crosshair(), zoom()] });\nbar(host, volume, { features: [brush({ mode: 'select', onChange })] });\nsync.add(price); sync.add(volume);",
  },
  {
    id: '10', folder: '10-editorial-story', title: 'Editorial Data Story', domain: 'journalism', tier: 'custom', layout: 'editorial', pages: 1,
    charts: ['line', 'area', 'bar'], features: ['tooltip', 'theme', 'annotations', 'format'],
    dx: "// .g-paper scopes serif type and --axylo-series-* ink colours\nline(host, { label, data, yFormat }, { features: [tooltip(), annotations({ items: [{ kind: 'band', axis: 'x', … }] })] });",
  },
  {
    id: '11', folder: '11-regional-sales', title: 'Regional Sales & Supply Map', domain: 'retail', tier: 'custom', layout: 'hero-split', pages: 2,
    charts: ['choropleth', 'bar', 'line', 'geoBubble', 'geoFlow'], features: ['tooltip', 'crossfilter', 'theme', 'export', 'deep-link'],
    dx: "choropleth(host, { label, topology, topologyOptions, values });\nmap.on('select', … ctx.setFilter('region', id));\nexportBar('sales', { svg: () => exportSvg(map), csv: () => toCsv(map), png: () => exportPng(map) });",
  },
  {
    id: '12', folder: '12-ssr-web-components', title: 'SSR Hydration & Embedded Widgets', domain: 'platform', tier: 'custom', layout: 'dashboard', pages: 2,
    charts: ['line', 'bar'], features: ['ssr', 'web-components', 'compact', 'export', 'theme'],
    dx: "const { svg } = renderToString(lineDriver, options, { width: 640, height: 280 });\n// …later: line(host, options) replaces the static SVG\nconst w = document.createElement('axylo-chart'); w.driver = barDriver; w.options = opts;",
  },
  {
    id: '13', folder: '13-custom-analytics-app', title: 'Branded Analytics Suite', domain: 'B2B analytics', tier: 'custom', layout: 'dashboard', pages: 2,
    charts: ['line', 'area', 'bar', 'scatter'], features: ['tooltip', 'theme', 'sync', 'crossfilter', 'legend', 'zoom', 'export', 'format'],
    dx: "// .g-brand-indigo sets the brand tokens\nline(host, { label, data, yFormat: money }, { features: [tooltip(), legend(), zoom(), crosshair()] });\nsync.add(…); exportBar('pipeline', exporters(chart));",
  },
  {
    id: '14', folder: '14-specialized-reference', title: 'Analytical & Specialized Charts', domain: 'reference', tier: 'custom', layout: 'dashboard', pages: 2,
    charts: ['treemap', 'icicle', 'sunburst', 'sankey', 'chord', 'radar', 'polarBar', 'bullet', 'scatter', 'bubble', 'graph', 'parallel'], features: ['tooltip', 'table'],
    dx: "treemap(host, { label, data: hierarchy });\nsankey(host, { label, links });\nradar(host, { label, axes, series });",
  },
];

export const catalogEntry = (id: string): ShowcaseEntry | undefined => CATALOG.find(s => s.id === id);

/**
 * Loads a showcase's definition on demand. The template literal is an esbuild glob import: every
 * showcases/<folder>/index.ts present at build time becomes its own lazy chunk.
 */
export async function loadShowcase(entry: ShowcaseEntry): Promise<ShowcaseDefinition | null> {
  if (!/^\d\d-[a-z0-9-]+$/.test(entry.folder)) return null;
  try {
    const mod = (await import(`./showcases/${entry.folder}/index.ts`)) as { readonly default: ShowcaseDefinition };
    return mod.default;
  } catch {
    return null;
  }
}
