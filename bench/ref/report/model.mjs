// Turns a v3 receipt into a pre-indexed report model. Sections read it on the server;
// `client` is the compact part embedded in the page for the workload drawer.
import {
  ARMS,
  DESCRIPTIVE_METRICS,
  GROUPS,
  LENSES,
  METRICS,
  OFF_MAIN_NOISE_FLOOR_MS,
  PEERS,
  PHASES,
  UNRANKED,
  geomean,
  outcome,
  ratioLabel,
  sizeScope,
} from "./shared.mjs";

const key = (...parts) => parts.join("|");
const stat = (c, m) => {
  const metric = c?.metrics?.[m];
  if (c?.status === "partial" && metric?.status !== "ok") return null;
  const s = metric?.summary;
  if (!Number.isFinite(s?.median)) return null;
  return { v: s.median, lo: s.ci95?.[0] ?? null, hi: s.ci95?.[1] ?? null, n: s.n ?? 0 };
};

function unrankedReason(ratio, metric, ax, peer, axStat, peerStat, hoverInactive) {
  if (!ratio) return null;
  if (hoverInactive) return "hover";
  if (
    metric === "offMainCpuMs" &&
    axStat?.v < OFF_MAIN_NOISE_FLOOR_MS &&
    peerStat?.v < OFF_MAIN_NOISE_FLOOR_MS
  )
    return "noise";
  if (DESCRIPTIVE_METRICS.has(metric)) return "descriptive";
  if (ratio.motionMismatch) return "motion";
  if (ratio.n < 2) return "preview";
  if (ax?.nonRanking || peer?.nonRanking) return "control";
  return null;
}

// The recipe's API path (update() vs stream() / zoom()) may sit on the case, its recipe
// metadata, or the spec; an object form is flattened to "operation: call" pairs.
function apiPathOf(run, c, w) {
  const { arm, config } = c?.key ?? {};
  const meta = run.spec?.recipeMeta?.[arm]?.[config] ?? run.spec?.recipes?.[arm]?.[config];
  const pick = (v) => (v && typeof v === "object" && !Array.isArray(v) ? (v[arm] ?? v) : v);
  const raw =
    c?.recipe?.apiPath ??
    c?.recipeMeta?.apiPath ??
    c?.apiPath ??
    pick(meta?.apiPath?.[w?.id] ?? meta?.apiPath) ??
    pick(w?.apiPath) ??
    null;
  if (raw == null || raw === "") return null;
  if (typeof raw === "object")
    return (
      Object.entries(raw)
        .filter(([, v]) => typeof v === "string" || typeof v === "number")
        .map(([k, v]) => `${k}: ${v}`)
        .join(" · ") || null
    );
  return String(raw);
}

function primaryMetric(w) {
  if (w.operation === "leak") return "leakSlopeBytesPerCycle";
  if (w.family === "memory") return "jsHeapRetainedBytes";
  return "mainThreadCpuMs";
}

