// Yahoo Finance-style quote page: the range tabs swap the price area (with the previous close drawn as a flat
// reference series) while earnings and analyst targets stay quarterly.
import './style.css';
import { area, bar, line } from 'axylo';
import { disposer, el, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const RANGES = { '1D': 78, '1M': 22, '1Y': 252 } as const;
type Range = keyof typeof RANGES;
const PREV_CLOSE = 412.84;
const money = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function prices(r: Range) {
  const n = RANGES[r];
  const start = r === '1D' ? PREV_CLOSE : r === '1M' ? 398 : 318;
  const end = 418.27;
  const x = Float64Array.from({ length: n }, (_, i) => i);
  const price = Float64Array.from(x, (_, i) => Math.round((start + (end - start) * (i / (n - 1)) + (r === '1D' ? 1.9 : 6.5) * Math.sin(i / (r === '1D' ? 5 : 9)) * Math.sin((i / (n - 1)) * Math.PI)) * 100) / 100);
  const ref = new Float64Array(n).fill(r === '1D' ? PREV_CLOSE : start);
  return { x, price, ref };
}

function quote(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-04');
  let range: Range = '1D';
  let charts = disposer();
  const priceHost = el('div', 'sc-04-chart sc-04-chart--tall');
  const earnHost = el('div', 'sc-04-chart');
  const targetHost = el('div', 'sc-04-chart');
  const change = el('span', 'sc-04-change');
  change.setAttribute('aria-live', 'polite');
  const tabs = (Object.keys(RANGES) as Range[]).map(r => { const b = el('button', 'sc-04-tab', r); b.type = 'button'; b.addEventListener('click', () => { range = r; draw(); }); return b; });
  const draw = () => {
    charts.run();
    charts = disposer();
    tabs.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === range)));
    const d = prices(range);
    const last = d.price[d.price.length - 1]!, base = d.ref[0]!;
    const diff = last - base;
    change.textContent = `${diff >= 0 ? '+' : ''}${money.format(diff)} (${diff >= 0 ? '+' : ''}${((diff / base) * 100).toFixed(2)}%) ${range === '1D' ? 'today' : `past ${range}`}`;
    change.className = diff >= 0 ? 'sc-04-change sc-04-up' : 'sc-04-change sc-04-down';
    charts.add(area(priceHost, { label: `MSFT price, ${range} (USD)`, data: { x: d.x, series: [{ name: 'Price', values: d.price }, { name: range === '1D' ? 'Previous close' : 'Range open', values: d.ref }] } }));
    charts.add(bar(earnHost, { label: 'EPS estimate vs actual (USD)', categories: ['Q4 FY24', 'Q1 FY25', 'Q2 FY25', 'Q3 FY25'], series: [{ name: 'Estimate', values: [2.93, 3.10, 3.11, 3.22] }, { name: 'Actual', values: [2.95, 3.30, 3.23, 3.46] }] }));
    charts.add(line(targetHost, { label: 'Analyst price targets (USD)', data: { x: [1, 2, 3, 4, 5, 6], series: [{ name: 'High', values: [500, 510, 520, 550, 600, 600] }, { name: 'Average', values: [452, 461, 470, 489, 498, 503] }, { name: 'Low', values: [380, 395, 400, 415, 430, 440] }] } }));
  };
  const rows: readonly (readonly [string, string])[] = [
    ['Previous Close', money.format(PREV_CLOSE)], ['Open', '413.10'], ['Bid', '418.20 x 300'], ['Ask', '418.31 x 200'],
    ["Day's Range", '411.62 - 419.80'], ['52 Week Range', '344.79 - 468.35'], ['Volume', '18,452,310'], ['Avg. Volume', '21,903,442'],
    ['Market Cap', '3.11T'], ['Beta (5Y Monthly)', '0.90'], ['PE Ratio (TTM)', '34.52'], ['EPS (TTM)', '12.12'],
  ];
  const table = el('table', 'sc-04-table', el('caption', 'sc-04-caption', 'Quote summary'),
    el('tbody', '', ...rows.map(([k, v]) => el('tr', '', el('th', '', k), el('td', '', v)))));
  const tabBar = el('div', 'sc-04-tabs', ...tabs);
  tabBar.setAttribute('role', 'group');
  tabBar.setAttribute('aria-label', 'Chart range');
  ctx.root.append(
    el('header', 'sc-04-bar', el('span', 'sc-04-logo', 'yahoo!finance'), el('span', 'sc-04-search', 'Search for news, symbols or companies'), el('span', 'sc-04-nav', 'My Portfolio · News · Markets · Research')),
    el('main', 'sc-04-main',
      el('p', 'sc-04-crumb', 'NasdaqGS - Real Time Price · Currency in USD'),
      el('h1', 'sc-04-h1', 'Microsoft Corporation (MSFT)'),
      el('div', 'sc-04-price', el('span', 'sc-04-last', money.format(418.27)), change),
      el('p', 'sc-04-asof', 'At close: 4:00 PM EST'),
      el('div', 'sc-04-layout',
        el('section', 'sc-04-chartcard', tabBar, priceHost),
        table),
      el('div', 'sc-04-grid',
        el('section', 'sc-04-card', el('h2', 'sc-04-h2', 'Earnings'), el('p', 'sc-04-sub', 'Beat in each of the last four quarters'), earnHost),
        el('section', 'sc-04-card', el('h2', 'sc-04-h2', 'Analyst Price Targets'), el('p', 'sc-04-sub', 'Monthly high, average and low target'), targetHost))));
  draw();
  return () => charts.run();
}

const showcase: ShowcaseDefinition = {
  id: '04',
  title: 'Yahoo Finance — Equity Quote Page',
  lede: 'A classic equity quote page: price against the previous close, earnings surprises and analyst targets.',
  pages: [{ id: 'summary', title: 'Summary', summary: 'The stock closed above the previous close after a fourth straight earnings beat.', render: quote }],
};
export default showcase;
