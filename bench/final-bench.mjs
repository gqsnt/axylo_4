#!/usr/bin/env node
import { createHash } from "node:crypto";
import { mkdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { cpus } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL, fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { DEFAULT_HTML, DEFAULT_INPUT, DEFAULT_MARKDOWN, generateReports } from "./final-report.mjs";

const BENCH = dirname(fileURLToPath(import.meta.url));
const ROOT = dirname(BENCH);
const TIERS = ["raw", "default", "polished"];
const LIBRARIES = ["uplot", "chartjs", "echarts", "axylo"];
const PACKAGES = { uplot: "uplot", chartjs: "chart.js", echarts: "echarts", axylo: "axylo" };
const CORE = LIBRARIES;
const COMMON = LIBRARIES.slice(1);
const BREADTH = LIBRARIES.slice(2);
const NICHE = [
  "candlestick",
  "heatmap",
  "radar",
  "treemap",
  "sunburst",
  "sankey",
  "gauge",
  "funnel",
  "graph",
  "parallel",
];
const MIXED = [
  "line",
  "bar",
  "area",
  "donut",
  "line",
  "bar",
  "area",
  "donut",
  "line",
  "bar",
  "area",
  "line",
];

function scenario(id, kind, libraries, { points, series, charts = [kind], operation } = {}) {
  const repeats = { hover: 20, zoom: 10, stream: 30 };
  return { id, libraries, points, series, charts, operation, steps: repeats[operation] ?? 0 };
}

export const SCENARIOS = [
  scenario("line-3x120", "line", CORE, { points: 120, series: 3 }),
  scenario("line-1x100k", "line", CORE, { points: 100_000, series: 1 }),
  scenario("line-1x1m", "line", CORE, { points: 1_000_000, series: 1 }),
  scenario("hover-1x100k", "line", CORE, { points: 100_000, series: 1, operation: "hover" }),
  scenario("zoom-1x100k", "line", CORE, { points: 100_000, series: 1, operation: "zoom" }),
  scenario("stream-w600", "line", CORE, { points: 600, series: 1, operation: "stream" }),
  scenario("multi-24x-line", "line", CORE, { charts: Array(24).fill("line") }),
  scenario("area-3x120", "area", COMMON),
  scenario("bar-3x24", "bar", COMMON),
  scenario("donut-1x8", "donut", COMMON),
  scenario("scatter-1x10k", "scatter", COMMON),
  scenario("multi-12x-mixed", null, COMMON, { charts: MIXED }),
  ...NICHE.map((kind, i) =>
    scenario(
      [
        "candlestick-200",
        "heatmap-24x7",
        "radar-3x6",
        "treemap-40",
        "sunburst-40",
        "sankey-20",
        "gauge-1",
        "funnel-6",
        "graph-40",
        "parallel-1000",
      ][i],
      kind,
      BREADTH,
    ),
  ),
  scenario("multi-8x-niche", null, BREADTH, { charts: NICHE.slice(0, 8) }),
];

const METHOD = {
  mount:
    "Elapsed browser-clock time from the first mount call to the first requestAnimationFrame checkpoint at which every chart has visible data marks. For dashboards this is one interval for the whole grid.",
  syncMount:
    "Elapsed time until all mount calls return. A library may commit rendering asynchronously. The first-frame measurement includes refresh scheduling and precedes compositor presentation.",
  defaultAnimation:
    "Chart.js defaults keep their entrance tween. ECharts keeps its default animations and thresholds. First-frame timing ends at the first visible data marks, including for progressive drawing.",
  preparation:
    "Deterministic data and each library’s input format, chart hosts, CSS, bundles, and page load are prepared before timing. Each repetition mounts fresh instances on a single page for its tier, library, and scenario. Hosts are 720 × 360 pixels for single charts and 340 × 200 for dashboards. Chart.js fills the assigned host, and uPlot uses numeric x values with room for its default legend.",
  interaction:
    "Hover measures trusted mouse scrubs from browser pointermove dispatch through the next animation-frame checkpoint. Zoom and stream measure from the imperative update call through the next animation-frame checkpoint, paced one operation per frame. Statistics summarize per-run operation medians. The distributions also show synchronous update time or synchronous hover dispatch time, excluding work deferred by the library.",
  updates:
    "Zoom uses uPlot setScale, Chart.js scale bounds + update('none'), ECharts setOption x-axis bounds, and Axylo chart.update with xDomain. Streaming advances the same 600-point window through each library’s ordinary data update API. Axylo uses borrowed typed-array views and installs zero features in Raw, including for streaming.",
  hover:
    "Raw hover measures pointer dispatch with hover UI disabled. Default ECharts has no tooltip configured. Default Chart.js keeps its default intersection behavior. Polished configures nearest-x, multi-series readouts for line, area, and bar. Hover begins after the first visible frame, so the default entrance animation can overlap the scrubs.",
  verification:
    "Each canvas must contain colored pixels in its data area and each SVG must contain visible chart-specific marks. Checks execute after the candidate timing checkpoint. DOM nodes are descendant elements summed across the chart hosts after the workload.",
  size: "Browser ESM from local installs and the Axylo production distribution, bundled and minified by esbuild for ES2022. JavaScript and required CSS are gzip-9 compressed separately and summed. Entries retain their public constructors and registrations without benchmark fixtures or runner code.",
  polished:
    "Shared palette, system font, subtle axes, legends where relevant, and structured readouts. Axylo uses interactive and the chrome legend on series charts, its own rounded bar caps and donut seams, and no entrance animation. Its donut uses its SVG labels or built-in slice key.",
};

export function parseArgs(args) {
  const options = {
    runs: 7,
    warmup: 2,
    tiers: TIERS,
    only: SCENARIOS.map(({ id }) => id),
    out: DEFAULT_INPUT,
    chrome: "/usr/bin/google-chrome",
  };
  const names = new Set(["--runs", "--warmup", "--tier", "--only", "--out", "--chrome"]);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (flag === "--help" || flag === "-h") return { help: true };
    if (flag === "--quick") {
      Object.assign(options, { runs: 3, warmup: 1 });
      continue;
    }
    if (!names.has(flag)) throw new Error(`Unknown option ${flag}`);
    const value = args[++i];
    if (!value || value.startsWith("--")) throw new Error(`${flag} requires a value`);
    if (flag === "--runs" || flag === "--warmup") {
      const n = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n < (flag === "--runs" ? 1 : 0)) {
        throw new Error(`Invalid count for ${flag}: ${value}`);
      }
      options[flag.slice(2)] = n;
    } else if (flag === "--tier" || flag === "--only") {
      const list = [...new Set(value.split(",").map((item) => item.trim()))];
      const key = flag === "--tier" ? "tiers" : "only";
      const allowed = key === "tiers" ? TIERS : SCENARIOS.map(({ id }) => id);
      const invalid = list.filter((item) => !allowed.includes(item));
      if (invalid.length) throw new Error(`Unknown value for ${flag}: ${invalid.join(", ")}`);
      options[key] = list;
    } else {
      options[flag.slice(2)] = resolve(value);
    }
  }
  return options;
}

const HELP = `Usage: node bench/final-bench.mjs [options]
  --runs N       Timed repetitions per case (default 7)
  --warmup N     Untimed repetitions per case (default 2)
  --tier LIST    Comma-separated raw,default,polished (default all)
  --only LIST    Comma-separated scenario IDs (default all)
  --quick        Set --runs 3 --warmup 1
  --out PATH     JSON path (default bench/results/final-bench-latest.json)
  --chrome PATH  Chrome 158 executable (default /usr/bin/google-chrome)
  --help         List options and scenario IDs

Scenario IDs: ${SCENARIOS.map(({ id }) => id).join(", ")}
AXYLO_BENCH_DIST may point to a compatible built dist directory;
by default the suite uses packages/axylo/dist in this checkout.
`;

