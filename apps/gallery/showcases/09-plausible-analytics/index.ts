import { area } from "axylo/charts/area";
import { bar } from "axylo/charts/bar";
import { tooltip } from "axylo/features/tooltip";
import { disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";
import "./style.css";

const sources = ["Direct", "Google", "GitHub", "Hacker News", "Newsletter"] as const;
const pages = ["/", "/docs", "/blog", "/pricing", "/changelog"] as const;
const sourceWeights = [0.37, 0.3, 0.17, 0.11, 0.05];
const pageWeights = [0.43, 0.25, 0.14, 0.11, 0.07];
const days = Float64Array.from({ length: 14 }, (_, i) => Date.UTC(2025, 10, 21 + i));
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const integer = (value: number) => fmt.int.format(value);
const duration = (value: number) => {
  const seconds = Math.round(value);
  return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
};
const metrics = [
  { id: "visitors", label: "Unique Visitors", format: integer },
  { id: "pageviews", label: "Pageviews", format: integer },
  { id: "bounce", label: "Bounce Rate", format: (value: number) => fmt.pct.format(value / 100) },
  { id: "duration", label: "Duration", format: duration },
];
const shape = [0.95, 0.71, 0.65, 1.09, 1.16, 1.34, 1.22, 1.04, 0.76, 0.69, 1.38, 1.47, 1.19, 1.1];
const initials = Float64Array.from(
  { length: days.length * sources.length * pages.length },
  (_, i) => {
    const day = Math.floor(i / (sources.length * pages.length));
    const source = Math.floor(i / pages.length) % sources.length;
    const page = i % pages.length;
    return Math.round(
      675 *
        shape[day]! *
        sourceWeights[source]! *
        pageWeights[page]! *
        (1 + 0.22 * Math.sin(day * 2.5 + source + page)),
    );
  },
);

function summarize(traffic: Float64Array, sourceFilter: number, pageFilter: number) {
  const series = metrics.map(() => new Float64Array(days.length));
  const totals = new Float64Array(metrics.length);
  const bySource = new Float64Array(sources.length);
  const byPage = new Float64Array(pages.length);
  traffic.forEach((visits, i) => {
    const day = Math.floor(i / (sources.length * pages.length));
    const source = Math.floor(i / pages.length) % sources.length;
    const page = i % pages.length;
    if (pageFilter < 0 || page === pageFilter) bySource[source]! += visits;
    if (sourceFilter < 0 || source === sourceFilter) byPage[page]! += visits;
    if ((sourceFilter >= 0 && source !== sourceFilter) || (pageFilter >= 0 && page !== pageFilter))
      return;
    series[0]![day]! += visits;
    series[1]![day]! += Math.round(visits * (1.55 + page * 0.18 + (day % 4) * 0.09));
    series[2]![day]! += visits * (36 + source * 4 + 5 * Math.sin(day));
    series[3]![day]! += visits * (81 + page * 10 + 17 * Math.cos(day / 1.2 + source));
  });
  series.forEach((values, i) => {
    totals[i] = values.reduce((sum, value) => sum + value, 0);
  });
  for (const i of [2, 3]) {
    totals[i]! /= totals[0]!;
    series[i] = series[i]!.map((value, day) => value / series[0]![day]!);
  }
  return { series, totals, bySource, byPage };
}

function breakdown(title: string, label: string, values: readonly string[]) {
  const select = el(
    "select",
    "",
    el("option", "", `All ${label.toLowerCase()}s`),
    ...values.map((text) => el("option", "", text)),
  );
  select.setAttribute("aria-label", `Filter by ${label.toLowerCase()}`);
  const host = el("div", "web-rank-plot");
  const root = el(
    "section",
    "web-breakdown",
    el(
      "header",
      "web-breakdown-head",
      el("div", "", el("h2", "", title), el("p", "", "Unique visitors")),
      select,
    ),
    host,
  );
  return { root, host, select };
}

const showcase: ShowcaseDefinition = {
  id: "09",
  title: "Plausible — Live Web Analytics",
  lede: "Explore a privacy-first view of traffic, engagement, referrers, and landing pages.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Live Web Analytics",
      render(ctx) {
        ctx.root.classList.add("sc-09");
        const life = disposer();
        const host = el("div", "web-hero-plot");
        const heroTitle = el("h2", "", "Unique Visitors");
        const live = el("button", "web-live", "Live updates");
        live.type = "button";
        live.setAttribute("aria-pressed", "true");
        const current = el("span", "web-current");
        const source = breakdown("Top Sources", "Source", sources);
        const page = breakdown("Top Pages", "Page", pages);
        const values = metrics.map(() => el("strong"));
        const buttons = metrics.map(({ id, label }, i) => {
          const button = el("button", "web-metric", el("span", "", label), values[i]!);
          button.type = "button";
          button.addEventListener("click", () => ctx.setFilter("metric", i === 0 ? null : id));
          return button;
        });
        const strip = el("div", "web-strip", ...buttons);
        strip.setAttribute("role", "group");
        strip.setAttribute("aria-label", "Overview metric");
        ctx.root.append(
          el(
            "header",
            "web-top",
            el("strong", "web-brand", "Plausible"),
            el("span", "", "Site analytics"),
          ),
          el(
            "div",
            "web-body",
            el(
              "div",
              "web-heading",
              el("div", "", el("h1", "", "atlas.dev"), el("p", "", "Nov 21 – Dec 4, 2025 · UTC")),
              el("div", "web-session", live, current),
            ),
            el(
              "section",
              "web-hero",
              strip,
              el("div", "web-hero-head", heroTitle, el("span", "", "Per day")),
              host,
            ),
            el("div", "web-rankings", source.root, page.root),
          ),
        );

        const visits = initials.slice();
        let metric = 0;
        let sourceFilter = -1;
        let pageFilter = -1;
        let snapshot = summarize(visits, sourceFilter, pageFilter);
        const chartOptions = () => {
          const { label, format } = metrics[metric]!;
          return {
            label: `${label} by day`,
            xAxis: { format: (value: number) => date.format(value) },
            yAxis: { format },
            data: { x: days, series: [{ name: label, values: snapshot.series[metric]! }] },
          };
        };
        const rankOptions = (label: string, labels: readonly string[], counts: Float64Array) => {
          const order = Array.from(counts.keys()).sort((a, b) => counts[b]! - counts[a]!);
          return {
            label,
            orientation: "horizontal" as const,
            data: {
              categories: order.map((i) => labels[i]!),
              series: [{ name: "Visitors", values: Float64Array.from(order, (i) => counts[i]!) }],
            },
            yAxis: { format: integer },
          };
        };
        const hero = area(host, chartOptions(), { features: [tooltip()] });
        const sourceChart = bar(
          source.host,
          rankOptions("Visitors by source", sources, snapshot.bySource),
          { features: [tooltip({ mode: "nearest" })] },
        );
        const pageChart = bar(page.host, rankOptions("Visitors by page", pages, snapshot.byPage), {
          features: [tooltip({ mode: "nearest" })],
        });
        for (const chart of [hero, sourceChart, pageChart]) life.add(chart);

        const showTotals = () => {
          buttons.forEach((button, i) => button.setAttribute("aria-pressed", String(i === metric)));
          metrics.forEach(({ format }, i) => {
            values[i]!.textContent = format(snapshot.totals[i]!);
          });
          heroTitle.textContent = metrics[metric]!.label;
        };
        const refresh = () => {
          snapshot = summarize(visits, sourceFilter, pageFilter);
          hero.update(chartOptions());
          sourceChart.update(rankOptions("Visitors by source", sources, snapshot.bySource));
          pageChart.update(rankOptions("Visitors by page", pages, snapshot.byPage));
          showTotals();
        };
        const readFilters = () => {
          metric = Math.max(
            0,
            metrics.findIndex(({ id }) => id === ctx.filter.metric),
          );
          sourceFilter = sources.findIndex((value) => value === ctx.filter.source);
          pageFilter = pages.findIndex((value) => value === ctx.filter.pagePath);
          source.select.selectedIndex = sourceFilter + 1;
          page.select.selectedIndex = pageFilter + 1;
          refresh();
        };
        source.select.addEventListener("change", () =>
          ctx.setFilter("source", sources[source.select.selectedIndex - 1] ?? null),
        );
        page.select.addEventListener("change", () =>
          ctx.setFilter("pagePath", pages[page.select.selectedIndex - 1] ?? null),
        );
        life.add(ctx.onFilter(readFilters));
        readFilters();

        let tick = 0;
        current.textContent = "24 visitors online · demo";
        const advance = () => {
          const lastDay = visits.length - sources.length * pages.length;
          visits[lastDay + ((tick * 13) % (sources.length * pages.length))]! += 1 + (tick % 4);
          current.textContent = `${24 + Math.round(5 * Math.sin(++tick / 2))} visitors online · demo`;
          refresh();
        };
        let timer: number | undefined = window.setInterval(advance, 3500);
        live.addEventListener("click", () => {
          if (timer === undefined) timer = window.setInterval(advance, 3500);
          else {
            window.clearInterval(timer);
            timer = undefined;
          }
          live.setAttribute("aria-pressed", String(timer !== undefined));
        });
        life.add(() => window.clearInterval(timer));
        return () => life.run();
      },
    },
  ],
};
export default showcase;
