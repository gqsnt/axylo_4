// Freight Procurement (procurement). Three pages share a `mode` crossfilter (road / rail / sea): the carrier
// tender (bubble: rate vs on-time, sized by awarded volume; funnel: bids → award), the lane network (geoFlow +
// sankey of tonnage) and the budget (bullets against plan). Every primary chart exports SVG / CSV / PNG.
import { bubble, bullet, funnel, sankey, tooltip, type ShellChartBase } from 'axylo';
import { geoFlow } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { exportPng, exportSvg, toCsv } from 'axylo/export';
import { disposer, exportBar, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { values } from '../../data/datasets.ts';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };
const exporters = (target: Parameters<typeof toCsv>[0]) => ({ svg: () => exportSvg(target), csv: () => toCsv(target), png: () => exportPng(target) });

const MODES = [{ value: 'road', label: 'Road' }, { value: 'rail', label: 'Rail' }, { value: 'sea', label: 'Sea' }];
const modeIndex = (ctx: PageContext): readonly number[] => {
  const i = MODES.findIndex(m => m.value === ctx.filter.mode);
  return i >= 0 ? [i] : [0, 1, 2];
};
const CARRIERS = ['Nordline', 'Pacer', 'Atlas', 'Bluewake', 'Ferro', 'Keel'];
const CARRIER_MODE = [0, 0, 1, 2, 1, 2];
const RATE = values(6, 18, 42, 281); // USD per tonne
const ON_TIME = values(6, 82, 98, 282); // %
const AWARD_KT = values(6, 20, 120, 283);
const LANES: readonly (readonly [RegionId, RegionId, number])[] = [['NW', 'SE', 0], ['NC', 'SW', 0], ['NE', 'SC', 1], ['SW', 'NE', 1], ['SE', 'NW', 2], ['SC', 'NC', 2]];
const LANE_KT = values(6, 30, 160, 284);
const regionName = (id: RegionId) => REGIONS.find(r => r.id === id)!.name;

function tenderPage(ctx: PageContext): () => void {
  const d = disposer();
  const modes = modeIndex(ctx);
  const ids = CARRIERS.map((_, i) => i).filter(i => modes.includes(CARRIER_MODE[i]!));
  const bub = panel('Carrier bids', 'Rate USD/t vs on-time %, area = awarded kt', 'tall');
  const fun = panel('Tender pipeline', 'Bids received → awarded, 2026 cycle');
  const awarded = ids.reduce((s, i) => s + AWARD_KT[i]!, 0);
  const weighted = ids.reduce((s, i) => s + RATE[i]! * AWARD_KT[i]!, 0) / awarded;
  const kpis = kpiStrip([
    { label: 'Carriers', value: String(ids.length) },
    { label: 'Awarded volume', value: `${fmt.int.format(awarded)} kt` },
    { label: 'Weighted rate', value: `${fmt.num.format(weighted)} USD/t`, trend: 'down', delta: 'vs 31 USD/t last cycle' },
  ]);
  const scale = modes.length / 3;
  const of = (m: number, col: readonly number[]) => ids.filter(i => CARRIER_MODE[i] === m).map(i => col[i]!);
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const b = bubble(bub.host, { label: 'Carrier bids', series: modes.map(m => ({ name: MODES[m]!.label, x: of(m, RATE), y: of(m, ON_TIME), size: of(m, AWARD_KT) })) }, { features: [tooltip()] });
  const f = funnel(fun.host, { label: 'Tender pipeline (bids)', stages: [{ name: 'Invited', value: Math.round(84 * scale) }, { name: 'Bid', value: Math.round(57 * scale) }, { name: 'Shortlisted', value: Math.round(21 * scale) }, { name: 'Awarded', value: ids.length }] }, { features: [tooltip()] });
  for (const c of [cast(b), cast(f)]) { d.add(c); sync.add(c); }
  bub.actions.append(exportBar('carrier-bids', exporters(b)));
  fun.actions.append(exportBar('tender-pipeline', exporters(f)));
  cast(b).on('focus', () => { bub.status.textContent = cast(b).readout()?.text ?? ''; });
  ctx.root.append(filterRow(filterBar(ctx, 'mode', 'Mode', MODES)), kpis.root, grid(2, bub.root, fun.root));
  return d.run;
}

