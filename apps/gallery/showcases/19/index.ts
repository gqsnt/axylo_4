import { bar, icicle, sunburst, treemap } from "axylo";
import { createSyncGroup } from "axylo/sync";
import type { HierarchyNode } from "../../data/datasets.ts";
import {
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

const bundles = [
  {
    value: "entry",
    label: "Entry",
    modules: [
      { name: "App shell", kib: 27.6 },
      { name: "Router", kib: 19.8 },
      { name: "Session client", kib: 14.2 },
      { name: "Telemetry", kib: 8.4 },
    ],
  },
  {
    value: "catalog",
    label: "Catalog",
    modules: [
      { name: "Product grid", kib: 36.4 },
      { name: "Search client", kib: 23.2 },
      { name: "Facets", kib: 17.1 },
      { name: "Image loader", kib: 9.7 },
    ],
  },
  {
    value: "checkout",
    label: "Checkout",
    modules: [
      { name: "Payment form", kib: 41.8 },
      { name: "Address rules", kib: 16.5 },
      { name: "Cart totals", kib: 12.3 },
      { name: "Order receipt", kib: 6.1 },
    ],
  },
] as const;

const kib = (value: number): string => `${fmt.num.format(value)} KiB`;

function explore(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const chosen = bundles.find((bundle) => bundle.value === ctx.filter.bundle);
  const visible = chosen ? [chosen] : bundles;
  const modules = visible.flatMap((bundle) => [...bundle.modules]).sort((a, b) => b.kib - a.kib);
  const data: HierarchyNode = {
    id: "storefront",
    label: "Storefront build",
    children: visible.map((bundle) => ({
      id: bundle.label,
      label: bundle.label,
      // The category labels in the ranking are the same keys used by leaf nodes in all three hierarchies.
      children: bundle.modules.map((module) => ({
        id: module.name,
        label: module.name,
        value: module.kib,
      })),
    })),
  };

  const tiles = panel(
    "Module footprint",
    "Area represents transfer size. Press Enter on a chunk to drill in.",
  );
  const partition = panel(
    "Chunk and module structure",
    "Each band is one level, from the build root to individual modules",
  );
  const rings = panel(
    "Share by dependency level",
    "Arcs encode the same sizes. Press Enter to bring a node to the center.",
  );
  const sizes = panel(
    "Largest modules",
    "Gzipped transfer size by module, ranked within the selected chunks",
    "tall",
  );
  ctx.root.append(
    filterRow(filterBar(ctx, "bundle", "Chunk", bundles)),
    kpiStrip([
      { label: "Gzipped JavaScript", value: kib(modules.reduce((sum, m) => sum + m.kib, 0)) },
      { label: "Modules", value: String(modules.length) },
      { label: "Largest module", value: kib(modules[0]!.kib), delta: modules[0]!.name },
    ]).root,
    grid(2, tiles.root, partition.root),
    grid(2, rings.root, sizes.root),
  );

  const ranking = bar(sizes.host, {
    label: "Module ranking by gzipped transfer size in KiB",
    categories: modules.map((m) => m.name),
    series: [{ name: "Gzip (KiB)", values: Float64Array.from(modules, (m) => m.kib) }],
    orientation: "horizontal",
    yAxis: { label: "Gzip transfer (KiB)" },
  });
  const map = treemap(tiles.host, { data, label: "Bundle size treemap, gzipped KiB" });
  const bands = icicle(partition.host, { data, label: "Build dependency levels, gzipped KiB" });
  const circle = sunburst(rings.host, { data, label: "Bundle size sunburst, gzipped KiB" });
  for (const chart of [ranking, map, bands, circle]) onCleanup(chart);

  const sync = createSyncGroup({ domain: false, selection: false });
  onCleanup(() => sync.destroy());
  for (const chart of [ranking, map, bands, circle]) sync.add(chart);
  for (const [chart, card] of [
    [map, tiles],
    [bands, partition],
    [circle, rings],
  ] as const) {
    onCleanup(
      chart.on("focus", () => {
        const point = chart.readout()?.point;
        card.status.textContent = point ? `${point.path} · ${kib(point.value)}` : "";
      }),
    );
  }
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "19",
  title: "Bundle Explorer",
  lede: "Inspect a storefront release by chunk and module using gzipped JavaScript transfer sizes.",
  pages: [
    {
      id: "explore",
      title: "Release footprint",
      summary:
        "Tab to a chart and use the arrow keys to explore. Enter drills into a treemap branch or sunburst arc, and Escape returns to its parent. Hover and keyboard focus follow matching nodes across the views.",
      render: (ctx) => remountOnFilter(ctx, explore),
    },
  ],
};

export default showcase;
