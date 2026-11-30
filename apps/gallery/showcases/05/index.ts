import { calendar, dumbbell, gauge, sankey, type CalendarPoint, type KeyboardReading } from 'axylo';
import { isoDay, rng } from '../../data/rng.ts';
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

const days = 35;
const wards = [
  {
    value: 'acute',
    label: 'Acute',
    name: 'Acute medicine',
    beds: 54,
    base: 41,
    arrivals: [8, 4],
    departures: [7, 3],
  },
  {
    value: 'surgery',
    label: 'Surgery',
    name: 'Surgical ward',
    beds: 38,
    base: 28,
    arrivals: [2, 9],
    departures: [6, 2],
  },
  {
    value: 'stepdown',
    label: 'Stepdown',
    name: 'Step-down care',
    beds: 29,
    base: 21,
    arrivals: [4, 2],
    departures: [5, 4],
  },
];
const dates = Array.from({ length: days }, (_, day) => isoDay(day));
const occupancy = wards.map((ward, i) => {
  const next = rng(503 + i);
  return Float64Array.from({ length: days }, (_, day) =>
    Math.round(ward.base + 4 * Math.sin((2 * Math.PI * day) / 7) + 5 * next()),
  );
});
const filters = (ctx: PageContext) => filterRow(filterBar(ctx, 'ward', 'Ward', wards));
const scopedWards = (ctx: PageContext) => {
  const ward = wards.find((candidate) => candidate.value === ctx.filter.ward);
  return ward ? [ward] : wards;
};

function beds(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = scopedWards(ctx);
  const staffedBeds = scope.reduce((sum, ward) => sum + ward.beds, 0);
  const daily = Float64Array.from(dates, (_, day) =>
    scope.reduce((sum, ward) => sum + occupancy[wards.indexOf(ward)]![day]!, 0),
  );
  const capacity = panel(
    'Occupied beds by date',
    '07:00 census · hover or use the arrow keys to inspect one day',
    'tall',
  );
  const utilisation = panel(
    'Staffed bed utilisation',
    'Same day as the calendar reading · 90% planning threshold',
  );
  ctx.root.append(
    filters(ctx),
    kpiStrip([
      { label: 'Staffed beds', value: fmt.int.format(staffedBeds) },
      { label: 'Highest occupancy', value: fmt.pct.format(Math.max(...daily) / staffedBeds) },
      {
        label: 'Days at or above 90%',
        value: String(daily.filter((occupied) => occupied >= staffedBeds * 0.9).length),
      },
    ]).root,
    grid(2, capacity.root, utilisation.root),
  );

  const calendarChart = calendar(capacity.host, {
    label: 'Daily occupied beds',
    dates,
    values: daily,
    weekStart: 1,
    colorRange: [0, staffedBeds],
  });
  const gaugeOptions = (index: number) => ({
    label: 'Share of staffed beds occupied',
    value: (100 * daily[index]!) / staffedBeds,
    unit: '%',
    min: 0,
    max: 100,
    target: 90,
    zones: [
      { from: 0, to: 80, label: 'Routine' },
      { from: 80, to: 90, label: 'Monitor' },
      { from: 90, to: 100, label: 'Escalate' },
    ],
  });
  let current = days - 1;
  let focused = current;
  const meter = gauge(utilisation.host, gaugeOptions(current));
  const report = () => {
    utilisation.status.textContent = `${dates[current]} · ${daily[current]} of ${staffedBeds} staffed beds occupied`;
  };
  const showDay = (index: number) => {
    if (index === current) return;
    current = index;
    meter.update(gaugeOptions(index));
    report();
  };
  utilisation.actions.append(
    actionButton('Show latest day', () => {
      focused = days - 1;
      showDay(focused);
    }),
  );
  report();
  onCleanup.add(calendarChart);
  onCleanup.add(meter);
  onCleanup.add(
    calendarChart.on('focus', () => {
      const index = calendarChart.readout()?.point.index;
      if (index === undefined) return;
      focused = index;
      showDay(index);
    }),
  );
  onCleanup.add(
    calendarChart.on('hover', (detail) => {
      const reading = detail as KeyboardReading<CalendarPoint> | null;
      showDay(reading?.point.index ?? focused);
    }),
  );
  return onCleanup.run;
}

function transfers(ctx: PageContext): () => void {
  const onCleanup = disposer();
  const scope = scopedWards(ctx);
  const movements = panel(
    'Patient movement during the day shift',
    'Arrivals from emergency and scheduled care · departures to home or rehab',
    'tall',
  );
  const census = panel(
    'Bed census by ward',
    'Occupied beds at 07:00 and 19:00 · end count includes the net movement above',
  );
  const arrivals = ['Emergency', 'Scheduled care'];
  const destinations = ['Home', 'Rehab'];
  const links = scope.flatMap((ward) => [
    ...arrivals.map((source, i) => ({ source, target: ward.name, value: ward.arrivals[i]! })),
    ...destinations.map((target, i) => ({
      source: ward.name,
      target,
      value: ward.departures[i]!,
    })),
  ]);
  const start = scope.map((ward) => occupancy[wards.indexOf(ward)]![days - 1]!);
  const end = scope.map(
    (ward, i) =>
      start[i]! + ward.arrivals.reduce((a, b) => a + b) - ward.departures.reduce((a, b) => a + b),
  );
  ctx.root.append(filters(ctx), grid(2, movements.root, census.root));
  onCleanup.add(sankey(movements.host, { label: 'Day shift admissions and discharges', links }));
  onCleanup.add(
    dumbbell(census.host, {
      label: 'Opening and closing bed census',
      categories: scope.map((ward) => ward.name),
      start,
      end,
      startLabel: '07:00',
      endLabel: '19:00',
      orientation: 'horizontal',
      yAxis: { label: 'Occupied beds', format: fmt.int.format },
    }),
  );
  census.status.textContent = `${dates[days - 1]} · ${start.reduce((a, b) => a + b, 0)} beds at handover, ${end.reduce((a, b) => a + b, 0)} at close`;
  return onCleanup.run;
}

export default {
  id: '05',
  title: 'Hospital Capacity',
  lede: 'Review staffed bed utilisation and follow admissions and discharges across three inpatient wards.',
  pages: [
    {
      id: 'beds',
      title: 'Bed capacity',
      summary:
        'Read recent daily occupancy and compare each day against the ward’s staffed capacity.',
      render: (ctx) => remountOnFilter(ctx, beds),
    },
    {
      id: 'transfers',
      title: 'Patient movement',
      summary: 'Reconcile the latest shift’s patient movements with the change in occupied beds.',
      render: (ctx) => remountOnFilter(ctx, transfers),
    },
  ],
} satisfies ShowcaseDefinition;
