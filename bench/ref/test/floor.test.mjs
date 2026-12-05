import { describe, expect, it } from "vitest";
import { build } from "esbuild";
import { join } from "node:path";
import { floorMarkup, floorKinds, prepare } from "../adapters/svg-floor.mjs";
import {
  catalogExtKinds,
  catalogExtWorkloads,
  manifest,
  presets,
  supported,
  workloads,
} from "../spec/v3/manifest.mjs";
import { fixture, fixtures } from "../spec/v3/fixtures.mjs";
import { parseArgs } from "../run.mjs";
import { canonicalHash, validateRun } from "../schema/canonical.mjs";
import { physicalPlan } from "../runtime/schedule.mjs";
import receipt from "./v3-fixture.json" with { type: "json" };

const box = { width: 720, height: 360 };
const byId = (id) => manifest.workloads.find((w) => w.id === id);

describe("svg-floor reference arm", () => {
  it("bundles as a standalone browser module", async () => {
    const out = await build({
      entryPoints: [join(import.meta.dirname, "../adapters/svg-floor.mjs")],
      bundle: true,
      format: "esm",
      write: false,
      platform: "browser",
    });
    expect(out.errors).toEqual([]);
    expect(out.outputFiles[0].text).toContain("prepare");
  });
  it.each(floorKinds)("draws %s as one well-formed SVG with marks", (kind) => {
    const w = workloads.find((x) => x.charts.length === 1 && x.charts[0] === kind);
    const [fix] = fixtures(w);
    const svg = floorMarkup(fix, box.width, box.height);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="360"')).toBe(
      true,
    );
    expect(svg.endsWith("</svg>")).toBe(true);
    expect(svg).toMatch(/<(path|rect|circle) /);
    expect(svg).not.toMatch(/NaN|undefined|Infinity/);
  });
  it("draws line-1x1m with at most a few points per pixel column", () => {
    const svg = floorMarkup(fixture("line", 1_000_000, 1), box.width, box.height);
    // Min/max decimation: at most two vertices per sampled column of the 672 px plot.
    expect((svg.match(/[ML]/g) ?? []).length).toBeLessThanOrEqual(2 * (672 + 2));
  });
  it("returns out-of-scope for kinds it has no floor for", () => {
    for (const kind of ["radar", "gauge", "funnel", "sunburst", "tree", "bubble"]) {
      expect(prepare(null, { kind }, "default", box)).toEqual({
        status: "out-of-scope",
        reason: "svg-floor has no " + kind,
      });
      expect(supported({ charts: [kind] }, "svg-floor")).toBe(false);
    }
  });
  it("is opt-in: default arms are unchanged and --preset floor selects axylo vs svg-floor", () => {
    expect(manifest.arms).toEqual(["axylo", "uplot", "chartjs", "echarts", "null"]);
    expect(parseArgs([]).selection.arms).toEqual(manifest.arms);
    expect(parseArgs(["--preset", "floor"]).selection.arms).toEqual(["axylo", "svg-floor"]);
    expect(parseArgs(["--arms", "axylo,svg-floor"]).selection.arms).toEqual(["axylo", "svg-floor"]);
    for (const id of presets.floor) expect(supported(byId(id), "svg-floor")).toBe(true);
  });
  it("validates a floor receipt with both ranking and reference arms", () => {
    const { selection } = parseArgs(["--preset", "floor"]);
    const { axylo, env, envHash, finishedAt, runnerCommit, schema, startedAt } = receipt;
    const cases = physicalPlan(selection, manifest).map((key) => ({
      key,
      status: "error",
      reason: "Fixture has no samples",
      animatedByDesign: false,
      metrics: Object.fromEntries(
        manifest.matrix
          .find((m) => m.caseId === key.caseId)
          .metrics.map((id) => [
            id,
            {
              unit: manifest.units[id],
              status: "unavailable",
              samples: [],
              blocks: [],
              summary: null,
            },
          ]),
      ),
      evidence: { wall: [], trace: [], memory: [] },
    }));
    expect(cases.some(({ key }) => key.arm === "svg-floor")).toBe(true);
    const run = {
      schema,
      specVersion: 3,
      spec: manifest,
      specHash: canonicalHash("spec", manifest),
      axylo,
      env,
      envHash,
      finishedAt,
      runnerCommit,
      startedAt,
      selection,
      cases,
      sizes: [],
      issues: [],
      order: [],
      gallery: [],
      galleryMode: "none",
      ratios: [],
      bundleRatios: [],
    };
    expect(validateRun(run)).toBe(run);
    expect(() => validateRun({ ...run, selection: { ...selection, arms: ["unknown"] } })).toThrow(
      /selection/,
    );
  });
});

describe("benchmark tiers", () => {
  it("probe is the fixed fast subset", () => {
    expect(presets.probe).toEqual([
      "line-3x120",
      "line-1x1m",
      "hover-3x120-multi",
      "zoom-1x100k",
      "stream-w600",
    ]);
    for (const id of presets.probe) expect(byId(id)).toBeDefined();
  });
  it("floor spans Cartesian, polar, grid, hierarchy, flow, network and parallel", () => {
    const kinds = new Set(presets.floor.map((id) => byId(id).charts[0]));
    for (const k of ["line", "donut", "heatmap", "treemap", "sankey", "graph", "parallel"])
      expect(kinds.has(k)).toBe(true);
  });
  it("full stays the historical 30 workloads; catalog-ext is separate", () => {
    expect(presets.full).toEqual(workloads.map((w) => w.id));
    expect(presets.full.length).toBe(30);
    expect(presets["catalog-ext"].some((id) => presets.full.includes(id))).toBe(false);
  });
});

describe("catalog-ext fixtures", () => {
  it("covers exactly the nine previously unbenchmarked kinds", () => {
    expect(catalogExtKinds).toEqual([
      "calendar",
      "bullet",
      "slope",
      "lollipop",
      "waterfall",
      "histogram",
      "chord",
      "polar-bar",
      "dumbbell",
    ]);
    expect(catalogExtWorkloads.map((w) => w.charts[0])).toEqual(catalogExtKinds);
    for (const w of catalogExtWorkloads) {
      expect(supported(w, "axylo")).toBe(true);
      expect(supported(w, "echarts")).toBe(false);
    }
  });
  it.each(catalogExtKinds)(
    "%s fixture is deterministic and shaped like the chart options",
    (kind) => {
      const w = catalogExtWorkloads.find((x) => x.charts[0] === kind);
      const [a] = fixtures(w);
      const [b] = fixtures(w);
      expect(a.kind).toBe(kind);
      expect(a.count).toBeGreaterThan(0);
      expect(a).toEqual(b);
      const o = a.axylo;
      const shape = {
        calendar: () =>
          o.dates.length === 365 && o.values.length === 365 && o.dates[0] === "2026-01-01",
        bullet: () =>
          o.items.length === 5 && o.items.every((i) => i.value <= 100 && i.ranges.length === 3),
        slope: () => o.columns.length === 2 && o.series.every((s) => s.values.length === 2),
        lollipop: () => o.categories.length === o.values.length,
        waterfall: () =>
          o.categories.length === o.values.length && [...o.values].some((v) => v < 0),
        histogram: () =>
          o.values.length === 10_000 && [...o.values].every((v) => v >= 0 && v < 100),
        chord: () =>
          o.matrix.length === 6 && o.matrix.every((r, i) => r.length === 6 && r[i] === 0),
        "polar-bar": () => o.categories.length === o.values.length,
        dumbbell: () => o.categories.length === o.start.length && o.start.length === o.end.length,
      }[kind];
      expect(shape()).toBe(true);
    },
  );
});
