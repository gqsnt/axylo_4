import { bullet, lollipop, treemap, waterfall } from "axylo";
import { treeDriver, type TreeOptions } from "axylo/charts/tree";
import { interactive } from "axylo/features/interactive";
import { renderToString } from "@axylo/ssr";
import { hydrate } from "@axylo/ssr/client";
import { slug, type HierarchyNode } from "../../data/datasets.ts";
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

interface Program {
  readonly name: string;
  readonly prior: number;
  readonly adjustment: number;
  readonly spent: number;
}

const departments = [
  {
    id: "mobility",
    name: "Mobility",
    programs: [
      { name: "Bus service", prior: 128, adjustment: 14, spent: 109 },
      { name: "Street repairs", prior: 76, adjustment: -8, spent: 38 },
      { name: "Safe crossings", prior: 24, adjustment: 11, spent: 23 },
    ],
  },
  {
    id: "housing",
    name: "Housing",
    programs: [
      { name: "Rental aid", prior: 94, adjustment: 17, spent: 82 },
      { name: "Public housing", prior: 61, adjustment: 8, spent: 47 },
      { name: "Shelters", prior: 28, adjustment: -3, spent: 21 },
    ],
  },
  {
    id: "parks",
    name: "Parks",
    programs: [
      { name: "Park upkeep", prior: 44, adjustment: 5, spent: 37 },
      { name: "Playgrounds", prior: 22, adjustment: 3, spent: 12 },
      { name: "Urban forestry", prior: 18, adjustment: -2, spent: 9 },
    ],
  },
] as const satisfies readonly { id: string; name: string; programs: readonly Program[] }[];

type Department = (typeof departments)[number];

const moneyMillions = (n: number): string => fmt.money.format(n * 1_000_000);
const appropriation = (p: Program): number => p.prior + p.adjustment;
const total = (units: readonly Department[], field: (p: Program) => number): number =>
  units.reduce((sum, d) => d.programs.reduce((subtotal, p) => subtotal + field(p), sum), 0);

const selection = (ctx: PageContext): readonly Department[] => {
  const department = departments.find((d) => d.id === ctx.filter.department);
  return department ? [department] : departments;
};

const departmentFilter = (ctx: PageContext): HTMLElement =>
  filterRow(
    filterBar(
      ctx,
      "department",
      "Department",
      departments.map((d) => ({ value: d.id, label: d.name })),
    ),
  );

const allocation = (units: readonly Department[]): HierarchyNode => ({
  id: "city",
  label: "FY 2026",
  children: units.map((d) => ({
    id: d.id,
    label: d.name,
    children: d.programs.map((p) => ({
      id: `${d.id}-${slug(p.name)}`,
      label: p.name,
      value: appropriation(p),
    })),
  })),
});

function appropriations(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const units = selection(ctx);
  const partition = panel(
    "Adopted appropriations",
    "FY 2026 · $ millions by department and program",
  );
  const bridge = panel(
    "From FY 2025 to FY 2026",
    "Prior authority plus increases and reductions · $ millions",
  );
  const prior = total(units, (p) => p.prior);
  const increase = total(units, (p) => Math.max(0, p.adjustment));
  const reduction = total(units, (p) => Math.min(0, p.adjustment));
  const adopted = total(units, appropriation);
  ctx.root.append(
    departmentFilter(ctx),
    kpiStrip([
      { label: "FY 2025 appropriation", value: moneyMillions(prior) },
      { label: "FY 2026 appropriation", value: moneyMillions(adopted) },
      { label: "Year-over-year change", value: fmt.pct.format((adopted - prior) / prior) },
    ]).root,
    grid(2, partition.root, bridge.root),
  );

  const options: TreeOptions = {
    label: "FY 2026 city appropriations, millions of dollars",
    data: allocation(units),
    layout: "icicle",
  };
  const snapshot = renderToString(treeDriver, options, {
    width: Math.max(240, partition.host.clientWidth),
    height: 280,
    includeTable: true,
    idPrefix: "budget-appropriations",
  });
  // The static gallery reproduces the server handoff using only markup from the local SSR renderer.
  const parsed = new DOMParser().parseFromString(snapshot.html, "text/html");
  const figure = parsed.body.firstElementChild!;
  const svg = figure.querySelector("svg")!;
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "100%");
  partition.host.append(figure);
  let showing = true;
  onCleanup(() => {
    showing = false;
    figure.remove();
  });

  const chart = hydrate(partition.host, treeDriver, { options, features: interactive() });
  onCleanup(chart);
  const table = actionButton("View data table", () => chart.openTable());
  table.disabled = true;
  partition.actions.append(table);
  void chart.ready.then(
    () => {
      if (!showing) return;
      table.disabled = false;
      partition.status.textContent =
        "SSR snapshot hydrated. Use the arrow keys to explore the budget.";
    },
    () => {
      if (!showing) return;
      partition.status.textContent = "The static budget snapshot is available.";
    },
  );

  onCleanup(
    waterfall(bridge.host, {
      label: "Budget bridge, millions of dollars",
      steps: [
        { label: "FY 2025", value: prior },
        { label: "Increases", value: increase },
        { label: "Reductions", value: reduction },
        { label: "FY 2026", kind: "total" },
      ],
      yAxis: { label: "$ millions" },
    }),
  );
  return run;
}

