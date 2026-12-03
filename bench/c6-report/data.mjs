// Receipt loader and pure view-model builder for the Campaign 6 standalone report.
// Everything here is pure except the two loaders, so tests can feed synthetic runs.
import { existsSync, readFileSync } from "node:fs";
import { parseStrict, validateRun, sha256 } from "../ref/schema/canonical.mjs";
import { validCi } from "./visuals.mjs";

export const TIERS = ["raw", "default", "polished"];
export const ARMS = ["axylo", "uplot", "chartjs", "echarts-canvas", "echarts-svg", "null"];
export const PEERS = ["uplot", "chartjs", "echarts-canvas", "echarts-svg"];
export const ARM_LABEL = {
  axylo: "Axylo",
  uplot: "uPlot",
  chartjs: "Chart.js",
  "echarts-canvas": "ECharts Canvas",
  "echarts-svg": "ECharts SVG",
  null: "null floor",
};
// Fallback when a receipt omits its embedded spec; mirrors bench/ref/spec/v2/manifest.mjs.
const DEFAULT_TIER_ARMS = {
  raw: ["uplot", "chartjs", "echarts-canvas", "echarts-svg", "axylo", "null"],
  default: ["uplot", "chartjs", "echarts-canvas", "axylo"],
  polished: ["chartjs", "echarts-canvas", "echarts-svg", "axylo"],
};
export const CATEGORY_ORDER = ["single", "multi", "interactive", "memory"];
export const CATEGORY_LABEL = {
  single: "Single charts",
  multi: "Multi-chart grids",
  interactive: "Interactive",
  memory: "Memory & leak",
};
// Within this band of the best peer a lead or a gap is not worth calling either way.
export const PARITY_BAND = 0.05;
export const PHASE_WORKLOADS = [
  "line-1x1m",
  "multi-24x-line",
  "multi-12x-mixed",
  "scatter-1x10k",
  "zoom-1x100k",
  "resize-12x-mixed",
  "hover-1x100k",
  "stream-w600",
];
export const SIZE_KEYS = [
  ["everything", "everything (export * from 'axylo')"],
  ["line only", "line only (export { line } from 'axylo')"],
  ["charts/line", "line (export * from 'axylo/charts/line')"],
  ["donut", "donut (export * from 'axylo/charts/donut')"],
  ["pie", "pie (export * from 'axylo/charts/pie')"],
  ["polar", "polar (export * from 'axylo/polar')"],
  ["network", "network"],
  ["tooltip", "features/tooltip (export * from 'axylo/features/tooltip')"],
  ["crosshair", "features/crosshair (export * from 'axylo/features/crosshair')"],
  ["animate", "features/animate (export * from 'axylo/features/animate')"],
];

function readInput(path, label) {
  if (!existsSync(path)) throw new Error(label + " input not found: " + path);
  const bytes = readFileSync(path);
  return { bytes, text: bytes.toString("utf8"), sha256: sha256(bytes) };
}

export function loadReceipt(path, label = "receipt") {
  const { text, sha256: hash, bytes } = readInput(path, label);
  let run;
  try {
    run = validateRun(parseStrict(text));
  } catch (error) {
    throw new Error(label + " receipt invalid (" + path + "): " + error.message);
  }
  return { run, path, sha256: hash, bytes: bytes.length };
}

export function validateSize(size, path = "size") {
  const fail = (why) => {
    throw new Error("size input invalid (" + path + "): " + why);
  };
  if (!size || !Array.isArray(size.rows)) fail("rows[] required");
  const bytes = (v) => Number.isFinite(v) && v >= 0;
  for (const r of size.rows) {
    if (typeof r?.entry !== "string") fail("rows[] with entry strings required");
    if (!bytes(r.totalGzipBytes)) fail(r.entry + " has no finite totalGzipBytes");
    if (r.targetBytes != null && !bytes(r.targetBytes))
      fail(r.entry + " has a non-finite targetBytes");
  }
  const drift = size.breakdown?.driftBytes;
  if (drift !== undefined && drift !== null && !Number.isFinite(drift))
    fail("breakdown.driftBytes is not a finite number");
  return size;
}

export function loadSize(path) {
  const { text, sha256: hash, bytes } = readInput(path, "size");
  const size = validateSize(parseStrict(text), path);
  return { size, path, sha256: hash, bytes: bytes.length };
}