const PALETTE = [
  "#3269c8",
  "#0c8875",
  "#be542d",
  "#8b53bb",
  "#a87812",
  "#2c8ca4",
  "#bf4a79",
  "#596a80",
];
const INK = "#36475d";
const GRID = "#e3e9f1";
const FONT = "system-ui, sans-serif";
const MARKS = {
  line: ".axylo-series path",
  area: ".axylo-area",
  bar: ".axylo-bar",
  donut: ".axylo-slice",
  scatter: ".axylo-point",
  candlestick: ".axylo-candle-up, .axylo-candle-down",
  heatmap: ".axylo-cell",
  radar: ".axylo-area",
  treemap: ".axylo-tile",
  sunburst: ".axylo-arc",
  sankey: ".axylo-ribbon",
  gauge: ".axylo-needle",
  funnel: ".axylo-slice",
  graph: ".axylo-node, .axylo-edge",
  parallel: ".axylo-line, .axylo-median",
};

export function fixture(kind, points, series, steps = 0) {
  const array = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
  const names = (n, stem) => array(n, (i) => `${stem} ${i + 1}`);
  const wave = (i, j) => 50 + 10 * j + 14 * Math.sin(i / 11 + j) + 6 * Math.cos(i / 29 + j);
  const axylo = { label: `Benchmark ${kind}` };

  if (["line", "area", "scatter", "bar"].includes(kind)) {
    const count = points ?? { bar: 24, scatter: 10_000 }[kind] ?? 120;
    const nSeries = series ?? (kind === "scatter" ? 1 : 3);
    const x = Float64Array.from({ length: count + steps }, (_, i) => i);
    const ys = array(nSeries, (j) =>
      Float64Array.from(x, (i) =>
        kind === "bar"
          ? 20 + ((i * 13 + j * 7) % 35)
          : wave(i, j) + (kind === "scatter" ? 0.8 * (i % 31) : 0),
      ),
    );
    const labels = names(nSeries, "Series");
    const categories = kind === "bar" ? names(count, "Day") : undefined;
    const axSeries = labels.map((name, i) => ({ name, values: ys[i] }));
    if (kind === "scatter") axylo.series = [{ name: labels[0], x, y: ys[0] }];
    else axylo.data = kind === "bar" ? { categories, series: axSeries } : { x, series: axSeries };
    return { kind, axylo, x, ys, labels, categories, count };
  }

  if (kind === "donut") {
    const slices = names(8, "Slice").map((label, i) => ({ label, value: 17 - i * 2 }));
    axylo.data = slices;
    return { kind, axylo, slices };
  }

  if (kind === "candlestick") {
    const x = Float64Array.from({ length: 200 }, (_, i) => i);
    const open = Float64Array.from(x, (i) => 60 + wave(i, 0) / 2);
    const close = Float64Array.from(open, (v, i) => v + 3 * Math.sin(i * 3 + 0.2));
    const high = Float64Array.from(open, (v, i) => Math.max(v, close[i]) + 1);
    const low = Float64Array.from(open, (v, i) => Math.min(v, close[i]) - 1);
    Object.assign(axylo, { x, open, close, high, low });
    return { kind, axylo, x, candles: Array.from(x, (i) => [open[i], close[i], low[i], high[i]]) };
  }

  if (kind === "heatmap") {
    const cols = 24;
    const rows = 7;
    const xLabels = array(cols, (i) => String(i).padStart(2, "0"));
    const yLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    const values = Float64Array.from(
      { length: rows * cols },
      (_, i) => 1 + ((i * 13 + (i >> 2)) % 40),
    );
    Object.assign(axylo, { cols, rows, xLabels, yLabels, values });
    return {
      kind,
      axylo,
      cells: Array.from(values, (v, i) => [i % cols, Math.floor(i / cols), v]),
    };
  }

  if (kind === "radar") {
    axylo.axes = names(6, "Axis");
    axylo.series = names(3, "Series").map((name, j) => ({
      name,
      values: array(6, (i) => 20 + ((i * 17 + j * 11) % 70)),
    }));
    return { kind, axylo };
  }

  if (kind === "treemap" || kind === "sunburst") {
    // One root, three groups and 36 leaves.
    axylo.data = {
      id: "root",
      name: "Portfolio",
      label: "Portfolio",
      children: array(3, (i) => ({
        id: `g${i}`,
        name: `Group ${i + 1}`,
        label: `Group ${i + 1}`,
        children: array(12, (j) => ({
          id: `g${i}-${j}`,
          name: `Item ${i * 12 + j + 1}`,
          label: `Item ${i * 12 + j + 1}`,
          value: 1 + (((i + 3) * (j + 4)) % 17),
        })),
      })),
    };
    return { kind, axylo };
  }

  if (kind === "sankey") {
    const nodes = array(12, (i) => ({ id: `Node ${i + 1}`, name: `Node ${i + 1}` }));
    const links = array(20, (i) => {
      const layer = Math.floor(i / 10) * 4;
      const j = i % 10;
      return {
        source: nodes[layer + (j % 4)].id,
        target: nodes[layer + 4 + ((j + Math.floor(j / 4)) % 4)].id,
        value: 1 + ((i * 3) % 7),
      };
    });
    Object.assign(axylo, { nodes, links });
    return { kind, axylo };
  }

  if (kind === "gauge") {
    Object.assign(axylo, { value: 72, min: 0, max: 100 });
    return { kind, axylo };
  }

  if (kind === "funnel") {
    axylo.stages = names(6, "Stage").map((name, i) => ({
      name,
      value: 120 - 19 * i,
    }));
    return { kind, axylo };
  }

  if (kind === "graph") {
    const nodes = array(40, (i) => {
      const angle = i * (Math.PI * (3 - Math.sqrt(5)));
      const r = Math.sqrt((i + 1) / 40);
      return {
        id: `n${i}`,
        name: `Node ${i + 1}`,
        label: `Node ${i + 1}`,
        x: r * Math.cos(angle),
        y: r * Math.sin(angle),
      };
    });
    const edges = array(60, (i) => ({
      source: nodes[i % 40].id,
      target: nodes[(i + (i < 40 ? 1 : 7)) % 40].id,
    }));
    Object.assign(axylo, { nodes, edges, layout: "fixed" });
    return { kind, axylo };
  }

  if (kind === "parallel") {
    axylo.dimensions = names(5, "Axis").map((label, j) => ({
      label,
      values: Float64Array.from({ length: 1000 }, (_, i) => wave(i, j) + (i % 31)),
    }));
    const rows = array(1000, (i) => axylo.dimensions.map(({ values }) => values[i]));
    return { kind, axylo, rows };
  }

  throw new Error(`No fixture for ${kind}`);
}

function makeAxisFormatter() {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
}
const axisFormatter = makeAxisFormatter();

function formatAxis(value) {
  return axisFormatter.format(value);
}

