// Shopify admin "Live View": a merchant watches today's store in real time. Sales ticks on a virtual clock (no wall
// time) so screenshots stay deterministic; the streaming toggle pauses the feed without tearing the chart down.
import './style.css';
import { bar, funnel, line, stream, tooltip } from 'axylo';
import { actionButton, disposer, el, fmt, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const salesAt = (h: number): number => Math.round(1800 + 1400 * Math.sin((h - 6) / 3.8) + 420 * Math.sin(h / 1.3) + (h % 24 >= 19 ? 900 : 0));
const hourLabel = (v: number): string => `${String(Math.round(v) % 24).padStart(2, '0')}:00`;
const SEED = 14;

function live(ctx: PageContext): () => void {
  const d = disposer();
  ctx.root.classList.add('sc-21');
  const x = Array.from({ length: SEED }, (_, i) => i);
  let total = x.reduce((a, h) => a + salesAt(h), 0);
  const ticker = el('strong', 'sc21-ticker-value', fmt.money.format(total));
  ticker.setAttribute('aria-live', 'polite');
  const sales = panel('Gross sales by hour', 'Today · USD', 'tall');
  const conv = panel('Checkout conversion', 'Sessions reaching each step today');
  const top = panel('Top products by units', 'Today');
  const map = panel('Sales by location', 'Today · USD, top cities', 'tall');
  const chart = line(sales.host, { label: 'Gross sales by hour (USD)', data: { x, series: [{ name: 'Gross sales', values: x.map(salesAt) }] }, xFormat: hourLabel, yFormat: (v: number) => fmt.money.format(v) }, { features: [tooltip(), stream({ keep: 24 })] });
  d.add(chart);
  d.add(funnel(conv.host, { label: 'Checkout conversion funnel', stages: [{ name: 'Sessions', value: 8420 }, { name: 'Added to cart', value: 1610 }, { name: 'Reached checkout', value: 742 }, { name: 'Sessions converted', value: 268 }] }, { features: [tooltip()] }));
  d.add(bar(top.host, { label: 'Top products by units sold', categories: ['Merino crew', 'Trail runner', 'Canvas tote', 'Wool beanie', 'Gift card'], series: [{ name: 'Units', values: [142, 118, 96, 71, 44] }] }, { features: [tooltip()] }));
  // Shopify Analytics reports sales by location as a ranked bar list, largest first.
  const cities = [
    { name: 'New York, NY', value: 4820 }, { name: 'Los Angeles, CA', value: 3910 }, { name: 'Toronto, ON', value: 3150 }, { name: 'Chicago, IL', value: 2640 },
    { name: 'London, UK', value: 2280 }, { name: 'Austin, TX', value: 1870 }, { name: 'Seattle, WA', value: 1520 }, { name: 'Sydney, AU', value: 1190 },
  ];
  d.add(bar(map.host, { label: 'Sales by city today (USD)', orientation: 'horizontal', categories: cities.map(c => c.name), series: [{ name: 'Gross sales', values: cities.map(c => c.value), color: '#008060' }], yAxis: { format: (v: number) => fmt.money.format(v) } }, { features: [tooltip()] }));
  let h = SEED;
  let streaming = true;
  const timer = setInterval(() => {
    if (!streaming || h >= 24) return;
    const v = salesAt(h);
    chart.stream.append(h, v);
    total += v;
    ticker.textContent = fmt.money.format(total);
    sales.status.textContent = `Latest ${hourLabel(h)} · ${fmt.money.format(v)}`;
    h++;
  }, 1500);
  d.add(() => clearInterval(timer));
  const toggle = actionButton('Streaming on', () => { streaming = !streaming; toggle.textContent = streaming ? 'Streaming on' : 'Paused'; toggle.setAttribute('aria-pressed', String(streaming)); }, true);
  toggle.classList.add('sc21-toggle');
  sales.actions.append(toggle);
  const nav = el('nav', 'sc21-nav', el('span', 'sc21-logo', 'shop'), el('span', 'sc21-nav-item sc21-nav-item--on', 'Live View'), el('span', 'sc21-nav-item', 'Orders'), el('span', 'sc21-nav-item', 'Products'), el('span', 'sc21-nav-item', 'Analytics'));
  nav.setAttribute('aria-label', 'Store admin');
  const head = el('header', 'sc21-head', el('div', '', el('h1', 'sc21-title', 'Live View'), el('p', 'sc21-sub', 'Northwind Outfitters · today so far')),
    el('div', 'sc21-ticker', el('span', 'sc21-dot', ''), el('span', 'sc21-ticker-label', 'Total sales'), ticker));
  const metrics = el('dl', 'sc21-metrics', ...([['Visitors right now', '214'], ['Sessions', '8,420'], ['Orders', '268'], ['Conversion', '3.2%']] as const).map(([k, v]) => el('div', 'sc21-metric', el('dt', '', k), el('dd', '', v))));
  ctx.root.append(el('div', 'sc21-app', nav, el('main', 'sc21-main', head, metrics, el('div', 'sc21-grid', sales.root, map.root, conv.root, top.root))));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '21',
  title: 'Shopify — Live Store & Checkout Funnel',
  lede: 'A merchant’s live view: sales streaming in, where shoppers drop out of checkout, and where orders come from.',
  pages: [{ id: 'overview', title: 'Live View', summary: 'Sales stream in by the hour; a third of checkouts convert.', render: live }],
};
export default showcase;
