import { test } from "vitest";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { build } from "esbuild";
import { manifest, specHash, workloads, recipes, supported } from "../spec/v3/manifest.mjs";
import { fixture, fixtures } from "../spec/v3/fixtures.mjs";
import { canonical, canonicalHash, parseStrict, validateRun } from "../schema/canonical.mjs";
import { random, shuffled, pooled, summarize, bootstrapCI, theilSen } from "../measure/stats.mjs";
import { pixelDiff } from "../measure/visual.mjs";
import { collectTrace, extractTrace } from "../measure/trace.mjs";
import { moduleCpu } from "../measure/v8.mjs";
import { admit } from "../runtime/browser.mjs";
import { root, withRevision } from "../runtime/worktree.mjs";
import { bundleGroup, bundler, packageVersions, sizeOf } from "../runtime/bundles.mjs";
import { requirements } from "../adapters/axylo-compat.mjs";
import { parseArgs } from "../run.mjs";
import { EventEmitter } from "node:events";

test("spec identifies the sealed matrix and exact measurement inputs independent of key insertion order", async () => {
  assert.equal(workloads.length, 30);
  assert.deepEqual(
    ["single", "multi", "interactive", "memory"].map(
      (k) => workloads.filter((w) => w.category === k).length,
    ),
    [20, 3, 5, 2],
  );
  assert.equal(Object.keys(manifest.profiles).length, 4);
  assert.deepEqual(recipes.uplot, ["default", "crafted"]);
  assert(Object.isFrozen(workloads[0].charts));
  assert.equal(canonical({ z: 0, a: [2, 1] }), '{"a":[2,1],"z":0}');
  assert.equal(
    specHash,
    createHash("sha256")
      .update("axylo-ref/spec/3\n" + canonical(manifest))
      .digest("hex"),
  );
  assert.equal(
    canonicalHash("spec", Object.fromEntries(Object.entries(manifest).reverse())),
    specHash,
  );
  for (const entry of manifest.inputs)
    assert.equal(
      entry.sha256,
      createHash("sha256")
        .update(await readFile(join(root, entry.path)))
        .digest("hex"),
    );
  assert.throws(() => canonical(-0));
  assert.throws(() => canonical(1.5));
  assert.throws(() => parseStrict('{"a":1,"\\u0061":2}'));
  assert.throws(() => canonical("\ud800"));
});

test("each chart and run gets fresh mutable columns and nested records; the seed reproduces the dataset", () => {
  const w = workloads.find((w) => w.id === "multi-24x-line"),
    a = fixtures(w, 13),
    b = fixtures(w, 13);
  const old = a[0].ys[0][7];
  a[0].ys[0][7] = Infinity;
  a[0].labels.push("listener");
  assert.equal(b[0].ys[0][7], old);
  assert.equal(b[0].labels.length, 3);
  assert.notEqual(a[1].ys[0].buffer, a[0].ys[0].buffer);
  assert.notEqual(fixture("line", 120, 3, 0, 14).ys[0][7], old);
  const tree = fixture("tree").axylo.data;
  tree.children[0].children.splice(0);
  assert.equal(fixture("tree").axylo.data.children[0].children.length, 12);
  for (const w of workloads.filter((w) => w.category === "single" && w.points < 100000))
    assert.equal(fixtures(w).length, 1);
});

test("linear tails, deterministic bootstrap, pooled operations and robust slope", () => {
  const s = summarize([0, 10, 20, 30, 40]);
  assert.deepEqual(
    [s.n, s.min, s.median, s.p95, s.p99, s.max, s.iqr],
    [5, 0, 20, 38, 39.6, 40, 20],
  );
  assert.deepEqual(bootstrapCI([8, 8, 8]), [8, 8]);
  assert.deepEqual(bootstrapCI([0, 1, 2], { seed: 7 }), bootstrapCI([2, 1, 0], { seed: 7 }));
  assert.deepEqual(shuffled([1, 2, 3, 4], random(17)), shuffled([1, 2, 3, 4], random(17)));
  assert.equal(pooled([[1], [10, 10, 10, 10]]).median, 10);
  assert.equal(
    theilSen([
      [0, 5],
      [2, 11],
      [4, 17],
      [6, 23],
      [7, 10000],
    ]),
    3,
  );
  assert.throws(() => summarize([NaN]));
});

test("renderer admission and grayscale screenshot oracle fail closed", () => {
  const gpu = {
    featureStatus: { "2d_canvas": "enabled", gpu_compositing: "enabled", rasterization: "enabled" },
    devices: [{ vendorId: 0x10de }],
  };
  const probe = { renderer: "ANGLE (NVIDIA, OpenGL)", dpr: 2, backing: 200, css: 100 };
  assert.doesNotThrow(() => admit("retina-gpu", gpu, probe));
  assert.throws(() => admit("desktop-gpu", gpu, probe));
  assert.throws(() => admit("retina-gpu", gpu, { ...probe, renderer: "ANGLE SwiftShader" }));
  const white = { width: 1, height: 1, data: [255, 255, 255, 255] },
    gray = { ...white, data: [100, 100, 100, 255] };
  assert.equal(pixelDiff(white, gray, { x: 0, y: 0, right: 1, bottom: 1 }), 1);
});

