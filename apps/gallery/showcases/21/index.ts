import { area, cartesianDriver, mount, gauge, polarBar } from "axylo";
import { choropleth } from "@axylo/geo";
import { brush, type BrushCapability } from "axylo/features/brush";
import { interactive } from "axylo/features/interactive";
import { REGIONS, TOPOLOGY, TOPOLOGY_OPTIONS } from "../../data/geo-topology.ts";
import { rng, round } from "../../data/rng.ts";
import {
  actionButton,
  disposer,
  filterBar,
  filterRow,
  fmt,
  grid,
  panel,
  remountOnFilter,
  type PageContext,
  type Panel,
  type ShowcaseDefinition,
} from "../../shell/kit.ts";

const galleryCartesian = {
  ...cartesianDriver,
  measureAndRender(...args: Parameters<typeof cartesianDriver.measureAndRender>): void {
    // The stage already has a fixed height from the gallery stylesheet.
    try {
      cartesianDriver.measureAndRender(...args);
    } finally {
      args[2].removeAttribute("style");
    }
  },
};

const hours = Float64Array.from({ length: 48 }, (_, i) => i);
const lastHour = hours.length - 1;
const shifts = ["00–06", "06–12", "12–18", "18–24"];
const hourLabel = (time: number): string => {
  const hour = Math.round(time);
  return `D${Math.floor(hour / 24) + 1} ${String(hour % 24).padStart(2, "0")}:00`;
};

const districts = REGIONS.map((region, i) => {
  const next = rng(2101 + i);
  const capacity = 60 + 12 * i;
  const base = capacity * (0.54 + (i % 4) * 0.035);
  const demand = Float64Array.from(hours, (t) => {
    const h = t % 24;
    const morning = 16 * Math.exp(-((h - 8) ** 2) / 16);
    const evening = 20 * Math.exp(-((h - 19) ** 2) / 20);
    const coldSnap = t >= 24 ? 0.06 * capacity : 0;
    return round(base + morning + evening + coldSnap + next() * 3);
  });
  const recovered = Float64Array.from(hours, (t) =>
    round(capacity * (0.19 + (i % 3) * 0.035 + 0.04 * Math.sin(t / 5))),
  );
  const boiler = Float64Array.from(demand, (load, t) =>
    round(Math.min(load, capacity) - recovered[t]!),
  );
  return { ...region, capacity, demand, recovered, boiler };
});

function districtFilter(ctx: PageContext): HTMLElement {
  const control = filterBar(
    ctx,
    "district",
    "District",
    REGIONS.map((r) => ({ value: r.id, label: r.name })),
  );
  // Six districts need the shell's wrapping layout at narrow viewport widths.
  control.classList.add("g-tabs");
  control.querySelector(".g-seg")?.classList.add("g-tabs");
  return filterRow(control);
}

function supply(ctx: PageContext) {
  const district = districts.find((d) => d.id === ctx.filter.district);
  const selected = district ? [district] : districts;
  const sum = (read: (d: (typeof districts)[number]) => Float64Array): Float64Array =>
    Float64Array.from(hours, (t) => round(selected.reduce((total, d) => total + read(d)[t]!, 0)));
  const recovered = sum((d) => d.recovered);
  const boiler = sum((d) => d.boiler);
  return {
    district,
    demand: sum((d) => d.demand),
    capacity: selected.reduce((total, d) => total + d.capacity, 0),
    recovered,
    boiler,
    delivered: Float64Array.from(hours, (t) => round(recovered[t]! + boiler[t]!)),
  };
}

function bounds(range?: readonly [number, number]): readonly [number, number] {
  if (!range) return [0, lastHour];
  const hour = (t: number) => Math.max(0, Math.min(lastHour, Math.round(t)));
  return [hour(range[0]), hour(range[1])];
}

const windowLabel = (from: number, to: number): string =>
  from === to ? hourLabel(from) : `${hourLabel(from)}–${hourLabel(to)}`;

function brushControls(card: Panel, selection: BrushCapability): void {
  card.actions.append(
    actionButton("Day 1", () => selection.setRange({ x: [0, 23] })),
    actionButton("Day 2", () => selection.setRange({ x: [24, 47] })),
    actionButton("Both days", () => selection.clear()),
  );
}

