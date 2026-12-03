// Adversarial tests for the C6 report generator. Fixtures are synthetic and built to the
// bench/ref v2 schema so validateRun accepts them; expected values come from the fixture
// numbers and the polarity rule ratio = axylo / peer, not from generator output.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Script } from "node:vm";
import { canonicalHash, validateRun } from "../ref/schema/canonical.mjs";
import { metricReading, verdictFor, pctDiff, buildReport, loadReceipt, loadSize } from "./data.mjs";
import { renderHtml, generate, parseArgs } from "./generate.mjs";
import { esc, fmtPct, fmtTimes, fmtValue } from "./visuals.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const HOSTILE = "</script><img onerror=alert(1)>";
const XSS_ID = "line-" + HOSTILE;

function quantile(sorted, p) {
  const i = (sorted.length - 1) * p;
  return sorted[Math.floor(i)] + (sorted[Math.ceil(i)] - sorted[Math.floor(i)]) * (i % 1);
}
function metric(v, unit = "ms") {
  const samples = [v, v, v];
  const s = samples.slice().sort((a, b) => a - b);
  return {
    unit,
    status: "ok",
    samples,
    summary: {
      n: 3,
      min: s[0],
      median: quantile(s, 0.5),
      p95: quantile(s, 0.95),
      max: s[2],
      iqr: quantile(s, 0.75) - quantile(s, 0.25),
    },
  };
}
const unavailable = (unit = "ms") => ({ unit, status: "unavailable", samples: [], summary: null });
const PROFILE = "desktop-gpu";
function key(caseId, tier, arm, category = "single") {
  return {
    family: category === "memory" ? "memory" : "speed",
    caseId,
    category,
    profile: PROFILE,
    tier,
    arm,
  };
}
function speedRow(caseId, tier, arm, ms, status = "partial", category = "single") {
  return {
    key: key(caseId, tier, arm, category),
    status,
    reason: status === "ok" ? null : "Evidence unavailable for criticalPathMs",
    metrics:
      status === "ok"
        ? { mainThreadCpuMs: metric(ms), offMainCpuMs: metric(ms / 2) }
        : {
            mainThreadCpuMs: metric(ms),
            offMainCpuMs: metric(ms / 2),
            jsMs: metric(ms / 2),
            styleLayoutMs: metric(ms / 4),
            paintCompositeMs: metric(ms / 4),
            criticalPathMs: unavailable(),
          },
  };
}
const failRow = (caseId, tier, arm, status, reason, category = "single") => ({
  key: key(caseId, tier, arm, category),
  status,
  reason,
  metrics: {},
});
const ratio = (caseId, tier, peer, r, ci95, m = "mainThreadCpuMs") => ({
  key: key(caseId, tier, "axylo"),
  peer,
  metric: m,
  ratio: r,
  ci95,
  n: 3,
});

