// Delivery Ops (logistics). Two pages crossfiltered by `depot`: the depot network (geoBubble + hour×weekday
// heatmap + late-deliveries bar) and route analysis, where brushing a stop-count range on the bar chart brushes
// the parallel coordinates and the tree shows the depot's route hierarchy.
import { bar, heatmap, parallel, tooltip, tree, type ShellChartBase } from 'axylo';
import { brush } from 'axylo/features/brush';
import { geoBubble } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { actionButton, disposer, el, filterBar, filterRow, fmt, grid, kpiStrip, panel, remountOnFilter, type PageContext, type ShowcaseDefinition } from '../../shell/kit.ts';
import { values } from '../../data/datasets.ts';
import { CENTROIDS, REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS, type RegionId } from '../../data/geo-topology.ts';
import { rng, round } from '../../data/rng.ts';

type Chart = ShellChartBase<never, unknown>;
const cast = (c: unknown): Chart => c as Chart;
const pointField = (detail: unknown, key: string): string | null => {
  const p = detail && typeof detail === 'object' ? (detail as { point?: unknown }).point : undefined;
  const v = p && typeof p === 'object' ? (p as Record<string, unknown>)[key] : undefined;
  return typeof v === 'string' ? v : null;
};

const DEPOTS = REGIONS.map((r, i) => ({ id: `depot-${r.id}`, region: r.id as RegionId, name: `${r.name} depot`, parcels: 1800 + i * 420 + (i % 2) * 650 }));
const pickDepot = (ctx: PageContext) => DEPOTS.find(dp => dp.id === ctx.filter.depot);
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'depot', 'Depot', DEPOTS.map(dp => ({ value: dp.id, label: dp.name }))));
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const SLOTS = ['06–09', '09–12', '12–15', '15–18', '18–21'];

function networkPage(ctx: PageContext): () => void {
  const d = disposer();
  const depot = pickDepot(ctx);
  const idx = depot ? DEPOTS.indexOf(depot) : -1;
  const map = panel('Depots by daily parcels', 'Bubble area = parcels per day · select a depot to filter', 'tall');
  const load = panel('Parcels by weekday and slot', `${depot?.name ?? 'Whole network'} · thousands of parcels`);
  const late = panel('Late deliveries by depot', '% delivered after the promised slot · select a bar to filter');
  const gb = geoBubble(map.host, {
    label: 'Daily parcels by depot', topology: TOPOLOGY, topologyOptions: TOPOLOGY_OPTIONS,
    data: DEPOTS.map(dp => ({ id: dp.id, name: dp.name, lon: CENTROIDS[dp.region][0], lat: CENTROIDS[dp.region][1], value: dp.parcels })),
  }, { features: [tooltip()] });
  const scale = depot ? depot.parcels / 1000 : DEPOTS.reduce((s, dp) => s + dp.parcels, 0) / 1000;
  const next = rng(1515 + idx);
  // Morning and late-afternoon slots peak; Saturday runs at about half volume.
  const shape = [0.16, 0.24, 0.2, 0.26, 0.14];
  const cells = DAYS.flatMap((_, r) => SLOTS.map((_s, c) => round(scale * shape[c]! * (r === 5 ? 0.5 : 1) * (0.9 + next() * 0.2), 2)));
  const hm = heatmap(load.host, { label: 'Parcels by weekday and slot (thousands)', rows: DAYS.length, cols: SLOTS.length, xLabels: SLOTS, yLabels: DAYS, values: cells }, { features: [tooltip()] });
  const lateRates = values(DEPOTS.length, 3, 14, 1516);
  const b = bar(late.host, { label: 'Late deliveries (%)', categories: DEPOTS.map(dp => dp.name), series: [{ name: 'Late (%)', values: lateRates }] }, { features: [tooltip()] });
  d.add(gb); d.add(hm); d.add(b);
  const sync = createSyncGroup();
  for (const c of [gb, hm, b]) sync.add(cast(c));
  d.add(() => sync.destroy());
  const toggle = (id: string | undefined) => { if (id) ctx.setFilter('depot', id === ctx.filter.depot ? null : id); };
  gb.on('select', det => toggle(pointField(det, 'id') ?? undefined));
  b.on('select', det => toggle(DEPOTS.find(dp => dp.name === pointField(det, 'category'))?.id));
  hm.on('select', det => { load.status.textContent = det ? `${pointField(det, 'rowLabel') ?? ''} ${pointField(det, 'colLabel') ?? ''}: ${hm.readout()?.text ?? ''}` : ''; });
  late.status.textContent = depot ? `${depot.name}: ${lateRates[idx]}% late` : '';
  const kpis = kpiStrip([
    { label: 'Parcels / day', value: fmt.int.format(scale * 1000) },
    { label: 'Depots', value: String(depot ? 1 : DEPOTS.length) },
    { label: 'Late rate', value: `${depot ? lateRates[idx] : Math.round(lateRates.reduce((s, v) => s + v, 0) / lateRates.length)}%`, delta: 'Target 5%', trend: 'down' },
  ]);
  ctx.root.append(filters(ctx), kpis.root, grid(1, map.root), grid(2, load.root, late.root));
  return d.run;
}

