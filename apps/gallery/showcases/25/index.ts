// Telecom Capacity (network). Page 1: inter-exchange traffic (chord) and the backbone topology (graph), filtered
// by a shared `exchange` key. Page 2: hourly utilisation (line) synced with an hour × link heatmap; hovering
// either shows a shared crosshair hour through the sync group.
import { chord, graph, heatmap, line, tooltip, type ShellChartBase } from 'axylo';
import { crosshair } from 'axylo/features/crosshair';
import { createSyncGroup } from 'axylo/sync';
import { disposer, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { matrix, network, slug, values } from '../../data/datasets.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;

const EXCHANGES = ['Core-A', 'Harbour', 'Airport', 'Uptown', 'Riverside'];
const exchangeChoices = EXCHANGES.map(e => ({ value: slug(e), label: e }));
const TRAFFIC = matrix(EXCHANGES.length, 251);
const HOURS = 24;
const hourLabel = (h: number) => `${String(Math.round(h) % 24).padStart(2, '0')}:00`;

const selected = (ctx: PageContext): number => EXCHANGES.findIndex(e => slug(e) === ctx.filter.exchange);

function trafficPage(ctx: PageContext): () => void {
  const d = disposer();
  const sel = selected(ctx);
  const ch = panel('Inter-exchange traffic', 'Gbit/s between exchanges at the evening busy hour', 'tall');
  const gr = panel('Backbone topology', 'Fibre links weighted by spare wavelengths');
  const outbound = (i: number) => TRAFFIC[i]!.reduce((s, v) => s + v, 0);
  const kpis = kpiStrip([
    { label: 'Busy-hour traffic', value: `${fmt.int.format(TRAFFIC.flat().reduce((s, v) => s + v, 0))} Gbit/s` },
    { label: sel >= 0 ? `${EXCHANGES[sel]} outbound` : 'Exchanges', value: sel >= 0 ? `${outbound(sel)} Gbit/s` : String(EXCHANGES.length) },
  ]);
  // Filtering keeps the chosen exchange's row and column so its flows stay readable against the rest.
  const m = sel < 0 ? TRAFFIC : TRAFFIC.map((row, i) => row.map((v, j) => (i === sel || j === sel ? v : 0)));
  const net = network(EXCHANGES, 252);
  const edges = sel < 0 ? net.edges : net.edges.filter(e => e.source === slug(EXCHANGES[sel]!) || e.target === slug(EXCHANGES[sel]!));
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = cast(chord(ch.host, { label: 'Inter-exchange traffic (Gbit/s)', labels: EXCHANGES, matrix: m }, { features: [tooltip()] }));
  const b = cast(graph(gr.host, { label: 'Backbone topology', nodes: net.nodes, edges }, { features: [tooltip()] }));
  for (const c of [a, b]) { d.add(c); sync.add(c); }
  b.on('focus', () => { gr.status.textContent = b.readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'exchange', 'Exchange', exchangeChoices)), kpis.root, grid(2, ch.root, gr.root));
  return d.run;
}

function utilisationPage(ctx: PageContext): () => void {
  const d = disposer();
  const sel = selected(ctx);
  const names = sel < 0 ? EXCHANGES : [EXCHANGES[sel]!];
  const util = panel('Uplink utilisation', '% of capacity by hour · crosshair shared with the heatmap', 'tall');
  const heat = panel('Utilisation by hour and exchange', '% of capacity; darker is busier');
  const x = Float64Array.from({ length: HOURS }, (_, h) => h);
  const series = names.map(n => {
    const k = EXCHANGES.indexOf(n);
    const noise = values(HOURS, -4, 4, 260 + k);
    return { name: n, values: Float64Array.from(x, h => Math.round(45 + k * 4 + 28 * Math.sin((Math.PI * (h - 8)) / 12) + noise[h]!)) };
  });
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = line(util.host, { label: 'Uplink utilisation (%)', data: { x, series }, xAxis: { label: 'Hour', format: hourLabel }, yAxis: { label: '%' } }, { features: [tooltip(), crosshair()] });
  const cells: number[] = [];
  for (const s of series) for (let h = 0; h < HOURS; h++) cells.push(s.values[h]!);
  const b = cast(heatmap(heat.host, { label: 'Utilisation by hour (%)', rows: series.length, cols: HOURS, xLabels: Array.from(x, hourLabel), yLabels: names, values: cells }, { features: [tooltip()] }));
  for (const c of [cast(a), b]) { d.add(c); sync.add(c); }
  a.on('focus', () => { util.status.textContent = a.readout()?.text ?? ''; });
  const peak = Math.max(...cells);
  heat.status.textContent = `Peak ${peak}% ${peak >= 80 ? '· above the 80% upgrade trigger' : '· below the 80% upgrade trigger'}`;
  ctx.root.append(filterRow(filterBar(ctx, 'exchange', 'Exchange', exchangeChoices)), grid(1, util.root), grid(1, heat.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '25',
  title: 'Telecom Capacity',
  lede: 'Busy-hour traffic between five metro exchanges and the uplinks that carry it.',
  pages: [
    { id: 'traffic', title: 'Traffic & topology', summary: 'Pick an exchange to isolate its flows in the chord and its links in the backbone graph.', render: ctx => remountOnFilter(ctx, trafficPage) },
    { id: 'utilisation', title: 'Utilisation', summary: 'Hover the line: the synced heatmap follows the same hour.', render: ctx => remountOnFilter(ctx, utilisationPage) },
  ],
};
export default showcase;