// Swapped receipts must fail loudly: a desktop-gpu run passed as --retina would otherwise
// render as "Retina 2x (DPR 1)".
export const ROLE_PROFILE = {
  desktop: "desktop-gpu",
  baseline: "desktop-gpu",
  retina: "retina-gpu",
};
export function checkRole(receipt, role) {
  const run = receipt.run;
  const want = ROLE_PROFILE[role];
  const profile = run.selection?.profiles?.[0];
  const where = receipt.path ? " (" + receipt.path + ")" : "";
  if (profile !== want)
    throw new Error(
      "--" + role + " receipt" + where + " has profile " + profile + ", expected " + want,
    );
  if (!run.cases.some((c) => c.key.profile === want))
    throw new Error("--" + role + " receipt" + where + " has no " + want + " cases");
  if (role === "retina") {
    const dpr = run.env?.profiles?.[want]?.dpr;
    if (dpr !== 2) throw new Error("--retina receipt" + where + " has DPR " + dpr + ", expected 2");
  }
  return receipt;
}

export function primaryMetric(caseId, family) {
  if (caseId.startsWith("leak-")) return "leakSlopeBytesPerCycle";
  if (family === "memory") return "jsHeapRetainedBytes";
  return "mainThreadCpuMs";
}

// Speed rows are mostly "partial" because secondary evidence is missing; their primary
// metrics are still valid, so eligibility is per metric, never per row status alone.
export function metricReading(row, id) {
  const m = row?.metrics?.[id];
  if (!row || !["ok", "partial"].includes(row.status)) return null;
  if (m?.status !== "ok" || !Number.isFinite(m?.summary?.median)) return null;
  return {
    median: m.summary.median,
    iqr: m.summary.iqr,
    ci95: m.summary.ci95 ?? null,
    unit: m.unit,
  };
}

export function tierArms(run, tier) {
  return run.spec?.arms?.[tier] ?? DEFAULT_TIER_ARMS[tier] ?? [];
}

function indexRun(run) {
  const rows = new Map();
  for (const row of run.cases)
    rows.set([row.key.profile, row.key.tier, row.key.caseId, row.key.arm].join("|"), row);
  const ratios = new Map();
  // Malformed published ratios are dropped here so no consumer draws NaN geometry from them.
  for (const r of run.ratios ?? [])
    if (r?.key?.arm === "axylo" && Number.isFinite(r.ratio) && r.ratio > 0)
      ratios.set([r.key.profile, r.key.tier, r.key.caseId, r.peer, r.metric].join("|"), r);
  return { rows, ratios, profile: run.selection.profiles[0] };
}

export function cellState(run, index, caseId, tier, arm, metric) {
  if (
    !tierArms(run, tier).includes(arm) ||
    (run.selection.arms && !run.selection.arms.includes(arm))
  )
    return { state: "excluded", reason: ARM_LABEL[arm] + " is not part of the " + tier + " tier" };
  const row = index.rows.get([index.profile, tier, caseId, arm].join("|"));
  if (!row) return { state: "missing", reason: "No row in receipt" };
  if (row.status === "unsupported" || row.status === "not-in-rev")
    return { state: "unsupported", reason: row.reason, row };
  if (row.status === "timeout") return { state: "timeout", reason: row.reason, row };
  if (row.status === "error") return { state: "error", reason: row.reason, row };
  const reading = metricReading(row, metric);
  if (!reading) return { state: "unavailable", reason: row.reason ?? metric + " unavailable", row };
  return { state: row.status, reason: row.reason, row, reading };
}

export const pctDiff = (ratio) => (ratio - 1) * 100;

// Published paired ratios are used verbatim; otherwise a median ratio is derived and
// flagged, and a pairwise CI is never synthesised from two single-arm intervals.
export function compare(index, caseId, tier, peer, metric, axyloMedian, peerMedian) {
  const published = index.ratios.get([index.profile, tier, caseId, peer, metric].join("|"));
  if (published && Number.isFinite(published.ratio))
    return {
      source: "paired",
      ratio: published.ratio,
      ci95: validCi(published.ci95) ? published.ci95 : null,
      n: published.n ?? null,
    };
  if (!Number.isFinite(axyloMedian) || !Number.isFinite(peerMedian)) return null;
  if (peerMedian <= 0 || axyloMedian < 0)
    return { source: "delta", ratio: null, ci95: null, delta: axyloMedian - peerMedian };
  return { source: "derived", ratio: axyloMedian / peerMedian, ci95: null };
}

