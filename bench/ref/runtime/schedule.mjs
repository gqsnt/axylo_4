import { random, shuffled } from "../measure/stats.mjs";

export const caseKey = ({ profile, caseId, arm, config }) =>
  [profile, caseId, arm, config].join("/");

// The embedded catalog also lets the validator reconstruct a historical receipt's closure.
export function physicalPlan(selection, spec) {
  const cases = [];
  for (const profile of selection.profiles) {
    for (const caseId of selection.caseIds) {
      const w = spec.workloads.find((w) => w.id === caseId);
      const { support } = spec.matrix.find((r) => r.caseId === caseId);
      const used = new Set();
      for (const id of selection.lenses) {
        const lens = spec.lenses[id];
        if (lens.peer && !support.includes(lens.peer)) continue;
        for (const [arm, config] of Object.entries(lens.recipes)) {
          if (
            !selection.arms.includes(arm) ||
            !support.includes(arm) ||
            used.has(arm + "/" + config)
          )
            continue;
          used.add(arm + "/" + config);
          cases.push({
            profile,
            caseId,
            family: w.family,
            category: w.category,
            group: w.group,
            arm,
            config,
          });
        }
      }
    }
  }
  return cases;
}

export function blockedSchedule(keys, { runs, traceRuns, seed }) {
  const rng = random(seed),
    jobs = [];
  for (let rep = 0; rep < Math.max(runs, traceRuns); rep++) {
    const blocks = new Map();
    for (const key of keys) {
      const phases = [];
      if (rep === 0) phases.push("visual");
      if (key.family === "memory") {
        if (rep < runs) phases.push("memory");
      } else {
        if (rep === 0 && key.category !== "interactive") phases.push("cold");
        if (rep < runs) phases.push("wall");
        if (rep < traceRuns) phases.push("trace");
      }
      for (const phase of phases) {
        const blockId = [key.profile, key.caseId, phase, rep].join("/");
        if (!blocks.has(blockId)) blocks.set(blockId, []);
        blocks.get(blockId).push({ key, blockId, phase, rep });
      }
    }
    for (const block of shuffled([...blocks.values()], rng)) {
      // Shuffle pairs as units, then randomize which member goes first to avoid position bias.
      const pairs = new Map();
      for (const job of block) {
        const { arm, config } = job.key;
        const pair =
          arm === "axylo" && config.startsWith("match-")
            ? config.slice(6) + "/default"
            : arm + "/" + config;
        if (!pairs.has(pair)) pairs.set(pair, []);
        pairs.get(pair).push(job);
      }
      for (const pair of shuffled([...pairs.values()], rng))
        for (const job of shuffled(pair, rng)) jobs.push({ ...job, order: jobs.length });
    }
  }
  return jobs;
}
