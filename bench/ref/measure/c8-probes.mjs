// Director-only. stdout is a single JSON receipt. Progress and tables go to stderr.
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { launchProfile, newPage } from "../runtime/browser.mjs";
import { bundler } from "../runtime/bundles.mjs";
import { root } from "../runtime/worktree.mjs";
import { profiles, manifest, protocol } from "../spec/v3/manifest.mjs";
import { categories, collectTrace, extractTrace, slices, traceWindow } from "./trace.mjs";
import { quantile } from "./stats.mjs";

const names = ["snap", "stream", "hover", "text", "points", "leak", "multi"];
const prod = "/packages/axylo/dist/prod/";
const css = "/packages/axylo/dist/style.css";
const seed = protocol.seed;

export function probePlan(selected) {
  const cases = [];
  function add(probe, workload, variant, details = {}) {
    if (selected.includes(probe))
      cases.push({ probe, workload, variant, dpr: 1, n: probe === "hover" ? 7 : 5, ...details });
  }
  for (const dpr of [1, 1.5])
    for (const width of [2, dpr === 1 ? 1 : 0.66])
      for (const snap of [false, true])
        add("snap", "zoom-1x100k", width + (snap ? " snapped" : " unsnapped"), {
          dpr,
          width,
          snap,
        });
  add("snap", "zoom-1x100k", "native snapped", { dpr: 2, width: 1 });
  for (const width of [2, 1])
    add("snap", "zoom-1x100k-gaps", "gaps sw=" + width, { dpr: 2, width });
  for (const chrome of ["lean", "default"])
    for (const method of ["update", "append"])
      add("stream", "stream-w600", chrome + " " + method, { chrome, method });
  for (const workload of ["hover-1x100k", "hover-3x120-multi"])
    for (const variant of ["baseline", "pointer-events:none"]) add("hover", workload, variant);
  for (const variant of ["textContent", "Text.data"]) add("text", "hover-3x120-multi", variant);
  for (const workload of ["resize-12x-mixed", "zoom-1x100k"])
    for (const variant of ["symbols on", "symbols off"]) add("points", workload, variant);
  for (const variant of ["null", "line", "radar"]) add("leak", "leak-100x-line-3x120", variant);
  add("multi", "zoom-5x50k", "native");
  return cases;
}

// Serve a fixed allowlist. Hash the exact bytes that the samples share, including chunks.
async function assets(plan) {
  const routes = new Map(),
    defaults = {};
  async function file(url) {
    routes.set(url, await readFile(join(root, url)));
  }
  for (const dir of ["", "chunks/", "charts/", "features/"]) {
    for (const name of (await readdir(join(root, prod, dir))).sort()) {
      if (!name.endsWith(".js")) continue;
      const url = prod + dir + name;
      await file(url);
      // The root line wrapper replaces its defaults when passed features. Locate
      // its actual three singleton plugins in the shipped ESM for the append arm.
      if (dir === "chunks/" && plan.some((c) => c.probe === "stream")) {
        const chunk = await import(pathToFileURL(join(root, url)));
        for (const [key, plugin] of Object.entries(chunk)) {
          if (
            typeof plugin?.setup !== "function" ||
            !["tooltip", "crosshair", "legend"].includes(plugin.id)
          )
            continue;
          if (defaults[plugin.id]) throw new Error("Ambiguous default line plugin " + plugin.id);
          defaults[plugin.id] = { url, key };
        }
      }
    }
  }
  await file(css);
  for (const path of ["spec/v3/fixtures", "measure/stats", "measure/wall", "runtime/driver"])
    await file("/bench/ref/" + path + ".mjs");
  if (plan.some((c) => c.probe === "points")) {
    const pkgDir = join(root, "packages/axylo");
    const compile = bundler({
      pkgDir,
      manifest: JSON.parse(await readFile(join(pkgDir, "package.json"))),
    });
    for (const c of plan.filter((c) => c.probe === "points")) {
      const w = manifest.workloads.find((w) => w.id === c.workload);
      const b = await compile("match-chartjs", "axylo", w);
      const base = "/" + b.artifactHash;
      routes.set(base + ".js", b.js);
      routes.set(base + ".css", b.css);
      c.files = { js: base + (c.variant === "symbols on" ? ".js" : "-off.js"), css: base + ".css" };
      // Keep the entire match recipe. Omit only the marker plugin during setup.
      const wrap = (kind) =>
        "export const " +
        kind +
        "=(host,options,extra)=>p." +
        kind +
        '(host,options,{...extra,features:extra.features.filter(f=>f.id!=="pointSymbols")});';
      routes.set(
        base + "-off.js",
        'import * as p from "' +
          base +
          '.js";export * from "' +
          base +
          '.js";' +
          [...new Set(w.charts.filter((k) => ["line", "area"].includes(k)))].map(wrap).join("\n"),
      );
    }
  }
  routes.set(
    "/",
    '<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><link rel="stylesheet" href="' +
      css +
      '"><style>*{box-sizing:border-box}body{margin:0}main{display:grid;align-content:start}section{position:relative;min-width:0;min-height:0;overflow:hidden}</style><main></main>',
  );
  const digest = createHash("sha256");
  for (const [path, bytes] of [...routes].sort(([a], [b]) => a.localeCompare(b))) {
    digest.update(path).update("\0").update(createHash("sha256").update(bytes).digest());
  }
  const server = createServer((req, res) => {
    const bytes = routes.get(req.url);
    res.writeHead(bytes === undefined ? 404 : 200, {
      "Content-Type":
        req.url === "/" ? "text/html" : req.url.endsWith(".css") ? "text/css" : "text/javascript",
      "Cache-Control": "no-store",
    });
    res.end(bytes ?? "Unknown probe asset");
  });
  await new Promise((ok, fail) => {
    server.once("error", fail);
    server.listen(0, "127.0.0.1", ok);
  });
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    defaults,
    digest: digest.digest("hex"),
    close: () =>
      new Promise((ok) => {
        server.close(ok);
        server.closeAllConnections();
      }),
  };
}