test("trace attribution uses exclusive thread CPU, requires target identity and rejects a lost stream", async () => {
  const base = { pid: 4, tid: 2 },
    tag = "ref";
  const mark = (suffix, ts) => ({
    ...base,
    cat: "blink.user_timing",
    name: tag + ":" + suffix,
    ph: "I",
    ts,
    tts: ts,
  });
  const slice = (name, ts, dur, tts, tdur) => ({ ...base, name, ph: "X", ts, dur, tts, tdur });
  const events = [
    { ...base, ph: "M", name: "thread_name", args: { name: "CrRendererMain" } },
    mark("start", 0),
    slice("RunTask", 1, 9000, 1, 6000),
    slice("FunctionCall", 2, 8000, 2, 4000),
    slice("Layout", 4, 3000, 4, 1250),
    mark("end", 10000),
  ];
  const m = extractTrace(events, tag);
  assert.equal(m.mainThreadCpuMs, 6);
  assert.equal(m.jsMs, 2.75);
  assert.equal(m.styleLayoutMs, 1.25);
  assert.equal(m.offMainCpuMs, null);
  assert.equal(m.criticalPathMs, null);
  assert.throws(() => extractTrace(events.slice(1), tag));
  assert.deepEqual(moduleCpu(events, "blob:unseen", tag), {
    v8CompileMs: null,
    v8EvaluateMs: null,
    v8Clock: null,
  });
  const cdp = new EventEmitter(),
    calls = [];
  cdp.send = async (name) => {
    calls.push(name);
    if (name === "Tracing.end")
      cdp.emit("Tracing.tracingComplete", { stream: "lost", dataLossOccurred: true });
  };
  await assert.rejects(
    collectTrace(cdp, async () => {}),
    /data lost/,
  );
  assert(calls.includes("IO.close"));
  assert(!calls.includes("IO.read"));
});

test("run validator checks cohort hashes, raw numeric samples and recalculated quantiles", async () => {
  const run = JSON.parse(await readFile(new URL("./v3-fixture.json", import.meta.url), "utf8"));
  assert.equal(validateRun(run), run);
  const bad = structuredClone(run);
  const row = bad.cases.find((r) => r.metrics.syncMountMs?.summary);
  row.metrics.syncMountMs.summary.median += 1;
  assert.throws(() => validateRun(bad), /quantiles/);
  assert.throws(() => validateRun({ ...run, cases: [...run.cases, ...run.cases] }), /duplicate/);
  assert.throws(() => validateRun({ ...run, envHash: "1".repeat(64) }), /envHash/);
  assert.deepEqual([parseArgs(["--quick"]).runs, parseArgs(["--quick"]).traceRuns], [3, 1]);
  assert.throws(() => parseArgs(["--only", "invented"]));
});

test("locked peer modules and detached HEAD production exports compile all browser adapters and registrations", async () => {
  assert.equal((await packageVersions()).esbuild, "0.28.2");
  await withRevision("HEAD", async (revision) => {
    const compile = bundler(revision);
    assert.equal(
      requirements({ exports: { "./style.css": 1, "./charts/line": 1 } }, "crafted", ["line"])
        .status,
      "not-in-rev",
    );
    for (const [arm, configs] of Object.entries(recipes)) {
      for (const config of configs) {
        const match = config.startsWith("match-") ? config.slice(6) : arm;
        const groups = new Map(
          workloads.filter((w) => supported(w, match)).map((w) => [bundleGroup(w), w]),
        );
        for (const [group, workload] of groups) {
          const b = await compile(config, arm, workload);
          assert(b.js.length > 0);
          assert(b.entry.includes("export {prepare}"));
          if (arm === "axylo" || arm === "uplot" || config === "crafted") assert(b.css.length > 0);
          if (config === "crafted") assert(b.css.includes(".ref-crafted"));
          if (arm === "echarts" && config === "crafted") assert(b.entry.includes("CanvasRenderer"));
          if (arm === "chartjs" && config === "crafted")
            assert(b.entry.includes("Chart.register("));
          if (arm === "axylo")
            assert(
              b.entry.includes(
                config === "default"
                  ? 'from "axylo"'
                  : 'from "axylo/charts/' + group.split("+")[0] + '"',
              ),
            );
        }
      }
    }
    const b = await compile("default", "axylo", workloads[0]);
    assert.equal(b, await compile("default", "axylo", workloads[1]));
    const bytes = sizeOf(b.js, b.css);
    assert.equal(bytes.totalBrotliBytes, bytes.jsBrotliBytes + bytes.cssBrotliBytes);
    const driver = await build({
      entryPoints: [join(root, "bench/ref/runtime/driver.mjs")],
      bundle: true,
      format: "esm",
      platform: "browser",
      write: false,
      logLevel: "silent",
      external: ["../adapters/*"],
    });
    assert(driver.outputFiles[0].text.includes("prepare"));
  });
}, 120000);
