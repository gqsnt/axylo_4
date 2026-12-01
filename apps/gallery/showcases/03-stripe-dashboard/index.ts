// Stripe-style home dashboard: the period tabs re-derive gross volume, the previous-period comparison and the
// payment-method split from one deterministic daily ledger.
import './style.css';
import { area, bar, line } from 'axylo';
import { animate } from 'axylo/features/animate';
import { disposer, el, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const PERIODS = { Today: 24, '7D': 7, '30D': 30, '1Y': 12 } as const;
type Period = keyof typeof PERIODS;
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const compact = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 1 });

function ledger(p: Period) {
  const n = PERIODS[p];
  const scale = p === 'Today' ? 1800 : p === '1Y' ? 410000 : 14200;
  const wave = (i: number, phase: number) => p === 'Today' ? Math.max(0.15, Math.sin(((i - 6) / 18) * Math.PI)) : 1 + 0.18 * Math.sin(i / 2 + phase) + (p === '1Y' ? i * 0.03 : 0);
  const x = Float64Array.from({ length: n }, (_, i) => i + 1);
  const now = Float64Array.from(x, (_, i) => Math.round(scale * wave(i, 0) * 1.12));
  const prev = Float64Array.from(x, (_, i) => Math.round(scale * wave(i, 0.9)));
  const net = Float64Array.from(now, v => Math.round(v * 0.962 - scale * 0.012));
  return { x, now, prev, net };
}

function home(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-03');
  let period: Period = '30D';
  let charts = disposer();
  const grossHost = el('div', 'sc-03-chart sc-03-chart--tall');
  const methodHost = el('div', 'sc-03-chart');
  const netHost = el('div', 'sc-03-chart');
  const headline = el('p', 'sc-03-big');
  const delta = el('span', 'sc-03-pill');
  const compare = el('p', 'sc-03-compare');
  const netValue = el('p', 'sc-03-mid');
  headline.setAttribute('aria-live', 'polite');
  const tabs = (Object.keys(PERIODS) as Period[]).map(p => { const b = el('button', 'sc-03-tab', p); b.type = 'button'; b.addEventListener('click', () => { period = p; draw(); }); return b; });
  const draw = () => {
    charts.run();
    charts = disposer();
    tabs.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === period)));
    const d = ledger(period);
    const sum = (a: Float64Array) => a.reduce((s, v) => s + v, 0);
    const g = sum(d.now), pg = sum(d.prev), nt = sum(d.net);
    const pct = ((g / pg - 1) * 100).toFixed(1);
    headline.textContent = usd.format(g);
    delta.textContent = `${Number(pct) >= 0 ? '+' : ''}${pct}%`;
    delta.className = Number(pct) >= 0 ? 'sc-03-pill sc-03-pill--up' : 'sc-03-pill sc-03-pill--down';
    compare.textContent = `${compact.format(pg)} previous period`;
    netValue.textContent = usd.format(nt);
    charts.add(area(grossHost, { label: 'Gross volume vs previous period (USD)', data: { x: d.x, series: [{ name: 'This period', values: d.now }, { name: 'Previous period', values: d.prev }] } }, { features: [animate()] }));
    const shares = [0.58, 0.17, 0.11, 0.08, 0.06];
    charts.add(bar(methodHost, { label: 'Gross volume by payment method (USD)', categories: ['Cards', 'Apple Pay', 'Google Pay', 'Link', 'ACH Direct Debit'], series: [{ name: 'Volume', values: shares.map(s => Math.round(g * s)) }] }, { features: [animate()] }));
    charts.add(line(netHost, { label: 'Net volume after fees and refunds (USD)', data: { x: d.x, series: [{ name: 'Net volume', values: d.net }] } }, { features: [animate()] }));
  };
  const nav = el('nav', 'sc-03-nav', ...['Home', 'Balances', 'Transactions', 'Customers', 'Product catalog', 'Billing', 'Reports', 'Connect'].map((t, i) => el('span', i === 0 ? 'sc-03-nav-item sc-03-nav-on' : 'sc-03-nav-item', t)));
  nav.setAttribute('aria-label', 'Dashboard');
  const tabBar = el('div', 'sc-03-tabs', ...tabs);
  tabBar.setAttribute('role', 'group');
  tabBar.setAttribute('aria-label', 'Period');
  ctx.root.append(
    el('aside', 'sc-03-side', el('div', 'sc-03-acct', el('span', 'sc-03-mark', 'R'), el('span', '', 'Rocket Rides')), nav),
    el('main', 'sc-03-main',
      el('div', 'sc-03-search', el('span', '', 'Search'), el('span', 'sc-03-test', 'Test mode')),
      el('div', 'sc-03-head', el('h1', 'sc-03-h1', 'Today'), tabBar),
      el('section', 'sc-03-hero',
        el('div', 'sc-03-kpi', el('h2', 'sc-03-label', 'Gross volume'), el('div', 'sc-03-row', headline, delta), compare),
        grossHost),
      el('div', 'sc-03-grid',
        el('section', 'sc-03-card', el('h2', 'sc-03-label', 'Payment methods'), el('p', 'sc-03-sub', 'Share of gross volume'), methodHost),
        el('section', 'sc-03-card', el('h2', 'sc-03-label', 'Net volume'), netValue, netHost))));
  draw();
  return () => charts.run();
}

const showcase: ShowcaseDefinition = {
  id: '03',
  title: 'Stripe — Revenue & Payments Dashboard',
  lede: 'A fintech home dashboard: gross volume against the previous period, payment methods and net volume.',
  pages: [{ id: 'home', title: 'Home', summary: 'Gross volume is up on the previous period across every tab.', render: home }],
};
export default showcase;
