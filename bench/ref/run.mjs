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
  lenses,
  presets,
  arms,
  referenceArms,
  presetArms,
  metricIds,
  units,
} from "./spec/v3/manifest.mjs";
import { canonical, canonicalHash, sha256, parseStrict, validateRun } from "./schema/canonical.mjs";
import { pairedRatio, pooled, quantile, summarize } from "./measure/stats.mjs";
import {
  bundler,
  bundleGroup,
  consumerRecipes,
  packageVersions,
  sizeRow,
} from "./runtime/bundles.mjs";
import { root, resolveRef, withRevision } from "./runtime/worktree.mjs";
import { machine, launchProfile, newPage, telemetry } from "./runtime/browser.mjs";
import { startServer } from "./runtime/server.mjs";
import { collectTrace, extractTrace } from "./measure/trace.mjs";
import { visualPass } from "./measure/visual.mjs";
import { memoryPass } from "./measure/memory.mjs";
import { physicalPlan, caseKey, blockedSchedule } from "./runtime/schedule.mjs";
import { galleryStates, galleryPass, inlineBudget, probeMissAndLeave } from "./measure/gallery.mjs";
import { generateReport } from "./report/index.mjs";
import { measureV8 } from "./measure/v8.mjs";

export const help = `node bench/ref/run.mjs [--profiles ${Object.keys(profiles)}] [--lenses ${Object.keys(lenses)}]
  [--arms ${arms}] [--preset ${Object.keys(presets).join("|")}] [--only caseId,...] [--runs 7] [--warmup 2]
  [--trace-runs 3] [--quick] [--axylo-ref HEAD] [--gallery inline|sidecar|none]
  [--retina FILE] [--baseline FILE] [--no-report] [--out NEW.json]`;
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
  const strings = [
    "profiles",
    "lenses",
    "preset",
    "arms",
    "retina",
    "baseline",
    "gallery",
    "only",
    "runs",
    "warmup",
    "trace-runs",
    "axylo-ref",
    "out",
  ];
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
  const preset = v.preset ?? "full",
    gallery = v.gallery ?? "inline";
  if (!Object.hasOwn(presets, preset)) throw new Error("Unknown --preset " + preset);
  if (!["inline", "sidecar", "none"].includes(gallery))
    throw new Error("Unknown --gallery " + gallery);
  return {
    selection: {
      preset,
      profiles: list(v.profiles ?? "desktop-gpu", Object.keys(profiles)),
      lenses: list(v.lenses, Object.keys(lenses)),
      arms: list(v.arms ?? (presetArms[preset] ?? arms).join(","), [...arms, ...referenceArms]),
      caseIds:
        v.only === undefined
          ? [...presets[preset]]
          : list(
              v.only,
              manifest.workloads.map((w) => w.id),
            ),
    },
    gallery,
    retina: v.retina && resolve(v.retina),
    baseline: v.baseline && resolve(v.baseline),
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
    const child = spawn(
      process.execPath,
      [file, ...paths, "--html", base + ".html", "--md", base + ".md"],
      {
        stdio: "inherit",
      },
    );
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
  return { unit: units[id], status: "unavailable", samples: [], blocks: [], summary: null };
}
function newCell(key) {
  const w = manifest.workloads.find((w) => w.id === key.caseId);
  return {
    w,
    config: key.config,
    arm: key.arm,
    row: {
      key,
      status: "ok",
      reason: null,
      nonRanking: key.arm === "null" || referenceArms.includes(key.arm),
      animatedByDesign:
        key.config === "default" && lenses.default.animatedByDesign.includes(key.arm),
      metrics: Object.fromEntries(metricIds(w).map((k) => [k, empty(k)])),
      evidence: { wall: [], trace: [], memory: [] },
    },
    blocks: {},
    absent: new Set(),
  };
}
function add(c, id, value, blockId = c.job.blockId) {
  if (!(id in c.row.metrics)) return;
  if (value === null || value === undefined) {
    c.absent.add(id);
    return;
  }
  const block = Array.isArray(value) ? value : [value];
  if (!block.length || !block.every(Number.isFinite)) throw new Error("Invalid measurement " + id);
  (c.blocks[id] ??= []).push({ blockId, samples: block });
}
function reject(c, e) {
  c.row.status = ["out-of-scope", "not-in-rev", "timeout", "unsupported"].includes(e.status)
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
    const blocks = b.map((b) => b.samples);
    const samples = blocks.flat();
    Object.assign(m, {
      samples,
      blocks: b.map(({ blockId, samples }) => ({ blockId, value: quantile(samples, 0.5) })),
      status: "ok",
      summary: id === "opWallMs" ? pooled(blocks) : summarize(samples),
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
    const config = {
      workload: c.w,
      arm: c.arm,
      config: c.config,
      seed: protocol.seed,
      files: c.files,
    };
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
    c.row.evidence.memory.push({ blockId: c.job.blockId, order: c.job.order, rep, ...v });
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
    if (c.w.operation === "hover" && c.arm === "axylo" && c.config === "crafted") {
      const pts = await page.evaluate(() => window.ref.hoverPoints());
      const picks = [0, 0.25, 0.5, 0.75, 1].map((t) => pts[Math.round(t * (pts.length - 1))]);
      const probe = [];
      for (const p of picks) {
        await page.mouse.move(p.x, p.y);
        await page.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
        );
        const w = await page.evaluate(() => window.ref.hoverWitness());
        probe.push(w);
        if (!w || w.index === null || !w.tooltipVisible || w.guides !== 1)
          throw new Error("Crafted hover witness failed: " + JSON.stringify(w));
      }
      check.hoverWitness = probe;
    }
    for (const [i, content] of check.inventory.content.entries()) {
      if (content.animation !== false)
        throw new Error("Content manifest: every recipe must disable entrance animation");
      if (c.arm !== "null" && c.w.charts[i] === "line" && content.axes < 2)
        throw new Error("Content manifest: required Cartesian axes missing");
      if (c.arm !== "null" && c.w.charts[i] === "line" && c.config === "crafted" && !content.legend)
        throw new Error("Content manifest: crafted line requires a legend");
    }
    return;
  }
  if (phase === "cold") {
    await page.evaluate(() => window.ref.prepare());
    const m = await timed(() => page.evaluate(() => window.ref.mount()));
    add(c, "coldSyncMountMs", m.syncMountMs);
    c.row.evidence.cold = { blockId: c.job.blockId, order: c.job.order, rep, metrics: m };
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
      blockId: c.job.blockId,
      order: c.job.order,
      wall: v.wall,
      metrics: v.trace,
      traceGzipSha256: v.traceHash,
      denominator: v.ops?.submitted.length ?? 1,
    });
  } else {
    if (v.ops) {
      add(c, "opWallMs", v.ops.latencies);
      if (c.w.operation === "hover") {
        add(c, "hoverActivePct", v.ops.hoverActivePct);
        v.ops.probes = await probeMissAndLeave(page);
      }
    } else {
      for (const [id, n] of Object.entries(v.metrics)) add(c, id, n);
      add(c, "domNodes", (await page.evaluate(() => window.ref.inventory())).domNodes);
    }
    c.row.evidence.wall.push({
      rep,
      blockId: c.job.blockId,
      order: c.job.order,
      wall: v.wall,
      ...(v.ops && { operations: v.ops }),
      ...(v.metrics && { metrics: v.metrics }),
    });
  }
}
export function compareRatios(cases, selected = Object.keys(lenses), lensDefinitions = lenses) {
  const result = [],
    byKey = new Map(cases.map((r) => [caseKey(r.key), r]));
  for (const lensId of selected) {
    const lens = lensDefinitions[lensId];
    for (const a of cases.filter(
      (r) => r.key.arm === "axylo" && r.key.config === lens.recipes.axylo,
    )) {
      for (const [peer, config] of Object.entries(lens.recipes)) {
        if (peer === "axylo" || peer === "null") continue;
        const b = byKey.get(caseKey({ ...a.key, arm: peer, config }));
        if (!b) continue;
        for (const [metric, m] of Object.entries(a.metrics)) {
          if (
            m.status !== "ok" ||
            b.metrics[metric]?.status !== "ok" ||
            ["hoverActivePct", "tracedOverheadRatio", "nullControlSlopeBytesPerCycle"].includes(
              metric,
            )
          )
            continue;
          const estimate = pairedRatio(m.blocks, b.metrics[metric].blocks);
          if (!estimate) continue;
          const mount = ["single", "multi"].includes(a.key.category);
          const animate = b.visualCheck?.perChart?.map((chart) => chart.animatedObserved);
          const motionMismatch =
            mount &&
            lens.motionMismatch &&
            b.animatedByDesign &&
            (!animate?.length || animate.some((v) => v !== false));
          result.push({
            lens: lensId,
            key: a.key,
            peer,
            peerConfig: config,
            metric,
            motionMismatch,
            ...estimate,
          });
        }
      }
    }
  }
  return result;
}

