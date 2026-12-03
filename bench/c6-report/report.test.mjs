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
import {
  metricReading,
  verdictFor,
  pctDiff,
  buildReport,
  loadReceipt,
  loadSize,
  validateSize,
} from "./data.mjs";
import { renderHtml, generate, parseArgs } from "./generate.mjs";
import {
  esc,
  fmtPct,
  fmtTimes,
  fmtValue,
  diffStrip,
  forest,
  capBar,
  stackedBars,
  FOREST_GUTTER,
} from "./visuals.mjs";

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

function fixture({
  hostileEnv = false,
  commit = "a".repeat(40),
  profile = PROFILE,
  dpr = 1,
  defaultLead = false,
  wall = false,
  mutate = null,
} = {}) {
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
      [profile]: {
        dpr,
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
      metrics: {
        leakSlopeBytesPerCycle: metric(1, "bytes/cycle"),
        nullControlSlopeBytesPerCycle: metric(-7, "bytes/cycle"),
        domNodeDelta: metric(0, "count"),
      },
    },
    // Signed trailing gap: Axylo +1 B/c against Chart.js −2 B/c, i.e. Axylo trails by +3 B/c
    // and no ratio exists because the peer value is ≤ 0.
    {
      key: key("leak-100x-line-3x120", "polished", "chartjs", "memory"),
      status: "ok",
      reason: null,
      metrics: { leakSlopeBytesPerCycle: metric(-2, "bytes/cycle") },
    },
  ];
  if (defaultLead)
    // Axylo halves every eligible peer with paired CI highs < 1 in every tier, so Raw and
    // Polished are Certified #1 and Default (non-ranking) must not be.
    for (const [tier, peer] of [
      ["raw", "uplot"],
      ["default", "uplot"],
      ["polished", "chartjs"],
    ])
      cases.push(speedRow("line-b", tier, "axylo", 5), speedRow("line-b", tier, peer, 10));
  if (wall) {
    cases[0].metrics.wallFirstVisibleMs = metric(123);
    cases[0].reason = "Evidence unavailable for criticalPathMs";
  }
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
      caseIds: [
        "line-a",
        XSS_ID,
        "memory-24x-line",
        "leak-100x-line-3x120",
        ...(defaultLead ? ["line-b"] : []),
      ],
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
      ...(defaultLead
        ? [
            ratio("line-b", "raw", "uplot", 0.5, [0.4, 0.6]),
            ratio("line-b", "default", "uplot", 0.5, [0.4, 0.6]),
            ratio("line-b", "polished", "chartjs", 0.5, [0.4, 0.6]),
          ]
        : []),
    ],
  };
  run.selection.profiles = [profile];
  for (const row of [...run.cases, ...run.ratios]) row.key.profile = profile;
  if (mutate) mutate(run);
  return validateRun(run);
}

