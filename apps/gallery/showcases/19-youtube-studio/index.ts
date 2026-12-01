import './style.css';
import { area } from 'axylo/charts/area';
import { bar } from 'axylo/charts/bar';
import { compact } from 'axylo/charts/compact';
import { donut } from 'axylo/charts/donut';
import { line, type LineOptions } from 'axylo/charts/line';
import { animate } from 'axylo/features/animate';
import { crosshair } from 'axylo/features/crosshair';
import { tooltip } from 'axylo/features/tooltip';
import { createSyncGroup } from 'axylo/sync';
import {
  disposer,
  el,
  fmt,
  type FilterState,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const views = new Float64Array([
  1840, 2210, 2155, 2830, 3470, 3050, 2745, 3310, 4090, 5350, 4750, 4200, 4590, 5540,
]);
const watch = new Float64Array([
  104, 120, 114, 151, 190, 166, 157, 184, 231, 316, 273, 240, 260, 328,
]);
const subscribers = new Float64Array([9, 14, 11, 18, 24, 21, 17, 26, 42, 63, 53, 38, 45, 59]);
const compactNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const metrics = {
  views: {
    name: "Views",
    values: views,
    format: (v: number) => compactNumber.format(v),
    gain: "+24%",
  },
  watch: {
    name: "Watch time",
    values: watch,
    format: (v: number) => `${compactNumber.format(v)} h`,
    gain: "+19%",
  },
  subscribers: {
    name: "Subscribers",
    values: subscribers,
    format: (v: number) => fmt.int.format(v),
    gain: "+31%",
  },
};
const metricIds = ["views", "watch", "subscribers"] as const;
type Metric = (typeof metricIds)[number];
const days = Uint8Array.from(views, (_, i) => i + 5);
const dayLabel = (v: number) => `Oct ${v}`;
const percent = (v: number) => `${v}%`;
const blue = "var(--axylo-series-1)";
const devices = [
  { label: "Mobile", value: 54, color: blue },
  { label: "Computer", value: 24, color: "var(--axylo-series-2)" },
  { label: "TV", value: 15, color: "var(--axylo-series-3)" },
  { label: "Tablet", value: 7, color: "var(--axylo-series-4)" },
];
const retention = new Float64Array([100, 79, 73, 68, 68, 65, 64, 61, 58, 58, 60, 56, 49]);
const returning = new Float64Array([
  342, 370, 353, 492, 612, 583, 526, 630, 719, 920, 841, 751, 792, 976,
]);

function performanceOptions(metric: Metric): LineOptions {
  const item = metrics[metric];
  return {
    label: `${item.name} by day`,
    data: { x: days, series: [{ name: item.name, values: item.values, color: blue }] },
    xFormat: dayLabel,
    yFormat: item.format,
    xAxis: { ticks: () => [5, 8, 11, 14, 18] },
  };
}

function activeMetric(filter: FilterState): Metric {
  const key = filter.metric;
  return key === "watch" || key === "subscribers" ? key : "views";
}

function sectionLink(label: string, id: string, target: HTMLElement) {
  target.id = id;
  target.tabIndex = -1;
  const link = el("a", "section-link", label);
  link.href = `#${id}`;
  link.addEventListener("click", (event) => {
    event.preventDefault();
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: "start" });
  });
  return link;
}