// This function executes in the page. All charts, data and prototypes die with the context.
async function preparePage({ c, w, seed, prod, defaults }) {
  const frame = () => new Promise(requestAnimationFrame);
  const { fixtures, fixture } = await import("/bench/ref/spec/v3/fixtures.mjs");
  const lean = await import(prod + "charts/line.js");
  const root = await import(prod + "index.js");
  const { zoom } = await import(prod + "features/zoom.js");
  const { stream } = await import(prod + "features/stream.js");
  const geo = { id: "geometryProbe", setup: (host) => ({ capability: () => host.geometry() }) };
  const host = document.createElement("section");
  host.style.cssText = "width:720px;height:360px";
  const main = document.querySelector("main");
  if (c.probe !== "points") main.append(host);
  const api = (window.probe = { frame });
  if (c.probe === "points") {
    const driver = await import("/bench/ref/runtime/driver.mjs");
    await driver.load({ workload: w, arm: "axylo", config: "match-chartjs", files: c.files, seed });
    await driver.prepare();
    await driver.mount();
    const markers = () =>
      document.querySelectorAll(".axylo-line[marker-mid],.axylo-area-line[marker-mid]").length;
    const expected =
      c.variant === "symbols off"
        ? 0
        : w.charts.filter((k) => ["area", "line"].includes(k)).length * (w.series ?? 3);
    if (markers() !== expected)
      throw new Error("Initial marker count " + markers() + " expected " + expected);
    api.run = async () => {
      driver.startOperations();
      await driver.updates();
      const seq = driver.endOperations();
      if (seq.committed.length !== w.steps || markers() !== expected)
        throw new Error("Incomplete point-symbol ablation");
      return { commits: seq.committed.length, markedPaths: markers() };
    };
    return;
  }
  if (c.probe === "leak") {
    const data =
      c.variant === "radar" ? fixture("radar").axylo : fixture("line", 120, 3, 0, seed).axylo;
    const refs = [];
    api.cycles = async (from, to) => {
      for (let i = from + 1; i <= to; i++) {
        const slot = host.appendChild(document.createElement("section"));
        slot.style.cssText = "width:720px;height:360px";
        if (c.variant !== "null") {
          const chart = root[c.variant](slot, data);
          await chart.ready;
          const svg = slot.querySelector(".axylo-stage > svg");
          if (
            !svg ||
            !svg.querySelector(c.variant === "radar" ? "polygon.axylo-area" : "path.axylo-line")
          )
            throw new Error("Missing mounted " + c.variant);
          // Keep identical weak witnesses, never a CDP remote handle to the SVG.
          if (i === 499 || i === 500) refs.push(new WeakRef(svg));
          chart.destroy();
        }
        slot.remove();
      }
    };
    api.survivors = () =>
      refs.map((r) => {
        const svg = r.deref();
        return svg ? (svg.isConnected ? "connected" : "detached") : "collected";
      });
    return;
  }
  const f = fixtures(w, seed)[0];
  const options = f.axylo;
  if (c.probe === "stream") {
    const windowAt = (i) => ({
      data: {
        x: f.x.subarray(i, i + 600),
        series: [{ name: f.labels[0], values: f.ys[0].subarray(i, i + 600) }],
      },
    });
    const features = [];
    if (c.chrome === "default") {
      for (const id of ["tooltip", "crosshair", "legend"]) {
        const { url, key } = defaults[id];
        features.push((await import(url))[key]);
      }
    }
    // Both arms seed the same plugin and wait for the same committed data before timing.
    features.push(stream({ keep: 600 }));
    const chart = lean.line(host, windowAt(0), { features });
    await chart.ready;
    const svg = host.querySelector(".axylo-stage > svg");
    const check = (i) => {
      const data = lean.acceptedData(svg);
      if (
        data?.x.length !== 600 ||
        data.series[0].values.length !== 600 ||
        data.x[0] !== i ||
        data.x[599] !== i + 599
      )
        throw new Error("Wrong committed window at " + i);
    };
    chart.stream.appendBatch(f.x.subarray(0, 600), [f.ys[0].subarray(0, 600)]);
    await frame();
    check(0);
    api.run = async () => {
      for (let i = 1; i <= 300; i++) {
        if (c.method === "append") chart.stream.append(f.x[i + 599], f.ys[0][i + 599]);
        else chart.update(windowAt(i));
        await frame();
        check(i);
      }
      return { commits: 300, samples: 600, firstX: 300, lastX: 899 };
    };
    return;
  }
  if (c.probe === "snap" || c.probe === "multi") {
    const chart = lean.line(host, options, { features: [zoom(), geo] });
    await chart.ready;
    const paths = [...host.querySelectorAll(".axylo-line")];
    if (paths.length !== w.series) throw new Error("Unexpected line count " + paths.length);
    if (c.width && c.variant !== "native snapped") {
      const style = document.createElement("style");
      style.textContent = ".axylo-line{stroke-width:" + c.width + "px}";
      host.append(style);
    }
    const checkWidth = () => {
      if (
        c.width &&
        paths.some((p) => Math.abs(parseFloat(getComputedStyle(p).strokeWidth) - c.width) > 0.0001)
      )
        throw new Error("Effective stroke width differs from requested width");
    };
    checkWidth();
    api.run = async () => {
      let rewritten = 0;
      for (let i = 1; i <= w.steps; i++) {
        const lo = Math.round(f.count * (0.05 + (0.3 * i) / w.steps)),
          hi = f.count - 1 - lo;
        chart.zoom.setDomain([lo, hi]);
        const actual = chart.geometryProbe().xDomain;
        if (actual[0] !== lo || actual[1] !== hi) throw new Error("Missing zoom commit " + i);
        // Control for parsing/serialization on both arms. Only x is snapped, to
        // the centre of its device pixel. The native Retina and gap arms are untouched.
        if (typeof c.snap === "boolean") {
          for (const path of paths) {
            const d = path.getAttribute("d");
            const changed = d.replace(/([ML])(-?[\d.]+),/g, (original, pen, x) =>
              c.snap ? pen + (Math.floor(Number(x) * c.dpr) + 0.5) / c.dpr + "," : original,
            );
            if (changed !== d) rewritten++;
            path.setAttribute("d", changed);
          }
        }
        await frame();
      }
      checkWidth();
      if (c.snap && rewritten !== w.steps)
        throw new Error("Snap treatment did not change each path");
      return { commits: w.steps, paths: paths.length, rewritten };
    };
    return;
  }
  const chart = root.line(host, options);
  await chart.ready;
  const svg = host.querySelector(".axylo-stage > svg"),
    clip = svg.querySelector("clipPath rect");
  if (c.variant === "pointer-events:none") {
    const style = document.createElement("style");
    style.textContent = "main .axylo-line{pointer-events:none}";
    host.append(style);
  }
  let index = null,
    responses = 0;
  chart.on("hover", (detail) => {
    index = detail?.index ?? null;
    responses++;
  });
  const box = svg.getBoundingClientRect();
  const attr = (name) => Number(clip.getAttribute(name));
  const span = Math.min(200, Math.floor(f.count * 0.84));
  const figure = host.querySelector("figure");
  const description = document.getElementById(figure.getAttribute("aria-describedby")).textContent;
  const domain = description.match(/, y from (.+?) to (.+?)\.$/);
  if (!domain) throw new Error("Missing committed line domain");
  const [low, high] = domain.slice(1).map((v) => Number(v.replaceAll(",", "")));
  api.moves = Array.from({ length: 200 }, (_, i) => {
    const rank = Math.round((f.count - 1) * (0.08 + (0.84 * (i % span)) / (span - 1)));
    return {
      x: box.left + attr("x") + (attr("width") * rank) / (f.count - 1),
      y: box.top + attr("y") + (attr("height") * (high - f.ys[0][rank])) / (high - low),
    };
  });
  api.before = () => responses;
  api.after = async (before) => {
    await frame();
    const tip = host.querySelector(".axylo-tooltip");
    if (responses <= before || index == null || !tip || tip.hidden || !tip.textContent)
      throw new Error("Move had no fresh active hover response");
    return tip.textContent;
  };
  if (c.probe === "text") {
    api.observe = () => {
      const tip = host.querySelector(".axylo-tooltip");
      if (!tip) throw new Error("Warm hover did not create tooltip");
      const desc = Object.getOwnPropertyDescriptor(Node.prototype, "textContent");
      if (c.variant === "Text.data") {
        for (const el of [tip, ...tip.querySelectorAll("*")]) {
          Object.defineProperty(el, "textContent", {
            ...desc,
            set(value) {
              if (this.childNodes.length === 1 && this.firstChild instanceof Text)
                this.firstChild.data = value;
              else desc.set.call(this, value);
            },
          });
        }
      }
      const counts = { childList: 0, characterData: 0 };
      const count = (records) => {
        for (const r of records) counts[r.type]++;
      };
      const obs = new MutationObserver(count);
      obs.observe(tip, { subtree: true, childList: true, characterData: true });
      api.mutations = () => {
        count(obs.takeRecords());
        obs.disconnect();
        return counts;
      };
    };
  }
}