let dir;
function writeFixtures() {
  dir = mkdtempSync(join(tmpdir(), "c6-report-test-"));
  const p = (n, v) => (writeFileSync(join(dir, n), JSON.stringify(v)), join(dir, n));
  return {
    desktop: p("desktop.json", fixture({ hostileEnv: true })),
    baseline: p("base.json", fixture({ commit: "d".repeat(40) })),
    retina: p("retina.json", fixture({ profile: "retina-gpu", dpr: 2 })),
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
    assert.match(a, /Retina 2× \(DPR 2\) — retina-gpu/);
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

const receipt = (run, path = "r.json") => ({ run, path, sha256: "e".repeat(64), bytes: 1 });
const section = (html, id) => {
  const start = html.indexOf(`<section id="${id}">`);
  assert.ok(start >= 0, "no section " + id);
  return html.slice(start, html.indexOf("</section>", start));
};
const workloadBody = (html, id) => {
  const at = html.indexOf(`id="w-${id}"`);
  const start = html.lastIndexOf('<tbody class="wl">', at);
  return html.slice(start, html.indexOf("</tbody>", at));
};

test("fix 1: Default (non-ranking) cells never earn Certified #1 or enter the headline", () => {
  const m = buildReport({ desktop: receipt(fixture({ defaultLead: true })) });
  assert.equal(tierOf(m, "line-b", "raw").verdict, "certified");
  assert.equal(tierOf(m, "line-b", "polished").verdict, "certified");
  const def = tierOf(m, "line-b", "default");
  assert.equal(def.nonRanking, true);
  assert.equal(def.verdict, "median-1");
  // Ranked cells (Raw + Polished with a peer): line-a R/P, XSS R, memory R, leak R/P, line-b R/P.
  // Certified: line-a R, line-b R, line-b P. Median wins: line-a R/P, memory R, leak R, line-b R/P.
  assert.equal(m.kpis.ranked, 8);
  assert.equal(m.kpis.certified, 3);
  assert.equal(m.kpis.wins, 6);
  assert.equal(m.kpis.byTier.default.certified, 0);
  // Default cells with a peer: line-a D (trailing), line-b D (lowest median).
  assert.deepEqual(m.kpis.descriptive, { wins: 1, ranked: 2 });
  const html = renderHtml(m);
  assert.match(html, /Certified #1<\/div><div class="v">3 \/ 8</);
  assert.match(html, /Default \(non-ranking, descriptive only\): 1\/2 lowest median/);
  const body = workloadBody(html, "line-b");
  assert.equal(body.split("t-certified").length - 1, 2);
  const rows = body.split("<tr>").slice(1);
  assert.match(rows[1], /<td class="l">D<\/td>/);
  assert.doesNotMatch(rows[1], /Certified #1/);
  assert.match(rows[1], /non-ranking/);
});

test("fix 1: real Phase 3 dataset reports Certified #1 as 45 / 60 when available", (t) => {
  const p = "/home/canarit/projects/axylo/bench/ref/results/c6-phase3-cert/desktop-gpu-full.json";
  if (!existsSync(p)) return t.skip("Phase 3 receipt not present on this machine");
  const m = buildReport({ desktop: loadReceipt(p, "desktop") });
  assert.equal(m.kpis.certified, 45);
  assert.equal(m.kpis.ranked, 60);
});

test("fix 2: signed trailing gap listed with absolute delta; drift and secondary metrics render", () => {
  const m = buildReport({
    desktop: receipt(fixture({ wall: true })),
    size: {
      size: validateSize(JSON.parse(readFileSync(join(here, "..", "size-latest.json")))),
      path: "s",
      sha256: "f".repeat(64),
      bytes: 1,
    },
  });
  const leak = tierOf(m, "leak-100x-line-3x120", "polished");
  assert.equal(leak.verdict, "trailing");
  const gap = m.summary.gaps.find(
    (g) => g.caseId === "leak-100x-line-3x120" && g.tier === "polished",
  );
  assert.ok(gap, "signed trailing leak gap dropped");
  assert.equal(gap.delta, 3);
  assert.equal(gap.ratio, null);
  assert.equal(gap.peer, "chartjs");
  const html = renderHtml(m);
  assert.match(html, /<b>Δ \+3\.0 B\/c<\/b> vs Chart\.js/);
  // size-latest.json records breakdown.driftBytes = 0.
  assert.equal(m.size.driftBytes, 0);
  assert.match(section(html, "size"), /0 B drift/);
  const mem = section(html, "memory");
  for (const s of [
    "rendererPssBytes",
    "gpuPssBytes",
    "canvasBackingBytes",
    "domNodes",
    "eventListeners",
    "domNodeDelta",
    "nullControlSlopeBytesPerCycle",
    "-2.0 KiB", // gpuPssBytes −2048 B
    "7.00 MiB", // rendererPssBytes 7340032 B
    "26.88 MiB", // uPlot canvasBackingBytes 28185722 B
    "-7.0 B/c", // null control slope
  ])
    assert.ok(mem.includes(s), "memory section missing " + s);
  assert.ok(!mem.includes("NaN"));
  assert.match(workloadBody(html, "line-a"), /wall 123 ms/);
});

test("fix 3: malformed ci95 and missing byte counts never emit NaN geometry", () => {
  for (const ci of [[0.4], [0.4, NaN], [-1, 0.5], "x", [0.6, 0.4]]) {
    assert.doesNotMatch(diffStrip({ source: "paired", ratio: 0.5, ci95: ci }), /NaN/);
    assert.doesNotMatch(
      forest([
        {
          group: "g",
          label: "l",
          metric: "mainThreadCpuMs",
          points: [{ tier: "raw", ratio: 0.5, ci95: ci, source: "paired", peer: "p" }],
        },
      ]),
      /NaN/,
    );
  }
  assert.doesNotMatch(capBar(undefined, 100), /NaN/);
  assert.doesNotMatch(capBar(50, undefined), /NaN/);
  const run = fixture({ mutate: (r) => (r.ratios[0].ci95 = [0.4]) });
  const m = buildReport({ desktop: receipt(run) });
  const raw = tierOf(m, "line-a", "raw");
  assert.equal(raw.cells.uplot.cmp.ci95, null);
  // A paired ratio without a usable CI cannot certify.
  assert.equal(raw.verdict, "median-1");
  assert.doesNotMatch(renderHtml(m), /NaN/);
  assert.throws(
    () => validateSize({ rows: [{ entry: "everything (x)", totalKiB: 1 }] }),
    /totalGzipBytes/,
  );
  const f = writeFixtures();
  try {
    const sz = JSON.parse(readFileSync(join(here, "..", "size-latest.json"), "utf8"));
    delete sz.rows[0].totalGzipBytes;
    writeFileSync(join(dir, "size.json"), JSON.stringify(sz));
    assert.throws(
      () => generate({ desktop: f.desktop, size: join(dir, "size.json") }),
      /size input invalid.*totalGzipBytes/,
    );
    const bad = JSON.parse(readFileSync(f.desktop, "utf8"));
    bad.ratios[0].ci95 = [0.4];
    writeFileSync(join(dir, "ci.json"), JSON.stringify(bad));
    assert.doesNotMatch(generate({ desktop: join(dir, "ci.json") }), /NaN/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fix 3: swapped desktop / retina receipts are rejected", () => {
  const desk = receipt(fixture());
  const ret = receipt(fixture({ profile: "retina-gpu", dpr: 2 }));
  assert.doesNotThrow(() => buildReport({ desktop: desk, retina: ret }));
  assert.throws(
    () => buildReport({ desktop: ret }),
    /--desktop receipt.*retina-gpu, expected desktop-gpu/,
  );
  assert.throws(
    () => buildReport({ desktop: desk, retina: desk }),
    /--retina receipt.*desktop-gpu, expected retina-gpu/,
  );
  assert.throws(
    () =>
      buildReport({ desktop: desk, retina: receipt(fixture({ profile: "retina-gpu", dpr: 1 })) }),
    /DPR 1, expected 2/,
  );
  assert.throws(() => buildReport({ desktop: desk, baseline: ret }), /--baseline receipt/);
  const f = writeFixtures();
  try {
    assert.throws(() => generate({ desktop: f.retina }), /expected desktop-gpu/);
    assert.throws(
      () => generate({ desktop: f.desktop, retina: f.baseline }),
      /expected retina-gpu/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("fix 4: cohort-mismatched progression keeps medians but suppresses deltas and colour", () => {
  // hostileEnv changes env, so envHash differs between desktop and baseline.
  const desk = receipt(fixture({ hostileEnv: true }));
  const base = receipt(fixture({ commit: "d".repeat(40) }));
  const m = buildReport({ desktop: desk, baseline: base });
  assert.equal(m.progression.comparable, false);
  const row = m.progression.rows.find((r) => r.caseId === "line-a" && r.tier === "raw");
  assert.equal(row.before, 10);
  assert.equal(row.after, 10);
  assert.equal(row.ratio, null);
  assert.equal(row.delta, null);
  const prog = section(renderHtml(m), "progression");
  assert.match(prog, /cohort mismatch/);
  // fmtMs uses one decimal at >= 10 ms.
  assert.match(prog, /<td class="num">10\.0 ms<\/td><td class="num">10\.0 ms<\/td>/);
  assert.doesNotMatch(prog, /class="num (win|lag)"/);
  assert.doesNotMatch(prog, /[±+−]\d+(\.\d)?%/);
  // Same spec and env: deltas return (equal medians → ±0.0%, one decimal below 10%).
  const ok = buildReport({ desktop: receipt(fixture()), baseline: base });
  assert.equal(ok.progression.comparable, true);
  const okProg = section(renderHtml(ok), "progression");
  assert.doesNotMatch(okProg, /cohort mismatch/);
  assert.match(okProg, /<td class="num ">±0\.0%<\/td>/);
});

test("fix 5: every inline SVG is named and the overview gutter fits its annotations", () => {
  const f = writeFixtures();
  try {
    const html = generate({
      desktop: f.desktop,
      retina: f.retina,
      baseline: f.baseline,
      size: join(here, "..", "size-latest.json"),
    });
    const opens = [...html.matchAll(/<svg\b[^>]*>/g)];
    assert.ok(opens.length > 10, "expected many SVGs, saw " + opens.length);
    for (const o of opens) {
      assert.match(o[0], /role="img"/, o[0]);
      assert.match(o[0], /aria-label="[^"]+"/, o[0]);
      const after = html.slice(o.index + o[0].length, o.index + o[0].length + 400);
      assert.match(after, /^<title>[^<]+<\/title>/, o[0]);
    }
    // The fixture has no PHASE_WORKLOADS id, so the phase bars are checked directly below.
    for (const id of ["overview", "matrix", "retina", "size"])
      assert.ok(section(html, id).includes("<svg "), "no SVG in " + id);
    assert.match(
      stackedBars([{ label: "a", segments: [{ value: 1, color: "x", name: "n", text: "t" }] }]),
      /^<svg [^>]*role="img" aria-label="[^"]+"><title>[^<]+<\/title>/,
    );
    assert.ok(FOREST_GUTTER >= 235);
    const ov = section(html, "overview");
    const width = Number(/<svg viewBox="0 0 (\d+) /.exec(ov)[1]);
    const right = width - FOREST_GUTTER;
    // 0.6 em per character at 10.5px is a generous upper bound for system-ui glyphs.
    for (const t of ov.matchAll(/<text x="([\d.]+)"[^>]*font-size="10.5"[^>]*>([^<]*)<\/text>/g)) {
      const x = Number(t[1]);
      assert.ok(x >= right, "annotation left of gutter");
      const chars = [...t[2].replace(/&[a-z#0-9]+;/g, "x")].length;
      assert.ok(x + chars * 10.5 * 0.6 <= width, "annotation clipped: " + t[2]);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("unavailable primary CPU still shows the available wall latency", () => {
  const run = fixture({
    mutate: (r) => {
      const row = r.cases[0];
      assert.equal(row.key.caseId, "line-a");
      assert.equal(row.key.arm, "axylo");
      row.metrics.mainThreadCpuMs = unavailable();
      row.metrics.wallFirstVisibleMs = metric(5.5);
      row.reason = "Evidence unavailable for mainThreadCpuMs";
    },
  });
  const m = buildReport({ desktop: receipt(run) });
  const cell = tierOf(m, "line-a", row0Tier(run)).cells.axylo;
  assert.equal(cell.state, "unavailable");
  assert.equal(cell.wall.median, 5.5);
  const td = workloadBody(renderHtml(m), "line-a");
  assert.match(
    td,
    /class="s-unavailable"[^>]*>unavail\.<\/span><span class="sub" title="wallFirstVisibleMs">wall 5\.50 ms<\/span>/,
  );
});
function row0Tier(run) {
  return run.cases[0].key.tier;
}
