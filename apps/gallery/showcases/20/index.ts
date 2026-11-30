import { bullet, heatmapDriver, slope, type ChartDriver } from "axylo";
import { treeDriver } from "axylo/charts/tree";
import { interactive } from "axylo/features/interactive";
import { registerAxyloChart, type AxyloChartElement } from "@axylo/web-components";
import { slug } from "../../data/datasets.ts";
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
  type Panel,
  type ShowcaseDefinition,
} from "../../shell/kit.ts";

const campuses = [
  {
    value: "central",
    label: "Central",
    faculties: [
      {
        name: "Arts",
        programs: [
          ["History", 710],
          ["Languages", 600],
        ],
        prior: 1260,
      },
      {
        name: "Science",
        programs: [
          ["Chemistry", 810],
          ["Mathematics", 910],
        ],
        prior: 1480,
      },
      {
        name: "Health",
        programs: [
          ["Nursing", 570],
          ["Public health", 370],
        ],
        prior: 820,
      },
    ],
    capacity: 860,
    demand: [408, 651, 756, 704, 433],
  },
  {
    value: "lakeside",
    label: "Lakeside",
    faculties: [
      {
        name: "Arts",
        programs: [
          ["Design", 406],
          ["Media studies", 314],
        ],
        prior: 650,
      },
      {
        name: "Science",
        programs: [
          ["Ecology", 420],
          ["Engineering", 600],
        ],
        prior: 840,
      },
      {
        name: "Health",
        programs: [
          ["Nutrition", 250],
          ["Kinesiology", 370],
        ],
        prior: 520,
      },
    ],
    capacity: 540,
    demand: [228, 392, 489, 427, 268],
  },
  {
    value: "west",
    label: "West",
    faculties: [
      {
        name: "Arts",
        programs: [
          ["Music", 170],
          ["Education", 300],
        ],
        prior: 430,
      },
      {
        name: "Science",
        programs: [
          ["Computing", 580],
          ["Physics", 230],
        ],
        prior: 630,
      },
      {
        name: "Health",
        programs: [
          ["Physiotherapy", 210],
          ["Health policy", 120],
        ],
        prior: 300,
      },
    ],
    capacity: 420,
    demand: [136, 286, 350, 375, 206],
  },
] as const;

const timeSlots = ["08:00", "10:00", "12:00", "14:00", "16:00"];
const facultyNames = ["Arts", "Science", "Health"];

type Campus = (typeof campuses)[number];

const scope = (ctx: PageContext): readonly Campus[] => {
  const campus = campuses.find((c) => c.value === ctx.filter.campus);
  return campus ? [campus] : campuses;
};

const campusFilter = (ctx: PageContext): HTMLElement =>
  filterRow(filterBar(ctx, "campus", "Campus", campuses));

function embeddedChart<O, S, P>(card: Panel, driver: ChartDriver<O, S, P>, options: O): () => void {
  registerAxyloChart();
  const widget = document.createElement("axylo-chart") as AxyloChartElement<O, S, P>;
  // The gallery stylesheet sizes the light-DOM widget and its internal figure together.
  widget.className = "axylo-figure";
  widget.shadow = false;
  widget.driver = driver;
  widget.features = interactive();
  widget.options = options;
  card.host.append(widget);

  const table = actionButton("View data table", () => widget.openTable());
  table.disabled = true;
  card.actions.append(table);
  let mounted = true;
  void widget.ready.then(
    () => {
      if (mounted) table.disabled = false;
    },
    () => {
      if (mounted) card.status.textContent = "The embedded chart could not be mounted.";
    },
  );
  return () => {
    mounted = false;
    widget.remove();
  };
}

