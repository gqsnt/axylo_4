import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { parseArgs, compareRatios, compareBundles } from "../run.mjs";
import { manifest, workloads, supported } from "../spec/v3/manifest.mjs";
import { caseKey, blockedSchedule, physicalPlan } from "../runtime/schedule.mjs";
import { pairedRatio } from "../measure/stats.mjs";
import { moduleCpu } from "../measure/v8.mjs";
import { extractTrace } from "../measure/trace.mjs";
import { galleryStates, inlineBudget } from "../measure/gallery.mjs";
import { validateRun } from "../schema/canonical.mjs";

const plan = (...args) => physicalPlan(parseArgs(args).selection, manifest);
const countBy = (values, field) =>
  Object.fromEntries([...Map.groupBy(values, (v) => v[field])].map(([k, v]) => [k, v.length]));
const fixture = JSON.parse(readFileSync(new URL("./v3-fixture.json", import.meta.url), "utf8"));

describe("Bench v3 physical case plan", () => {
  it("plans the desktop cohort exactly once per supported recipe and workload", () => {
    const keys = plan();
    expect(keys).toHaveLength(267);
    expect(new Set(keys.map(caseKey)).size).toBe(267);
    expect(new Set(keys.map((k) => k.profile))).toEqual(new Set(["desktop-gpu"]));
    expect(countBy(keys, "arm")).toEqual({
      axylo: 119,
      uplot: 20,
      chartjs: 38,
      echarts: 60,
      null: 30,
    });
    expect(countBy(workloads, "group")).toEqual({
      "core-cartesian": 7,
      polar: 5,
      specialty: 8,
      dashboards: 3,
      interactive: 5,
      memory: 2,
    });
    expect(
      countBy(
        keys.filter((k) => k.arm === "axylo"),
        "config",
      ),
    ).toEqual({
      default: 30,
      crafted: 30,
      "match-uplot": 10,
      "match-chartjs": 19,
      "match-echarts": 30,
    });
  });

  it.each([
    ["default", { axylo: 30, uplot: 10, chartjs: 19, echarts: 30, null: 30 }],
    ["match-uplot", { axylo: 10, uplot: 10 }],
    ["match-chartjs", { axylo: 19, chartjs: 19 }],
    ["match-echarts", { axylo: 30, echarts: 30 }],
    ["crafted", { axylo: 30, uplot: 10, chartjs: 19, echarts: 30, null: 30 }],
  ])("%s closes over the supported recipes", (lens, expected) => {
    const keys = plan("--lenses", lens);
    expect(countBy(keys, "arm")).toEqual(expected);
    for (const k of keys) {
      expect(k.config).toBe(
        k.arm === "axylo" ? lens : lens === "crafted" && k.arm !== "null" ? "crafted" : "default",
      );
      expect(
        supported(
          workloads.find((w) => w.id === k.caseId),
          k.arm,
        ),
      ).toBe(true);
    }
  });

  it("reuses the same physical peer when adding a lens", () => {
    const keys = plan("--lenses", "default,match-uplot");
    const peers = keys.filter((k) => k.arm === "uplot");
    expect(peers).toHaveLength(10);
    expect(peers.map(caseKey)).toEqual(
      plan("--lenses", "match-uplot", "--arms", "uplot").map(caseKey),
    );
  });

  it("includes mount comparisons in every lens without a motion mismatch", () => {
    for (const lens of Object.values(manifest.lenses)) {
      expect(lens).toMatchObject({
        entry: "animations disabled",
        animatedByDesign: [],
        motionMismatch: false,
        motionPolicy: manifest.motionPolicy,
      });
    }
    const ratios = compareRatios(fixture.cases).filter((r) => r.key.category === "single");
    expect(new Set(ratios.map((r) => r.lens))).toEqual(new Set(Object.keys(manifest.lenses)));
    expect(ratios.filter((r) => r.motionMismatch)).toEqual([]);
  });

  it("resolves presets, workload overrides, profiles and quick repetitions", () => {
    for (const [preset, n] of [
      ["pilot", 4],
      ["core", 12],
      ["full", 30],
    ]) {
      expect(new Set(plan("--preset", preset).map((k) => k.caseId)).size).toBe(n);
    }
    const opts = parseArgs(["--preset", "pilot", "--only", "graph-40", "--quick"]);
    expect(opts.selection.caseIds).toEqual(["graph-40"]);
    expect([opts.runs, opts.warmup, opts.traceRuns, opts.gallery]).toEqual([3, 1, 1, "inline"]);
    expect(plan("--profiles", "retina-gpu,desktop-gpu")).toHaveLength(534);
    expect(() => parseArgs(["--lenses", "unknown"])).toThrow();
  });

  it("shuffles complete contiguous workload blocks, keeping each match beside its reused peer", () => {
    const opts = { runs: 2, traceRuns: 2, seed: 17 };
    const keys = plan("--preset", "pilot");
    const jobs = blockedSchedule(keys, opts);
    expect(jobs).toEqual(blockedSchedule(keys, opts));
    const seen = new Set(),
      blocks = Map.groupBy(jobs, (j) => j.blockId);
    for (const [id, block] of blocks) {
      const first = block[0];
      expect(id).toBe([first.key.profile, first.key.caseId, first.phase, first.rep].join("/"));
      expect(block.at(-1).order - first.order + 1).toBe(block.length);
      for (const j of block) {
        expect(seen.has(id + "/" + caseKey(j.key))).toBe(false);
        seen.add(id + "/" + caseKey(j.key));
        if (!j.key.config.startsWith("match-")) continue;
        const peer = block.find(
          (p) => p.key.arm === j.key.config.slice(6) && p.key.config === "default",
        );
        expect(Math.abs(peer.order - j.order)).toBe(1);
      }
    }
    const order = (rep) =>
      jobs.filter((j) => j.rep === rep && j.phase === "wall").map((j) => caseKey(j.key));
    expect(order(0)).not.toEqual(order(1));
  });

  it("pairs by block identity and estimates Axylo cost divided by peer cost", () => {
    const blocks = (v) => v.map(([blockId, value]) => ({ blockId, value }));
    const a = blocks([
        ["a", 2],
        ["b", 4],
        ["only-A", 99],
      ]),
      b = blocks([
        ["b", 8],
        ["only-B", 1],
        ["a", 4],
      ]);
    expect(pairedRatio(a, b)).toEqual({ ratio: 0.5, speedup: 2, ci95: [0.5, 0.5], n: 2 });
    expect(pairedRatio(blocks([["a", 6]]), b)).toEqual({
      ratio: 1.5,
      speedup: 2 / 3,
      ci95: null,
      n: 1,
    });
    expect(pairedRatio(a, blocks([["x", 3]]))).toBeNull();
  });
});

