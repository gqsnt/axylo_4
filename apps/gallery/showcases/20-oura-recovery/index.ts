import './style.css';
import { area } from 'axylo/charts/area';
import { bar } from 'axylo/charts/bar';
import { gauge } from 'axylo/charts/gauge';
import { line } from 'axylo/charts/line';
import { annotations } from 'axylo/features/chrome';
import { tooltip } from 'axylo/features/tooltip';
import {
  disposer,
  el,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const nights = {
  earlier: {
    date: "Oct 17",
    title: "Saturday, October 17",
    readiness: 73,
    rating: "Good",
    rest: 57,
    start: 22 * 60 + 35,
    hrv: [33, 37, 45, 50, 43, 36, 44, 49, 41],
    stages: [
      [0, 3, 5, 6, 8, 13, 17, 26, 34],
      [0, 31, 64, 93, 115, 140, 167, 193, 229],
      [0, 8, 18, 30, 52, 70, 96, 114, 120],
      [0, 18, 33, 51, 65, 77, 80, 87, 87],
    ],
    debt: [125, 108, 146, 136, 112, 137, 147],
  },
  latest: {
    date: "Oct 18",
    title: "Sunday, October 18",
    readiness: 87,
    rating: "Optimal",
    rest: 51,
    start: 22 * 60 + 40,
    hrv: [42, 48, 55, 60, 53, 46, 56, 64, 58],
    stages: [
      [0, 5, 6, 6, 7, 9, 14, 19, 28],
      [0, 27, 55, 80, 111, 143, 166, 192, 213],
      [0, 4, 13, 26, 45, 66, 94, 115, 129],
      [0, 24, 46, 68, 77, 82, 86, 94, 100],
    ],
    debt: [108, 146, 136, 112, 137, 147, 147],
  },
} as const;
const stageNames = ["Awake", "Light", "REM", "Deep"];
const colors = ["#e5ad7f", "#7dd3fc", "#e0b0ff", "#a8a2ff"];
const sky = "var(--axylo-series-1)";
const violet = "var(--axylo-series-2)";
const baseline = 48;
const elapsed = new Uint16Array([0, 60, 120, 180, 240, 300, 360, 420, 470]);
const duration = (minutes: number) =>
  `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;

function render(ctx: PageContext) {
  ctx.root.classList.add("sc-20");
  const clean = disposer();
  const key = ctx.filter.night === "earlier" ? "earlier" : "latest";
  const night = nights[key];
  const clock = (offset: number) => {
    const mins = (night.start + Math.round(offset)) % 1440;
    return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  };
  const nightsControl = el("div", "night-control g-filters");
  nightsControl.setAttribute("role", "group");
  nightsControl.setAttribute("aria-label", "Select a night");
  for (const id of ["earlier", "latest"] as const) {
    const button = el("button", "g-seg-btn", nights[id].date);
    button.type = "button";
    button.dataset.value = id;
    button.setAttribute("aria-pressed", String(id === key));
    button.addEventListener("click", () => {
      if (id !== key) ctx.setFilter("night", id === "latest" ? null : id);
    });
    nightsControl.append(button);
  }

  const totalSleep = night.stages.slice(1).reduce((sum, stage) => sum + stage[8], 0);
  const average = Math.round(
    night.hrv.reduce<number>((sum, value) => sum + value, 0) / night.hrv.length,
  );
  const ring = el("span", "brand-ring");
  ring.setAttribute("aria-hidden", "true");
  const readyHost = el("div", "ready-chart g-chart");
  const hrvHost = el("div", "hrv-chart g-chart");
  const sleepHost = el("div", "sleep-chart g-chart");
  const debtHost = el("div", "debt-chart g-chart");

  ctx.root.append(
    el(
      "header",
      "recovery-brand",
      el("span", "brand", ring, "Oura"),
      el("span", "view-label", "Sleep & recovery"),
    ),
    el(
      "div",
      "recovery-main",
      el(
        "header",
        "recovery-head",
        el("div", "", el("p", "date", night.title), el("h1", "", "Your recovery")),
        nightsControl,
      ),
      el(
        "div",
        "night-overview",
        el(
          "section",
          "readiness",
          el("h2", "", "Readiness"),
          readyHost,
          el("p", "rating", night.rating),
        ),
        el(
          "div",
          "night-data",
          el(
            "dl",
            "vitals",
            el(
              "div",
              "",
              el("dt", "", "Resting heart rate"),
              el("dd", "", String(night.rest), el("small", "", " bpm")),
            ),
            el(
              "div",
              "",
              el("dt", "", "Avg. overnight HRV"),
              el("dd", "", String(average), el("small", "", " ms")),
            ),
            el("div", "", el("dt", "", "Total sleep"), el("dd", "", duration(totalSleep))),
          ),
          el(
            "section",
            "hrv",
            el("h2", "", "Overnight HRV"),
            el("p", "muted", `Personal baseline · ${baseline} ms`),
            hrvHost,
          ),
        ),
      ),
      el(
        "div",
        "sleep-overview",
        el(
          "section",
          "",
          el("h2", "", "Sleep stages"),
          el("p", "muted", "Minutes in each stage, accumulated through the night"),
          sleepHost,
          el(
            "ul",
            "stages",
            ...stageNames.map((name, i) =>
              el(
                "li",
                "",
                el("span", `stage-dot stage-${i}`),
                name,
                el("strong", "", duration(night.stages[i]![8])),
              ),
            ),
          ),
        ),
        el(
          "section",
          "",
          el("h2", "", "7-day sleep debt"),
          el("p", "muted", "Rolling shortfall against 7½ hours per night"),
          debtHost,
        ),
      ),
    ),
  );

  clean.add(
    gauge(
      readyHost,
      {
        label: "Readiness score out of 100",
        value: night.readiness,
        max: 100,
        target: 85,
        startAngle: -Math.PI * 0.75,
        endAngle: Math.PI * 0.75,
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    line(
      hrvHost,
      {
        label: "Heart rate variability through the night",
        data: { x: elapsed, series: [{ name: "HRV", values: night.hrv, color: sky }] },
        xFormat: clock,
        xAxis: { ticks: () => [0, 120, 240, 360, 470] },
        yFormat: (v) => `${v} ms`,
        yDomain: [30, 70],
      },
      {
        features: [
          tooltip(),
          annotations({
            items: [
              {
                kind: "line",
                axis: "y",
                value: baseline,
                label: `Baseline ${baseline} ms`,
                color: "#e0b0ff",
              },
            ],
          }),
        ],
      },
    ),
  );
  clean.add(
    area(
      sleepHost,
      {
        label: "Cumulative minutes by sleep stage",
        data: {
          x: elapsed,
          series: stageNames.map((name, i) => ({
            name,
            values: night.stages[i]!,
            color: colors[i],
          })),
        },
        stacked: true,
        xAxis: { format: clock },
        yAxis: { format: (v) => `${v} min` },
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    bar(
      debtHost,
      {
        label: "Seven-day rolling sleep debt by day",
        categories: Array.from(night.debt, (_, i) => `Oct ${(key === "latest" ? 12 : 11) + i}`),
        series: [{ name: "Sleep debt", values: night.debt, color: violet }],
        yAxis: { format: (v) => `${v} min` },
      },
      { features: [tooltip()] },
    ),
  );
  return clean.run;
}

const showcase: ShowcaseDefinition = {
  id: "20",
  title: "Oura / Whoop — Sleep & HRV Recovery",
  lede: "Explore how sleep and overnight heart rate variability contribute to readiness.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Sleep & HRV Recovery",
      render: (ctx) => remountOnFilter(ctx, render),
    },
  ],
};
export default showcase;