function render(ctx: PageContext) {
  ctx.root.classList.add("sc-19");
  const clean = disposer();
  const play = el("span", "play-mark");
  play.setAttribute("aria-hidden", "true");
  const avatar = el("span", "avatar", "NF");
  avatar.setAttribute("aria-hidden", "true");
  const tabs = el("div", "metrics");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Performance metric");
  const performance = el("div", "performance-content");
  performance.id = "sc-19-performance";
  performance.setAttribute("role", "tabpanel");
  const heroHost = el("div", "performance-chart");
  const retentionHost = el("div", "retention-chart");
  const trafficHost = el("div", "traffic-chart");
  const devicesHost = el("div", "device-chart");
  const returningHost = el("div", "returning-chart");
  const hero = el("section", "hero", el("h2", "", "Channel performance"), tabs, performance);
  const retentionSection = el(
    "section",
    "retention",
    el("h2", "", "Audience retention"),
    el("p", "secondary", "How I shoot a city at night · 12:00"),
    retentionHost,
  );

  const tiles = metricIds.map((key) => {
    const item = metrics[key];
    const total = item.values.reduce((sum, value) => sum + value, 0);
    const spark = el("span", "metric-spark");
    spark.setAttribute("aria-hidden", "true");
    const button = el(
      "button",
      "metric",
      el("span", "metric-name", item.name),
      el("strong", "", item.format(total)),
      el("span", "gain", item.gain),
      spark,
    );
    button.type = "button";
    button.id = `sc-19-metric-${key}`;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", performance.id);
    return { key, button, spark, values: item.values };
  });
  tabs.append(...tiles.map((tile) => tile.button));
  performance.append(heroHost);
  ctx.root.append(
    el(
      "header",
      "studio-bar",
      el("span", "brand", play, "Studio"),
      el("span", "studio-user", "North Frame"),
    ),
    el(
      "div",
      "studio-layout",
      el(
        "aside",
        "channel",
        el(
          "div",
          "channel-meta",
          avatar,
          el("strong", "", "North Frame"),
          el("p", "", "Your channel"),
        ),
        el(
          "nav",
          "",
          sectionLink("Overview", "sc-19-overview", hero),
          sectionLink("Audience", "sc-19-audience", retentionSection),
        ),
      ),
      el(
        "div",
        "workspace",
        el(
          "header",
          "workspace-title",
          el("h1", "", "Channel analytics"),
          el("p", "dates", "Oct 5–18, 2026", el("span", "", "Last 14 days")),
        ),
        hero,
        el(
          "div",
          "analytics-grid",
          retentionSection,
          el(
            "section",
            "returning",
            el("h2", "", "Returning viewers"),
            el("p", "secondary", "Daily viewers who watched before"),
            returningHost,
          ),
          el(
            "section",
            "traffic",
            el("h2", "", "How viewers find your videos"),
            el("p", "secondary", "Share of views by traffic source"),
            trafficHost,
          ),
          el(
            "section",
            "devices",
            el("h2", "", "Device type"),
            el("p", "secondary", "Share of watch time"),
            devicesHost,
            el(
              "ul",
              "device-key",
              ...devices.map((device, i) =>
                el(
                  "li",
                  "",
                  el("span", `dot device-${i}`),
                  device.label,
                  el("strong", "", percent(device.value)),
                ),
              ),
            ),
          ),
        ),
      ),
    ),
  );

  for (const tile of tiles) {
    clean.add(
      compact(tile.spark, {
        color: blue,
        label: `${metrics[tile.key].name} trend`,
        values: tile.values,
      }),
    );
  }

  let selected = activeMetric(ctx.filter);
  const primary = line(heroHost, performanceOptions(selected), {
    features: [tooltip(), crosshair({ snap: true }), animate()],
  });
  clean.add(primary);
  const updateTabs = () => {
    for (const tile of tiles) {
      tile.button.setAttribute("aria-selected", String(tile.key === selected));
      tile.button.tabIndex = tile.key === selected ? 0 : -1;
    }
    performance.setAttribute("aria-labelledby", `sc-19-metric-${selected}`);
  };
  const select = (metric: Metric) => {
    if (metric !== selected) ctx.setFilter("metric", metric === "views" ? null : metric);
  };
  updateTabs();
  tiles.forEach((tile, index) => {
    tile.button.addEventListener("click", () => select(tile.key));
    tile.button.addEventListener("keydown", (event) => {
      const last = tiles.length - 1;
      const next =
        event.key === "ArrowLeft"
          ? (index + last) % tiles.length
          : event.key === "ArrowRight"
            ? (index + 1) % tiles.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? last
                : null;
      if (next === null) return;
      event.preventDefault();
      const target = tiles[next]!;
      select(target.key);
      target.button.focus();
    });
  });
  clean.add(
    ctx.onFilter((filter) => {
      const next = activeMetric(filter);
      if (next === selected) return;
      selected = next;
      updateTabs();
      primary.update(performanceOptions(next));
    }),
  );

  const audience = line(
    returningHost,
    {
      label: "Returning viewers by day",
      data: { x: days, series: [{ name: "Returning viewers", values: returning, color: blue }] },
      xFormat: dayLabel,
      xAxis: { ticks: () => [5, 11, 18] },
      yFormat: (value) => compactNumber.format(value),
    },
    { features: [tooltip(), crosshair({ snap: true }), animate()] },
  );
  clean.add(audience);
  const sync = createSyncGroup({ domain: false, selection: false });
  sync.add(primary);
  sync.add(audience);
  clean.add(sync);

  clean.add(
    area(
      retentionHost,
      {
        label: "Audience retention over the video",
        data: {
          x: Uint8Array.from(retention, (_, i) => i),
          series: [{ name: "Still watching", values: retention, color: blue }],
        },
        xAxis: { format: (v) => `${String(v).padStart(2, "0")}:00` },
        yAxis: { format: percent },
        yDomain: [0, 100],
      },
      { features: [tooltip(), animate()] },
    ),
  );
  clean.add(
    bar(
      trafficHost,
      {
        label: "Share of views by traffic source",
        orientation: "horizontal",
        categories: ["Browse features", "Suggested videos", "YouTube search", "External", "Other"],
        series: [
          { name: "Share of views", values: new Float64Array([38, 29, 19, 8, 6]), color: blue },
        ],
        yAxis: { format: percent },
        yDomain: [0, 50],
      },
      { features: [tooltip(), animate()] },
    ),
  );
  clean.add(
    donut(
      devicesHost,
      { label: "Share of watch time by device", data: devices, innerRadiusRatio: 0.72 },
      { features: [tooltip(), animate()] },
    ),
  );
  return clean.run;
}

const showcase: ShowcaseDefinition = {
  id: "19",
  title: "YouTube Studio — Creator Analytics",
  lede: "Follow channel performance, viewer retention and how people find your videos.",
  pages: [{ id: "overview", title: "Overview", summary: "Creator Analytics", render }],
};
export default showcase;
