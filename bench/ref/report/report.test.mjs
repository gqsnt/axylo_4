import { spawn } from "node:child_process";
import { once } from "node:events";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateReport, renderHtml, renderMarkdown } from "./index.mjs";
import * as fig from "./figures.mjs";
import { buildModel } from "./model.mjs";
import { consumerRecipes } from "../runtime/bundles.mjs";
import { manifest } from "../spec/v3/manifest.mjs";
import {
  FOREST_TICKS,
  bundleGroupLabel,
  fmtBytes,
  forestX,
  outcome,
  ratioLabel,
} from "./shared.mjs";

const here = import.meta.dirname;
const fixturePath = join(here, "../test/v3-fixture.json");
const fixture = () => JSON.parse(readFileSync(fixturePath, "utf8"));
const count = (s, re) => (s.match(re) ?? []).length;
const sectionOf = (html, id) => {
  const start = html.indexOf(`<section id="${id}"`);
  expect(start, "section " + id).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</section>", start));
};

function matrixDrawer(html, caseId, metric) {
  const drawer = { hidden: true, dataset: {} };
  const drawerBody = {};
  const nodes = {
    drawer,
    "drawer-body": drawerBody,
    "report-model": {
      textContent: html.match(/id="report-model">([\s\S]*?)<\/script>/)[1],
    },
    "theme-toggle": { addEventListener() {} },
  };
  const handlers = {};
  const doc = {
    body: { dataset: { lens: "default", metric }, classList: { add() {} } },
    querySelectorAll: () => [],
    getElementById: (id) => nodes[id],
    addEventListener: (type, handler) => {
      handlers[type] = handler;
    },
  };
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  new Function("document", "location", "addEventListener", script)(doc, { hash: "" }, () => {});
  const row = {
    dataset: { wl: caseId },
    closest(selector) {
      if (selector === "[data-wl]") return this;
      if (selector === ".matrix") return { dataset: { metric } };
      return null;
    },
  };
  handlers.click({ target: row });
  expect(drawer.hidden).toBe(false);
  return drawerBody.innerHTML;
}

let dir;
let seq = 0;
async function render(run, extra = {}) {
  const base = join(dir, "r" + seq++);
  await generateReport(run, {
    json: fixturePath,
    html: base + ".html",
    md: base + ".md",
    ...extra,
  });
  return {
    html: readFileSync(base + ".html", "utf8"),
    md: readFileSync(base + ".md", "utf8"),
    base,
  };
}

let out;
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "bench-v3-report-"));
  out = await render(fixture());
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

it("displays main-thread CPU after subtracting the recorded null control", async () => {
  const run = fixture();
  const model = buildModel(run);
  const workload = model.workloads.find((w) => w.id === "line-3x120");
  const row = model.row("default", workload, "mainThreadCpuMs");
  expect(row.nullCpu).toBe(0.9375);
  expect(row.ax.netCpu).toBe(14.0625);
  expect(row.peers.find((p) => p.peer === "uplot").netCpu).toBe(10.3125);
  expect(model.row("match-uplot", workload, "mainThreadCpuMs").nullCpu).toBeNull();
  const { html, md } = await render(run);
  expect(html).toContain("Net main-thread CPU");
  expect(md).toContain("| line-3x120 | 0.938 ms | 14.1 ms | 10.3 ms |");
});

describe("ratio direction (Axylo / Peer)", () => {
  it("labels below 1 as faster and above 1 as slower", () => {
    expect(ratioLabel(0.5)).toBe("2.0× faster");
    expect(ratioLabel(2)).toBe("2.0× slower");
    expect(ratioLabel(1)).toBe("parity");
    expect(outcome(0.5)).toBe("win");
    expect(outcome(1.5)).toBe("loss");
  });
  it("formats zero and negative byte values explicitly", () => {
    expect(fmtBytes(0)).toBe("0 B");
    expect(fmtBytes(-2 * 1024 * 1024, { signed: true })).toBe("−2.00 MiB");
    expect(fmtBytes(1536, { signed: true })).toBe("+1.50 KiB");
  });
  it("never flips direction between sections", () => {
    expect(out.html).not.toMatch(/Peer \/ Axylo/i);
    expect(out.md).not.toMatch(/Peer \/ Axylo/i);
    for (const id of ["overview", "matrix", "method"])
      expect(sectionOf(out.html, id)).toContain("Axylo / Peer");
    // Fixture: line-3x120 default lens vs uPlot, mainThreadCpuMs ratio = 4/3, so Axylo is slower.
    const r = fixture().ratios.find(
      (x) =>
        x.lens === "default" &&
        x.key.caseId === "line-3x120" &&
        x.peer === "uplot" &&
        x.metric === "mainThreadCpuMs",
    );
    expect(r.ratio).toBeCloseTo(4 / 3, 9);
    expect(sectionOf(out.html, "overview")).toContain("Axylo / Peer = 1.333 vs uPlot");
    expect(sectionOf(out.html, "matrix")).toMatch(
      /title="Axylo \/ Peer = 1\.333 vs uPlot">1\.3× slower</,
    );
    expect(out.md).toContain("1.333 (1.3× slower)");
    expect(out.md).toContain("0.400 (2.5× faster)");
  });
});

