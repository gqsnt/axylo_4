import { donut, funnel, heatmap, line, slope } from "axylo";
import { legend } from "axylo/features/chrome";
import { interactive } from "axylo/features/interactive";
import { EPOCH_MS, DAY_MS, rng } from "../../data/rng.ts";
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
  type ShowcaseDefinition,
} from "../../shell/kit.ts";

const stages = ["Signed up", "Created project", "Invited a teammate", "Active at day 7"] as const;
const plans = ["Starter", "Team", "Enterprise"] as const;
const weeks = 12;
const weekIndex = Float64Array.from({ length: weeks }, (_, i) => i);
const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const weekLabel = (week: number): string => date.format(EPOCH_MS + Math.round(week) * 7 * DAY_MS);
const percent = (n: number): string => fmt.pct.format(n / 100);

const channelSettings = [
  {
    id: "organic",
    label: "Organic",
    signups: 540,
    activation: 0.66,
    retention: 0.54,
    before: [362, 146, 26],
    after: [438, 231, 41],
  },
  {
    id: "paid",
    label: "Paid",
    signups: 410,
    activation: 0.51,
    retention: 0.41,
    before: [254, 94, 13],
    after: [331, 132, 25],
  },
  {
    id: "partner",
    label: "Partner",
    signups: 170,
    activation: 0.79,
    retention: 0.64,
    before: [89, 113, 37],
    after: [117, 168, 63],
  },
] as const;

const channels = channelSettings.map((channel, i) => {
  const next = rng(1801 + i);
  const signups = Float64Array.from(weekIndex, (week) =>
    Math.round(channel.signups * (1 + week * 0.024 + Math.sin(week / 2) * 0.09 + next() * 0.09)),
  );
  const projects = Float64Array.from(signups, (n) =>
    Math.round(n * (channel.activation + next() * 0.05)),
  );
  const invites = Float64Array.from(projects, (n) => Math.round(n * (0.53 + next() * 0.07)));
  const active = Float64Array.from(invites, (n) => Math.round(n * (0.7 + next() * 0.08)));
  return { ...channel, activity: [signups, projects, invites, active] };
});

const selected = (ctx: PageContext): readonly (typeof channels)[number][] => {
  const channel = channels.find((c) => c.id === ctx.filter.channel);
  return channel ? [channel] : channels;
};

const channelFilter = (ctx: PageContext): HTMLElement =>
  filterRow(
    filterBar(
      ctx,
      "channel",
      "Channel",
      channels.map((c) => ({ value: c.id, label: c.label })),
    ),
  );

function activation(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = selected(ctx);
  const conversion = panel(
    "First-week onboarding",
    `Signup cohort starting ${weekLabel(weeks - 1)}`,
  );
  const progress = panel(
    "Weekly onboarding volume",
    "Workspaces reaching each milestone within seven days of signup",
  );
  const series = stages.map((name, stage) => ({
    name,
    values: Float64Array.from(weekIndex, (week) =>
      active.reduce((sum, c) => sum + c.activity[stage]![week]!, 0),
    ),
  }));
  const recent = series.map((s) => ({ name: s.name, value: s.values[weeks - 1]! }));
  ctx.root.append(
    channelFilter(ctx),
    kpiStrip([
      { label: "Latest cohort signups", value: fmt.int.format(recent[0]!.value) },
      { label: "Created a project", value: fmt.pct.format(recent[1]!.value / recent[0]!.value) },
      { label: "Active at day 7", value: fmt.pct.format(recent[3]!.value / recent[0]!.value) },
    ]).root,
    grid(2, conversion.root, progress.root),
  );

  const flow = funnel(conversion.host, {
    label: "Latest signup cohort by onboarding milestone",
    stages: recent,
  });
  const timeline = line(
    progress.host,
    {
      label: "Weekly onboarding volume by milestone",
      data: { x: weekIndex, series },
      xAxis: { label: "Signup week", format: weekLabel },
      yAxis: { label: "Workspaces" },
    },
    { features: [...interactive(), legend({ label: "Onboarding milestones" })] },
  );
  onCleanup(flow);
  onCleanup(timeline);
  onCleanup(
    flow.on("select", () => {
      const stage = flow.readout()?.point.index;
      if (stage === undefined) return;
      series.forEach((_, i) => timeline.legend.setVisible(i, i === stage));
      progress.status.textContent = `${stages[stage]} selected in the funnel.`;
    }),
  );
  progress.actions.append(
    actionButton("Show all milestones", () => {
      series.forEach((_, i) => timeline.legend.setVisible(i, true));
      progress.status.textContent = "";
    }),
  );
  return run;
}

