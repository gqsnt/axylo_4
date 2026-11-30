import {
  candlestick,
  cartesianDriver,
  mount,
  donut,
  radar,
  scatter,
  treemap,
  waterfall,
} from "axylo";
import { interactive } from "axylo/features/interactive";
import { createSyncGroup } from "axylo/sync";
import { priceCandles, type HierarchyNode } from "../../data/datasets.ts";
import { rng, round } from "../../data/rng.ts";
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

const galleryCartesian = {
  ...cartesianDriver,
  measureAndRender(...args: Parameters<typeof cartesianDriver.measureAndRender>): void {
    // The stage already has a fixed height from the gallery stylesheet.
    try {
      cartesianDriver.measureAndRender(...args);
    } finally {
      args[2].removeAttribute("style");
    }
  },
};

const effects = ["Allocation", "Selection", "Currency", "Fees"];
const limits = ["Equity beta", "Duration", "Credit", "Currency", "Liquidity"];
const sleeves = [
  {
    value: "equity",
    label: "Global equity",
    seed: 2201,
    holdings: [
      { label: "Developed equity", value: 48 },
      { label: "Emerging equity", value: 21 },
      { label: "Small cap", value: 13 },
    ],
    effects: [21, 33, -11, -8],
    risk: [81, 17, 26, 63, 34],
  },
  {
    value: "bonds",
    label: "Core bonds",
    seed: 2202,
    holdings: [
      { label: "Treasuries", value: 32 },
      { label: "Investment grade", value: 27 },
      { label: "Inflation linked", value: 14 },
    ],
    effects: [-8, 24, 3, -5],
    risk: [12, 83, 57, 14, 26],
  },
  {
    value: "real-assets",
    label: "Real assets",
    seed: 2203,
    holdings: [
      { label: "Listed property", value: 19 },
      { label: "Infrastructure", value: 15 },
      { label: "Natural resources", value: 11 },
    ],
    effects: [9, -19, 6, -12],
    risk: [62, 38, 45, 51, 71],
  },
] as const;

type Sleeve = (typeof sleeves)[number];

const assets = (s: Sleeve): number => s.holdings.reduce((sum, h) => sum + h.value, 0);
const million = (value: number): string => fmt.money.format(value * 1_000_000);
const selection = (ctx: PageContext): Sleeve | undefined =>
  sleeves.find((s) => s.value === ctx.filter.sleeve);
const sleeveFilter = (ctx: PageContext): HTMLElement =>
  filterRow(filterBar(ctx, "sleeve", "Sleeve", sleeves));

function holdings(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const sleeve = selection(ctx);
  const groups: readonly Sleeve[] = sleeve ? [sleeve] : sleeves;
  const bySleeve = groups.map((s): HierarchyNode => ({
    id: s.label,
    label: s.label,
    children: s.holdings.map((h) => ({ ...h, id: h.label })),
  }));
  const allocation = panel(
    "Portfolio holdings by sleeve",
    "Area represents market value · $ millions",
    "tall",
  );
  const weight = panel(
    sleeve ? "Positions within the sleeve" : "Weight across sleeves",
    "Share of the selected market value",
    "tall",
  );
  ctx.root.append(
    sleeveFilter(ctx),
    kpiStrip([
      { label: "Market value", value: million(groups.reduce((sum, s) => sum + assets(s), 0)) },
      { label: "Positions", value: String(groups.reduce((sum, s) => sum + s.holdings.length, 0)) },
    ]).root,
    grid(2, allocation.root, weight.root),
  );

  const tree = treemap(allocation.host, {
    label: "Portfolio holdings, market value in millions of dollars",
    data: sleeve ? bySleeve[0]! : { id: "portfolio", label: "Portfolio", children: bySleeve },
  });
  const mix = donut(weight.host, {
    label: "Market value weights",
    data: sleeve ? sleeve.holdings : groups.map((s) => ({ label: s.label, value: assets(s) })),
  });
  onCleanup(tree);
  onCleanup(mix);
  const sync = createSyncGroup({ domain: false, selection: false });
  onCleanup(() => sync.destroy());
  sync.add(tree);
  sync.add(mix);
  onCleanup(
    tree.on("focus", () => {
      const point = tree.readout()?.point;
      allocation.status.textContent = point ? `${point.label} · ${million(point.value)}` : "";
    }),
  );
  return run;
}

