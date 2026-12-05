import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { build, version } from "esbuild";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { requirements } from "../adapters/axylo-compat.mjs";
import { sha256 } from "../schema/canonical.mjs";
import { workloads, manifest as spec } from "../spec/v3/manifest.mjs";
import { root } from "./worktree.mjs";

const bench = join(root, "bench");
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
export async function packageVersions() {
  const versions = {};
  for (const [dir, expected] of [
    [bench, { uplot: "1.6.32", "chart.js": "4.6.1", echarts: "6.1.0", zrender: "6.1.0" }],
    [root, { esbuild: "0.28.2", "playwright-core": "1.65.1", typescript: "7.0.2" }],
  ]) {
    const lock = await json(join(dir, "package-lock.json"));
    for (const [name, pin] of Object.entries(expected)) {
      const actual = (await json(join(dir, "node_modules", name, "package.json"))).version;
      if (actual !== pin || actual !== lock.packages["node_modules/" + name]?.version)
        throw new Error("Package lock/install mismatch: " + name + " " + actual);
      versions[name] = actual;
    }
  }
  if (version !== versions.esbuild) throw new Error("Inconsistent esbuild API version");
  return versions;
}
const chartjs = {
  line: ["LineController", "PointElement", "LineElement", "LinearScale"],
  area: ["LineController", "PointElement", "LineElement", "LinearScale", "Filler"],
  bar: ["BarController", "BarElement", "LinearScale", "CategoryScale"],
  scatter: ["ScatterController", "PointElement", "LinearScale"],
  donut: ["DoughnutController", "ArcElement"],
  pie: ["PieController", "ArcElement"],
  bubble: ["BubbleController", "PointElement", "LinearScale"],
  radar: ["RadarController", "RadialLinearScale", "PointElement", "LineElement", "Filler"],
};
// Hyphenated kinds export a camelCase binding; re-export under the kind so adapters index by kind.
const named = (k) =>
  k.includes("-") ? k.replace(/-(\w)/g, (_, c) => c.toUpperCase()) + " as " + JSON.stringify(k) : k;
export const bundleGroup = (w) => [...new Set(w.charts)].sort().join("+");
const mixedKinds = workloads.find((w) => w.id === "multi-12x-mixed").charts;
const specialtyKinds = workloads.find((w) => w.id === "multi-8x-niche").charts;
const recipe = (arm, config, group, charts = ["line"]) => ({ arm, config, group, charts });
export const consumerRecipes = [
  recipe("axylo", "default", "line"),
  recipe("axylo", "lean", "line"),
  recipe("axylo", "crafted", "line+interactive+legend"),
  recipe("axylo", "crafted", "line+interactive+legend+stream+zoom"),
  recipe("axylo", "lean", "12-mixed", mixedKinds),
  recipe("axylo", "lean", "8-specialty", specialtyKinds),
  recipe("axylo", "default", "package-wide", ["package-wide"]),
  recipe("uplot", "default", "line"),
  recipe("chartjs", "default", "auto"),
  recipe("chartjs", "crafted", "line"),
  recipe("chartjs", "crafted", "12-mixed", mixedKinds),
  recipe("echarts", "default", "package-wide", ["package-wide"]),
  recipe("echarts", "crafted", "line"),
  recipe("echarts", "crafted", "12-mixed", mixedKinds),
  recipe("echarts", "crafted", "8-specialty", specialtyKinds),
];

function consumerEntry(r, manifest) {
  const kinds = [...new Set(r.charts)].sort();
  if (r.arm !== "axylo" || r.group === "package-wide")
    return productEntry(r.config, r.arm, kinds, manifest);
  const exports = kinds.map(
    (k) =>
      "export {" +
      named(k) +
      '} from "' +
      (r.config === "default" ? "axylo" : "axylo/charts/" + k) +
      '";',
  );
  if (r.config === "crafted")
    exports.push(
      'export {interactive} from "axylo/features/interactive";',
      'export {legend} from "axylo/features/chrome";',
    );
  const streamAndZoom = r.group.endsWith("+stream+zoom");
  if (streamAndZoom)
    exports.push(
      'export {stream} from "axylo/features/stream";',
      'export {zoom} from "axylo/features/zoom";',
    );
  const stylesheet =
    r.config === "lean" && !streamAndZoom && manifest.exports["./base.css"]
      ? "axylo/base.css"
      : "axylo/style.css";
  return [`import "${stylesheet}";`, ...exports].join("\n");
}

