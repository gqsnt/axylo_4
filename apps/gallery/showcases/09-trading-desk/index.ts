// Tier 3 · Medium. A price chart and its volume bars share one sync group; brushing the volume reports the range,
// zoom and crosshair stay aligned. The second page pairs an intraday tick line with a return histogram.
import { bar, candlestick, histogram, line, tooltip, zoom } from 'axylo';
import { brush } from 'axylo/features/brush';
import { crosshair } from 'axylo/features/crosshair';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { normalSample, priceCandles } from '../../data/datasets.ts';

const day = (v: number): string => `Day ${Math.round(v) + 1}`;

function priceVolume(ctx: PageContext): () => void {
  const d = disposer();
  const o = priceCandles(60, 23, 142);
  const price = panel('ACME Corp · daily OHLC', 'USD, last 60 sessions', 'tall');
  const vol = panel('Volume', 'Shares (millions) · drag to select a range', 'short');
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const c = candlestick(price.host, { label: 'ACME daily price (USD)', x: o.x, open: o.open, high: o.high, low: o.low, close: o.close }, { features: [tooltip(), crosshair(), zoom()] });
  const v = bar(vol.host, { label: 'Daily volume (M shares)', categories: Array.from(o.x, day), series: [{ name: 'Volume', values: Array.from(o.volume, x => Math.round(x / 1e4) / 100) }] }, {
    features: [tooltip(), brush({ mode: 'select', onChange: r => { vol.status.textContent = r?.x ? `Selected ${day(r.x[0])} – ${day(r.x[1])}` : ''; } })],
  });
  d.add(c); d.add(v);
  sync.add(c);
  price.actions.append(actionButton('Reset', () => { c.zoom.reset(); v.brush.clear(); }));
  const last = o.close[o.close.length - 1]!;
  const first = o.close[0]!;
  const k = kpiStrip([
    { label: 'Last close', value: `$${last.toFixed(2)}`, delta: `${((last / first - 1) * 100).toFixed(1)}% over 60 days`, trend: last >= first ? 'up' : 'down' },
    { label: '60-day high', value: `$${Math.max(...o.high).toFixed(2)}` },
    { label: '60-day low', value: `$${Math.min(...o.low).toFixed(2)}` },
  ]);
  ctx.root.append(k.root, grid(1, price.root), grid(1, vol.root));
  return d.run;
}

function intraday(ctx: PageContext): () => void {
  const d = disposer();
  const tick = panel('Intraday price', '1-minute ticks, 09:30–16:00', 'tall');
  const dist = panel('Daily return distribution', 'Last 500 sessions, percent');
  const x = Array.from({ length: 390 }, (_, i) => i);
  const px = x.map(i => Math.round((148 + 1.8 * Math.sin(i / 40) + 0.6 * Math.sin(i / 7) + i * 0.004) * 100) / 100);
  const clock = (v: number): string => { const m = 570 + Math.round(v); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
  const l = line(tick.host, { label: 'Intraday price (USD)', data: { x, series: [{ name: 'ACME', values: px }] }, xFormat: clock, yFormat: (v: number) => `$${v.toFixed(2)}` }, { features: [tooltip(), crosshair(), zoom()] });
  const h = histogram(dist.host, { label: 'Daily return (%)', values: normalSample(500, 0.05, 1.4, 9) }, { features: [tooltip()] });
  d.add(l); d.add(h);
  tick.actions.append(actionButton('Reset zoom', () => l.zoom.reset()));
  ctx.root.append(grid(1, tick.root), grid(1, dist.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '09',
  title: 'Equity Price & Volume Desk',
  lede: 'A trader’s single-name view: price and volume in lockstep, then the intraday tape and return risk.',
  pages: [
    { id: 'daily', title: 'Price & volume', summary: 'Zoom the candles; brush a volume range to read its span.', render: priceVolume },
    { id: 'intraday', title: 'Intraday & returns', summary: 'The tape for today and how unusual today’s move is.', render: intraday },
  ],
};
export default showcase;