// Artifact sizes have no sampling uncertainty. V8 observations can only be compared
// when both cold imports used the same clock and profile.
export function compareBundles(sizes, selected) {
  const aliases = new Map(),
    rows = new Map();
  const alias = (scope, arm, config, group) => [scope ?? "harness", arm, config, group].join("/");
  for (const size of sizes)
    for (const r of size.recipes)
      aliases.set(alias(size.scope, r.arm, r.config, r.bundleGroup), size);
  for (const lensId of selected) {
    const { recipes } = lenses[lensId];
    for (const a of sizes) {
      for (const r of a.recipes.filter((r) => r.arm === "axylo" && r.config === recipes.axylo)) {
        for (const [peer, config] of Object.entries(recipes)) {
          if (peer === "null" || peer === "axylo") continue;
          const b = aliases.get(alias(a.scope, peer, config, r.bundleGroup));
          if (!b) continue;
          const key = [lensId, peer, a.artifactHash, b.artifactHash].join("/");
          if (!rows.has(key)) {
            const costs = {};
            for (const metric of [
              "jsGzipBytes",
              "cssGzipBytes",
              "jsBrotliBytes",
              "cssBrotliBytes",
              "totalGzipBytes",
              "totalBrotliBytes",
              "v8CompileMs",
              "v8EvaluateMs",
            ]) {
              if (
                metric.startsWith("v8") &&
                (a.v8Clock !== b.v8Clock || a.v8Profile !== b.v8Profile)
              )
                continue;
              if (Number.isFinite(a[metric]) && b[metric] > 0)
                costs[metric] = a[metric] / b[metric];
            }
            rows.set(key, {
              lens: lensId,
              peer,
              axyloArtifact: a.artifactHash,
              peerArtifact: b.artifactHash,
              bundleGroups: [],
              costs,
            });
          }
          rows.get(key).bundleGroups.push(r.bundleGroup);
        }
      }
    }
  }
  return [...rows.values()];
}