it("attributes both trace windows on the thread clock, retaining missing CPU evidence", () => {
  const base = { pid: 4, tid: 2 },
    tag = "measure";
  const mark = (suffix, ts) => ({
    ...base,
    cat: "blink.user_timing",
    name: tag + ":" + suffix,
    ph: "I",
    ts,
    tts: ts,
  });
  const task = (tid, name, ts, dur) => ({
    pid: 4,
    tid,
    name,
    ph: "X",
    ts,
    tts: ts,
    dur,
    tdur: dur,
  });
  const events = [
    { ...base, ph: "M", name: "thread_name", args: { name: "CrRendererMain" } },
    { ...base, tid: 3, ph: "M", name: "thread_name", args: { name: "Compositor" } },
    mark("start", 0),
    mark("end", 15000),
    task(2, "RunTask", 0, 12000),
    task(2, "FunctionCall", 0, 5000),
    task(2, "Layout", 1000, 2000),
    task(2, "Paint", 5500, 1000),
    task(3, "RunTask", 100, 900),
  ];
  const interactive = extractTrace(events, tag);
  expect(interactive).toMatchObject({
    jsMs: 3,
    styleLayoutMs: 2,
    paintCompositeMs: 1,
    otherMainMs: 6,
    mainThreadCpuMs: 12,
    offMainCpuMs: 0.9,
    totalCpuMs: 12.9,
    firstDataCpuMs: null,
  });
  const mount = extractTrace(
    [...events, mark("first-data", 2000), mark("settled-frame", 8000)],
    tag,
  );
  expect(mount).toMatchObject({
    jsMs: 3,
    styleLayoutMs: 2,
    paintCompositeMs: 1,
    otherMainMs: 2,
    mainThreadCpuMs: 8,
    firstDataCpuMs: 2,
    totalCpuMs: 8.9,
  });
  const v8 = [
    ...events,
    { ...task(2, "v8.compileModule", 10, 50), args: { url: "blob:verified" } },
    task(2, "v8.evaluateModule", 60, 20),
  ];
  expect(moduleCpu(v8, "blob:verified", tag)).toMatchObject({
    v8Clock: "thread",
    v8CompileMs: 0.05,
    v8EvaluateMs: 0.02,
  });
  delete v8.at(-1).tdur;
  expect(moduleCpu(v8, "blob:verified", tag).v8Clock).toBe("wall");
});

