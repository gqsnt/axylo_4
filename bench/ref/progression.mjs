#!/usr/bin/env node
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { list, optionalReport, publish, compareRatios } from "./run.mjs";
import { profiles, tiers } from "./spec/v2/manifest.mjs";
import { resolveRef, root } from "./runtime/worktree.mjs";
import { parseStrict, validateRun } from "./schema/canonical.mjs";
import { pooled, random, shuffled, summarize } from "./measure/stats.mjs";

export const history = ["76084f5", "4d3d23e", "c1fba6c", "05bb6aa", "efb6822", "HEAD"];
export function mergeRounds(parts, requestedRef) {
  parts.forEach(validateRun);
  const out = structuredClone(parts[0]);
  const peers = (r) =>
    JSON.stringify(r.sizes.map((s) => [s.workload, s.arm, s.tier, s.jsSha256, s.cssSha256]));
  for (const p of parts) {
    if (
      p.envHash !== out.envHash ||
      p.specHash !== out.specHash ||
      p.runnerCommit !== out.runnerCommit ||
      p.axylo.commit !== out.axylo.commit ||
      p.axylo.distSha256 !== out.axylo.distSha256 ||
      JSON.stringify(p.selection) !== JSON.stringify(out.selection) ||
      peers(p) !== peers(out)
    )
      throw new Error("Incompatible progression blocks for " + requestedRef);
  }
  out.axylo.requestedRef = requestedRef;
  out.startedAt = parts[0].startedAt;
  out.finishedAt = parts.at(-1).finishedAt;
  out.order = parts.flatMap((p) => p.order);
  out.observations = parts.map((p) => p.observations);
  out.issues = parts.flatMap((p) => p.issues.filter((i) => i.code !== "PARTIAL"));
  const maps = parts.map((p) => new Map(p.cases.map((r) => [JSON.stringify(r.key), r])));
  for (const row of out.cases) {
    const rows = maps.map((m) => m.get(JSON.stringify(row.key)));
    const failure = rows.find((r) => !["ok", "partial"].includes(r.status));
    row.evidence.wall = rows.flatMap((r) => r.evidence.wall);
    row.evidence.trace = rows.flatMap((r) => r.evidence.trace);
    row.evidence.memory = rows.flatMap((r) => r.evidence.memory);
    if (failure) {
      row.status = failure.status;
      row.reason = failure.reason;
      row.metrics = failure.metrics;
      row.visualCheck = failure.visualCheck;
      continue;
    }
    const missing = [];
    for (const [id, m] of Object.entries(row.metrics)) {
      const blocks = rows.map((r) => r.metrics[id]);
      const samples = blocks.flatMap((m) => m.samples);
      // A round with no scheduled trace or cold pass is not missing evidence.
      const trace = [
        "mainThreadCpuMs",
        "offMainCpuMs",
        "criticalPathMs",
        "jsMs",
        "styleLayoutMs",
        "paintCompositeMs",
        "tracedOverheadRatio",
        "droppedFramePct",
      ].includes(id);
      const required =
        id === "coldSyncMountMs" ? 1 : trace ? out.sampling.traceRuns : out.sampling.runs;
      if (!samples.length || blocks.filter((b) => b.status === "ok").length !== required) {
        Object.assign(m, { samples: [], summary: null, status: "unavailable" });
        missing.push(id);
        continue;
      }
      Object.assign(m, {
        status: "ok",
        samples,
        summary:
          id === "opWallMs"
            ? pooled(row.evidence.wall.map((e) => e.operations.latencies))
            : summarize(samples),
      });
    }
    row.reason = missing.length ? "Evidence unavailable for " + missing.join(", ") : null;
    row.status = missing.length ? "partial" : "ok";
    if (row.reason) out.issues.push({ code: "PARTIAL", caseKey: row.key, message: row.reason });
  }
  out.ratios = compareRatios(out.cases, out.selection.lenses, out.spec.lenses);
  return validateRun(out);
}
async function runBlock(args, env) {
  return new Promise((ok, no) => {
    const child = spawn(process.execPath, [join(import.meta.dirname, "run.mjs"), ...args], {
      env: { ...process.env, ...env },
      stdio: "inherit",
    });
    child.once("error", no);
    child.once("exit", (c, s) => (s ? no(new Error("Revision runner signalled " + s)) : ok(c)));
  });
}
export async function main(args) {
  const { values: v } = parseArgs({
    args,
    options: {
      refs: { type: "string" },
      profile: { type: "string" },
      tiers: { type: "string" },
      arms: { type: "string" },
      only: { type: "string" },
      quick: { type: "boolean" },
      "out-dir": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) {
    console.log(
      "node bench/ref/progression.mjs [--refs " +
        history +
        "] [--profile desktop-gpu] [--tiers " +
        tiers +
        "] [--arms axylo,null] [--only caseId,...] [--quick] [--out-dir DIR]",
    );
    return;
  }
  const refs = (v.refs ?? history.join(",")).split(","),
    selection = list(v.tiers, tiers),
    profile = v.profile ?? "desktop-gpu";
  if (!Object.hasOwn(profiles, profile) || refs.some((r) => !r.trim()))
    throw new Error("Invalid progression selection");
  const resolved = await Promise.all(
    refs.map(async (ref) => ({ ref, sha: await resolveRef(ref), parts: [] })),
  );
  if (new Set(resolved.map((r) => r.sha)).size !== refs.length)
    throw new Error("Duplicate resolved revision");
  const outDir = resolve(v["out-dir"] ?? join(root, "bench/ref/results/history"));
  await mkdir(outDir, { recursive: true });
  const session = await mkdtemp(join(outDir, "session-")),
    seed = randomBytes(4).readUInt32LE(),
    rng = random(seed);
  const chronology = [];
  for (let round = 0; round < (v.quick ? 3 : 7); round++) {
    for (const rev of shuffled(resolved, rng)) {
      const path = join(session, rev.sha + "-round-" + round + ".json");
      const code = await runBlock(
        [
          "--axylo-ref",
          rev.sha,
          "--profiles",
          profile,
          "--tiers",
          selection.join(","),
          "--out",
          path,
          "--no-report",
          ...(v.arms ? ["--arms", v.arms] : []),
          ...(v.only ? ["--only", v.only] : []),
          ...(v.quick ? ["--quick"] : []),
        ],
        { AXYLO_REF_ROUND: String(round), AXYLO_REF_SEED: String(seed) },
      );
      const p = validateRun(parseStrict(await readFile(path, "utf8")));
      if (code !== 0 && !p.cases.some((r) => ["error", "timeout"].includes(r.status)))
        throw new Error("Revision runner failed with exit " + code);
      rev.parts.push(path);
      chronology.push({ round, commit: rev.sha });
    }
  }
  const paths = [];
  for (const rev of resolved) {
    const parts = await Promise.all(
      rev.parts.map(async (p) => parseStrict(await readFile(p, "utf8"))),
    );
    const result = mergeRounds(parts, rev.ref);
    result.progression = { seed, chronology };
    const path = join(session, rev.sha + ".json");
    await publish(path, JSON.stringify(result) + "\n");
    paths.push(path);
    if (result.cases.some((r) => ["error", "timeout"].includes(r.status))) process.exitCode = 1;
  }
  await optionalReport("progression", paths, join(session, "progression"));
  console.log(paths.join("\n"));
}
if (resolve(process.argv[1] ?? "") === import.meta.filename) await main(process.argv.slice(2));
