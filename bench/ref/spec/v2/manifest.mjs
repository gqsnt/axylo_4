import { readFileSync } from "node:fs";
import { canonicalHash, sha256 } from "../../schema/canonical.mjs";

export const tiers = ["raw", "default", "polished"];
const gpu = ["--use-gl=angle", "--use-angle=gl"];
export const profiles = Object.fromEntries(
  [
    ["desktop-gpu", 1, 1, gpu, "NVIDIA ANGLE OpenGL"],
    ["retina-gpu", 2, 1, gpu, "NVIDIA ANGLE OpenGL, DPR 2"],
    ["cpu-throttled", 1, 4, gpu, "4x main-thread throttled"],
    [
      "software-cpu",
      1,
      1,
      ["--disable-gpu", "--disable-gpu-rasterization", "--disable-accelerated-2d-canvas", "--disable-gpu-compositing", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
      "software raster and compositing, SwiftShader WebGL",
    ],
  ].map(([id, dpr, cpuRate, args, label]) => [
    id,
    { dpr, cpuRate, args, label, viewport: { width: 1440, height: 1440 } },
  ]),
);

export const arms = {
  raw: ["uplot", "chartjs", "echarts-canvas", "echarts-svg", "axylo", "null"],
  default: ["uplot", "chartjs", "echarts-canvas", "axylo"],
  polished: ["chartjs", "echarts-canvas", "echarts-svg", "axylo"],
};
const singles = [
  ["line-3x120", "line", 120, 3],
  ["line-1x100k", "line", 100000, 1],
  ["line-1x1m", "line", 1000000, 1],
  ["area-3x120", "area", 120, 3],
  ["bar-3x24", "bar", 24, 3],
  ["donut-1x8", "donut", 8, 1],
  ["pie-1x8", "pie", 8, 1],
  ["scatter-1x10k", "scatter", 10000, 1],
  ["bubble-1x1k", "bubble", 1000, 1],
  ["candlestick-200", "candlestick", 200, 1],
  ["heatmap-24x7", "heatmap", 168, 1],
  ["radar-3x6", "radar", 6, 3],
  ["treemap-40", "treemap", 40, 1],
  ["sunburst-40", "sunburst", 40, 1],
  ["tree-40", "tree", 40, 1],
  ["sankey-20", "sankey", 20, 1],
  ["gauge-1", "gauge", 1, 1],
  ["funnel-6", "funnel", 6, 1],
  ["graph-40", "graph", 40, 1],
  ["parallel-1000", "parallel", 1000, 1],
];
const mixed = [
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
const lines = Array(24).fill("line");
const niche = [
  "candlestick",
  "heatmap",
  "radar",
  "treemap",
  "sunburst",
  "sankey",
  "gauge",
  "funnel",
];
const shared = ["line", "area", "bar", "donut", "pie", "scatter", "bubble", "radar"];
function make(id, category, charts, extra = {}) {
  return {
    id,
    category,
    family: category === "memory" ? "memory" : "speed",
    charts,
    steps: 0,
    ...extra,
  };
}
export const workloads = [
  ...singles.map(([id, kind, points, series]) => make(id, "single", [kind], { points, series })),
  make("multi-24x-line", "multi", lines),
  make("multi-12x-mixed", "multi", mixed),
  make("multi-8x-niche", "multi", niche),
  ...[
    ["hover-1x100k", "hover", 100000, 1, 200],
    ["hover-3x120-multi", "hover", 120, 3, 200],
    ["zoom-1x100k", "zoom", 100000, 1, 60],
    ["stream-w600", "stream", 600, 1, 300],
  ].map(([id, operation, points, series, steps]) =>
    make(id, "interactive", ["line"], { operation, points, series, steps }),
  ),
  make("resize-12x-mixed", "interactive", mixed, { operation: "resize", steps: 120 }),
  make("memory-24x-line", "memory", lines),
  make("leak-100x-line-3x120", "memory", ["line"], { operation: "leak" }),
];

export const units = {
  mainThreadCpuMs: "ms",
  jsMs: "ms",
  styleLayoutMs: "ms",
  paintCompositeMs: "ms",
  offMainCpuMs: "ms",
  criticalPathMs: "ms",
  wallFirstVisibleMs: "ms",
  wallSettledMs: "ms",
  syncMountMs: "ms",
  coldSyncMountMs: "ms",
  domNodes: "nodes",
  tracedOverheadRatio: "ratio",
  opWallMs: "ms",
  droppedFramePct: "%",
  jsHeapRetainedBytes: "bytes",
  backingStorageBytes: "bytes",
  eventListeners: "listeners",
  canvasBackingBytes: "bytes",
  rendererPssBytes: "bytes",
  gpuPssBytes: "bytes",
  leakSlopeBytesPerCycle: "bytes/cycle",
  leakDeltaBytes: "bytes",
  domNodeDelta: "nodes",
  nullControlSlopeBytesPerCycle: "bytes/cycle",
};
export function metricIds(w) {
  if (w.operation === "leak")
    return [
      "leakSlopeBytesPerCycle",
      "leakDeltaBytes",
      "domNodeDelta",
      "nullControlSlopeBytesPerCycle",
    ];
  if (w.family === "memory")
    return [
      "jsHeapRetainedBytes",
      "backingStorageBytes",
      "domNodes",
      "eventListeners",
      "canvasBackingBytes",
      "rendererPssBytes",
      "gpuPssBytes",
    ];
  if (w.category === "interactive")
    return [
      "mainThreadCpuMs",
      "offMainCpuMs",
      "opWallMs",
      "droppedFramePct",
      "criticalPathMs",
      "tracedOverheadRatio",
    ];
  return [
    "mainThreadCpuMs",
    "jsMs",
    "styleLayoutMs",
    "paintCompositeMs",
    "offMainCpuMs",
    "criticalPathMs",
    "wallFirstVisibleMs",
    "wallSettledMs",
    "syncMountMs",
    "coldSyncMountMs",
    "domNodes",
    "tracedOverheadRatio",
  ];
}
export function supported(w, arm) {
  if (arm === "uplot") return w.charts.every((k) => k === "line");
  if (arm === "chartjs") return w.charts.every((k) => shared.includes(k));
  if (arm === "echarts-svg")
    return (
      w.family === "speed" &&
      (w.category !== "single" ||
        ["line", "area", "bar", "donut", "scatter", "tree"].includes(w.charts[0]))
    );
  return true;
}
export const protocol = {
  seed: 20261201,
  warmup: 2,
  runs: 7,
  traceRuns: 3,
  deadlineMs: 30000,
  leakWarmup: 10,
  leakCycles: 100,
  checkpoints: [0, 10, 25, 50, 75, 100],
  profileChromeMajor: 158,
  singleSize: [720, 360],
  gridSize: [1400, 1200],
  wall: "rAF checkpoint after render witness and completion, two quiet frame opportunities; not presentation",
  trace:
    "exclusive thread-clock CPU, renderer main and off-main reported separately; linked presentation only",
  memory: "mounted minus fixture-only, two GCs at each checkpoint; process PSS in bytes",
  stats: "linear quantiles; bootstrap median by repetition; individual operations pooled",
  ranking:
    "default dense and settled non-ranking; compare compatible cohorts and paired ratio CIs only",
};
const inputs = [
  "bench/ref/spec/v2/manifest.mjs",
  "bench/ref/spec/v2/fixtures.mjs",
  "bench/ref/run.mjs",
  "bench/ref/progression.mjs",
  ...["axylo", "axylo-compat", "chartjs", "echarts", "uplot", "null", "shared"].map(
    (n) => "bench/ref/adapters/" + n + ".mjs",
  ),
  ...["browser", "bundles", "server", "worktree", "driver"].map(
    (n) => "bench/ref/runtime/" + n + ".mjs",
  ),
  ...["wall", "trace", "visual", "memory", "v8", "stats"].map(
    (n) => "bench/ref/measure/" + n + ".mjs",
  ),
  "bench/ref/schema/canonical.mjs",
  "bench/package-lock.json",
  "package-lock.json",
].sort();
function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}
export const manifest = freeze({
  specVersion: 2,
  tiers,
  arms,
  profiles,
  workloads,
  units,
  matrix: workloads.map((w) => ({
    caseId: w.id,
    metrics: metricIds(w),
    support: Object.fromEntries(tiers.map((t) => [t, arms[t].filter((a) => supported(w, a))])),
  })),
  content: {
    raw: {
      axisPolicy: "retain numeric axes on line charts",
      legend: "disabled on line charts",
      animation: "disabled",
      lineDecimation: {
        chartjs: "min-max",
        echarts: "lttb on dense lines",
        uplot: "native pixel paths",
        axylo: "revision driver",
      },
    },
    default: { chrome: "public defaults", entrance: "public defaults", denseRanking: false },
    polished: {
      palette: [
        "#3269c8",
        "#0c8875",
        "#be542d",
        "#8b53bb",
        "#a87812",
        "#2c8ca4",
        "#bf4a79",
        "#596a80",
      ],
      lineLegend: "visible",
      lineReadout: "nearest x",
      font: "system-ui",
    },
  },
  protocol,
  inputs: inputs.map((path) => ({
    path,
    sha256: sha256(readFileSync(new URL("../../../../" + path, import.meta.url))),
  })),
});
export const specHash = canonicalHash("spec", manifest);