export function chartJsConfig(fix, tier) {
  const raw = tier === "raw";
  const polished = tier === "polished";
  const { kind } = fix;
  const donut = kind === "donut";
  const bar = kind === "bar";
  const area = kind === "area";
  const line = kind === "line" || area;
  const numeric = !donut && !bar;
  const dense = line && fix.count >= 100_000;

  const datasets = donut
    ? [
        {
          data: fix.slices.map(({ value }) => value),
          ...((raw || polished) && { backgroundColor: PALETTE, borderWidth: polished ? 1.5 : 0 }),
          ...(polished && { borderColor: "#fff", borderRadius: 2 }),
        },
      ]
    : fix.ys.map((ys, i) => {
        const paint = PALETTE[i % PALETTE.length];
        const data = bar
          ? Array.from(ys, (y, x) => (raw ? { x, y } : y))
          : Array.from(fix.x.subarray(0, fix.count), (x, j) => ({ x, y: ys[j] }));
        return {
          label: fix.labels[i],
          data,
          ...(area && { fill: "origin" }),
          ...((raw || polished) && {
            borderColor: paint,
            backgroundColor: area ? paint + "38" : paint,
          }),
          ...(polished && line && { borderWidth: 2, pointRadius: 0, pointHoverRadius: 3 }),
          ...(polished &&
            bar && { borderRadius: { topLeft: 3.5, topRight: 3.5 }, borderSkipped: "bottom" }),
          ...(polished && kind === "scatter" && { pointRadius: 2 }),
        };
      });

  const axis = {
    border: { display: false },
    ticks: { color: INK, font: { family: FONT, size: 12 } },
  };
  const scales = donut
    ? undefined
    : {
        x: {
          ...(numeric && { type: "linear" }),
          ...(polished && {
            ...axis,
            grid: { display: false },
            ticks: { ...axis.ticks, ...(numeric && { callback: formatAxis }), maxRotation: 0 },
          }),
        },
        y: {
          ...(polished && {
            ...axis,
            grid: { color: GRID },
            ticks: { ...axis.ticks, callback: formatAxis },
          }),
        },
      };

  const options = {
    ...(scales && { scales }),
    ...((raw || polished) && { animation: false }),
    ...(raw && {
      parsing: false,
      normalized: true,
      spanGaps: true,
      pointRadius: 0,
      events: [],
      plugins: {
        legend: false,
        tooltip: false,
        ...(dense && { decimation: { enabled: true, algorithm: "min-max" } }),
      },
    }),
    ...(polished && {
      ...(donut && { cutout: "55%" }),
      interaction: {
        mode: line || bar ? "index" : "nearest",
        axis: line || bar ? "x" : "xy",
        intersect: !(line || bar),
      },
      plugins: {
        legend: {
          position: "bottom",
          labels: { color: INK, font: { family: FONT, size: 12 }, boxWidth: 10, boxHeight: 10 },
        },
        tooltip: {
          backgroundColor: "#fff",
          bodyColor: INK,
          titleColor: INK,
          borderColor: GRID,
          borderWidth: 1,
          padding: 9,
          titleFont: { family: FONT },
          bodyFont: { family: FONT },
          callbacks: {
            title: (items) =>
              donut
                ? items[0]?.label
                : numeric
                  ? formatAxis(Number(items[0]?.parsed.x))
                  : items[0]?.label,
            label: (item) =>
              donut
                ? formatAxis(item.parsed)
                : `${item.dataset.label}: ${formatAxis(item.parsed.y)}`,
          },
        },
      },
    }),
  };
  // Scatter points are the data marks, so they need a radius even in the raw tier.
  if (raw && kind === "scatter") datasets[0].pointRadius = 2;
  const data = { datasets };
  if (bar) data.labels = fix.categories;
  if (donut) data.labels = fix.slices.map(({ label }) => label);
  return { type: donut ? "doughnut" : area ? "line" : kind, data, options };
}

export function echartsOptions(fix, tier, operation) {
  const { kind, axylo } = fix;
  const raw = tier === "raw";
  const polished = tier === "polished";
  const grouped = ["line", "area", "bar"].includes(kind);
  const cartesian = grouped || ["scatter", "candlestick", "heatmap"].includes(kind);
  let series;
  let xAxis;
  let yAxis;
  let required = {};
  if (grouped || kind === "scatter") {
    const bar = kind === "bar";
    const scatter = kind === "scatter";
    xAxis = bar ? { type: "category", data: fix.categories } : { type: "value" };
    yAxis = { type: "value" };
    series = fix.ys.map((values, i) => {
      let data;
      if (bar) data = Array.from(values);
      else if (operation === "stream")
        data = Array.from(fix.x.subarray(0, fix.count), (x, j) => [x, values[j]]);
      else {
        data = new Float64Array(fix.count * 2);
        for (let j = 0; j < fix.count; j++) {
          data[j * 2] = fix.x[j];
          data[j * 2 + 1] = values[j];
        }
      }
      return {
        type: kind === "area" ? "line" : kind,
        name: fix.labels[i],
        data,
        ...(!bar && { dimensions: ["x", "y"], encode: { x: "x", y: "y", tooltip: "y" } }),
        ...(kind === "area" && { areaStyle: { opacity: 0.22 } }),
        ...(!bar && !scatter && (raw || polished) && { showSymbol: false }),
        ...(raw && kind === "line" && fix.count >= 100_000 && { sampling: "lttb" }),
        ...(raw &&
          scatter && {
            large: true,
            largeThreshold: 2000,
            progressive: 2500,
            progressiveThreshold: 3000,
            symbolSize: 4,
          }),
        ...(polished && !bar && !scatter && { lineStyle: { width: 2 } }),
        ...(polished && scatter && { symbolSize: 4 }),
        ...(polished && bar && { itemStyle: { borderRadius: [3.5, 3.5, 0, 0] } }),
      };
    });
  } else if (kind === "donut") {
    series = [
      {
        type: "pie",
        radius: polished ? ["45%", "82%"] : ["50%", "75%"],
        ...(polished && {
          center: ["50%", "45%"],
          label: { show: false },
          itemStyle: { borderColor: "#fff", borderWidth: 1.5, borderRadius: 2 },
        }),
        data: fix.slices.map(({ label, value }) => ({ name: label, value })),
      },
    ];
  } else if (kind === "candlestick") {
    xAxis = { type: "category", data: Array.from(fix.x) };
    yAxis = { type: "value", scale: true };
    series = [{ type: kind, data: fix.candles }];
  } else if (kind === "heatmap") {
    xAxis = { type: "category", data: axylo.xLabels };
    yAxis = { type: "category", data: axylo.yLabels };
    required.visualMap = {
      type: "continuous",
      min: 1,
      max: 40,
      show: false,
      ...(polished && { inRange: { color: ["#e3effe", "#6ea2e8", "#123e89"] } }),
    };
    series = [{ type: kind, data: fix.cells }];
  } else if (kind === "radar") {
    required.radar = { indicator: axylo.axes.map((name) => ({ name, max: 90 })) };
    series = [
      {
        type: kind,
        data: axylo.series.map(({ name, values }) => ({
          name,
          value: values,
          areaStyle: { opacity: 0.2 },
        })),
      },
    ];
  } else if (kind === "treemap" || kind === "sunburst") {
    series = [
      { type: kind, data: [axylo.data], ...(kind === "treemap" && { breadcrumb: { show: !raw } }) },
    ];
  } else if (kind === "sankey") {
    series = [
      {
        type: kind,
        data: axylo.nodes,
        links: axylo.links,
        ...(polished && { lineStyle: { color: "gradient", opacity: 0.4 } }),
      },
    ];
  } else if (kind === "gauge") {
    series = [
      {
        type: kind,
        min: axylo.min,
        max: axylo.max,
        data: [{ value: axylo.value }],
        ...(polished && { progress: { show: true, roundCap: true }, detail: { color: INK } }),
      },
    ];
  } else if (kind === "funnel") {
    series = [{ type: kind, data: axylo.stages }];
  } else if (kind === "graph") {
    series = [
      { type: kind, layout: "none", data: axylo.nodes, links: axylo.edges, symbolSize: 10 },
    ];
  } else if (kind === "parallel") {
    required.parallelAxis = axylo.dimensions.map(({ label }, dim) => ({
      dim,
      name: label,
      type: "value",
    }));
    series = [{ type: kind, data: fix.rows, ...(polished && { lineStyle: { opacity: 0.3 } }) }];
  } else {
    throw new Error(`No ECharts input for ${kind}`);
  }

  if (raw) for (const entry of series) entry.silent = true;
  if (polished && cartesian) {
    for (const axis of [xAxis, yAxis]) {
      axis.axisLabel = { color: INK, ...(axis.type === "value" && { formatter: formatAxis }) };
      axis.axisLine = { show: false };
      axis.axisTick = { show: false };
    }
    xAxis.splitLine = { show: false };
    yAxis.splitLine = { show: yAxis.type === "value", lineStyle: { color: GRID } };
  }
  const legend = polished && (grouped || ["scatter", "donut", "radar", "funnel"].includes(kind));
  return {
    ...required,
    ...(cartesian && { xAxis, yAxis }),
    ...(raw && { animation: false }),
    ...(polished && {
      animation: false,
      color: PALETTE,
      textStyle: { fontFamily: FONT, color: INK, fontSize: 12 },
      ...(cartesian && { grid: { left: 48, right: 12, top: 16, bottom: legend ? 55 : 30 } }),
      ...(legend && {
        legend: { bottom: 4, itemWidth: 10, itemHeight: 10, textStyle: { color: INK } },
      }),
      tooltip: {
        trigger: grouped ? "axis" : "item",
        transitionDuration: 0,
        confine: true,
        backgroundColor: "#fff",
        borderColor: GRID,
        textStyle: { color: INK, fontFamily: FONT, fontSize: 12 },
        valueFormatter: (value) => (typeof value === "number" ? formatAxis(value) : String(value)),
      },
    }),
    series,
  };
}