describe("generateReport against the v3 fixture", () => {
  it("emits self-contained HTML and Markdown", () => {
    expect(out.html.startsWith("<!doctype html>")).toBe(true);
    expect(out.html).not.toMatch(/<script[^>]+src=/i);
    expect(out.html).not.toMatch(/<link\b/i);
    expect(out.html).not.toMatch(/(?:src|href)\s*=\s*["']?(?:https?:)?\/\//i);
    expect(out.html).not.toMatch(/url\(\s*["']?https?:/i);
    expect(out.html).not.toMatch(/@import/);
    expect(out.md).toMatch(/^# Axylo Bench v3/);
    expect(out.md).toContain("## Lens summary");
    expect(out.md).toContain("## Exceptions");
  });
  it("embeds a parseable client model and a parseable client script", () => {
    const json = /<script type="application\/json" id="report-model">([\s\S]*?)<\/script>/.exec(
      out.html,
    )[1];
    const model = JSON.parse(json);
    expect(model.direction).toBe("Axylo / Peer");
    expect(model.workloads).toHaveLength(30);
    expect(Object.keys(model.lenses)).toEqual([
      "default",
      "match-uplot",
      "match-chartjs",
      "match-echarts",
      "crafted",
    ]);
    const js = /<script>([\s\S]*?)<\/script>/.exec(out.html)[1];
    expect(() => new Function(js)).not.toThrow();
  });
  it("has the five lens tabs and all eight sections", () => {
    expect(out.html).toContain('role="tablist"');
    for (const lens of ["default", "match-uplot", "match-chartjs", "match-echarts", "crafted"])
      expect(out.html).toContain(`role="tab" id="tab-${lens}" data-lens="${lens}"`);
    expect(count(out.html, /role="tab"/g)).toBe(5);
    for (const id of [
      "overview",
      "gallery",
      "matrix",
      "phases",
      "memory",
      "retina",
      "bundle",
      "method",
    ])
      sectionOf(out.html, id);
    expect(count(sectionOf(out.html, "hero"), /class="card"/g)).toBe(5 * 5);
  });
  it("draws one forest plot per lens with every workload as a clickable row", () => {
    const s = sectionOf(out.html, "overview");
    expect(count(s, /<svg class="fig forest"/g)).toBe(5);
    expect(count(s, /class="f-row" tabindex="0" role="button"/g)).toBe(5 * 30);
    expect(s).toContain("1× parity");
    for (const tick of ["100× faster", "50×", "10×", "5×", "2×", "1× parity", "2× slower"])
      expect(s).toContain(">" + tick + "</text>");
    for (const g of [
      "CORE CARTESIAN",
      "POLAR &amp; PART-TO-WHOLE",
      "SPECIALTY",
      "DASHBOARDS",
      "INTERACTIVE",
      "MEMORY &amp; LEAK",
    ])
      expect(s).toContain(g);
    // 1v1 lenses read out absolute values for both arms.
    expect(s).toMatch(/15\.0 ms vs 11\.3 ms · 1\.3× slower/);
  });
  it("shows gallery captures on a white stage with witnessed parity pills", () => {
    const s = sectionOf(out.html, "gallery");
    expect(count(s, /<img data-zoom[^>]+src="data:image\/png;base64,/g)).toBe(
      fixture().gallery.length,
    );
    expect(s).toContain('data-state="hover"');
    expect(s).toContain("✓ Tooltip");
    expect(s).toContain("○ No tooltip");
    expect(s).toContain("✓ Legend (3)");
    expect(out.html).toMatch(/\.stage\{background:#ffffff/);
  });
  it("renders a matrix per lens and metric with status pills", () => {
    const s = sectionOf(out.html, "matrix");
    expect(count(s, /<table class="matrix"/g)).toBe(5 * 5);
    for (const m of ["Main CPU", "Off-Main GPU", "Total CPU", "First-Data CPU", "Wall Settled"])
      expect(s).toContain(">" + m + "</button>");
    expect(s).toContain('pill pill-timeout" title="Sample exceeded 30000 ms">Timeout');
    expect(s).toContain("Out of scope");
    expect(s).toContain("Motion diff");
    expect(s).toContain("No CI: n=1");
  });
  it("renders a measured metric and its ratio for a partial case", async () => {
    const run = fixture();
    setRatio(run, "default", "line-3x120", "uplot", "mainThreadCpuMs", 4 / 3);
    setMedian(run, "line-3x120", "uplot", "default", "totalCpuMs", 13.125);
    const peer = caseOf(run, "line-3x120", "uplot", "default");
    peer.status = "partial";
    peer.reason = "Evidence unavailable for offMainCpuMs";
    Object.assign(peer.metrics.offMainCpuMs, {
      status: "unavailable",
      samples: [],
      blocks: [],
      summary: null,
    });
    const { html } = await render(run);
    const s = sectionOf(html, "matrix");
    const row = (metric) =>
      s.split(`data-metric="${metric}"`)[1].match(/<tr data-wl="line-3x120".*?<\/tr>/)[0];
    expect(row("mainThreadCpuMs")).toMatch(
      /<td class="mc t-loss"><span class="bar" style="width:[\d.]+%"><\/span><span class="num">11\.3 ms<\/span><sup class="muted" title="Evidence unavailable for offMainCpuMs">partial<\/sup><i[^>]*>[^<]*<\/i><span class="rl o-loss" title="Axylo \/ Peer = 1\.333 vs uPlot">1\.3× slower<\/span><\/td>/,
    );
    expect(row("offMainCpuMs")).toContain(
      '<td class="mc"><span class="pill pill-missing" title="Evidence unavailable for offMainCpuMs">partial</span></td>',
    );
    const selected = matrixDrawer(html, "line-3x120", "totalCpuMs").split('<div class="d-arm">')[2];
    expect(selected).toContain("Evidence unavailable for offMainCpuMs");
    expect(selected).toContain("13.1 ms [13.1 ms – 13.1 ms]");
    expect(selected).toContain('title="raw samples (n=3)"');
    expect(selected).toContain("visual check");
    const unavailable = matrixDrawer(html, "line-3x120", "offMainCpuMs").split(
      '<div class="d-arm">',
    )[2];
    expect(unavailable).toContain("Evidence unavailable for offMainCpuMs");
    expect(unavailable).not.toContain('class="num"');
  });
  it("renders phase stacks in both modes for the hard workloads", () => {
    const s = sectionOf(out.html, "phases");
    expect(count(s, /<svg class="fig phases"/g)).toBe(5 * 2);
    for (const id of [
      "zoom-1x100k",
      "stream-w600",
      "hover-3x120-multi",
      "hover-1x100k",
      "line-1x1m",
      "resize-12x-mixed",
      "scatter-1x10k",
      "bubble-1x1k",
    ])
      expect(s).toContain(`data-wl="${id}"`);
    expect(s).toContain('class="offmain"');
    expect(s).toContain("Normalized (%)");
    expect(s).toContain("Absolute (ms)");
  });
  it("renders memory lollipops, zero canvas backing and a six-checkpoint leak chart", () => {
    const s = sectionOf(out.html, "memory");
    expect(count(s, /<svg class="fig lollipops"/g)).toBe(5);
    expect(s).toContain("0 B (SVG)");
    expect(s).toContain('class="lp-ring"');
    const leak = /<svg class="fig leak"[\s\S]*?<\/svg>/.exec(s)[0];
    expect(count(leak, /class="f-grid lk-tick"/g)).toBe(6);
    expect(count(leak, /<polyline class="lk-line"/g)).toBe(4);
    expect(leak).toContain('class="lk-null"');
    // Fixture: Axylo default leak slope median is 528 bytes/cycle.
    expect(leak).toContain("+528 B/cyc");
    expect(leak).toContain("DOM Δ 0");
    expect(s).toContain("<details>");
  });
  it("renders the Retina slopegraph, bundle figure, drawer and collapsed accordions", () => {
    const r = sectionOf(out.html, "retina");
    expect(r).toContain('<svg class="fig retina"');
    expect(count(r, /class="rt-line"/g)).toBe(3 * 4);
    const b = sectionOf(out.html, "bundle");
    expect(count(b, /<svg class="fig bundle"/g)).toBe(5);
    expect(b).toContain("V8 cold compile + evaluate");
    const hashes = new Set(
      fixture()
        .sizes.filter((x) => x.recipes.some((q) => q.arm !== "null"))
        .map((x) => x.artifactHash),
    );
    expect(count(b, /<tr><td>/g)).toBe(hashes.size);
    expect(out.html).toContain('<aside id="drawer" role="dialog"');
    expect(out.html).toContain('id="lightbox"');
    const m = sectionOf(out.html, "method");
    // Four original accordions plus the ranking-hygiene one; no API-path one without apiPath.
    expect(count(m, /<details class="acc">/g)).toBe(5);
    expect(m).not.toContain("API path per recipe");
    expect(m).not.toMatch(/<details[^>]* open/);
    expect(m).toContain(fixture().specHash);
  });
  it("describes the entry motion policy recorded in the receipt", () => {
    const historicalMethod = sectionOf(out.html, "method");
    expect(historicalMethod).toContain(
      "Mount comparisons flagged for different animation policies",
    );
    expect(historicalMethod).not.toContain("All lenses disable entry animation");

    const run = fixture();
    const model = buildModel({
      ...run,
      spec: { ...run.spec, motionPolicy: manifest.motionPolicy, lenses: manifest.lenses },
    });
    const method = sectionOf(renderHtml(model), "method");
    const note = "All lenses disable entry animation (animation: false)";
    expect(method).toContain(note);
    expect(renderMarkdown(model)).toContain(note);
    expect(method).toContain("confirmed by two quiet frames");
    expect(count(method, /<td>animations disabled<\/td>/g)).toBe(model.lensIds.length);
  });
  it("labels the actual 1.5 DPR baseline and the 2 DPR companion", async () => {
    const run = fixture();
    run.selection.profiles = ["laptop-gpu"];
    run.env.profiles["laptop-gpu"] = { dpr: 1.5 };
    for (const c of run.cases) c.key.profile = "laptop-gpu";
    for (const r of run.ratios) r.key.profile = "laptop-gpu";
    const retina = sectionOf((await render(run)).html, "retina");
    expect(retina).toContain("at DPR 1.5 and DPR 2");
    expect(retina).toContain('aria-label="Retina scaling from DPR 1.5 to DPR 2');
    expect(count(retina, />1\.5×<\/text>/g)).toBe(3);
    expect(count(retina, />2×<\/text>/g)).toBe(3);
  });
});

describe("edge cases", () => {
  it("shows the attach command when no Retina companion exists", async () => {
    const run = fixture();
    delete run.retina;
    const { html } = await render(run);
    const s = sectionOf(html, "retina");
    expect(s).not.toContain("<svg");
    expect(s).toContain("--retina retina-gpu.json");
  });
  it("accepts the Retina companion through paths as run.mjs passes it", async () => {
    const run = fixture();
    const retina = run.retina;
    delete run.retina;
    const { html } = await render(run, { retina, retinaPath: "ret.json" });
    expect(sectionOf(html, "retina")).toContain('<svg class="fig retina"');
  });
  it("shows an empty state when the gallery was not captured", async () => {
    const run = fixture();
    run.gallery = [];
    run.galleryMode = "none";
    const { html } = await render(run);
    const s = sectionOf(html, "gallery");
    expect(s).not.toContain("<img");
    expect(s).toContain("--gallery none");
  });
  it("draws a negative renderer PSS delta as a signed value", async () => {
    const run = fixture();
    const c = run.cases.find(
      (x) =>
        x.key.caseId === "memory-24x-line" && x.key.arm === "axylo" && x.key.config === "default",
    );
    c.metrics.rendererPssBytes.summary.median = -2 * 1024 * 1024;
    const { html } = await render(run);
    const s = sectionOf(html, "memory");
    expect(s).toContain("−2.00 MiB");
    expect(s).toContain("lp-neg");
    expect(s).toContain("<title>0 baseline</title>");
  });
  it("refuses to overwrite an existing report unless asked", async () => {
    await expect(
      generateReport(fixture(), { html: out.base + ".html", md: out.base + ".md" }),
    ).rejects.toThrow(/EEXIST/);
  });
});

const caseOf = (run, caseId, arm, config) =>
  run.cases.find(
    (c) =>
      c.key.profile === "desktop-gpu" &&
      c.key.caseId === caseId &&
      c.key.arm === arm &&
      c.key.config === config,
  );
function setMedian(run, caseId, arm, config, metric, v) {
  const c = caseOf(run, caseId, arm, config);
  expect(c, `${caseId} ${arm} ${config}`).toBeDefined();
  c.status = "ok";
  c.metrics[metric] = {
    status: "ok",
    summary: { median: v, n: 3, ci95: [v, v] },
    samples: [v, v, v],
  };
}
function setRatio(run, lens, caseId, peer, metric, ratio) {
  let r = run.ratios.find(
    (x) =>
      x.lens === lens &&
      x.key.profile === "desktop-gpu" &&
      x.key.caseId === caseId &&
      x.peer === peer &&
      x.metric === metric,
  );
  if (!r) {
    const ax = caseOf(run, caseId, "axylo", run.spec.lenses[lens].recipes.axylo);
    r = { lens, key: { ...ax.key }, peer, peerConfig: run.spec.lenses[lens].recipes[peer], metric };
    run.ratios.push(r);
  }
  Object.assign(r, { ratio, speedup: 1 / ratio, n: 3, ci95: null, motionMismatch: false });
}
const wl = (model, id) => model.workloads.find((w) => w.id === id);
const peerOf = (model, lens, id, peer, metric) =>
  model
    .row(lens, wl(model, id), metric ?? wl(model, id).primary)
    .peers.find((p) => p.peer === peer);

describe("SVG floor comparisons", () => {
  it.each([
    ["default", []],
    ["default", ["uplot"]],
    ["crafted", []],
  ])("shows the recorded floor time and paired ratio for %s alongside %j", (lens, peers) => {
    const run = fixture();
    const id = "line-3x120";
    const metric = "mainThreadCpuMs";
    run.spec.lenses = manifest.lenses;
    run.selection = {
      ...run.selection,
      lenses: [lens],
      caseIds: [id],
      arms: ["axylo", ...peers, "svg-floor"],
    };
    run.cases = run.cases.filter(
      (c) => c.key.caseId === id && c.key.config === lens && run.selection.arms.includes(c.key.arm),
    );
    const ax = caseOf(run, id, "axylo", lens);
    run.cases.push({
      key: { ...ax.key, arm: "svg-floor", config: "default" },
      nonRanking: true,
      metrics: {},
    });
    setMedian(run, id, "axylo", lens, metric, 15);
    setMedian(run, id, "svg-floor", "default", metric, 5);
    setRatio(run, lens, id, "svg-floor", metric, 3);

    const model = buildModel(run);
    const md = renderMarkdown(model);
    const peerHeader = peers.length ? "uPlot | Axylo / Peer | " : "";
    expect(md).toContain(`| Workload | Axylo | ${peerHeader}SVG floor | Axylo / SVG floor |`);
    expect(md.split("\n").find((line) => line.startsWith(`| ${id} |`))).toMatch(
      /\| 5\.00 ms \| 3\.000 \(3\.0× slower\) · Control \|$/,
    );
    const matrix = sectionOf(renderHtml(model), "matrix")
      .split(`data-lenses="${lens}"`)[1]
      .split("</table>")[0];
    expect([...matrix.matchAll(/class="arm arm-([^"]+)"/g)].map((m) => m[1])).toEqual([
      "axylo",
      ...peers,
      "svg-floor",
    ]);
    expect(matrix).toContain("SVG floor</span> <small>Axylo / SVG floor</small>");
    const floorCell = matrix.split("<td ").at(-1);
    expect(floorCell).toContain('class="num">5.00 ms</span>');
    expect(floorCell).toContain('title="Axylo / SVG floor = 3.000">3.000 (3.0× slower)</span>');
    expect(floorCell).toContain(">Control</span>");
    expect(model.summary(lens).geomean["svg-floor"]).toBeNull();
  });

  it("keeps both peer-only reports identical when the floor is declared but has no rows", () => {
    const run = fixture();
    run.spec.lenses = manifest.lenses;
    const original = buildModel(run);
    const html = renderHtml(original);
    const md = renderMarkdown(original);
    expect(md).toContain(
      "| Workload | Axylo | uPlot | Axylo / Peer | Chart.js | Axylo / Peer | ECharts | Axylo / Peer |",
    );
    expect(sectionOf(html, "matrix")).not.toContain("SVG floor");
    run.selection.arms.push("svg-floor");
    const model = buildModel(run);
    expect(renderHtml(model)).toBe(html);
    expect(renderMarkdown(model)).toBe(md);
  });
});

describe("logarithmic overview forest (100× faster … 2× slower)", () => {
  const ratios = [0.01, 0.02, 0.1, 0.2, 0.5, 1.0, 2.0];
  it("has the seven owner-requested ticks in order", () => {
    expect(FOREST_TICKS).toEqual([
      [0.01, "100× faster"],
      [0.02, "50×"],
      [0.1, "10×"],
      [0.2, "5×"],
      [0.5, "2×"],
      [1, "1× parity"],
      [2, "2× slower"],
    ]);
  });
  it("maps ratios on log10 between 0.01 and 2, clamped at both ends", () => {
    const span = Math.log10(2) + 2;
    const xs = ratios.map((r) => forestX(r, 220, 420));
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    expect(xs[0]).toBeCloseTo(220, 9);
    expect(xs[6]).toBeCloseTo(640, 9);
    expect(xs[2]).toBeCloseTo(220 + (1 / span) * 420, 9);
    expect(xs[5]).toBeCloseTo(220 + (2 / span) * 420, 9);
    // 100× and 50× are log10(2) apart: 13% of the plot width.
    expect(xs[1] - xs[0]).toBeCloseTo((Math.log10(2) / span) * 420, 9);
    expect(forestX(0.001, 220, 420)).toBe(220);
    expect(forestX(50, 220, 420)).toBe(640);
  });
  it("draws seven gridlines at monotonic x with a dashed parity rule and separated labels", () => {
    const s = fig.forest(buildModel(fixture()), "default");
    const lines = [
      ...s.matchAll(/<line class="(f-grid|f-parity)" data-ratio="([\d.]+)"[^>]*? x1="([\d.]+)"/g),
    ];
    expect(lines.map((m) => Number(m[2]))).toEqual(ratios);
    const xs = lines.map((m) => Number(m[3]));
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
    expect(lines.filter((m) => m[1] === "f-parity").map((m) => Number(m[2]))).toEqual([1]);
    expect(s).toMatch(/class="f-parity" data-ratio="1" stroke-dasharray=/);
    // "100× faster" ends at its anchor and "50×" is centred: at least 40 px between them.
    const tick = (label) =>
      s.match(
        new RegExp(
          `<text x="([\\d.]+)" y="14.0" class="f-tick[^"]*" text-anchor="(\\w+)">${label}</text>`,
        ),
      );
    const hundred = tick("100× faster");
    const fifty = tick("50×");
    expect(hundred[2]).toBe("end");
    expect(fifty[2]).toBe("middle");
    expect(Number(fifty[1]) - Number(hundred[1])).toBeGreaterThan(40);
    const parity = tick("1× parity");
    const slower = tick("2× slower");
    expect(slower[2]).toBe("start");
    expect(Number(slower[1]) - Number(parity[1])).toBeGreaterThan(40);
  });
  it("uses overflow arrows only beyond 100× faster or 2× slower", () => {
    const run = fixture();
    setRatio(run, "match-uplot", "line-3x120", "uplot", "mainThreadCpuMs", 0.05);
    setRatio(run, "match-uplot", "line-1x100k", "uplot", "mainThreadCpuMs", 0.005);
    setRatio(run, "match-uplot", "line-1x1m", "uplot", "mainThreadCpuMs", 2.5);
    const s = fig.forest(buildModel(run), "match-uplot");
    expect(s).not.toMatch(/class="f-over"[^>]*><title>Axylo \/ Peer = 0\.050/);
    expect(s).toMatch(/<g><title>Axylo \/ Peer = 0\.050 vs uPlot/);
    expect(s).toMatch(/class="f-over"[^>]*><title>Axylo \/ Peer = 0\.005 vs uPlot/);
    expect(s).toMatch(/class="f-over"[^>]*><title>Axylo \/ Peer = 2\.500 vs uPlot/);
  });
});

describe("ranking hygiene", () => {
  it("keeps all quick-run ratios descriptive in the forest, tally and drawer", async () => {
    const run = fixture();
    run.sampling.runs = 1;
    run.sampling.traceRuns = 1;
    for (const r of run.ratios) r.n = 1;
    const model = buildModel(run);
    expect(model.summary("default", "mainThreadCpuMs")).toMatchObject({
      pairs: 0,
      wins: 0,
      losses: 0,
    });
    const { html } = await render(run);
    expect(sectionOf(html, "overview")).toContain("n&lt;2 preview · not ranked");
    expect(sectionOf(html, "matrix")).toContain("descriptive only, no ranked pairs");
    expect(sectionOf(html, "matrix")).not.toMatch(/\d+ wins \/ \d+ losses/);
    const drawer = matrixDrawer(html, "line-3x120", "mainThreadCpuMs");
    expect(drawer).toContain(
      'class="pill o-none" title="Axylo / Peer = 1.333 · Fewer than two paired samples; descriptive only">n&lt;2 preview',
    );
    expect(drawer).not.toMatch(/class="pill o-(win|loss)"/);
  });

  it("leaves a motion-mismatched ratio hollow and out of the tally and drawer colors", async () => {
    const run = fixture();
    setRatio(run, "default", "line-3x120", "uplot", "mainThreadCpuMs", 0.5);
    const before = buildModel(run).summary("default", "mainThreadCpuMs");
    const pair = run.ratios.find(
      (r) =>
        r.lens === "default" &&
        r.key.caseId === "line-3x120" &&
        r.peer === "uplot" &&
        r.metric === "mainThreadCpuMs",
    );
    pair.motionMismatch = true;
    const model = buildModel(run);
    expect(peerOf(model, "default", "line-3x120", "uplot")).toMatchObject({
      unranked: "motion",
      hollow: true,
      outcome: "none",
    });
    expect(model.summary("default", "mainThreadCpuMs").wins).toBe(before.wins - 1);
    const { html } = await render(run);
    expect(matrixDrawer(html, "line-3x120", "mainThreadCpuMs")).toContain(
      'class="pill o-none" title="Axylo / Peer = 0.500 · Mount motion differs between arms; descriptive only">Motion diff',
    );
  });

  it("never ranks a hover pair where an arm recorded 0% hover activity", async () => {
    const active = fixture();
    setRatio(active, "default", "hover-1x100k", "echarts", "mainThreadCpuMs", 0.5);
    setMedian(active, "hover-1x100k", "axylo", "default", "hoverActivePct", 100);
    setMedian(active, "hover-1x100k", "echarts", "default", "hoverActivePct", 100);
    const idle = structuredClone(active);
    setMedian(idle, "hover-1x100k", "echarts", "default", "hoverActivePct", 0);
    const a = buildModel(active);
    const b = buildModel(idle);
    expect(peerOf(a, "default", "hover-1x100k", "echarts").unranked).toBeNull();
    const p = peerOf(b, "default", "hover-1x100k", "echarts");
    expect(p.hoverInactive).toBe(true);
    expect(p.unranked).toBe("hover");
    expect(p.hollow).toBe(true);
    // Exactly the one 2×-faster pair leaves the ranked set: one pair and one win fewer.
    expect(b.summary("default").pairs).toBe(a.summary("default").pairs - 1);
    expect(b.summary("default").wins).toBe(a.summary("default").wins - 1);
    expect(b.summary("default").losses).toBe(a.summary("default").losses);
    expect(b.summary("default").excluded).toBe(a.summary("default").excluded + 1);
    const html = (await render(idle)).html;
    expect(sectionOf(html, "matrix")).toContain('pill-unranked" title="Hover never activated');
    expect(sectionOf(html, "matrix")).toContain(">0% hover</span>");
    expect(sectionOf(html, "overview")).toMatch(/ECharts 0% hover|0% hover · not ranked/);
    expect(matrixDrawer(html, "hover-1x100k", "mainThreadCpuMs")).toContain(
      'class="pill o-none" title="Axylo / Peer = 0.500 · Hover never activated for one arm (0% active); not ranked">0% hover',
    );
    // Missing evidence elsewhere in the case does not change the hover ranking rule.
    const partial = structuredClone(idle);
    caseOf(partial, "hover-1x100k", "echarts", "default").status = "partial";
    expect(sectionOf((await render(partial)).html, "matrix")).toMatch(
      /<span class="num">3\.31 s<\/span><sup[^>]*>partial<\/sup><i[^>]*>[^<]*<\/i><span class="pill pill-motion pill-unranked"[^>]*>0% hover<\/span>/,
    );
    // The fixture's other hover workload keeps its own pills; this pair adds to them.
    const pills = (h) => count(sectionOf(h, "matrix"), />0% hover<\/span>/g);
    expect(pills(html)).toBeGreaterThan(pills((await render(active)).html));
  });
  it("applies the 0% hover rule only to hover workloads", () => {
    const run = fixture();
    setRatio(run, "default", "line-3x120", "uplot", "mainThreadCpuMs", 0.5);
    setMedian(run, "line-3x120", "uplot", "default", "hoverActivePct", 0);
    expect(peerOf(buildModel(run), "default", "line-3x120", "uplot").unranked).toBeNull();
  });
  it("drops sub-1 ms off-main pairs from win/loss counts and the worst gap", async () => {
    const noise = fixture();
    setMedian(noise, "line-3x120", "axylo", "default", "offMainCpuMs", 0.11);
    setMedian(noise, "line-3x120", "uplot", "default", "offMainCpuMs", 0.06);
    setRatio(noise, "default", "line-3x120", "uplot", "offMainCpuMs", 0.11 / 0.06);
    // Same ratio with the peer above the floor is a real, ranked loss.
    const real = structuredClone(noise);
    setMedian(real, "line-3x120", "axylo", "default", "offMainCpuMs", 2.75);
    setMedian(real, "line-3x120", "uplot", "default", "offMainCpuMs", 1.5);
    const n = buildModel(noise);
    const r = buildModel(real);
    expect(peerOf(n, "default", "line-3x120", "uplot", "offMainCpuMs").unranked).toBe("noise");
    expect(peerOf(r, "default", "line-3x120", "uplot", "offMainCpuMs").unranked).toBeNull();
    const sn = n.summary("default", "offMainCpuMs");
    const sr = r.summary("default", "offMainCpuMs");
    expect(sn.pairs).toBe(sr.pairs - 1);
    expect(sn.losses).toBe(sr.losses - 1);
    expect(sn.excluded).toBe(sr.excluded + 1);
    const isPair = (x) => x?.w.id === "line-3x120" && x?.peer === "uplot";
    expect(isPair(sn.worst)).toBe(false);
    expect(matrixDrawer((await render(noise)).html, "line-3x120", "offMainCpuMs")).toContain(
      'class="pill o-none" title="Axylo / Peer = 1.833 · Both arms under 1 ms off-main; inside noise, not ranked">&lt; 1 ms noise',
    );
    // One side at or above 1 ms is still measured work, so it stays ranked.
    const half = structuredClone(noise);
    setMedian(half, "line-3x120", "axylo", "default", "offMainCpuMs", 1);
    expect(
      peerOf(buildModel(half), "default", "line-3x120", "uplot", "offMainCpuMs").unranked,
    ).toBeNull();
  });
  it("keeps Wall Settled descriptive: no pair is ever counted", () => {
    const m = buildModel(fixture());
    for (const id of m.lensIds) {
      const s = m.summary(id, "wallSettledMs");
      expect(s.pairs).toBe(0);
      expect(s.wins + s.losses).toBe(0);
    }
    expect(sectionOf(out.html, "matrix")).toContain("descriptive only, no ranked pairs");
  });
});

describe("consumer vs harness bundle sizes", () => {
  it("finds the actual consumer recipes for crafted line, mixed and specialty", async () => {
    const run = fixture();
    run.sizes.push(
      ...consumerRecipes.map(({ arm, config, group }, i) => ({
        ...run.sizes[0],
        scope: "consumer",
        artifactHash: String(i).padStart(64, "0"),
        recipes: [{ arm, config, bundleGroup: group }],
        totalGzipBytes:
          group === "12-mixed"
            ? 1400
            : group === "8-specialty"
              ? 1500
              : group === "line+interactive+legend"
                ? 1300
                : 1000,
      })),
    );
    const { html } = await render(run);
    const bundle = sectionOf(html, "bundle");
    const consumers = bundle.split('<details class="size-scope" data-scope="harness">')[0];
    expect(bundle).not.toContain("Not in this receipt:");
    expect(consumers).toContain(">Mixed Dashboard</text>");
    expect(consumers).toContain(">Specialty</text>");
    expect(consumers).toContain(fmtBytes(1400));
    expect(consumers).toContain(fmtBytes(1500));
    expect(bundleGroupLabel("12-mixed")).toBe("Mixed Dashboard");
    expect(bundleGroupLabel("8-specialty")).toBe("Specialty");
    const craftedHero = sectionOf(html, "hero").split('data-lenses="crafted"')[1];
    expect(craftedHero).toContain(`class="big">${fmtBytes(1300)}`);
    const craftedBundle = consumers.split('data-lenses="crafted"')[1];
    expect(craftedBundle).toContain(fmtBytes(1300));
  });

  it.each([
    [null, null],
    [null, 2],
    [1, Infinity],
  ])(
    "shows missing V8 startup evidence when the fields are %s and %s",
    async (v8CompileMs, v8EvaluateMs) => {
      const run = fixture();
      const size = buildModel(run).sizeFor("axylo", "default", "line");
      run.sizes = [{ ...size, scope: "consumer", v8CompileMs, v8EvaluateMs }];
      const { html } = await render(run);
      expect(sectionOf(html, "hero")).toContain("V8 cold startup —");
      const bundle = sectionOf(html, "bundle");
      expect(bundle).toContain('class="f-num" text-anchor="start">—</text>');
      expect(bundle).not.toContain("0.000 ms");
      expect(bundle.split("</svg>")[0]).not.toMatch(/<circle|NaN|Infinity/);
    },
  );

  it("treats a legacy receipt without scope as harness artifacts", () => {
    expect(fixture().sizes.every((s) => s.scope === undefined)).toBe(true);
    const m = buildModel(fixture());
    expect(m.hasConsumerSizes).toBe(false);
    expect(m.sizeFor("axylo", "default", "line").totalGzipBytes).toBe(25281);
    expect(m.sizeFor("axylo", "default", "line", "consumer")).toBeNull();
    const b = sectionOf(out.html, "bundle");
    expect(b).toContain("Loaded Harness");
    expect(b).not.toContain("Consumer (adapter-free)</h3>");
    expect(sectionOf(out.html, "hero")).toContain("Representative transfer size");
    expect(sectionOf(out.html, "hero")).toContain(fmtBytes(25281));
  });
  it("leads with consumer artifacts and keeps harness ones in a labelled group", async () => {
    const run = fixture();
    const harness = run.sizes.find((s) =>
      s.recipes.some(
        (r) => r.arm === "axylo" && r.config === "default" && r.bundleGroup === "line",
      ),
    );
    harness.scope = "harness";
    run.sizes.push({
      ...harness,
      scope: "consumer",
      artifactHash: "c0".repeat(32),
      recipes: [{ arm: "axylo", config: "default", bundleGroup: "line" }],
      totalGzipBytes: 12345,
      v8CompileMs: 0.25,
      v8EvaluateMs: 0.5,
    });
    const m = buildModel(run);
    expect(m.hasConsumerSizes).toBe(true);
    expect(m.sizeFor("axylo", "default", "line").totalGzipBytes).toBe(12345);
    expect(m.sizeFor("axylo", "default", "line", "harness").totalGzipBytes).toBe(25281);
    const html = (await render(run)).html;
    const hero = sectionOf(html, "hero");
    expect(hero).toContain("Consumer (adapter-free) transfer size");
    expect(hero).toContain(fmtBytes(12345));
    expect(hero).toContain("V8 cold startup 0.750 ms");
    const b = sectionOf(html, "bundle");
    expect(b).toContain(
      '<div class="size-scope" data-scope="consumer"><h3>Consumer (adapter-free)</h3>',
    );
    expect(b).toContain('<details class="size-scope" data-scope="harness"><summary>Loaded Harness');
    expect(b.indexOf('data-scope="consumer"')).toBeLessThan(b.indexOf('data-scope="harness"'));
    expect(b).toContain('<td data-scope="consumer">Consumer (adapter-free)</td>');
    expect(b).toContain('<td data-scope="harness">Loaded Harness</td>');
  });
  it("always names a bundle group", async () => {
    expect(bundleGroupLabel("line")).toBe("Line");
    expect(bundleGroupLabel("area+bar+donut+line")).toBe("Mixed Dashboard");
    expect(bundleGroupLabel("candlestick+funnel+gauge")).toBe("Specialty");
    for (const g of [undefined, null, "", "None", "package"])
      expect(bundleGroupLabel(g)).toBe("Package-wide");
    const run = fixture();
    const any = run.sizes.find((s) => s.recipes.some((r) => r.arm === "axylo"));
    run.sizes.push({
      ...any,
      scope: "consumer",
      artifactHash: "ab".repeat(32),
      recipes: [{ arm: "axylo", config: "default" }],
    });
    const html = (await render(run)).html;
    expect(sectionOf(html, "bundle")).toContain("<td>Package-wide</td>");
    expect(html).not.toMatch(/>(None|undefined|null|NaN)</);
  });
});

describe("API path disclosure", () => {
  it("surfaces a recipe apiPath in the drawer model and the method accordion", async () => {
    const run = fixture();
    caseOf(run, "stream-w600", "axylo", "default").recipe = { apiPath: "stream()" };
    caseOf(run, "stream-w600", "uplot", "default").recipe = { apiPath: "setData()" };
    const m = buildModel(run);
    expect(m.client.cells["stream-w600|axylo|default"].ap).toBe("stream()");
    expect(m.client.cells["line-3x120|axylo|default"].ap).toBeUndefined();
    const html = (await render(run)).html;
    const method = sectionOf(html, "method");
    expect(method).toContain("API path per recipe");
    expect(method).toContain("<td>Axylo</td><td>default</td><td><code>stream()</code></td>");
    expect(method).toContain("<td>uPlot</td><td>default</td><td><code>setData()</code></td>");
    expect(html).toContain("a.c.ap");
  });
});

describe("standalone CLI", () => {
  async function runCli(...args) {
    const log = join(dir, "cli-" + seq++ + ".log");
    const output = openSync(log, "w");
    try {
      // Capture the CLI output in the fixture directory without relying on child pipes.
      const child = spawn(process.execPath, [join(here, "index.mjs"), ...args], {
        stdio: ["ignore", output, output],
      });
      const [code] = await once(child, "close");
      return { code, text: readFileSync(log, "utf8") };
    } finally {
      closeSync(output);
    }
  }
  it("writes HTML and Markdown next to --out", async () => {
    const html = join(dir, "cli.html");
    const { code, text } = await runCli(fixturePath, "--out", html);
    expect(code).toBe(0);
    expect(text).toContain(html);
    expect(readFileSync(html, "utf8")).toContain('<section id="overview"');
    expect(readFileSync(join(dir, "cli.md"), "utf8")).toMatch(/^# Axylo Bench v3/);
  });
  it("exits 2 with usage when no receipt is given", async () => {
    const { code, text } = await runCli();
    expect(code).toBe(2);
    expect(text).toMatch(/^Usage: node bench\/ref\/report\/index\.mjs/);
  });
});

describe("provenance and absolute values (C11)", () => {
  const mdRow = (md, id) => md.split("\n").find((l) => l.startsWith(`| ${id} |`));
  it("prints the measured primary value on partial rows, keeping the status", () => {
    const run = fixture();
    const c = run.cases.find(
      (x) => x.key.caseId === "line-3x120" && x.key.arm === "axylo" && x.key.config === "default",
    );
    const okCell = mdRow(renderMarkdown(buildModel(run)), "line-3x120")
      .split("|")[2]
      .trim();
    expect(okCell).toMatch(/\d ms$/);
    c.status = "partial";
    c.reason = "one sample timed out";
    const cell = mdRow(renderMarkdown(buildModel(run)), "line-3x120")
      .split("|")[2]
      .trim();
    expect(cell).toBe(okCell + " (partial)");
  });
  it("stamps a DIRTY TREE banner in Markdown and HTML when the receipt says so", async () => {
    const clean = fixture();
    expect(renderMarkdown(buildModel(clean))).not.toContain("DIRTY TREE");
    const run = fixture();
    run.axylo.dirty = true;
    expect(renderMarkdown(buildModel(run))).toContain("**DIRTY TREE**");
    const { html } = await render(run);
    expect(html).toContain("<b>DIRTY TREE</b>");
  });
  it("refuses to pair a Retina companion recorded under another motion policy", async () => {
    const run = fixture();
    const retina = run.retina;
    delete run.retina;
    retina.spec = { ...(retina.spec ?? run.spec), motionPolicy: "2.A" };
    run.spec = { ...run.spec, motionPolicy: manifest.motionPolicy };
    const model = buildModel(run, { retina });
    expect(model.retina).toEqual([]);
    expect(model.retinaWarning).toMatch(
      /motion policy 2\.A does not match primary no-entry-animation/,
    );
    expect(renderMarkdown(model)).toContain("**Warning:** Retina companion skipped");
    const { html } = await render(run, { retina, retinaPath: "ret.json" });
    const s = sectionOf(html, "retina");
    expect(s).not.toContain('<svg class="fig retina"');
    expect(s).toContain("Retina companion skipped");
  });
  it("still pairs a Retina companion with the same motion policy", () => {
    const run = fixture();
    const retina = run.retina;
    delete run.retina;
    retina.spec = { ...(retina.spec ?? {}), motionPolicy: run.spec.motionPolicy };
    const model = buildModel(run, { retina });
    expect(model.retinaWarning).toBeNull();
    expect(model.retina.length).toBeGreaterThan(0);
  });
});