function productEntry(config, arm, kinds, manifest) {
  if (kinds[0] === "package-wide") {
    if (arm === "axylo")
      return [
        'import "axylo/style.css";',
        ...Object.keys(manifest.exports)
          .filter((k) => !k.endsWith(".css"))
          .sort()
          .map(
            (k, i) =>
              "export * as api" +
              i +
              " from " +
              JSON.stringify(k === "." ? "axylo" : "axylo" + k.slice(1)) +
              ";",
          ),
      ].join("\n");
    if (arm === "chartjs") return 'export * from "chart.js/auto";';
    if (arm === "echarts") return 'export * from "echarts";';
  }
  if (arm === "null" || arm === "svg-floor") return "export {};";
  if (arm === "uplot")
    return 'import "uplot/dist/uPlot.min.css";export {default as UPlot} from "uplot";';
  if (arm === "chartjs") {
    if (config === "default") return 'export {default as Chart} from "chart.js/auto"';
    const names = [
      ...new Set([
        ...kinds.flatMap((k) => chartjs[k]),
        ...(config === "crafted" ? ["Legend", "Tooltip"] : []),
      ]),
    ].join(",");
    return (
      "import {Chart," + names + '} from "chart.js";Chart.register(' + names + ");export {Chart}"
    );
  }
  if (arm === "echarts") {
    if (config === "default") return 'export {init} from "echarts"';
    const names = [
      ...new Set(
        kinds.map(
          (k) =>
            ({ area: "Line", donut: "Pie", bubble: "Scatter" }[k] ??
              k[0].toUpperCase() + k.slice(1)) + "Chart",
        ),
      ),
    ];
    const components = [];
    if (
      kinds.some((k) =>
        ["line", "area", "bar", "candlestick", "heatmap", "scatter", "bubble"].includes(k),
      )
    )
      components.push("GridComponent");
    if (kinds.includes("heatmap")) components.push("VisualMapContinuousComponent");
    if (config === "crafted") components.push("LegendComponent", "TooltipComponent");
    const renderer = "CanvasRenderer";
    return [
      'import {init,use} from "echarts/core";',
      "import {" + names + '} from "echarts/charts";',
      components.length ? "import {" + components + '} from "echarts/components";' : "",
      "import {" + renderer + '} from "echarts/renderers";',
      "use([" + [...names, ...components, renderer] + "]);export {init}",
    ].join("\n");
  }
  const availability = requirements(manifest, config, kinds);
  if (availability.status !== "ok")
    throw Object.assign(new Error(availability.reason), { status: availability.status });
  return [
    'import "axylo/style.css";',
    config === "default"
      ? "export {" + kinds.map(named) + '} from "axylo";'
      : kinds.map((k) => "export {" + named(k) + '} from "axylo/charts/' + k + '";').join("\n"),
    config === "crafted" || config.startsWith("match-") || config === "polished"
      ? 'export {interactive} from "axylo/features/interactive";export {legend} from "axylo/features/chrome";'
      : "",
  ].join("\n");
}
export function sizeOf(js, css) {
  const compressed = (b) =>
    b.length
      ? [
          gzipSync(b, { level: 9 }).length,
          brotliCompressSync(b, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
        ]
      : [0, 0];
  const [jsGzipBytes, jsBrotliBytes] = compressed(js),
    [cssGzipBytes, cssBrotliBytes] = compressed(css);
  return {
    jsMinBytes: js.length,
    cssMinBytes: css.length,
    jsGzipBytes,
    jsBrotliBytes,
    cssGzipBytes,
    cssBrotliBytes,
    totalGzipBytes: jsGzipBytes + cssGzipBytes,
    totalBrotliBytes: jsBrotliBytes + cssBrotliBytes,
  };
}
export function bundler({ pkgDir, manifest }) {
  const cache = new Map();
  async function compile(entry, scope, config, arm, group) {
    const plugin = {
      name: "revision-exports",
      setup(b) {
        b.onResolve({ filter: /^axylo(?:\/|$)/ }, ({ path }) => {
          const target = manifest.exports[path === "axylo" ? "." : "." + path.slice(5)];
          const p = typeof target === "string" ? target : target?.default;
          if (!p?.startsWith("./dist/")) throw new Error("Invalid production export " + path);
          return { path: resolve(pkgDir, p) };
        });
      },
    };
    const result = await build({
      absWorkingDir: bench,
      stdin: { contents: entry, resolveDir: bench, sourcefile: "product.mjs" },
      bundle: true,
      minify: true,
      write: false,
      platform: "browser",
      format: "esm",
      target: "es2022",
      conditions: ["production"],
      define: { "process.env.NODE_ENV": '"production"' },
      plugins: [plugin],
      outfile: "product.js",
      logLevel: "silent",
    }).catch((error) => {
      if (arm === "axylo" && error.errors?.every((e) => e.text.startsWith("No matching export")))
        error.status = "not-in-rev";
      throw error;
    });
    const output = (ext) =>
      Buffer.from(result.outputFiles.find((f) => f.path.endsWith(ext))?.contents ?? []);
    const js = output(".js"),
      css = output(".css");
    const jsHash = sha256(js),
      cssHash = sha256(css);
    return {
      entry,
      js,
      css,
      jsHash,
      cssHash,
      artifactHash: sha256(jsHash + "/" + cssHash),
      group,
      scope,
      config,
      arm,
    };
  }
  function harness(config, arm, w) {
    const group = bundleGroup(w);
    const key = [config, arm, group].join("/");
    if (!cache.has(key)) {
      const entry =
        productEntry(config, arm, group.split("+"), manifest) +
        '\nexport {prepare} from "./ref/adapters/' +
        arm +
        '.mjs";';
      cache.set(key, compile(entry, "harness", config, arm, group));
    }
    return cache.get(key);
  }
  harness.consumer = (r) =>
    compile(consumerEntry(r, manifest), "consumer", r.config, r.arm, r.group);
  return harness;
}

export function sizeRow(b, observation = {}) {
  const { group, scope, arm, config, artifactHash } = b;
  return {
    group,
    scope,
    arm,
    config,
    artifactHash,
    recipes: [{ arm, config, bundleGroup: group }],
    jsSha256: b.jsHash,
    cssSha256: b.cssHash,
    entry: b.entry,
    ...sizeOf(b.js, b.css),
    v8CompileMs: null,
    v8EvaluateMs: null,
    v8Clock: null,
    v8Profile: null,
    ...observation,
    v8ClockSource: observation.v8Clock ?? "unavailable",
  };
}

// A standalone size pass can run against the same revision as a timing receipt.
// The profile and V8 clock come from the actual cold import for each byte hash.
export async function* sizeArtifacts(revision) {
  const compile = bundler(revision);
  for (const recipe of consumerRecipes) yield await compile.consumer(recipe);
  const seen = new Set();
  for (const w of workloads) {
    const { support } = spec.matrix.find((r) => r.caseId === w.id);
    for (const arm of support) {
      for (const config of spec.recipes[arm]) {
        if (config.startsWith("match-") && !support.includes(config.slice(6))) continue;
        const key = [arm, config, bundleGroup(w)].join("/");
        if (seen.has(key)) continue;
        seen.add(key);
        yield await compile(config, arm, w);
      }
    }
  }
}

async function emitSizes() {
  const { startServer } = await import("./server.mjs");
  const { launchProfile } = await import("./browser.mjs");
  const { measureV8 } = await import("../measure/v8.mjs");
  const pkgDir = join(root, "packages/axylo");
  const revision = { pkgDir, manifest: await json(join(pkgDir, "package.json")) };
  const rows = new Map(),
    profile = "desktop-gpu";
  const versions = await packageVersions();
  const server = await startServer();
  try {
    const runtime = await launchProfile(profile);
    try {
      for await (const b of sizeArtifacts(revision)) {
        const previous = rows.get(b.artifactHash);
        if (previous) {
          if (previous.scope !== b.scope) throw new Error("Ambiguous artifact scope");
          previous.recipes.push({ arm: b.arm, config: b.config, bundleGroup: b.group });
          continue;
        }
        const { js } = server.register(b);
        const metrics = await measureV8(runtime.browser, profile, server.url, js);
        rows.set(b.artifactHash, sizeRow(b, { ...metrics, v8Profile: profile }));
      }
      console.log(
        JSON.stringify({ profile: runtime.record, versions, sizes: [...rows.values()] }, null, 2),
      );
    } finally {
      await runtime.close();
    }
  } finally {
    await server.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await emitSizes();
