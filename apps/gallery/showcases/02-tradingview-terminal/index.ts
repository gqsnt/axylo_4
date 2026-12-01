// TradingView-style terminal: symbol and range switches rebuild the candle, moving-average and volume panes from
// a deterministic random walk; the OHLC readout tracks the last bar of the selected range.
import './style.css';
import { bar, candlestick, line } from 'axylo';
import { disposer, el, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';

const SYMBOLS = { NVDA: { base: 128, vol: 0.028, name: 'NVIDIA Corporation' }, AAPL: { base: 231, vol: 0.014, name: 'Apple Inc.' }, BTC: { base: 96500, vol: 0.032, name: 'Bitcoin / U.S. Dollar' } } as const;
type Symbol = keyof typeof SYMBOLS;
const RANGES = { '1D': 78, '5D': 65, '1M': 22, '6M': 126, YTD: 230, '1Y': 252 } as const;
type Range = keyof typeof RANGES;

// A seeded LCG keeps the walk reproducible (the gallery bans non-deterministic sources).
function bars(sym: Symbol, range: Range) {
  const n = RANGES[range];
  const { base, vol } = SYMBOLS[sym];
  let seed = (sym.charCodeAt(0) * 131 + n * 17) >>> 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const x = new Float64Array(n), open = new Float64Array(n), high = new Float64Array(n), low = new Float64Array(n), close = new Float64Array(n), volume = new Float64Array(n);
  let p = base * (0.82 + 0.1 * rnd());
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o * (1 + (rnd() - 0.47) * vol);
    x[i] = i; open[i] = o; close[i] = c;
    high[i] = Math.max(o, c) * (1 + rnd() * vol * 0.6);
    low[i] = Math.min(o, c) * (1 - rnd() * vol * 0.6);
    volume[i] = Math.round((0.6 + rnd()) * (sym === 'BTC' ? 32000 : 4.2e7));
    p = c;
  }
  const ma = (w: number) => Float64Array.from(close, (_, i) => { let s = 0, k = 0; for (let j = Math.max(0, i - w + 1); j <= i; j++) { s += close[j]!; k++; } return Math.round((s / k) * 100) / 100; });
  return { x, open, high, low, close, volume, ma9: ma(9), ma21: ma(21) };
}

const fmt = (v: number) => v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function terminal(ctx: PageContext): () => void {
  ctx.root.classList.add('sc-02');
  let sym: Symbol = 'NVDA';
  let range: Range = '6M';
  let charts = disposer();
  const candleHost = el('div', 'sc-02-chart sc-02-chart--main');
  const maHost = el('div', 'sc-02-chart sc-02-chart--ma');
  const volHost = el('div', 'sc-02-chart sc-02-chart--vol');
  const title = el('span', 'sc-02-symname');
  const readout = el('div', 'sc-02-ohlc');
  readout.setAttribute('aria-live', 'polite');
  const pill = (label: string, on: () => void) => { const b = el('button', 'sc-02-pill', label); b.type = 'button'; b.addEventListener('click', on); return b; };
  const symButtons = (Object.keys(SYMBOLS) as Symbol[]).map(s => pill(s, () => { sym = s; draw(); }));
  const rangeButtons = (Object.keys(RANGES) as Range[]).map(r => pill(r, () => { range = r; draw(); }));
  const draw = () => {
    charts.run();
    charts = disposer();
    symButtons.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === sym)));
    rangeButtons.forEach(b => b.setAttribute('aria-pressed', String(b.textContent === range)));
    const d = bars(sym, range);
    const last = d.x.length - 1;
    const chg = d.close[last]! - d.open[0]!;
    title.textContent = `${sym} · ${SYMBOLS[sym].name} · ${range}`;
    readout.replaceChildren(
      ...(['O', 'H', 'L', 'C'] as const).map((k, i) => el('span', 'sc-02-ohlc-item', el('b', '', k), ' ', fmt([d.open, d.high, d.low, d.close][i]![last]!))),
      el('span', chg >= 0 ? 'sc-02-up' : 'sc-02-down', `${chg >= 0 ? '+' : ''}${fmt(chg)} (${((chg / d.open[0]!) * 100).toFixed(2)}%)`));
    charts.add(candlestick(candleHost, { label: `${sym} price, ${range}`, x: d.x, open: d.open, high: d.high, low: d.low, close: d.close, upColor: '#26a69a', downColor: '#ef5350' }));
    charts.add(line(maHost, { label: `${sym} close with 9 and 21 period moving averages`, data: { x: d.x, series: [{ name: 'Close', values: d.close }, { name: 'MA 9', values: d.ma9 }, { name: 'MA 21', values: d.ma21 }] } }));
    const cats = Array.from(d.x, v => String(v + 1));
    charts.add(bar(volHost, { label: `${sym} volume`, categories: cats, series: [{ name: 'Volume', values: d.volume }] }));
  };
  const top = el('header', 'sc-02-top', el('span', 'sc-02-logo', 'TV'), el('div', 'sc-02-group', ...symButtons), el('span', 'sc-02-sep'), el('div', 'sc-02-group', ...rangeButtons), el('span', 'sc-02-mode', 'Candles · Indicators · Alert · Replay'));
  top.setAttribute('role', 'toolbar');
  top.setAttribute('aria-label', 'Symbol and range');
  const side = el('aside', 'sc-02-side', el('h2', 'sc-02-h2', 'Watchlist'),
    ...(Object.keys(SYMBOLS) as Symbol[]).map(s => { const d = bars(s, '1D'); const l = d.close.length - 1; const c = (d.close[l]! / d.open[0]! - 1) * 100; return el('div', 'sc-02-watch', el('span', '', s), el('span', '', fmt(d.close[l]!)), el('span', c >= 0 ? 'sc-02-up' : 'sc-02-down', `${c.toFixed(2)}%`)); }));
  ctx.root.append(top, el('div', 'sc-02-body',
    el('main', 'sc-02-panes', el('div', 'sc-02-legend', title, readout), candleHost, el('p', 'sc-02-pane-label', 'MA 9 · MA 21 overlay on close'), maHost, el('p', 'sc-02-pane-label', 'Volume'), volHost),
    side));
  draw();
  return () => charts.run();
}

const showcase: ShowcaseDefinition = {
  id: '02',
  title: 'TradingView — Pro Market Terminal',
  lede: 'A dark trading terminal: candles, moving averages and volume with a live OHLC readout.',
  pages: [{ id: 'chart', title: 'Chart', summary: 'Switch symbols and ranges; every pane follows.', render: terminal }],
};
export default showcase;