export function axyloOptions(fix, tier, start = 0) {
  const polished = tier === "polished";
  const { kind, axylo } = fix;
  const options = { ...axylo };
  if (kind === "line" || kind === "area" || kind === "bar") {
    const series = axylo.data.series.map((s, i) => ({
      ...s,
      ...(polished && { color: PALETTE[i % PALETTE.length] }),
      ...(fix.x.length > fix.count && { values: s.values.subarray(start, start + fix.count) }),
    }));
    options.data = {
      ...axylo.data,
      series,
      ...(fix.x.length > fix.count && { x: fix.x.subarray(start, start + fix.count) }),
    };
  }
  if (!polished) return options;
  if (["line", "area", "bar", "scatter"].includes(kind)) {
    options.yFormat = formatAxis;
    if (kind !== "bar") options.xFormat = formatAxis;
  }
  if (kind === "scatter" || kind === "radar") {
    options.series = axylo.series.map((s, i) => ({ ...s, color: PALETTE[i % PALETTE.length] }));
  }
  if (kind === "donut") {
    options.innerRadiusRatio = 0.55;
    options.data = fix.slices.map((s, i) => ({ ...s, color: PALETTE[i] }));
  }
  if (kind === "heatmap")
    options.color = { domain: [1, 40], stops: ["#e3effe", "#6ea2e8", "#123e89"] };
  if (kind === "funnel") options.stages = axylo.stages.map((s, i) => ({ ...s, color: PALETTE[i] }));
  return options;
}