function attribution(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const sleeve = selection(ctx);
  const groups: readonly Sleeve[] = sleeve ? [sleeve] : sleeves;
  const bridge = panel(
    "Benchmark-relative return",
    "Quarterly contributions by source · basis points",
  );
  const exposure = panel(
    "Risk budget usage",
    "Exposure to each risk factor as a percentage of that sleeve’s limit",
  );
  const marketValue = groups.reduce((sum, s) => sum + assets(s), 0);
  const contribution = effects.map((label, i) => ({
    label,
    value: round(groups.reduce((sum, s) => sum + s.effects[i]! * assets(s), 0) / marketValue, 2),
  }));
  ctx.root.append(sleeveFilter(ctx), grid(2, bridge.root, exposure.root));

  onCleanup(
    waterfall(bridge.host, {
      label: "Sources of quarterly excess return in basis points",
      steps: [...contribution, { label: "Excess return", kind: "total" }],
      yAxis: { label: "Basis points" },
    }),
  );
  onCleanup(
    radar(exposure.host, {
      label: "Sleeve risk budget usage in percent",
      axes: limits.map((name) => ({ name, min: 0, max: 100 })),
      series: groups.map((s) => ({ name: s.label, values: s.risk })),
    }),
  );
  const excess = contribution.reduce((sum, step) => sum + step.value, 0);
  bridge.status.textContent = `${excess > 0 ? "+" : ""}${fmt.num.format(excess)} bp relative to the benchmark.`;
  return run;
}

function market(ctx: PageContext): () => void {
  const { add: onCleanup, run } = disposer();
  const sleeve = selection(ctx);
  const benchmark = sleeve?.label ?? "Blended portfolio";
  const seed = sleeve?.seed ?? 2200;
  const prices = priceCandles(30, seed, 100);
  const next = rng(seed + 10);
  const turnover = Float64Array.from(prices.volume, (n) => Math.round(n * 10 ** (1 + 3 * next())));
  const sessions = Float64Array.from(prices.x, (day) => day + 1);
  const sessionAxis = { label: "Trading session", format: (n: number) => fmt.int.format(n) };

  const pricing = panel(
    "Reference index",
    `${benchmark} benchmark · open, high, low and close by session`,
    "tall",
  );
  const activity = panel(
    "Traded value by session",
    "Inspect turnover on a logarithmic or linear dollar scale",
    "tall",
  );
  ctx.root.append(sleeveFilter(ctx), grid(2, pricing.root, activity.root));

  const candles = candlestick(pricing.host, {
    label: `${benchmark} benchmark index by session`,
    x: sessions,
    open: prices.open,
    high: prices.high,
    low: prices.low,
    close: prices.close,
    xAxis: sessionAxis,
    yAxis: { label: "Index points" },
  });
  onCleanup(candles);
  const sync = createSyncGroup({ domain: false, selection: false });
  onCleanup(() => sync.destroy());
  sync.add(candles);

  let logScale = false;
  // The Cartesian scatter layer has a native log axis and keeps dollar values intact in readings and tables.
  const mountTurnover = () => {
    const axis = { label: "Traded value (USD)", format: (n: number) => fmt.money.format(n) };
    const label = `${benchmark} turnover in US dollars by session`;
    const series = { name: "Traded value", x: sessions, y: turnover };
    const chart = logScale
      ? mount(activity.host, galleryCartesian, {
          options: {
            label,
            xAxis: sessionAxis,
            yAxis: axis,
            yScale: "log",
            layers: [{ kind: "scatter", ...series }],
          },
          features: interactive(),
        })
      : scatter(activity.host, { label, xAxis: sessionAxis, yAxis: axis, series: [series] });
    sync.add(chart);
    return () => chart.destroy();
  };
  let disposeTurnover = mountTurnover();
  onCleanup(() => disposeTurnover());
  const toggle = actionButton(
    "Log scale",
    () => {
      logScale = !logScale;
      disposeTurnover();
      disposeTurnover = mountTurnover();
      toggle.setAttribute("aria-pressed", String(logScale));
      activity.status.textContent = logScale ? "Logarithmic dollar scale" : "Linear dollar scale";
    },
    logScale,
  );
  activity.actions.append(toggle);
  activity.status.textContent = "Linear dollar scale";
  return run;
}

const showcase: ShowcaseDefinition = {
  id: "22",
  title: "Investment Attribution",
  lede: "Trace the portfolio’s quarterly results from allocation weights and return drivers to daily market context.",
  pages: [
    {
      id: "holdings",
      title: "Holdings",
      summary:
        "Compare market values with portfolio weights. Choose a sleeve to review its individual positions.",
      render: (ctx) => remountOnFilter(ctx, holdings),
    },
    {
      id: "attribution",
      title: "Return drivers",
      summary:
        "See how allocation, selection, currency and fees contributed to excess return, and compare the use of risk limits across sleeves.",
      render: (ctx) => remountOnFilter(ctx, attribution),
    },
    {
      id: "market",
      title: "Market context",
      summary:
        "Hover or move keyboard focus to a trading session in either chart to highlight it in both. Toggle the dollar scale to compare turnover patterns.",
      render: (ctx) => remountOnFilter(ctx, market),
    },
  ],
};

export default showcase;