it("validates the frozen full receipt, companions, block estimates and visual evidence", () => {
  expect(validateRun(fixture)).toBe(fixture);
  expect(fixture.cases).toHaveLength(267);
  expect(fixture.retina.selection.profiles).toContain("retina-gpu");
  expect(fixture.ratios).toEqual(
    compareRatios(fixture.cases, fixture.selection.lenses, fixture.spec.lenses),
  );
  expect(new Set(fixture.ratios.map((r) => r.lens))).toEqual(new Set(Object.keys(manifest.lenses)));
  expect(fixture.ratios.some((r) => r.motionMismatch)).toBe(true);
  expect(
    fixture.ratios
      .filter((r) => r.key.category === "interactive" || r.lens === "crafted")
      .every((r) => !r.motionMismatch),
  ).toBe(true);
  for (const status of ["timeout", "out-of-scope"])
    expect(fixture.cases.filter((r) => r.status === status)).toHaveLength(1);
  const memory = fixture.cases.filter((r) => r.key.caseId === "memory-24x-line");
  expect(memory.some((r) => r.metrics.canvasBackingBytes.summary.median === 0)).toBe(true);
  expect(memory.some((r) => r.metrics.rendererPssBytes.summary.median < 0)).toBe(true);
  expect(
    Object.keys(
      fixture.cases.find((r) => r.key.caseId.startsWith("leak-")).evidence.memory[0].checkpoints,
    ).map(Number),
  ).toEqual([0, 10, 25, 50, 75, 100]);
  expect(fixture.bundleRatios).toEqual(compareBundles(fixture.sizes, fixture.selection.lenses));
  for (const r of fixture.bundleRatios) {
    const bytes = (hash) => fixture.sizes.find((s) => s.artifactHash === hash).totalGzipBytes;
    expect(r.costs.totalGzipBytes).toBe(bytes(r.axyloArtifact) / bytes(r.peerArtifact));
  }
  expect(fixture.gallery.filter((r) => r.dataUri)).toHaveLength(4);
  expect(new Set(fixture.sizes.map((s) => s.artifactHash)).size).toBe(fixture.sizes.length);
  expect(() => validateRun({ ...fixture, cases: fixture.cases.slice(1) })).toThrow(/missing case/);
  expect(() => validateRun({ ...fixture, gallery: [{ ...fixture.gallery[0], bytes: 1 }] })).toThrow(
    /digest/,
  );
});

it("selects gallery targets and falls back to sidecars at the inline byte budget", () => {
  expect(workloads.filter((w) => galleryStates(w).includes("mounted"))).toHaveLength(22);
  expect(
    workloads
      .filter((w) => galleryStates(w).includes("hover"))
      .map((w) => w.id)
      .sort(),
  ).toEqual(["hover-1x100k", "hover-3x120-multi", "line-3x120"]);
  const encode = inlineBudget(26);
  expect(encode(Buffer.from("abc"), "image/png")).toBe("data:image/png;base64,YWJj");
  expect(encode(Buffer.from("abc"), "image/png")).toBeNull();
});

