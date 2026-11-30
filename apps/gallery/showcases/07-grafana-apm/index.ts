import { area } from "axylo/charts/area";
import { gauge } from "axylo/charts/gauge";
import { heatmap } from "axylo/charts/heatmap";
import { line } from "axylo/charts/line";
import { crosshair } from "axylo/features/crosshair";
import { stream } from "axylo/features/stream";
import { tooltip } from "axylo/features/tooltip";
import { zoom } from "axylo/features/zoom";
import { syncCharts } from "axylo/sync";
import { disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";
import "./style.css";

const minute = 60_000;
const epoch = Date.UTC(2025, 11, 4, 14);
const count = 31;
const ranges = [
  { label: "Last 1 hour", step: 2 },
  { label: "Last 6 hours", step: 12 },
  { label: "Last 24 hours", step: 48 },
];
const clock = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
const percentiles = ["p50", "p95", "p99"];
const bands = [">512 ms", "256–512", "128–256", "64–128", "32–64", "<32 ms"];
const bounds = [768, 384, 192, 96, 48, 16];
const millis = (value: number) => `${fmt.int.format(value)} ms`;
const rate = (value: number) => `${fmt.int.format(value)}/s`;

const load = (n: number) => Math.pow((1 + Math.cos(n / 23)) / 2, 10);
const requests = (n: number) =>
  830 + 98 * Math.sin(n / 30) + 52 * Math.cos(n / 4.7) + 37 * Math.sin(n / 1.65) + 210 * load(n);
const baseline = (n: number) => 57 + 8 * Math.cos(n / 12) + 5 * Math.sin(n / 2.8) + 24 * load(n);
const latencyAt = (n: number, series: number) =>
  baseline(n) * [1, 2.7, 4.15][series]! + series * (9 * Math.sin(n / 3.1) + 55 * load(n));
const errorRate = (n: number) => 0.00012 + 0.00018 * load(n) + 0.000045 * (1 + Math.sin(n / 9));

function readings(end: number, step: number) {
  const ticks = Float64Array.from({ length: count }, (_, i) => end - (count - 1 - i) * step);
  const x = Float64Array.from(ticks, (tick) => epoch + tick * minute);
  const durations = percentiles.map((_, series) =>
    Float64Array.from(ticks, (tick) => latencyAt(tick, series)),
  );
  const traffic = Float64Array.from(ticks, requests);
  const failures = ticks.reduce((sum, tick, i) => sum + errorRate(tick) * traffic[i]!, 0);
  const availability = 1 - failures / traffic.reduce((sum, value) => sum + value, 0);
  const density = Float64Array.from({ length: bands.length * count }, (_, i) => {
    const col = i % count;
    const midpoint = bounds[Math.floor(i / count)]!;
    const logDistance = Math.log2(midpoint / durations[0]![col]!);
    return Math.round(100 * Math.exp(-(logDistance ** 2) / 2.6) * (traffic[col]! / 1200));
  });
  return { x, durations, traffic, availability, density };
}

function panel(title: string, detail: string, className = "") {
  const tools = el("div", "signal-tools");
  const host = el("div", "signal-plot");
  const root = el(
    "section",
    `signal-panel ${className}`,
    el(
      "header",
      "signal-panel-head",
      el("div", "", el("h2", "", title), el("p", "", detail)),
      tools,
    ),
    host,
  );
  return { root, tools, host };
}

const showcase: ShowcaseDefinition = {
  id: "07",
  title: "Grafana — Golden Signals APM",
  lede: "Watch service latency, traffic, and the remaining production error budget.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Golden Signals APM",
      render({ root }) {
        root.classList.add("sc-07");
        const life = disposer();
        const latency = panel("Request latency", "Duration by percentile", "signal-latency");
        const traffic = panel("Request rate", "HTTP requests per second", "signal-traffic");
        const distribution = panel(
          "Latency heatmap",
          "Relative request density by duration bucket",
          "signal-density",
        );
        const budget = panel(
          "Error budget remaining",
          "Availability objective · 99.9%",
          "signal-budget",
        );

        const windowSelect = el(
          "select",
          "signal-range",
          ...ranges.map(({ label }, i) => {
            const option = el("option", "", label);
            option.value = String(i);
            return option;
          }),
        );
        windowSelect.value = "1";
        windowSelect.setAttribute("aria-label", "Time range");
        const live = el("button", "signal-live", "Live Stream");
        live.type = "button";
        live.setAttribute("aria-pressed", "false");
        const reset = el("button", "signal-reset", "Reset zoom");
        reset.type = "button";
        const ending = el("span", "signal-time");
        const lastP95 = el("dd", "");
        const lastRate = el("dd", "");
        const lastAvailability = el("dd", "");
        const readingsBar = el(
          "dl",
          "signal-summary",
          el("div", "", el("dt", "", "P95 latency"), lastP95),
          el("div", "", el("dt", "", "Request rate"), lastRate),
          el("div", "", el("dt", "", "Availability"), lastAvailability),
        );

        const keys = percentiles.map((label, i) => el("span", `signal-key key-${i}`, label));
        latency.tools.append(...keys);
        distribution.tools.append(
          el(
            "span",
            "signal-ramp",
            el("span", "", "Low"),
            el("span", "signal-ramp-color"),
            el("span", "", "High"),
          ),
        );
        root.append(
          el(
            "header",
            "signal-top",
            el(
              "div",
              "signal-brand",
              el("strong", "", "Grafana"),
              el("span", "", "Observability / Services"),
            ),
            el("div", "signal-controls", ending, windowSelect, live, reset),
          ),
          el(
            "div",
            "signal-body",
            el(
              "div",
              "signal-heading",
              el(
                "div",
                "",
                el("p", "signal-env", "production · checkout-api"),
                el("h1", "", "Golden Signals"),
              ),
              readingsBar,
            ),
            el("div", "signal-grid", latency.root, traffic.root, distribution.root, budget.root),
          ),
        );

        let end = 0;
        const step = () => ranges[Number(windowSelect.value)]!.step;
        let snapshot = readings(end, step());
        const budgetOptions = () => ({
          label: "Remaining error budget",
          value: Math.round((snapshot.availability - 0.999) * 100_000),
          min: 0,
          max: 100,
          unit: "%",
          startAngle: -Math.PI * 0.7,
          endAngle: Math.PI * 0.7,
          zones: [
            { from: 0, to: 25, label: "Low", color: "#f2495c" },
            { from: 25, to: 60, label: "Watch", color: "#ff9830" },
            { from: 60, to: 100, label: "Healthy", color: "#73bf69" },
          ],
        });
        const heatmapOptions = () => ({
          label: "Latency bucket density over time",
          values: snapshot.density,
          xLabels: Array.from(snapshot.x, (value) => clock.format(value)),
          yLabels: bands,
          color: { domain: [0, 100] as const, stops: ["#202431", "#4b2852", "#b95156", "#fbbb63"] },
        });
        const gaugeChart = gauge(budget.host, budgetOptions(), { features: [tooltip()] });
        const heatmapChart = heatmap(distribution.host, heatmapOptions(), {
          features: [tooltip()],
        });
        life.add(gaugeChart);
        life.add(heatmapChart);

        const showSummary = () => {
          lastP95.textContent = millis(snapshot.durations[1]![count - 1]!);
          lastRate.textContent = rate(snapshot.traffic[count - 1]!);
          lastAvailability.textContent = `${(snapshot.availability * 100).toFixed(3)}%`;
          ending.textContent = `${clock.format(snapshot.x[count - 1]!)} UTC`;
        };
        const trafficOptions = () => ({
          label: "Request rate over time",
          xAxis: { format: (value: number) => clock.format(value) },
          yAxis: { format: rate },
          data: { x: snapshot.x, series: [{ name: "Requests/s", values: snapshot.traffic }] },
        });
        const setLive = (enabled: boolean) => {
          if (timer !== undefined) window.clearInterval(timer);
          timer = enabled ? window.setInterval(() => timeline.advance(), 1800) : undefined;
          live.setAttribute("aria-pressed", String(enabled));
        };
        const mountTimeline = () => {
          const scope = disposer();
          const latencyChart = line(
            latency.host,
            {
              label: "Request latency by percentile",
              xFormat: (value) => clock.format(value),
              yFormat: millis,
              yDomain: [0, 650],
              data: {
                x: snapshot.x,
                series: percentiles.map((name, i) => ({ name, values: snapshot.durations[i]! })),
              },
            },
            {
              features: [
                tooltip(),
                crosshair({ snap: true }),
                zoom({ requireModifier: true }),
                stream({ keep: count }),
              ],
            },
          );
          const trafficChart = area(traffic.host, trafficOptions(), {
            features: [tooltip(), crosshair({ snap: true }), zoom({ requireModifier: true })],
          });
          scope.add(latencyChart);
          scope.add(trafficChart);
          scope.add(syncCharts([latencyChart, trafficChart], { selection: false }));
          scope.add(
            latencyChart.on("view", (value) => {
              if (value !== null) setLive(false);
            }),
          );
          scope.add(
            trafficChart.on("view", (value) => {
              if (value !== null) setLive(false);
            }),
          );
          let seeded = false;
          return {
            reset: () => latencyChart.zoom.reset(),
            advance() {
              if (!seeded) {
                // This stream owns its retention window, so seed it before appending the first live sample.
                latencyChart.stream.appendBatch(snapshot.x, snapshot.durations);
                seeded = true;
              }
              end += step();
              snapshot = readings(end, step());
              latencyChart.stream.append(
                snapshot.x[count - 1]!,
                ...snapshot.durations.map((values) => values[count - 1]!),
              );
              trafficChart.update(trafficOptions());
              gaugeChart.update(budgetOptions());
              heatmapChart.update(heatmapOptions());
              showSummary();
            },
            destroy: scope.run,
          };
        };

        let timer: number | undefined;
        let timeline = mountTimeline();
        showSummary();
        live.addEventListener("click", () => {
          const enabled = timer === undefined;
          if (enabled) timeline.reset();
          setLive(enabled);
        });
        reset.addEventListener("click", () => timeline.reset());
        windowSelect.addEventListener("change", () => {
          timeline.destroy();
          snapshot = readings(end, step());
          timeline = mountTimeline();
          gaugeChart.update(budgetOptions());
          heatmapChart.update(heatmapOptions());
          showSummary();
        });
        life.add(() => {
          setLive(false);
          timeline.destroy();
        });
        return () => life.run();
      },
    },
  ],
};
export default showcase;