function setupBrowser(library, tier, modules) {
  const root = document.querySelector("main");
  const frame = () => new Promise((done) => requestAnimationFrame(() => done(performance.now())));
  let workload;
  let hosts;
  let fixtures;
  let charts;
  let moveWaiter;

  function prepareWorkload(spec) {
    workload = spec;
    root.classList.toggle("dashboard", spec.charts.length > 1);
    root.dataset.tier = tier;
    hosts = spec.charts.map((kind) => {
      const host = document.createElement("section");
      host.className = "chart";
      host.dataset.kind = kind;
      return host;
    });
    root.replaceChildren(...hosts);
    const byKind = new Map();
    fixtures = spec.charts.map((kind) => {
      if (!byKind.has(kind))
        byKind.set(
          kind,
          fixture(kind, spec.points, spec.series, spec.operation === "stream" ? spec.steps : 0),
        );
      return byKind.get(kind);
    });
  }

  function uplotOptions(fix, host) {
    const raw = tier === "raw";
    return {
      width: host.clientWidth,
      height: host.clientHeight - (raw ? 0 : 26),
      scales: { x: { time: false } },
      series: [
        {},
        ...fix.labels.map((label, i) => ({
          label,
          stroke: PALETTE[i],
          ...(raw && { width: 1, points: { show: false } }),
        })),
      ],
      ...(raw && { axes: [], cursor: { show: false }, legend: { show: false } }),
    };
  }

  function cartesianBounds(canvas, bounds) {
    const rect = canvas.getBoundingClientRect();
    return {
      left: rect.left + bounds.x,
      top: rect.top + bounds.y,
      width: bounds.width,
      height: bounds.height,
    };
  }

  function mountUplot(host, fix, config) {
    const columns = [fix.x, ...fix.ys];
    const windowAt = (offset) => columns.map((col) => col.subarray(offset, offset + fix.count));
    const chart = new modules.UPlot(config, windowAt(0), host);
    return {
      bounds: () => chart.over.getBoundingClientRect(),
      zoom: (lo, hi) => chart.setScale("x", { min: lo, max: hi }),
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append: (offset) => chart.setData(windowAt(offset)),
      window: () => [chart.data[0].length, chart.data[0].at(-1)],
      destroy: () => chart.destroy(),
    };
  }

  function mountChartJs(host, fix, config) {
    const canvas = host.appendChild(document.createElement("canvas"));
    // The host dictates equal dimensions even for controllers with a default square aspect ratio.
    config.options.maintainAspectRatio = false;
    const chart = new modules.Chart(canvas, config);
    function zoom(lo, hi) {
      chart.options.scales.x.min = lo;
      chart.options.scales.x.max = hi;
      chart.update("none");
    }
    function append(offset) {
      chart.data.datasets.forEach(({ data }, i) => {
        const index = fix.count + offset - 1;
        data.push({ x: fix.x[index], y: fix.ys[i][index] });
        data.shift();
      });
      chart.update("none");
    }
    return {
      bounds: () => {
        const { left, top, width, height } = chart.chartArea;
        return cartesianBounds(canvas, { x: left, y: top, width, height });
      },
      zoom,
      domain: () => [chart.scales.x.min, chart.scales.x.max],
      append,
      window: () => {
        const data = chart.data.datasets[0].data;
        return [data.length, data.at(-1).x];
      },
      destroy: () => chart.destroy(),
    };
  }

  function mountEcharts(host, fix, config) {
    const chart = modules.init(host, null, { renderer: "canvas" });
    chart.setOption(config);
    function append(offset) {
      const index = fix.count + offset - 1;
      const series = config.series.map(({ data }, i) => {
        data.push([fix.x[index], fix.ys[i][index]]);
        data.shift();
        return { data };
      });
      chart.setOption({ animationDurationUpdate: 0, series });
    }
    return {
      bounds: () => {
        const bounds = chart.getModel().getComponent("grid")?.coordinateSystem.getRect();
        const outer = host.getBoundingClientRect();
        if (bounds) return cartesianBounds(host, bounds);
        if (config.legend)
          return {
            left: outer.left,
            top: outer.top,
            width: outer.width,
            height: outer.height - 44,
          };
        return outer;
      },
      zoom: (lo, hi) =>
        chart.setOption({ animationDurationUpdate: 0, xAxis: { min: lo, max: hi } }),
      domain: () => chart.getModel().getComponent("xAxis").axis.scale.getExtent(),
      append,
      window: () => {
        const data = chart.getModel().getSeriesByIndex(0).getRawData();
        return [data.count(), data.get("x", data.count() - 1)];
      },
      destroy: () => chart.dispose(),
    };
  }

  function mountAxylo(host, fix, config) {
    const legend = ["line", "bar", "area", "scatter", "radar"].includes(fix.kind);
    const features =
      tier === "polished"
        ? [...modules.interactive(), ...(legend ? [modules.legend({ position: "bottom" })] : [])]
        : undefined;
    const chart = modules.charts[fix.kind](host, config, features && { features });
    const check = () => {
      const error = chart.diagnostics().find(({ severity }) => severity === "error");
      if (error) throw new Error(`Axylo ${fix.kind}: ${error.code} ${error.field ?? ""}`);
    };
    return {
      ready: chart.ready,
      bounds: () => {
        const svg = host.querySelector(".axylo-stage > svg");
        const clip = svg.querySelector("clipPath rect");
        if (!clip) return svg.getBoundingClientRect();
        return cartesianBounds(svg, {
          x: +clip.getAttribute("x"),
          y: +clip.getAttribute("y"),
          width: +clip.getAttribute("width"),
          height: +clip.getAttribute("height"),
        });
      },
      check,
      zoom: (lo, hi) => chart.update({ ...config, xDomain: [lo, hi] }),
      append: (offset) => chart.update(axyloOptions(fix, tier, offset)),
      // The public handle's ready promise only covers initial rendering. Subsequent
      // updates are verified through the changed, committed series path.
      signature: () => host.querySelector(MARKS.line)?.getAttribute("d"),
      destroy: () => chart.destroy(),
    };
  }

  function canvasHasMarks(canvas, bounds) {
    const rect = canvas.getBoundingClientRect();
    if (!(rect.width > 0 && rect.height > 0)) return false;
    const fx = canvas.width / rect.width;
    const fy = canvas.height / rect.height;
    const left = Math.max(0, Math.ceil((bounds.left - rect.left) * fx));
    const top = Math.max(0, Math.ceil((bounds.top - rect.top) * fy));
    const right = Math.min(canvas.width, Math.floor((bounds.left + bounds.width - rect.left) * fx));
    const bottom = Math.min(
      canvas.height,
      Math.floor((bounds.top + bounds.height - rect.top) * fy),
    );
    if (right <= left || bottom <= top) return false;
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const { data } = ctx.getImageData(left, top, right - left, bottom - top);
    let colored = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 30) continue;
      const r = data[i],
        g = data[i + 1],
        b = data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) >= 45 && ++colored >= 12) return true;
    }
    return false;
  }

  function svgHasMarks(host, kind) {
    const svg = host.querySelector(".axylo-stage > svg");
    return (
      !!svg &&
      Array.from(svg.querySelectorAll(MARKS[kind])).some((mark) => {
        if (getComputedStyle(mark).display === "none") return false;
        const { width, height } = mark.getBBox();
        // Lines and flat series can have zero height or width.
        return width > 0 || height > 0;
      })
    );
  }

  function verifyMounts() {
    return charts.flatMap((chart, i) => {
      chart.check?.();
      const host = hosts[i];
      const kind = fixtures[i].kind;
      const rendered =
        library === "axylo"
          ? svgHasMarks(host, kind)
          : Array.from(host.querySelectorAll("canvas")).some((canvas) =>
              canvasHasMarks(canvas, chart.bounds()),
            );
      return rendered ? [] : [`${i + 1}:${kind}`];
    });
  }

  async function mount() {
    const mountChart = {
      uplot: mountUplot,
      chartjs: mountChartJs,
      echarts: mountEcharts,
      axylo: mountAxylo,
    }[library];
    const configs = fixtures.map((fix, i) => {
      if (library === "uplot") return uplotOptions(fix, hosts[i]);
      if (library === "chartjs") return chartJsConfig(fix, tier);
      if (library === "echarts") return echartsOptions(fix, tier, workload.operation);
      return axyloOptions(fix, tier);
    });
    // Prepare layout before the timing window without aligning starts to a particular refresh phase.
    root.getBoundingClientRect();
    charts = [];
    const start = performance.now();
    for (const [i, host] of hosts.entries()) charts.push(mountChart(host, fixtures[i], configs[i]));
    const syncMountMs = performance.now() - start;
    const firstFrame = frame();
    await Promise.all(charts.map(({ ready }) => ready));
    let checkpoint = await firstFrame;
    let missing = verifyMounts();
    // Some entrance animations start from zero-sized marks on the first frame.
    let retries = 0;
    while (missing.length && retries < 9) {
      retries++;
      checkpoint = await frame();
      missing = verifyMounts();
    }
    if (missing.length) throw new Error(`No visible data marks in ${missing.join(", ")}`);
    return {
      firstFrameMs: checkpoint - start,
      syncMountMs,
      verifiedCharts: charts.length,
      checkpoints: 1 + retries,
    };
  }

  function hoverSetup() {
    const { left, top, width, height } = charts[0].bounds();
    if (!(width > 0 && height > 0)) throw new Error("Missing hover plot geometry");
    return Array.from({ length: workload.steps }, (_, i) => ({
      x: left + (0.08 + (i / (workload.steps - 1)) * 0.84) * width,
      y: top + height * (0.52 + 0.06 * Math.sin(i)),
    }));
  }

  // The trusted mouse emits pointermove then its compatibility mousemove.
  // The latter bubbles here after library handlers have queued their work.
  let enteredAt;
  root.addEventListener(
    "pointermove",
    (event) => {
      if (event.isTrusted && moveWaiter) enteredAt = performance.now();
    },
    { capture: true },
  );
  root.addEventListener("mousemove", (event) => {
    if (!event.isTrusted || !moveWaiter || enteredAt === undefined) return;
    const start = enteredAt;
    const finish = moveWaiter.resolve;
    enteredAt = undefined;
    moveWaiter.pending = false;
    const syncMs = performance.now() - start;
    frame().then((end) => finish({ frameMs: end - start, syncMs }));
  });
  function armHover() {
    enteredAt = undefined;
    const next = { pending: true };
    next.promise = new Promise((resolve) => {
      next.resolve = resolve;
    });
    moveWaiter = next;
  }
  async function takeHover() {
    const move = moveWaiter;
    if (move.pending) throw new Error("No trusted pointermove/mousemove reached the chart");
    const duration = await move.promise;
    moveWaiter = undefined;
    return duration;
  }

  async function updateSteps() {
    const chart = charts[0];
    const fix = fixtures[0];
    const durations = [];
    for (let i = 0; i < workload.steps; i++) {
      const zoom = workload.operation === "zoom";
      const lo = Math.floor(fix.count * (0.05 + i * 0.035));
      const hi = Math.floor(fix.count * (0.93 - i * 0.035));
      const previous = chart.signature?.();
      const start = performance.now();
      if (zoom) chart.zoom(lo, hi);
      else chart.append(i + 1);
      const syncMs = performance.now() - start;
      durations.push({ frameMs: (await frame()) - start, syncMs });
      chart.check?.();
      if (chart.signature && (!previous || chart.signature() === previous)) {
        throw new Error(
          `Axylo did not commit a changed series for ${workload.operation} step ${i + 1}`,
        );
      }
      if (zoom && chart.domain) {
        const [min, max] = chart.domain();
        if (Math.abs(min - lo) > 0.01 || Math.abs(max - hi) > 0.01 || !Number.isFinite(min + max)) {
          throw new Error(
            `Zoom step ${i + 1} landed on [${min}, ${max}] instead of [${lo}, ${hi}]`,
          );
        }
      }
      if (!zoom && chart.window) {
        const [count, last] = chart.window();
        if (count !== fix.count || last !== fix.x[fix.count + i]) {
          throw new Error(`Invalid window after append ${i + 1}: ${count} points, last x ${last}`);
        }
      }
    }
    const missing = verifyMounts();
    if (missing.length)
      throw new Error(`No visible data marks after ${workload.operation}: ${missing.join(", ")}`);
    return durations;
  }

  function finish() {
    const domNodes = hosts.reduce((sum, host) => sum + host.querySelectorAll("*").length, 0);
    for (const chart of charts) chart.destroy();
    for (const host of hosts) host.replaceChildren();
    charts = [];
    return domNodes;
  }

  window.finalBench = {
    prepareWorkload,
    mount,
    hoverSetup,
    armHover,
    takeHover,
    updateSteps,
    finish,
  };
}