it("captures the original chart after settling, then captures a trusted-move hover on its datum", async () => {
  const { galleryPass } = await import("../measure/gallery.mjs");
  const { vi } = await import("vitest");
  const images = fixture.gallery.filter((g) => g.key.arm === "axylo");
  const frames = images.map((g) => Buffer.from(g.dataUri.split(",")[1], "base64"));
  const events = [],
    saved = [];
  let hovering = false;
  const ref = {
    prepare(alternate) {
      events.push(["prepare", alternate]);
    },
    mount: async () => {
      events.push(["mount"]);
    },
    firstWitness: () => true,
    hoverPoints: () => [{ x: 41, y: 29 }],
    parity: () => ({ ...images[Number(hovering)].parity }),
  };
  vi.stubGlobal("window", { ref });
  vi.stubGlobal("requestAnimationFrame", (fn) => fn(0));
  const page = {
    evaluate: (fn) => fn(),
    locator: () => ({
      first: () => ({ boundingBox: () => ({ x: 0, y: 0, width: 24, height: 12 }) }),
    }),
    screenshot: () => frames[Number(hovering)],
    mouse: {
      move(x, y) {
        events.push(["move", x, y]);
        hovering = true;
      },
    },
  };
  try {
    const captures = await galleryPass(
      { page },
      images[0].key,
      ["mounted", "hover"],
      (hash, bytes) => saved.push([hash, bytes.length]),
      inlineBudget(0),
    );
    expect(events).toEqual([["prepare", false], ["mount"], ["move", 41, 29]]);
    expect(saved).toEqual(images.map((g) => [g.sha256, g.bytes]));
    expect(captures.map((g) => [g.state, g.stable, g.width, g.height, g.dataUri])).toEqual([
      ["mounted", true, 24, 12, undefined],
      ["hover", true, 24, 12, undefined],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});

it("plans the opt-in zoom stress pair on a calibrated fractional DPR", async () => {
  const { profiles } = await import("../spec/v3/manifest.mjs");
  const { fixtures } = await import("../spec/v3/fixtures.mjs");
  expect(profiles["laptop-gpu"]).toEqual({
    ...profiles["desktop-gpu"],
    dpr: 1.5,
    label: "NVIDIA ANGLE OpenGL, DPR 1.5",
  });
  const keys = plan(
    "--preset",
    "stress",
    "--profiles",
    "laptop-gpu",
    "--arms",
    "axylo",
    "--lenses",
    "default",
  );
  expect(keys.map((k) => [k.caseId, k.profile])).toEqual([
    ["zoom-5x50k", "laptop-gpu"],
    ["zoom-1x100k-gaps", "laptop-gpu"],
  ]);
  for (const [i, key] of keys.entries()) {
    const w = manifest.workloads.find((w) => w.id === key.caseId);
    expect(w).toMatchObject({ operation: "zoom", steps: 60 });
    const [f] = fixtures(w);
    expect(f.ys.length).toBe(i === 0 ? 5 : 1);
    expect(f.x.length).toBe(i === 0 ? 50000 : 100000);
    for (const y of f.ys) {
      expect(y.length).toBe(f.x.length);
      expect(
        y.every((v, i) =>
          w.id === "zoom-1x100k-gaps" && i % 10 === 7 ? Number.isNaN(v) : Number.isFinite(v),
        ),
      ).toBe(true);
    }
  }
});

it("selects either stress workload directly with --only", () => {
  for (const id of manifest.presets.stress)
    expect(parseArgs(["--only", id]).selection.caseIds).toEqual([id]);
});

it("pairs seven hover repetitions and crosses stroke width and snapping at fractional DPR", async () => {
  const { probePlan, summarizeRuns } = await import("../measure/c8-probes.mjs");
  const plan = probePlan(["snap", "hover", "stream", "leak"]);
  expect(plan.filter((c) => c.probe === "hover").map((c) => c.n)).toEqual([7, 7, 7, 7]);
  expect(
    plan.filter((c) => c.probe === "snap" && c.dpr === 1.5).map((c) => [c.width, c.snap]),
  ).toEqual([
    [2, false],
    [2, true],
    [0.66, false],
    [0.66, true],
  ]);
  expect(plan.filter((c) => c.probe === "stream")).toHaveLength(4);
  expect(plan.filter((c) => c.probe === "leak")).toHaveLength(3);
  expect(summarizeRuns([0, 2, 4, 6, 8].map((x) => ({ x })))).toEqual({
    x: { median: 4, iqr: 4, n: 5 },
  });
});
