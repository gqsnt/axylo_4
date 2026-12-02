#!/usr/bin/env node
import { link, mkdir, mkdtemp, readFile, rm, writeFile, access } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { parseArgs as nodeArgs } from "node:util";
import {
  manifest,
  specHash,
  protocol,
  profiles,
  tiers,
  workloads,
  arms,
  supported,
  metricIds,
  units,
} from "./spec/v2/manifest.mjs";
import { canonical, canonicalHash, sha256, validateRun } from "./schema/canonical.mjs";
import { bootstrapCI, pooled, quantile, random, shuffled, summarize } from "./measure/stats.mjs";
import { bundler, bundleGroup, packageVersions, sizeOf } from "./runtime/bundles.mjs";
import { root, resolveRef, withRevision } from "./runtime/worktree.mjs";
import { machine, launchProfile, newPage, telemetry } from "./runtime/browser.mjs";
import { startServer } from "./runtime/server.mjs";
import { collectTrace, extractTrace } from "./measure/trace.mjs";
import { visualPass } from "./measure/visual.mjs";
import { memoryPass } from "./measure/memory.mjs";
import { measureV8 } from "./measure/v8.mjs";

export const help =
  "node bench/ref/run.mjs [--profiles " +
  Object.keys(profiles) +
  "] [--tiers " +
  tiers +
  "] [--arms " +
  [...new Set(Object.values(arms).flat())] +
  "] [--only caseId,...] [--runs 7] [--warmup 2] [--trace-runs 3] [--axylo-ref HEAD] [--quick] [--no-report] [--out NEW.json]";
