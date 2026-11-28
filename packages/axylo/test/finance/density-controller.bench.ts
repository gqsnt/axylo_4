// Bundle once against each revision. Run the candidate module with the baseline module path.
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { staticControllerFor } from "../../src/core/controller";
import { openFinanceChart } from "../../src/finance/chart";
import { openHeatmapChart } from "../../src/spatial/heatmap/chart";
import { svgRendererWith } from "../../src/render/svg";
import { baseOptions, fakeDocument, type FakeElement } from "./fixtures";
import { record } from "./host";

type Workload = "finance" | "heatmap-smooth" | "heatmap-blocks";

function fixture(workload: Workload) {
  const n = 50_000;
  if (workload === "finance") {
    const x = Float64Array.from({ length: n }, (_, i) => i);
    const o = x.map((i) => 100 + 20 * Math.sin(i / 41));
    const c = x.map((i) => o[i]! + (i % 3) - 1);
    const h = x.map((i) => Math.max(o[i]!, c[i]!) + 2);
    const l = x.map((i) => Math.min(o[i]!, c[i]!) - 2);
    const v = x.map((i) => 100 + (i % 211));
    return baseOptions({
      x: { field: "x", type: "number" },
      data: { columns: { x, o, h, l, c, v } },
    });
  }
  const x = new Array<string>(n),
    y = new Array<string>(n),
    v = new Float64Array(n);
  for (let r = 0; r < 200; r++)
    for (let c = 0; c < 250; c++) {
      const i = r * 250 + c;
      x[i] = "C" + c;
      y[i] = "R" + r;
      v[i] =
        workload === "heatmap-smooth"
          ? Math.sin(r / 17) * 50 + Math.cos(c / 23) * 50
          : (Math.floor(r / 25) + Math.floor(c / 20)) % 8;
    }
  return { title: "Density", x: "x", y: "y", value: "v", data: { columns: { x, y, v } } };
}

export function sample(workload: Workload) {
  // New columns prevent earlier charts' indexes or string hashes from paying for this create.
  const options = fixture(workload);
  const finance = workload === "finance";
  const host = record({ width: 960, height: finance ? 476.609375 : 434.21875 });
  const doc = fakeDocument();
  let root: FakeElement | undefined;
  const stages = { normalize: 0, view: 0, layout: 0, scene: 0, draw: 0 };
  function timed<A extends unknown[], R>(stage: keyof typeof stages, fn: (...args: A) => R) {
    return (...args: A): R => {
      const t = performance.now();
      const value = fn(...args);
      stages[stage] += performance.now() - t;
      return value;
    };
  }
  const open = finance ? openFinanceChart : openHeatmapChart;
  const start = performance.now();
  const chart = open(options, (composition, input) => {
    const renderer = svgRendererWith(composition.svg, doc);
    root = renderer.element as unknown as FakeElement;
    return staticControllerFor(
      {
        ...composition,
        normalize: timed("normalize", composition.normalize),
        view: timed("view", composition.view),
        layout: { ...composition.layout, compute: timed("layout", composition.layout.compute) },
        scene: timed("scene", composition.scene),
      },
      input,
      {
        ...host.host,
        renderer: { kind: "svg", draw: timed("draw", renderer.draw.bind(renderer)) },
      },
    ).handle;
  });
  const accepted = performance.now();
  const frames = host.frames(1);
  const end = performance.now();
  if (frames !== 1 || !host.committed || !root || chart.diagnostics.length) {
    throw Error("Expected a clean committed first frame: " + JSON.stringify(chart.diagnostics));
  }
  const nodes = root.all();
  const paths = nodes.filter((n) => n.tagName === "path").map((n) => n.getAttribute("d") ?? "");
  if (!paths.length || !paths.some((d) => d.length)) throw Error("Missing SVG paths");
  const geometry = {
    nodes: nodes.length,
    paths: paths.length,
    bytes: paths.reduce((n, d) => n + Buffer.byteLength(d), 0),
    sha256: createHash("sha256").update(JSON.stringify(paths)).digest("hex"),
  };
  chart.destroy();
  return {
    times: { sync: accepted - start, frame: end - accepted, total: end - start, ...stages },
    geometry,
  };
}

function median(values: number[]) {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
}

async function compare(baseline: string) {
  const before: typeof sample = (await import(pathToFileURL(resolve(baseline)).href)).sample;
  for (const workload of ["finance", "heatmap-smooth", "heatmap-blocks"] as const) {
    const pairs: [ReturnType<typeof sample>, ReturnType<typeof sample>][] = [];
    for (let i = -20; i < 60; i++) {
      let base, candidate;
      if (i % 2 === 0) {
        base = before(workload);
        candidate = sample(workload);
      } else {
        candidate = sample(workload);
        base = before(workload);
      }
      if (JSON.stringify(base.geometry) !== JSON.stringify(candidate.geometry))
        throw Error("Geometry changed for " + workload);
      if (i >= 0) pairs.push([base, candidate]);
    }
    console.log(workload, JSON.stringify(pairs[0]![1].geometry));
    console.log("ms        baseline candidate pairedSaving pairedSaving%");
    for (const key of [
      "sync",
      "normalize",
      "view",
      "frame",
      "layout",
      "scene",
      "draw",
      "total",
    ] as const) {
      const base = median(pairs.map(([b]) => b.times[key]));
      const candidate = median(pairs.map(([, c]) => c.times[key]));
      const saving = median(pairs.map(([b, c]) => b.times[key] - c.times[key]));
      const pct = median(pairs.map(([b, c]) => 100 * (1 - c.times[key] / b.times[key])));
      console.log(
        key.padEnd(9),
        base.toFixed(3),
        candidate.toFixed(3),
        saving.toFixed(3),
        pct.toFixed(1),
      );
      if (
        (key === "sync" && candidate > (workload === "finance" ? 10 : 6.5)) ||
        (key === "total" && candidate > (workload === "finance" ? 24 : 22)) ||
        ((key === "total" || key === "sync") && (pct < 35 || candidate > 0.65 * base))
      )
        process.exitCode = 1;
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2]) throw Error("Pass the baseline bundle path");
  await compare(process.argv[2]);
}
