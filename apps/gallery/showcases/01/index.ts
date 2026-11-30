// Template A — Grid Dispatch (energy). Three pages, each with >= 2 coordinated primary charts, one shared
// `region` filter carried across pages in the URL, and the full feature set: stream + pause, brush, zoom,
// crosshair, annotations, legend, keyed sync and export. Charts are linked by sync keys (x = hour), never by
// ordinal position.
import { area, line, tooltip, zoom, stream } from 'axylo';
import { candlestick } from 'axylo/charts/candlestick';
import { cartesian } from 'axylo/charts/cartesian';
import { bullet } from 'axylo/charts/bullet';
import { gauge } from 'axylo/charts/gauge';
import { crosshair } from 'axylo/features/crosshair';
import { brush } from 'axylo/features/brush';
import { annotations, legend } from 'axylo/features/chrome';
import { createSyncGroup } from 'axylo/sync';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { actionButton, disposer, remountOnFilter, el, exportBar, filterBar, filterRow, fmt, grid, kpiStrip, panel, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { generationMix, gridLoad, priceCandles } from '../../data/datasets.ts';
import { REGIONS, type RegionId } from '../../data/geo-topology.ts';

const HOURS = 72;
const DISPATCH: readonly RegionId[] = ['NW', 'NC', 'NE'];
const regionChoices = DISPATCH.map(id => ({ value: id, label: REGIONS.find(r => r.id === id)!.name }));
const hourLabel = (h: number): string => `D${Math.floor(h / 24) + 1} ${String(Math.round(h) % 24).padStart(2, '0')}:00`;
const pickRegions = (ctx: PageContext): readonly RegionId[] => {
  const r = ctx.filter.region as RegionId | undefined;
  return r && DISPATCH.includes(r) ? [r] : DISPATCH;
};
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });

function loadPage(ctx: PageContext): () => void {
  const d = disposer();
  const load = panel('Regional load', 'MW by hour · crosshair, zoom and legend, synced with generation', 'tall');
  const mix = panel('Generation mix', 'Stacked MW · brush an interval to inspect it');
  const kpis = kpiStrip([]);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  let charts: { destroy(): void }[] = [];

  const mountCharts = () => {
    for (const c of charts.splice(0)) { sync.remove(c as Parameters<typeof sync.remove>[0]); c.destroy(); }
    const data = gridLoad(HOURS, pickRegions(ctx));
    const peak = data.series.reduce((m, s) => Math.max(m, ...s.values), 0);
    kpis.set([
      { label: 'Regions', value: String(data.series.length) },
      { label: 'Peak load', value: `${fmt.int.format(peak)} MW`, delta: 'Window max', trend: 'up' },
      { label: 'Hours', value: String(HOURS) },
    ]);
    const a = line(load.host, { label: 'Regional load (MW)', data, xAxis: { label: 'Hour', format: hourLabel }, yAxis: { label: 'MW' } }, {
      features: [tooltip(), crosshair(), zoom({ requireModifier: true }), legend(), annotations({ items: [{ kind: 'line', axis: 'y', value: 600, label: 'Reserve trigger' }, { kind: 'band', axis: 'x', from: 17, to: 21, label: 'Evening peak' }] })],
    });
    const b = area(mix.host, { label: 'Generation mix (MW)', data: generationMix(HOURS), stacked: true }, {
      features: [tooltip(), brush({ mode: 'select', onChange: r => { mix.status.textContent = r?.x ? `Brushed ${hourLabel(r.x[0])} – ${hourLabel(r.x[1])}` : ''; } })],
    });
    sync.add(a);
    sync.add(b);
    load.actions.replaceChildren(exportBar('regional-load', exporters(a)), actionButton('Reset zoom', () => a.zoom.reset()));
    a.on('select', detail => { load.status.textContent = detail ? `Pinned ${a.readout()?.text ?? ''}` : ''; });
    charts = [a, b];
  };
  mountCharts();
  d.add(ctx.onFilter(mountCharts));
  d.add(() => { for (const c of charts.splice(0)) c.destroy(); });
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), kpis.root, grid(1, load.root), grid(1, mix.root));
  return d.run;
}

