import { bar } from "axylo/charts/bar";
import { histogram } from "axylo/charts/histogram";
import { line } from "axylo/charts/line";
import { scatter } from "axylo/charts/scatter";
import { brush } from "axylo/features/brush";
import { tooltip } from "axylo/features/tooltip";
import { zoom } from "axylo/features/zoom";
import { disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";
import "./style.css";

const environments = ["Production", "Staging"];
const hour = 3_600_000;
const times = Float64Array.from({ length: 48 }, (_, i) => Date.UTC(2025, 11, 3) + i * hour);
const utc = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});
// The bar chart has no time scale or x formatter for its tooltip, so hours are handed over as ready-made labels.
const timeLabels = Array.from(times, (value) => utc.format(value));
const integer = (value: number) => fmt.int.format(value);
const percent = (value: number) => `${value.toFixed(2)}%`;
const millis = (value: number) => `${integer(value)} ms`;
const rate = (value: number) => `${integer(value)}/min`;
const intensity = (i: number) => Math.exp(-(((i - 32) / 3.1) ** 2));

function sample(staging: boolean) {
  const size = staging ? 480 : 1600;
  const scale = staging ? 0.48 : 1;
  const durations = Float64Array.from({ length: size }, (_, i) => {
    const rank = (((i * 197) % size) + 0.5) / size;
    return Math.round(
      33 +
        430 * scale * rank ** 2 +
        1250 * scale * rank ** 18 +
        ((i * 11) % 29) * (1 + 4 * (1 - rank)),
    );
  });
  const errors = Uint16Array.from(times, (_, i) =>
    Math.round(scale * (4 + ((i * 43) % 17) + 77 * intensity(i) + 7 * (1 + Math.sin(i / 2)))),
  );
  const crashFree = Float64Array.from(
    errors,
    (count, i) => 99.96 - count * 0.011 + 0.026 * Math.sin(i * 1.4),
  );
  const points = [0, 1].map((route) => {
    const x = Float64Array.from({ length: 60 }, (_, i) =>
      Math.round(scale * (24 + 2.2 * ((i * 19) % 61) + route * 30 + 15 * Math.cos(i * 1.4))),
    );
    const y = Float64Array.from(x, (rpm, i) =>
      Math.round(
        72 +
          scale * 70 +
          route * 122 +
          rpm * (1.55 + route * 0.6) +
          72 * Math.cos(i * 2.2) +
          (i % 19 === 2 ? 110 : 0),
      ),
    );
    return {
      name: route === 0 ? "GET /products" : "POST /checkout",
      x,
      y,
      radius: 3.5,
      opacity: 0.82,
    };
  });
  const p95 = durations.slice().sort()[Math.ceil(size * 0.95) - 1]!;
  return { durations, errors, crashFree, points, p95 };
}

function panel(id: string, title: string, description: string) {
  const heading = el("h2", "", title);
  heading.id = `sentry-${id}-heading`;
  const tools = el("div", "trace-tools");
  const host = el("div", "trace-plot");
  host.id = `sentry-${id}-plot`;
  const root = el(
    "section",
    `trace-panel trace-${id}`,
    el("header", "trace-panel-head", el("div", "", heading, el("p", "", description)), tools),
    host,
  );
  root.setAttribute("aria-labelledby", heading.id);
  return { root, tools, host };
}