export function verdictFor(axylo, peers, floor) {
  if (!axylo) return { verdict: "no-axylo" };
  const eligible = peers.filter((p) => p.reading);
  if (!eligible.length) return { verdict: "no-peer" };
  const best = eligible.reduce((a, b) => (b.reading.median < a.reading.median ? b : a));
  const fastest = eligible.every((p) => axylo.median < p.reading.median);
  let verdict;
  if (fastest) {
    const certified = eligible.every(
      (p) => p.cmp?.source === "paired" && validCi(p.cmp.ci95) && p.cmp.ci95[1] < 1,
    );
    verdict = certified ? "certified" : "median-1";
  } else {
    const r =
      best.cmp?.ratio ?? (best.reading.median > 0 ? axylo.median / best.reading.median : null);
    verdict = r !== null && r <= 1 + PARITY_BAND ? "parity" : "trailing";
  }
  let floorBound = false;
  if (floor && floor.median > 0 && axylo.median > 0)
    floorBound = axylo.median <= floor.median * 1.15 || floor.median / axylo.median > 0.7;
  return { verdict, best, floorBound };
}

function workloadSpec(run, caseId) {
  return run.spec?.workloads?.find((w) => w.id === caseId);
}

const WALL_METRICS = ["wallFirstVisibleMs", "opWallMs"];

export function buildMatrix(run) {
  const index = indexRun(run);
  const workloads = run.selection.caseIds.map((caseId) => {
    const anyRow = run.cases.find((r) => r.key.caseId === caseId);
    const spec = workloadSpec(run, caseId);
    const category = spec?.category ?? anyRow?.key.category ?? "single";
    const family = spec?.family ?? anyRow?.key.family ?? "speed";
    const metric = primaryMetric(caseId, family);
    const tiers = run.selection.tiers.map((tier) => {
      const cells = Object.fromEntries(
        ARMS.map((arm) => [arm, cellState(run, index, caseId, tier, arm, metric)]),
      );
      const axylo = cells.axylo.reading ?? null;
      const peers = PEERS.map((arm) => {
        const c = cells[arm];
        const cmp =
          c.reading && axylo
            ? compare(index, caseId, tier, arm, metric, axylo.median, c.reading.median)
            : null;
        return { arm, reading: c.reading ?? null, cmp };
      });
      for (const p of peers) cells[p.arm].cmp = p.cmp;
      const nullCmp =
        cells.null.reading && axylo
          ? compare(index, caseId, tier, "null", metric, axylo.median, cells.null.reading.median)
          : null;
      cells.null.cmp = nullCmp;
      const v = verdictFor(
        axylo,
        peers,
        family === "speed" && tier === "raw" ? cells.null.reading : null,
      );
      const offMain = cells.axylo.row ? metricReading(cells.axylo.row, "offMainCpuMs") : null;
      const nonRanking = tier === "default" || Boolean(cells.axylo.row?.nonRanking);
      if (family === "speed")
        for (const arm of ARMS) {
          const row = cells[arm].row;
          if (!row) continue;
          for (const wm of WALL_METRICS) {
            const r = metricReading(row, wm);
            if (r) {
              cells[arm].wall = { metric: wm, median: r.median };
              break;
            }
          }
        }
      // Non-ranking cells keep their descriptive median comparison but never earn a
      // Certified #1, whatever their paired intervals say.
      const verdict = nonRanking && v.verdict === "certified" ? "median-1" : v.verdict;
      return {
        tier,
        cells,
        verdict,
        best: v.best ?? null,
        floorBound: v.floorBound ?? false,
        offMain,
        nonRanking,
      };
    });
    return { caseId, category, family, metric, tiers };
  });
  return { index, workloads };
}

const median = (values) => {
  const s = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = (s.length - 1) / 2;
  return (s[Math.floor(m)] + s[Math.ceil(m)]) / 2;
};