// Match the manifest's fractional DPR encoding for the canonical receipt hash.
const profileRecord = (profile, record) => ({ ...record, dpr: manifest.profiles[profile].dpr });

export async function run(options, rev) {
  const { selection } = options;
  const startedAt = new Date().toISOString(),
    runnerCommit = await resolveRef("HEAD");
  const env = await machine(await packageVersions()),
    compile = bundler(rev);
  const issues = [],
    sizes = [],
    order = [],
    observations = {},
    gallery = [];
  const seed = options.seed ?? randomBytes(4).readUInt32LE();
  const cells = physicalPlan(selection, manifest).map(newCell);
  const lookup = new Map(cells.map((c) => [caseKey(c.row.key), c]));
  const schedule = blockedSchedule(
    cells.map((c) => c.row.key),
    { ...options, seed },
  );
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
  const artifacts = new Map(),
    bundles = new Map(),
    inline = inlineBudget();
  async function registerArtifact(b) {
    const previous = artifacts.get(b.artifactHash);
    if (previous) {
      if (previous.size.scope !== b.scope) throw new Error("Ambiguous artifact scope");
      previous.size.recipes.push({ arm: b.arm, config: b.config, bundleGroup: b.group });
      return;
    }
    await save(b.jsHash, b.js);
    if (b.css.length) await save(b.cssHash, b.css);
    const size = sizeRow(b);
    artifacts.set(b.artifactHash, { size, files: server.register(b) });
    sizes.push(size);
  }
  try {
    for (const c of cells) {
      const identity = [c.arm, c.config, bundleGroup(c.w)].join("/");
      try {
        if (!bundles.has(identity)) {
          const b = await compile(c.config, c.arm, c.w);
          await registerArtifact(b);
          bundles.set(identity, b.artifactHash);
        }
        c.row.artifactHash = bundles.get(identity);
        c.files = artifacts.get(c.row.artifactHash).files;
      } catch (e) {
        reject(c, e);
      }
    }
    for (const recipe of consumerRecipes) {
      if (!selection.arms.includes(recipe.arm)) continue;
      try {
        await registerArtifact(await compile.consumer(recipe));
      } catch (e) {
        issues.push({
          code: "BUNDLE_ERROR",
          message: [recipe.arm, recipe.config, recipe.group].join("/") + ": " + e.message,
        });
      }
    }

    for (const profile of selection.profiles) {
      const cohort = cells.filter((c) => c.row.key.profile === profile);
      let runtime;
      try {
        runtime = await launchProfile(profile);
        env.profiles[profile] = profileRecord(profile, runtime.record);
        observations[profile] = { cadenceMs: runtime.cadence, before: await telemetry() };
        for (const { size, files } of artifacts.values()) {
          if (size.v8Profile !== null) continue;
          size.v8Profile = profile;
          try {
            const m = await timed(() => measureV8(runtime.browser, profile, server.url, files.js));
            Object.assign(size, m, { v8ClockSource: m.v8Clock ?? "unavailable" });
            if (m.v8CompileMs === null || m.v8EvaluateMs === null)
              issues.push({
                code: "V8_UNAVAILABLE",
                message: "Ambiguous cold import for " + size.artifactHash,
              });
          } catch (e) {
            issues.push({ code: "V8_ERROR", message: e.message });
            if (/data lost/.test(e.message)) throw e;
          }
        }
        for (const job of schedule.filter((j) => j.key.profile === profile)) {
          const c = lookup.get(caseKey(job.key));
          if (c.row.status !== "ok") continue;
          c.job = { ...job, order: order.length };
          order.push(c.job);
          let cold;
          try {
            if (job.phase === "cold") {
              cold = await launchProfile(profile);
              if (
                canonical(profileRecord(profile, cold.record)) !== canonical(env.profiles[profile])
              )
                throw new Error("Cold profile did not match warm profile");
            }
            await withTarget(cold ?? runtime, c, server, (ctx) =>
              sample(ctx, c, job.phase, job.rep, options, save),
            );
          } catch (e) {
            reject(c, e);
          } finally {
            await cold?.close();
          }
        }
        observations[profile].after = await telemetry();
      } catch (e) {
        env.profiles[profile] ??= {
          ...manifest.profiles[profile],
          renderer: "unavailable",
          featureStatus: {},
          admissionError: e.message,
        };
        issues.push({ code: "PROFILE_ERROR", message: profile + ": " + e.message });
        for (const c of cohort.filter((c) => c.row.status === "ok")) reject(c, e);
      } finally {
        await runtime?.close();
      }
      const control = cohort.find((c) => c.arm === "null" && c.w.operation === "leak");
      for (const c of cohort) {
        if (c.row.status === "ok") {
          if (c.row.visualCheck?.firstWitnessValidated === false) {
            c.absent.add("wallFirstVisibleMs");
            c.absent.add("firstDataCpuMs");
          }
          for (const t of c.row.evidence.trace) {
            const w = c.row.evidence.wall.find((e) => e.rep === t.rep);
            if (w?.wall > 0) add(c, "tracedOverheadRatio", t.wall / w.wall, t.blockId);
          }
          if (c.w.operation === "leak" && control?.row.status === "ok")
            for (const b of control.blocks.leakSlopeBytesPerCycle ?? [])
              add(c, "nullControlSlopeBytesPerCycle", b.samples, b.blockId);
        }
        const row = finish(c);
        if (row.status !== "ok")
          issues.push({ code: row.status.toUpperCase(), message: row.reason, caseKey: row.key });
      }
    }

    if (options.gallery !== "none")
      for (const profile of selection.profiles) {
        const targets = cells.filter(
          (c) => c.row.key.profile === profile && c.files && galleryStates(c.w).length,
        );
        if (!targets.length || env.profiles[profile].admissionError) continue;
        let runtime;
        try {
          runtime = await launchProfile(profile);
          for (const c of targets) {
            try {
              const entries = await withTarget(runtime, c, server, (ctx) =>
                timed(() =>
                  galleryPass(
                    ctx,
                    c.row.key,
                    galleryStates(c.w),
                    save,
                    options.gallery === "inline" ? inline : null,
                  ),
                ),
              );
              gallery.push(...entries);
            } catch (e) {
              issues.push({ code: "GALLERY_ERROR", message: e.message, caseKey: c.row.key });
            }
          }
        } catch (e) {
          issues.push({ code: "GALLERY_ERROR", message: profile + ": " + e.message });
        } finally {
          await runtime?.close();
        }
      }
  } finally {
    await server.close();
  }
  const cases = cells.map((c) => c.row);
  return validateRun({
    schema: "axylo.ref-bench.v3",
    specVersion: 3,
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
    gallery,
    galleryMode: options.gallery,
    ratios: compareRatios(cases, selection.lenses),
    bundleRatios: compareBundles(sizes, selection.lenses),
    sampling: { runs: options.runs, warmup: options.warmup, traceRuns: options.traceRuns },
  });
}

export async function main(args) {
  const options = parseArgs(args);
  if (options.help) {
    console.log(help);
    return;
  }
  const companion = async (path) =>
    path ? validateRun(parseStrict(await readFile(path, "utf8"))) : null;
  const [retina, baseline] = await Promise.all([
    companion(options.retina),
    companion(options.baseline),
  ]);
  if (retina && !retina.selection.profiles.includes("retina-gpu"))
    throw new Error("--retina receipt lacks retina-gpu profile");
  const runData = await withRevision(options.requestedRef, (rev) => run(options, rev));
  if (retina) runData.retina = retina;
  await publish(options.out, JSON.stringify(runData) + "\n");
  if (options.report) {
    const base = options.out.replace(/\.json$/i, "");
    await generateReport(runData, {
      json: options.out,
      html: base + ".html",
      md: base + ".md",
      retina,
      baseline,
      retinaPath: options.retina,
      baselinePath: options.baseline,
    });
  }
  console.log(options.out + " (" + runData.cases.length + " cases)");
  if (runData.cases.some((r) => r.status === "error" || r.status === "timeout"))
    process.exitCode = 1;
}
if (resolve(process.argv[1] ?? "") === import.meta.filename) await main(process.argv.slice(2));