function livePage(ctx: PageContext): () => void {
  const d = disposer();
  const live = panel('Live frequency-weighted load', 'Streams one virtual hour per tick · pause to inspect', 'tall');
  const meter = panel('System utilisation', 'Share of 1,800 MW capacity at the newest hour');
  const data = gridLoad(48, pickRegions(ctx));
  const chart = line(live.host, { label: 'Live load (MW)', data, xAxis: { label: 'Hour', format: hourLabel } }, { features: [tooltip(), crosshair(), stream({ keep: 96 })] });
  d.add(chart);
  const total = (i: number) => data.series.reduce((s, x) => s + (x.values[i] ?? 0), 0);
  const gaugeOptions = (v: number) => ({ label: 'Utilisation (%)', value: Math.round((v / 1800) * 100), min: 0, max: 100, target: 85, zones: [{ from: 0, to: 70, label: 'Normal' }, { from: 70, to: 90, label: 'Tight' }, { from: 90, to: 100, label: 'Critical' }] });
  const g = gauge(meter.host, gaugeOptions(total(47)), { features: [tooltip()] });
  d.add(g);
  // A fixed virtual clock: tick n appends hour 48 + n with a deterministic wave, never wall time.
  let n = 0;
  let paused = false;
  const tick = () => {
    if (paused) return;
    const h = 48 + n++;
    const ys = data.series.map((_, r) => Math.round(400 + r * 120 + 90 * Math.sin((2 * Math.PI * h) / 24)));
    chart.stream.append(h, ...ys);
    g.update(gaugeOptions(ys.reduce((s, v) => s + v, 0)));
    live.status.textContent = `Hour ${hourLabel(h)} · ${chart.stream.length()} points`;
  };
  const timer = setInterval(tick, 1000);
  d.add(() => clearInterval(timer));
  const pause = actionButton('Pause', () => { paused = !paused; pause.textContent = paused ? 'Resume' : 'Pause'; pause.setAttribute('aria-pressed', String(paused)); }, false);
  live.actions.append(pause);
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), grid(2, live.root, meter.root));
  return d.run;
}

function marketPage(ctx: PageContext): () => void {
  const d = disposer();
  const price = panel('Day-ahead price', '$/MWh candles · brush a range to zoom the volume chart', 'tall');
  const volume = panel('Cleared volume vs price', 'Bars: MWh · line: close price on a right axis');
  const targets = panel('Monthly delivery vs target', 'Delivered GWh against plan');
  const days = 60;
  const ohlc = priceCandles(days);
  const xs = Array.from(ohlc.x);
  const candles = candlestick(price.host, { label: 'Day-ahead price ($/MWh)', x: ohlc.x, open: ohlc.open, high: ohlc.high, low: ohlc.low, close: ohlc.close, volume: ohlc.volume }, {
    features: [tooltip(), crosshair(), brush({ mode: 'select', onChange: r => {
      if (r?.x) combo.zoom.setDomain(r.x); else combo.zoom.reset();
      price.status.textContent = r?.x ? `Days ${Math.round(r.x[0]) + 1}–${Math.round(r.x[1]) + 1} selected` : '';
    } })],
  });
  const combo = cartesian(volume.host, {
    label: 'Cleared volume and close price',
    layers: [
      { kind: 'bar', name: 'Volume (MWh)', x: xs, y: Array.from(ohlc.volume) },
      { kind: 'line', name: 'Close ($/MWh)', x: xs, y: Array.from(ohlc.close), yAxis: 'right' },
    ],
  }, { features: [tooltip(), zoom()] });
  const region = ctx.filter.region as RegionId | undefined;
  const delivered = region ? { NW: 212, NC: 248, NE: 191 }[region as 'NW' | 'NC' | 'NE'] ?? 651 : 651;
  const plan = region ? 230 : 690;
  const b = bullet(targets.host, { label: `Delivered GWh${region ? ` · ${REGIONS.find(r => r.id === region)!.name}` : ''}`, value: delivered, target: plan, ranges: [plan * 0.6, plan * 0.9, plan * 1.2] }, { features: [tooltip()] });
  const sync = createSyncGroup();
  sync.add(candles);
  sync.add(combo);
  d.add(() => sync.destroy());
  d.add(candles); d.add(combo); d.add(b);
  price.actions.append(exportBar('day-ahead-price', exporters(candles)));
  volume.actions.append(actionButton('Reset', () => { candles.brush.clear(); combo.zoom.reset(); }));
  targets.status.textContent = `${fmt.int.format(delivered)} of ${fmt.int.format(plan)} GWh (${fmt.pct.format(delivered / plan)})`;
  ctx.root.append(filterRow(filterBar(ctx, 'region', 'Region', regionChoices)), grid(1, price.root), grid(2, volume.root, targets.root), el('p', 'g-note', 'Region filters the delivery target; prices are system-wide.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '01',
  title: 'Grid Dispatch',
  lede: 'Balancing load, generation and price across three dispatch regions. The region filter follows you across pages.',
  pages: [
    { id: 'load', title: 'Load & generation', summary: 'Hover either chart: the crosshair and active hour are shared. Zoom the load chart with the wheel; brush the mix.', render: loadPage },
    { id: 'live', title: 'Live', summary: 'A virtual clock appends one hour per second; utilisation updates with it. Pause freezes both.', render: ctx => remountOnFilter(ctx, livePage) },
    { id: 'market', title: 'Market', summary: 'Brush the price candles to zoom the volume chart; delivery follows the region filter.', render: ctx => remountOnFilter(ctx, marketPage) },
  ],
};
export default showcase;