const showcase: ShowcaseDefinition = {
  id: "10",
  title: "Sentry — Issues & Transaction Latency",
  lede: "Relate transaction timings to error spikes and crash-free sessions.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Issues & Transaction Latency",
      render({ root }) {
        root.classList.add("sc-10");
        const life = disposer();
        const transactions = panel(
          "histogram",
          "Transaction duration",
          "Distribution of sampled requests",
        );
        const issues = panel(
          "errors",
          "Error events",
          "Hourly counts · drag to inspect a time range",
        );
        const sessions = panel(
          "sessions",
          "Crash-free sessions",
          "Share of sessions without a crash by hour",
        );
        const endpoints = panel(
          "scatter",
          "Throughput vs. p95",
          "One point per endpoint and sampling interval",
        );
        const environment = el("select", "", ...environments.map((name) => el("option", "", name)));
        environment.setAttribute("aria-label", "Environment");
        const p95 = el("dd", "");
        const events = el("dd", "");
        const healthy = el("dd", "");
        root.append(
          el(
            "div",
            "trace-layout",
            el(
              "header",
              "trace-sidebar",
              el("strong", "trace-brand", "Sentry"),
              el(
                "div",
                "trace-workspace",
                el("span", "", "Workspace"),
                el("strong", "", "Northstar"),
              ),
              el("div", "trace-current", "Performance"),
            ),
            el(
              "div",
              "trace-content",
              el(
                "div",
                "trace-project",
                el("span", "", "Northstar / "),
                el("strong", "", "atlas-web"),
              ),
              el(
                "div",
                "trace-heading",
                el(
                  "div",
                  "",
                  el("h1", "", "Issues & performance"),
                  el("p", "", "Transaction latency and error monitoring"),
                ),
                el("div", "trace-filters", environment, el("span", "", "Dec 3–4, 2025 · UTC")),
              ),
              el(
                "dl",
                "trace-kpis",
                el("div", "", el("dt", "", "Transaction p95"), p95),
                el("div", "", el("dt", "", "Error events"), events),
                el("div", "", el("dt", "", "Mean hourly crash-free rate"), healthy),
              ),
              el(
                "div",
                "trace-grid",
                transactions.root,
                issues.root,
                endpoints.root,
                sessions.root,
              ),
            ),
          ),
        );

        let snapshot = sample(false);
        const histOptions = () => ({
          label: "Distribution of transaction durations",
          values: snapshot.durations,
          bins: 26,
          xAxis: { format: millis },
        });
        const timelineOptions = () => ({
          label: "Error events per hour",
          data: { categories: timeLabels, series: [{ name: "Errors", values: snapshot.errors }] },
        });
        const sessionOptions = () => ({
          label: "Crash-free session rate by hour",
          data: { x: times, series: [{ name: "Crash-free sessions", values: snapshot.crashFree }] },
          xFormat: (value: number) => utc.format(value),
          yFormat: percent,
          yDomain: [98.6, 100] as const,
        });
        const scatterOptions = () => ({
          label: "Endpoints by throughput and 95th percentile latency",
          series: snapshot.points,
          xAxis: { format: rate },
          yAxis: { format: millis },
        });
        const durations = histogram(transactions.host, histOptions(), { features: [tooltip()] });
        const errorChart = bar(issues.host, timelineOptions(), {
          features: [tooltip(), brush({ mode: "zoom" }), zoom({ requireModifier: true })],
        });
        const crashChart = line(sessions.host, sessionOptions(), { features: [tooltip()] });
        const endpointChart = scatter(endpoints.host, scatterOptions(), {
          features: [tooltip(), zoom({ requireModifier: true })],
        });
        for (const chart of [durations, errorChart, crashChart, endpointChart]) life.add(chart);

        const table = el("button", "", "Show table");
        table.type = "button";
        table.setAttribute("aria-controls", transactions.host.id);
        const syncTable = () => {
          const open = transactions.host.querySelector(".axylo-table") !== null;
          table.setAttribute("aria-expanded", String(open));
          table.textContent = open ? "Hide table" : "Show table";
        };
        table.addEventListener("click", () => {
          if (table.getAttribute("aria-expanded") === "true") {
            durations.closeTable();
            table.focus();
          } else {
            durations.openTable();
          }
        });
        transactions.tools.append(table);
        syncTable();
        const observer = new MutationObserver(syncTable);
        const stage = transactions.host.querySelector(".axylo-stage");
        if (stage) observer.observe(stage, { childList: true });
        life.add(() => observer.disconnect());

        const reset = (onReset: () => void) => {
          const button = el("button", "", "Reset zoom");
          button.type = "button";
          button.addEventListener("click", onReset);
          return button;
        };
        issues.tools.append(
          reset(() => {
            errorChart.brush.clear();
            errorChart.zoom.reset();
          }),
        );
        endpoints.tools.append(reset(() => endpointChart.zoom.reset()));
        endpoints.root.append(
          el(
            "div",
            "trace-legend",
            el("span", "trace-products", "GET /products"),
            el("span", "trace-checkout", "POST /checkout"),
          ),
        );

        const showTotals = () => {
          p95.textContent = millis(snapshot.p95);
          events.textContent = integer(snapshot.errors.reduce((sum, value) => sum + value, 0));
          healthy.textContent = percent(
            snapshot.crashFree.reduce((sum, value) => sum + value, 0) / times.length,
          );
        };
        environment.addEventListener("change", () => {
          snapshot = sample(environment.selectedIndex === 1);
          errorChart.brush.clear();
          errorChart.zoom.reset();
          endpointChart.zoom.reset();
          durations.update(histOptions());
          errorChart.update(timelineOptions());
          crashChart.update(sessionOptions());
          endpointChart.update(scatterOptions());
          showTotals();
        });
        showTotals();

        return () => life.run();
      },
    },
  ],
};
export default showcase;