export function buildModel(run, extra = {}) {
  const retinaRun = extra.retina ?? run.retina ?? null;
  const profiles = run.selection?.profiles ?? [];
  const profile = profiles.find((p) => p !== "retina-gpu") ?? profiles[0];
  const profileDpr = (receipt, id) =>
    receipt.env?.profiles?.[id]?.dpr ?? receipt.spec?.profiles?.[id]?.dpr ?? null;
  const baselineDpr = profileDpr(run, profile);
  const retinaDpr = profileDpr(retinaRun ?? run, "retina-gpu");
  const units = run.spec?.units ?? {};
  const cases = new Map();
  for (const c of run.cases)
    if (c.key.profile === profile) cases.set(key(c.key.caseId, c.key.arm, c.key.config), c);
  const ratios = new Map();
  for (const r of run.ratios ?? [])
    if (r.key.profile === profile) ratios.set(key(r.lens, r.key.caseId, r.peer, r.metric), r);
  const sizes = new Map();
  for (const s of run.sizes ?? []) if (!sizes.has(s.artifactHash)) sizes.set(s.artifactHash, s);

  const specW = new Map((run.spec?.workloads ?? []).map((w) => [w.id, w]));
  const ids = run.selection?.caseIds ?? [...new Set(run.cases.map((c) => c.key.caseId))];
  const workloads = ids.map((id) => {
    const k = run.cases.find((c) => c.key.caseId === id)?.key ?? {};
    const w = { id, ...specW.get(id) };
    w.group ??= k.group;
    w.family ??= k.family;
    w.category ??= k.category;
    if (!w.operation && /^leak-/.test(id)) w.operation = "leak";
    w.primary = primaryMetric(w);
    return w;
  });

  const lensIds = LENSES.map((l) => l.id).filter((id) => run.spec?.lenses?.[id]);
  const selectedLenses = new Set(run.selection?.lenses ?? lensIds);
  const selectedArms = new Set(run.selection?.arms ?? Object.keys(ARMS));
  const caseArms = new Set(run.cases.map((c) => c.key.arm));
  const hasFloor = caseArms.has("svg-floor");
  const comparisonPeers = hasFloor
    ? [...PEERS, "svg-floor"].filter((p) => caseArms.has(p))
    : PEERS.filter((p) => selectedArms.has(p));
  const lens = (id) => {
    const spec = run.spec.lenses[id];
    const def = LENSES.find((l) => l.id === id);
    const peers = comparisonPeers.filter((p) => spec.recipes[p]);
    const arms = ["axylo", ...peers];
    const kind = peers.includes("svg-floor")
      ? arms.length === 2
        ? "1v1"
        : arms.length + "-way"
      : def.kind;
    return { ...def, kind, spec, peers, arms, measured: selectedLenses.has(id) };
  };
  const firstLens =
    (hasFloor &&
      lensIds.find((id) => selectedLenses.has(id) && run.spec.lenses[id].recipes["svg-floor"])) ||
    lensIds[0];
  // An arm with no case for a workload under any recipe has no adapter for it: that is
  // "out of scope", which is different from evidence that should exist but is missing.
  const implemented = new Set(run.cases.map((c) => key(c.key.caseId, c.key.arm)));
  const NO_ADAPTER = Object.freeze({
    status: "out-of-scope",
    reason: "This library has no adapter for this workload",
    stub: true,
  });
  const cell = (lensId, caseId, arm) =>
    cases.get(key(caseId, arm, run.spec.lenses[lensId].recipes[arm])) ??
    (implemented.has(key(caseId, arm)) ? null : NO_ADAPTER);

  const isHover = (w) => w.operation === "hover" || /^hover-/.test(w.id);
  function comparison(lensId, w, peer, metric, ax = cell(lensId, w.id, "axylo")) {
    const c = cell(lensId, w.id, peer);
    const st = stat(c, metric);
    const axStat = stat(ax, metric);
    const unavailable = (ax?.status === "partial" && !axStat) || (c?.status === "partial" && !st);
    const ratio = unavailable ? null : (ratios.get(key(lensId, w.id, peer, metric)) ?? null);
    const hoverInactive =
      isHover(w) && (stat(ax, "hoverActivePct")?.v === 0 || stat(c, "hoverActivePct")?.v === 0);
    const unranked = unrankedReason(ratio, metric, ax, c, axStat, st, hoverInactive);
    return {
      peer,
      cell: c,
      stat: st,
      ratio,
      hoverInactive,
      unranked,
      hollow: !!unranked,
      outcome: unranked ? "none" : outcome(ratio?.ratio),
    };
  }

  function netCpu(value, control) {
    return value == null || control == null ? null : value - control;
  }

  // One row = one workload under one lens and metric: Axylo, each peer, and Axylo / Peer.
  function row(lensId, w, metricId) {
    const metric = w.family === "memory" ? w.primary : metricId;
    const L = lens(lensId);
    const ax = cell(lensId, w.id, "axylo");
    const axStat = stat(ax, metric);
    const nullCpu =
      metric === "mainThreadCpuMs" && Object.hasOwn(L.spec.recipes, "null")
        ? (stat(cell(lensId, w.id, "null"), metric)?.v ?? null)
        : null;
    return {
      w,
      metric,
      nullCpu,
      unit: units[metric] ?? "",
      ax: { cell: ax, stat: axStat, netCpu: netCpu(axStat?.v, nullCpu) },
      peers: L.peers.map((peer) => {
        const result = comparison(lensId, w, peer, metric, ax);
        return { ...result, netCpu: netCpu(result.stat?.v, nullCpu) };
      }),
    };
  }

  // Without a metric this is the headline (each workload's primary metric); with one it is
  // the win/loss count for that metric. Unranked pairs never enter either.
  function summary(lensId, metricId = null) {
    const ranked = [];
    let excluded = 0;
    for (const w of workloads) {
      const r = row(lensId, w, metricId ?? w.primary);
      if (metricId && r.metric !== metricId) continue;
      excluded += r.peers.filter((p) => p.unranked).length;
      const ps = r.peers.filter((p) => p.outcome !== "none");
      if (ps.length) ranked.push({ w, ps });
    }
    const flat = ranked.flatMap((x) =>
      x.ps.map((p) => ({ w: x.w, peer: p.peer, r: p.ratio.ratio, outcome: p.outcome })),
    );
    const sorted = [...flat].sort((a, b) => a.r - b.r);
    return {
      ranked: ranked.length,
      leads: ranked.filter((x) => x.ps.every((p) => p.ratio.ratio < 1)).length,
      wins: flat.filter((x) => x.outcome === "win").length,
      losses: flat.filter((x) => x.outcome === "loss").length,
      excluded,
      geomean: Object.fromEntries(
        lens(lensId).peers.map((p) => [
          p,
          geomean(flat.filter((f) => f.peer === p).map((f) => f.r)),
        ]),
      ),
      overall: geomean(flat.map((f) => f.r)),
      pairs: flat.length,
      best: sorted[0] ?? null,
      worst: sorted.at(-1) ?? null,
    };
  }

  const hasConsumerSizes = [...sizes.values()].some((s) => sizeScope(s) === "consumer");
  const defaultScope = hasConsumerSizes ? "consumer" : "harness";
  // Consumer (adapter-free) artifacts are what a user ships, so they are the default when
  // the receipt has them; legacy receipts only carry harness artifacts.
  const sizeFor = (arm, config, group, scope = defaultScope) =>
    [...sizes.values()].find(
      (s) =>
        sizeScope(s) === scope &&
        s.recipes.some(
          (r) =>
            r.arm === arm && r.config === config && (r.bundleGroup ?? null) === (group ?? null),
        ),
    ) ?? null;

  // Pair the selected baseline with the Retina companion for the same arm and recipe.
  const retinaCases = retinaRun
    ? retinaRun.cases.filter((c) => c.key.profile === "retina-gpu")
    : run.cases.filter((c) => c.key.profile === "retina-gpu");
  // A companion recorded under another motion policy (e.g. animated 2.A history)
  // measures different work; pairing it would mix animated and still frames.
  const primaryMotion = run.spec?.motionPolicy ?? null;
  const retinaMotion = retinaRun ? (retinaRun.spec?.motionPolicy ?? null) : primaryMotion;
  const retinaMismatch = retinaRun !== null && retinaMotion !== primaryMotion;
  const retinaWarning = retinaMismatch
    ? `Retina companion skipped: motion policy ${retinaMotion ?? "unrecorded"} does not match primary ${primaryMotion ?? "unrecorded"}`
    : null;
  const retina = (retinaMismatch ? [] : retinaCases)
    .filter((c) => c.key.arm !== "null")
    .map((c2) => ({ c2, c1: cases.get(key(c2.key.caseId, c2.key.arm, c2.key.config)) ?? null }))
    .filter((p) => p.c1);

  const clientMetrics = [
    ...new Set([...METRICS.map((m) => m.id), ...PHASES.map((p) => p.id), "opWallMs"]),
  ];
  const client = {
    direction: "Axylo / Peer",
    profile,
    arms: Object.fromEntries(
      Object.entries(ARMS).map(([k, a]) => [k, [a.label, a.glyph, a.color]]),
    ),
    lenses: Object.fromEntries(
      lensIds.map((id) => [id, { recipes: run.spec.lenses[id].recipes, peers: lens(id).peers }]),
    ),
    units,
    workloads: workloads.map((w) => ({ id: w.id, group: w.group, primary: w.primary })),
    cells: {},
    ratios: {},
  };
  for (const [k, c] of cases) {
    if (c.key.arm === "null") continue;
    const w = workloads.find((x) => x.id === c.key.caseId);
    const m = {};
    const smp = {};
    for (const id of new Set([...clientMetrics, w?.primary])) {
      const s = stat(c, id);
      if (s) {
        m[id] = [s.v, s.lo, s.hi, s.n];
        const samples = c.metrics[id].samples;
        if (samples?.length) smp[id] = samples.slice(0, 60);
      }
    }
    const inv = c.visualCheck?.inventory;
    client.cells[k] = {
      s: c.status,
      r: c.reason ?? undefined,
      a: c.animatedByDesign || undefined,
      ap: apiPathOf(run, c, w) ?? undefined,
      m,
      smp,
      gz: sizes.get(c.artifactHash)?.totalGzipBytes,
      vc: c.visualCheck
        ? [
            c.visualCheck.status,
            !!c.visualCheck.firstWitnessValidated,
            inv?.canvases?.length ?? 0,
            inv?.canvasBackingBytes ?? 0,
            inv?.domNodes ?? null,
          ]
        : undefined,
    };
  }
  for (const [k, r] of ratios) {
    const [l, id, peer, metric] = k.split("|");
    const w = workloads.find((w) => w.id === id);
    if (!w || !run.spec?.lenses?.[l] || (!clientMetrics.includes(metric) && w.primary !== metric))
      continue;
    const pair = comparison(l, w, peer, metric);
    if (!pair.ratio) continue;
    (client.ratios[key(l, id, peer)] ??= {})[metric] = {
      v: r.ratio,
      outcome: pair.outcome,
      label: pair.unranked ? UNRANKED[pair.unranked].pill : ratioLabel(r.ratio),
      reason: pair.unranked ? UNRANKED[pair.unranked].title : undefined,
    };
  }

  const apiPaths = [];
  for (const c of cases.values()) {
    if (c.key.arm === "null") continue;
    const path = apiPathOf(
      run,
      c,
      workloads.find((x) => x.id === c.key.caseId),
    );
    if (path) apiPaths.push({ caseId: c.key.caseId, arm: c.key.arm, config: c.key.config, path });
  }

  return {
    apiPaths,
    hasConsumerSizes,
    defaultScope,
    run,
    profile,
    baselineDpr,
    retinaDpr,
    units,
    workloads,
    groups: GROUPS.filter((g) => workloads.some((w) => w.group === g.id)),
    lensIds,
    firstLens,
    legendPeers: hasFloor ? comparisonPeers : PEERS,
    lens,
    cell,
    row,
    summary,
    stat,
    sizes,
    sizeFor,
    retina,
    retinaRun,
    retinaWarning,
    dirty: [run.dirty, run.axylo?.dirty, run.env?.dirty, run.worktree?.dirty].includes(true),
    baseline: extra.baseline ?? null,
    preview: (run.sampling?.runs ?? 0) < 5,
    client,
  };
}
