import { readFileSync } from "node:fs";
import { canonicalHash, sha256 } from "../../schema/canonical.mjs";

import { CRAFTED_DESIGN, MOTION_POLICY, lenses } from "./design.mjs";
export { lenses };
const gpu = ["--use-gl=angle", "--use-angle=gl"];
export const profiles = Object.fromEntries(
  [
    ["desktop-gpu", 1, 1, gpu, "NVIDIA ANGLE OpenGL"],
    ["laptop-gpu", 1.5, 1, gpu, "NVIDIA ANGLE OpenGL, DPR 1.5"],
    ["retina-gpu", 2, 1, gpu, "NVIDIA ANGLE OpenGL, DPR 2"],
    ["cpu-throttled", 1, 4, gpu, "4x main-thread throttled"],
    [
      "software-cpu",
      1,
      1,
      [
        "--disable-gpu",
        "--disable-gpu-rasterization",
        "--disable-accelerated-2d-canvas",
        "--disable-gpu-compositing",
        "--use-angle=swiftshader",
        "--enable-unsafe-swiftshader",
      ],
      "software raster and compositing, SwiftShader WebGL",
    ],
  ].map(([id, dpr, cpuRate, args, label]) => [
    id,
    { dpr, cpuRate, args, label, viewport: { width: 1440, height: 1440 } },
  ]),
);

export const arms = ["axylo", "uplot", "chartjs", "echarts", "null"];
// Reference arms are opt-in (--arms or a preset) so default peer tables are unchanged.
export const referenceArms = ["svg-floor"];
export const presetArms = { floor: ["axylo", "svg-floor"] };
export const floorKinds = [
  "line",
  "area",
  "bar",
  "scatter",
  "donut",
  "pie",
  "heatmap",
  "candlestick",
  "treemap",
  "sankey",
  "graph",
  "parallel",
];
export const recipes = Object.fromEntries(
  [...arms, ...referenceArms].map((arm) => [
    arm,
    [
      ...new Set(
        Object.values(lenses)
          .map((lens) => lens.recipes[arm])
          .filter(Boolean),
      ),
    ],
  ]),
);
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
    group:
      category === "multi"
        ? "dashboards"
        : category !== "single"
          ? category
          : ["line", "area", "bar", "scatter", "bubble"].includes(charts[0])
            ? "core-cartesian"
            : ["donut", "pie", "radar", "gauge", "funnel"].includes(charts[0])
              ? "polar"
              : "specialty",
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

export const stressWorkloads = [
  make("zoom-5x50k", "interactive", ["line"], {
    operation: "zoom",
    points: 50000,
    series: 5,
    steps: 60,
  }),
  make("zoom-1x100k-gaps", "interactive", ["line"], {
    operation: "zoom",
    points: 100000,
    series: 1,
    steps: 60,
    gapEvery: 10,
    gapOffset: 7,
  }),
];
export const catalogExtKinds = [
  "calendar",
  "bullet",
  "slope",
  "lollipop",
  "waterfall",
  "histogram",
  "chord",
  "polar-bar",
  "dumbbell",
];
// Kept out of `workloads` so the historical `full` preset is byte-for-byte unchanged.
export const catalogExtWorkloads = catalogExtKinds.map((kind) =>
  make(kind + "-ext", "single", [kind], { group: "catalog-ext" }),
);
const catalog = [...workloads, ...stressWorkloads, ...catalogExtWorkloads];
export const presets = {
  stress: stressWorkloads.map((w) => w.id),
  pilot: ["line-3x120", "hover-3x120-multi", "donut-1x8", "memory-24x-line"],
  core: [
    "line-3x120",
    "line-1x100k",
    "line-1x1m",
    "bar-3x24",
    "donut-1x8",
    "scatter-1x10k",
    "bubble-1x1k",
    "multi-12x-mixed",
    "hover-3x120-multi",
    "zoom-1x100k",
    "stream-w600",
    "memory-24x-line",
  ],
  full: workloads.map((w) => w.id),
  probe: ["line-3x120", "line-1x1m", "hover-3x120-multi", "zoom-1x100k", "stream-w600"],
  floor: [
    "line-3x120",
    "line-1x100k",
    "area-3x120",
    "bar-3x24",
    "scatter-1x10k",
    "donut-1x8",
    "pie-1x8",
    "heatmap-24x7",
    "candlestick-200",
    "treemap-40",
    "sankey-20",
    "graph-40",
    "parallel-1000",
  ],
  "catalog-ext": catalogExtWorkloads.map((w) => w.id),
};
export const units = {
  otherMainMs: "ms",
  firstDataCpuMs: "ms",
  totalCpuMs: "ms",
  hoverActivePct: "%",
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
      "jsMs",
      "styleLayoutMs",
      "paintCompositeMs",
      "otherMainMs",
      "totalCpuMs",
      ...(w.operation === "hover" ? ["hoverActivePct"] : []),
      "offMainCpuMs",
      "opWallMs",
      "droppedFramePct",
      "criticalPathMs",
      "tracedOverheadRatio",
    ];
  return [
    "mainThreadCpuMs",
    "firstDataCpuMs",
    "totalCpuMs",
    "otherMainMs",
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
  if (arm === "svg-floor") return w.charts.every((k) => floorKinds.includes(k));
  if (w.group === "catalog-ext") return ["axylo", "null"].includes(arm);
  return ["axylo", "echarts", "null"].includes(arm);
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
  motionPolicy: MOTION_POLICY,
  ranking: "median of matched block cost ratios (Axylo / peer)",
};
const inputs = [
  "bench/ref/spec/v3/manifest.mjs",
  "bench/ref/spec/v3/fixtures.mjs",
  "bench/ref/run.mjs",
  "bench/ref/spec/v3/design.mjs",
  "bench/ref/adapters/crafted.css",
  ...[
    "axylo",
    "axylo-compat",
    "axylo-features",
    "chartjs",
    "echarts",
    "uplot",
    "null",
    "shared",
    "svg-floor",
  ].map((n) => "bench/ref/adapters/" + n + ".mjs"),
  ...["browser", "bundles", "server", "worktree", "driver", "schedule"].map(
    (n) => "bench/ref/runtime/" + n + ".mjs",
  ),
  ...["wall", "trace", "visual", "gallery", "memory", "v8", "stats"].map(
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
  specVersion: 3,
  motionPolicy: MOTION_POLICY,
  lenses,
  recipes,
  arms,
  referenceArms,
  presets,
  // Canonical v3 receipts encode integers only. Keep the fractional calibration exact.
  profiles: Object.fromEntries(
    Object.entries(profiles).map(([name, p]) => [
      name,
      Number.isInteger(p.dpr) ? p : { ...p, dpr: String(p.dpr) },
    ]),
  ),
  workloads: catalog,
  units,
  craftedDesign: CRAFTED_DESIGN,
  matrix: catalog.map((w) => ({
    caseId: w.id,
    metrics: metricIds(w),
    support: [...arms, ...referenceArms].filter((a) => supported(w, a)),
  })),
  protocol,
  inputs: inputs.map((path) => ({
    path,
    sha256: sha256(readFileSync(new URL("../../../../" + path, import.meta.url))),
  })),
});
export const specHash = canonicalHash("spec", manifest);
