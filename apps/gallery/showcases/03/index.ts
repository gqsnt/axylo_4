import { area, bar, calendar, funnel, sankey } from 'axylo';
import { choropleth } from '@axylo/geo';
import { brush } from 'axylo/features/brush';
import { interactive } from 'axylo/features/interactive';
import { createSyncGroup } from 'axylo/sync';
import { dailyActivity } from '../../data/datasets.ts';
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS } from '../../data/geo-topology.ts';
import { isoDay } from '../../data/rng.ts';
import {
  actionButton,
  disposer,
  el,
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

const days = 42;
const channels = [
  { value: 'search', label: 'Search', name: 'Organic search', base: 340, convert: 0.075 },
  { value: 'paid', label: 'Ads', name: 'Paid ads', base: 190, convert: 0.092 },
  { value: 'email', label: 'Email', name: 'Email', base: 105, convert: 0.14 },
];
const dates = Array.from({ length: days }, (_, i) => isoDay(i));
const offsets = Float64Array.from({ length: days }, (_, i) => i);
const dateLabel = (i: number) => isoDay(Math.round(i)).slice(5);

const allTraffic = channels.map((channel, c) => ({
  ...channel,
  markets: REGIONS.map((region, r) => ({
    id: region.id,
    daily: Float64Array.from(
      dailyActivity(days, channel.base + r * (20 - c * 4), 341 + c * 17 + r),
      (entry) => entry.value,
    ),
  })),
}));

const selectedChannels = (ctx: PageContext) => {
  const selected = allTraffic.find((channel) => channel.value === ctx.filter.channel);
  return selected ? [selected] : allTraffic;
};

function totals(channel: (typeof allTraffic)[number], region?: string): Float64Array {
  const matching = channel.markets.filter((market) => market.id === region);
  const markets = matching.length ? matching : channel.markets;
  return Float64Array.from(offsets, (day) =>
    markets.reduce((sum, market) => sum + market.daily[day]!, 0),
  );
}

function filters(ctx: PageContext, onCleanup: ReturnType<typeof disposer>): HTMLElement {
  const all = el('option', '', 'All regions');
  all.value = '';
  const select = el('select', 'g-btn', all);
  select.dataset.value = 'region-menu';
  for (const region of REGIONS) {
    const option = el('option', '', region.name);
    option.value = region.id;
    select.append(option);
  }
  const update = () => {
    select.value = REGIONS.find((region) => region.id === ctx.filter.region)?.id ?? '';
  };
  const change = () => ctx.setFilter('region', select.value || null);
  select.addEventListener('change', change);
  onCleanup.add(() => select.removeEventListener('change', change));
  onCleanup.add(ctx.onFilter(update));
  update();
  return filterRow(
    filterBar(ctx, 'channel', 'Channel', channels),
    el('label', 'g-filter', el('span', 'g-filter-label', 'Region'), select),
  );
}

function copyLink(): HTMLElement {
  const button = actionButton('Copy channel and region link', () => {
    const url = new URL(window.location.href);
    void navigator.clipboard?.writeText(url.href).then(
      () => {
        button.textContent = 'Link copied';
      },
      () => {
        button.textContent = 'Copy from address bar';
      },
    );
    if (!navigator.clipboard) button.textContent = 'Copy from address bar';
  });
  return button;
}

function acquisition(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const traffic = selectedChannels(ctx).map((channel) => ({
    name: channel.name,
    values: totals(channel, ctx.filter.region),
  }));
  const daily = Float64Array.from(offsets, (day) =>
    traffic.reduce((sum, channel) => sum + channel.values[day]!, 0),
  );
  const trend = panel(
    'Sessions by acquisition channel',
    'Stacked daily totals · drag across the chart to filter the calendar',
    'tall',
  );
  const cadence = panel(
    'Daily session calendar',
    'Colour compares sessions within the selected dates',
  );
  const kpis = kpiStrip([]);
  ctx.root.append(filters(ctx, onCleanup), kpis.root, grid(1, trend.root, cadence.root));
  trend.actions.append(copyLink());

  const calendarOptions = (first: number, last: number) => ({
    label: 'Daily web sessions',
    dates: dates.slice(first, last + 1),
    values: daily.subarray(first, last + 1),
    weekStart: 1 as const,
    colorRange: [0, Math.max(...daily)] as const,
  });
  const calendarChart = calendar(cadence.host, calendarOptions(0, days - 1));
  const reportWindow = (first: number, last: number) => {
    const selected = daily.subarray(first, last + 1);
    kpis.set([
      { label: 'Sessions', value: fmt.int.format(selected.reduce((a, b) => a + b, 0)) },
      { label: 'Peak day', value: fmt.int.format(Math.max(...selected)) },
      { label: 'Dates', value: `${dateLabel(first)} – ${dateLabel(last)}` },
    ]);
  };
  const trendChart = area(
    trend.host,
    {
      label: 'Sessions by channel',
      data: { x: offsets, series: traffic },
      stacked: true,
      xAxis: { label: 'Date', format: dateLabel },
      yAxis: { label: 'Sessions', format: fmt.int.format },
    },
    {
      features: [
        ...interactive(),
        brush({
          onChange(range) {
            const first = Math.max(0, Math.round(range?.x?.[0] ?? 0));
            const last = Math.min(days - 1, Math.round(range?.x?.[1] ?? days - 1));
            calendarChart.update(calendarOptions(first, last));
            reportWindow(first, last);
          },
        }),
      ],
    },
  );
  trend.actions.append(actionButton('Clear date range', () => trendChart.brush.clear()));
  onCleanup.add(calendarChart);
  onCleanup.add(trendChart);
  reportWindow(0, days - 1);
  return onCleanup.run;
}

const stepNames = ['Visit', 'View product', 'Add to cart', 'Purchase'];

function stageCounts(ctx: PageContext): number[] {
  const counts = [0, 0, 0, 0];
  for (const channel of selectedChannels(ctx)) {
    const visits = totals(channel, ctx.filter.region).reduce((a, b) => a + b, 0);
    const stages = [
      visits,
      Math.round(visits * 0.59),
      Math.round(visits * 0.24),
      Math.round(visits * channel.convert),
    ];
    stages.forEach((value, i) => {
      counts[i] = counts[i]! + value;
    });
  }
  return counts;
}

function conversion(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const counts = stageCounts(ctx);
  const progress = panel('Purchase funnel', 'Sessions completing each checkout milestone');
  const dropoff = panel(
    'Loss before the next milestone',
    'Percentage of sessions exiting after each stage',
  );
  ctx.root.append(filters(ctx, onCleanup), grid(2, progress.root, dropoff.root));

  const stages = funnel(progress.host, {
    label: 'Checkout stage reach',
    stages: stepNames.map((name, i) => ({ name, value: counts[i]! })),
  });
  const losses = bar(dropoff.host, {
    label: 'Checkout drop-off by milestone',
    categories: stepNames.slice(0, -1),
    series: [
      {
        name: 'Drop-off',
        values: counts.slice(0, -1).map((count, i) => (count - counts[i + 1]!) / count),
      },
    ],
    yAxis: { label: 'Share of stage sessions', format: fmt.pct.format },
  });
  progress.status.textContent = `${fmt.pct.format(counts[3]! / counts[0]!)} of visits reached purchase`;
  const sync = createSyncGroup({ domain: false });
  sync.add(stages);
  sync.add(losses);
  onCleanup.add(stages);
  onCleanup.add(losses);
  onCleanup.add(sync);
  return onCleanup.run;
}

function journeys(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const path = panel(
    'Visit paths through the shop',
    'From acquisition channel through one of two entry pages to an outcome',
    'tall',
  );
  const outcomes = panel(
    'Outcomes by entry page',
    'The same flow, shown as totals by landing page',
  );
  const pages = ['Product page', 'Campaign page'];
  const arrivals = [0, 0];
  const orders = [0, 0];
  const links = selectedChannels(ctx).flatMap((channel) => {
    const visits = totals(channel, ctx.filter.region).reduce((a, b) => a + b, 0);
    const product = Math.round(visits * (channel.value === 'paid' ? 0.35 : 0.72));
    const byPage = [product, visits - product];
    const productOrders = Math.round(product * channel.convert);
    const byPageOrders = [productOrders, Math.round(visits * channel.convert) - productOrders];
    return pages.map((target, i) => {
      const value = byPage[i]!;
      arrivals[i] = arrivals[i]! + value;
      orders[i] = orders[i]! + byPageOrders[i]!;
      return { source: channel.name, target, value };
    });
  });
  pages.forEach((source, i) => {
    links.push(
      { source, target: 'Purchase', value: orders[i]! },
      { source, target: 'Exit', value: arrivals[i]! - orders[i]! },
    );
  });
  ctx.root.append(filters(ctx, onCleanup), grid(1, path.root, outcomes.root));

  const routes = sankey(path.host, { label: 'Visit routes and outcomes', links });
  const distribution = bar(outcomes.host, {
    label: 'Landing page outcomes',
    categories: pages,
    mode: 'stacked',
    series: [
      { name: 'Purchase', values: orders },
      { name: 'Exit', values: arrivals.map((count, i) => count - orders[i]!) },
    ],
    yAxis: { label: 'Sessions', format: fmt.int.format },
  });
  const sync = createSyncGroup({ domain: false });
  sync.add(routes);
  sync.add(distribution);
  onCleanup.add(routes);
  onCleanup.add(distribution);
  onCleanup.add(sync);
  return onCleanup.run;
}

function geography(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const map = panel(
    'Visit volume by region',
    'Arrow keys inspect regions. Enter filters the channel breakdown.',
  );
  const mix = panel('Regional acquisition mix', 'Sessions by channel within the active region');
  const visits = (channel: (typeof allTraffic)[number], id?: string) =>
    totals(channel, id).reduce((a, b) => a + b, 0);
  const mapOptions = () => {
    const traffic = selectedChannels(ctx);
    return {
      label: 'Map of sessions by region',
      topology: TOPOLOGY,
      topologyOptions: TOPOLOGY_OPTIONS,
      values: new Map(
        REGIONS.map((region) => [
          region.id,
          traffic.reduce((sum, channel) => sum + visits(channel, region.id), 0),
        ]),
      ),
      valueLabel: 'Sessions',
      formatValue: fmt.int.format,
    };
  };
  const barOptions = () => {
    const traffic = selectedChannels(ctx);
    return {
      label: 'Sessions by acquisition channel',
      categories: traffic.map((channel) => channel.name),
      series: [
        { name: 'Sessions', values: traffic.map((channel) => visits(channel, ctx.filter.region)) },
      ],
      yAxis: { label: 'Sessions', format: fmt.int.format },
    };
  };
  ctx.root.append(filters(ctx, onCleanup), grid(2, map.root, mix.root));
  map.actions.append(copyLink());
  const regionalMap = choropleth(map.host, mapOptions());
  const channelMix = bar(mix.host, barOptions());
  const report = () => {
    mix.status.textContent =
      REGIONS.find((region) => region.id === ctx.filter.region)?.name ?? 'All regions';
  };
  report();
  onCleanup.add(regionalMap);
  onCleanup.add(channelMix);
  let channel = ctx.filter.channel;
  onCleanup.add(
    ctx.onFilter((filter) => {
      if (channel !== filter.channel) {
        channel = filter.channel;
        regionalMap.update(mapOptions());
      }
      channelMix.update(barOptions());
      report();
    }),
  );
  onCleanup.add(
    regionalMap.on('select', (detail) => {
      const id = detail ? regionalMap.readout()?.point.id : undefined;
      if (id) ctx.setFilter('region', id === ctx.filter.region ? null : id);
    }),
  );
  return onCleanup.run;
}

export default {
  id: '03',
  title: 'Web Analytics',
  lede: 'Follow a six-week cohort from acquisition to purchase. Channel and region selections stay in the URL across all four views.',
  pages: [
    {
      id: 'acquisition',
      title: 'Acquisition',
      summary:
        'Compare daily sessions and brush a date range to inspect the same dates in the calendar.',
      render: (ctx) => remountOnFilter(ctx, acquisition),
    },
    {
      id: 'conversion',
      title: 'Conversion',
      summary: 'Compare checkout stage reach with the percentage lost after each milestone.',
      render: (ctx) => remountOnFilter(ctx, conversion),
    },
    {
      id: 'journeys',
      title: 'Visit paths',
      summary:
        'Trace how channels send traffic to landing pages, then compare how those visits ended.',
      render: (ctx) => remountOnFilter(ctx, journeys),
    },
    {
      id: 'geography',
      title: 'Geography',
      summary:
        'Compare regional sessions and share the current channel and region using the filtered link.',
      render: geography,
    },
  ],
} satisfies ShowcaseDefinition;
