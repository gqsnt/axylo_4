import { bullet, candlestick, cartesian, heatmap, line, tooltip, waterfall, zoom } from 'axylo';
import { brush } from 'axylo/features/brush';
import { annotations } from 'axylo/features/chrome';
import { crosshair } from 'axylo/features/crosshair';
import { createSyncGroup } from 'axylo/sync';
import { priceCandles, values } from '../../data/datasets.ts';
import { isoDay } from '../../data/rng.ts';
import {
  actionButton,
  disposer,
  filterBar,
  filterRow,
  fmt,
  grid,
  kpiStrip,
  panel,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const instruments = [
  { value: 'equity', label: 'Equity', name: 'Equity index', seed: 22, price: 178 },
  { value: 'rates', label: 'Rates', name: 'Treasury futures', seed: 56, price: 112 },
  { value: 'energy', label: 'Energy', name: 'Crude futures', seed: 82, price: 73 },
];
const composite = { name: 'Desk composite', seed: 49, price: 100 };
const instrument = (ctx: PageContext) =>
  instruments.find((item) => item.value === ctx.filter.instrument) ?? composite;
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'instrument', 'Asset', instruments));
const session = (day: number) => isoDay(Math.round(day)).slice(5);
const usd = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 2,
});

function prices(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const selected = instrument(ctx);
  const ohlc = priceCandles(42, selected.seed, selected.price);
  const rebased = ohlc.close.map((close) => (100 * close) / ohlc.open[0]!);
  const price = panel(
    'Daily trade range',
    'Open, high, low and close · drag to zoom both charts',
    'tall',
  );
  const returns = panel(
    'Performance since opening',
    'Index rebased to 100 at the first session open',
  );
  const kpis = kpiStrip([
    { label: 'Coverage', value: selected.name },
    { label: 'Latest close', value: usd.format(ohlc.close[ohlc.close.length - 1]!) },
    { label: 'Window return', value: fmt.pct.format(rebased[rebased.length - 1]! / 100 - 1) },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(1, price.root, returns.root));

  const candles = candlestick(
    price.host,
    {
      label: 'Daily trade range in USD',
      ...ohlc,
      xAxis: { label: 'Session', format: session },
      yAxis: { label: 'USD', format: usd.format },
    },
    {
      features: [
        tooltip(),
        crosshair({ snap: true }),
        zoom({ requireModifier: true }),
        brush({ mode: 'zoom' }),
      ],
    },
  );
  const performance = line(
    returns.host,
    {
      label: 'Indexed closing performance',
      data: { x: ohlc.x, series: [{ name: selected.name, values: rebased }] },
      xAxis: { label: 'Session', format: session },
      yAxis: { label: 'Index' },
      yDomain: [Math.min(100, ...rebased) - 3, Math.max(100, ...rebased) + 3],
    },
    {
      features: [
        tooltip(),
        crosshair({ snap: true }),
        zoom({ requireModifier: true }),
        annotations({ items: [{ kind: 'line', axis: 'y', value: 100, label: 'Opening level' }] }),
      ],
    },
  );

  const sync = createSyncGroup();
  sync.add(candles);
  sync.add(performance);
  onCleanup.add(candles);
  onCleanup.add(performance);
  onCleanup.add(sync);
  price.actions.append(
    actionButton('Reset window', () => {
      candles.brush.clear();
      candles.zoom.reset();
    }),
  );
  return onCleanup.run;
}

function execution(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const selected = instrument(ctx);
  const tape = priceCandles(20, selected.seed, selected.price);
  const day = Array.from(tape.x, session);
  const venues = ['Central book', 'Block desk', 'Auction'];
  const costs = values(venues.length * tape.x.length, -9, 16, selected.seed);
  const activity = panel(
    'Turnover and contracts',
    'Volume bars with a logarithmic USD turnover axis on the right',
    'tall',
  );
  const fills = panel(
    'Execution slippage by venue',
    'Basis points versus arrival price · focus a cell and press Enter to inspect its session',
  );
  ctx.root.append(filters(ctx), grid(1, activity.root, fills.root));

  const combo = cartesian(
    activity.host,
    {
      label: 'Session contracts and gross USD turnover',
      xAxis: { label: 'Session', format: session },
      yAxis: { label: 'Contracts' },
      yRightAxis: { label: 'Turnover (USD, log)', format: fmt.money.format },
      yRightScale: 'log',
      layers: [
        { kind: 'bar', name: 'Contracts', x: tape.x, y: tape.volume },
        {
          kind: 'line',
          name: 'Turnover',
          x: tape.x,
          y: tape.close.map((close, i) => close * tape.volume[i]! * 100),
          yAxis: 'right',
        },
      ],
    },
    { features: [tooltip(), crosshair({ snap: true }), zoom({ requireModifier: true })] },
  );
  const slippage = heatmap(fills.host, {
    label: 'Venue slippage in basis points',
    xLabels: day,
    yLabels: venues,
    values: costs,
    color: { scheme: 'diverging', domain: [-18, 18], mid: 0 },
  });

  const reset = () => {
    combo.zoom.reset();
    activity.status.textContent = '';
  };
  onCleanup.add(combo);
  onCleanup.add(slippage);
  onCleanup.add(
    slippage.on('select', (detail) => {
      const cell = detail ? slippage.readout()?.point : undefined;
      if (!cell || cell.value === null) {
        reset();
        return;
      }
      combo.zoom.setDomain([Math.max(0, cell.col - 2), Math.min(tape.x.length - 1, cell.col + 2)]);
      activity.status.textContent = `${cell.colLabel} · ${cell.rowLabel} · ${cell.value} bp slippage`;
    }),
  );
  activity.actions.append(actionButton('Reset window', reset));
  return onCleanup.run;
}

function risk(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const selected = instrument(ctx);
  const [mark = 0, carry = 0, fees = 0, hedge = 0] = values(4, 12, 35, selected.seed);
  const realized = mark + carry - fees - hedge;
  const riskUsed = 38 + Math.abs(realized);
  const bridge = panel(
    'Session P&L attribution',
    'Mark-to-market, carry, fees and hedging · USD thousands',
  );
  const limit = panel(
    'Intraday limit utilisation',
    'Risk capital in USD thousands · marker shows the desk limit',
  );
  ctx.root.append(
    filters(ctx),
    kpiStrip([
      { label: 'Net session P&L', value: fmt.money.format(realized * 1000) },
      { label: 'Limit headroom', value: fmt.money.format((90 - riskUsed) * 1000) },
    ]).root,
    grid(2, bridge.root, limit.root),
  );

  onCleanup.add(
    waterfall(bridge.host, {
      label: 'Session P&L bridge in USD thousands',
      steps: [
        { label: 'Mark', value: mark },
        { label: 'Carry', value: carry },
        { label: 'Fees', value: -fees },
        { label: 'Hedge', value: -hedge },
        { label: 'Net', kind: 'total' },
      ],
    }),
  );
  onCleanup.add(
    bullet(limit.host, {
      label: 'Risk capital versus desk limit',
      value: riskUsed,
      target: 90,
      ranges: [45, 75, 90],
      max: 110,
      unit: 'k USD',
    }),
  );
  limit.status.textContent = `${fmt.pct.format(riskUsed / 90)} of limit · includes a USD 38,000 base charge`;
  return onCleanup.run;
}

export default {
  id: '02',
  title: 'Trading Desk',
  lede: 'Review session pricing, venue execution and risk capital for the same instrument.',
  pages: [
    {
      id: 'prices',
      title: 'Price action',
      summary:
        'Inspect the same session on both charts. Drag across the candles to zoom, or focus a chart and scroll.',
      render: (ctx) => remountOnFilter(ctx, prices),
    },
    {
      id: 'execution',
      title: 'Execution',
      summary: 'Select a slippage cell to narrow turnover and contract volume to nearby sessions.',
      render: (ctx) => remountOnFilter(ctx, execution),
    },
    {
      id: 'risk',
      title: 'Desk risk',
      summary:
        'Reconcile the session result and see how its magnitude contributes to the capital limit.',
      render: (ctx) => remountOnFilter(ctx, risk),
    },
  ],
} satisfies ShowcaseDefinition;