function fixture({ hostileEnv = false, commit = "a".repeat(40) } = {}) {
  const env = {
    os: "linux",
    arch: "x64",
    kernel: "7.0.0",
    cpu: hostileEnv ? "Intel " + HOSTILE : "13th Gen Intel(R) Core(TM) i5-13600K",
    logicalCpus: 20,
    ramBytes: 34359738368,
    node: "v24.0.0",
    chrome: { version: hostileEnv ? "Chrome 158 " + HOSTILE : "Google Chrome 158.0.1.2" },
    packages: { uplot: "1.6.32", "chart.js": "4.6.1", echarts: "6.1.0" },
    governor: "performance",
    profiles: {
      [PROFILE]: {
        dpr: 1,
        cpuRate: 1,
        args: ["--x"],
        viewport: { width: 1440, height: 1440 },
        renderer:
          "ANGLE (NVIDIA Corporation, NVIDIA GeForce RTX 2060 SUPER/PCIe/SSE2, OpenGL ES 3.2)",
        featureStatus: {},
      },
    },
  };
  const cases = [
    // line-a raw: Axylo leads every peer with paired CI highs < 1 -> certified.
    speedRow("line-a", "raw", "axylo", 10),
    speedRow("line-a", "raw", "uplot", 20),
    speedRow("line-a", "raw", "chartjs", 40, "ok"),
    failRow("line-a", "raw", "echarts-canvas", "timeout", "Sample exceeded 30000 ms"),
    failRow("line-a", "raw", "echarts-svg", "unsupported", "Outside frozen support matrix"),
    speedRow("line-a", "raw", "null", 2),
    // default: uPlot leads by 11% -> trailing; Chart.js errored.
    speedRow("line-a", "default", "axylo", 10),
    speedRow("line-a", "default", "uplot", 9),
    failRow("line-a", "default", "chartjs", "error", "adapter threw"),
    speedRow("line-a", "default", "echarts-canvas", 30),
    // polished: fastest median but one CI crosses 1 and one peer has no paired ratio -> median #1.
    speedRow("line-a", "polished", "axylo", 10),
    speedRow("line-a", "polished", "chartjs", 15),
    speedRow("line-a", "polished", "echarts-canvas", 20),
    speedRow("line-a", "polished", "echarts-svg", 25),
    // hostile id: trailing by +50% and floor-bound (null 2.8 of Axylo 3).
    speedRow(XSS_ID, "raw", "axylo", 3),
    speedRow(XSS_ID, "raw", "uplot", 2),
    speedRow(XSS_ID, "raw", "null", 2.8),
    failRow(XSS_ID, "raw", "chartjs", "unsupported", "reason " + HOSTILE),
    speedRow(XSS_ID, "default", "axylo", 3),
    speedRow(XSS_ID, "polished", "axylo", 3),
    {
      key: key("memory-24x-line", "raw", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: {
        jsHeapRetainedBytes: metric(102400, "bytes"),
        gpuPssBytes: metric(-2048, "bytes"),
        canvasBackingBytes: metric(0, "bytes"),
        rendererPssBytes: metric(7340032, "bytes"),
      },
    },
    {
      key: key("memory-24x-line", "raw", "uplot", "memory"),
      status: "ok",
      reason: null,
      metrics: {
        jsHeapRetainedBytes: metric(204800, "bytes"),
        gpuPssBytes: metric(4096, "bytes"),
        canvasBackingBytes: metric(28185722, "bytes"),
        rendererPssBytes: metric(9437184, "bytes"),
      },
    },
    {
      key: key("memory-24x-line", "default", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: { jsHeapRetainedBytes: metric(102400, "bytes") },
    },
    {
      key: key("memory-24x-line", "polished", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: { jsHeapRetainedBytes: metric(102400, "bytes") },
    },
    {
      key: key("leak-100x-line-3x120", "raw", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: { leakSlopeBytesPerCycle: metric(-5, "bytes/cycle") },
    },
    {
      key: key("leak-100x-line-3x120", "raw", "uplot", "memory"),
      status: "ok",
      reason: null,
      metrics: { leakSlopeBytesPerCycle: metric(10, "bytes/cycle") },
    },
    {
      key: key("leak-100x-line-3x120", "default", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: { leakSlopeBytesPerCycle: metric(1, "bytes/cycle") },
    },
    {
      key: key("leak-100x-line-3x120", "polished", "axylo", "memory"),
      status: "ok",
      reason: null,
      metrics: { leakSlopeBytesPerCycle: metric(1, "bytes/cycle") },
    },
  ];
  const run = {
    schema: "axylo-ref/run",
    specVersion: 2,
    specHash: "b".repeat(64),
    envHash: canonicalHash("env", env),
    env,
    runnerCommit: commit,
    startedAt: "2026-12-01T00:00:00.000Z",
    finishedAt: "2026-12-01T01:00:00.000Z",
    axylo: {
      requestedRef: "HEAD",
      commit,
      date: "2026-12-01T00:00:00Z",
      subject: "subject " + HOSTILE,
      version: "0.0.0",
      distSha256: "c".repeat(64),
    },
    selection: {
      profiles: [PROFILE],
      tiers: ["raw", "default", "polished"],
      caseIds: ["line-a", XSS_ID, "memory-24x-line", "leak-100x-line-3x120"],
    },
    sizes: [
      {
        workload: "line",
        tier: "raw",
        arm: "axylo",
        jsMinBytes: 30000,
        jsGzipBytes: 13000,
        jsBrotliBytes: 12000,
        cssGzipBytes: 0,
        cssBrotliBytes: 0,
        totalGzipBytes: 13000,
        totalBrotliBytes: 12000,
        v8CompileMs: null,
        v8EvaluateMs: null,
      },
    ],
    cases,
    issues: [{ code: "PARTIAL", message: HOSTILE }],
    sampling: { runs: 7, warmup: 2, traceRuns: 3 },
    ratios: [
      ratio("line-a", "raw", "uplot", 0.5, [0.4, 0.6]),
      ratio("line-a", "raw", "chartjs", 0.25, [0.2, 0.3]),
      ratio("line-a", "default", "uplot", 10 / 9, [1.0, 1.2]),
      ratio("line-a", "default", "echarts-canvas", 1 / 3, [0.3, 0.36]),
      ratio("line-a", "polished", "chartjs", 2 / 3, [0.5, 1.02]),
      ratio("line-a", "polished", "echarts-canvas", 0.5, [0.4, 0.6]),
      ratio(XSS_ID, "raw", "uplot", 1.5, [1.3, 1.7]),
    ],
  };
  return validateRun(run);
}

let dir;
function writeFixtures() {
  dir = mkdtempSync(join(tmpdir(), "c6-report-test-"));
  const p = (n, v) => (writeFileSync(join(dir, n), JSON.stringify(v)), join(dir, n));
  return {
    desktop: p("desktop.json", fixture({ hostileEnv: true })),
    baseline: p("base.json", fixture({ commit: "d".repeat(40) })),
    retina: p("retina.json", fixture()),
  };
}
const desktopReceipt = () => ({
  run: fixture(),
  path: "desktop.json",
  sha256: "e".repeat(64),
  bytes: 1,
});
const model = () => buildReport({ desktop: desktopReceipt() });
const tierOf = (m, id, tier) =>
  m.matrix.find((w) => w.caseId === id).tiers.find((t) => t.tier === tier);

test("fixture is a valid bench/ref v2 run", () => {
  assert.doesNotThrow(() => fixture());
});

test("partial rows keep their primary metric", () => {
  const row = speedRow("x", "raw", "axylo", 7);
  assert.equal(row.status, "partial");
  assert.equal(metricReading(row, "mainThreadCpuMs").median, 7);
  assert.equal(metricReading(row, "criticalPathMs"), null);
  assert.equal(
    metricReading(failRow("x", "raw", "axylo", "timeout", "t"), "mainThreadCpuMs"),
    null,
  );
  const t = tierOf(model(), "line-a", "raw");
  assert.equal(t.cells.axylo.state, "partial");
  assert.equal(t.cells.axylo.reading.median, 10);
  assert.equal(t.cells.uplot.reading.median, 20);
});

test("ratio polarity and signed % diff", () => {
  assert.equal(pctDiff(0.5), -50);
  assert.equal(pctDiff(1.5), 50);
  assert.equal(fmtPct(pctDiff(0.5)), "−50%");
  assert.equal(fmtPct(pctDiff(1.5)), "+50%");
  assert.equal(fmtTimes(0.5), "2.00× faster");
  assert.equal(fmtTimes(1.5), "1.50× slower");
  assert.equal(fmtTimes(0.5, "jsHeapRetainedBytes"), "2.00× lower");
});

test("published paired ratios are used verbatim; missing ones are derived without a CI", () => {
  const m = model();
  const raw = tierOf(m, "line-a", "raw");
  assert.deepEqual(raw.cells.uplot.cmp, { source: "paired", ratio: 0.5, ci95: [0.4, 0.6], n: 3 });
  const pol = tierOf(m, "line-a", "polished");
  assert.equal(pol.cells["echarts-svg"].cmp.source, "derived");
  assert.equal(pol.cells["echarts-svg"].cmp.ratio, 10 / 25);
  assert.equal(pol.cells["echarts-svg"].cmp.ci95, null);
  const mem = tierOf(m, "memory-24x-line", "raw");
  assert.equal(mem.cells.uplot.cmp.source, "derived");
  assert.equal(mem.cells.uplot.cmp.ratio, 0.5);
});

test("certified only when every eligible peer CI high < 1", () => {
  const m = model();
  assert.equal(tierOf(m, "line-a", "raw").verdict, "certified");
  assert.equal(tierOf(m, "line-a", "polished").verdict, "median-1");
  assert.equal(tierOf(m, "line-a", "default").verdict, "trailing");
  assert.equal(tierOf(m, XSS_ID, "raw").verdict, "trailing");
  assert.equal(tierOf(m, XSS_ID, "raw").floorBound, true);
  assert.equal(tierOf(m, "line-a", "raw").floorBound, false);
  const ax = { median: 1 };
  const peer = (median, ci95) => ({
    arm: "p",
    reading: { median },
    cmp: { source: "paired", ratio: 1 / median, ci95 },
  });
  assert.equal(verdictFor(ax, [peer(2, [0.4, 0.99])]).verdict, "certified");
  assert.equal(verdictFor(ax, [peer(2, [0.4, 1.0])]).verdict, "median-1");
  assert.equal(verdictFor(ax, [peer(0.98, [0.9, 1.1])]).verdict, "parity");
  assert.equal(verdictFor(ax, []).verdict, "no-peer");
});

test("signed memory metrics: negative denominator falls back to absolute delta", () => {
  const leak = tierOf(model(), "leak-100x-line-3x120", "raw");
  assert.equal(leak.cells.uplot.cmp.source, "delta");
  assert.equal(leak.cells.uplot.cmp.delta, -15);
  assert.equal(leak.cells.uplot.cmp.ratio, null);
  assert.equal(fmtValue(-2048, "gpuPssBytes"), "-2.0 KiB");
  assert.equal(fmtValue(0, "canvasBackingBytes"), "0 B");
});

test("every cell state renders distinctly", () => {
  const m = model();
  const raw = tierOf(m, "line-a", "raw");
  assert.equal(raw.cells["echarts-canvas"].state, "timeout");
  assert.equal(raw.cells["echarts-svg"].state, "unsupported");
  assert.equal(tierOf(m, "line-a", "polished").cells.uplot.state, "excluded");
  assert.equal(tierOf(m, "line-a", "default").cells.null.state, "excluded");
  assert.equal(tierOf(m, "line-a", "default").cells["echarts-svg"].state, "excluded");
  assert.equal(tierOf(m, "line-a", "default").cells.chartjs.state, "error");
  const html = renderHtml(m);
  for (const s of [
    'class="s-excluded"',
    'class="s-unsupported" title="Outside frozen support matrix">n/s',
    'class="s-timeout" title="Sample exceeded 30000 ms">timeout',
    'class="s-error" title="adapter threw">err',
    'class="s-partial"',
    "t-certified",
    "t-median-1",
    "t-trailing",
    "t-floor",
    "non-ranking",
  ])
    assert.ok(html.includes(s), "missing " + s);
});

test("missing optional inputs render explicit notes; passed but missing paths fail", () => {
  const html = renderHtml(model());
  assert.match(html, /No <code>--retina<\/code> receipt supplied/);
  assert.match(html, /No <code>--baseline<\/code> receipt supplied/);
  assert.match(html, /No <code>--size<\/code> input supplied/);
  assert.throws(() => parseArgs([]), /--desktop/);
  assert.throws(() => parseArgs(["--bogus", "x"]), /Unknown argument/);
  const f = writeFixtures();
  try {
    assert.throws(
      () => generate({ desktop: f.desktop, retina: join(dir, "nope.json") }),
      /retina input not found/,
    );
    assert.throws(() => generate({ desktop: join(dir, "nope.json") }), /desktop input not found/);
    const bad = JSON.parse(readFileSync(f.desktop, "utf8"));
    bad.envHash = "0".repeat(64);
    writeFileSync(join(dir, "bad.json"), JSON.stringify(bad));
    assert.throws(() => loadReceipt(join(dir, "bad.json"), "desktop"), /desktop receipt invalid/);
    writeFileSync(join(dir, "dup.json"), '{"rows":[],"rows":[]}');
    assert.throws(() => loadSize(join(dir, "dup.json")), /Duplicate JSON key/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("hostile strings are escaped everywhere", () => {
  assert.equal(esc(HOSTILE), "&lt;/script&gt;&lt;img onerror=alert(1)&gt;");
  const f = writeFixtures();
  try {
    const html = generate({ desktop: f.desktop, retina: f.retina, baseline: f.baseline });
    assert.ok(!html.includes("<img"), "raw <img> leaked");
    assert.ok(!html.includes(HOSTILE));
    assert.ok(html.includes("&lt;/script&gt;&lt;img onerror=alert(1)&gt;"));
    assert.equal(html.split("<script").length - 1, 1);
    assert.equal(html.split("</script>").length - 1, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("self-contained, valid inline script, deterministic output", () => {
  const f = writeFixtures();
  try {
    const opts = {
      desktop: f.desktop,
      retina: f.retina,
      baseline: f.baseline,
      size: join(here, "..", "size-latest.json"),
    };
    const a = generate(opts),
      b = generate(opts);
    assert.equal(a, b);
    assert.doesNotMatch(a, /https?:\/\/|\/\/cdn|@import|<link\b|\bsrc=|url\(/i);
    for (const href of a.matchAll(/href="([^"]*)"/g)) assert.ok(href[1].startsWith("#"), href[1]);
    const script = /<script>([\s\S]*?)<\/script>/.exec(a)[1];
    assert.doesNotThrow(() => new Script(script));
    assert.match(a, /7 runs \/ 2 warmups \/ 3 traces/);
    assert.match(a, /RTX 2060 SUPER/);
    assert.match(a, /97\.02 KiB/);
    assert.match(a, /Retina 2× \(DPR 1\)/);
    assert.match(a, /spec hash <b>matches<\/b>, env hash <b class="s-error">differs<\/b>/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CLI writes a report and fails loudly without --desktop", () => {
  const f = writeFixtures();
  try {
    const out = join(dir, "out", "report.html");
    const ok = spawnSync(
      process.execPath,
      [
        join(here, "generate.mjs"),
        "--desktop",
        f.desktop,
        "--size",
        join(here, "..", "size-latest.json"),
        "--out",
        out,
      ],
      { encoding: "utf8" },
    );
    assert.equal(ok.status, 0, ok.stderr);
    assert.ok(existsSync(out));
    const bad = spawnSync(process.execPath, [join(here, "generate.mjs"), "--out", out], {
      encoding: "utf8",
    });
    assert.equal(bad.status, 1);
    assert.match(bad.stderr, /--desktop/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
