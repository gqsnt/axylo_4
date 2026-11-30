// Coinbase-style asset page: a deterministic price feed advances one tick per interval while "Live" is on, so the
// stream is reproducible; the other panels describe the portfolio and market at the same moment.
import './style.css';
import { area, bar, donut, line } from 'axylo';
import { disposer, el, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const WINDOW = 120;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2 });
// Price at tick t: two slow waves on a base, so any window of the feed is reproducible.
const priceAt = (t: number) => Math.round((97250 + 820 * Math.sin(t / 17) + 310 * Math.sin(t / 4.3) + 6 * t) * 100) / 100;

function trade(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-05');
  let tick = WINDOW;
  let live = false;
  let timer: ReturnType<typeof setInterval> | null = null;
  let priceChart = disposer();
  const statics = disposer();
  const priceHost = el('div', 'sc-05-chart sc-05-chart--tall');
  const depthHost = el('div', 'sc-05-chart');
  const allocHost = el('div', 'sc-05-chart');
  const volHost = el('div', 'sc-05-chart');
  const last = el('p', 'sc-05-price');
  const move = el('span', 'sc-05-move');
  last.setAttribute('aria-live', 'polite');
  const toggle = el('button', 'sc-05-live', 'Live');
  toggle.type = 'button';
  const drawPrice = () => {
    priceChart.run();
    priceChart = disposer();
    const x = Float64Array.from({ length: WINDOW }, (_, i) => tick - WINDOW + i);
    const y = Float64Array.from(x, priceAt);
    const p = y[WINDOW - 1]!, first = y[0]!;
    last.textContent = usd.format(p);
    move.textContent = `${p >= first ? '↑' : '↓'} ${usd.format(Math.abs(p - first))} (${(((p - first) / first) * 100).toFixed(2)}%)`;
    move.className = p >= first ? 'sc-05-move sc-05-up' : 'sc-05-move sc-05-down';
    priceChart.add(line(priceHost, { label: 'Bitcoin price, last 120 ticks (USD)', data: { x, series: [{ name: 'BTC-USD', values: y }] } }));
  };
  const setLive = (on: boolean) => {
    live = on;
    toggle.setAttribute('aria-pressed', String(live));
    toggle.textContent = live ? 'Live · Pause' : 'Live';
    if (timer) { clearInterval(timer); timer = null; }
    if (live) timer = setInterval(() => { tick++; drawPrice(); }, 1500);
  };
  toggle.addEventListener('click', () => setLive(!live));
  const levels = Float64Array.from({ length: 41 }, (_, i) => 96000 + i * 60);
  const bids = Float64Array.from(levels, (v, i) => (i <= 20 ? Math.round((20 - i) ** 1.6 * 3.1) : 0));
  const asks = Float64Array.from(levels, (v, i) => (i >= 20 ? Math.round((i - 20) ** 1.5 * 3.4) : 0));
  statics.add(area(depthHost, { label: 'Order book depth, cumulative BTC', data: { x: levels, series: [{ name: 'Bids', values: bids }, { name: 'Asks', values: asks }] } }));
  statics.add(donut(allocHost, { label: 'Portfolio allocation (USD)', data: [{ label: 'Bitcoin', value: 18420 }, { label: 'Ethereum', value: 7310 }, { label: 'Solana', value: 2640 }, { label: 'USDC', value: 4100 }, { label: 'Other', value: 980 }] }));
  statics.add(bar(volHost, { label: '24h trading volume (USD)', categories: ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'ADA'], series: [{ name: '24h volume', values: [38.2e9, 17.6e9, 4.1e9, 3.3e9, 1.9e9, 0.8e9] }] }));
  const stats = el('dl', 'sc-05-stats', ...[['Market cap', compact.format(1.92e12)], ['Volume (24h)', compact.format(38.2e9)], ['Circulating supply', '19.8M BTC'], ['Popularity', '#1']]
    .map(([k, v]) => el('div', 'sc-05-stat', el('dt', '', k!), el('dd', '', v!))));
  ctx.root.append(
    el('header', 'sc-05-bar', el('span', 'sc-05-logo', 'coinbase'), el('nav', 'sc-05-nav', el('span', 'sc-05-nav-on', 'Explore'), el('span', '', 'Assets'), el('span', '', 'Trade'), el('span', '', 'Pay')), el('span', 'sc-05-cta', 'Buy & Sell')),
    el('main', 'sc-05-main',
      el('section', 'sc-05-hero',
        el('div', 'sc-05-asset', el('span', 'sc-05-coin', '₿'), el('h1', 'sc-05-h1', 'Bitcoin'), el('span', 'sc-05-ticker', 'BTC')),
        el('div', 'sc-05-row', last, move, toggle),
        priceHost, stats),
      el('div', 'sc-05-grid',
        el('section', 'sc-05-card', el('h2', 'sc-05-h2', 'Market depth'), el('p', 'sc-05-sub', 'Cumulative bids and asks around the mid price'), depthHost),
        el('section', 'sc-05-card', el('h2', 'sc-05-h2', 'Your portfolio'), el('p', 'sc-05-sub', `Balance ${usd.format(33450)}`), allocHost),
        el('section', 'sc-05-card', el('h2', 'sc-05-h2', 'Top movers by volume'), el('p', 'sc-05-sub', 'Last 24 hours'), volHost))));
  setLive(false);
  drawPrice();
  return () => { setLive(false); priceChart.run(); statics.run(); };
}

const showcase: ShowcaseDefinition = {
  id: '05',
  title: 'Coinbase — Crypto Market & Portfolio',
  lede: 'A dark crypto exchange page: a streaming price, order-book depth, portfolio mix and 24h volume.',
  pages: [{ id: 'asset', title: 'Bitcoin', summary: 'Turn on Live to stream the price feed.', render: trade }],
};
export default showcase;