function enrollment(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = scope(ctx);
  const structure = panel(
    "Academic programs by campus",
    "Fall 2026 enrollment forecast by campus, faculty and degree program",
    "tall",
  );
  const growth = panel(
    "Forecast enrollment by faculty",
    "Fall 2025 headcount versus the Fall 2026 planning forecast",
    "tall",
  );

  const forecasts = facultyNames.map((name) => {
    const faculties = active.flatMap((campus) => campus.faculties.filter((f) => f.name === name));
    return {
      name,
      prior: faculties.reduce((sum, f) => sum + f.prior, 0),
      next: faculties.reduce(
        (sum, f) => f.programs.reduce((subtotal, [, count]) => subtotal + count, sum),
        0,
      ),
    };
  });
  const previous = forecasts.reduce((sum, f) => sum + f.prior, 0);
  const expected = forecasts.reduce((sum, f) => sum + f.next, 0);

  ctx.root.append(
    campusFilter(ctx),
    kpiStrip([
      { label: "Fall 2025 headcount", value: fmt.int.format(previous) },
      { label: "Fall 2026 forecast", value: fmt.int.format(expected) },
      { label: "Forecast growth", value: fmt.pct.format(expected / previous - 1) },
    ]).root,
    grid(2, structure.root, growth.root),
  );

  onCleanup(
    embeddedChart(structure, treeDriver, {
      label: "University faculties and academic programs",
      data: {
        id: "university",
        label: "University",
        children: active.map((c) => ({
          id: c.value,
          label: c.label,
          children: c.faculties.map((f) => ({
            id: `${c.value}-${slug(f.name)}`,
            label: f.name,
            children: f.programs.map(([name, value]) => ({
              id: `${c.value}-${slug(name)}`,
              label: name,
              value,
            })),
          })),
        })),
      },
    }),
  );

  const trajectory = slope(growth.host, {
    label: "Headcount forecast by faculty",
    columns: ["Fall 2025", "Fall 2026"],
    series: forecasts.map((f) => ({ name: f.name, values: new Float64Array([f.prior, f.next]) })),
    yAxis: { label: "Students" },
  });
  onCleanup(trajectory);
  growth.actions.append(actionButton("View forecast table", () => trajectory.openTable()));
  return run;
}

function rooms(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = scope(ctx);
  const occupancy = panel(
    "Seat occupancy on a teaching day",
    "Scheduled seats as a share of each campus’s usable classroom capacity",
  );
  const peaks = panel(
    "Peak seat demand against capacity",
    "Busiest two-hour block compared with the 85% planning threshold",
  );
  ctx.root.append(campusFilter(ctx), grid(2, occupancy.root, peaks.root));
  onCleanup(
    embeddedChart(occupancy, heatmapDriver, {
      label: "Scheduled classroom seat occupancy in percent",
      xLabels: timeSlots,
      yLabels: active.map((c) => c.label),
      values: Float64Array.from({ length: active.length * timeSlots.length }, (_, i) => {
        const campus = active[Math.floor(i / timeSlots.length)]!;
        return Math.round((100 * campus.demand[i % timeSlots.length]!) / campus.capacity);
      }),
      color: { domain: [0, 100] },
      showValues: true,
    }),
  );
  const load = bullet(peaks.host, {
    label: "Peak scheduled classroom seats and planning thresholds",
    items: active.map((c) => ({
      label: c.label,
      value: Math.max(...c.demand),
      target: Math.round(c.capacity * 0.85),
      ranges: [Math.round(c.capacity * 0.65), Math.round(c.capacity * 0.85), c.capacity],
      unit: "seats",
    })),
  });
  onCleanup(load);
  peaks.actions.append(actionButton("View capacity table", () => load.openTable()));
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "20",
  title: "University Planning",
  lede: "Compare enrollment forecasts and teaching space needs across three campuses.",
  pages: [
    {
      id: "enrollment",
      title: "Enrollment",
      summary:
        "Explore programs by campus in a light-DOM custom element and compare faculty enrollment forecasts. Both views have a data table.",
      render: (ctx) => remountOnFilter(ctx, enrollment),
    },
    {
      id: "rooms",
      title: "Classroom capacity",
      summary:
        "Find the busiest time of day and check whether each campus is within its classroom capacity target.",
      render: (ctx) => remountOnFilter(ctx, rooms),
    },
  ],
};

export default showcase;
