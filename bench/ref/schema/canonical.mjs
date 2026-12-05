import { caseKey, physicalPlan } from "../runtime/schedule.mjs";
import { createHash } from "node:crypto";

export function canonical(value) {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string" && value.isWellFormed()) return JSON.stringify(value);
  if (Number.isSafeInteger(value) && !Object.is(value, -0)) return String(value);
  if (Array.isArray(value) && Object.keys(value).length === value.length) {
    return "[" + Array.from(value, canonical).join(",") + "]";
  }
  if (value && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    return (
      "{" +
      Object.keys(value)
        .sort()
        .map((key) => canonical(key) + ":" + canonical(value[key]))
        .join(",") +
      "}"
    );
  }
  throw new TypeError("Value outside canonical JSON domain");
}

// JSON.parse discards duplicate names. Check names on the lexical stream before trusting an input.
export function parseStrict(text) {
  const value = JSON.parse(text);
  const stack = [];
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}\[\]:,]|[^\s{}\[\]:,]+/g) ?? [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "{") stack.push(new Set());
    else if (t === "[") stack.push(null);
    else if (t === "}" || t === "]") stack.pop();
    else if (t.startsWith('"')) {
      const s = JSON.parse(t);
      if (!s.isWellFormed()) throw new TypeError("Lone surrogate");
      if (tokens[i + 1] === ":") {
        if (stack.at(-1).has(s)) throw new TypeError("Duplicate JSON key " + s);
        stack.at(-1).add(s);
      }
    } else if (Object.is(Number(t), -0)) throw new TypeError("Negative zero");
  }
  return value;
}
export const sha256 = (value) => createHash("sha256").update(value).digest("hex");
export function canonicalHash(domain, value) {
  return sha256("axylo-ref/" + domain + "/3\n" + canonical(value));
}
function requireValue(condition, path) {
  if (!condition) throw new TypeError("Invalid axylo-ref/run field " + path);
}
const obj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => typeof v === "string" && v.length > 0;
const hash = (v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const commit = (v) => typeof v === "string" && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/.test(v);
const nat = (v) => Number.isSafeInteger(v) && v >= 0;
const uniqueStrings = (a) => Array.isArray(a) && a.every(str) && new Set(a).size === a.length;
const finite = Number.isFinite;
export function validateRun(run) {
  requireValue(
    obj(run) && run.schema === "axylo.ref-bench.v3" && run.specVersion === 3,
    "schema/specVersion",
  );
  requireValue(hash(run.specHash) && hash(run.envHash) && commit(run.runnerCommit), "hashes");
  requireValue(obj(run.env) && canonicalHash("env", run.env) === run.envHash, "envHash");
  requireValue(run.spec?.specVersion === 3, "spec");
  requireValue(canonicalHash("spec", run.spec) === run.specHash, "specHash");
  requireValue(
    ["startedAt", "finishedAt"].every((k) => str(run[k]) && finite(Date.parse(run[k]))) &&
      Date.parse(run.finishedAt) >= Date.parse(run.startedAt),
    "timestamps",
  );
  const a = run.axylo,
    env = run.env,
    s = run.selection;
  requireValue(
    obj(a) &&
      ["requestedRef", "date", "subject", "version"].every((k) => str(a[k])) &&
      finite(Date.parse(a.date)) &&
      commit(a.commit) &&
      hash(a.distSha256),
    "axylo",
  );
  requireValue(
    ["os", "arch", "kernel", "cpu", "node"].every((k) => str(env[k])) &&
      nat(env.logicalCpus) &&
      env.logicalCpus > 0 &&
      nat(env.ramBytes) &&
      str(env.chrome?.version) &&
      obj(env.packages) &&
      Object.values(env.packages).every(str) &&
      obj(env.profiles),
    "env",
  );
  requireValue(
    obj(s) &&
      ["profiles", "lenses", "caseIds", "arms"].every(
        (k) => uniqueStrings(s[k]) && s[k].length > 0,
      ) &&
      s.lenses.every((id) => Object.hasOwn(run.spec.lenses, id)) &&
      s.arms.every((id) => run.spec.arms.includes(id) || run.spec.referenceArms?.includes(id)) &&
      s.caseIds.every((id) => run.spec.matrix.some((w) => w.caseId === id)) &&
      Object.hasOwn(run.spec.presets, s.preset),
    "selection",
  );
  for (const name of s.profiles) {
    const p = env.profiles[name];
    requireValue(
      obj(p) &&
        Array.isArray(p.args) &&
        p.args.every(str) &&
        p.dpr > 0 &&
        p.cpuRate >= 1 &&
        nat(p.viewport?.height) &&
        nat(p.viewport?.width) &&
        str(p.renderer) &&
        obj(p.featureStatus),
      "profile " + name,
    );
  }
  requireValue(
    Array.isArray(run.sizes) && Array.isArray(run.cases) && Array.isArray(run.issues),
    "rows",
  );
  const sizes = new Set(),
    recipeKeys = new Set();
  for (const r of run.sizes) {
    const scope = r.scope ?? "harness";
    requireValue(scope === "harness" || scope === "consumer", "size scope");
    requireValue(
      hash(r.jsSha256) &&
        hash(r.cssSha256) &&
        r.artifactHash === sha256(r.jsSha256 + "/" + r.cssSha256) &&
        !sizes.has(r.artifactHash),
      "artifactHash",
    );
    sizes.add(r.artifactHash);
    requireValue(
      Array.isArray(r.recipes) &&
        r.recipes.length > 0 &&
        r.recipes.every(
          ({ arm, config, bundleGroup }) =>
            str(bundleGroup) &&
            (run.spec.recipes[arm]?.includes(config) ||
              (scope === "consumer" && arm === "axylo" && config === "lean")),
        ),
      "size recipes",
    );
    for (const recipe of r.recipes) {
      const key = [scope, recipe.arm, recipe.config, recipe.bundleGroup].join("/");
      requireValue(!recipeKeys.has(key), "duplicate bundle recipe");
      recipeKeys.add(key);
    }
    requireValue(
      (r.v8Clock === null && r.v8CompileMs === null && r.v8EvaluateMs === null) ||
        ["wall", "thread"].includes(r.v8Clock),
      "v8Clock",
    );
    requireValue(
      [
        "jsMinBytes",
        "jsGzipBytes",
        "jsBrotliBytes",
        "cssGzipBytes",
        "cssBrotliBytes",
        "totalGzipBytes",
        "totalBrotliBytes",
      ].every((k) => nat(r[k])) &&
        ["v8CompileMs", "v8EvaluateMs"].every(
          (k) => r[k] === null || (finite(r[k]) && r[k] >= 0),
        ) &&
        r.totalGzipBytes === r.jsGzipBytes + r.cssGzipBytes &&
        r.totalBrotliBytes === r.jsBrotliBytes + r.cssBrotliBytes,
      "size",
    );
  }
  const expected = new Map(physicalPlan(s, run.spec).map((k) => [caseKey(k), k]));
  const keys = new Set(),
    samples = new Map();
  requireValue(Array.isArray(run.order), "order");
  for (const [index, job] of run.order.entries()) {
    const k = caseKey(job.key);
    requireValue(
      expected.has(k) &&
        job.order === index &&
        nat(job.rep) &&
        ["cold", "visual", "wall", "trace", "memory"].includes(job.phase) &&
        job.blockId === [job.key.profile, job.key.caseId, job.phase, job.rep].join("/"),
      "block order",
    );
    const id = job.blockId + "/" + k;
    requireValue(!samples.has(id), "duplicate block job");
    samples.set(id, index);
  }
  for (const row of run.cases) {
    const k = row.key,
      key = caseKey(k),
      planned = expected.get(key);
    requireValue(
      planned && ["family", "category", "group"].every((field) => k[field] === planned[field]),
      "case key",
    );
    requireValue(!keys.has(key), "duplicate " + key);
    keys.add(key);
    if (row.artifactHash !== undefined) requireValue(sizes.has(row.artifactHash), "case artifact");
    requireValue(typeof row.animatedByDesign === "boolean", "animatedByDesign");
    const requiredMetrics = run.spec.matrix.find((m) => m.caseId === k.caseId).metrics;
    requireValue(
      obj(row.metrics) &&
        requiredMetrics.length === Object.keys(row.metrics).length &&
        requiredMetrics.every((m) => Object.hasOwn(row.metrics, m)),
      "case metrics",
    );
    requireValue(
      ["ok", "partial", "out-of-scope", "unsupported", "not-in-rev", "timeout", "error"].includes(
        row.status,
      ) &&
        (row.status === "ok" ? row.reason === null : str(row.reason)) &&
        obj(row.metrics),
      "status/reason",
    );
    if (row.nonRanking !== undefined)
      requireValue(typeof row.nonRanking === "boolean", "nonRanking");
    if (row.visualCheck)
      requireValue(
        ["ok", "skipped", "failed"].includes(row.visualCheck.status) &&
          (row.visualCheck.nonBgPixels === undefined || nat(row.visualCheck.nonBgPixels)),
        "visualCheck",
      );
    for (const [id, m] of Object.entries(row.metrics)) {
      requireValue(
        m.unit === run.spec.units[id] &&
          Array.isArray(m.blocks) &&
          Array.isArray(m.samples) &&
          m.samples.every(finite),
        "samples " + id,
      );
      if (m.status === "unavailable") {
        requireValue(
          !m.blocks.length && !m.samples.length && m.summary === null && row.status !== "ok",
          "unavailable " + id,
        );
        continue;
      }
      const q = m.summary;
      requireValue(
        m.status === "ok" &&
          m.samples.length &&
          m.blocks.length &&
          new Set(m.blocks.map((b) => b.blockId)).size === m.blocks.length &&
          m.blocks.every((b) => finite(b.value) && samples.has(b.blockId + "/" + key)) &&
          q?.n === m.samples.length &&
          ["min", "median", "p95", "max", "iqr"].every((k) => finite(q[k])) &&
          q.iqr >= 0,
        "summary " + id,
      );
      const sorted = m.samples.slice().sort((a, b) => a - b);
      const at = (p) => {
        const i = (sorted.length - 1) * p;
        return sorted[Math.floor(i)] + (sorted[Math.ceil(i)] - sorted[Math.floor(i)]) * (i % 1);
      };
      requireValue(
        q.min === sorted[0] &&
          q.max === sorted.at(-1) &&
          q.median === at(0.5) &&
          q.p95 === at(0.95) &&
          (q.p99 === undefined || q.p99 === at(0.99)) &&
          q.iqr === at(0.75) - at(0.25),
        "quantiles " + id,
      );
      if (q.ci95)
        requireValue(q.ci95.length === 2 && q.ci95.every(finite) && q.ci95[0] <= q.ci95[1], "ci95");
    }
    if (["ok", "partial"].includes(row.status))
      requireValue(
        Object.values(row.metrics).some((m) => m.status === "ok"),
        "empty result",
      );
  }
  for (const key of expected.keys()) requireValue(keys.has(key), "missing case " + key);
  for (const row of run.cases) {
    const e = row.evidence,
      key = caseKey(row.key);
    requireValue(
      obj(e) && ["wall", "trace", "memory"].every((phase) => Array.isArray(e[phase])),
      "evidence",
    );
    for (const phase of ["cold", "wall", "trace", "memory"]) {
      const entries = phase === "cold" ? (e.cold ? [e.cold] : []) : e[phase];
      for (const v of entries) {
        const job = run.order[v.order];
        requireValue(
          job &&
            job.phase === phase &&
            job.rep === v.rep &&
            job.blockId === v.blockId &&
            caseKey(job.key) === key,
          "evidence block",
        );
        if (phase === "memory" && row.key.caseId === "leak-100x-line-3x120")
          requireValue(
            run.spec.protocol.checkpoints.every((n) =>
              finite(v.checkpoints[n]?.jsHeapRetainedBytes),
            ),
            "leak checkpoints",
          );
        if (phase === "trace") {
          const m = v.metrics;
          requireValue(
            hash(v.traceGzipSha256) &&
              (m.totalCpuMs === null
                ? m.mainThreadCpuMs === null || m.offMainCpuMs === null
                : finite(m.totalCpuMs) && m.totalCpuMs === m.mainThreadCpuMs + m.offMainCpuMs),
            "trace CPU",
          );
        }
      }
    }
  }
  requireValue(
    Array.isArray(run.gallery) && ["none", "inline", "sidecar"].includes(run.galleryMode),
    "gallery",
  );
  const captures = new Set();
  for (const image of run.gallery) {
    const capture = caseKey(image.key) + "/" + image.state;
    requireValue(
      !captures.has(capture) &&
        keys.has(caseKey(image.key)) &&
        ["mounted", "hover"].includes(image.state) &&
        hash(image.sha256) &&
        image.path === "evidence/" + image.sha256 &&
        ["image/png", "image/webp"].includes(image.mime) &&
        [image.width, image.height, image.bytes].every((n) => nat(n) && n > 0) &&
        typeof image.stable === "boolean" &&
        obj(image.parity) &&
        ["tooltipVisible", "guideVisible", "animatedObserved"].every(
          (k) => image.parity[k] === null || typeof image.parity[k] === "boolean",
        ),
      "gallery entry",
    );
    captures.add(capture);
    if (image.dataUri !== undefined) {
      const prefix = "data:" + image.mime + ";base64,";
      requireValue(image.dataUri.startsWith(prefix), "gallery data URI");
      const bytes = Buffer.from(image.dataUri.slice(prefix.length), "base64");
      requireValue(
        bytes.length === image.bytes && sha256(bytes) === image.sha256,
        "gallery digest",
      );
    }
  }
  requireValue(
    Array.isArray(run.bundleRatios) &&
      run.bundleRatios.every(
        (r) =>
          s.lenses.includes(r.lens) &&
          sizes.has(r.axyloArtifact) &&
          sizes.has(r.peerArtifact) &&
          uniqueStrings(r.bundleGroups) &&
          r.bundleGroups.length &&
          obj(r.costs) &&
          Object.values(r.costs).every((n) => finite(n) && n >= 0),
      ),
    "bundle ratios",
  );
  requireValue(Array.isArray(run.ratios), "ratios");
  for (const r of run.ratios) {
    const lens = run.spec.lenses[r.lens];
    requireValue(
      s.lenses.includes(r.lens) &&
        r.key.arm === "axylo" &&
        lens.recipes.axylo === r.key.config &&
        lens.recipes[r.peer] === r.peerConfig &&
        keys.has(caseKey(r.key)) &&
        keys.has(caseKey({ ...r.key, arm: r.peer, config: r.peerConfig })) &&
        str(r.metric) &&
        finite(r.ratio) &&
        r.ratio >= 0 &&
        r.speedup === (r.ratio ? 1 / r.ratio : null) &&
        nat(r.n) &&
        r.n > 0 &&
        (r.n === 1
          ? r.ci95 === null
          : Array.isArray(r.ci95) &&
            r.ci95.length === 2 &&
            r.ci95.every(finite) &&
            r.ci95[0] <= r.ci95[1]),
      "paired ratio",
    );
  }
  requireValue(
    run.issues.every((i) => str(i.code) && str(i.message)),
    "issues",
  );
  if (run.retina !== undefined) {
    requireValue(
      run.retina.selection?.profiles.includes("retina-gpu") && run.retina.retina === undefined,
      "retina",
    );
    validateRun(run.retina);
  }
  return run;
}
