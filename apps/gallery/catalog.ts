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
    dx: "// 01-rte-eco2mix/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Consumption (GW)', data: { x: [0, 1, 2, 3], series: [{ name: 'Load', values: [52, 55, 61, 58] }] } });\nline(host, { label: 'CO2 intensity (g/kWh)', data: { x: [0, 1, 2, 3], series: [{ name: 'CO2', values: [32, 35, 41, 38] }] } });" },
  { id: '02', folder: '02-tradingview-terminal', site: 'TradingView', title: 'TradingView — Pro Market Terminal', group: 'energy', pages: 1,
    charts: ['candlestick', 'bar', 'line'], features: ['crosshair', 'zoom', 'brush', 'sync', 'annotations'],
    dx: "// 02-tradingview-terminal/index.ts: own layout + style.css\nimport { bar, candlestick } from 'axylo';\nconst host = document.getElementById('chart')!;\ncandlestick(host, { label: 'BTC-USD', x: [0, 1, 2], open: [100, 104, 101], high: [106, 107, 105], low: [98, 100, 97], close: [104, 101, 103] });\nbar(host, { label: 'Volume', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Volume', values: [1200, 980, 1430] }] });" },
  { id: '03', folder: '03-stripe-dashboard', site: 'Stripe', title: 'Stripe — Revenue & Payments Dashboard', group: 'energy', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'format', 'compact', 'legend'],
    dx: "// 03-stripe-dashboard/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Gross volume (USD)', data: { x: [0, 1, 2, 3], series: [{ name: 'Volume', values: [4200, 4800, 5100, 5600] }] } });\nbar(host, { label: 'Payments by method', categories: ['Card', 'Wallet', 'Bank'], series: [{ name: 'Payments', values: [640, 210, 95] }] });" },
  { id: '04', folder: '04-yahoo-finance', site: 'Yahoo Finance', title: 'Yahoo Finance — Equity Quote Page', group: 'energy', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'crosshair', 'zoom', 'format'],
    dx: "// 04-yahoo-finance/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'AAPL close (USD)', data: { x: [0, 1, 2, 3], series: [{ name: 'Close', values: [182, 185, 181, 188] }] } });\nbar(host, { label: 'Volume (M)', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Volume', values: [54, 61, 48] }] });" },
  { id: '05', folder: '05-coinbase-exchange', site: 'Coinbase', title: 'Coinbase — Crypto Market & Portfolio', group: 'energy', pages: 1,
    charts: ['line', 'area', 'donut', 'bar'], features: ['tooltip', 'stream', 'format', 'compact'],
    dx: "// 05-coinbase-exchange/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'BTC-USD', data: { x: [0, 1, 2, 3], series: [{ name: 'Price', values: [61200, 61850, 61500, 62300] }] } });\narea(host, { label: 'Portfolio (USD)', data: { x: [0, 1, 2, 3], series: [{ name: 'Value', values: [12400, 12650, 12500, 12900] }] } });" },
  { id: '06', folder: '06-github-insights', site: 'GitHub', title: 'GitHub — Contributions & Repo Insights', group: 'devtools', pages: 1,
    charts: ['calendar', 'area', 'bar', 'line'], features: ['tooltip', 'legend', 'table'],
    dx: "// 06-github-insights/index.ts: own layout + style.css\nimport { area, calendar } from 'axylo';\nconst host = document.getElementById('chart')!;\ncalendar(host, { label: 'Contributions', entries: [{ date: '2026-06-01', value: 4 }, { date: '2026-06-02', value: 9 }] });\narea(host, { label: 'Commits per week', data: { x: [0, 1, 2, 3], series: [{ name: 'Commits', values: [14, 22, 9, 31] }] } });" },
  { id: '07', folder: '07-grafana-apm', site: 'Grafana', title: 'Grafana — Golden Signals APM', group: 'devtools', pages: 1,
    charts: ['line', 'area', 'gauge', 'heatmap'], features: ['stream', 'sync', 'crosshair', 'zoom', 'theme'],
    dx: "// 07-grafana-apm/index.ts: own layout + style.css; live tail\nimport { line, stream, zoom } from 'axylo';\nconst host = document.getElementById('chart')!;\nconst latency = line(host, { label: 'p95 latency (ms)', data: { x: [0, 1, 2, 3], series: [{ name: 'p95', values: [212, 230, 198, 244] }] } }, { features: [zoom({ requireModifier: true }), stream({ keep: 600 })] });\nlatency.zoom.reset();" },
  { id: '08', folder: '08-vercel-analytics', site: 'Vercel', title: 'Vercel — Edge Traffic & Web Vitals', group: 'devtools', pages: 1,
    charts: ['area', 'bar', 'line'], features: ['tooltip', 'format', 'theme', 'compact'],
    dx: "// 08-vercel-analytics/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Requests per minute', data: { x: [0, 1, 2, 3], series: [{ name: 'Edge', values: [820, 910, 1040, 980] }] } });\nbar(host, { label: 'LCP by route (ms)', categories: ['/', '/docs', '/blog'], series: [{ name: 'LCP', values: [1800, 2100, 1650] }] });" },
  { id: '09', folder: '09-plausible-analytics', site: 'Plausible', title: 'Plausible — Live Web Analytics', group: 'devtools', pages: 1,
    charts: ['area', 'bar'], features: ['tooltip', 'stream', 'crossfilter', 'deep-link'],
    dx: "// 09-plausible-analytics/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Visitors', data: { x: [0, 1, 2, 3], series: [{ name: 'Visitors', values: [120, 180, 160, 210] }] } });\nbar(host, { label: 'Top sources', orientation: 'horizontal', categories: ['Google', 'Direct', 'GitHub'], series: [{ name: 'Visitors', values: [540, 320, 140] }] });" },
  { id: '10', folder: '10-sentry-performance', site: 'Sentry', title: 'Sentry — Issues & Transaction Latency', group: 'devtools', pages: 1,
    charts: ['histogram', 'line', 'bar', 'scatter'], features: ['tooltip', 'brush', 'zoom', 'table'],
    dx: "// 10-sentry-performance/index.ts: own layout + style.css\nimport { histogram, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nhistogram(host, { label: 'Transaction duration (ms)', values: [120, 135, 150, 180, 210, 240, 320] });\nline(host, { label: 'Errors per hour', data: { x: [0, 1, 2, 3], series: [{ name: 'Errors', values: [12, 8, 15, 9] }] } });" },
  { id: '11', folder: '11-owid-article', site: 'Our World in Data', title: 'Our World in Data — Interactive Research', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'slope'], features: ['tooltip', 'legend', 'table', 'export', 'deep-link'],
    dx: "// 11-owid-article/index.ts: own layout + style.css\nimport { bar, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Life expectancy (years)', data: { x: [0, 1, 2, 3], series: [{ name: 'World', values: [66.8, 68.9, 70.5, 72.8] }] } });\nbar(host, { label: 'CO2 per capita (t)', orientation: 'horizontal', categories: ['Qatar', 'USA', 'France'], series: [{ name: '2023', values: [35.6, 14.9, 4.6] }] });" },
  { id: '12', folder: '12-ft-economist', site: 'Financial Times', title: 'Financial Times — Editorial Data Story', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'dumbbell'], features: ['annotations', 'theme', 'format'],
    dx: "// 12-ft-economist/index.ts: own layout + style.css\nimport { bar, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'CPI inflation (%)', data: { x: [0, 1, 2, 3], series: [{ name: 'UK', values: [9.1, 6.7, 4.0, 2.2] }] } });\nbar(host, { label: 'GDP growth (%)', categories: ['US', 'UK', 'DE'], series: [{ name: '2025', values: [2.4, 0.9, 0.2] }] });" },
  { id: '13', folder: '13-nyt-upshot', site: 'NYT Upshot', title: 'NYT Upshot — Polling & Election Model', group: 'editorial', pages: 1,
    charts: ['line', 'area', 'histogram', 'scatter'], features: ['tooltip', 'annotations', 'theme'],
    dx: "// 13-nyt-upshot/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Polling average (%)', data: { x: [0, 1, 2, 3], series: [{ name: 'Candidate A', values: [47, 48, 46, 49] }] } });\narea(host, { label: 'Win probability (%)', data: { x: [0, 1, 2, 3], series: [{ name: 'A', values: [52, 55, 49, 58] }] } });" },
  { id: '14', folder: '14-fred-macro', site: 'FRED', title: 'FRED — Macro Inflation & Recessions', group: 'editorial', pages: 1,
    charts: ['line', 'area', 'bar'], features: ['annotations', 'zoom', 'brush', 'export', 'format'],
    dx: "// 14-fred-macro/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'CPI, year over year (%)', data: { x: [0, 1, 2, 3], series: [{ name: 'CPI', values: [2.1, 7.0, 6.5, 3.4] }] } });\narea(host, { label: 'Unemployment rate (%)', data: { x: [0, 1, 2, 3], series: [{ name: 'Rate', values: [3.6, 3.9, 3.5, 3.8] }] } });" },
  { id: '15', folder: '15-nasa-climate', site: 'NASA / IPCC', title: 'NASA / IPCC — Global Temperature & CO2', group: 'editorial', pages: 1,
    charts: ['line', 'bar', 'heatmap'], features: ['annotations', 'tooltip', 'theme'],
    dx: "// 15-nasa-climate/index.ts: own layout + style.css\nimport { bar, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Temperature anomaly (°C)', data: { x: [0, 1, 2, 3], series: [{ name: 'Global', values: [0.62, 0.85, 1.02, 1.17] }] } });\nbar(host, { label: 'CO2 by decade (ppm)', categories: ['1990s', '2000s', '2010s'], series: [{ name: 'CO2', values: [361, 379, 400] }] });" },
  { id: '16', folder: '16-apple-health', site: 'Apple Health / Strava', title: 'Apple Health / Strava — Activity & Zones', group: 'consumer', pages: 1,
    charts: ['bar', 'line', 'radar', 'donut'], features: ['tooltip', 'theme', 'compact'],
    dx: "// 16-apple-health/index.ts: own layout + style.css\nimport { bar, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nbar(host, { label: 'Steps per day', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Steps', values: [8200, 10400, 6900] }] });\nline(host, { label: 'Resting heart rate (bpm)', data: { x: [0, 1, 2, 3], series: [{ name: 'HR', values: [58, 57, 59, 56] }] } });" },
  { id: '17', folder: '17-meteo-france', site: 'Météo-France', title: 'Météo-France — Forecast & Precipitation', group: 'consumer', pages: 1,
    charts: ['cartesian', 'bar', 'line', 'polarBar'], features: ['tooltip', 'crosshair', 'format', 'theme'],
    dx: "// 17-meteo-france/index.ts: own layout + style.css\nimport { bar, cartesian } from 'axylo';\nconst host = document.getElementById('chart')!;\ncartesian(host, { label: 'Rain (mm) and temperature (°C)', layers: [{ kind: 'bar', name: 'Rain', x: [0, 1, 2], y: [62, 51, 48] }, { kind: 'line', name: 'Temp', yAxis: 'right', x: [0, 1, 2], y: [4, 6, 9] }] });\nbar(host, { label: 'Rain per day (mm)', categories: ['Mon', 'Tue', 'Wed'], series: [{ name: 'Rain', values: [4, 0, 12] }] });" },
  { id: '18', folder: '18-spotify-stats', site: 'Spotify', title: 'Spotify — Listening Stats & Audio DNA', group: 'consumer', pages: 1,
    charts: ['radar', 'bar', 'treemap', 'line'], features: ['tooltip', 'theme', 'legend'],
    dx: "// 18-spotify-stats/index.ts: own layout + style.css\nimport { bar, radar } from 'axylo';\nconst host = document.getElementById('chart')!;\nradar(host, { label: 'Audio features (%)', axes: [{ name: 'Energy', max: 100 }, { name: 'Dance', max: 100 }, { name: 'Valence', max: 100 }], series: [{ name: 'You', values: [72, 64, 51] }] });\nbar(host, { label: 'Top artists (hours)', orientation: 'horizontal', categories: ['Artist A', 'Artist B', 'Artist C'], series: [{ name: 'Hours', values: [42, 31, 19] }] });" },
  { id: '19', folder: '19-youtube-studio', site: 'YouTube Studio', title: 'YouTube Studio — Creator Analytics', group: 'consumer', pages: 1,
    charts: ['line', 'area', 'bar', 'donut'], features: ['tooltip', 'format', 'compact', 'sync'],
    dx: "// 19-youtube-studio/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Views', data: { x: [0, 1, 2, 3], series: [{ name: 'Views', values: [12000, 15400, 13900, 17800] }] } });\narea(host, { label: 'Watch time (h)', data: { x: [0, 1, 2, 3], series: [{ name: 'Hours', values: [820, 960, 910, 1100] }] } });" },
  { id: '20', folder: '20-oura-recovery', site: 'Oura / Whoop', title: 'Oura / Whoop — Sleep & HRV Recovery', group: 'consumer', pages: 1,
    charts: ['area', 'line', 'gauge', 'bar'], features: ['tooltip', 'theme', 'annotations'],
    dx: "// 20-oura-recovery/index.ts: own layout + style.css\nimport { area, line } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Sleep (h)', data: { x: [0, 1, 2, 3], series: [{ name: 'Sleep', values: [7.2, 6.8, 7.9, 7.4] }] } });\nline(host, { label: 'HRV (ms)', data: { x: [0, 1, 2, 3], series: [{ name: 'HRV', values: [48, 52, 45, 55] }] } });" },
  { id: '21', folder: '21-shopify-store', site: 'Shopify', title: 'Shopify — Live Store & Checkout Funnel', group: 'commerce', pages: 1,
    charts: ['funnel', 'line', 'bar'], features: ['tooltip', 'stream', 'format'],
    dx: "// 21-shopify-store/index.ts: own layout + style.css\nimport { funnel, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nfunnel(host, { label: 'Checkout funnel', stages: [{ name: 'Sessions', value: 8420 }, { name: 'Cart', value: 1610 }, { name: 'Paid', value: 512 }] });\nline(host, { label: 'Orders per hour', data: { x: [0, 1, 2, 3], series: [{ name: 'Orders', values: [42, 51, 38, 60] }] } });" },
  { id: '22', folder: '22-airbnb-pricing', site: 'Airbnb', title: 'Airbnb — Market Pricing & Occupancy', group: 'commerce', pages: 1,
    charts: ['histogram', 'calendar', 'line', 'bar'], features: ['tooltip', 'brush', 'format', 'theme'],
    dx: "// 22-airbnb-pricing/index.ts: own layout + style.css\nimport { calendar, histogram } from 'axylo';\nconst host = document.getElementById('chart')!;\nhistogram(host, { label: 'Nightly price (USD)', values: [120, 135, 150, 180, 210, 240, 320] });\ncalendar(host, { label: 'Occupancy (%)', entries: [{ date: '2026-06-01', value: 4 }, { date: '2026-06-02', value: 9 }] });" },
  { id: '23', folder: '23-zillow-housing', site: 'Zillow', title: 'Zillow — Home Value & Metro Trends', group: 'commerce', pages: 1,
    charts: ['line', 'bar'], features: ['tooltip', 'zoom', 'crossfilter', 'format'],
    dx: "// 23-zillow-housing/index.ts: own layout + style.css\nimport { bar, line } from 'axylo';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Home value index (USD k)', data: { x: [0, 1, 2, 3], series: [{ name: 'Metro', values: [352, 361, 368, 374] }] } });\nbar(host, { label: 'Median price by metro (USD k)', orientation: 'horizontal', categories: ['San Jose', 'Boston', 'Austin'], series: [{ name: 'Median', values: [1450, 760, 540] }] });" },
  { id: '24', folder: '24-linear-insights', site: 'Linear', title: 'Linear — Cycle Velocity & Burn-up', group: 'commerce', pages: 1,
    charts: ['area', 'bar', 'line', 'scatter'], features: ['tooltip', 'theme', 'annotations'],
    dx: "// 24-linear-insights/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Scope (points)', data: { x: [0, 1, 2, 3], series: [{ name: 'Scope', values: [40, 44, 46, 48] }] } });\nbar(host, { label: 'Velocity per cycle', categories: ['C1', 'C2', 'C3'], series: [{ name: 'Points', values: [32, 38, 35] }] });" },
  { id: '25', folder: '25-mixpanel-retention', site: 'Mixpanel', title: 'Mixpanel — Funnel & Cohort Retention', group: 'commerce', pages: 1,
    charts: ['funnel', 'heatmap', 'line', 'sankey'], features: ['tooltip', 'crossfilter', 'table', 'deep-link'],
    dx: "// 25-mixpanel-retention/index.ts: own layout + style.css\nimport { funnel, heatmap } from 'axylo';\nconst host = document.getElementById('chart')!;\nfunnel(host, { label: 'Checkout funnel', stages: [{ name: 'Sessions', value: 8420 }, { name: 'Cart', value: 1610 }, { name: 'Paid', value: 512 }] });\nheatmap(host, { label: 'Retention by cohort (%)', values: [100, 42, 31, 100, 45, 33], rows: 2, cols: 3 });" },
  { id: '26', folder: '26-flightradar-ops', site: 'Flightradar24', title: 'Flightradar24 — Air Traffic Operations', group: 'public', pages: 1,
    charts: ['sankey', 'line', 'bar', 'gauge'], features: ['stream', 'tooltip', 'theme', 'compact'],
    dx: "// 26-flightradar-ops/index.ts: own layout + style.css\nimport { line, sankey } from 'axylo';\nconst host = document.getElementById('chart')!;\nsankey(host, { label: 'Passengers by route', links: [{ source: 'CDG', target: 'JFK', value: 420 }, { source: 'CDG', target: 'LHR', value: 180 }] });\nline(host, { label: 'Flights airborne', data: { x: [0, 1, 2, 3], series: [{ name: 'Flights', values: [9800, 11200, 12400, 11800] }] } });" },
  { id: '27', folder: '27-worldbank-trade', site: 'World Bank', title: 'World Bank — Global Trade & GDP Flows', group: 'public', pages: 1,
    charts: ['chord', 'sankey', 'bar', 'bubble'], features: ['tooltip', 'legend', 'export', 'table'],
    dx: "// 27-worldbank-trade/index.ts: own layout + style.css\nimport { chord, sankey } from 'axylo';\nconst host = document.getElementById('chart')!;\nchord(host, { label: 'Trade (USD B)', labels: ['EU', 'US', 'CN'], matrix: [[0, 42, 18], [38, 0, 22], [20, 26, 0]] });\nsankey(host, { label: 'Exports (USD B)', links: [{ source: 'CDG', target: 'JFK', value: 420 }, { source: 'CDG', target: 'LHR', value: 180 }] });" },
  { id: '28', folder: '28-f1-telemetry', site: 'Formula 1', title: 'Formula 1 — Lap Telemetry & Sector Deltas', group: 'public', pages: 1,
    charts: ['line', 'bar', 'lollipop', 'parallel'], features: ['sync', 'crosshair', 'zoom', 'theme'],
    dx: "// 28-f1-telemetry/index.ts: own layout + style.css; synced zoom\nimport { line, parallel, zoom } from 'axylo';\nconst host = document.getElementById('chart')!;\nconst speed = line(host, { label: 'Speed (km/h)', data: { x: [0, 1, 2, 3], series: [{ name: 'VER', values: [298, 312, 187, 255] }] } }, { features: [zoom({ requireModifier: true })] });\nspeed.zoom.reset();\nparallel(host, { label: 'Car setup', names: ['VER', 'HAM'], dimensions: [{ label: 'Wing', values: [3, 5] }, { label: 'Ride height', values: [28, 31], format: v => `${v} mm` }] });" },
  { id: '29', folder: '29-city-budget-ssr', site: 'Open City Budget', title: 'Open City Budget — SSR & Web Components', group: 'public', pages: 1,
    charts: ['sunburst', 'waterfall', 'bar', 'icicle'], features: ['ssr', 'web-components', 'export', 'table'],
    dx: "// 29-city-budget-ssr/index.ts: own layout + style.css\nimport { sunburst, waterfall } from 'axylo';\nconst host = document.getElementById('chart')!;\nsunburst(host, { label: 'City budget (USD M)', data: { id: 'city', label: 'City', children: [{ id: 'schools', label: 'Schools', value: 420 }, { id: 'parks', label: 'Parks', value: 90 }] } });\nwaterfall(host, { label: 'Budget bridge (USD M)', steps: [{ label: 'FY25', value: 120 }, { label: 'Cuts', value: -14 }, { label: 'FY26', kind: 'total' }] });" },
  { id: '30', folder: '30-steamdb-charts', site: 'SteamDB', title: 'SteamDB — Concurrent Players & Sentiment', group: 'public', pages: 1,
    charts: ['area', 'bar', 'line', 'histogram'], features: ['tooltip', 'zoom', 'brush', 'stream'],
    dx: "// 30-steamdb-charts/index.ts: own layout + style.css\nimport { area, bar } from 'axylo';\nconst host = document.getElementById('chart')!;\narea(host, { label: 'Concurrent players', data: { x: [0, 1, 2, 3], series: [{ name: 'Players', values: [412000, 455000, 498000, 470000] }] } });\nbar(host, { label: 'Reviews', categories: ['Positive', 'Mixed', 'Negative'], series: [{ name: 'Reviews', values: [8400, 1200, 900] }] });" },  { id: '31', folder: '31-chart-lab', site: 'Axylo Chart Lab', title: 'Axylo Chart Lab — Every Chart Family & Live Animation', group: 'lab', pages: 1,
    charts: ['line', 'area', 'cartesian', 'candlestick', 'slope', 'bar', 'histogram', 'waterfall', 'lollipop', 'dumbbell', 'calendar', 'heatmap',
      'scatter', 'bubble', 'donut', 'pie', 'radar', 'polarBar', 'gauge', 'bullet', 'funnel', 'treemap', 'sunburst', 'tree', 'dendrogram', 'icicle',
      'sankey', 'chord', 'graph', 'parallel'],
    features: ['tooltip', 'animate'],
    dx: "// 31-chart-lab/index.ts: every family, curated variants\nimport { line } from 'axylo';\nimport { animate } from 'axylo/features/animate';\nimport { tooltip } from 'axylo/features/tooltip';\nconst host = document.getElementById('chart')!;\nline(host, { label: 'Monthly signups', data: { x: [0, 1, 2, 3], series: [{ name: 'Signups', values: [120, 180, 160, 210] }] } }, { features: [tooltip(), animate({ duration: 420, stagger: true })] });" },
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
