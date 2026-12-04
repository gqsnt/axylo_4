import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build, version } from "esbuild";
import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { requirements } from "../adapters/axylo-compat.mjs";
import { sha256 } from "../schema/canonical.mjs";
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
export const bundleGroup = (w) => [...new Set(w.charts)].sort().join("+");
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
  if (arm === "null") return "export {};";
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
      ? "export {" + kinds + '} from "axylo";'
      : kinds.map((k) => "export {" + k + '} from "axylo/charts/' + k + '";').join("\n"),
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
  async function compile(config, arm, group) {
    const product = productEntry(config, arm, group.split("+"), manifest);
    // The exact module loaded by the driver must include adapter code and its transitive CSS.
    const entry = product + '\nexport {prepare} from "./ref/adapters/' + arm + '.mjs";';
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
    return { entry, js, css, jsHash, cssHash, artifactHash: sha256(jsHash + "/" + cssHash), group };
  }
  return (config, arm, w) => {
    const group = bundleGroup(w),
      key = [config, arm, group].join("/");
    if (!cache.has(key)) cache.set(key, compile(config, arm, group));
    return cache.get(key);
  };
}