export function list(value, available) {
  const values = value === undefined ? available.slice() : value.split(",").map((s) => s.trim());
  if (
    !values.length ||
    values.some((v) => !available.includes(v)) ||
    new Set(values).size !== values.length
  )
    throw new Error("Invalid or duplicate selection: " + values);
  return values;
}
export function parseArgs(args) {
  const strings = ["profiles", "tiers", "arms", "only", "runs", "warmup", "trace-runs", "axylo-ref", "out"];
  const { values: v } = nodeArgs({
    args,
    options: {
      ...Object.fromEntries(strings.map((k) => [k, { type: "string" }])),
      quick: { type: "boolean" },
      "no-report": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (v.help) return { help: true };
  function count(key, fallback, min) {
    if (v[key] === undefined) return fallback;
    const n = Number(v[key]);
    if (!/^\d+$/.test(v[key]) || !Number.isSafeInteger(n) || n < min)
      throw new Error("Invalid --" + key);
    return n;
  }
  const allArms = [...new Set(Object.values(arms).flat())];
  return {
    selection: {
      profiles: list(v.profiles, Object.keys(profiles)),
      tiers: list(v.tiers, tiers),
      ...(v.arms !== undefined ? { arms: list(v.arms, allArms) } : {}),
      caseIds: list(
        v.only,
        workloads.map((w) => w.id),
      ),
    },
    runs: count("runs", v.quick ? 3 : 7, 1),
    warmup: count("warmup", v.quick ? 1 : 2, 0),
    traceRuns: count("trace-runs", v.quick ? 1 : 3, 0),
    requestedRef: v["axylo-ref"] ?? "HEAD",
    out: resolve(
      v.out ??
        join(
          root,
          "bench/ref/results/run-" + new Date().toISOString().replaceAll(":", "-") + ".json",
        ),
    ),
    report: !v["no-report"],
  };
}

export async function publish(path, data) {
  await mkdir(dirname(path), { recursive: true });
  const dir = await mkdtemp(join(dirname(path), ".ref-publish-"));
  try {
    const temp = join(dir, "payload");
    await writeFile(temp, data);
    // Atomic no-replace publication; a failed write cannot leave a valid-looking receipt.
    await link(temp, path);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
export async function optionalReport(name, paths, outBase) {
  const file = join(import.meta.dirname, "report", name + ".mjs");
  try {
    await access(file);
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
  const base = (outBase ?? paths[0]).replace(/\.json$/i, "");
  await new Promise((ok, no) => {
    const child = spawn(process.execPath, [file, ...paths, "--html", base + ".html", "--md", base + ".md"], {
      stdio: "inherit",
    });
    child.once("error", no);
    child.once("exit", (c, s) => (c === 0 ? ok() : no(new Error("Report failed: " + (s ?? c)))));
  });
  return true;
}
async function timed(fn, ms = protocol.deadlineMs) {
  let timer;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, no) => {
        timer = setTimeout(
          () =>
            no(Object.assign(new Error("Sample exceeded " + ms + " ms"), { status: "timeout" })),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
function empty(id) {
  return { unit: units[id], status: "unavailable", samples: [], summary: null };
}
function newCell(w, tier, arm, profile) {
  const key = { family: w.family, caseId: w.id, category: w.category, profile, tier, arm };
  return {
    w,
    tier,
    arm,
    row: {
      key,
      status: "ok",
      reason: null,
      nonRanking: arm === "null" || tier === "default",
      metrics: Object.fromEntries(metricIds(w).map((k) => [k, empty(k)])),
      evidence: { wall: [], trace: [], memory: [] },
    },
    blocks: {},
    absent: new Set(),
  };
}
function add(c, id, value) {
  if (!(id in c.row.metrics)) return;
  if (value === null || value === undefined) {
    c.absent.add(id);
    return;
  }
  const block = Array.isArray(value) ? value : [value];
  if (!block.length || !block.every(Number.isFinite)) throw new Error("Invalid measurement " + id);
  (c.blocks[id] ??= []).push(block);
}
function reject(c, e) {
  c.row.status = ["not-in-rev", "timeout", "unsupported"].includes(e.status)
    ? e.status
    : /Timeout|timed out/i.test(e.message)
      ? "timeout"
      : "error";
  c.row.reason = String(e.message ?? e);
}
function finish(c) {
  if (c.row.status !== "ok") return c.row;
  const missing = [];
  for (const [id, m] of Object.entries(c.row.metrics)) {
    const b = c.blocks[id];
    if (!b?.length || c.absent.has(id)) {
      missing.push(id);
      continue;
    }
    const samples = b.flat();
    Object.assign(m, {
      samples,
      status: "ok",
      summary: id === "opWallMs" ? pooled(b) : summarize(samples),
    });
  }
  if (missing.length) {
    c.row.status = missing.length === Object.keys(c.row.metrics).length ? "error" : "partial";
    c.row.reason = "Evidence unavailable for " + missing.join(", ");
  }
  return c.row;
}
async function withTarget(runtime, c, server, fn) {
  const ctx = await newPage(runtime.browser, c.row.key.profile);
  try {
    await ctx.page.goto(server.url, { timeout: protocol.deadlineMs });
    await ctx.page.waitForFunction(() => !!window.ref, {}, { timeout: protocol.deadlineMs });
    const config = { workload: c.w, arm: c.arm, tier: c.tier, seed: protocol.seed, files: c.files };
    await timed(() => ctx.page.evaluate((cfg) => window.ref.load(cfg), config));
    return await fn({ ...ctx, session: runtime.session });
  } finally {
    await ctx.context.close();
  }
}
async function operations(page, w, tag) {
  const points =
    w.operation === "hover" ? await page.evaluate(() => window.ref.hoverPoints()) : null;
  await page.evaluate((t) => {
    window.ref.startOperations(t);
    window.refStart = performance.now();
  }, tag);
  if (points) {
    for (const [index, point] of points.entries()) {
      await page.evaluate(([id, p]) => window.ref.armHover(id, p), [index + 1, point]);
      await page.mouse.move(point.x, point.y);
      await page.evaluate(() => window.ref.takeHover());
    }
  } else await page.evaluate(() => window.ref.updates());
  const result = await page.evaluate(() => ({
    ops: window.ref.endOperations(),
    wall: performance.now() - window.refStart,
  }));
  if (
    result.ops.submitted.length !== w.steps ||
    result.ops.committed.length + result.ops.coalesced.length !== w.steps
  )
    throw new Error("Operation sequence incomplete");
  result.ops.committedPerSecond = (1000 * result.ops.committed.length) / result.wall;
  result.ops.withoutMisses = !(result.ops.coalesced.length || result.ops.missed.length);
  return result;
}
async function replay(page, w, tag, traceSession) {
  await page.evaluate(() => window.ref.prepare());
  if (w.category === "interactive") await timed(() => page.evaluate(() => window.ref.mount()));
  const perform = () =>
    w.category === "interactive"
      ? operations(page, w, tag)
      : page.evaluate(async (t) => {
          const start = performance.now(),
            m = await window.ref.mount(t);
          return { metrics: m, wall: performance.now() - start };
        }, tag);
  if (traceSession) {
    const { frameTree } = await traceSession.page.send("Page.getFrameTree");
    const { events, value } = await collectTrace(traceSession.browser, () => timed(perform));
    const bytes = gzipSync(JSON.stringify({ traceEvents: events }), { level: 1 }),
      hash = sha256(bytes);
    await traceSession.save(hash, bytes);
    return { ...value, traceHash: hash, trace: extractTrace(events, tag, frameTree.frame.id) };
  }
  return timed(perform);
}
async function sample(ctx, c, phase, rep, options, save) {
  const { page, cdp, session } = ctx;
  const cycle = async () =>
    timed(() =>
      page.evaluate(async () => {
        await window.ref.prepare();
        await window.ref.mount();
        window.ref.release();
      }),
    );
  if (phase === "memory") {
    const v = await memoryPass(ctx, c.w, cycle);
    for (const [id, n] of Object.entries(v.metrics)) add(c, id, n);
    c.row.evidence.memory.push({ rep, ...v });
    return;
  }
  if (phase === "visual") {
    const check = await timed(
      () => visualPass(page, cdp, c.arm === "null", save),
      protocol.deadlineMs * 3,
    );
    c.row.visualCheck = check;
    if (check.status !== "ok")
      throw new Error("Data perturbation screenshot oracle failed for " + c.w.id);
    if (c.w.operation === "hover" && c.arm === "axylo" && c.tier === "polished") {
      const pts = await page.evaluate(() => window.ref.hoverPoints());
      const picks = [0, 0.25, 0.5, 0.75, 1].map((t) => pts[Math.round(t * (pts.length - 1))]);
      const probe = [];
      for (const p of picks) {
        await page.mouse.move(p.x, p.y);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const w = await page.evaluate(() => window.ref.hoverWitness());
        probe.push(w);
        if (!w || w.index === null || !w.tooltipVisible || w.guides !== 1)
          throw new Error("Polished hover witness failed: " + JSON.stringify(w));
      }
      check.hoverWitness = probe;
    }
    for (const [i, content] of check.inventory.content.entries()) {
      if (c.arm !== "null" && c.w.charts[i] === "line" && content.axes < 2)
        throw new Error("Content manifest: required Cartesian axes missing");
      if (
        c.arm !== "null" &&
        c.w.charts[i] === "line" &&
        c.tier === "polished" &&
        (!content.legend || content.animation === true)
      )
        throw new Error(
          "Content manifest: polished line requires a legend and disabled entrance animation",
        );
      if (c.arm === "chartjs" && c.tier === "raw" && content.animation)
        throw new Error("Content manifest: raw animation enabled");
    }
    return;
  }
  if (phase === "cold") {
    await page.evaluate(() => window.ref.prepare());
    const m = await timed(() => page.evaluate(() => window.ref.mount()));
    add(c, "coldSyncMountMs", m.syncMountMs);
    c.row.evidence.cold = m;
    return;
  }
  for (let i = 0; i < options.warmup; i++) {
    await replay(page, c.w, null, null);
    await page.evaluate(() => window.ref.release());
  }
  const v = await replay(
    page,
    c.w,
    phase === "trace" ? "ref-work" : null,
    phase === "trace" ? { browser: session, page: cdp, save } : null,
  );
  if (phase === "trace") {
    for (const [id, n] of Object.entries(v.trace)) add(c, id, n);
    c.row.evidence.trace.push({
      rep,
      wall: v.wall,
      metrics: v.trace,
      traceGzipSha256: v.traceHash,
      denominator: v.ops?.submitted.length ?? 1,
    });
  } else {
    if (v.ops) add(c, "opWallMs", v.ops.latencies);
    else {
      for (const [id, n] of Object.entries(v.metrics)) add(c, id, n);
      add(c, "domNodes", (await page.evaluate(() => window.ref.inventory())).domNodes);
    }
    c.row.evidence.wall.push({
      rep,
      wall: v.wall,
      ...(v.ops && { operations: v.ops }),
      ...(v.metrics && { metrics: v.metrics }),
    });
  }
}
export function compareRatios(cases) {
  const ratios = [];
  for (const a of cases.filter(
    (r) => r.key.arm === "axylo" && ["ok", "partial"].includes(r.status),
  )) {
    for (const b of cases.filter(
      (r) =>
        !["axylo", "null"].includes(r.key.arm) &&
        ["ok", "partial"].includes(r.status) &&
        ["caseId", "tier", "profile"].every((k) => r.key[k] === a.key[k]),
    )) {
      for (const id of [
        "mainThreadCpuMs",
        "offMainCpuMs",
        "wallFirstVisibleMs",
        "opWallMs",
        "criticalPathMs",
      ]) {
        const m = a.metrics[id],
          n = b.metrics[id];
        if (m?.status !== "ok" || n?.status !== "ok") continue;
        const blocks = (r) =>
          id === "opWallMs"
            ? r.evidence.wall.map((e) => e.operations.latencies)
            : r.metrics[id].samples;
        const av = blocks(a),
          bv = blocks(b);
        if (av.length !== bv.length || bv.flat().some((v) => v <= 0)) continue;
        const pairs = av.map((v, i) => [v, bv[i]]);
        const statistic = (p) =>
          quantile(
            p.flatMap((x) => x[0]),
            0.5,
          ) /
          quantile(
            p.flatMap((x) => x[1]),
            0.5,
          );
        ratios.push({
          key: a.key,
          peer: b.key.arm,
          metric: id,
          ratio: statistic(pairs),
          ci95: bootstrapCI(pairs, { statistic }),
          n: pairs.length,
        });
      }
    }
  }
  return ratios;
}

export async function run(options, rev) {
  const { selection } = options;
  const startedAt = new Date().toISOString(),
    runnerCommit = await resolveRef("HEAD");
  const env = await machine(await packageVersions()),
    compile = bundler(rev),
    issues = [],
    sizes = [],
    cases = [],
    order = [],
    observations = {},
    controls = [];
  const sizeStats = new Map();
  const seed = options.seed ?? randomBytes(4).readUInt32LE(),
    rng = random(seed);
  const receipts = join(dirname(options.out), "evidence");
  await mkdir(receipts, { recursive: true });
  async function save(hash, bytes) {
    const path = join(receipts, hash);
    try {
      await publish(path, bytes);
    } catch (e) {
      if (e.code !== "EEXIST" || !Buffer.from(bytes).equals(await readFile(path))) throw e;
    }
  }
  const specBytes = Buffer.from(canonical(manifest));
  await save(specHash, specBytes);
  for (const { path, sha256 } of manifest.inputs)
    await save(sha256, await readFile(join(root, path)));
  const server = await startServer();
  const compiled = new Map(),
    startup = new Map();
  try {
    for (const profile of selection.profiles) {
      const selectedArms = (tier) =>
        selection.arms ? arms[tier].filter((a) => selection.arms.includes(a)) : arms[tier];
      const cells = selection.caseIds.flatMap((id) =>
        selection.tiers.flatMap((tier) =>
          selectedArms(tier).map((arm) =>
            newCell(
              workloads.find((w) => w.id === id),
              tier,
              arm,
              profile,
            ),
          ),
        ),
      );
      const hasNullControl =
        selection.tiers.includes("raw") && (!selection.arms || selection.arms.includes("null"));
      const extraControls = hasNullControl
        ? []
        : selection.caseIds.map((id) =>
            newCell(
              workloads.find((w) => w.id === id),
              "raw",
              "null",
              profile,
            ),
          );
      const all = [...cells, ...extraControls];
      const control = all.find((c) => c.arm === "null" && c.w.operation === "leak");
      const sizeOnly = [...new Set(selection.tiers.flatMap((t) => selectedArms(t)))]
        .filter((a) => a !== "null" && a !== "echarts-svg")
        .map((arm) =>
          newCell(
            { id: "package-wide", charts: ["package-wide"], family: "speed", category: "single" },
            "package",
            arm,
            profile,
          ),
        );
      for (const c of [...all, ...sizeOnly]) {
        if (c.tier !== "package" && !supported(c.w, c.arm)) {
          reject(
            c,
            Object.assign(new Error("Outside frozen support matrix"), { status: "unsupported" }),
          );
          continue;
        }
        try {
          const group = bundleGroup(c.w),
            key = [c.tier, c.arm, group].join("/");
          const b = await compile(c.tier, c.arm, c.w);
          c.files = server.register(b);
          c.artifact = key;
          if (!compiled.has(key)) {
            compiled.set(key, b);
            const digest = b.jsHash + "/" + b.cssHash;
            if (!sizeStats.has(digest)) sizeStats.set(digest, sizeOf(b.js, b.css));
            const bytes = sizeStats.get(digest);
            sizes.push({
              workload: group,
              tier: c.tier,
              arm: c.arm,
              ...bytes,
              v8CompileMs: null,
              v8EvaluateMs: null,
              jsSha256: b.jsHash,
              cssSha256: b.cssHash,
              entry: b.entry,
            });
            await save(b.jsHash, b.js);
            if (b.css.length) await save(b.cssHash, b.css);
          }
        } catch (e) {
          reject(c, e);
          if (c.tier === "package")
            issues.push({ code: "SIZE_ERROR", message: c.arm + ": " + e.message });
        }
      }
      let runtime;
      try {
        runtime = await launchProfile(profile);
        env.profiles[profile] = runtime.record;
        observations[profile] = { cadenceMs: runtime.cadence, before: await telemetry() };
        for (const c of [...all, ...sizeOnly].filter((c) => c.row.status === "ok")) {
          if (startup.has(c.artifact)) continue;
          startup.set(c.artifact, true);
          const size = sizes.find(
            (s) => s.workload === bundleGroup(c.w) && s.tier === c.tier && s.arm === c.arm,
          );
          try {
            const m = await timed(() =>
              measureV8(runtime.browser, profile, server.url, c.files.js),
            );
            Object.assign(size, m, { v8Profile: profile });
            if (Object.values(m).includes(null))
              issues.push({
                code: "V8_UNAVAILABLE",
                message: "Cold module CPU trace ambiguous: " + c.artifact,
              });
          } catch (e) {
            issues.push({ code: "V8_ERROR", message: e.message, caseKey: c.row.key });
            if (/data lost/.test(e.message)) throw e;
          }
        }
        const roundIds =
          options.rounds ??
          Array.from({ length: Math.max(options.runs, options.traceRuns) }, (_, i) => i);
        for (const rep of roundIds) {
          const jobs = [];
          for (const c of all.filter((c) => c.row.status === "ok")) {
            if (rep === 0 || options.checkEveryRound) jobs.push([c, "visual"]);
            if (c.w.family === "memory") {
              if (rep < options.runs) jobs.push([c, "memory"]);
              continue;
            }
            if (rep === 0 && c.w.category !== "interactive") jobs.push([c, "cold"]);
            if (rep < options.runs) jobs.push([c, "wall"]);
            if (rep < options.traceRuns) jobs.push([c, "trace"]);
          }
          for (const [c, phase] of shuffled(jobs, rng)) {
            if (c.row.status !== "ok") continue;
            order.push({ rep, phase, key: c.row.key });
            let cold;
            try {
              if (phase === "cold") {
                cold = await launchProfile(profile);
                if (canonical(cold.record) !== canonical(runtime.record))
                  throw new Error("Cold profile did not match warm profile");
              }
              await withTarget(cold ?? runtime, c, server, (ctx) =>
                sample(ctx, c, phase, rep, options, save),
              );
            } catch (e) {
              reject(c, e);
            } finally {
              await cold?.close();
            }
          }
        }
        observations[profile].after = await telemetry();
      } catch (e) {
        env.profiles[profile] ??= {
          ...profiles[profile],
          renderer: "unavailable",
          featureStatus: {},
          admissionError: e.message,
        };
        issues.push({ code: "PROFILE_ERROR", message: profile + ": " + e.message });
        for (const c of all.filter((c) => c.row.status === "ok")) reject(c, e);
      } finally {
        await runtime?.close();
      }
      for (const c of all) {
        if (c.row.status === "ok") {
          if (c.row.visualCheck?.firstWitnessValidated === false)
            c.absent.add("wallFirstVisibleMs");
          for (const t of c.row.evidence.trace) {
            const w = c.row.evidence.wall.find((e) => e.rep === t.rep);
            if (w?.wall > 0) add(c, "tracedOverheadRatio", t.wall / w.wall);
          }
          if (c.w.operation === "leak") {
            const ctl = control;
            if (ctl?.row.status === "ok")
              for (const b of ctl.blocks.leakSlopeBytesPerCycle ?? [])
                add(c, "nullControlSlopeBytesPerCycle", b);
          }
        }
        const row = finish(c);
        if (extraControls.includes(c)) controls.push(row);
        else cases.push(row);
        if (["error", "timeout", "partial"].includes(row.status))
          issues.push({ code: row.status.toUpperCase(), message: row.reason, caseKey: row.key });
      }
    }
  } finally {
    await server.close();
  }
  return validateRun({
    schema: "axylo-ref/run",
    specVersion: 2,
    specHash,
    spec: manifest,
    envHash: canonicalHash("env", env),
    startedAt,
    finishedAt: new Date().toISOString(),
    axylo: rev.axylo,
    runnerCommit,
    env,
    selection,
    sizes,
    cases,
    issues,
    seed,
    order,
    observations,
    controls,
    ratios: compareRatios(cases),
    sampling: { runs: options.runs, warmup: options.warmup, traceRuns: options.traceRuns },
  });
}

export async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(help);
    return;
  }
  if (process.env.AXYLO_REF_ROUND !== undefined) {
    const n = Number(process.env.AXYLO_REF_ROUND);
    if (!Number.isSafeInteger(n) || n < 0 || n >= Math.max(options.runs, options.traceRuns))
      throw new Error("Invalid progression round");
    options.rounds = [n];
    options.checkEveryRound = true;
    options.seed = (Number(process.env.AXYLO_REF_SEED) + n) >>> 0;
  }
  const runData = await withRevision(options.requestedRef, (rev) => run(options, rev));
  await publish(options.out, JSON.stringify(runData) + "\n");
  if (options.report) await optionalReport("single", [options.out]);
  console.log(options.out + " (" + runData.cases.length + " cases)");
  if (runData.cases.some((r) => r.status === "error" || r.status === "timeout"))
    process.exitCode = 1;
}
if (resolve(process.argv[1] ?? "") === import.meta.filename) await main(process.argv.slice(2));