function kpis(matrix, run, size) {
  const byTier = {};
  // Headline counts cover ranking cells only; non-ranking (Default) cells are tallied
  // separately as descriptive results and never enter the Certified #1 total.
  let wins = 0,
    certified = 0,
    ranked = 0;
  const descriptive = { wins: 0, ranked: 0 };
  for (const w of matrix.workloads)
    for (const t of w.tiers) {
      const b = (byTier[t.tier] ??= {
        wins: 0,
        certified: 0,
        ranked: 0,
        trailing: 0,
        parity: 0,
        nonRanking: t.nonRanking,
      });
      if (!["certified", "median-1", "parity", "trailing"].includes(t.verdict)) continue;
      const win = t.verdict === "certified" || t.verdict === "median-1";
      b.ranked++;
      if (win) b.wins++;
      if (t.verdict === "trailing") b.trailing++;
      if (t.verdict === "parity") b.parity++;
      if (t.nonRanking) {
        b.nonRanking = true;
        descriptive.ranked++;
        if (win) descriptive.wins++;
        continue;
      }
      ranked++;
      if (win) wins++;
      if (t.verdict === "certified") (b.certified++, certified++);
    }
  const speedup = (peer, tier) => {
    const rs = [];
    for (const w of matrix.workloads) {
      if (w.family !== "speed") continue;
      const t = w.tiers.find((x) => x.tier === tier);
      const r = t?.cells[peer]?.cmp?.ratio;
      if (Number.isFinite(r) && r > 0) rs.push(r);
    }
    const m = median(rs);
    return { peer, tier, n: rs.length, medianRatio: m };
  };
  const mem = matrix.workloads.find((w) => w.caseId === "memory-24x-line");
  const memRaw = mem?.tiers.find((t) => t.tier === "raw") ?? mem?.tiers[0];
  const memory = memRaw
    ? ARMS.filter((a) => a !== "null").map((arm) => ({
        arm,
        heap: memRaw.cells[arm].reading?.median ?? null,
        canvas: memRaw.cells[arm].row
          ? (metricReading(memRaw.cells[arm].row, "canvasBackingBytes")?.median ?? null)
          : null,
        state: memRaw.cells[arm].state,
      }))
    : [];
  const bundle = size
    ? Object.fromEntries(
        ["everything", "charts/line", "line only"].map((k) => [k, sizeRow(size.size, k)]),
      )
    : null;
  return {
    wins,
    certified,
    ranked,
    descriptive,
    byTier,
    speedups: [
      speedup("chartjs", "polished"),
      speedup("uplot", "raw"),
      speedup("echarts-canvas", "polished"),
    ],
    memory,
    bundle,
  };
}

export function sizeRow(size, key) {
  const pair = SIZE_KEYS.find(([k]) => k === key);
  const name = pair ? pair[1] : key;
  return (
    size.rows.find((r) => r.entry === name) ??
    size.rows.find((r) => r.entry.startsWith(key + " ")) ??
    null
  );
}

function summaryLists(matrix) {
  const wins = [],
    gaps = [];
  for (const w of matrix.workloads)
    for (const t of w.tiers) {
      const cmp = t.best?.cmp;
      if (!cmp) continue;
      const r = cmp.ratio;
      const signed = cmp.source === "delta" && Number.isFinite(cmp.delta);
      if (!Number.isFinite(r) && !signed) continue;
      const item = {
        caseId: w.caseId,
        tier: t.tier,
        peer: t.best.arm,
        ratio: Number.isFinite(r) ? r : null,
        delta: signed ? cmp.delta : null,
        ci95: cmp.ci95,
        source: cmp.source,
        floorBound: t.floorBound,
        nonRanking: t.nonRanking,
        metric: w.metric,
      };
      if (["certified", "median-1"].includes(t.verdict) && item.ratio !== null) wins.push(item);
      // A signed metric (leak slope, GPU PSS) has no meaningful ratio once the peer is <= 0,
      // so a trailing cell is listed by its absolute difference instead of being dropped.
      if (t.verdict === "trailing" && (signed ? cmp.delta > 0 : r > 1 + PARITY_BAND))
        gaps.push(item);
    }
  wins.sort((a, b) => a.ratio - b.ratio || a.caseId.localeCompare(b.caseId));
  gaps.sort(
    (a, b) =>
      (a.ratio === null) - (b.ratio === null) ||
      (b.ratio ?? 0) - (a.ratio ?? 0) ||
      (b.delta ?? 0) - (a.delta ?? 0) ||
      a.caseId.localeCompare(b.caseId),
  );
  return { wins: wins.filter((x) => !x.nonRanking).slice(0, 10), gaps };
}