function delivery(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const units = selection(ctx);
  const drawdown = panel(
    "Spending against the nine-month plan",
    "Actual outlays and planned pace through September · $ millions",
  );
  const balance = panel(
    "Unspent appropriations",
    "Adopted authority less outlays through September · $ millions",
  );
  ctx.root.append(departmentFilter(ctx), grid(2, drawdown.root, balance.root));

  const spending = bullet(drawdown.host, {
    label: "Outlays against nine-month plan, millions of dollars",
    items: units.map((d) => {
      const adopted = total([d], appropriation);
      return {
        label: d.name,
        value: total([d], (p) => p.spent),
        target: adopted * 0.75,
        ranges: [adopted * 0.5, adopted * 0.75, adopted],
        unit: "$M",
      };
    }),
  });
  onCleanup(spending);
  drawdown.actions.append(actionButton("View spending table", () => spending.openTable()));
  onCleanup(
    lollipop(balance.host, {
      label: "Unspent appropriations, millions of dollars",
      categories: units.map((d) => d.name),
      values: Float64Array.from(units, (d) => total([d], (p) => appropriation(p) - p.spent)),
      orientation: "horizontal",
      yAxis: { label: "$ millions" },
    }),
  );
  balance.status.textContent = `${moneyMillions(total(units, (p) => appropriation(p) - p.spent))} in remaining authority.`;
  return run;
}

function programs(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const units = selection(ctx);
  const map = panel(
    "Where the city allocated funds",
    "Focus a department and press Enter to drill in. Press Escape to go back.",
    "tall",
  );
  const amounts = panel(
    "Program appropriations",
    "Adopted budgets within the department in focus · $ millions",
    "tall",
  );
  ctx.root.append(departmentFilter(ctx), grid(2, map.root, amounts.root));

  const programAmounts = (next: readonly Department[]) => {
    const programs = next.flatMap((d) => [...d.programs]);
    return {
      label: "Program appropriations, millions of dollars",
      categories: programs.map((p) => p.name),
      values: Float64Array.from(programs, appropriation),
      orientation: "horizontal" as const,
      yAxis: { label: "$ millions" },
    };
  };
  const details = lollipop(amounts.host, programAmounts(units));
  const tree = treemap(map.host, {
    label: "City appropriations by program",
    data: allocation(units),
  });
  onCleanup(details);
  onCleanup(tree);
  amounts.actions.append(actionButton("View program table", () => details.openTable()));
  let scope: Department | undefined;
  onCleanup(
    tree.on("focus", () => {
      const point = tree.readout()?.point;
      const next = units.find((d) => point?.id === d.id || point?.id.startsWith(`${d.id}-`));
      if (scope !== next) {
        scope = next;
        details.update(programAmounts(next ? [next] : units));
      }
      amounts.status.textContent = next
        ? `${next.name} · ${moneyMillions(total([next], appropriation))}`
        : "";
    }),
  );
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "16",
  title: "Public Budget",
  lede: "Follow the city’s adopted budget from the appropriation vote through nine months of spending.",
  pages: [
    {
      id: "appropriations",
      title: "Appropriations",
      summary:
        "Compare the adopted budget with last year’s authority. The allocation chart hydrates an SVG snapshot and its data table.",
      render: (ctx) => remountOnFilter(ctx, appropriations),
    },
    {
      id: "delivery",
      title: "Spending pace",
      summary: "Compare actual outlays with the September plan and see how much authority remains.",
      render: (ctx) => remountOnFilter(ctx, delivery),
    },
    {
      id: "programs",
      title: "Program detail",
      summary:
        "Explore the budget by department. Moving focus in the treemap updates the program breakdown.",
      render: (ctx) => remountOnFilter(ctx, programs),
    },
  ],
};

export default showcase;