async function doubleGc(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
}
async function lifecycle(page, cdp, variant) {
  await cdp.send("Performance.enable");
  const checkpoints = {};
  let prev = 0;
  for (const cycle of [0, 50, 100, 250, 500]) {
    if (cycle) await page.evaluate(([a, b]) => window.probe.cycles(a, b), [prev, cycle]);
    await page.evaluate(() => window.probe.frame());
    await doubleGc(cdp);
    const { metrics } = await cdp.send("Performance.getMetrics");
    const heapBytes = metrics.find((m) => m.name === "JSHeapUsedSize")?.value;
    if (!Number.isFinite(heapBytes)) throw new Error("Missing Performance.JSHeapUsedSize");
    const dom = await cdp.send("Memory.getDOMCounters");
    checkpoints[cycle] = { heapBytes, ...dom };
    prev = cycle;
  }
  const survivors = await page.evaluate(() => window.probe.survivors());
  let afterReplacement;
  if (variant === "radar") {
    // Replacing polar-core's module cursor should release the former last SVG.
    await page.evaluate(() => window.probe.cycles(500, 501));
    await page.evaluate(() => window.probe.frame());
    await doubleGc(cdp);
    afterReplacement = await page.evaluate(() => window.probe.survivors());
  }
  return {
    checkpoints,
    survivors,
    afterReplacement,
    lastSvgRetentionConfirmed:
      variant === "radar" &&
      survivors.join() === "collected,detached" &&
      afterReplacement.join() === "collected,collected",
    bytesPerCycle100to500: (checkpoints[500].heapBytes - checkpoints[100].heapBytes) / 400,
  };
}

