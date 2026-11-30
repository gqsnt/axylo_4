import { area } from "axylo/charts/area";
import { bar } from "axylo/charts/bar";
import { compact } from "axylo/charts/compact";
import { line } from "axylo/charts/line";
import { tooltip } from "axylo/features/tooltip";
import { disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";
import "./style.css";

const hour = 3_600_000;
const cutoff = Date.UTC(2025, 11, 5);
const ranges = [
  { label: "24h", hours: 24, bucket: 1 },
  { label: "7d", hours: 168, bucket: 6 },
  { label: "30d", hours: 720, bucket: 24 },
] as const;
const smallNumber = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const dateLabel = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const hourLabel = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const vitalNames = ["LCP", "INP", "CLS"];
const totalOf = (values: Float64Array) => values.reduce((total, value) => total + value, 0);
const asMs = (value: number) => `${fmt.int.format(value)} ms`;
const asPercent = (value: number) => `${fmt.num.format(value)}%`;

function makeTraffic(range: (typeof ranges)[number]) {
  const x = Float64Array.from(
    { length: range.hours / range.bucket },
    (_, i) => cutoff - (range.hours - i * range.bucket) * hour,
  );
  const numberOfRequests = (offset: number) => {
    const daily = Math.sin(((offset - 7) * Math.PI) / 12);
    const weekly = Math.sin(((offset + 18) * Math.PI) / 84);
    return (
      650 + daily * 170 + weekly * 110 + 70 * Math.sin(offset * 1.03) + 52 * Math.cos(offset * 0.47)
    );
  };
  const cached = new Float64Array(x.length);
  const origin = new Float64Array(x.length);
  const east = new Float64Array(x.length);
  const europe = new Float64Array(x.length);
  const good = new Float64Array(vitalNames.length);
  let samples = 0;
  x.forEach((value, i) => {
    const start = (value - cutoff) / hour;
    for (let offset = start; offset < start + range.bucket; offset++) {
      const requests = numberOfRequests(offset);
      const cacheShare = 0.82 + Math.sin(offset / 25) * 0.04 - 0.1 * Math.cos(offset / 12) ** 16;
      cached[i]! += Math.round(requests * cacheShare);
      origin[i]! += Math.round(requests * (1 - cacheShare));
      const observed = Math.round(requests * 0.33);
      samples += observed;
      good[0]! += Math.round(observed * (0.9 + 0.048 * Math.sin(offset / 52)));
      good[1]! += Math.round(observed * (0.97 + 0.018 * Math.sin(offset / 38 + 2)));
      good[2]! += Math.round(observed * (0.94 + 0.032 * Math.cos(offset / 71)));
    }
    east[i] =
      35 + 8 * Math.sin(start / 9) + 4 * Math.cos(start / 2.8) + 22 * Math.cos(start / 16) ** 14;
    europe[i] =
      57 + 10 * Math.sin(start / 12) + 6 * Math.cos(start / 3.9) + 32 * Math.cos(start / 18) ** 16;
  });
  const healthy = good.map((value) => (100 * value) / samples);
  return { x, cached, origin, east, europe, healthy };
}

function key(text: string, color: string) {
  return el("span", `edge-key ${color}`, text);
}

const showcase: ShowcaseDefinition = {
  id: "08",
  title: "Vercel — Edge Traffic & Web Vitals",
  lede: "Explore how the edge cache and regional latency affect a production deployment.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Edge Traffic & Web Vitals",
      render({ root }) {
        root.classList.add("sc-08");
        const life = disposer();
        const periods = el("div", "edge-period");
        periods.setAttribute("role", "group");
        periods.setAttribute("aria-label", "Analytics time range");
        const buttons = ranges.map((range, i) => {
          const button = el("button", "", range.label);
          button.type = "button";
          button.setAttribute("aria-pressed", String(i === 0));
          button.addEventListener("click", () => select(i));
          return button;
        });
        periods.append(...buttons);
        const total = el("strong", "edge-total");
        const share = el("strong", "edge-share");
        const dates = el("span", "edge-dates");
        const sparkHost = el("div", "edge-spark");
        const trafficHost = el("div", "edge-plot");
        const vitalsHost = el("div", "edge-plot");
        const latencyHost = el("div", "edge-plot");

        root.append(
          el(
            "header",
            "edge-top",
            el(
              "div",
              "edge-context",
              el("strong", "edge-brand", "Vercel"),
              el("span", "", "northstar"),
              el("strong", "edge-project", "atlas-web"),
            ),
            el("span", "edge-env", "Production"),
          ),
          el(
            "div",
            "edge-body",
            el(
              "div",
              "edge-heading",
              el(
                "div",
                "",
                el("h1", "", "Analytics"),
                el("p", "", "Edge traffic and real-user performance"),
              ),
              el("div", "edge-range", dates, periods),
            ),
            el(
              "section",
              "edge-traffic",
              el(
                "header",
                "edge-traffic-head",
                el("div", "edge-stat", el("h2", "", "Edge requests"), total),
                el(
                  "div",
                  "edge-cache-stat",
                  el("div", "edge-stat", el("span", "", "Cache hit rate"), share),
                  sparkHost,
                ),
              ),
              trafficHost,
              el(
                "div",
                "edge-chart-footer",
                key("Edge cached", "edge-cached"),
                key("Origin", "edge-origin"),
              ),
            ),
            el(
              "div",
              "edge-details",
              el(
                "section",
                "edge-vitals",
                el(
                  "header",
                  "edge-section-head",
                  el("h2", "", "Core Web Vitals"),
                  el("p", "", "Share of experiences rated good"),
                ),
                vitalsHost,
                el(
                  "p",
                  "edge-vital-note",
                  "Good thresholds · LCP ≤ 2.5 s · INP ≤ 200 ms · CLS ≤ 0.1",
                ),
              ),
              el(
                "section",
                "edge-latency",
                el(
                  "header",
                  "edge-section-head",
                  el("h2", "", "Edge latency"),
                  el("p", "", "Median response time by region"),
                ),
                latencyHost,
                el(
                  "div",
                  "edge-chart-footer",
                  key("iad1 · Washington, D.C.", "edge-east"),
                  key("fra1 · Frankfurt", "edge-europe"),
                ),
              ),
            ),
          ),
        );

        let current: (typeof ranges)[number] = ranges[0];
        let series = makeTraffic(current);
        const formatTime = (value: number) =>
          (current.hours === 24 ? hourLabel : dateLabel).format(value);
        const trafficOptions = () => ({
          label: "Edge and origin requests by time bucket",
          stacked: true,
          xAxis: { format: formatTime },
          yAxis: { format: (value: number) => smallNumber.format(value) },
          data: {
            x: series.x,
            series: [
              { name: "Edge cached", values: series.cached },
              { name: "Origin", values: series.origin },
            ],
          },
        });
        const vitalOptions = () => ({
          label: "Share of experiences rated good by Web Vital",
          data: {
            categories: vitalNames,
            series: [{ name: "Good experiences (%)", values: series.healthy }],
          },
          yDomain: [0, 100] as const,
          yAxis: { format: asPercent },
        });
        const latencyOptions = () => ({
          label: "Median edge latency by region",
          xFormat: formatTime,
          yFormat: asMs,
          yDomain: [15, 110] as const,
          data: {
            x: series.x,
            series: [
              { name: "iad1", values: series.east },
              { name: "fra1", values: series.europe },
            ],
          },
        });
        const sparkOptions = () => ({
          values: series.cached.map((value, i) => (100 * value) / (value + series.origin[i]!)),
          kind: "line" as const,
          label: "Cache hit rate trend",
          color: "#34d399",
          height: 34,
        });

        const hits = area(trafficHost, trafficOptions(), { features: [tooltip()] });
        const vitals = bar(vitalsHost, vitalOptions(), { features: [tooltip()] });
        const latency = line(latencyHost, latencyOptions(), { features: [tooltip()] });
        const spark = compact(sparkHost, sparkOptions());
        for (const chart of [hits, vitals, latency, spark]) life.add(chart);

        const showTotals = () => {
          const cached = totalOf(series.cached);
          const requests = cached + totalOf(series.origin);
          total.textContent = fmt.int.format(requests);
          share.textContent = asPercent((100 * cached) / requests);
          dates.textContent = `${dateLabel.format(series.x[0]!)} – ${dateLabel.format(cutoff - 1)} · UTC`;
        };
        const select = (index: number) => {
          const range = ranges[index]!;
          if (range === current) return;
          current = range;
          series = makeTraffic(range);
          buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === index)));
          hits.update(trafficOptions());
          vitals.update(vitalOptions());
          latency.update(latencyOptions());
          spark.update(sparkOptions());
          showTotals();
        };
        showTotals();

        return () => life.run();
      },
    },
  ],
};
export default showcase;
