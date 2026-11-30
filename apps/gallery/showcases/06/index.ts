import { area, line, waterfall } from 'axylo';
import { choropleth } from '@axylo/geo';
import { createSyncGroup } from 'axylo/sync';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS } from '../../data/geo-topology.ts';
import { isoDay, rng } from '../../data/rng.ts';
import {
  disposer,
  el,
  filterRow,
  fmt,
  grid,
  kpiStrip,
  panel,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const days = 14;
const day = Float64Array.from({ length: days }, (_, i) => i);
const dateLabel = (index: number) => isoDay(Math.round(index)).slice(5);
const basinNames = [
  'Alder Headwaters',
  'Mill Creek',
  'Granite Fork',
  'Lower Cedar',
  'Marsh Run',
  'Pine Valley',
];
const basins = REGIONS.map(({ id }, i) => {
  const next = rng(601 + i);
  const rain = Float64Array.from(day, (d) =>
    Math.round(1 + next() * 3 + Math.max(0, 13 - Math.abs(d - (8 + (i % 3))) * 5)),
  );
  const natural = Float64Array.from(
    rain,
    (mm, d) => Math.round((9 + mm * 0.8 + (rain[d - 1] ?? 0) * 0.7 + i) * 10) / 10,
  );
  const transfer = Float64Array.from(day, (d) => 2 + i * 0.2 + (d % 4 === 0 ? 3 : 0));
  const release = Float64Array.from(
    natural,
    (inflow, d) => Math.round((4 + d * 0.2 + 0.37 * inflow) * 10) / 10,
  );
  return {
    value: id,
    label: basinNames[i]!,
    rain,
    natural,
    transfer,
    release,
    opening: 210 + 25 * i,
  };
});

type Column = 'rain' | 'natural' | 'transfer' | 'release';
const sum = (values: Float64Array) => values.reduce((a, b) => a + b, 0);
const combine = (scope: readonly (typeof basins)[number][], field: Column) =>
  Float64Array.from(day, (index) =>
    scope.reduce((total, basin) => total + basin[field][index]!, 0),
  );
const topology = {
  ...TOPOLOGY,
  objects: {
    regions: {
      type: 'GeometryCollection',
      geometries: basins.map(({ value, label }, i) => ({
        type: 'Polygon',
        id: value,
        properties: { name: label },
        arcs: [[i]],
      })),
    },
  },
};

function filters(ctx: PageContext, onCleanup: ReturnType<typeof disposer>): HTMLElement {
  const all = el('option', '', 'All sub-basins');
  all.value = '';
  const select = el('select', 'g-btn', all);
  select.dataset.value = 'basin-menu';
  for (const basin of basins) {
    const option = el('option', '', basin.label);
    option.value = basin.value;
    select.append(option);
  }
  const update = () => {
    select.value = basins.find((basin) => basin.value === ctx.filter.basin)?.value ?? '';
  };
  const change = () => ctx.setFilter('basin', select.value || null);
  select.addEventListener('change', change);
  onCleanup.add(() => select.removeEventListener('change', change));
  onCleanup.add(ctx.onFilter(update));
  update();
  return filterRow(el('label', 'g-filter', el('span', 'g-filter-label', 'Sub-basin'), select));
}

// The release reference is rendered ahead of time with @axylo/ssr renderCompactToString.
// It uses combine(basins, 'release'), a 224 × 72 canvas, and a fixed 0–130 ML/day domain.
const baselineSvg =
  '<svg class="axylo axylo-compact" role="img" aria-label="Daily watershed releases" viewBox="0 0 224 72" width="224" height="72" xmlns="http://www.w3.org/2000/svg"><path fill="none" stroke="#557bd0" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" d="M0.8,41.7L17.9,39L35,38.2L52.1,38.1L69.2,37.2L86.3,36.3L103.4,35L120.6,31.4L137.7,24.7L154.8,18L171.9,17.8L189,23.4L206.1,28L223.3,30.3"/></svg>';

function monitoring(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const map = panel(
    'Rainfall across the watershed',
    'Accumulated rainfall in millimetres · focus a sub-basin and press Enter to inspect it',
  );
  const history = panel(
    'Daily precipitation',
    'Average millimetres per gauge in the selected sub-basin or across the watershed',
  );
  ctx.root.append(filters(ctx, onCleanup), grid(2, map.root, history.root));

  const readings = new Map(basins.map((basin) => [basin.value, sum(basin.rain)]));
  const precipitationMap = choropleth(map.host, {
    label: 'Sub-basin rainfall totals',
    topology,
    topologyOptions: TOPOLOGY_OPTIONS,
    values: readings,
    valueLabel: 'Rainfall (mm)',
  });
  const historyOptions = (selection?: string) => {
    const basin = basins.find((item) => item.value === selection);
    const values = basin ? basin.rain : combine(basins, 'rain').map((mm) => mm / basins.length);
    return {
      label: `Daily precipitation · ${basin?.label ?? 'Watershed mean'}`,
      data: { x: day, series: [{ name: basin?.label ?? 'Watershed mean', values }] },
      xAxis: { label: 'Date', format: dateLabel },
      yAxis: { label: 'Rainfall (mm)', format: fmt.num.format },
      yDomain: [0, 20] as const,
    };
  };
  const trace = line(history.host, historyOptions(ctx.filter.basin));
  const updateStatus = () => {
    const basin = basins.find((item) => item.value === ctx.filter.basin);
    history.status.textContent = basin
      ? `${basin.label} · ${readings.get(basin.value)} mm over 14 days`
      : 'Mean of the six sub-basin gauges';
  };
  updateStatus();

  onCleanup.add(precipitationMap);
  onCleanup.add(trace);
  onCleanup.add(
    ctx.onFilter((filter) => {
      trace.update(historyOptions(filter.basin));
      updateStatus();
    }),
  );
  onCleanup.add(
    precipitationMap.on('select', (detail) => {
      const id = detail ? precipitationMap.readout()?.point.id : undefined;
      if (id) ctx.setFilter('basin', ctx.filter.basin === id ? null : id);
    }),
  );
  return onCleanup.run;
}

function waterBudget(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const basin = basins.find((item) => item.value === ctx.filter.basin);
  const scope = basin ? [basin] : basins;
  const natural = combine(scope, 'natural');
  const transfer = combine(scope, 'transfer');
  const release = combine(scope, 'release');
  const opening = scope.reduce((total, item) => total + item.opening, 0);
  const evaporation = scope.length * days * 1.2;
  const closing = opening + sum(natural) + sum(transfer) - sum(release) - evaporation;

  const inflow = panel(
    'Daily inflows by source',
    'Tributary runoff and managed transfers · ML per day',
    'tall',
  );
  const discharge = panel(
    'Controlled releases',
    'ML per day · hover either time chart to inspect the same date',
  );
  const budget = panel(
    'Storage reconciliation',
    'Opening storage plus inflows, less releases and evaporation · ML',
  );
  ctx.root.append(
    filters(ctx, onCleanup),
    kpiStrip([
      { label: 'Closing storage', value: `${fmt.int.format(closing)} ML` },
      { label: 'Net storage change', value: `${fmt.int.format(closing - opening)} ML` },
      { label: 'Release total', value: `${fmt.int.format(sum(release))} ML` },
    ]).root,
    grid(1, inflow.root),
    grid(2, discharge.root, budget.root),
  );

  const xAxis = { label: 'Date', format: dateLabel };
  const yAxis = { label: 'ML per day', format: fmt.num.format };
  const incoming = area(inflow.host, {
    label: 'Daily tributary and managed inflow',
    data: {
      x: day,
      series: [
        { name: 'Tributaries', values: natural },
        { name: 'Managed transfers', values: transfer },
      ],
    },
    stacked: true,
    xAxis,
    yAxis,
  });
  const outgoing = line(discharge.host, {
    label: 'Daily controlled release',
    data: { x: day, series: [{ name: 'Release', values: release }] },
    xAxis,
    yAxis,
  });
  const balance = waterfall(budget.host, {
    label: 'Storage balance in megalitres',
    steps: [
      { label: 'Opening', value: opening },
      { label: 'Tributaries', value: sum(natural) },
      { label: 'Transfers', value: sum(transfer) },
      { label: 'Releases', value: -sum(release) },
      { label: 'Evaporation', value: -evaporation },
      { label: 'Closing', kind: 'total' },
    ],
    yAxis: { label: 'Storage (ML)', format: fmt.int.format },
  });
  const sync = createSyncGroup();
  sync.add(incoming);
  sync.add(outgoing);
  onCleanup.add(incoming);
  onCleanup.add(outgoing);
  onCleanup.add(balance);
  onCleanup.add(sync);

  const snapshot = el('img');
  snapshot.alt =
    'Fourteen-day watershed release reference. Releases rise to a peak following the rain event.';
  snapshot.width = 224;
  snapshot.height = 72;
  snapshot.loading = 'lazy';
  snapshot.src = `data:image/svg+xml,${encodeURIComponent(baselineSvg)}`;
  discharge.root.append(
    el(
      'details',
      'g-note',
      el('summary', '', 'Server-rendered release reference'),
      el(
        'figure',
        'g-note',
        snapshot,
        el('figcaption', '', 'All sub-basins · same 14 days · 0–130 ML per day'),
      ),
    ),
  );
  return onCleanup.run;
}

export default {
  id: '06',
  title: 'Watershed Ops',
  lede: 'Inspect rainfall across six sub-basins and reconcile the water moving into and out of storage.',
  pages: [
    {
      id: 'monitoring',
      title: 'Rainfall monitoring',
      summary: 'Locate the wettest sub-basin and inspect the timing of its rain event.',
      render: monitoring,
    },
    {
      id: 'budget',
      title: 'Water budget',
      summary:
        'Compare linked inflow and release dates, reconcile storage and open the server-rendered watershed reference.',
      render: (ctx) => remountOnFilter(ctx, waterBudget),
    },
  ],
} satisfies ShowcaseDefinition;