function dispatch(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const data = supply(ctx);
  const map = panel(
    "Peak demand by district",
    "Highest hourly demand over both days, as a share of installed capacity",
    "short",
  );
  const load = panel(
    "Hourly demand and heat delivered",
    "Bars show delivered heat and the line shows demand. Select hours to update the gauge.",
    "tall",
  );
  const reserve = panel(
    "Peak load on the network",
    "Highest demand in the selected hours, as a share of installed capacity",
    "short",
  );
  ctx.root.append(districtFilter(ctx), grid(1, load.root), grid(2, map.root, reserve.root));

  const regionMap = choropleth(map.host, {
    label: "Peak heat demand by district as a share of installed capacity",
    topology: TOPOLOGY,
    topologyOptions: TOPOLOGY_OPTIONS,
    values: Object.fromEntries(
      districts.map((d) => [
        d.id,
        !data.district || data.district.id === d.id ? Math.max(...d.demand) / d.capacity : null,
      ]),
    ),
    valueLabel: "Peak share",
    formatValue: (n) => fmt.pct.format(n),
    bins: 4,
    breaks: [0.8, 0.9, 1],
  });
  onCleanup(regionMap);

  const gaugeOptions = (peak: number) => ({
    label: "Peak load as a share of installed capacity",
    value: round((100 * peak) / data.capacity),
    min: 0,
    max: Math.max(100, Math.ceil((100 * peak) / data.capacity)),
    target: 90,
    unit: "%",
    zones: [
      { from: 0, to: 80, label: "Normal" },
      { from: 80, to: 90, label: "Tight" },
      { from: 90, to: 100, label: "Low reserve" },
    ],
  });
  const initialPeak = Math.max(...data.demand);
  const meter = gauge(reserve.host, gaugeOptions(initialPeak));
  onCleanup(meter);
  const showPeak = (peak: number) => {
    reserve.status.textContent = `${fmt.num.format(peak)} MW demand · ${fmt.int.format(data.capacity)} MW installed`;
  };
  showPeak(initialPeak);

  const profile = mount(load.host, galleryCartesian, {
    options: {
      label: "Hourly heat demand and heat delivered in megawatts",
      xAxis: { label: "Operating hour", format: hourLabel },
      yAxis: { label: "MW" },
      layers: [
        { kind: "bar", name: "Heat delivered", x: hours, y: data.delivered },
        { kind: "line", name: "Heat demand", x: hours, y: data.demand, color: "#9a3f16" },
      ],
    },
    features: [
      ...interactive(),
      brush({
        mode: "select",
        onChange: (range) => {
          const [from, to] = bounds(range?.x);
          const peak = Math.max(...data.demand.subarray(from, to + 1));
          meter.update(gaugeOptions(peak));
          showPeak(peak);
          load.status.textContent = range ? windowLabel(from, to) : "";
        },
      }),
    ],
  });
  onCleanup(profile);
  brushControls(load, profile.brush);
  return run;
}

function sources(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const data = supply(ctx);
  const mix = panel(
    "Heat supply by source",
    "Stacked hourly output from recovered heat and boilers · MW",
    "tall",
  );
  const byShift = panel(
    "Heat delivered by shift",
    "Total energy in each six-hour time block across the selected hours · MWh",
  );
  ctx.root.append(districtFilter(ctx), grid(1, mix.root), grid(1, byShift.root));

  const totals = (from: number, to: number): Float64Array => {
    const out = new Float64Array(shifts.length);
    for (let hour = from; hour <= to; hour++) {
      const shift = Math.floor((hour % 24) / 6);
      out[shift] = out[shift]! + data.delivered[hour]!;
    }
    return out;
  };
  const shiftOptions = (values: Float64Array) => ({
    label: "Delivered heating energy by shift in megawatt-hours",
    categories: shifts,
    values,
  });
  const all = totals(0, lastHour);
  const energy = polarBar(byShift.host, shiftOptions(all));
  onCleanup(energy);
  const showEnergy = (values: Float64Array) => {
    byShift.status.textContent = `${fmt.num.format(values.reduce((sum, n) => sum + n, 0))} MWh delivered`;
  };
  showEnergy(all);

  const timeline = area(
    mix.host,
    {
      label: "Hourly recovered and boiler heat in megawatts",
      data: {
        x: hours,
        series: [
          { name: "Recovered heat", values: data.recovered },
          { name: "Boilers", values: data.boiler },
        ],
      },
      stacked: true,
      xAxis: { label: "Operating hour", format: hourLabel },
      yAxis: { label: "MW" },
    },
    {
      features: [
        ...interactive(),
        brush({
          mode: "select",
          onChange: (range) => {
            const [from, to] = bounds(range?.x);
            const values = totals(from, to);
            energy.update(shiftOptions(values));
            showEnergy(values);
            mix.status.textContent = range ? windowLabel(from, to) : "";
          },
        }),
      ],
    },
  );
  onCleanup(timeline);
  brushControls(mix, timeline.brush);
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "21",
  title: "District Heating",
  lede: "Compare demand, available capacity and the sources of heat across a two-day cold snap.",
  pages: [
    {
      id: "dispatch",
      title: "Dispatch",
      summary:
        "Filter by district and compare hourly demand with delivered heat. Brush the operating profile to recalculate peak demand.",
      render: (ctx) => remountOnFilter(ctx, dispatch),
    },
    {
      id: "sources",
      title: "Heat sources",
      summary:
        "Compare recovered and boiler heat. Brush an interval to see how its energy was distributed across shifts.",
      render: (ctx) => remountOnFilter(ctx, sources),
    },
  ],
};

export default showcase;
