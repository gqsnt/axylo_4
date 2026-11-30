// Port Logistics (shipping). Two crossfiltered pages: the corridor network (geoFlow → sankey → chord) and berth
// operations (arrivals calendar + dwell-time histogram). Selecting a corridor, terminal or trade lane writes the
// shared `terminal` / `origin` filters, which every chart on both pages re-derives from.
import { calendar, chord, histogram, sankey, tooltip, type ShellChartBase } from 'axylo';
import { geoFlow } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { dailyActivity, normalSample } from '../../data/datasets.ts';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';
import { rng } from '../../data/rng.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};

const PORT: RegionId = 'SE';
const ORIGINS: readonly RegionId[] = ['NW', 'NC', 'NE', 'SW', 'SC'];
const TERMINALS = ['Container T1', 'Container T2', 'Bulk pier', 'Ro-Ro deck'];
const DESTS = ['Rail hub', 'Truck gate', 'Barge'];
const regionName = (id: string): string => REGIONS.find(r => r.id === id)?.name ?? id;
const geo = { topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS };

/** Inbound TEU per origin × terminal (thousands); one table drives the map, the sankey and the chord. */
const TEU: readonly (readonly number[])[] = (() => {
  const next = rng(1010);
  return ORIGINS.map(() => TERMINALS.map(() => Math.round(4 + next() * 26)));
})();

const pickTerminal = (ctx: PageContext): number => TERMINALS.indexOf(ctx.filter.terminal ?? '');
const pickOrigin = (ctx: PageContext): number => ORIGINS.indexOf((ctx.filter.origin ?? '') as RegionId);
const toggle = (ctx: PageContext, key: string, value: string | null) => { if (value) ctx.setFilter(key, ctx.filter[key] === value ? null : value); };
const filters = (ctx: PageContext) => filterRow(
  filterBar(ctx, 'origin', 'Origin', ORIGINS.map(id => ({ value: id, label: regionName(id) }))),
  filterBar(ctx, 'terminal', 'Terminal', TERMINALS.map(t => ({ value: t, label: t }))));

