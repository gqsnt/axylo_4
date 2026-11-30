import {
  gauge,
  graph,
  heatmap,
  histogram,
  icicle,
  line,
  stream,
  waterfall,
  type HeatmapCell,
  type KeyboardReading,
} from 'axylo';
import { annotations } from 'axylo/features/chrome';
import { interactive } from 'axylo/features/interactive';
import { network, normalSample } from '../../data/datasets.ts';
import { rng } from '../../data/rng.ts';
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

const services = [
  { value: 'gateway', label: 'Gateway', base: 85, coldStart: 42, queue: 24, retries: 18 },
  { value: 'checkout', label: 'Checkout', base: 155, coldStart: 60, queue: 78, retries: 44 },
  { value: 'search', label: 'Search', base: 104, coldStart: 29, queue: 46, retries: 20 },
];
const slo = 250;
const recent = 36;
const filters = (ctx: PageContext) =>
  filterRow(
    filterBar(
      ctx,
      'service',
      'Service',
      services.map((service) => ({
        value: service.value,
        label: service.value === 'gateway' ? 'API' : service.label,
      })),
    ),
  );
const scopedServices = (ctx: PageContext) => {
  const selected = services.find((service) => service.value === ctx.filter.service);
  return selected ? [selected] : services;
};
const minuteLabel = (minute: number) => {
  const whole = Math.round(minute) + 8 * 60;
  return `${String(Math.floor(whole / 60) % 24).padStart(2, '0')}:${String(whole % 60).padStart(2, '0')}`;
};

function live(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const history = panel(
    'Live p95 request latency',
    'One virtual minute per second · 250 ms service objective',
    'tall',
  );
  const headroom = panel(
    'Latest latency budget',
    'Highest current p95 in the active service scope',
  );
  ctx.root.append(filters(ctx), grid(1, history.root), grid(1, headroom.root));

  const watched = scopedServices(ctx);
  const noise = watched.map((service) => rng(401 + service.base));
  const latency = (base: number, minute: number, jitter: number) => {
    const wave = 18 * Math.sin(minute / 7);
    const burst = Math.max(0, 1 - Math.abs((minute % 48) - 28) / 5) * 136;
    return Math.round(base + wave + burst + 15 * jitter);
  };
  const x = Float64Array.from({ length: recent }, (_, minute) => minute);
  const series = watched.map((service) => ({
    name: service.label,
    values: new Float64Array(recent),
  }));
  for (const minute of x) {
    watched.forEach((service, i) => {
      series[i]!.values[minute] = latency(service.base, minute, noise[i]!());
    });
  }
  const trend = line(
    history.host,
    {
      label: 'Streaming p95 latency by service',
      data: { x, series },
      xAxis: { label: 'Virtual time (UTC)', format: minuteLabel },
      yAxis: { label: 'p95 latency (ms)' },
      yDomain: [40, 340],
    },
    {
      features: [
        ...interactive(),
        stream({ keep: 72 }),
        annotations({
          items: [
            { kind: 'line', axis: 'y', value: slo, label: '250 ms SLO' },
            { kind: 'band', axis: 'x', from: 24, to: 33, label: 'Cold-cache window' },
          ],
        }),
      ],
    },
  );
  const budgetOptions = (p95: number) => ({
    label: 'Highest p95 as percent of budget',
    value: Math.round((p95 / slo) * 100),
    min: 0,
    max: 150,
    target: 100,
    unit: '%',
    zones: [
      { from: 0, to: 80, label: 'Within budget' },
      { from: 80, to: 100, label: 'Near objective' },
      { from: 100, to: 150, label: 'Above objective' },
    ],
  });
  const initial = series.map((service) => service.values[recent - 1]!);
  const meter = gauge(headroom.host, budgetOptions(Math.max(...initial)));
  const report = (minute: number, readings: readonly number[]) => {
    const max = Math.max(...readings);
    const name = watched[readings.indexOf(max)]!.label;
    headroom.status.textContent = `${minuteLabel(minute)} UTC · ${name} peaked at ${max} ms`;
  };
  headroom.status.setAttribute('aria-live', 'off');
  report(recent - 1, initial);

  let minute = recent;
  let paused = false;
  const timer = setInterval(() => {
    if (paused) return;
    const readings = watched.map((service, i) => latency(service.base, minute, noise[i]!()));
    trend.stream.append(minute, ...readings);
    meter.update(budgetOptions(Math.max(...readings)));
    report(minute++, readings);
  }, 1000);
  const pause = actionButton(
    'Pause feed',
    () => {
      paused = !paused;
      pause.textContent = paused ? 'Resume feed' : 'Pause feed';
      pause.setAttribute('aria-pressed', String(paused));
    },
    false,
  );
  history.actions.append(pause);
  onCleanup.add(trend);
  onCleanup.add(meter);
  onCleanup.add(() => clearInterval(timer));
  return onCleanup.run;
}

