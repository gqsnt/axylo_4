// 31-chart-lab: one place to step through every Axylo chart family, two or three curated variants each, with the
// opt-in animate() entrance under live control. Every remount (family switch, option change, replay) runs the
// previous disposer first, so no chart, feature or listener outlives the view it was mounted for.
import './style.css';
import { area } from 'axylo/charts/area';
import { bar } from 'axylo/charts/bar';
import { bubble } from 'axylo/charts/bubble';
import { bullet } from 'axylo/charts/bullet';
import { calendar } from 'axylo/charts/calendar';
import { candlestick } from 'axylo/charts/candlestick';
import { cartesian } from 'axylo/charts/cartesian';
import { chord } from 'axylo/charts/chord';
import { donut } from 'axylo/charts/donut';
import { dumbbell } from 'axylo/charts/dumbbell';
import { funnel } from 'axylo/charts/funnel';
import { gauge } from 'axylo/charts/gauge';
import { graph } from 'axylo/charts/graph';
import { heatmap } from 'axylo/charts/heatmap';
import { histogram } from 'axylo/charts/histogram';
import { line } from 'axylo/charts/line';
import { lollipop } from 'axylo/charts/lollipop';
import { parallel } from 'axylo/charts/parallel';
import { pie } from 'axylo/charts/pie';
import { polarBar } from 'axylo/charts/polar-bar';
import { radar } from 'axylo/charts/radar';
import { sankey } from 'axylo/charts/sankey';
import { scatter } from 'axylo/charts/scatter';
import { slope } from 'axylo/charts/slope';
import { sunburst } from 'axylo/charts/sunburst';
import { dendrogram, icicle, tree } from 'axylo/charts/tree';
import { treemap } from 'axylo/charts/treemap';
import { waterfall } from 'axylo/charts/waterfall';
import { animate } from 'axylo/features/animate';
import { tooltip } from 'axylo/features/tooltip';
import { dailyActivity, normalSample, priceCandles } from '../../data/datasets.ts';
import { rng } from '../../data/rng.ts';
import { disposer, el, MONTHS, monthLabel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

interface LabSettings { readonly animate: boolean; readonly duration: number; readonly stagger: boolean }

// One stable tuple type for every chart: with Animate off the feature is still passed with duration 0, which the
// feature documents as "off", so the call sites never branch on a union of feature lists.
const features = (s: LabSettings) => [tooltip(), animate({ duration: s.animate ? s.duration : 0, stagger: s.stagger })] as const;
type Features = ReturnType<typeof features>;

interface Variant {
  readonly title: string;
  readonly note: string;
  readonly code: string;
  readonly mount: (host: HTMLElement, f: Features) => { destroy(): void };
}
interface Family { readonly id: string; readonly name: string; readonly group: string; readonly variants: readonly Variant[] }

const round1 = (v: number) => Math.round(v * 10) / 10;
const int = (v: number) => `${Math.round(v)}`;
const pct = (v: number) => `${Math.round(v)}%`;
const DAYS30 = Float64Array.from({ length: 30 }, (_, i) => i + 1);
const dayLabel = (v: number) => `Day ${Math.round(v)}`;
const MONTH_X = Float64Array.from({ length: 12 }, (_, i) => i + 1);

// Deterministic sample columns, rounded so every reading is short and exact.
const wave = (n: number, base: number, amp: number, period: number, phase = 0, seed = 1) => {
  const next = rng(seed);
  return Float64Array.from({ length: n }, (_, i) => round1(base + amp * Math.sin((2 * Math.PI * (i + phase)) / period) + (next() - 0.5) * amp * 0.4));
};
const gapped = (() => { const v = wave(30, 62, 14, 12, 0, 3); v[11] = Number.NaN; v[12] = Number.NaN; return v; })();
const candles = priceCandles(40, 23, 62);
const sample = (() => { const s = normalSample(900, 240, 48, 41); return Float64Array.from(s, v => Math.round(v)); })();
const activity = dailyActivity(182, 40, 31);
const cloud = (n: number, seed: number, cx: number, cy: number, spread: number) => {
  const next = rng(seed);
  const x = new Float64Array(n), y = new Float64Array(n);
  for (let i = 0; i < n; i++) { x[i] = round1(cx + (next() - 0.5) * spread); y[i] = round1(cy + (next() - 0.5) * spread * 0.8 + (x[i]! - cx) * 0.4); }
  return { x, y };
};
const a1 = cloud(40, 5, 30, 40, 30), a2 = cloud(40, 6, 60, 55, 30), dense = cloud(600, 7, 50, 50, 80);
const heatValues = (() => { const out: number[] = []; for (let d = 0; d < 7; d++) for (let h = 0; h < 24; h++) out.push(Math.round(20 + 60 * Math.max(0, Math.sin(((h - 6) / 24) * 2 * Math.PI)) * (d < 5 ? 1 : 0.6))); return out; })();
const anomaly = (() => { const out: number[] = []; for (let y = 0; y < 8; y++) for (let m = 0; m < 12; m++) out.push(round1(-0.8 + y * 0.22 + 0.5 * Math.sin((m + y) / 2))); return out; })();
const HOURS = Array.from({ length: 24 }, (_, h) => `${String(h).padStart(2, '0')}h`);
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const YEARS = ['2017', '2018', '2019', '2020', '2021', '2022', '2023', '2024'];

const budget = {
  id: 'city', label: 'City budget', children: [
    { id: 'safety', label: 'Public safety', children: [{ id: 'police', label: 'Police', value: 412 }, { id: 'fire', label: 'Fire', value: 238 }, { id: 'ems', label: 'EMS', value: 96 }] },
    { id: 'works', label: 'Public works', children: [{ id: 'roads', label: 'Roads', value: 284 }, { id: 'water', label: 'Water', value: 196 }, { id: 'waste', label: 'Waste', value: 122 }] },
    { id: 'people', label: 'Community', children: [{ id: 'parks', label: 'Parks', value: 144 }, { id: 'libraries', label: 'Libraries', value: 88 }, { id: 'housing', label: 'Housing', value: 172 }] },
  ],
};
const orgChart = {
  id: 'ceo', label: 'CEO', children: [
    { id: 'eng', label: 'Engineering', children: [{ id: 'web', label: 'Web', value: 14 }, { id: 'core', label: 'Core', value: 11 }, { id: 'infra', label: 'Infra', value: 7 }] },
    { id: 'prod', label: 'Product', children: [{ id: 'design', label: 'Design', value: 6 }, { id: 'pm', label: 'PM', value: 5 }] },
    { id: 'ops', label: 'Operations', children: [{ id: 'support', label: 'Support', value: 9 }, { id: 'finance', label: 'Finance', value: 4 }] },
  ],
};
const flatShares = [
  { id: 'search', label: 'Search', value: 42 }, { id: 'direct', label: 'Direct', value: 27 }, { id: 'social', label: 'Social', value: 14 },
  { id: 'email', label: 'Email', value: 9 }, { id: 'referral', label: 'Referral', value: 8 },
];
const disk = {
  id: 'disk', label: 'Disk', children: [
    { id: 'apps', label: 'Apps', children: [{ id: 'ide', label: 'IDE', value: 18 }, { id: 'browser', label: 'Browser', value: 9 }, { id: 'tools', label: 'Tools', value: 6 }] },
    { id: 'media', label: 'Media', children: [{ id: 'photos', label: 'Photos', value: 34 }, { id: 'video', label: 'Video', value: 52 }, { id: 'music', label: 'Music', value: 12 }] },
    { id: 'system', label: 'System', children: [{ id: 'os', label: 'OS', value: 24 }, { id: 'cache', label: 'Cache', value: 8 }] },
  ],
};
const REGIONS = ['North', 'South', 'East', 'West'];
const TEAMS = ['Payments', 'Search', 'Mobile', 'Infra', 'Growth', 'Data'];
const graphNodes = ['api', 'auth', 'db', 'cache', 'queue', 'worker', 'search', 'cdn', 'web'].map((id, i) => ({ id, label: id.toUpperCase(), group: i < 3 ? 'core' : i < 6 ? 'async' : 'edge', value: 4 + (i % 4) * 3 }));
const graphEdges = [['web', 'cdn'], ['web', 'api'], ['api', 'auth'], ['api', 'db'], ['api', 'cache'], ['api', 'queue'], ['queue', 'worker'], ['worker', 'db'], ['api', 'search'], ['search', 'db'], ['auth', 'db'], ['cdn', 'cache']]
  .map(([source, target], i) => ({ source: source!, target: target!, weight: 1 + (i % 3) }));
const tele = (() => {
  const next = rng(17), n = 48;
  const col = (lo: number, hi: number) => Float64Array.from({ length: n }, () => Math.round(lo + next() * (hi - lo)));
  return { latency: col(40, 420), cpu: col(12, 96), memory: col(20, 90), errors: col(0, 24), rps: col(120, 980), groups: Array.from({ length: n }, (_, i) => ['us-east', 'eu-west', 'ap-south'][i % 3]!) };
})();

const FAMILIES: readonly Family[] = [
  { id: 'line', name: 'Line', group: 'Cartesian', variants: [
    { title: 'Multi-series trend', note: 'Three aligned series sharing one x column.', code: "line(host, { data: { x, series: [{ name: 'Web', values }, …] } }, { features: [tooltip(), animate()] })",
      mount: (h, f) => line(h, { label: 'Requests per day by client (thousands)', xFormat: dayLabel, data: { x: DAYS30, series: [{ name: 'Web', values: wave(30, 82, 12, 10, 0, 1) }, { name: 'iOS', values: wave(30, 54, 9, 10, 3, 2) }, { name: 'Android', values: wave(30, 40, 7, 10, 6, 4) }] } }, { features: f }) },
    { title: 'Gaps in the data', note: 'NaN values break the line instead of interpolating across days 12–13.', code: 'values[11] = NaN; // an outage: the line breaks honestly',
      mount: (h, f) => line(h, { label: 'Sensor reading with an outage (°C)', xFormat: dayLabel, data: { x: DAYS30, series: [{ name: 'Sensor A', values: gapped, color: '#b4235a' }] } }, { features: f }) },
  ] },
  { id: 'area', name: 'Area', group: 'Cartesian', variants: [
    { title: 'Unstacked overlay', note: 'Two series drawn over each other with gradient fills.', code: "area(host, { data: { x, series } })",
      mount: (h, f) => area(h, { label: 'Visitors this period vs previous (thousands)', data: { x: DAYS30, series: [{ name: 'This period', values: wave(30, 48, 10, 15, 0, 8) }, { name: 'Previous', values: wave(30, 40, 8, 15, 2, 9) }] }, xAxis: { format: dayLabel } }, { features: f }) },
    { title: 'Stacked composition', note: 'stacked: true sums series into a total band.', code: "area(host, { stacked: true, data: { x, series } })",
      mount: (h, f) => area(h, { label: 'Energy mix by month (TWh)', stacked: true, data: { x: MONTH_X, series: [{ name: 'Nuclear', values: wave(12, 30, 4, 12, 0, 10) }, { name: 'Wind', values: wave(12, 12, 5, 12, 6, 11) }, { name: 'Solar', values: wave(12, 8, 6, 12, 9, 12) }] }, xAxis: { format: monthLabel } }, { features: f }) },
  ] },
  { id: 'bar', name: 'Bar', group: 'Cartesian', variants: [
    { title: 'Vertical grouped', note: 'Two series side by side per category.', code: "bar(host, { categories, series: [a, b] })",
      mount: (h, f) => bar(h, { label: 'Revenue by region, 2025 vs 2026 (USD M)', categories: REGIONS, series: [{ name: '2025', values: [42, 31, 27, 36] }, { name: '2026', values: [48, 33, 34, 39] }] }, { features: f }) },
    { title: 'Horizontal ranked', note: 'orientation: horizontal reads long category names.', code: "bar(host, { orientation: 'horizontal', categories, series })",
      mount: (h, f) => bar(h, { label: 'Deploys per team this quarter', orientation: 'horizontal', categories: TEAMS, series: [{ name: 'Deploys', values: [184, 152, 131, 97, 76, 58], color: '#0f766e' }] }, { features: f }) },
    { title: 'Stacked', note: "mode: 'stacked' shows the total and its parts.", code: "bar(host, { mode: 'stacked', categories, series })",
      mount: (h, f) => bar(h, { label: 'Tickets by severity per month', mode: 'stacked', categories: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], series: [{ name: 'Low', values: [40, 38, 44, 35, 31, 29] }, { name: 'Medium', values: [22, 25, 19, 21, 18, 16] }, { name: 'High', values: [8, 6, 9, 5, 4, 3] }] }, { features: f }) },
  ] },
  { id: 'cartesian', name: 'Cartesian combo', group: 'Cartesian', variants: [
    { title: 'Bar + line, two axes', note: 'Layers share x; the line reads on the right axis.', code: "cartesian(host, { layers: [{ kind: 'bar', x, y }, { kind: 'line', x, y, yAxis: 'right' }] })",
      mount: (h, f) => cartesian(h, { label: 'Monthly rainfall (mm) and mean temperature (°C)', xAxis: { format: monthLabel }, yAxis: { label: 'mm' }, yRightAxis: { label: '°C' },
        layers: [{ kind: 'bar', name: 'Rainfall', x: MONTH_X, y: Float64Array.from([62, 51, 48, 55, 63, 49, 38, 42, 57, 71, 76, 68]) }, { kind: 'line', name: 'Temperature', yAxis: 'right', x: MONTH_X, y: Float64Array.from([4, 5, 9, 12, 16, 19, 22, 22, 18, 13, 8, 5]) }] }, { features: f }) },
    { title: 'Band + line', note: 'A forecast range band behind the expected line.', code: "layers: [{ kind: 'band', x, low, high }, { kind: 'line', x, y }]",
      mount: (h, f) => { const mid = wave(12, 50, 8, 12, 0, 14); return cartesian(h, { label: 'Demand forecast with 80% interval (units)', xAxis: { format: monthLabel },
        layers: [{ kind: 'band', name: '80% interval', x: MONTH_X, low: Float64Array.from(mid, (v, i) => round1(v - 4 - i * 0.6)), high: Float64Array.from(mid, (v, i) => round1(v + 4 + i * 0.6)) }, { kind: 'line', name: 'Forecast', x: MONTH_X, y: mid }] }, { features: f }); } },
  ] },
  { id: 'histogram', name: 'Histogram', group: 'Stats & Ranking', variants: [
    { title: 'Fine bins', note: '40 bins expose the shape of the distribution.', code: 'histogram(host, { values, bins: 40 })',
      mount: (h, f) => histogram(h, { label: 'Checkout latency, 900 requests (ms)', values: sample, bins: 40 }, { features: f }) },
    { title: 'Coarse bins', note: 'Sturges rule: fewer, wider bins.', code: "histogram(host, { values, bins: 'sturges' })",
      mount: (h, f) => histogram(h, { label: 'Checkout latency, Sturges bins (ms)', values: sample, bins: 'sturges', color: '#7c3aed' }, { features: f }) },
  ] },
  { id: 'scatter', name: 'Scatter', group: 'Stats & Ranking', variants: [
    { title: 'Two cohorts', note: 'Two series with their own colour.', code: "scatter(host, { series: [{ name, x, y }, …] })",
      mount: (h, f) => scatter(h, { label: 'Session length vs pages viewed', series: [{ name: 'Free', x: a1.x, y: a1.y }, { name: 'Pro', x: a2.x, y: a2.y }], xAxis: { format: int }, yAxis: { format: int } }, { features: f }) },
    { title: 'Dense cloud', note: '600 points, small translucent marks.', code: 'scatter(host, { series: [{ x, y, radius: 2, opacity: 0.5 }] })',
      mount: (h, f) => scatter(h, { label: 'Price vs rating, 600 listings', series: [{ name: 'Listings', x: dense.x, y: dense.y, radius: 2, opacity: 0.5 }], xAxis: { format: int }, yAxis: { format: int } }, { features: f }) },
  ] },
  { id: 'bubble', name: 'Bubble', group: 'Stats & Ranking', variants: [
    { title: 'Sized by revenue', note: 'Area is proportional to size.', code: 'bubble(host, { series: [{ x, y, size }] })',
      mount: (h, f) => bubble(h, { label: 'Markets: growth (%) vs margin (%), sized by revenue', series: [{ name: 'Markets', x: Float64Array.from([4, 8, 12, 6, 15, 3]), y: Float64Array.from([18, 22, 9, 30, 14, 25]), size: Float64Array.from([120, 80, 45, 200, 30, 60]) }], xAxis: { format: pct }, yAxis: { format: pct } }, { features: f }) },
    { title: 'Labeled bubbles', note: 'labels name each bubble in the reading.', code: 'bubble(host, { series: [{ x, y, size, labels }] })',
      mount: (h, f) => bubble(h, { label: 'Products: users (k) vs retention (%), sized by revenue', maxRadius: 34, series: [{ name: 'Products', labels: ['Mail', 'Docs', 'Chat', 'Drive', 'Notes'], x: Float64Array.from([120, 80, 210, 150, 40]), y: Float64Array.from([62, 48, 71, 55, 39]), size: Float64Array.from([30, 18, 44, 26, 8]), color: '#c2410c' }], xAxis: { format: int }, yAxis: { format: pct } }, { features: f }) },
  ] },
  { id: 'heatmap', name: 'Heatmap', group: 'Stats & Ranking', variants: [
    { title: 'Sequential', note: 'Traffic by weekday and hour, low to high.', code: "heatmap(host, { values, rows: 7, cols: 24, xLabels, yLabels })",
      mount: (h, f) => heatmap(h, { label: 'Requests by weekday and hour (index)', values: heatValues, rows: 7, cols: 24, xLabels: HOURS, yLabels: WEEKDAYS, color: { scheme: 'sequential', stops: ['#eff6ff', '#60a5fa', '#1e3a8a'] } }, { features: f }) },
    { title: 'Diverging', note: 'Centred on zero: cool below, warm above.', code: "color: { scheme: 'diverging', mid: 0, stops }",
      mount: (h, f) => heatmap(h, { label: 'Monthly temperature anomaly (°C)', values: anomaly, rows: 8, cols: 12, xLabels: [...MONTHS], yLabels: YEARS, color: { scheme: 'diverging', mid: 0, stops: ['#2166ac', '#f7f7f7', '#b2182b'] } }, { features: f }) },
  ] },
  { id: 'calendar', name: 'Calendar', group: 'Stats & Ranking', variants: [
    { title: 'Daily activity', note: 'Half a year of contributions from ISO dates.', code: 'calendar(host, { entries: [{ date, value }], colorRange })',
      mount: (h, f) => calendar(h, { label: 'Daily contributions, June–November 2026', entries: activity, colorRange: [0, 80] }, { features: f }) },
  ] },
  { id: 'waterfall', name: 'Waterfall', group: 'Stats & Ranking', variants: [
    { title: 'P&L bridge', note: 'Deltas between a start and an end total.', code: "waterfall(host, { steps: [{ label, value, kind: 'total' }, …] })",
      mount: (h, f) => waterfall(h, { label: 'Operating profit bridge, FY25 to FY26 (USD M)', steps: [{ label: 'FY25', value: 120 }, { label: 'Price', value: 34 }, { label: 'Volume', value: 18 }, { label: 'COGS', value: -26 }, { label: 'Opex', value: -15 }, { label: 'FY26', kind: 'total' }] }, { features: f }) },
    { title: 'Horizontal with subtotal', note: 'Columns form plus a subtotal step.', code: "waterfall(host, { orientation: 'horizontal', categories, values, kinds })",
      mount: (h, f) => waterfall(h, { label: 'Cash flow by source (USD k)', orientation: 'horizontal', categories: ['Opening', 'Sales', 'Refunds', 'Gross', 'Payroll', 'Closing'], values: [400, 260, -40, 620, -180, 440], kinds: ['delta', 'delta', 'delta', 'subtotal', 'delta', 'total'] }, { features: f }) },
  ] },
  { id: 'lollipop', name: 'Lollipop', group: 'Stats & Ranking', variants: [
    { title: 'Ranked vertical', note: 'A lighter-ink alternative to bars.', code: 'lollipop(host, { categories, values })',
      mount: (h, f) => lollipop(h, { label: 'Open incidents by team', categories: TEAMS, values: [14, 11, 9, 7, 5, 3] }, { features: f }) },
    { title: 'Horizontal', note: 'Long labels on the category axis.', code: "lollipop(host, { orientation: 'horizontal', categories, values })",
      mount: (h, f) => lollipop(h, { label: 'Customer satisfaction by region (score out of 100)', orientation: 'horizontal', categories: ['Western Europe', 'North America', 'East Asia', 'Latin America', 'Oceania'], values: [86, 81, 78, 74, 71] }, { features: f }) },
  ] },
  { id: 'dumbbell', name: 'Dumbbell', group: 'Stats & Ranking', variants: [
    { title: 'Before / after', note: 'Two values per category joined by a bar.', code: "dumbbell(host, { categories, start, end, startLabel, endLabel })",
      mount: (h, f) => dumbbell(h, { label: 'Page load before and after the rewrite (s)', categories: ['Home', 'Search', 'Product', 'Cart', 'Checkout'], start: [3.4, 2.9, 4.1, 2.2, 3.8], end: [1.6, 1.4, 2.0, 1.3, 1.9], startLabel: 'Before', endLabel: 'After' }, { features: f }) },
  ] },
  { id: 'slope', name: 'Slope', group: 'Stats & Ranking', variants: [
    { title: 'Period shift', note: 'Rank and value change between two columns.', code: "slope(host, { columns: ['2016', '2026'], series })",
      mount: (h, f) => slope(h, { label: 'Share of remote roles, 2016 vs 2026 (%)', columns: ['2016', '2026'], series: [{ name: 'Engineering', values: [12, 48] }, { name: 'Design', values: [9, 39] }, { name: 'Sales', values: [6, 21] }, { name: 'Support', values: [15, 33] }] }, { features: f }) },
  ] },
  { id: 'bullet', name: 'Bullet', group: 'Stats & Ranking', variants: [
    { title: 'KPI targets', note: 'Value, target tick and qualitative ranges per KPI.', code: 'bullet(host, { items: [{ label, value, target, ranges, max }] })',
      mount: (h, f) => bullet(h, { label: 'Quarterly KPIs against target', items: [{ label: 'Revenue (USD M)', value: 27, target: 30, ranges: [15, 25], max: 35 }, { label: 'New customers', value: 340, target: 300, ranges: [150, 250], max: 400 }, { label: 'NPS', value: 46, target: 50, ranges: [20, 40], max: 70 }] }, { features: f }) },
    { title: 'Vertical single', note: 'Single-item shorthand, vertical.', code: "bullet(host, { value, target, ranges, max, orientation: 'vertical' })",
      mount: (h, f) => bullet(h, { label: 'Uptime this month (%)', value: 99.2, target: 99.5, ranges: [98, 99], max: 100, unit: '%', orientation: 'vertical' }, { features: f }) },
  ] },
  { id: 'funnel', name: 'Funnel', group: 'Stats & Ranking', variants: [
    { title: 'Conversion stages', note: 'Stage widths follow the values.', code: 'funnel(host, { stages: [{ name, value }, …] })',
      mount: (h, f) => funnel(h, { label: 'Checkout conversion funnel', stages: [{ name: 'Sessions', value: 8420 }, { name: 'Added to cart', value: 1610 }, { name: 'Checkout', value: 742 }, { name: 'Purchased', value: 268 }] }, { features: f }) },
    { title: 'Pyramid', note: "mode: 'pyramid' widens toward the base.", code: "funnel(host, { mode: 'pyramid', categories, values })",
      mount: (h, f) => funnel(h, { label: 'Support tiers by ticket volume', mode: 'pyramid', sort: 'ascending', categories: ['Tier 3', 'Tier 2', 'Tier 1'], values: [120, 860, 4200] }, { features: f }) },
  ] },
  { id: 'donut', name: 'Donut', group: 'Polar & Radial', variants: [
    { title: 'Portfolio ring', note: 'Default ring with side reading.', code: 'donut(host, { data: [{ label, value }] })',
      mount: (h, f) => donut(h, { label: 'Portfolio allocation (USD)', data: [{ label: 'Equities', value: 18420 }, { label: 'Bonds', value: 7310 }, { label: 'Real estate', value: 2640 }, { label: 'Cash', value: 4100 }, { label: 'Other', value: 980 }] }, { features: f }) },
    { title: 'Thin labeled ring', note: 'innerRadiusRatio: 0.72 for a compact ring.', code: 'donut(host, { data, innerRadiusRatio: 0.72 })',
      mount: (h, f) => donut(h, { label: 'Device share of sessions', innerRadiusRatio: 0.72, data: [{ label: 'Desktop', value: 54 }, { label: 'Mobile', value: 38 }, { label: 'Tablet', value: 8 }] }, { features: f }) },
  ] },
  { id: 'pie', name: 'Pie', group: 'Polar & Radial', variants: [
    { title: 'Standard', note: 'Default palette.', code: 'pie(host, { data })',
      mount: (h, f) => pie(h, { label: 'Traffic sources', data: flatShares.map(s => ({ label: s.label, value: s.value })) }, { features: f }) },
    { title: 'Custom palette', note: 'Per-slice color.', code: "pie(host, { data: [{ label, value, color: '#0f766e' }] })",
      mount: (h, f) => pie(h, { label: 'Household spending', data: [{ label: 'Housing', value: 38, color: '#0f766e' }, { label: 'Food', value: 22, color: '#b45309' }, { label: 'Transport', value: 17, color: '#1d4ed8' }, { label: 'Leisure', value: 13, color: '#a21caf' }, { label: 'Other', value: 10, color: '#475569' }] }, { features: f }) },
  ] },
  { id: 'radar', name: 'Radar', group: 'Polar & Radial', variants: [
    { title: 'Two profiles', note: 'Overlaid series on shared axes.', code: "radar(host, { axes: [{ name, max }], series })",
      mount: (h, f) => radar(h, { label: 'Candidate skill profiles (score out of 10)', levels: 5, axes: ['Frontend', 'Backend', 'Data', 'Ops', 'Design', 'Writing'].map(name => ({ name, max: 10 })), series: [{ name: 'Alex', values: [9, 6, 4, 5, 8, 7] }, { name: 'Sam', values: [5, 9, 8, 7, 3, 6] }] }, { features: f }) },
    { title: 'Circular grid', note: "grid: 'circle' with one series.", code: "radar(host, { grid: 'circle', axes, series })",
      mount: (h, f) => radar(h, { label: 'Audio features (%)', grid: 'circle', levels: 4, axes: ['Energy', 'Dance', 'Valence', 'Acoustic', 'Tempo'].map(name => ({ name, max: 100 })), series: [{ name: 'This year', values: [72, 64, 51, 23, 58], color: '#15803d' }] }, { features: f }) },
  ] },
  { id: 'polarBar', name: 'Polar bar', group: 'Polar & Radial', variants: [
    { title: 'Wind rose', note: "mode: 'rose' by compass direction.", code: "polarBar(host, { mode: 'rose', categories, values })",
      mount: (h, f) => polarBar(h, { label: 'Wind speed by direction (km/h)', mode: 'rose', scale: 'radius', categories: ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'], values: [18, 12, 9, 14, 22, 31, 27, 20] }, { features: f }) },
    { title: 'Stacked radial', note: 'Two series stacked per wedge.', code: "polarBar(host, { mode: 'stacked', categories, series })",
      mount: (h, f) => polarBar(h, { label: 'Hours by activity per weekday', mode: 'stacked', categories: WEEKDAYS, series: [{ name: 'Focus', values: [4, 5, 4, 5, 3, 1, 0] }, { name: 'Meetings', values: [3, 2, 3, 2, 2, 0, 0] }] }, { features: f }) },
  ] },
  { id: 'gauge', name: 'Gauge', group: 'Polar & Radial', variants: [
    { title: 'KPI meter with zones', note: 'Zones and a target marker.', code: 'gauge(host, { value, max, target, zones })',
      mount: (h, f) => gauge(h, { label: 'Readiness score out of 100', value: 78, max: 100, target: 85, zones: [{ from: 0, to: 50, label: 'Low', color: '#dc2626' }, { from: 50, to: 75, label: 'Fair', color: '#d97706' }, { from: 75, to: 100, label: 'Good', color: '#16a34a' }] }, { features: f }) },
    { title: 'Budget used', note: 'Unit suffix and a plain arc.', code: "gauge(host, { value, max, unit: '%' })",
      mount: (h, f) => gauge(h, { label: 'Error budget consumed (%)', value: 42, max: 100, unit: '%' }, { features: f }) },
  ] },
  { id: 'treemap', name: 'Treemap', group: 'Hierarchy', variants: [
    { title: 'Hierarchical budget', note: 'Nested departments and programs.', code: 'treemap(host, { data: { id, label, children } })',
      mount: (h, f) => treemap(h, { label: 'City budget by department and program (USD M)', data: budget }, { features: f }) },
    { title: 'Flat rows', note: 'A flat list of rows, no parents.', code: 'treemap(host, { data: [{ id, label, value }] })',
      mount: (h, f) => treemap(h, { label: 'Traffic sources (% of sessions)', data: flatShares }, { features: f }) },
  ] },
  { id: 'sunburst', name: 'Sunburst', group: 'Hierarchy', variants: [
    { title: 'Multi-ring budget', note: 'Departments inside, programs outside.', code: 'sunburst(host, { data })',
      mount: (h, f) => sunburst(h, { label: 'City budget rings (USD M)', data: budget }, { features: f }) },
    { title: 'Disk usage', note: 'Three branches of uneven depth.', code: 'sunburst(host, { data })',
      mount: (h, f) => sunburst(h, { label: 'Disk usage by folder (GB)', data: disk }, { features: f }) },
  ] },
  { id: 'tree', name: 'Tree & icicle', group: 'Hierarchy', variants: [
    { title: 'Tree layout', note: 'Node-link org chart.', code: 'tree(host, { data })',
      mount: (h, f) => tree(h, { label: 'Organisation by team (headcount)', data: orgChart }, { features: f }) },
    { title: 'Icicle', note: 'icicle(): stacked rectangles by depth.', code: "icicle(host, { data, orientation: 'horizontal' })",
      mount: (h, f) => icicle(h, { label: 'Disk usage icicle (GB)', data: disk, orientation: 'horizontal' }, { features: f }) },
    { title: 'Radial dendrogram', note: "dendrogram(): leaves aligned on one ring, orientation: 'radial'.", code: "dendrogram(host, { data, orientation: 'radial' })",
      mount: (h, f) => dendrogram(h, { label: 'Organisation dendrogram, radial', data: orgChart, orientation: 'radial' }, { features: f }) },
  ] },
  { id: 'sankey', name: 'Sankey', group: 'Flow & Network', variants: [
    { title: 'Multi-hop flow', note: 'Channel → landing → outcome.', code: 'sankey(host, { links: [{ source, target, value }] })',
      mount: (h, f) => sankey(h, { label: 'Visitors from channel to outcome', links: [
        { source: 'Search', target: 'Landing', value: 420 }, { source: 'Social', target: 'Landing', value: 180 }, { source: 'Email', target: 'Pricing', value: 120 }, { source: 'Search', target: 'Pricing', value: 160 },
        { source: 'Landing', target: 'Signed up', value: 230 }, { source: 'Landing', target: 'Left', value: 370 }, { source: 'Pricing', target: 'Signed up', value: 170 }, { source: 'Pricing', target: 'Left', value: 110 }] }, { features: f }) },
    { title: 'Energy balance', note: 'Left-aligned nodes with custom colors.', code: "sankey(host, { nodes, links, align: 'left' })",
      mount: (h, f) => sankey(h, { label: 'Energy flow (TWh)', align: 'left', nodes: [{ id: 'Gas', color: '#b45309' }, { id: 'Wind', color: '#0f766e' }, { id: 'Grid', color: '#1d4ed8' }, { id: 'Homes', color: '#7c3aed' }, { id: 'Industry', color: '#475569' }],
        links: [{ source: 'Gas', target: 'Grid', value: 40 }, { source: 'Wind', target: 'Grid', value: 25 }, { source: 'Grid', target: 'Homes', value: 30 }, { source: 'Grid', target: 'Industry', value: 35 }, { source: 'Gas', target: 'Industry', value: 15 }] }, { features: f }) },
  ] },
  { id: 'chord', name: 'Chord', group: 'Flow & Network', variants: [
    { title: 'Symmetric flows', note: 'A square matrix of trade between regions.', code: 'chord(host, { labels, matrix })',
      mount: (h, f) => chord(h, { label: 'Trade between regions (USD B)', labels: REGIONS, matrix: [[0, 42, 18, 25], [38, 0, 22, 14], [20, 26, 0, 31], [27, 12, 29, 0]] }, { features: f }) },
    { title: 'From links', note: 'Edge list instead of a matrix.', code: 'chord(host, { links: [{ source, target, value }] })',
      mount: (h, f) => chord(h, { label: 'Team handoffs per sprint', links: [{ source: 'Design', target: 'Web', value: 12 }, { source: 'Web', target: 'QA', value: 18 }, { source: 'QA', target: 'Web', value: 9 }, { source: 'Backend', target: 'Web', value: 14 }, { source: 'Backend', target: 'QA', value: 7 }, { source: 'Design', target: 'Backend', value: 4 }] }, { features: f }) },
  ] },
  { id: 'graph', name: 'Graph', group: 'Flow & Network', variants: [
    { title: 'Force layout', note: 'Service dependencies, grouped by tier.', code: "graph(host, { nodes, edges, layout: 'force' })",
      mount: (h, f) => graph(h, { label: 'Service dependency graph', nodes: graphNodes, edges: graphEdges, layout: 'force', directed: true }, { features: f }) },
    { title: 'Circular layout', note: 'Same network on a circle.', code: "graph(host, { nodes, edges, layout: 'circular' })",
      mount: (h, f) => graph(h, { label: 'Service dependencies, circular', nodes: graphNodes, edges: graphEdges, layout: 'circular' }, { features: f }) },
  ] },
  { id: 'parallel', name: 'Parallel coordinates', group: 'Flow & Network', variants: [
    { title: 'Multi-metric telemetry', note: 'Five metrics per host, coloured by region.', code: 'parallel(host, { dimensions: [{ label, values }], groups })',
      mount: (h, f) => parallel(h, { label: 'Host telemetry across five metrics', groups: tele.groups, dimensions: [{ label: 'Latency (ms)', values: tele.latency }, { label: 'CPU (%)', values: tele.cpu }, { label: 'Memory (%)', values: tele.memory }, { label: 'Errors / min', values: tele.errors }, { label: 'Requests / s', values: tele.rps }] }, { features: f }) },
    { title: 'Brushed and inverted', note: 'A CPU brush and an inverted latency axis.', code: 'parallel(host, { dimensions: [{ …, invert: true }], brushes: { 1: [50, 96] } })',
      mount: (h, f) => parallel(h, { label: 'Hosts with CPU between 50% and 96%', groups: tele.groups, brushes: { 1: [50, 96] }, dimensions: [{ label: 'Latency (ms)', values: tele.latency, invert: true }, { label: 'CPU (%)', values: tele.cpu }, { label: 'Memory (%)', values: tele.memory }] }, { features: f }) },
  ] },
  { id: 'candlestick', name: 'Candlestick', group: 'Multi-axis & Finance', variants: [
    { title: 'OHLC', note: 'Daily candles with custom up/down colours.', code: 'candlestick(host, { x, open, high, low, close, upColor, downColor })',
      mount: (h, f) => candlestick(h, { label: 'Wholesale power price ($/MWh)', x: candles.x, open: candles.open, high: candles.high, low: candles.low, close: candles.close, upColor: '#047857', downColor: '#b91c1c', xAxis: { format: dayLabel } }, { features: f }) },
    { title: 'With volume', note: 'volume adds a lower pane of bars.', code: 'candlestick(host, { x, open, high, low, close, volume })',
      mount: (h, f) => candlestick(h, { label: 'Wholesale power price with traded volume', x: candles.x, open: candles.open, high: candles.high, low: candles.low, close: candles.close, volume: candles.volume, xAxis: { format: dayLabel } }, { features: f }) },
  ] },
];

const GROUP_ORDER = ['Cartesian', 'Stats & Ranking', 'Polar & Radial', 'Hierarchy', 'Flow & Network', 'Multi-axis & Finance'];
// Sidebar, counter and Prev/Next all walk this one order, so stepping matches what the list shows.
const ORDERED: readonly Family[] = GROUP_ORDER.flatMap(g => FAMILIES.filter(f => f.group === g));

function render(ctx: PageContext): () => void {
  const page = disposer();
  let charts = disposer();
  const settings = { animate: true, duration: 420, stagger: true, grid: false };
  const start = ORDERED.findIndex(f => f.id === ctx.filter.family);
  let index = start < 0 ? 0 : start;

  const on = (target: EventTarget, type: string, fn: () => void) => { target.addEventListener(type, fn); page.add(() => target.removeEventListener(type, fn)); };
  const button = (label: string, cls: string, fn: () => void) => { const b = el('button', cls, label); b.type = 'button'; on(b, 'click', fn); return b; };
  const toggle = (label: string, pressed: boolean, fn: (next: boolean) => void) => {
    const b = el('button', 'lab31-toggle', label);
    b.type = 'button';
    b.setAttribute('aria-pressed', String(pressed));
    on(b, 'click', () => { const next = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(next)); fn(next); });
    return b;
  };

  const stage = el('div', 'lab31-stage');
  const heading = el('h2', 'lab31-title');
  const counter = el('span', 'lab31-counter');
  counter.setAttribute('aria-live', 'polite');
  const navButtons = new Map<string, HTMLButtonElement>();

  let pending: (() => void)[] = [];
  const card = (family: Family, v: Variant): HTMLElement => {
    const host = el('div', 'lab31-host');
    const code = el('code', 'lab31-code', v.code);
    const node = el('article', 'lab31-card', el('header', 'lab31-card-head', el('h3', 'lab31-card-title', settings.grid ? `${family.name} · ${v.title}` : v.title), el('p', 'lab31-card-note', v.note)), host, el('pre', 'lab31-pre', code));
    // Charts mount once the card is in the document, so their first measure sees the real host size.
    pending.push(() => charts.add(v.mount(host, features(settings))));
    return node;
  };
  const mount = () => {
    charts.run();
    charts = disposer();
    pending = [];
    const family = ORDERED[index]!;
    heading.textContent = settings.grid ? 'All chart families' : `${family.name} · ${family.group}`;
    counter.textContent = settings.grid ? `${ORDERED.length} families` : `${index + 1} / ${ORDERED.length}`;
    for (const [id, b] of navButtons) b.setAttribute('aria-current', String(!settings.grid && id === family.id));
    const cards = settings.grid ? ORDERED.map(fam => card(fam, fam.variants[0]!)) : family.variants.map(v => card(family, v));
    stage.className = settings.grid ? 'lab31-stage lab31-stage--grid' : `lab31-stage lab31-stage--${Math.min(3, family.variants.length)}`;
    stage.replaceChildren(...cards);
    for (const go of pending) go();
    pending = [];
  };
  page.add(() => charts.run());

  const select = (next: number) => {
    index = (next + ORDERED.length) % ORDERED.length;
    settings.grid = false;
    gridToggle.setAttribute('aria-pressed', 'false');
    ctx.setFilter('family', ORDERED[index]!.id);
    mount();
  };

  const sideList = el('nav', 'lab31-nav');
  sideList.setAttribute('aria-label', 'Chart families');
  for (const g of GROUP_ORDER) {
    const items = ORDERED.filter(f => f.group === g).map(f => {
      const b = button(f.name, 'lab31-nav-btn', () => { select(ORDERED.indexOf(f)); side.classList.remove('lab31-side--open'); menu.setAttribute('aria-expanded', 'false'); });
      navButtons.set(f.id, b);
      return el('li', 'lab31-nav-item', b);
    });
    sideList.append(el('section', 'lab31-nav-group', el('h3', 'lab31-nav-label', g), el('ul', 'lab31-nav-list', ...items)));
  }
  const side = el('aside', 'lab31-side', sideList);
  const menu = button('Families', 'lab31-btn lab31-menu', () => {
    const open = side.classList.toggle('lab31-side--open');
    menu.setAttribute('aria-expanded', String(open));
  });
  menu.setAttribute('aria-expanded', 'false');

  const durationSelect = el('select', 'lab31-select');
  durationSelect.setAttribute('aria-label', 'Animation duration');
  for (const ms of [250, 420, 700]) { const o = el('option', '', `${ms} ms`); o.value = String(ms); o.selected = ms === settings.duration; durationSelect.append(o); }
  on(durationSelect, 'change', () => { settings.duration = Number(durationSelect.value); mount(); });

  const gridToggle = toggle('Show all (grid)', false, next => { settings.grid = next; mount(); });
  const toolbar = el('div', 'lab31-toolbar',
    menu,
    button('‹ Prev', 'lab31-btn', () => select(index - 1)),
    counter,
    button('Next ›', 'lab31-btn', () => select(index + 1)),
    el('span', 'lab31-sep'),
    toggle('Animate', settings.animate, next => { settings.animate = next; durationSelect.disabled = !next; mount(); }),
    el('label', 'lab31-field', el('span', 'lab31-field-label', 'Duration'), durationSelect),
    toggle('Stagger', settings.stagger, next => { settings.stagger = next; mount(); }),
    button('↻ Replay animation', 'lab31-btn lab31-btn--primary', mount),
    gridToggle,
  );
  toolbar.setAttribute('role', 'toolbar');
  toolbar.setAttribute('aria-label', 'Lab controls');

  // Arrow keys step families when focus is not in a form control, so the lab can be flipped through hands-on-keys.
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement | null;
    if (t && /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    if (t?.closest('svg')) return;
    if (e.key === 'ArrowRight' && e.altKey) { e.preventDefault(); select(index + 1); }
    if (e.key === 'ArrowLeft' && e.altKey) { e.preventDefault(); select(index - 1); }
  };
  document.addEventListener('keydown', onKey);
  page.add(() => document.removeEventListener('keydown', onKey));

  ctx.root.append(el('div', 'lab31',
    el('header', 'lab31-top', el('div', 'lab31-brand', el('span', 'lab31-logo', 'Axylo'), el('span', 'lab31-brand-sub', 'Chart Lab')), toolbar),
    el('div', 'lab31-body', side, el('main', 'lab31-main', el('div', 'lab31-main-head', heading, el('p', 'lab31-hint', 'Alt + ← / → steps families. Every variant mounts with tooltip() and animate().')), stage)),
  ));
  mount();
  return () => page.run();
}

const definition: ShowcaseDefinition = {
  id: '31',
  title: 'Axylo Chart Lab — Every Chart Family & Live Animation',
  lede: 'Step through every Axylo chart family with curated variants, and replay the animate() entrance live.',
  pages: [{ id: 'lab', title: 'Chart lab', summary: 'Every chart family, two or three curated variants each, with live animation controls.', render }],
};
export default definition;