function phases(matrix) {
  const out = [];
  for (const id of PHASE_WORKLOADS) {
    const w = matrix.workloads.find((x) => x.caseId === id);
    if (!w) continue;
    const t = w.tiers.find((x) => x.tier === "raw") ?? w.tiers[0];
    const arms = ARMS.filter((a) => a !== "null").map((arm) => {
      const c = t.cells[arm];
      if (!c.row || !["ok", "partial"].includes(c.row.status))
        return { arm, state: c.state, reason: c.reason };
      const g = (k) => metricReading(c.row, k)?.median ?? null;
      return {
        arm,
        state: c.state,
        js: g("jsMs"),
        style: g("styleLayoutMs"),
        paint: g("paintCompositeMs"),
        main: g("mainThreadCpuMs"),
        off: g("offMainCpuMs"),
      };
    });
    out.push({ caseId: id, tier: t.tier, arms });
  }
  return out;
}

export const MEMORY_METRICS = [
  "jsHeapRetainedBytes",
  "rendererPssBytes",
  "gpuPssBytes",
  "canvasBackingBytes",
  "domNodes",
  "eventListeners",
];
export const LEAK_METRICS = [
  "leakSlopeBytesPerCycle",
  "nullControlSlopeBytesPerCycle",
  "domNodeDelta",
];
function memoryDetail(matrix) {
  return matrix.workloads
    .filter((w) => w.family === "memory")
    .map((w) => {
      const metrics = w.caseId.startsWith("leak-") ? LEAK_METRICS : MEMORY_METRICS;
      return {
        caseId: w.caseId,
        metrics,
        tiers: w.tiers.map((t) => ({
          tier: t.tier,
          nonRanking: t.nonRanking,
          arms: ARMS.filter((arm) => t.cells[arm].state !== "excluded").map((arm) => {
            const c = t.cells[arm];
            return {
              arm,
              state: c.state,
              reason: c.reason,
              values: Object.fromEntries(
                metrics.map((m) => [m, c.row ? (metricReading(c.row, m)?.median ?? null) : null]),
              ),
            };
          }),
        })),
      };
    });
}

const RETINA_METRICS = {
  speed: ["mainThreadCpuMs", "offMainCpuMs"],
  memory: ["jsHeapRetainedBytes", "rendererPssBytes", "gpuPssBytes", "canvasBackingBytes"],
};
function retina(receipt) {
  if (!receipt) return null;
  const m = buildMatrix(receipt.run);
  const arms = ARMS.filter((a) => (receipt.run.selection.arms ?? ARMS).includes(a) && a !== "null");
  return {
    profile: receipt.run.selection.profiles[0],
    dpr: receipt.run.env.profiles[receipt.run.selection.profiles[0]]?.dpr ?? null,
    workloads: m.workloads.map((w) => ({
      caseId: w.caseId,
      family: w.family,
      tiers: w.tiers.map((t) => ({
        tier: t.tier,
        verdict: t.verdict,
        metrics: RETINA_METRICS[w.family === "memory" ? "memory" : "speed"].map((metric) => ({
          metric,
          arms: arms.map((arm) => {
            const c = t.cells[arm];
            return {
              arm,
              state: c.state,
              reason: c.reason,
              value: c.row ? (metricReading(c.row, metric)?.median ?? null) : null,
            };
          }),
        })),
      })),
    })),
  };
}