const ECHARTS_CHARTS = {
  line: "LineChart",
  area: "LineChart",
  bar: "BarChart",
  donut: "PieChart",
  scatter: "ScatterChart",
  candlestick: "CandlestickChart",
  heatmap: "HeatmapChart",
  radar: "RadarChart",
  treemap: "TreemapChart",
  sunburst: "SunburstChart",
  sankey: "SankeyChart",
  gauge: "GaugeChart",
  funnel: "FunnelChart",
  graph: "GraphChart",
  parallel: "ParallelChart",
};
const CHARTJS_MODULES = {
  line: ["LineController", "LineElement", "PointElement", "LinearScale"],
  area: ["LineController", "LineElement", "PointElement", "LinearScale", "Filler"],
  bar: ["BarController", "BarElement", "CategoryScale", "LinearScale"],
  donut: ["DoughnutController", "ArcElement"],
  scatter: ["ScatterController", "PointElement", "LinearScale"],
};

function libraryEntry(library, tier, kinds, manifest, everything = false) {
  if (library === "uplot")
    return {
      imports: 'import UPlot from "uplot"; import "uplot/dist/uPlot.min.css";',
      browser: "{ UPlot }",
      exports: "export { UPlot };",
      entry: "uplot + shipped CSS",
    };
  if (library === "chartjs") {
    if (tier === "default")
      return {
        imports: 'import Chart from "chart.js/auto";',
        browser: "{ Chart }",
        exports: "export { Chart };",
        entry: "chart.js/auto",
      };
    const components = new Set(kinds.flatMap((kind) => CHARTJS_MODULES[kind]));
    if (tier === "raw" && kinds.includes("line")) components.add("Decimation");
    if (tier === "polished") for (const name of ["Legend", "Tooltip"]) components.add(name);
    const names = [...components].join(", ");
    return {
      imports: `import { Chart, ${names} } from "chart.js"; Chart.register(${names});`,
      browser: "{ Chart }",
      exports: "export { Chart };",
      entry: `chart.js + ${names}`,
    };
  }
  if (library === "echarts") {
    if (everything)
      return {
        exports: 'export * from "echarts";',
        entry: "echarts full public entry",
      };
    if (tier === "default")
      return {
        imports: 'import { init } from "echarts";',
        browser: "{ init }",
        exports: "export { init };",
        entry: "echarts full entry (init)",
      };
    const series = [...new Set(kinds.map((kind) => ECHARTS_CHARTS[kind]))].join(", ");
    const components = [];
    if (
      kinds.some((kind) =>
        ["line", "area", "bar", "scatter", "candlestick", "heatmap"].includes(kind),
      )
    ) {
      components.push("GridComponent");
    }
    if (kinds.includes("heatmap")) components.push("VisualMapContinuousComponent");
    if (tier === "polished") components.push("LegendComponent", "TooltipComponent");
    const names = components.join(", ");
    const registered = [series, names, "CanvasRenderer"].filter(Boolean).join(", ");
    return {
      imports: `import { init, use } from "echarts/core";
import { ${series} } from "echarts/charts";
${names ? `import { ${names} } from "echarts/components";` : ""}
import { CanvasRenderer } from "echarts/renderers"; use([${registered}]);`,
      browser: "{ init }",
      exports: "export { init };",
      entry: `echarts/core + ${registered}`,
    };
  }
  if (everything) {
    const paths = Object.keys(manifest.exports).filter((key) => !key.endsWith(".css"));
    const all = paths
      .map(
        (key, index) =>
          `export * as api${index} from ${JSON.stringify(key === "." ? "axylo" : `axylo${key.slice(1)}`)};`,
      )
      .join("\n");
    return {
      imports: 'import "axylo/style.css";',
      exports: all,
      entry: "axylo root and all public JavaScript subpaths + published CSS",
    };
  }
  const styles = 'import "axylo/style.css";';
  const imports =
    tier === "default"
      ? `import { ${kinds.join(", ")} } from "axylo";`
      : kinds.map((kind) => `import { ${kind} } from "axylo/charts/${kind}";`).join("\n");
  const features =
    tier === "polished"
      ? 'import { interactive } from "axylo/features/interactive"; import { legend } from "axylo/features/chrome";'
      : "";
  const names = tier === "polished" ? [...kinds, "interactive", "legend"] : kinds;
  const featureLabel = tier === "polished" ? " + interactive, chrome" : "";
  return {
    imports: `${styles}\n${imports}\n${features}`,
    browser: `{ charts: { ${kinds.join(", ")} }, ${tier === "polished" ? "interactive, legend" : ""} }`,
    exports: `export { ${names.join(", ")} };`,
    entry:
      tier === "default"
        ? "axylo root + published CSS"
        : `${kinds.map((kind) => `axylo/charts/${kind}`).join(", ")}${featureLabel} + published CSS`,
  };
}

async function parseJson(file) {
  return JSON.parse(await readFile(file, "utf8"));
}

export async function buildInputs(
  dist = resolve(process.env.AXYLO_BENCH_DIST ?? join(ROOT, "packages/axylo/dist")),
) {
  const axylo = await parseJson(join(ROOT, "packages/axylo/package.json"));
  const lock = await parseJson(join(BENCH, "package-lock.json"));
  const toolLock = await parseJson(join(ROOT, "package-lock.json"));
  const versions = { axylo: axylo.version };
  for (const name of ["uplot", "chartjs", "echarts", "esbuild", "playwright-core"]) {
    const pkg = PACKAGES[name] ?? name;
    const local = PACKAGES[name] ? BENCH : ROOT;
    const selectedLock = PACKAGES[name] ? lock : toolLock;
    const installed = await parseJson(join(local, "node_modules", pkg, "package.json"));
    const locked = selectedLock.packages[`node_modules/${pkg}`]?.version;
    if (installed.version !== locked) {
      throw new Error(
        `${pkg} installed version ${installed.version} does not match lockfile ${locked}`,
      );
    }
    versions[name] = installed.version;
  }
  await readFile(join(dist, "prod/index.js")).catch((error) => {
    throw new Error(
      `Axylo production build unavailable at ${dist}: ${error.message}. Build Axylo or set AXYLO_BENCH_DIST.`,
    );
  });

  // Resolve public import specifiers through the checked-in export map, even
  // when esbuild is reading a read-only distribution from another directory.
  const axyloDist = {
    name: "axylo-production-dist",
    setup(builder) {
      builder.onResolve({ filter: /^axylo(?:\/|$)/ }, ({ path }) => {
        const key = path === "axylo" ? "." : `.${path.slice(5)}`;
        const target = axylo.exports[key];
        const built = typeof target === "string" ? target : target?.default;
        if (!built?.startsWith("./dist/"))
          return { errors: [{ text: `Unknown Axylo export ${path}` }] };
        return { path: join(dist, built.slice("./dist/".length)) };
      });
    },
  };
  return { dist, axylo, versions, axyloDist };
}

async function bundle(contents, inputs) {
  const result = await build({
    absWorkingDir: BENCH,
    stdin: { contents, sourcefile: "final-benchmark-entry.mjs", resolveDir: BENCH },
    bundle: true,
    minify: true,
    write: false,
    platform: "browser",
    format: "esm",
    target: "es2022",
    conditions: ["production"],
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [inputs.axyloDist],
    outfile: "final-benchmark.js",
    logLevel: "silent",
  });
  const files = Object.fromEntries(
    result.outputFiles.map((file) => [
      file.path.endsWith(".css") ? "css" : "js",
      Buffer.from(file.contents),
    ]),
  );
  return { js: files.js, css: files.css ?? Buffer.alloc(0) };
}