function traceCosts(events, probe) {
  const { start, end } = traceWindow(events, "c8");
  const { mainThreadCpuMs, offMainCpuMs, paintCompositeMs } = extractTrace(events, "c8");
  const result = {
    mainThreadCpuMs,
    offMainCpuMs,
    paintCompositeMs,
    wallMs: (end.ts - start.ts) / 1000,
  };
  if (probe === "hover") {
    // Union the target renderer's HitTest wall slices so nested tests count once.
    const ranges = slices(events)
      .filter((e) => e.pid === start.pid && e.tid === start.tid && e.name === "HitTest")
      .map((e) => [Math.max(start.ts, e.ts), Math.min(end.ts, e.ts + e.dur)])
      .filter(([a, b]) => b > a)
      .sort(([a], [b]) => a - b);
    let edge = start.ts,
      elapsed = 0;
    for (const [a, b] of ranges) {
      elapsed += Math.max(0, b - Math.max(edge, a));
      edge = Math.max(edge, b);
    }
    Object.assign(result, { hitTestMs: elapsed / 1000, hitTestSlices: ranges.length });
  }
  if (probe === "snap" || probe === "multi" || probe === "points") {
    const ops = { AAHairlineOp: 0, TextureOp: 0, createTexture: 0, writePixels: 0, SmallPathOp: 0 };
    for (const e of events) {
      if (
        !(e.ts >= start.ts && e.ts <= end.ts) ||
        !["B", "X", "I", "i"].includes(e.ph) ||
        !e.cat?.includes("skia")
      )
        continue;
      for (const key of Object.keys(ops)) if (e.name?.includes(key)) ops[key]++;
    }
    Object.assign(result, ops);
  }
  return result;
}