function progression(desktop, baseline, current) {
  if (!baseline) return null;
  const a = baseline.run,
    b = desktop.run;
  const cohort = { spec: a.specHash === b.specHash, env: a.envHash === b.envHash };
  const comparable = cohort.spec && cohort.env;
  const base = buildMatrix(a);
  const rows = [];
  for (const w of current.workloads)
    for (const t of w.tiers) {
      const bw = base.workloads.find((x) => x.caseId === w.caseId);
      const bt = bw?.tiers.find((x) => x.tier === t.tier);
      const before = bt?.cells.axylo.reading?.median ?? null;
      const after = t.cells.axylo.reading?.median ?? null;
      let ratio = null,
        delta = null;
      // Across a spec or env change the medians are still shown, but no delta or direction.
      if (comparable && Number.isFinite(before) && Number.isFinite(after)) {
        if (before > 0 && after >= 0) ratio = after / before;
        else delta = after - before;
      }
      rows.push({
        caseId: w.caseId,
        tier: t.tier,
        metric: w.metric,
        before,
        after,
        ratio,
        delta,
        beforeVerdict: bt?.verdict ?? null,
        afterVerdict: t.verdict,
      });
    }
  return {
    baseCommit: a.axylo.commit,
    headCommit: b.axylo.commit,
    cohort,
    comparable,
    governor: { base: a.env.governor ?? null, head: b.env.governor ?? null },
    noTurbo: { base: a.env.noTurbo ?? null, head: b.env.noTurbo ?? null },
    rows,
  };
}

function refSizes(run) {
  const wl = [...new Set(run.sizes.map((s) => s.workload))];
  return wl.map((workload) => ({
    workload,
    rows: run.sizes
      .filter((s) => s.workload === workload)
      .sort(
        (x, y) =>
          TIERS.indexOf(x.tier) - TIERS.indexOf(y.tier) ||
          ARMS.indexOf(x.arm) - ARMS.indexOf(y.arm),
      ),
  }));
}

export function buildReport({
  desktop,
  retina: retinaReceipt = null,
  baseline = null,
  size = null,
}) {
  if (!desktop) throw new Error("desktop receipt is required");
  checkRole(desktop, "desktop");
  if (retinaReceipt) checkRole(retinaReceipt, "retina");
  if (baseline) checkRole(baseline, "baseline");
  if (size) validateSize(size.size, size.path);
  const run = desktop.run;
  const matrix = buildMatrix(run);
  const profile = run.env.profiles[run.selection.profiles[0]] ?? {};
  const gpu =
    /NVIDIA GeForce ([^/,)]+)/.exec(profile.renderer ?? "")?.[1]?.trim() ??
    profile.renderer ??
    null;
  const cpu = /(i[3579]-\w+)/.exec(run.env.cpu)?.[1] ?? run.env.cpu;
  const chromeMajor = /(\d+)\./.exec(run.env.chrome.version)?.[1] ?? run.env.chrome.version;
  return {
    meta: {
      commit: run.axylo.commit,
      subject: run.axylo.subject,
      runnerCommit: run.runnerCommit,
      specHash: run.specHash,
      envHash: run.envHash,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      schedule: run.sampling ?? null,
      profile: run.selection.profiles[0],
      hardware: {
        cpu,
        gpu,
        chrome: chromeMajor,
        chromeFull: run.env.chrome.version,
        governor: run.env.governor ?? null,
        noTurbo: run.env.noTurbo ?? null,
        os: run.env.os + " " + run.env.kernel,
        node: run.env.node,
      },
      packages: run.env.packages,
      issues: run.issues.length,
      statusCounts: run.cases.reduce(
        (acc, r) => ((acc[r.status] = (acc[r.status] ?? 0) + 1), acc),
        {},
      ),
    },
    matrix: matrix.workloads,
    kpis: kpis(matrix, run, size),
    summary: summaryLists(matrix),
    phases: phases(matrix),
    memory: memoryDetail(matrix),
    retina: retina(retinaReceipt),
    size: size
      ? {
          date: size.size.date,
          method: size.size.method,
          packed: size.size.packed ?? null,
          driftBytes: Number.isFinite(size.size.breakdown?.driftBytes)
            ? size.size.breakdown.driftBytes
            : null,
          rows: SIZE_KEYS.map(([k]) => ({ key: k, row: sizeRow(size.size, k) })),
          bare: size.size.rows.filter((r) => r.totalGzipBytes === 0),
          over: size.size.rows.filter((r) => r.over),
        }
      : null,
    refSizes: refSizes(run),
    progression: progression(desktop, baseline, matrix),
    inputs: [
      ["desktop", desktop],
      ["retina", retinaReceipt],
      ["baseline", baseline],
      ["size", size],
    ]
      .filter(([, v]) => v)
      .map(([role, v]) => ({ role, path: v.path, sha256: v.sha256, bytes: v.bytes })),
  };
}
