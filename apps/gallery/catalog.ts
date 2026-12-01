// The catalog of the 30 full-bleed real-world site recreations, grouped by domain, plus the 31st: the chart lab. Each showcase's code and its own
// style.css live in showcases/<folder>/; index.ts is found by the glob import below. The inventory test checks every
// built showcase against its row.
import type { ShowcaseDefinition } from './shell/kit.ts';

export const CHART_KINDS = [
  'line', 'area', 'cartesian', 'candlestick', 'slope',
  'bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap',
  'scatter', 'bubble',
  'donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel',
  'treemap', 'sunburst', 'tree', 'dendrogram', 'icicle',
  'sankey', 'chord', 'graph', 'parallel',
] as const;
export type ChartKind = (typeof CHART_KINDS)[number];

export const FEATURES = [
  'tooltip', 'crosshair', 'zoom', 'brush', 'legend', 'annotations', 'sync', 'stream', 'export', 'crossfilter',
  'ssr', 'web-components', 'table', 'theme', 'format', 'compact', 'deep-link', 'animate',
] as const;
export type Feature = (typeof FEATURES)[number];

export const GROUPS = [
  { id: 'energy', label: 'Energy & Finance' },
  { id: 'devtools', label: 'DevTools & Observability' },
  { id: 'editorial', label: 'Editorial & Research' },
  { id: 'consumer', label: 'Consumer & Health' },
  { id: 'commerce', label: 'Commerce & SaaS' },
  { id: 'public', label: 'Public Data & Telemetry' },
  { id: 'lab', label: 'Chart Lab' },
] as const;
export type Group = (typeof GROUPS)[number]['id'];

export interface ShowcaseEntry {
  /** Two-digit id; the route key. */
  readonly id: string;
  /** Folder under showcases/, `<id>-<slug>`. */
  readonly folder: string;
  /** The real-world site the recreation is inspired by. */
  readonly site: string;
  readonly title: string;
  readonly group: Group;
  readonly pages: number;
  readonly charts: readonly ChartKind[];
  readonly features: readonly Feature[];
  /** The concise call pattern shown in the "Inspect DX" popover. */
  readonly dx: string;
}