async function sample(runtime, profile, server, c) {
  const { context, page, cdp } = await newPage(runtime.browser, profile);
  let fail;
  const failed = new Promise((_, reject) => {
    fail = reject;
  });
  page.on("pageerror", fail);
  page.on("response", (r) => {
    if (!r.ok()) fail(new Error("HTTP " + r.status() + " " + r.url()));
  });
  page.on("requestfailed", (r) =>
    fail(new Error("Failed asset " + r.url() + ": " + r.failure()?.errorText)),
  );
  async function measure() {
    await page.goto(server.origin, { waitUntil: "load" });
    if (
      !(await page.evaluate(
        ({ css, dpr }) =>
          devicePixelRatio === dpr &&
          Array.from(document.styleSheets).some(
            (s) => s.href === location.origin + css && s.cssRules.length > 0,
          ),
        { css, dpr: c.dpr },
      ))
    )
      throw new Error("Missing product stylesheet or incorrect page DPR");
    const w = manifest.workloads.find((w) => w.id === c.workload);
    await page.evaluate(preparePage, { c, w, seed, prod, defaults: server.defaults });
    if (c.probe === "leak") return lifecycle(page, cdp, c.variant);
    const hover = c.probe === "hover" || c.probe === "text";
    const moves = hover ? await page.evaluate(() => window.probe.moves) : [];
    async function move(p) {
      const before = await page.evaluate(() => window.probe.before());
      await page.mouse.move(p.x, p.y);
      return page.evaluate((before) => window.probe.after(before), before);
    }
    let nodesBefore;
    if (hover) {
      await move(moves.at(-1));
      if (c.probe === "text") {
        await page.evaluate(() => window.probe.observe());
        nodesBefore = (await cdp.send("Memory.getDOMCounters")).nodes;
      }
    }
    const skia = ["snap", "points", "multi"].includes(c.probe);
    const { events, value } = await collectTrace(
      runtime.session,
      async () => {
        await page.evaluate(() => performance.mark("c8:start"));
        let output;
        if (hover) {
          const labels = createHash("sha256");
          for (const p of moves) labels.update(await move(p)).update("\0");
          output = { moves: moves.length, activePct: 100, labelDigest: labels.digest("hex") };
        } else output = await page.evaluate(() => window.probe.run());
        // Drain the final frame's raster work with the same fence in every condition.
        await page.evaluate(async () => {
          await window.probe.frame();
          await window.probe.frame();
          performance.mark("c8:end");
        });
        return output;
      },
      skia
        ? [...categories, "disabled-by-default-skia", "disabled-by-default-skia.gpu"]
        : categories,
    );
    if (c.probe === "text")
      Object.assign(value, await page.evaluate(() => window.probe.mutations()), {
        nodesBefore,
        nodesAfter: (await cdp.send("Memory.getDOMCounters")).nodes,
      });
    return { ...value, ...traceCosts(events, c.probe) };
  }
  try {
    return await Promise.race([
      measure(),
      failed,
      new Promise((_, reject) => {
        const signal = AbortSignal.timeout(240000);
        signal.addEventListener(
          "abort",
          () => reject(new Error("Probe sample timed out: " + c.workload + " " + c.variant)),
          { once: true },
        );
      }),
    ]);
  } finally {
    await context.close();
  }
}

