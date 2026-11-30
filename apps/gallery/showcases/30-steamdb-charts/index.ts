import "./style.css";
import { area, bar, histogram, line, stream, zoom } from "axylo";
import { brush } from "axylo/features/brush";
import { interactive } from "axylo/features/interactive";
import { DAY_MS, EPOCH_MS, rng } from "../../data/rng.ts";
import { actionButton, disposer, el, fmt, type ShowcaseDefinition } from "../../shell/kit.ts";

const ranges = [
  { label: "7D", days: 7 },
  { label: "30D", days: 30 },
  { label: "1Y", days: 365 },
] as const;
const blue = "#66c0f4";
const green = "#a4d007";
const red = "#ff8992";
const lastDay = 364;
const firstDay = EPOCH_MS - lastDay * DAY_MS;
const dateFormat = new Intl.DateTimeFormat("en", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const labelDay = (day: number) => dateFormat.format(firstDay + Math.round(day) * DAY_MS);
const millions = (value: number) => `${fmt.num.format(value)}M`;
const percent = (value: number) => `${fmt.num.format(value)}%`;
const genres = ["Action", "Adventure", "RPG", "Strategy", "Simulation", "Racing"];
const next = rng(3007);
const days = Float64Array.from({ length: lastDay + 1 }, (_, day) => day);
const playerPeaks = Float64Array.from(
  days,
  (day) =>
    28 +
    day * 0.027 +
    1.4 * Math.cos((day * Math.PI * 2) / 7) +
    1.1 * Math.sin(day * 0.18) +
    1.3 * next() +
    2.8 * Math.exp(-(((day - 352) / 5) ** 2)),
);
const positiveShareAt = (day: number) =>
  82 + 3.1 * Math.sin(day * 0.29) + 1.7 * Math.sin(day * 2.8);
const score = Float64Array.from(days, positiveShareAt);

const showcase: ShowcaseDefinition = {
  id: "30",
  title: "SteamDB — Concurrent Players & Sentiment",
  lede: "Explore a historical pulse of player activity and user reviews.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary:
        "Concurrent-player peaks, popular genres, and review sentiment across three time windows.",
      render(ctx) {
        ctx.root.classList.add("sc-30");
        const cleanup = disposer();
        const peakHost = el("div", "steam-area");
        const genreHost = el("div", "steam-genres");
        const reviewHost = el("div", "steam-reviews");
        const dailyHost = el("div", "steam-daily");
        const distributionHost = el("div", "steam-distribution");
        const brushHost = el("div", "steam-overview");
        const metrics = el("dl", "steam-metrics");
        const rangeButtons = el("div", "steam-pills");
        const summary = el("p", "steam-review-status", "Review sample through June 1");
        summary.setAttribute("role", "status");
        rangeButtons.setAttribute("role", "group");
        rangeButtons.setAttribute("aria-label", "Date range");
        let rangeDays: number = 30;
        let reviewDay = lastDay;
        const pills = ranges.map((range) =>
          actionButton(
            range.label,
            () => {
              if (rangeDays === range.days) return;
              rangeDays = range.days;
              const next = options();
              overview.brush.clear();
              peak.zoom.reset();
              peak.update(next.peak);
              overview.update(next.overview);
              topGenres.update(next.genres);
              reviewTotals.update(next.reviews);
              reviewDay = lastDay;
              reviewLine.update(next.daily);
              distribution.update(next.distribution);
              showMetrics(next.peaks);
              summary.textContent = "Review sample through June 1";
              pills.forEach((button, i) =>
                button.setAttribute("aria-pressed", String(ranges[i]!.days === rangeDays)),
              );
            },
            range.days === rangeDays,
          ),
        );
        rangeButtons.append(...pills);
        const reset = actionButton("Reset zoom", () => {
          if (overview.brush.range()) overview.brush.clear();
          else peak.zoom.reset();
        });
        const zoomIn = actionButton("Zoom to latest days", () => {
          overview.brush.setRange({
            x: [lastDay - Math.max(2, Math.floor(rangeDays / 3)), lastDay],
          });
        });
        const replay = actionButton("Replay next review day", () => {
          const value = positiveShareAt(++reviewDay);
          reviewLine.stream.append(reviewDay, value, 100 - value);
          summary.textContent = `Replay · ${labelDay(reviewDay)} · ${percent(value)} positive`;
        });
        const pane = (title: string, detail: string, host: HTMLElement) =>
          el(
            "section",
            "steam-pane",
            el("header", "steam-pane-head", el("h2", "", title), el("p", "", detail)),
            host,
          );
        ctx.root.append(
          el(
            "header",
            "steam-mast",
            el("strong", "steam-wordmark", el("span", "steam-symbol", "◉"), "SteamDB"),
            el("span", "steam-tab", "Charts"),
            el("span", "steam-sample", "Illustrative platform data"),
          ),
          el(
            "div",
            "steam-wrap",
            el(
              "header",
              "steam-hero",
              el(
                "div",
                "",
                el("p", "steam-kicker", "STEAM PLATFORM › CHARTS"),
                el("h1", "", "Concurrent Players"),
                el("p", "steam-sub", "Daily peaks, popular genres, and user review activity."),
              ),
              rangeButtons,
            ),
            metrics,
            el(
              "section",
              "steam-main-chart",
              el(
                "header",
                "steam-main-head",
                el(
                  "div",
                  "",
                  el("h2", "", "Daily peak players"),
                  el("p", "", "Drag on the overview to zoom the chart."),
                ),
                el("div", "steam-zoom-actions", zoomIn, reset),
              ),
              peakHost,
              el("div", "steam-brush-strip", el("span", "", "RANGE OVERVIEW"), brushHost),
            ),
            el(
              "div",
              "steam-columns",
              pane("Top genres", "Average concurrent players per day", genreHost),
              pane(
                "Peak distribution",
                "Number of days in each player-count bin",
                distributionHost,
              ),
            ),
            el(
              "section",
              "steam-sentiment",
              el(
                "header",
                "steam-sentiment-head",
                el(
                  "div",
                  "",
                  el("h2", "", "Review sentiment"),
                  el("p", "", "Average rating share and daily trend."),
                ),
                replay,
              ),
              el(
                "p",
                "steam-review-key",
                el("span", "steam-positive", "● Positive"),
                el("span", "steam-negative", "● Negative"),
              ),
              el("div", "steam-review-charts", reviewHost, dailyHost),
              summary,
            ),
          ),
        );
        function options() {
          const start = days.length - rangeDays;
          const x = days.subarray(start);
          const peaks = playerPeaks.subarray(start);
          const positive = score.subarray(start);
          const negative = Float64Array.from(positive, (value) => 100 - value);
          const mean = positive.reduce((sum, value) => sum + value, 0) / positive.length;
          const average = peaks.reduce((sum, value) => sum + value, 0) / peaks.length;
          const xAxis = { format: labelDay };
          const yAxis = { format: millions };
          const players = { x, series: [{ name: "Peak players", values: peaks, color: blue }] };
          return {
            peaks,
            peak: {
              label: "Peak concurrent players per day, in millions",
              data: players,
              yDomain: [
                Math.floor(Math.min(...peaks)) - 1,
                Math.ceil(Math.max(...peaks)) + 1,
              ] as const,
              xAxis,
              yAxis,
            },
            overview: { label: "Date range brush", data: players, xAxis, yAxis },
            genres: {
              label: "Average concurrent players per day by genre, in millions",
              orientation: "horizontal" as const,
              data: {
                categories: genres,
                series: [
                  {
                    name: "Average players",
                    color: blue,
                    values: [0.18, 0.13, 0.105, 0.084, 0.077, 0.044].map(
                      (share) => average * share,
                    ),
                  },
                ],
              },
              yAxis,
            },
            distribution: {
              label: "Daily peak players distribution",
              values: peaks,
              bins: rangeDays === 7 ? 4 : 9,
              color: blue,
              xAxis: yAxis,
            },
            reviews: {
              label: "Average review sentiment shares",
              data: {
                categories: ["All reviews"],
                series: [
                  { name: "Positive", color: green, values: [mean] },
                  { name: "Negative", color: red, values: [100 - mean] },
                ],
              },
              yAxis: { format: percent },
              yDomain: [0, 100] as const,
              mode: "stacked" as const,
            },
            daily: {
              label: "Daily positive and negative review shares",
              data: {
                x,
                series: [
                  { name: "Positive", color: green, values: positive },
                  { name: "Negative", color: red, values: negative },
                ],
              },
              xAxis,
              yAxis: { format: percent },
              yDomain: [0, 100] as const,
            },
          };
        }
        function showMetrics(peaks: Float64Array) {
          const stat = (title: string, value: string) =>
            el("div", "", el("dt", "", title), el("dd", "", value));
          metrics.replaceChildren(
            stat("Latest daily peak", millions(peaks[peaks.length - 1]!)),
            stat("Peak in selected window", millions(Math.max(...peaks))),
            stat("Days in selected window", String(rangeDays)),
          );
        }
        metrics.setAttribute("aria-live", "polite");
        const initial = options();
        showMetrics(initial.peaks);
        const peak = area(peakHost, initial.peak, {
          features: [...interactive(), zoom({ requireModifier: true })],
        });
        const overview = area(brushHost, initial.overview, {
          features: [
            brush({
              onChange: (range) => {
                if (range?.x) peak.zoom.setDomain(range.x);
                else peak.zoom.reset();
              },
            }),
          ],
        });
        const topGenres = bar(genreHost, initial.genres);
        const reviewTotals = bar(reviewHost, initial.reviews);
        const reviewLine = line(dailyHost, initial.daily, {
          features: [...interactive(), stream({ keep: 365 })],
        });
        const distribution = histogram(distributionHost, initial.distribution);
        for (const chart of [peak, overview, topGenres, reviewTotals, reviewLine, distribution])
          cleanup.add(chart);
        return cleanup.run;
      },
    },
  ],
};
export default showcase;
