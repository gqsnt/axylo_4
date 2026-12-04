// Turns a v3 receipt into a pre-indexed report model. Sections read it on the server;
// `client` is the compact part embedded in the page for the workload drawer.
import { ARMS, GROUPS, LENSES, METRICS, PEERS, PHASES, geomean } from "./shared.mjs";

const key = (...parts) => parts.join("|");
const stat = (c, m) => {
  const s = c?.metrics?.[m]?.summary;
  if (!s || typeof s.median !== "number") return null;
  return { v: s.median, lo: s.ci95?.[0] ?? null, hi: s.ci95?.[1] ?? null, n: s.n ?? 0 };
};

function primaryMetric(w) {
  if (w.operation === "leak") return "leakSlopeBytesPerCycle";
  if (w.family === "memory") return "jsHeapRetainedBytes";
  return "mainThreadCpuMs";
}

export function buildModel(run, extra = {}) {
  const retinaRun = extra.retina ?? run.retina ?? null;
  const profiles = run.selection?.profiles ?? [];
  const profile = profiles.find((p) => p !== "retina-gpu") ?? profiles[0];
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
  const lens = (id) => {
    const spec = run.spec.lenses[id];
    const def = LENSES.find((l) => l.id === id);
    const peers = PEERS.filter((p) => spec.recipes[p] && selectedArms.has(p));
    return { ...def, spec, peers, arms: ["axylo", ...peers], measured: selectedLenses.has(id) };
  };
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

  // One row = one workload under one lens and metric: Axylo, each peer, and Axylo / Peer.
  function row(lensId, w, metricId) {
    const metric = w.family === "memory" ? w.primary : metricId;
    const L = lens(lensId);
    const ax = cell(lensId, w.id, "axylo");
    return {
      w,
      metric,
      unit: units[metric] ?? "",
      ax: { cell: ax, stat: stat(ax, metric) },
      peers: L.peers.map((peer) => {
        const c = cell(lensId, w.id, peer);
        const r = ratios.get(key(lensId, w.id, peer, metric)) ?? null;
        return {
          peer,
          cell: c,
          stat: stat(c, metric),
          ratio: r,
          hollow: !!r && (r.motionMismatch || r.n < 2 || !!ax?.nonRanking),
        };
      }),
    };
  }

  function summary(lensId) {
    const ranked = [];
    for (const w of workloads) {
      const r = row(lensId, w, w.primary);
      const ps = r.peers.filter((p) => p.ratio && !p.ratio.motionMismatch && p.ratio.ratio > 0);
      if (ps.length) ranked.push({ w, ps });
    }
    const flat = ranked.flatMap((x) =>
      x.ps.map((p) => ({ w: x.w, peer: p.peer, r: p.ratio.ratio })),
    );
    const sorted = [...flat].sort((a, b) => a.r - b.r);
    return {
      ranked: ranked.length,
      leads: ranked.filter((x) => x.ps.every((p) => p.ratio.ratio < 1)).length,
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

  const sizeFor = (arm, config, group) =>
    [...sizes.values()].find((s) =>
      s.recipes.some((r) => r.arm === arm && r.config === config && r.bundleGroup === group),
    ) ?? null;

  // Retina pairs a 1x case with the DPR 2 companion case of the same arm and config.
  const retinaCases = retinaRun
    ? retinaRun.cases.filter((c) => c.key.profile === "retina-gpu")
    : run.cases.filter((c) => c.key.profile === "retina-gpu");
  const retina = retinaCases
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
    for (const id of new Set([...clientMetrics, w?.primary])) {
      const s = stat(c, id);
      if (s) m[id] = [s.v, s.lo, s.hi, s.n];
    }
    const inv = c.visualCheck?.inventory;
    client.cells[k] = {
      s: c.status,
      r: c.reason ?? undefined,
      a: c.animatedByDesign || undefined,
      m,
      smp: (c.metrics?.[w?.primary]?.samples ?? []).slice(0, 60),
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
    if (!clientMetrics.includes(metric) && workloads.find((w) => w.id === id)?.primary !== metric)
      continue;
    (client.ratios[key(l, id, peer)] ??= {})[metric] = [
      r.ratio,
      r.ci95?.[0] ?? null,
      r.ci95?.[1] ?? null,
      r.n,
      r.motionMismatch ? 1 : 0,
    ];
  }

  return {
    run,
    profile,
    units,
    workloads,
    groups: GROUPS.filter((g) => workloads.some((w) => w.group === g.id)),
    lensIds,
    lens,
    cell,
    row,
    summary,
    stat,
    sizes,
    sizeFor,
    retina,
    retinaRun,
    baseline: extra.baseline ?? null,
    preview: (run.sampling?.runs ?? 0) < 5,
    client,
  };
}
