import { bubble, dendrogram, heatmap, radar, tooltip } from "axylo";
import { rng, round } from "../../data/rng.ts";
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
} from "../../shell/kit.ts";

const watersheds = [
  { value: "alder", label: "Alder Creek", oxygen: 10.2, canopy: 82 },
  { value: "reed", label: "Reed Marsh", oxygen: 7.1, canopy: 44 },
  { value: "stone", label: "Stone River", oxygen: 8.5, canopy: 63 },
] as const;

const habitats = [
  { id: "riffle", name: "Riffles", station: "Upper riffle", oxygenOffset: 0.7 },
  { id: "pool", name: "Pools", station: "Lower pool", oxygenOffset: -0.5 },
  { id: "margin", name: "Margins", station: "Bank margin", oxygenOffset: -0.2 },
] as const;

const quarters = ["Winter", "Spring", "Summer", "Autumn"];
const stations = watersheds.flatMap((watershed, w) =>
  habitats.map((habitat, h) => {
    const next = rng(1701 + w * habitats.length + h);
    const oxygen = round(watershed.oxygen + habitat.oxygenOffset + (next() - 0.5));
    const canopy = Math.round(watershed.canopy + (next() - 0.5) * 14);
    const richness = Math.round(6 + oxygen * 2.4 + next() * 5);
    const visits = 8 + Math.round(next() * 10);
    return {
      watershed: watershed.value,
      habitat: habitat.id,
      id: `${watershed.value}-${habitat.id}`,
      name: `${watershed.label.split(" ")[0]} ${habitat.station.toLowerCase()}`,
      oxygen,
      richness,
      visits,
      canopy,
      turbidity: round(28 - oxygen * 1.9 + next() * 3),
      seasonalOxygen: Float64Array.from([0.9, 0.4, -1.3, 0], (change) =>
        round(oxygen + change + next() * 0.3),
      ),
    };
  }),
);

function activeWatersheds(ctx: PageContext): readonly (typeof watersheds)[number][] {
  const match = watersheds.find((w) => w.value === ctx.filter.watershed);
  return match ? [match] : watersheds;
}

const watershedFilter = (ctx: PageContext): HTMLElement =>
  filterRow(filterBar(ctx, "watershed", "Watershed", watersheds));

function survey(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = activeWatersheds(ctx);
  const sampled = stations.filter((s) => active.some((w) => w.value === s.watershed));
  const roster = panel(
    "Monitoring station tree",
    "Stations grouped by habitat, with survey visits at each leaf",
    "tall",
  );
  const seasons = panel(
    "Seasonal dissolved oxygen",
    "Median reading for each station and season · mg/L",
    "tall",
  );
  ctx.root.append(
    watershedFilter(ctx),
    kpiStrip([
      { label: "Watersheds", value: String(active.length) },
      { label: "Monitoring stations", value: String(sampled.length) },
      {
        label: "Survey visits",
        value: fmt.int.format(sampled.reduce((sum, s) => sum + s.visits, 0)),
      },
    ]).root,
    grid(2, roster.root, seasons.root),
  );

  const visits = dendrogram(
    roster.host,
    {
      label: "Survey visits by habitat and station",
      data: {
        id: "network",
        label: "Survey network",
        children: habitats.map((h) => ({
          id: h.id,
          label: h.name,
          children: sampled
            .filter((s) => s.habitat === h.id)
            .map((s) => ({ id: s.id, label: s.name, value: s.visits })),
        })),
      },
    },
    {
      features: [tooltip({ radius: 18 })],
    },
  );
  onCleanup(visits);

  const oxygenOptions = (rows: typeof sampled) => ({
    label: "Seasonal dissolved oxygen in milligrams per liter",
    xLabels: quarters,
    yLabels: rows.map((s) => s.name),
    values: Float64Array.from(
      { length: rows.length * quarters.length },
      (_, i) => rows[Math.floor(i / quarters.length)]!.seasonalOxygen[i % quarters.length]!,
    ),
    color: { domain: [5, 13] as const },
    showValues: true,
  });
  const oxygen = heatmap(seasons.host, oxygenOptions(sampled));
  onCleanup(oxygen);
  const updateOxygen = () => {
    const id = visits.readout()?.point.id;
    const next = sampled.filter((s) => s.id === id || s.habitat === id);
    oxygen.update(oxygenOptions(next.length ? next : sampled));
    const name = habitats.find((h) => h.id === id)?.name ?? next[0]?.name;
    seasons.status.textContent = name ? `Showing ${name}.` : "";
  };
  onCleanup(visits.on("select", updateOxygen));
  seasons.actions.append(
    actionButton("All stations", () => {
      oxygen.update(oxygenOptions(sampled));
      seasons.status.textContent = "";
    }),
  );
  return run;
}

function condition(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = activeWatersheds(ctx);
  const profile = panel(
    "Watershed condition profile",
    "Mean station scores on a common 0–100 scale · higher is better",
  );
  const diversity = panel(
    "Oxygen and aquatic insect richness",
    "Station readings · bubble area represents the number of survey visits",
  );
  ctx.root.append(watershedFilter(ctx), grid(2, profile.root, diversity.root));

  const samples = active.map((w) => ({
    name: w.label,
    stations: stations.filter((s) => s.watershed === w.value),
  }));
  const score = (n: number, reference: number): number =>
    Math.min(100, Math.max(0, round((n / reference) * 100)));
  const indicators = [
    { name: "Oxygen", value: (s: (typeof stations)[number]) => score(s.oxygen, 12) },
    { name: "Canopy", value: (s: (typeof stations)[number]) => s.canopy },
    { name: "Richness", value: (s: (typeof stations)[number]) => score(s.richness, 40) },
    { name: "Clarity", value: (s: (typeof stations)[number]) => score(30 - s.turbidity, 30) },
  ];
  onCleanup(
    radar(profile.host, {
      label: "Watershed condition scores out of 100",
      axes: indicators.map(({ name }) => ({ name, min: 0, max: 100 })),
      series: samples.map((group) => ({
        name: group.name,
        values: Float64Array.from(indicators, ({ value }) =>
          round(group.stations.reduce((sum, s) => sum + value(s), 0) / group.stations.length),
        ),
      })),
    }),
  );
  onCleanup(
    bubble(diversity.host, {
      label: "Dissolved oxygen versus aquatic insect taxa",
      xAxis: { label: "Dissolved oxygen (mg/L)" },
      yAxis: { label: "Insect taxa" },
      xDomain: [6, 12],
      yDomain: [18, 42],
      maxRadius: 19,
      series: samples.map((group) => ({
        name: group.name,
        x: Float64Array.from(group.stations, (s) => s.oxygen),
        y: Float64Array.from(group.stations, (s) => s.richness),
        size: Float64Array.from(group.stations, (s) => s.visits),
        labels: group.stations.map((s) => s.name),
      })),
    }),
  );
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "17",
  title: "Ecological Monitoring",
  lede: "Compare stream habitat and water quality across three watersheds from one year of field surveys.",
  pages: [
    {
      id: "survey",
      title: "Station surveys",
      summary:
        "Use the watershed filter to narrow both views. Focus a station or habitat in the tree and press Enter to show its oxygen readings.",
      render: (ctx) => remountOnFilter(ctx, survey),
    },
    {
      id: "condition",
      title: "Stream condition",
      summary:
        "Compare four condition indicators, then examine the station-level relationship between dissolved oxygen and aquatic insect richness.",
      render: (ctx) => remountOnFilter(ctx, condition),
    },
  ],
};

export default showcase;
