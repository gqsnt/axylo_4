import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { generateReport } from "./index.mjs";
import { fmtBytes, outcome, ratioLabel } from "./shared.mjs";

const here = import.meta.dirname;
const fixturePath = join(here, "../test/v3-fixture.json");
const fixture = () => JSON.parse(readFileSync(fixturePath, "utf8"));
const count = (s, re) => (s.match(re) ?? []).length;
const sectionOf = (html, id) => {
  const start = html.indexOf(`<section id="${id}"`);
  expect(start, "section " + id).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</section>", start));
};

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
    expect(s).toContain("10× faster");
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
    expect(count(m, /<details class="acc">/g)).toBe(4);
    expect(m).not.toMatch(/<details[^>]* open/);
    expect(m).toContain(fixture().specHash);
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

describe("standalone CLI", () => {
  it("writes HTML and Markdown next to --out", () => {
    const html = join(dir, "cli.html");
    const stdout = execFileSync(
      process.execPath,
      [join(here, "index.mjs"), fixturePath, "--out", html],
      { encoding: "utf8" },
    );
    expect(stdout).toContain(html);
    expect(readFileSync(html, "utf8")).toContain('<section id="overview"');
    expect(readFileSync(join(dir, "cli.md"), "utf8")).toMatch(/^# Axylo Bench v3/);
  });
  it("exits 2 with usage when no receipt is given", () => {
    let status = 0;
    try {
      execFileSync(process.execPath, [join(here, "index.mjs")], { stdio: "pipe" });
    } catch (e) {
      status = e.status;
    }
    expect(status).toBe(2);
  });
});