export async function buildBrowserBundle(library, tier, kinds, inputs) {
  const entry = libraryEntry(library, tier, kinds, inputs.axylo);
  const helpers = [
    fixture,
    makeAxisFormatter,
    formatAxis,
    chartJsConfig,
    echartsOptions,
    axyloOptions,
    setupBrowser,
  ];
  const contents = `${entry.imports}
const PALETTE = ${JSON.stringify(PALETTE)}, INK = ${JSON.stringify(INK)}, GRID = ${JSON.stringify(GRID)},
FONT = ${JSON.stringify(FONT)}, MARKS = ${JSON.stringify(MARKS)};
${helpers.map((fn) => fn.toString()).join("\n")}
const axisFormatter = makeAxisFormatter();
setupBrowser(${JSON.stringify(library)}, ${JSON.stringify(tier)}, ${entry.browser});`;
  return bundle(contents, inputs);
}

function librariesFor(spec, tier) {
  return spec.libraries.filter((library) => tier !== "polished" || library !== "uplot");
}

function skipReason(spec, library) {
  if (spec.id === "line-1x1m" && library === "chartjs") {
    return "Unsupported/timeout policy for Chart.js at 1,000,000 points";
  }
  return null;
}

function gzipBytes(bytes) {
  return bytes.length ? gzipSync(bytes, { level: 9 }).length : 0;
}

export async function measureSizes(tiers, inputs, budget) {
  const sizes = [];
  const matrix = [
    { workload: "single-line", kinds: ["line"], libraries: CORE },
    { workload: "single-bar", kinds: ["bar"], libraries: COMMON },
    { workload: "single-donut", kinds: ["donut"], libraries: COMMON },
    { workload: "mixed-dashboard", kinds: ["line", "bar", "area", "donut"], libraries: COMMON },
  ];
  const entries = tiers.flatMap((tier) =>
    matrix.flatMap((row) => librariesFor(row, tier).map((library) => ({ ...row, library, tier }))),
  );
  for (const library of BREADTH) {
    entries.push({ workload: "everything", kinds: [], library, tier: null });
  }
  for (const { workload, kinds, library, tier } of entries) {
    const entry = libraryEntry(library, tier, kinds, inputs.axylo, workload === "everything");
    const row = { workload, tier, library, entry: entry.entry };
    try {
      const start = budget?.start("size");
      const { js, css } = await bundle(`${entry.imports ?? ""}\n${entry.exports}`, inputs);
      const jsGzipBytes = gzipBytes(js),
        cssGzipBytes = gzipBytes(css);
      budget?.record("size", start);
      sizes.push({
        ...row,
        status: "ok",
        jsBytes: js.length,
        cssBytes: css.length,
        minBytes: js.length + css.length,
        jsGzipBytes,
        cssGzipBytes,
        gzipBytes: jsGzipBytes + cssGzipBytes,
      });
    } catch (error) {
      sizes.push({
        ...row,
        status: error instanceof DeadlineError ? "not-run" : "error",
        reason: error.message,
      });
    }
  }
  return sizes;
}

export function summarize(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => {
    const index = p * (sorted.length - 1);
    const lo = Math.floor(index),
      hi = Math.ceil(index);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (index - lo);
  };
  return {
    median: at(0.5),
    p95: at(0.95),
    min: sorted[0],
    max: sorted.at(-1),
    iqr: at(0.75) - at(0.25),
    count: sorted.length,
  };
}

class DeadlineError extends Error {}

function createBudget(rawDeadline) {
  const end = rawDeadline ? Number(rawDeadline) * 1000 - 180_000 : Infinity;
  if (Number.isNaN(end))
    throw new Error("PRISM_DEADLINE_EPOCH must be a Unix timestamp in seconds");
  const latest = new Map();
  return {
    start(key, fallbackMs = 1000) {
      const expected = latest.get(key) ?? fallbackMs;
      if (Date.now() + expected >= end) {
        throw new DeadlineError(
          `Insufficient time before the 180 s reserve for ${key} (last duration or estimate ${Math.ceil(expected)} ms)`,
        );
      }
      return performance.now();
    },
    record(key, start) {
      latest.set(key, performance.now() - start);
    },
    timeout(limit) {
      return Math.min(limit, Math.max(1, end - Date.now()));
    },
  };
}

class SampleTimeout extends Error {}