export const CATALOG: readonly ShowcaseEntry[] = [
  { id: '01', folder: '01-rte-eco2mix', site: 'RTE éCO2mix', title: 'RTE éCO2mix — France Electricity Grid', group: 'energy', pages: 1,
    charts: ['area', 'line', 'donut', 'bar'], features: ['tooltip', 'crosshair', 'sync', 'zoom', 'legend'],
    dx: '// 01-rte-eco2mix/index.ts: own layout + style.css\narea(host, { label, data });\nline(host, { label, data });' },
  { id: '02', folder: '02-tradingview-terminal', site: 'TradingView', title: 'TradingView — Pro Market Terminal', group: 'energy', pages: 1,
    charts: ['candlestick', 'bar', 'line'], features: ['crosshair', 'zoom', 'brush', 'sync', 'annotations'],
    dx: '// 02-tradingview-terminal/index.ts: own layout + style.css\ncandlestick(host, { label, data });\nbar(host, { label, data });' },
  { id: '03', folder: '03-stripe-dashboard', site: 'Stripe', title: 'Stripe — Revenue & Payments Dashboard', group: 'energy', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'format', 'compact', 'legend'],
    dx: '// 03-stripe-dashboard/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },
  { id: '04', folder: '04-yahoo-finance', site: 'Yahoo Finance', title: 'Yahoo Finance — Equity Quote Page', group: 'energy', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'crosshair', 'zoom', 'format'],
    dx: '// 04-yahoo-finance/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },
  { id: '05', folder: '05-coinbase-exchange', site: 'Coinbase', title: 'Coinbase — Crypto Market & Portfolio', group: 'energy', pages: 1,
    charts: ['line', 'area', 'donut', 'bar'], features: ['tooltip', 'stream', 'format', 'compact'],
    dx: '// 05-coinbase-exchange/index.ts: own layout + style.css\nline(host, { label, data });\narea(host, { label, data });' },
  { id: '06', folder: '06-github-insights', site: 'GitHub', title: 'GitHub — Contributions & Repo Insights', group: 'devtools', pages: 1,
    charts: ['calendar', 'area', 'bar', 'line'], features: ['tooltip', 'legend', 'table'],
    dx: '// 06-github-insights/index.ts: own layout + style.css\ncalendar(host, { label, data });\narea(host, { label, data });' },
  { id: '07', folder: '07-grafana-apm', site: 'Grafana', title: 'Grafana — Golden Signals APM', group: 'devtools', pages: 1,
    charts: ['line', 'area', 'gauge', 'heatmap'], features: ['stream', 'sync', 'crosshair', 'zoom', 'theme'],
    dx: '// 07-grafana-apm/index.ts: own layout + style.css\nline(host, { label, data });\narea(host, { label, data });' },
  { id: '08', folder: '08-vercel-analytics', site: 'Vercel', title: 'Vercel — Edge Traffic & Web Vitals', group: 'devtools', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'format', 'theme', 'compact'],
    dx: '// 08-vercel-analytics/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },
  { id: '09', folder: '09-plausible-analytics', site: 'Plausible', title: 'Plausible — Live Web Analytics', group: 'devtools', pages: 1,
    charts: ['area', 'bar'], features: ['tooltip', 'stream', 'crossfilter', 'deep-link'],
    dx: '// 09-plausible-analytics/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },
  { id: '10', folder: '10-sentry-performance', site: 'Sentry', title: 'Sentry — Issues & Transaction Latency', group: 'devtools', pages: 1,
    charts: ['histogram', 'line', 'bar', 'scatter'], features: ['tooltip', 'brush', 'zoom', 'table'],
    dx: '// 10-sentry-performance/index.ts: own layout + style.css\nhistogram(host, { label, data });\nline(host, { label, data });' },
  { id: '11', folder: '11-owid-article', site: 'Our World in Data', title: 'Our World in Data — Interactive Research', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'slope'], features: ['tooltip', 'legend', 'table', 'export', 'deep-link'],
    dx: '// 11-owid-article/index.ts: own layout + style.css\nline(host, { label, data });\nbar(host, { label, orientation: \'horizontal\', categories, series });' },
  { id: '12', folder: '12-ft-economist', site: 'Financial Times', title: 'Financial Times — Editorial Data Story', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'dumbbell'], features: ['annotations', 'theme', 'format'],
    dx: '// 12-ft-economist/index.ts: own layout + style.css\nline(host, { label, data });\nbar(host, { label, data });' },
  { id: '13', folder: '13-nyt-upshot', site: 'NYT Upshot', title: 'NYT Upshot — Polling & Election Model', group: 'editorial', pages: 1,
    charts: ['line', 'area', 'histogram', 'scatter'], features: ['tooltip', 'annotations', 'theme'],
    dx: '// 13-nyt-upshot/index.ts: own layout + style.css\nline(host, { label, data });\narea(host, { label, data });' },
  { id: '14', folder: '14-fred-macro', site: 'FRED', title: 'FRED — Macro Inflation & Recessions', group: 'editorial', pages: 1,
    charts: ['line', 'area', 'bar'], features: ['annotations', 'zoom', 'brush', 'export', 'format'],
    dx: '// 14-fred-macro/index.ts: own layout + style.css\nline(host, { label, data });\narea(host, { label, data });' },
  { id: '15', folder: '15-nasa-climate', site: 'NASA / IPCC', title: 'NASA / IPCC — Global Temperature & CO2', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'heatmap'], features: ['annotations', 'tooltip', 'theme'],
    dx: '// 15-nasa-climate/index.ts: own layout + style.css\nline(host, { label, data });\nbar(host, { label, data });' },
  { id: '16', folder: '16-apple-health', site: 'Apple Health / Strava', title: 'Apple Health / Strava — Activity & Zones', group: 'consumer', pages: 1,
    charts: ['bar', 'line', 'radar', 'donut'], features: ['tooltip', 'theme', 'compact'],
    dx: '// 16-apple-health/index.ts: own layout + style.css\nbar(host, { label, data });\nline(host, { label, data });' },
  { id: '17', folder: '17-meteo-france', site: 'Météo-France', title: 'Météo-France — Forecast & Precipitation', group: 'consumer', pages: 1,
    charts: ['cartesian', 'bar', 'line', 'polarBar'], features: ['tooltip', 'crosshair', 'format', 'theme'],
    dx: '// 17-meteo-france/index.ts: own layout + style.css\ncartesian(host, { label, data });\nbar(host, { label, data });' },
  { id: '18', folder: '18-spotify-stats', site: 'Spotify', title: 'Spotify — Listening Stats & Audio DNA', group: 'consumer', pages: 1,
    charts: ['radar', 'bar', 'treemap', 'line'], features: ['tooltip', 'theme', 'legend'],
    dx: '// 18-spotify-stats/index.ts: own layout + style.css\nradar(host, { label, data });\nbar(host, { label, data });' },
  { id: '19', folder: '19-youtube-studio', site: 'YouTube Studio', title: 'YouTube Studio — Creator Analytics', group: 'consumer', pages: 1,
    charts: ['line', 'area', 'bar', 'donut'], features: ['tooltip', 'format', 'compact', 'sync'],
    dx: '// 19-youtube-studio/index.ts: own layout + style.css\nline(host, { label, data });\narea(host, { label, data });' },
  { id: '20', folder: '20-oura-recovery', site: 'Oura / Whoop', title: 'Oura / Whoop — Sleep & HRV Recovery', group: 'consumer', pages: 1,
    charts: ['area', 'line', 'gauge', 'bar'], features: ['tooltip', 'theme', 'annotations'],
    dx: '// 20-oura-recovery/index.ts: own layout + style.css\narea(host, { label, data });\nline(host, { label, data });' },
  { id: '21', folder: '21-shopify-store', site: 'Shopify', title: 'Shopify — Live Store & Checkout Funnel', group: 'commerce', pages: 1,
    charts: ['funnel', 'line', 'bar'], features: ['tooltip', 'stream', 'format'],
    dx: '// 21-shopify-store/index.ts: own layout + style.css\nfunnel(host, { label, data });\nline(host, { label, data });' },
  { id: '22', folder: '22-airbnb-pricing', site: 'Airbnb', title: 'Airbnb — Market Pricing & Occupancy', group: 'commerce', pages: 1,
    charts: ['histogram', 'calendar', 'line', 'bar'], features: ['tooltip', 'brush', 'format', 'theme'],
    dx: '// 22-airbnb-pricing/index.ts: own layout + style.css\nhistogram(host, { label, data });\ncalendar(host, { label, data });' },
  { id: '23', folder: '23-zillow-housing', site: 'Zillow', title: 'Zillow — Home Value & Metro Trends', group: 'commerce', pages: 1,
    charts: ['line', 'bar'], features: ['tooltip', 'zoom', 'crossfilter', 'format'],
    dx: '// 23-zillow-housing/index.ts: own layout + style.css\nline(host, { label, data });\nbar(host, { label, orientation: \'horizontal\', categories, series });' },
  { id: '24', folder: '24-linear-insights', site: 'Linear', title: 'Linear — Cycle Velocity & Burn-up', group: 'commerce', pages: 1,
    charts: ['area', 'bar', 'line', 'scatter'], features: ['tooltip', 'theme', 'annotations'],
    dx: '// 24-linear-insights/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },
  { id: '25', folder: '25-mixpanel-retention', site: 'Mixpanel', title: 'Mixpanel — Funnel & Cohort Retention', group: 'commerce', pages: 1,
    charts: ['funnel', 'heatmap', 'line', 'sankey'], features: ['tooltip', 'crossfilter', 'table', 'deep-link'],
    dx: '// 25-mixpanel-retention/index.ts: own layout + style.css\nfunnel(host, { label, data });\nheatmap(host, { label, data });' },
  { id: '26', folder: '26-flightradar-ops', site: 'Flightradar24', title: 'Flightradar24 — Air Traffic Operations', group: 'public', pages: 1,
    charts: ['sankey', 'line', 'bar', 'gauge'], features: ['stream', 'tooltip', 'theme', 'compact'],
    dx: '// 26-flightradar-ops/index.ts: own layout + style.css\nsankey(host, { label, nodes, links });\nline(host, { label, data });' },
  { id: '27', folder: '27-worldbank-trade', site: 'World Bank', title: 'World Bank — Global Trade & GDP Flows', group: 'public', pages: 1,
    charts: ['chord', 'sankey', 'bar', 'bubble'], features: ['tooltip', 'legend', 'export', 'table'],
    dx: '// 27-worldbank-trade/index.ts: own layout + style.css\nchord(host, { label, data });\nsankey(host, { label, data });' },
  { id: '28', folder: '28-f1-telemetry', site: 'Formula 1', title: 'Formula 1 — Lap Telemetry & Sector Deltas', group: 'public', pages: 1,
    charts: ['line', 'bar', 'lollipop', 'parallel'], features: ['sync', 'crosshair', 'zoom', 'theme'],
    dx: '// 28-f1-telemetry/index.ts: own layout + style.css\nline(host, { label, data });\nbar(host, { label, data });' },
  { id: '29', folder: '29-city-budget-ssr', site: 'Open City Budget', title: 'Open City Budget — SSR & Web Components', group: 'public', pages: 1,
    charts: ['sunburst', 'waterfall', 'bar', 'icicle'], features: ['ssr', 'web-components', 'export', 'table'],
    dx: '// 29-city-budget-ssr/index.ts: own layout + style.css\nsunburst(host, { label, data });\nwaterfall(host, { label, data });' },
  { id: '30', folder: '30-steamdb-charts', site: 'SteamDB', title: 'SteamDB — Concurrent Players & Sentiment', group: 'public', pages: 1,
    charts: ['area', 'bar', 'line', 'histogram'], features: ['tooltip', 'zoom', 'brush', 'stream'],
    dx: '// 30-steamdb-charts/index.ts: own layout + style.css\narea(host, { label, data });\nbar(host, { label, data });' },  { id: '31', folder: '31-chart-lab', site: 'Axylo Chart Lab', title: 'Axylo Chart Lab — Every Chart Family & Live Animation', group: 'lab', pages: 1,
    charts: ['line', 'area', 'cartesian', 'candlestick', 'slope', 'bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap',
      'scatter', 'bubble', 'donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel', 'treemap', 'sunburst', 'tree', 'dendrogram', 'icicle',
      'sankey', 'chord', 'graph', 'parallel'],
    features: ['tooltip', 'animate'],
    dx: '// 31-chart-lab/index.ts: every family, curated variants\nline(host, { label, data }, { features: [tooltip(), animate({ duration: 420, stagger: true })] });' },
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