function retention(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = selected(ctx);
  const cohortGrid = panel(
    "Workspace retention by cohort",
    "Share of activated workspaces still active at the end of each week",
  );
  const weekSix = panel(
    "Six-week retention by signup week",
    "Cohort averages weighted by the number of workspaces that created a project",
  );
  ctx.root.append(channelFilter(ctx), grid(2, cohortGrid.root, weekSix.root));

  const cohortCount = 7;
  const offsets = [1, 2, 3, 4, 5, 6];
  const cohortIndex = weekIndex.subarray(0, cohortCount);
  const rates = Float64Array.from({ length: cohortCount * offsets.length }, (_, i) => {
    const cohort = Math.floor(i / offsets.length);
    const age = (i % offsets.length) + 1;
    let base = 0;
    let retained = 0;
    for (const c of active) {
      const size = c.activity[1]![cohort]!;
      const sixWeek = c.retention + cohort * 0.008;
      const rate = sixWeek + ((6 - age) / 5) * (0.9 - sixWeek);
      base += size;
      retained += Math.round(size * rate);
    }
    return Math.round((100 * retained) / base);
  });
  onCleanup(
    heatmap(cohortGrid.host, {
      label: "Workspace retention in percent by signup cohort",
      xLabels: offsets.map((i) => `W${i}`),
      yLabels: Array.from(cohortIndex, weekLabel),
      values: rates,
      color: { domain: [35, 95] },
      showValues: true,
    }),
  );
  onCleanup(
    line(weekSix.host, {
      label: "Six-week cohort retention, percent",
      data: {
        x: cohortIndex,
        series: [
          {
            name: "Week 6",
            values: Float64Array.from(cohortIndex, (i) => rates[(i + 1) * offsets.length - 1]!),
          },
        ],
      },
      yDomain: [0, 100],
      xAxis: { label: "Signup week", format: weekLabel },
      yAxis: { label: "Retained", format: percent },
    }),
  );
  return run;
}

function expansion(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const active = selected(ctx);
  const distribution = panel("Current plan mix", "Active workspaces by subscription plan");
  const change = panel(
    "Workspace growth by plan",
    "Active workspace counts at the first and latest weekly snapshots",
  );
  ctx.root.append(channelFilter(ctx), grid(2, distribution.root, change.root));

  const counts = plans.map((name, i) => ({
    name,
    before: active.reduce((sum, c) => sum + c.before[i]!, 0),
    after: active.reduce((sum, c) => sum + c.after[i]!, 0),
  }));
  const total = counts.reduce((sum, c) => sum + c.after, 0);
  onCleanup(
    donut(distribution.host, {
      label: "Current workspace plan mix",
      data: counts.map((p) => ({ label: p.name, value: p.after })),
    }),
  );
  onCleanup(
    slope(change.host, {
      label: "Active workspace counts at the first and latest snapshots",
      columns: [weekLabel(0), weekLabel(weeks - 1)],
      series: counts.map((p) => ({ name: p.name, values: new Float64Array([p.before, p.after]) })),
      yAxis: { label: "Active workspaces" },
    }),
  );
  distribution.status.textContent = `${fmt.int.format(total)} active workspaces in the selected channels.`;
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "18",
  title: "Product Adoption",
  lede: "Follow workspace signups into activation, repeat use and paid-plan growth across three acquisition channels.",
  pages: [
    {
      id: "activation",
      title: "Activation",
      summary:
        "Track first-week milestones. Use the trend legend to compare series, or activate a funnel stage with Enter to isolate its trend.",
      render: (ctx) => remountOnFilter(ctx, activation),
    },
    {
      id: "retention",
      title: "Cohort retention",
      summary:
        "Compare the first six weeks of each fully observed cohort and check whether newer cohorts retain better.",
      render: (ctx) => remountOnFilter(ctx, retention),
    },
    {
      id: "expansion",
      title: "Plan expansion",
      summary:
        "Compare the current plan mix with the change in workspace counts since the first snapshot.",
      render: (ctx) => remountOnFilter(ctx, expansion),
    },
  ],
};

export default showcase;