const hourCount = 12;
const samplesPerHour = 96;
const hourLabel = (hour: number) => minuteLabel(hour * 60);

function latencyProfile(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const watched = scopedServices(ctx);
  const byHour = panel(
    'Tail latency by service and hour',
    'p95 in milliseconds · hover to preview or press Enter on a focused cell to keep its sample',
    'tall',
  );
  const distribution = panel(
    'Request latency distribution',
    'Observed requests in 14 latency bins',
  );
  ctx.root.append(filters(ctx), grid(1, byHour.root, distribution.root));

  const hours = Array.from({ length: hourCount }, (_, hour) => hourLabel(hour));
  const samples = watched.flatMap((service) =>
    hours.map((_, hour) =>
      normalSample(
        samplesPerHour,
        service.base + (hour === 5 ? 95 : 2 * hour),
        19,
        427 + service.base + hour,
      ),
    ),
  );
  const combined = new Float64Array(samples.length * samplesPerHour);
  const tails = Float64Array.from(samples, (sample, index) => {
    combined.set(sample, index * samplesPerHour);
    return sample.slice().sort()[Math.ceil(0.95 * sample.length) - 1]!;
  });

  const themeRoot = ctx.root.ownerDocument.documentElement;
  const heatOptions = () => ({
    label: 'Hourly p95 request latency',
    xLabels: hours,
    yLabels: watched.map((service) => service.label),
    values: tails,
    color: {
      domain: [0, 320] as const,
      stops:
        themeRoot.dataset.theme === 'dark'
          ? ['#25365b', '#818cf8', '#fbbf24']
          : themeRoot.dataset.theme === 'contrast'
            ? ['#d9f2ff', '#005a8d', '#20002d']
            : ['#eef2ff', '#7c83d7', '#312e81'],
    },
  });
  const latencyMap = heatmap(byHour.host, heatOptions());
  const histogramOptions = (values: Float64Array) => ({
    label: 'Latency distribution in milliseconds',
    values,
    bins: 14,
    xAxis: { label: 'Latency (ms)' },
    yAxis: { label: 'Requests' },
  });
  const histogramChart = histogram(distribution.host, histogramOptions(combined));
  let selected: HeatmapCell | undefined;
  let shown = -1;
  const showSample = (cell?: HeatmapCell) => {
    const index = cell ? cell.row * hourCount + cell.col : -1;
    if (index !== shown) {
      shown = index;
      histogramChart.update(histogramOptions(samples[index] ?? combined));
    }
    distribution.status.textContent = cell
      ? `${cell.rowLabel} · ${cell.colLabel} UTC · ${samplesPerHour} requests`
      : `All captured hours · ${fmt.int.format(combined.length)} requests`;
  };
  const reset = () => {
    selected = undefined;
    showSample();
  };
  distribution.actions.append(actionButton('Show all hours', reset));
  reset();

  const themeObserver = new MutationObserver(() => latencyMap.update(heatOptions()));
  themeObserver.observe(themeRoot, { attributes: true, attributeFilter: ['data-theme'] });
  onCleanup.add(latencyMap);
  onCleanup.add(histogramChart);
  onCleanup.add(() => themeObserver.disconnect());
  onCleanup.add(
    latencyMap.on('select', (detail) => {
      selected = detail ? latencyMap.readout()?.point : undefined;
      showSample(selected);
    }),
  );
  onCleanup.add(
    latencyMap.on('hover', (detail) => {
      const reading = detail as KeyboardReading<HeatmapCell> | null;
      showSample(reading?.point ?? selected);
    }),
  );
  return onCleanup.run;
}