export function summarizeRuns(rows) {
  const stats = {};
  for (const key of Object.keys(rows[0])) {
    const values = rows.map((r) => r[key]);
    if (values.every(Number.isFinite)) {
      stats[key] = {
        median: quantile(values, 0.5),
        iqr: quantile(values, 0.75) - quantile(values, 0.25),
        n: values.length,
      };
    } else if (values.some((v) => v === null))
      stats[key] = { median: null, iqr: null, n: values.filter(Number.isFinite).length };
  }
  return stats;
}
async function main(args) {
  const { values } = parseArgs({
    args,
    options: { only: { type: "string" }, help: { type: "boolean" } },
  });
  if (values.help)
    return console.log("node bench/ref/measure/c8-probes.mjs [--only " + names.join(",") + "]");
  const selected = values.only?.split(",") ?? names;
  if (new Set(selected).size !== selected.length || selected.some((s) => !names.includes(s)))
    throw new Error("Unknown or duplicate probe: " + selected.join(","));
  const plan = probePlan(selected),
    server = await assets(plan);
  const receipt = { seed, distAndHarnessSha256: server.digest, profiles: {}, results: [] };
  try {
    for (const [dpr, cases] of Map.groupBy(plan, (c) => c.dpr)) {
      const profile = Object.keys(profiles).find(
        (k) => profiles[k].dpr === dpr && profiles[k].cpuRate === 1,
      );
      const runtime = await launchProfile(profile);
      try {
        receipt.profiles[profile] = { ...runtime.record, chrome: runtime.browser.version() };
        for (const [, cohort] of Map.groupBy(cases, (c) =>
          [c.probe, c.probe === "snap" ? "zoom" : c.workload, c.chrome ?? ""].join("/"),
        )) {
          const samples = new Map(cohort.map((c) => [c, []]));
          for (let rep = 0; rep < cohort[0].n; rep++) {
            const order = rep % 2 ? [...cohort].reverse() : cohort;
            for (const [position, c] of order.entries()) {
              console.error(c.probe, c.workload, c.variant, "DPR", dpr, "rep", rep + 1);
              samples
                .get(c)
                .push({ ...(await sample(runtime, profile, server, c)), rep: rep + 1, position });
            }
          }
          if (
            ["hover", "text"].includes(cohort[0].probe) &&
            new Set([...samples.values()].flat().map((r) => r.labelDigest)).size !== 1
          )
            throw new Error("Paired hover readouts differ for " + cohort[0].workload);
          const table = [];
          for (const [c, raw] of samples) {
            const stats = summarizeRuns(raw);
            delete stats.rep;
            delete stats.position;
            receipt.results.push({ ...c, stats, raw });
            for (const [metric, s] of Object.entries(stats))
              table.push({ variant: c.variant, metric, ...s });
            if (c.probe === "leak" && c.variant === "radar")
              console.error(
                "Last-SVG retention confirmations",
                raw.filter((r) => r.lastSvgRetentionConfirmed).length,
                "/",
                raw.length,
              );
          }
          // Keep stdout machine-readable even when it is redirected to a file.
          new console.Console(process.stderr).table(table);
        }
      } finally {
        await runtime.close();
      }
    }
    console.log(JSON.stringify(receipt, null, 2));
  } finally {
    await server.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main(process.argv.slice(2));
