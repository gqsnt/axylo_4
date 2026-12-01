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
  return sha256("axylo-ref/" + domain + "/2\n" + canonical(value));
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
    obj(run) && run.schema === "axylo-ref/run" && run.specVersion === 2,
    "schema/specVersion",
  );
  requireValue(hash(run.specHash) && hash(run.envHash) && commit(run.runnerCommit), "hashes");
  requireValue(obj(run.env) && canonicalHash("env", run.env) === run.envHash, "envHash");
  if (run.spec) requireValue(canonicalHash("spec", run.spec) === run.specHash, "specHash");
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
      ["profiles", "tiers", "caseIds"].every((k) => uniqueStrings(s[k]) && s[k].length > 0) &&
      (s.arms === undefined || (uniqueStrings(s.arms) && s.arms.length > 0)),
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
  const sizes = new Set();
  for (const r of run.sizes) {
    const key = JSON.stringify([r.workload, r.tier, r.arm]);
    requireValue(!sizes.has(key) && [r.workload, r.tier, r.arm].every(str), "size key");
    sizes.add(key);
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
  const keys = new Set();
  for (const row of run.cases) {
    const k = row.key,
      w = run.spec?.workloads.find((w) => w.id === k.caseId);
    requireValue(
      ["speed", "memory"].includes(k.family) &&
        ["single", "multi", "interactive", "memory"].includes(k.category) &&
        (k.family === "memory") === (k.category === "memory") &&
        s.profiles.includes(k.profile) &&
        s.tiers.includes(k.tier) &&
        s.caseIds.includes(k.caseId) &&
        str(k.arm) &&
        (!s.arms || s.arms.includes(k.arm)),
      "case key",
    );
    if (run.spec)
      requireValue(
        w?.category === k.category && run.spec.arms[k.tier]?.includes(k.arm),
        "catalog key",
      );
    const key = JSON.stringify([k.profile, k.tier, k.caseId, k.arm]);
    requireValue(!keys.has(key), "duplicate " + key);
    keys.add(key);
    requireValue(
      ["ok", "partial", "unsupported", "not-in-rev", "timeout", "error"].includes(row.status) &&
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
        str(m.unit) && Array.isArray(m.samples) && m.samples.every(finite),
        "samples " + id,
      );
      if (m.status === "unavailable") {
        requireValue(
          !m.samples.length && m.summary === null && row.status !== "ok",
          "unavailable " + id,
        );
        continue;
      }
      const q = m.summary;
      requireValue(
        m.status === "ok" &&
          m.samples.length &&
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
  for (const profile of s.profiles)
    for (const tier of s.tiers)
      for (const id of s.caseIds) {
        if (run.spec)
          for (const arm of run.spec.arms[tier].filter((a) => !s.arms || s.arms.includes(a)))
            requireValue(
              keys.has(JSON.stringify([profile, tier, id, arm])),
              "missing case " + id + "/" + arm,
            );
        else
          requireValue(
            run.cases.some(
              (r) => r.key.profile === profile && r.key.tier === tier && r.key.caseId === id,
            ),
            "missing case " + id,
          );
      }
  requireValue(
    run.issues.every((i) => str(i.code) && str(i.message)),
    "issues",
  );
  return run;
}