function incident(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const watched = scopedServices(ctx);
  const dependencies = panel(
    'Request dependency map',
    'Follow calls from the edge to upstream services · press Enter on a service to filter',
  );
  const attribution = panel(
    'Incident contribution by service',
    'Width shows each cause’s share of the added latency',
  );
  const timeline = panel(
    'Latency recovery bridge',
    'Baseline and remediation effects · mean p95 across the selected services',
  );
  const serviceCauses = watched.map((service) => ({
    id: service.value,
    label: service.label,
    children: [
      { id: `${service.value}-cold-start`, label: 'Cold starts', value: service.coldStart },
      { id: `${service.value}-queue`, label: 'Queue wait', value: service.queue },
      { id: `${service.value}-retries`, label: 'Retry overhead', value: service.retries },
    ],
  }));
  const average = (field: 'base' | 'coldStart' | 'queue' | 'retries') =>
    watched.reduce((sum, service) => sum + service[field], 0) / watched.length;
  const base = average('base');
  const added = average('coldStart') + average('queue') + average('retries');
  const serviceGraph = network(
    ['Edge', ...watched.map((service) => service.label), 'Primary store'],
    443,
  );
  ctx.root.append(
    filters(ctx),
    kpiStrip([
      { label: 'Baseline p95', value: `${fmt.num.format(base)} ms` },
      { label: 'Incident peak', value: `${fmt.num.format(base + added)} ms` },
    ]).root,
    grid(2, dependencies.root, attribution.root),
    grid(1, timeline.root),
  );

  const graphChart = graph(dependencies.host, {
    label: 'Service dependency graph',
    ...serviceGraph,
    directed: true,
  });
  onCleanup.add(graphChart);
  onCleanup.add(
    icicle(attribution.host, {
      label: 'Incident latency contribution by service and cause',
      data: { id: 'incident', label: 'Incident', children: serviceCauses },
      orientation: 'vertical',
    }),
  );
  onCleanup.add(
    waterfall(timeline.host, {
      label: 'Latency recovery in milliseconds',
      steps: [
        { label: 'Baseline', value: base },
        { label: 'Incident overhead', value: added },
        { label: 'Peak', kind: 'subtotal' },
        { label: 'Warm caches', value: -average('coldStart') },
        { label: 'Drain queues', value: -average('queue') },
        { label: 'Cap retries', value: -average('retries') },
        { label: 'Recovered', kind: 'total' },
      ],
      yAxis: { label: 'p95 latency (ms)', format: fmt.num.format },
    }),
  );
  onCleanup.add(
    graphChart.on('select', (detail) => {
      const service = detail
        ? services.find((item) => item.value === graphChart.readout()?.point.id)
        : undefined;
      if (service)
        ctx.setFilter('service', ctx.filter.service === service.value ? null : service.value);
    }),
  );
  return onCleanup.run;
}

export default {
  id: '04',
  title: 'SRE Observability',
  lede: 'Follow request latency from the live service objective to the incident and its recovery. The service selection follows all three pages.',
  pages: [
    {
      id: 'live',
      title: 'Live service health',
      summary:
        'Replay the same latency sequence, watch the linked budget gauge and pause at any minute.',
      render: (ctx) => remountOnFilter(ctx, live),
    },
    {
      id: 'latency',
      title: 'Latency profile',
      summary:
        'Inspect request samples behind each hourly p95. The gallery theme switch changes the heatmap palette.',
      render: (ctx) => remountOnFilter(ctx, latencyProfile),
    },
    {
      id: 'incident',
      title: 'Incident review',
      summary:
        'Trace service dependencies and reconcile the latency added by each cause with the recovery steps.',
      render: (ctx) => remountOnFilter(ctx, incident),
    },
  ],
} satisfies ShowcaseDefinition;