const ROUTES_PER_DEPOT = 8;

function routesPage(ctx: PageContext): () => void {
  const d = disposer();
  const depot = pickDepot(ctx);
  const depots = depot ? [depot] : DEPOTS;
  const next = rng(1530 + (depot ? DEPOTS.indexOf(depot) : 0));
  const names: string[] = [], groups: string[] = [];
  const stops: number[] = [], km: number[] = [], hours: number[] = [], onTime: number[] = [];
  for (const dp of depots) for (let r = 0; r < ROUTES_PER_DEPOT; r++) {
    const s = Math.round(40 + next() * 110);
    names.push(`${dp.region}-${String(r + 1).padStart(2, '0')}`);
    groups.push(dp.name);
    stops.push(s);
    km.push(round(30 + s * (0.5 + next() * 0.6), 1));
    hours.push(round(s * 0.055 + next() * 1.5, 1));
    onTime.push(round(98 - s * 0.06 - next() * 6, 1));
  }
  const dims = [{ label: 'Stops', values: stops }, { label: 'Distance (km)', values: km }, { label: 'Shift (h)', values: hours }, { label: 'On time (%)', values: onTime }];
  const coords = panel('Route profiles', `${names.length} routes · each line is a route; brush the stops chart to narrow them`, 'tall');
  const stopsCard = panel('Stops per route', 'Brush vertically to keep routes with that many stops');
  const hier = panel('Route hierarchy', 'Depot → shift → route · arrows move, Enter selects');
  const options = (range: readonly [number, number] | null) => ({ label: 'Route profiles', names, groups, dimensions: dims, ...(range ? { brushes: { 0: range } } : {}) });
  const pc = parallel(coords.host, options(null), { features: [tooltip()] });
  const b = bar(stopsCard.host, { label: 'Stops per route', categories: names, series: [{ name: 'Stops', values: stops }] }, {
    features: [tooltip(), brush({ axis: 'y', mode: 'select', onChange: r => {
      const range = r?.y ? ([Math.min(r.y[0], r.y[1]), Math.max(r.y[0], r.y[1])] as const) : null;
      pc.update(options(range));
      const kept = range ? stops.filter(s => s >= range[0] && s <= range[1]).length : stops.length;
      stopsCard.status.textContent = range ? `${kept} routes with ${Math.round(range[0])}–${Math.round(range[1])} stops` : '';
    } })],
  });
  const t = tree(hier.host, { label: 'Route hierarchy', data: {
    id: 'network', label: depot?.name ?? 'Network',
    children: depots.map(dp => ({ id: dp.id, label: dp.name, children: ['Early', 'Late'].map((shift, si) => ({
      id: `${dp.id}-${shift.toLowerCase()}`, label: `${shift} shift`,
      children: names.flatMap((n, i) => (groups[i] === dp.name && i % 2 === si ? [{ id: `${dp.id}-${n}`, label: n, value: stops[i]! }] : [])),
    })) })),
  } }, { features: [tooltip()] });
  d.add(pc); d.add(b); d.add(t);
  const sync = createSyncGroup();
  for (const c of [pc, b, t]) sync.add(cast(c));
  d.add(() => sync.destroy());
  stopsCard.actions.append(actionButton('Clear brush', () => b.brush.clear()));
  pc.on('select', det => { coords.status.textContent = det ? `Route ${pointField(det, 'name') ?? ''}: ${pc.readout()?.text ?? ''}` : ''; });
  t.on('select', det => {
    const id = pointField(det, 'id');
    const hit = DEPOTS.find(dp => dp.id === id);
    if (hit && !depot) ctx.setFilter('depot', hit.id);
    else hier.status.textContent = det ? t.readout()?.text ?? '' : '';
  });
  ctx.root.append(filters(ctx), grid(1, coords.root), grid(2, stopsCard.root, hier.root), el('p', 'g-note', 'Selecting a depot node in the tree filters both pages to that depot.'));
  return d.run;
}

const showcase: ShowcaseDefinition = {
  id: '15',
  title: 'Delivery Ops',
  lede: 'Last-mile parcel delivery across six regional depots: volume, timing, lateness and route efficiency, crossfiltered by depot.',
  pages: [
    { id: 'network', title: 'Depot network', summary: 'Select a depot on the map or in the lateness bars; the weekday heatmap and KPIs follow.', render: ctx => remountOnFilter(ctx, networkPage) },
    { id: 'routes', title: 'Routes', summary: 'Brush a stop-count range to narrow the parallel route profiles; the tree groups routes by depot and shift.', render: ctx => remountOnFilter(ctx, routesPage) },
  ],
};
export default showcase;
