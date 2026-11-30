import './style.css';
import { bar } from 'axylo/charts/bar';
import { compact } from 'axylo/charts/compact';
import { donut } from 'axylo/charts/donut';
import { line } from 'axylo/charts/line';
import { radar } from 'axylo/charts/radar';
import { tooltip } from 'axylo/features/tooltip';
import {
  disposer,
  el,
  remountOnFilter,
  type PageContext,
  type ShowcaseDefinition,
} from '../../shell/kit.ts';

const activity = {
  day: {
    label: "Day",
    date: "Sunday, October 18",
    distance: 8.4,
    duration: "44 min",
    pace: 314,
    goal: 32,
    zones: [5, 16, 15, 6, 2],
    load: [62, 84, 48, 36, 67],
    trend: [0, 1.6, 3.4, 5.1, 6.7, 8.4],
  },
  week: {
    label: "Week",
    date: "October 12–18",
    distance: 32,
    duration: "2 h 51 min",
    pace: 321,
    goal: 32,
    zones: [24, 58, 52, 29, 8],
    load: [76, 91, 62, 58, 82],
    trend: [4, 4, 12, 16, 16, 23.6, 32],
  },
  month: {
    label: "Month",
    date: "October 1–18",
    distance: 86.4,
    duration: "7 h 48 min",
    pace: 325,
    goal: 32,
    zones: [62, 155, 143, 84, 24],
    load: [83, 87, 72, 65, 92],
    trend: [12, 23, 38, 48, 62, 86.4],
  },
} as const;

const orange = "var(--axylo-series-1)";
const violet = "var(--axylo-series-2)";
const zoneNames = ["Z1 · Warm up", "Z2 · Easy", "Z3 · Aerobic", "Z4 · Threshold", "Z5 · Peak"];
const zoneColors = ["#7a52bd", "#006ba6", "#007d6c", "#ce4300", "#b91c52"];
const lastRunKm = new Float64Array([0, 1, 2, 3, 4, 5, 6, 7, 8.4]);
const runPace = new Float64Array([336, 329, 309, 317, 302, 328, 311, 300, 293]);
const elevation = new Float64Array([26, 31, 44, 53, 61, 58, 43, 35, 29]);
const paceText = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;

function render(ctx: PageContext) {
  const clean = disposer();
  ctx.root.classList.add("sc-16");
  const requested = ctx.filter.period;
  const period = requested === "day" || requested === "month" ? requested : "week";
  const data = activity[period];
  const segments = el("div", "period g-filters");
  segments.setAttribute("role", "group");
  segments.setAttribute("aria-label", "Activity period");
  for (const key of ["day", "week", "month"] as const) {
    const button = el("button", "g-seg-btn", activity[key].label);
    button.type = "button";
    button.dataset.value = key;
    button.setAttribute("aria-pressed", String(period === key));
    button.addEventListener("click", () => {
      if (key !== period) ctx.setFilter("period", key === "week" ? null : key);
    });
    segments.append(button);
  }

  const trend = el("div", "spark");
  const zonesHost = el("div", "zones-chart g-chart");
  const goalHost = el("div", "goal-chart g-chart");
  const paceHost = el("div", "run-chart g-chart");
  const elevationHost = el("div", "run-chart g-chart");
  const loadHost = el("div", "load-chart g-chart");
  const goal = 40;
  const percent = Math.round((data.goal / goal) * 100);
  const mark = el("span", "health-mark", "♥");
  mark.setAttribute("aria-hidden", "true");
  ctx.root.append(
    el(
      "header",
      "health-bar",
      el("span", "wordmark", mark, "Activity"),
      el("span", "profile", "Alex Morgan"),
    ),
    el(
      "div",
      "health-main",
      el(
        "header",
        "summary-head",
        el("div", "", el("p", "caption", data.date), el("h1", "", "Activity summary")),
        segments,
      ),
      el(
        "dl",
        "summary",
        el(
          "div",
          "distance",
          el("dt", "", "Running distance"),
          el("dd", "", `${data.distance} `, el("small", "", "km"), trend),
        ),
        el("div", "", el("dt", "", "Moving time"), el("dd", "", data.duration)),
        el(
          "div",
          "",
          el("dt", "", "Average pace"),
          el("dd", "", paceText(data.pace), " ", el("small", "", "/km")),
        ),
      ),
      el(
        "div",
        "health-grid",
        el(
          "section",
          "zones",
          el("h2", "", "Heart-rate zones"),
          el("p", "caption", "Time spent at each effort level"),
          zonesHost,
        ),
        el(
          "section",
          "goal",
          el("h2", "", "Weekly running goal"),
          el(
            "div",
            "goal-ring",
            goalHost,
            el("div", "goal-center", el("strong", "", `${percent}%`)),
          ),
          el("p", "caption", `${data.goal} of ${goal} km · October 12–18`),
        ),
        el(
          "section",
          "run",
          el("h2", "", "Latest run"),
          el("p", "caption", "Riverside loop · 8.4 km · October 18"),
          el("h3", "pace-title", "Pace per km"),
          paceHost,
          el("h3", "elevation-title", "Elevation in metres"),
          elevationHost,
        ),
        el(
          "section",
          "load",
          el("h2", "", "Training load"),
          el("p", "caption", "Effort profile on a 0–100 scale"),
          loadHost,
        ),
      ),
    ),
  );

  clean.add(
    compact(trend, { label: "Cumulative running distance", values: data.trend, color: orange }),
  );
  clean.add(
    bar(
      zonesHost,
      {
        label: "Minutes in each heart-rate zone",
        categories: zoneNames,
        orientation: "horizontal",
        mode: "stacked",
        series: zoneNames.map((name, i) => ({
          name,
          values: Float64Array.from(data.zones, (value, j) => (i === j ? value : 0)),
          color: zoneColors[i],
        })),
        yAxis: { format: (v) => `${v}m` },
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    donut(
      goalHost,
      {
        label: "Weekly running goal progress",
        innerRadiusRatio: 0.79,
        data: [
          { label: "Completed (km)", value: data.goal, color: orange },
          { label: "Remaining (km)", value: goal - data.goal, color: "#b98373" },
        ],
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    line(
      paceHost,
      {
        label: "Latest run pace per kilometre",
        data: { x: lastRunKm, series: [{ name: "Pace", values: runPace, color: orange }] },
        xFormat: (v) => `${v} km`,
        yFormat: paceText,
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    line(
      elevationHost,
      {
        label: "Latest run elevation",
        data: { x: lastRunKm, series: [{ name: "Elevation", values: elevation, color: violet }] },
        xFormat: (v) => `${v} km`,
        yFormat: (v) => `${v} m`,
      },
      { features: [tooltip()] },
    ),
  );
  clean.add(
    radar(
      loadHost,
      {
        label: "Training load by dimension",
        levels: 4,
        axes: ["Speed", "Aerobic", "Climbing", "Power", "Volume"].map((name) => ({
          name,
          max: 100,
        })),
        series: [{ name: data.label, values: data.load, color: violet, fillOpacity: 0.22 }],
      },
      { features: [tooltip()] },
    ),
  );
  return clean.run;
}

const showcase: ShowcaseDefinition = {
  id: "16",
  title: "Apple Health / Strava — Activity & Zones",
  lede: "Follow running activity, heart-rate zones and training load.",
  pages: [
    {
      id: "overview",
      title: "Overview",
      summary: "Activity & Zones",
      render: (ctx) => remountOnFilter(ctx, render),
    },
  ],
};
export default showcase;