function lanesPage(ctx: PageContext): () => void {
  const d = disposer();
  const modes = modeIndex(ctx);
  const lanes = LANES.map((l, i) => ({ from: l[0], to: l[1], mode: l[2], kt: LANE_KT[i]! })).filter(l => modes.includes(l.mode));
  const map = panel('Contracted lanes', 'Annual kt per origin → destination', 'tall');
  const flow = panel('Tonnage by mode and destination', 'kt, origin region → mode → destination region');
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const g = geoFlow(map.host, { label: 'Contracted lanes (kt)', ...geo, flows: lanes.map(l => ({ from: l.from, to: l.to, value: l.kt })) }, { features: [tooltip()] });
  const links = lanes.flatMap(l => [
    { source: `${regionName(l.from)} (origin)`, target: MODES[l.mode]!.label, value: l.kt },
    { source: MODES[l.mode]!.label, target: `${regionName(l.to)} (dest.)`, value: l.kt },
  ]);
  const s = sankey(flow.host, { label: 'Tonnage by mode (kt)', links }, { features: [tooltip()] });
  for (const c of [cast(g), cast(s)]) { d.add(c); sync.add(c); }
  map.actions.append(exportBar('contracted-lanes', exporters(g)));
  flow.actions.append(exportBar('tonnage-flow', exporters(s)));
  map.status.textContent = `${lanes.length} lanes · ${fmt.int.format(lanes.reduce((t, l) => t + l.kt, 0))} kt`;
  ctx.root.append(filterRow(filterBar(ctx, 'mode', 'Mode', MODES)), grid(2, map.root, flow.root));
  return d.run;
}

const SPEND = [4.1, 2.6, 3.3]; // USD M committed per mode
const PLAN = [3.8, 3.0, 3.5];

function budgetPage(ctx: PageContext): () => void {
  const d = disposer();
  const modes = modeIndex(ctx);
  const spend = Math.round(modes.reduce((s, m) => s + SPEND[m]!, 0) * 10) / 10;
  const plan = Math.round(modes.reduce((s, m) => s + PLAN[m]!, 0) * 10) / 10;
  const sp = panel('Committed spend vs plan', 'USD M, fiscal 2026');
  const sv = panel('Negotiated savings vs target', '% below last-cycle rates');
  const savings = Math.round((8.5 - modes.length) * 10) / 10;
  const sync = createSyncGroup();
  d.add(() => sync.destroy());
  const a = bullet(sp.host, { label: 'Committed spend (USD M)', value: spend, target: plan, ranges: [plan * 0.8, plan, plan * 1.15] }, { features: [tooltip()] });
  const b = bullet(sv.host, { label: 'Savings (%)', value: savings, target: 6, ranges: [3, 6, 10] }, { features: [tooltip()] });
  for (const c of [cast(a), cast(b)]) { d.add(c); sync.add(c); }
  sp.actions.append(exportBar('spend-vs-plan', exporters(a)));
  sp.status.textContent = `${fmt.pct.format(spend / plan)} of plan committed`;
  sv.status.textContent = savings >= 6 ? 'Target met' : 'Below target';
  ctx.root.append(filterRow(filterBar(ctx, 'mode', 'Mode', MODES)), grid(2, sp.root, sv.root));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '28',
  title: 'Freight Procurement',
  lede: 'The 2026 freight tender across road, rail and sea: bids, lanes and budget, with exports for the steering pack.',
  pages: [
    { id: 'tender', title: 'Tender', summary: 'Carrier bids against the tender pipeline; the mode filter narrows both.', render: ctx => remountOnFilter(ctx, tenderPage) },
    { id: 'lanes', title: 'Lanes', summary: 'Contracted corridors on the map and the same tonnage as a flow by mode.', render: ctx => remountOnFilter(ctx, lanesPage) },
    { id: 'budget', title: 'Budget', summary: 'Committed spend and negotiated savings against plan.', render: ctx => remountOnFilter(ctx, budgetPage) },
  ],
};
export default showcase;