async function withTimeout(work, ms) {
  let timer;
  try {
    return await Promise.race([
      work(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new SampleTimeout(`Sample exceeded ${ms} ms`)), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8">
<title>Axylo benchmark</title>
<style>
  body { margin: 0; padding: 16px; background: white; }
  main { display: grid; grid-template-columns: 720px; gap: 12px; }
  main.dashboard { grid-template-columns: repeat(4, 340px); }
  .chart { position: relative; width: 720px; height: 360px; min-width: 0; }
  .dashboard .chart { width: 340px; height: 200px; }
  canvas { display: block; }
  [data-tier=polished] {
    font-family: system-ui, sans-serif;
    --axylo-axis: #36475d; --axylo-text: #36475d; --axylo-grid: #e3e9f1; --axylo-background: #fff;
  }
</style>
<link rel="stylesheet" href="chart.css">
<main></main><script type="module" src="chart.js"></script>`;

async function serve(artifacts) {
  const server = createServer((request, response) => {
    const match = /^\/([a-z]+\/[a-z]+)\/(index\.html|chart\.js|chart\.css)$/.exec(
      request.url ?? "",
    );
    const artifact = match && artifacts.get(match[1]);
    if (!artifact) {
      response.writeHead(404).end();
      return;
    }
    const files = {
      "index.html": [PAGE, "text/html"],
      "chart.js": [artifact.js, "text/javascript"],
      "chart.css": [artifact.css, "text/css"],
    };
    const [data, type] = files[match[2]];
    response
      .writeHead(200, {
        "content-type": `${type}; charset=utf-8`,
        "cache-control": "no-store",
      })
      .end(data);
  });
  await new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });
  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    async close() {
      server.closeAllConnections();
      await new Promise((done, reject) =>
        server.close((error) => (error ? reject(error) : done())),
      );
    },
  };
}

async function setupTemp() {
  const state = resolve(
    process.env.TMPDIR ?? process.env.LOUPE_STATE_DIR ?? join(ROOT, ".prism-cache/tmp"),
  );
  const inside = (path) => {
    const tail = relative(ROOT, path);
    return tail && tail !== ".." && !tail.startsWith(`..${sep}`) && !isAbsolute(tail);
  };
  if (!inside(state)) throw new Error(`Benchmark TMPDIR must be inside ${ROOT}: ${state}`);
  await mkdir(state, { recursive: true });
  const physical = await realpath(state);
  if (!inside(physical))
    throw new Error(`Benchmark TMPDIR resolves outside the workspace: ${physical}`);
  process.env.TMPDIR = physical;
}

async function runSample(page, spec) {
  const mount = await page.evaluate(() => window.finalBench.mount());
  let steps = [];
  if (spec.operation === "hover") {
    const coordinates = await page.evaluate(() => window.finalBench.hoverSetup());
    for (const { x, y } of coordinates) {
      await page.evaluate(() => window.finalBench.armHover());
      await page.mouse.move(x, y);
      steps.push(await page.evaluate(() => window.finalBench.takeHover()));
    }
  } else if (spec.operation) {
    steps = await page.evaluate(() => window.finalBench.updateSteps());
  }
  if (steps.length !== spec.steps)
    throw new Error(`Expected ${spec.steps} operations, got ${steps.length}`);
  const domNodes = await page.evaluate(() => window.finalBench.finish());
  const operations = steps.map(({ frameMs }) => frameMs);
  const syncOperations = steps.map(({ syncMs }) => syncMs);
  const primaryMs = spec.operation ? summarize(operations).median : mount.firstFrameMs;
  if (
    ![primaryMs, mount.syncMountMs, mount.firstFrameMs, ...operations, ...syncOperations].every(
      (n) => Number.isFinite(n) && n >= 0,
    )
  ) {
    throw new Error("Invalid browser timing");
  }
  return { ...mount, operations, syncOperations, primaryMs, domNodes };
}

const sampleKey = (spec) => `browser sample ${spec.id}`;

async function runCase(browser, server, spec, row, options, budget) {
  const key = sampleKey(spec);
  budget.start(key);
  const context = await browser.newContext({
    viewport: { width: 1440, height: 1440 },
    deviceScaleFactor: 1,
    colorScheme: "light",
    reducedMotion: "no-preference",
    locale: "en-US",
  });
  const samples = [];
  try {
    const page = await context.newPage();
    const browserErrors = [];
    page.on("pageerror", (error) => browserErrors.push(error.message));
    await page.goto(`${server.origin}/${row.tier}/${row.library}/index.html`, {
      timeout: budget.timeout(20_000),
      waitUntil: "load",
    });
    await withTimeout(
      () => page.evaluate((spec) => window.finalBench.prepareWorkload(spec), spec),
      budget.timeout(20_000),
    );
    for (let i = 0; i < options.runs + options.warmup; i++) {
      const start = budget.start(key);
      const sample = await withTimeout(() => runSample(page, spec), budget.timeout(30_000));
      budget.record(key, start);
      if (browserErrors.length) throw new Error(browserErrors.join(" | "));
      if (i >= options.warmup) samples.push(sample);
    }
    const stat = (name) => summarize(samples.map((sample) => sample[name]));
    return {
      ...row,
      status: "ok",
      samples,
      ...stat("primaryMs"),
      firstFrame: stat("firstFrameMs"),
      syncMount: stat("syncMountMs"),
      ...(spec.operation && {
        syncOperation: summarize(
          samples.map(({ syncOperations }) => summarize(syncOperations).median),
        ),
      }),
      domNodes: stat("domNodes").median,
      domNodeStats: stat("domNodes"),
    };
  } catch (error) {
    const status =
      error instanceof DeadlineError
        ? "not-run"
        : error instanceof SampleTimeout
          ? "timeout"
          : "error";
    return { ...row, status, reason: error.message, samples };
  } finally {
    await context.close();
  }
}

function href() {
  return process.argv[1] && pathToFileURL(resolve(process.argv[1])).href;
}

async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(HELP.trimEnd());
    return;
  }
  if ([DEFAULT_HTML, DEFAULT_MARKDOWN].includes(options.out)) {
    throw new Error("--out must differ from the HTML and Markdown report paths");
  }
  const budget = createBudget(process.env.PRISM_DEADLINE_EPOCH);
  const inputs = await buildInputs();
  const scenarios = SCENARIOS.filter(({ id }) => options.only.includes(id));
  const rows = options.tiers.flatMap((tier, tierIndex) =>
    scenarios.flatMap((spec, i) => {
      const libraries = librariesFor(spec, tier);
      const pivot = (i + tierIndex) % libraries.length;
      return [...libraries.slice(pivot), ...libraries.slice(0, pivot)].map((library) => {
        const reason = skipReason(spec, library);
        return {
          tier,
          library,
          scenario: spec.id,
          chartCount: spec.charts.length,
          metric: spec.operation ?? "mount",
          unit: `ms/${{ hover: "event", zoom: "step", stream: "frame" }[spec.operation] ?? "mount"}`,
          status: reason ? "unsupported" : "pending",
          ...(reason && { reason }),
        };
      });
    }),
  );
  const data = {
    schema: "axylo-final-bench/1",
    startedAt: new Date().toISOString(),
    options,
    versions: inputs.versions,
    axyloDist: relative(ROOT, inputs.dist) || ".",
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    cpu: cpus()[0]?.model,
    chrome: null,
    viewport: { width: 1440, height: 1440, dpr: 1 },
    method: METHOD,
    scenarios,
    rows,
    sizes: [],
    artifacts: [],
    issues: [],
  };
  const assets = new Map();
  let browser;
  let server;
  try {
    console.log("Measuring esbuild + gzip-9 sizes");
    data.sizes = await measureSizes(options.tiers, inputs, budget);
    const byId = new Map(scenarios.map((spec) => [spec.id, spec]));
    for (const tier of options.tiers)
      for (const library of LIBRARIES) {
        const group = rows.filter(
          (row) => row.tier === tier && row.library === library && row.status === "pending",
        );
        if (!group.length) continue;
        const kinds = [...new Set(group.flatMap((row) => byId.get(row.scenario).charts))];
        try {
          const start = budget.start("browser bundle");
          const bundle = await buildBrowserBundle(library, tier, kinds, inputs);
          budget.record("browser bundle", start);
          assets.set(`${tier}/${library}`, bundle);
          const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
          data.artifacts.push({
            tier,
            library,
            kinds,
            jsSha256: sha256(bundle.js),
            cssSha256: sha256(bundle.css),
          });
        } catch (error) {
          const status = error instanceof DeadlineError ? "not-run" : "error";
          for (const row of group) Object.assign(row, { status, reason: error.message });
        }
      }
    if (assets.size && rows.some(({ status }) => status === "pending")) {
      budget.start("Chrome launch", 3000);
      await setupTemp();
      server = await serve(assets);
      browser = await chromium.launch({
        executablePath: options.chrome,
        headless: true,
        timeout: budget.timeout(20_000),
      });
      data.chrome = browser.version();
      if (!/^158\./.test(data.chrome))
        throw new Error(`Expected Chrome 158, launched ${data.chrome}`);
      // The unmodified ECharts default can retain a symbol per point. Run that
      // large workload after the other cases so renderer pressure cannot skew them.
      const order = rows.map((row, i) => ({ row, i }));
      const isDenseDefault = ({ row }) =>
        row.tier === "default" && row.library === "echarts" && row.scenario === "line-1x1m";
      order.sort((a, b) => Number(isDenseDefault(a)) - Number(isDenseDefault(b)));
      for (const [index, { row, i }] of order.entries()) {
        if (row.status !== "pending") continue;
        console.log(`[${index + 1}/${rows.length}] ${row.tier} / ${row.scenario} / ${row.library}`);
        try {
          const result = await runCase(
            browser,
            server,
            byId.get(row.scenario),
            row,
            options,
            budget,
          );
          rows[i] = result;
          console.log(
            result.status === "ok"
              ? `  ${result.median.toFixed(2)} ${result.unit} median · ${result.count} runs`
              : `  ${result.status}: ${result.reason}`,
          );
          if (result.status === "not-run") throw new DeadlineError(result.reason);
        } catch (error) {
          if (error instanceof DeadlineError || !browser.isConnected()) throw error;
          rows[i] = { ...row, status: "error", reason: error.message };
          console.log(`  error: ${error.message}`);
        }
      }
    }
  } catch (error) {
    data.issues.push(error.message);
    for (const row of rows) {
      if (row.status === "pending")
        Object.assign(row, { status: "not-run", reason: error.message });
    }
  } finally {
    const close = await Promise.allSettled([browser?.close(), server?.close()]);
    for (const item of close) if (item.status === "rejected") data.issues.push(String(item.reason));
  }
  data.finishedAt = new Date().toISOString();
  await mkdir(dirname(options.out), { recursive: true });
  await writeFile(options.out, JSON.stringify(data, null, 2) + "\n");
  const files = await generateReports(options.out);
  console.log(`Wrote ${options.out}\nWrote ${files.html}\nWrote ${files.markdown}`);
  const incomplete = [...rows, ...data.sizes].filter(
    ({ status }) => !["ok", "unsupported"].includes(status),
  );
  if (data.issues.length || incomplete.length) {
    console.error(
      `${incomplete.length} incomplete rows${data.issues.length ? `; ${data.issues.join(" | ")}` : ""}`,
    );
    process.exitCode = 1;
  }
}

if (href() === import.meta.url) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