function networkPage(ctx: PageContext): () => void {
  const d = disposer();
  const t = pickTerminal(ctx), o = pickOrigin(ctx);
  const keepT = (j: number) => t < 0 || j === t;
  const keepO = (i: number) => o < 0 || i === o;
  const map = panel('Inbound corridors', 'Thousand TEU per quarter into the Southeast port · select a corridor to filter by origin', 'tall');
  const flow = panel('Origin → terminal → hinterland', 'Thousand TEU · select a terminal node to filter');
  const lanes = panel('Terminal transshipment', 'Boxes moved between terminals · select a group to filter');
  const corridorTotals = ORIGINS.map((_, i) => TERMINALS.reduce((s, _t, j) => s + (keepT(j) ? TEU[i]![j]! : 0), 0));
  const m = geoFlow(map.host, {
    label: 'Inbound corridors (k TEU)', ...geo,
    flows: ORIGINS.flatMap((id, i) => (keepO(i) ? [{ from: id, to: PORT, value: corridorTotals[i]! }] : [])),
  }, { features: [tooltip()] });
  const links = [
    ...ORIGINS.flatMap((id, i) => TERMINALS.flatMap((term, j) => (keepO(i) && keepT(j) ? [{ source: regionName(id), target: term, value: TEU[i]![j]! }] : []))),
    ...TERMINALS.flatMap((term, j) => {
      if (!keepT(j)) return [];
      const total = ORIGINS.reduce((s, _id, i) => s + (keepO(i) ? TEU[i]![j]! : 0), 0);
      const rail = Math.round(total * 0.45), truck = Math.round(total * 0.4);
      return [{ source: term, target: DESTS[0]!, value: rail }, { source: term, target: DESTS[1]!, value: truck }, { source: term, target: DESTS[2]!, value: total - rail - truck }];
    }),
  ];
  const s = sankey(flow.host, { label: 'Origin to hinterland flow (k TEU)', links }, { features: [tooltip()] });
  const next = rng(1011);
  const shuttle = TERMINALS.map((_, i) => TERMINALS.map((_u, j) => (i === j ? 0 : Math.round((2 + next() * 9) * (o < 0 ? 1 : 0.4)))));
  const c = chord(lanes.host, { label: 'Inter-terminal transshipment (k TEU)', labels: TERMINALS, matrix: shuttle }, { features: [tooltip()] });
  d.add(m); d.add(s); d.add(c);
  const sync = createSyncGroup();
  for (const x of [m, s, c]) sync.add(cast(x));
  d.add(() => sync.destroy());
  m.on('select', det => toggle(ctx, 'origin', pointField(det, 'from')));
  s.on('select', det => { const label = pointField(det, 'label'); if (label && TERMINALS.includes(label)) toggle(ctx, 'terminal', label); else flow.status.textContent = det ? s.readout()?.text ?? '' : ''; });
  c.on('select', det => { if (pointField(det, 'kind') === 'group') toggle(ctx, 'terminal', pointField(det, 'label')); else lanes.status.textContent = det ? c.readout()?.text ?? '' : ''; });
  const total = corridorTotals.reduce((a, v, i) => a + (keepO(i) ? v : 0), 0);
  const kpis = kpiStrip([
    { label: 'Inbound volume', value: `${fmt.int.format(total)}k TEU` },
    { label: 'Active corridors', value: String(o < 0 ? ORIGINS.length : 1) },
    { label: 'Rail share', value: fmt.pct.format(0.45), delta: 'Target 50%', trend: 'down' },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(1, map.root), grid(2, flow.root, lanes.root));
  return d.run;
}

function berthPage(ctx: PageContext): () => void {
  const d = disposer();
  const t = pickTerminal(ctx), o = pickOrigin(ctx);
  // A narrower filter means fewer vessels and, for the bulk pier, longer stays: the shape shifts, not only the scale.
  const scale = (t < 0 ? 1 : 0.3) * (o < 0 ? 1 : 0.25);
  const base = Math.max(2, Math.round(28 * scale));
  const arrivals = panel('Vessel arrivals', `Calls per day · June–August · ${ctx.filter.terminal ?? 'all terminals'}`);
  const dwell = panel('Container dwell time', 'Hours from discharge to gate-out · select a day to read it alongside');
  const cal = calendar(arrivals.host, { label: 'Vessel calls per day', entries: dailyActivity(92, base, 1020 + Math.max(t, 0)) }, { features: [tooltip()] });
  const meanHours = TERMINALS[t] === 'Bulk pier' ? 96 : 62;
  const h = histogram(dwell.host, { label: 'Dwell time (hours)', values: normalSample(Math.max(120, Math.round(1600 * scale)), meanHours, 18, 1021 + Math.max(o, 0)) }, { features: [tooltip()] });
  d.add(cal); d.add(h);
  const sync = createSyncGroup();
  sync.add(cast(cal)); sync.add(cast(h));
  d.add(() => sync.destroy());
  cal.on('select', det => { arrivals.status.textContent = det ? `Day ${pointField(det, 'date') ?? ''}: ${cal.readout()?.text ?? ''}` : ''; });
  h.on('select', det => { dwell.status.textContent = det ? `Bin: ${h.readout()?.text ?? ''}` : ''; });
  ctx.root.append(filters(ctx), grid(2, arrivals.root, dwell.root), el('p', 'g-note', 'Filters set on the corridor page carry over here and into the URL.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '10',
  title: 'Port Logistics',
  lede: 'Inbound corridors, terminal flows and berth operations at a regional container port, crossfiltered by origin and terminal.',
  pages: [
    { id: 'network', title: 'Corridor network', summary: 'Select a corridor on the map, a terminal in the sankey or a group in the chord: all three charts follow.', render: ctx => remountOnFilter(ctx, networkPage) },
    { id: 'berths', title: 'Berth operations', summary: 'Daily vessel calls and container dwell time for the filtered origin and terminal.', render: ctx => remountOnFilter(ctx, berthPage) },
  ],
};
export default showcase;
