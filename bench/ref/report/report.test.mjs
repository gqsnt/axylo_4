import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { Script } from "node:vm";
import { generateSingleReport } from "./single.mjs";
import { generateProgressionReport } from "./progression.mjs";
import { sparkline } from "./shared.mjs";

const hostileText = 'review </script> <draft> & "quotes" | [link](example)';
function measurement(n, unit = "ms") {
  return {
    unit,
    status: "ok",
    samples: [n, n, n],
    summary: { n: 3, min: n, median: n, p95: n, p99: n, max: n, iqr: 0, ci95: [n, n] },
  };
}
function row(caseId, arm, cpu, category = "single", tier = "raw") {
  return {
    key: {
      family: category === "memory" ? "memory" : "speed",
      caseId,
      category,
      profile: "desktop-gpu",
      tier,
      arm,
    },
    status: "ok",
    reason: null,
    metrics: {
      mainThreadCpuMs: measurement(cpu),
      offMainCpuMs: measurement(cpu / 2),
      jsMs: measurement(cpu / 2),
      styleLayoutMs: measurement(cpu / 4),
      paintCompositeMs: measurement(cpu / 4),
      wallSettledMs: measurement(cpu + 1),
    },
    visualCheck: { status: "ok", nonBgPixels: 6 },
  };
}
function run(revision) {
  const commits = ["aaaaaaa0", "bbbbbbb0", "ccccccc0"];
  const cpu = [100, 60, 36][revision];
  const missingChart = row("new-chart", "axylo", 4);
  if (!revision)
    Object.assign(missingChart, {
      status: "not-in-rev",
      reason: "introduced later",
      metrics: {},
      visualCheck: { status: "skipped" },
    });
  const mem = {
    ...row("leak-100", "axylo", 0, "memory"),
    metrics: {
      rendererPssBytes: measurement(2048, "bytes"),
      gpuPssBytes: { unit: "bytes", status: "unavailable", samples: [], summary: null },
      domNodes: measurement(0, "nodes"),
      leakSlopeBytesPerCycle: measurement(-4, "bytes/cycle"),
      nullControlSlopeBytesPerCycle: measurement(-1, "bytes/cycle"),
    },
  };
  const replay = {
    ...row("hover", "axylo", 8, "interactive"),
    metrics: {
      opWallMs: {
        unit: "ms",
        status: "ok",
        samples: [0, 50, 100],
        summary: { n: 3, min: 0, median: 50, p95: 95, p99: 99, max: 100, iqr: 50, ci95: [0, 100] },
      },
      droppedFramePct: measurement(2, "%"),
    },
  };
  const cases = [
    row("line", "axylo", cpu),
    row("line", "chartjs", cpu / 2),
    row("line", "echarts-canvas", cpu * 2),
    row("line", "echarts-svg", cpu * 3),
    row("line", "uplot", cpu * 4),
    row("grid", "axylo", 16, "multi"),
    row("grid", "uplot", 16, "multi"),
    missingChart,
    mem,
    replay,
    { ...row("line", "axylo", 1, "single", "default"), nonRanking: true },
    row("line", "uplot", 900, "single", "default"),
    row("line", "axylo", 20, "single", "polished"),
    row("line", "chartjs", 40, "single", "polished"),
    { ...row("flagged", "axylo", 1), nonRanking: true },
    row("flagged", "uplot", 500),
    { ...row("line", "axylo", 2), key: { ...row("line", "axylo", 2).key, profile: "retina-gpu" } },
  ];
  if (revision) cases.push(row("new-selection", "axylo", 2));
  const size = (arm, totalGzipBytes) => ({
    workload: "line",
    tier: "raw",
    arm,
    jsMinBytes: totalGzipBytes * 2,
    jsGzipBytes: totalGzipBytes,
    jsBrotliBytes: totalGzipBytes / 2,
    cssGzipBytes: 0,
    cssBrotliBytes: 0,
    totalGzipBytes,
    totalBrotliBytes: totalGzipBytes / 2,
    v8CompileMs: arm === "axylo" ? 1 : 2,
    v8EvaluateMs: null,
  });
  const date = "2026-01-0" + (revision + 1) + "T00:00:00Z";
  return {
    schema: "axylo-ref/run",
    specVersion: 2,
    specHash: "spec-a",
    envHash: "env-a",
    startedAt: date,
    finishedAt: date,
    axylo: {
      requestedRef: "ref" + revision,
      commit: commits[revision],
      date,
      subject: hostileText,
      version: "2.0",
      distSha256: "dist",
    },
    runnerCommit: "runner",
    env: {
      os: "Linux",
      arch: "x64",
      kernel: "fixture",
      cpu: "fixture",
      logicalCpus: 2,
      ramBytes: 1024,
      node: "fixture",
      chrome: { version: "fixture" },
      packages: { "chart.js": "fixture" },
      profiles: {
        "desktop-gpu": {
          args: ["--fixture"],
          dpr: 1,
          cpuRate: 1,
          viewport: { width: 720, height: 360 },
          renderer: "fixture",
          featureStatus: {},
        },
      },
    },
    selection: {
      profiles: ["desktop-gpu", "retina-gpu"],
      tiers: ["raw", "default", "polished"],
      caseIds: [...new Set(cases.map((r) => r.key.caseId))],
    },
    sizes: [size("axylo", 1024 * (24 - revision * 9)), size("chartjs", 1024 * 48)],
    cases,
    issues: [{ code: "fixture", message: hostileText }],
  };
}
async function workspace(t) {
  const root = resolve(import.meta.dirname, "../../..");
  const scratch = join(root, ".prism-cache", "tmp");
  await mkdir(scratch, { recursive: true });
  const dir = await mkdtemp(join(scratch, "report-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const files = await Promise.all(
    [0, 1, 2].map(async (i) => {
      const f = join(dir, i + ".json");
      await writeFile(f, JSON.stringify(run(i)));
      return f;
    }),
  );
  const paths = { htmlPath: join(dir, "out.html"), mdPath: join(dir, "out.md") };
  return {
    files,
    paths,
    outputs: () => Promise.all([readFile(paths.htmlPath, "utf8"), readFile(paths.mdPath, "utf8")]),
  };
}
function checkDocument(html, markdown) {
  assert.match(html, /^<!doctype html>/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  new Script(scripts[0][1]);
  assert.ok(html.includes("&lt;/script&gt; &lt;draft&gt; &amp; &quot;quotes&quot;"));
  assert.ok(!html.includes(hostileText));
  assert.doesNotMatch(html, /<(?:script|link|img)[^>]*(?:src|href)\s*=/i);
  assert.match(html, /<svg /);
  assert.ok(markdown.includes("&lt;/script&gt;"));
  assert.ok(markdown.includes("\\|"));
}
test("single report pairs eligible arms within each profile, tier and scenario", async (t) => {
  const { files, paths, outputs } = await workspace(t);
  await generateSingleReport(files[0], paths);
  const [html, md] = await outputs();
  checkDocument(html, md);
  // uPlot/line = 4, uPlot/grid = 1. Their geometric mean is 2.
  assert.ok(md.includes("| raw | uPlot | 2.00× | 2 |"));
  assert.ok(md.includes("| raw | Chart.js | 0.50× | 1 |"));
  assert.ok(md.includes("| polished | Chart.js | 2.00× | 1 |"));
  assert.ok(md.includes("| line | Main-Thread CPU | Chart.js | 100 | 50 | +50 ms |"));
  assert.ok(
    md.includes(
      "| hover | Axylo | opWallMs | ms | ok | 3 | 0 | 50 | 95 | 99 | 100 | 50 | \\[0, 100\\] |",
    ),
  );
  assert.ok(md.includes("| leak-100 | Axylo | leakSlopeBytesPerCycle | bytes/cycle | ok | 3 | -4"));
  assert.ok(md.includes("non-ranking"));
  assert.ok(md.includes("spec-a") && md.includes("env-a"));
  assert.ok(md.includes("V8 evaluate") && md.includes("Gzip-9"));
  assert.match(html, /data-tab="Profile" value="retina-gpu"/);
  assert.match(html, /data-tab="Tier" value="polished"/);
  assert.match(html, /option value="wallFirstVisibleMs"/);
  assert.match(html, /Settled wall time is non-ranking/);
});
test("progression sorts commit dates, preserves availability and compares endpoints", async (t) => {
  const { files, paths, outputs } = await workspace(t);
  await generateProgressionReport([files[2], files[0], files[1]], paths);
  const [html, md] = await outputs();
  checkDocument(html, md);
  assert.ok(md.includes("| aaaaaaa | bbbbbbb | ccccccc | Baseline → latest |"));
  const line = md
    .split("\n")
    .find((s) =>
      s.startsWith("| line | desktop-gpu | raw | single | speed | Axylo | mainThreadCpuMs |"),
    );
  assert.ok(line.endsWith("| -64 ms · -64% · 2.778× faster |"), line);
  assert.match(md, /new-chart[^\n]*not-in-rev/);
  assert.match(md, /new-selection[^\n]*not recorded/);
  assert.match(md, /flagged[^\n]*mainThreadCpuMs[^\n]*non-ranking \|$/m);
  assert.match(md, /Gzip-9 \(B\) \| 24576 \| 15360 \| 6144 \| -18 KiB · -75%/);
  assert.ok(html.includes("data-plot-picker") && html.includes('id="search"'));
});
test("mismatched spec and environment retain raw measurements and suppress deltas", async (t) => {
  const { paths, outputs } = await workspace(t);
  await generateProgressionReport(
    [run(0), { ...run(1), specHash: "other", envHash: "else" }],
    paths,
  );
  const [html, md] = await outputs();
  for (const output of [html, md]) {
    assert.ok(output.includes("specHash differs") && output.includes("envHash differs"));
    assert.ok(output.includes("cohort mismatch"));
    assert.ok(!output.includes("× faster"));
  }
  const svg = sparkline(
    ["a", "b", "c", "d", "e"],
    [{ name: "Axylo", values: [1, 2, null, 4, 5] }],
    "ms",
    [false, true, false, false, false],
  );
  const path = svg.match(/<path d="([^"]+)"/)[1];
  assert.equal(path.match(/M/g).length, 3);
  assert.equal(path.match(/L/g).length, 1);
});
test("both CLI entry points read files and emit the requested output formats", async (t) => {
  const { files, paths, outputs } = await workspace(t);
  for (const [name, inputs] of [
    ["single", files.slice(0, 1)],
    ["progression", files],
  ]) {
    await promisify(execFile)(process.execPath, [
      join(import.meta.dirname, name + ".mjs"),
      ...inputs,
      "--html",
      paths.htmlPath,
      "--md",
      paths.mdPath,
    ]);
    const [html, md] = await outputs();
    checkDocument(html, md);
    assert.ok(
      md.startsWith(name === "single" ? "# Axylo reference benchmark" : "# Historical progression"),
    );
  }
  await assert.rejects(
    generateSingleReport({ ...run(0), specVersion: 1 }, paths),
    /Expected an axylo-ref\/run v2/,
  );
  await assert.rejects(generateProgressionReport([], paths), /at least one/);
});
