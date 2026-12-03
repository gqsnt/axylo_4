#!/usr/bin/env node
// Campaign 7 structural probes. Every number here is a count of DOM mutations, path
// vertices, canvas calls, layers, trace events or heap bytes; nothing is a duration.
// Workloads run step by step on rAF (no 60 Hz submit clock), so each count is a property
// of the product bytes and the browser build, not of machine load.
import { readFile, access } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";

const here = import.meta.dirname;
const root = resolve(here, "../../..");
const certName = "bench/ref/results/c6-phase3-cert";

const usage = `Usage: node bench/ref/measure/c7-structure.mjs <command> [options]

Commands
  stream     300 sliding windows of stream-w600; MutationObserver counts per window
  geometry   zoom-1x100k mount + 60 zooms; SVG line vertices or canvas lineTo calls
  layers     LayerTree drawn layers, snapshot op counts and Skia/invalidation trace counts
  heap       mounted JS heap, DOM counters and resting input listeners for N line-3x120
             charts, plus a 0->100 mount/destroy cycle detached native node check
  all        stream, geometry (DPR 2), layers (zoom DPR 1/1.5/2 + hover polished), heap

Options
  --source dist|cert     product bytes: current packages/axylo/dist (default) or the
                         certified Campaign 6 Phase 3 bundles
  --cert-dir PATH        certified results directory (default: ${certName} in this
                         checkout, else in the main repository)
  --cert-file NAME       certified run whose size rows name the bytes (default desktop-gpu-full.json)
  --arm axylo|uplot      geometry arm (default axylo; stream accepts uplot too)
  --tier TIER            stream/geometry/layers: raw|default|polished (default raw;
                         layers hover defaults to polished); heap: raw|default (default raw)
  --dpr N                device scale factor (geometry default 2, layers default 1)
  --workload ID          layers: zoom-1x100k (default) | hover-3x120-multi
  --css TEXT             layers: extra stylesheet text injected before mount
  --counts LIST          heap: chart counts (default 1,24,96)
  --cycles N             heap: mount/destroy cycles for the detached check (default 100)
  --profile NAME         launch admission profile from spec/v2/manifest.mjs (default
                         desktop-gpu; software-cpu for hosts without the NVIDIA GPU —
                         layer and Skia counts then describe software raster)
  --help                 show this text

The browser is Chrome 158 launched through bench/ref/runtime/browser.mjs (--profile
admission); pages use their own deviceScaleFactor. Output is JSON on stdout. Nothing is
written to bench/ref/results/.`;

const exec = promisify(execFile);
const exists = (p) =>
  access(p).then(
    () => true,
    () => false,
  );
const sorted = (o) =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));

function options(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      source: { type: "string", default: "dist" },
      "cert-dir": { type: "string" },
      "cert-file": { type: "string", default: "desktop-gpu-full.json" },
      arm: { type: "string" },
      tier: { type: "string" },
      dpr: { type: "string" },
      workload: { type: "string" },
      css: { type: "string" },
      counts: { type: "string", default: "1,24,96" },
      cycles: { type: "string", default: "100" },
      profile: { type: "string", default: "desktop-gpu" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  const o = { ...values, command: positionals[0] };
  if (positionals.length > 1)
    throw new Error("Unexpected arguments: " + positionals.slice(1).join(" "));
  if (!["dist", "cert"].includes(o.source)) throw new Error("--source must be dist or cert");
  if (o.arm && !["axylo", "uplot"].includes(o.arm)) throw new Error("--arm must be axylo or uplot");
  if (o.tier && !["raw", "default", "polished"].includes(o.tier))
    throw new Error("Unknown --tier " + o.tier);
  if (o.dpr !== undefined) {
    o.dpr = Number(o.dpr);
    if (!(o.dpr > 0 && o.dpr <= 4)) throw new Error("--dpr must be a number in (0, 4]");
  }
  if (o.workload && !["zoom-1x100k", "hover-3x120-multi"].includes(o.workload))
    throw new Error("--workload must be zoom-1x100k or hover-3x120-multi");
  o.counts = o.counts.split(",").map(Number);
  if (!o.counts.every((n) => Number.isSafeInteger(n) && n > 0))
    throw new Error("--counts must be positive integers");
  o.cycles = Number(o.cycles);
  if (!(Number.isSafeInteger(o.cycles) && o.cycles >= 0))
    throw new Error("--cycles must be a non-negative integer");
  return o;
}

// ---------------------------------------------------------------- product bytes

async function certDir(explicit) {
  if (explicit) return resolve(explicit);
  const candidates = [join(root, certName)];
  try {
    const common = (
      await exec("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root })
    ).stdout.trim();
    candidates.push(join(dirname(common), certName));
  } catch {
    // Outside git the checkout-local path is the only candidate.
  }
  for (const c of candidates) if (await exists(c)) return c;
  throw new Error("Certified results directory not found: " + candidates.join(", "));
}

async function productSource(o) {
  const { sha256 } = await import("../schema/canonical.mjs");
  const cache = new Map();
  if (o.source === "dist") {
    const { bundler } = await import("../runtime/bundles.mjs");
    const pkgDir = join(root, "packages/axylo");
    if (!(await exists(join(pkgDir, "dist"))))
      throw new Error("packages/axylo/dist is missing; run `npm run build` first");
    const manifest = JSON.parse(await readFile(join(pkgDir, "package.json"), "utf8"));
    const compile = bundler({ pkgDir, manifest });
    return {
      describe: { source: "dist", pkgDir: "packages/axylo", version: manifest.version },
      async bytes(tier, arm, w) {
        const b = await compile(tier, arm, w);
        return { js: b.js, css: b.css, jsHash: b.jsHash, cssHash: b.cssHash };
      },
    };
  }
  const dir = await certDir(o["cert-dir"]);
  const run = JSON.parse(await readFile(join(dir, o["cert-file"]), "utf8"));
  const { bundleGroup } = await import("../runtime/bundles.mjs");
  async function evidence(hash) {
    if (hash === sha256(Buffer.alloc(0))) return Buffer.alloc(0);
    const bytes = await readFile(join(dir, "evidence", hash));
    if (sha256(bytes) !== hash) throw new Error("Certified evidence hash mismatch: " + hash);
    return bytes;
  }
  return {
    describe: {
      source: "cert",
      certFile: o["cert-file"],
      axyloCommit: run.axylo?.commit ?? null,
      runnerCommit: run.runnerCommit ?? null,
    },
    async bytes(tier, arm, w) {
      const group = bundleGroup(w),
        key = [tier, arm, group].join("/");
      if (!cache.has(key)) {
        const row = run.sizes.find((s) => s.workload === group && s.tier === tier && s.arm === arm);
        if (!row) throw new Error("No certified bundle for " + key + " in " + o["cert-file"]);
        cache.set(
          key,
          Promise.all([evidence(row.jsSha256), evidence(row.cssSha256)]).then(([js, css]) => ({
            js,
            css,
            jsHash: row.jsSha256,
            cssHash: row.cssSha256,
          })),
        );
      }
      return cache.get(key);
    },
  };
}

// ---------------------------------------------------------------- harness

async function harness(o, fn) {
  const [{ startServer }, { launchProfile }, manifestModule, source] = await Promise.all([
    import("../runtime/server.mjs"),
    import("../runtime/browser.mjs"),
    import("../spec/v2/manifest.mjs"),
    productSource(o),
  ]);
  const { workloads, protocol, profiles } = manifestModule;
  if (!Object.hasOwn(profiles, o.profile)) throw new Error("Unknown --profile " + o.profile);
  const server = await startServer();
  let runtime;
  try {
    runtime = await launchProfile(o.profile);
    const h = {
      server,
      runtime,
      protocol,
      source: source.describe,
      workload(id) {
        const w = workloads.find((x) => x.id === id);
        if (!w) throw new Error("Unknown workload " + id);
        return w;
      },
      // Same page, same driver, same ref.load(cfg) as bench/ref/run.mjs; the probe then
      // imports the identical module URLs so it shares the driver's module instances.
      async open({ w, tier, arm, dpr, canvasCounters = false }) {
        const files = server.register(await source.bytes(tier, arm, w));
        const context = await runtime.browser.newContext({
          deviceScaleFactor: dpr,
          viewport: { width: 1440, height: 1440 },
          locale: "en-US",
          timezoneId: "UTC",
          serviceWorkers: "block",
        });
        try {
          const page = await context.newPage(),
            cdp = await context.newCDPSession(page);
          await cdp.send("Network.enable");
          await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
          await page.goto(server.url, { timeout: protocol.deadlineMs });
          await page.waitForFunction(() => !!window.ref, {}, { timeout: protocol.deadlineMs });
          const cfg = { workload: w, arm, tier, seed: protocol.seed, files };
          await page.evaluate((c) => window.ref.load(c), cfg);
          await page.evaluate(installProbe, {
            files,
            arm,
            tier,
            seed: protocol.seed,
            canvasCounters,
          });
          return { page, cdp, context, files, close: () => context.close() };
        } catch (e) {
          await context.close();
          throw e;
        }
      },
    };
    return await fn(h);
  } finally {
    try {
      await runtime?.close();
    } finally {
      await server.close();
    }
  }
}

// Runs in the page. Self-contained: it is serialized by page.evaluate.
async function installProbe({ files, arm, tier, seed, canvasCounters }) {
  const name = arm.startsWith("echarts-") ? "echarts" : arm;
  const [adapter, product, fx] = await Promise.all([
    import("/adapters/" + name + ".mjs"),
    import(files.js),
    import("/spec/v2/fixtures.mjs"),
  ]);
  const frame = () => new Promise((ok) => requestAnimationFrame(() => ok()));
  const grid = document.querySelector("main");
  const counters = { path2dLineTo: 0, path2dMoveTo: 0, contextLineTo: 0, contextMoveTo: 0 };
  if (canvasCounters) {
    for (const [proto, prefix] of [
      [Path2D.prototype, "path2d"],
      [CanvasRenderingContext2D.prototype, "context"],
    ])
      for (const m of ["lineTo", "moveTo"]) {
        const original = proto[m],
          key = prefix + m[0].toUpperCase() + m.slice(1);
        proto[m] = function (...args) {
          counters[key]++;
          return original.apply(this, args);
        };
      }
  }
  let hosts = [],
    handles = [],
    inputs = [],
    constructors = [];
  const revisions = () => handles.map((h) => h.signal.revision);
  async function settle() {
    let quiet = 0,
      guard = 0,
      last = revisions();
    while (quiet < 2) {
      await frame();
      if (++guard > 600) throw new Error("Chart never settled");
      const next = revisions();
      quiet = next.some((v, i) => v !== last[i]) ? 0 : quiet + 1;
      last = next;
    }
  }
  // Wait for evidence that the submitted update was drawn, then for two quiet frames.
  async function committed(h, revision, before, accept = () => true) {
    for (let guard = 0; ; guard++) {
      await frame();
      const drawn = h.signal.revision !== revision || (h.signature && h.signature() !== before);
      if (drawn && accept()) break;
      if (guard > 240) throw new Error("Update was never committed");
    }
    await settle();
    h.check?.();
  }
  function parsePath(d) {
    const t = d.match(/[A-Za-z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
    let cmd = "",
      i = 0,
      x = 0,
      y = 0,
      sx = 0,
      sy = 0;
    const s = { n: 0, subpaths: 0, vertical: 0, horizontal: 0, diagonal: 0, zero: 0 };
    const num = () => {
      const v = Number(t[i++]);
      if (!Number.isFinite(v)) throw new Error("Malformed path data");
      return v;
    };
    const seg = (nx, ny) => {
      const dx = nx - x,
        dy = ny - y;
      if (dx === 0 && dy === 0) s.zero++;
      else if (dx === 0) s.vertical++;
      else if (dy === 0) s.horizontal++;
      else s.diagonal++;
      x = nx;
      y = ny;
      s.n++;
    };
    while (i < t.length) {
      if (/^[A-Za-z]$/.test(t[i])) cmd = t[i++];
      switch (cmd) {
        case "M":
        case "m": {
          const nx = num(),
            ny = num();
          x = cmd === "m" ? x + nx : nx;
          y = cmd === "m" ? y + ny : ny;
          sx = x;
          sy = y;
          s.n++;
          s.subpaths++;
          cmd = cmd === "m" ? "l" : "L";
          break;
        }
        case "L":
          seg(num(), num());
          break;
        case "l": {
          const dx = num(),
            dy = num();
          seg(x + dx, y + dy);
          break;
        }
        case "H":
          seg(num(), y);
          break;
        case "h":
          seg(x + num(), y);
          break;
        case "V":
          seg(x, num());
          break;
        case "v":
          seg(x, y + num());
          break;
        case "Z":
        case "z":
          x = sx;
          y = sy;
          cmd = "";
          break;
        default:
          throw new Error("Unsupported path command " + JSON.stringify(cmd || t[i]));
      }
    }
    return s;
  }
  function section(node, host) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    for (let e = el; e && e !== host; e = e.parentElement) {
      if (e.classList.contains("axylo-x")) return "x";
      if (e.classList.contains("axylo-y")) return "y";
    }
    for (let e = el; e && e !== host.parentElement; e = e.parentElement) {
      const c = e.getAttribute("class")?.trim();
      if (c) return "class:" + c.split(/\s+/)[0];
    }
    return "class:-";
  }
  const nodeName = (n) => (n.nodeType === 1 ? n.localName : n.nodeName.toLowerCase());
  const bump = (m, k, by = 1) => (m[k] = (m[k] ?? 0) + by);

  window.c7 = {
    async prepare(w) {
      if (handles.length || hosts.length) throw new Error("Unreleased prior fixture");
      const multi = w.charts.length > 1,
        cols = multi ? 4 : 1;
      Object.assign(grid.style, {
        width: (multi ? 1400 : 720) + "px",
        gridTemplateColumns: "repeat(" + cols + ", minmax(0,1fr))",
        gridAutoRows: (multi ? 200 : 360) + "px",
      });
      inputs = fx.fixtures(w, seed);
      hosts = w.charts.map(() => grid.appendChild(document.createElement("section")));
      const boxes = hosts.map((host) => {
        const r = host.getBoundingClientRect();
        return { width: r.width, height: r.height };
      });
      constructors = inputs.map((fix, i) => adapter.prepare(product, fix, tier, boxes[i], w, arm));
      await document.fonts.ready;
      await frame();
    },
    async mount() {
      for (let i = 0; i < hosts.length; i++) handles.push(constructors[i](hosts[i]));
      await Promise.all(handles.flatMap((h) => [h.signal.done, h.ready]));
      await settle();
      for (const h of handles) h.check?.();
    },
    release() {
      for (const h of handles) h.destroy();
      grid.replaceChildren();
      handles = [];
      hosts = [];
      inputs = [];
      constructors = [];
    },
    style(text) {
      const s = document.createElement("style");
      s.textContent = text;
      document.head.append(s);
    },
    dpr: () => window.devicePixelRatio,
    resetCounters() {
      for (const k of Object.keys(counters)) counters[k] = 0;
    },
    counters: () => ({ ...counters }),
    paths() {
      const host = hosts[0];
      let list = [...host.querySelectorAll("path.axylo-line")];
      if (!list.length) list = [...host.querySelectorAll(".axylo-series path")];
      return list.map((p) => {
        const d = p.getAttribute("d") ?? "";
        return { ...parsePath(d), chars: d.length, strokeWidth: getComputedStyle(p).strokeWidth };
      });
    },
    canvases: () => hosts[0].querySelectorAll("canvas").length,
    async zoom(steps, snapshots, kind) {
      const h = handles[0],
        count = inputs[0].count,
        out = {};
      const measure = () => (kind === "svg" ? window.c7.paths() : { ...counters });
      for (let id = 1; id <= steps; id++) {
        const min = Math.round(count * (0.05 + (0.3 * id) / steps)),
          max = count - 1 - min;
        const before = h.signature?.(),
          revision = h.signal.revision;
        window.c7.resetCounters();
        h.zoom(min, max);
        await committed(h, revision, before);
        const d = h.domain?.();
        if (d && !(Math.abs(d[0] - min) < 0.01 && Math.abs(d[1] - max) < 0.01))
          throw new Error("Incorrect zoom domain at " + id + ": " + d);
        if (snapshots.includes(id)) out["z" + id] = measure();
      }
      return out;
    },
    hoverPoints(n) {
      const host = hosts[0],
        rect = host.getBoundingClientRect(),
        plot = handles[0].bounds?.() ?? rect;
      const b = {
        x: Math.max(rect.left, plot.left),
        y: Math.max(rect.top, plot.top),
        right: Math.min(rect.right, plot.left + plot.width),
        bottom: Math.min(rect.bottom, plot.top + plot.height),
      };
      return Array.from({ length: n }, (_, i) => ({
        x: b.x + (b.right - b.x) * (0.08 + (0.84 * i) / (n - 1)),
        y: b.y + (b.bottom - b.y) * (0.52 + 0.06 * Math.sin(i)),
      }));
    },
    async afterHover() {
      await frame();
      await settle();
      return handles[0].hoverState();
    },
    async stream(steps) {
      const h = handles[0],
        host = hosts[0],
        count = inputs[0].count;
      const totals = {},
        added = {},
        removed = {},
        y = {};
      let membershipWindows = 0,
        yWindows = 0,
        records = 0,
        verified = 0;
      const pending = [];
      const observer = new MutationObserver((list) => pending.push(...list));
      observer.observe(host, {
        subtree: true,
        attributes: true,
        childList: true,
        characterData: true,
      });
      try {
        for (let i = 1; i <= steps; i++) {
          const before = h.signature?.(),
            revision = h.signal.revision;
          h.append(i);
          await committed(h, revision, before, () => {
            const [n, end] = h.window();
            return n === count && end === count - 1 + i;
          });
          const [n, end] = h.window();
          if (n !== 600 || end !== 599 + i)
            throw new Error(
              "Window " + i + " is [" + n + ", " + end + "], expected [600, " + (599 + i) + "]",
            );
          verified++;
          pending.push(...observer.takeRecords());
          let member = false,
            touchedY = false;
          for (const r of pending.splice(0)) {
            records++;
            const where = section(r.target, host);
            if (r.type === "childList") {
              for (const [nodes, sign, into] of [
                [r.addedNodes, "+", added],
                [r.removedNodes, "-", removed],
              ])
                for (const node of nodes) {
                  const key = nodeName(node) + "/" + where + "/" + sign + "child";
                  bump(into, key);
                  bump(totals, key);
                  member = true;
                  if (where === "y") (bump(y, key), (touchedY = true));
                }
              continue;
            }
            const owner =
              r.type === "characterData" ? (r.target.parentElement ?? r.target) : r.target;
            const key =
              nodeName(owner) +
              "/" +
              where +
              "/" +
              (r.type === "attributes" ? "@" + r.attributeName : "#text");
            bump(totals, key);
            if (where === "y") (bump(y, key), (touchedY = true));
          }
          if (member) membershipWindows++;
          if (touchedY) yWindows++;
        }
      } finally {
        observer.disconnect();
      }
      return { added, removed, y, totals, membershipWindows, yWindows, records, verified };
    },
  };
}

// ---------------------------------------------------------------- commands

async function stream(h, o) {
  const w = h.workload("stream-w600"),
    arm = o.arm ?? "axylo",
    tier = o.tier ?? "raw";
  const t = await h.open({ w, tier, arm, dpr: o.dpr ?? 1 });
  try {
    await t.page.evaluate((x) => window.c7.prepare(x), w);
    await t.page.evaluate(() => window.c7.mount());
    const r = await t.page.evaluate((n) => window.c7.stream(n), w.steps);
    if (r.verified !== w.steps)
      throw new Error("Only " + r.verified + " of " + w.steps + " windows verified");
    return {
      workload: w.id,
      arm,
      tier,
      windows: w.steps,
      verifiedWindows: r.verified,
      membership: {
        windowsWithChildList: r.membershipWindows,
        added: sorted(r.added),
        removed: sorted(r.removed),
      },
      yChanges: { windows: r.yWindows, byKey: sorted(r.y) },
      totals: { records: r.records, byKey: sorted(r.totals) },
    };
  } finally {
    await t.close();
  }
}

async function geometry(h, o) {
  const w = h.workload("zoom-1x100k"),
    arm = o.arm ?? "axylo",
    tier = o.tier ?? "raw",
    dpr = o.dpr ?? 2;
  const canvas = arm !== "axylo";
  const t = await h.open({ w, tier, arm, dpr, canvasCounters: canvas });
  try {
    await t.page.evaluate((x) => window.c7.prepare(x), w);
    await t.page.evaluate(() => window.c7.resetCounters());
    await t.page.evaluate(() => window.c7.mount());
    const measure = () =>
      t.page.evaluate((c) => (c ? window.c7.counters() : window.c7.paths()), canvas);
    const mount = await measure();
    const steps = await t.page.evaluate(
      ([n, k]) => window.c7.zoom(n, [1, 30, 60], k),
      [w.steps, canvas ? "canvas" : "svg"],
    );
    const count = canvas ? await t.page.evaluate(() => window.c7.canvases()) : mount.length;
    return {
      workload: w.id,
      arm,
      tier,
      dpr: { requested: dpr, window: await t.page.evaluate(() => window.c7.dpr()) },
      unit: canvas
        ? "canvas calls per committed step (count = canvases)"
        : "path.axylo-line (count = paths)",
      count,
      mount,
      z1: steps.z1,
      z30: steps.z30,
      z60: steps.z60,
    };
  } finally {
    await t.close();
  }
}

const traceKeys = [
  "AAHairlineOp",
  "GrGpu::createTexture",
  "GrGpu::writePixels",
  "addDrawOp",
  "OpsTask::onExecute",
  "TextureOp",
  "FillRectOp",
  "copySurface",
  "ImageFilter",
  "flushSurfaces",
  "ResolveStyle",
  "saveLayer",
];
const traceCategories = [
  "disabled-by-default-skia",
  "disabled-by-default-skia.gpu",
  "disabled-by-default-devtools.timeline.invalidationTracking",
  "devtools.timeline",
  "blink",
  "cc",
];
function traceCounts(events) {
  const counts = Object.fromEntries([...traceKeys, "commitCount"].map((k) => [k, 0]));
  const invalidations = {};
  for (const e of events) {
    // B/E pairs describe one occurrence; count the opening half only.
    if (!e.name || e.ph === "E" || e.ph === "M") continue;
    for (const k of traceKeys) if (e.name.includes(k)) counts[k]++;
    if (e.name === "Commit") counts.commitCount++;
    if (e.cat?.includes("invalidationTracking")) bump(invalidations, e.name);
  }
  return { ...counts, invalidationTracking: sorted(invalidations) };
}
const bump = (m, k, by = 1) => (m[k] = (m[k] ?? 0) + by);

async function layers(h, o, overrides = {}) {
  const { collectTrace } = await import("./trace.mjs");
  const id = overrides.workload ?? o.workload ?? "zoom-1x100k",
    w = h.workload(id),
    hover = w.operation === "hover";
  const tier = overrides.tier ?? o.tier ?? (hover ? "polished" : "raw"),
    dpr = overrides.dpr ?? o.dpr ?? 1,
    arm = "axylo";
  const t = await h.open({ w, tier, arm, dpr });
  try {
    if (o.css) await t.page.evaluate((s) => window.c7.style(s), o.css);
    let tree = null;
    t.cdp.on("LayerTree.layerTreeDidChange", (e) => {
      if (e.layers) tree = e.layers;
    });
    await t.cdp.send("DOM.enable");
    await t.cdp.send("LayerTree.enable");
    await t.page.evaluate((x) => window.c7.prepare(x), w);
    await t.page.evaluate(() => window.c7.mount());
    const points = hover ? await t.page.evaluate((n) => window.c7.hoverPoints(n), w.steps) : null;
    let hoverMisses = 0;
    const { events } = await collectTrace(
      h.runtime.session,
      async () => {
        if (!hover) return t.page.evaluate((n) => window.c7.zoom(n, [], "svg"), w.steps);
        for (const p of points) {
          await t.page.mouse.move(p.x, p.y);
          const state = await t.page.evaluate(() => window.c7.afterHover());
          if (state == null || (Array.isArray(state) && !state.length)) hoverMisses++;
        }
      },
      traceCategories,
    );
    // The layer tree event follows the next compositor commit.
    for (let i = 0; i < 4; i++)
      await t.page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
    const drawn = [];
    for (const layer of tree ?? []) {
      if (!layer.drawsContent || !(layer.width * layer.height > 0)) continue;
      const entry = {
        bounds: [layer.offsetX, layer.offsetY, layer.width, layer.height],
        paintCount: layer.paintCount,
        reasons: [],
        ops: {},
      };
      try {
        const r = await t.cdp.send("LayerTree.compositingReasons", { layerId: layer.layerId });
        entry.reasons = [...(r.compositingReasonIds ?? r.compositingReasons ?? [])].sort();
      } catch (e) {
        entry.reasonsError = e.message;
      }
      try {
        const { snapshotId } = await t.cdp.send("LayerTree.makeSnapshot", {
          layerId: layer.layerId,
        });
        try {
          const { commandLog } = await t.cdp.send("LayerTree.snapshotCommandLog", { snapshotId });
          const ops = {};
          for (const c of commandLog) bump(ops, c.method ?? "?");
          entry.ops = sorted(ops);
        } finally {
          await t.cdp.send("LayerTree.releaseSnapshot", { snapshotId });
        }
      } catch (e) {
        entry.opsError = e.message;
      }
      drawn.push(entry);
    }
    const ops = {};
    for (const l of drawn) for (const [k, v] of Object.entries(l.ops)) bump(ops, k, v);
    return {
      workload: w.id,
      arm,
      tier,
      css: o.css ?? null,
      devicePixelRatio: dpr,
      windowDevicePixelRatio: await t.page.evaluate(() => window.c7.dpr()),
      steps: w.steps,
      ...(hover && { hoverMisses }),
      layerTreeSeen: tree !== null,
      drawnLayers: drawn.length,
      paintCount: drawn.reduce((s, l) => s + (l.paintCount ?? 0), 0),
      ops: sorted(ops),
      layers: drawn,
      trace: traceCounts(events),
    };
  } finally {
    await t.close();
  }
}

const inputType =
  /^(pointer|mouse|touch|key|wheel|focus|blur|click|dblclick|auxclick|contextmenu|gotpointercapture|lostpointercapture)/;
async function listenersOf(cdp, objectId, depth = 0) {
  const { listeners } = await cdp.send("DOMDebugger.getEventListeners", { objectId, depth });
  const byType = {};
  for (const l of listeners) if (inputType.test(l.type)) bump(byType, l.type);
  return byType;
}
async function restingListeners(cdp) {
  const group = "c7-listeners";
  try {
    const out = {};
    for (const [name, expr] of [
      ["window", "window"],
      ["document", "document"],
    ]) {
      const { result } = await cdp.send("Runtime.evaluate", {
        expression: expr,
        objectGroup: group,
      });
      out[name] = sorted(await listenersOf(cdp, result.objectId));
    }
    const { result } = await cdp.send("Runtime.evaluate", {
      expression: "[...document.querySelectorAll('main figure')]",
      objectGroup: group,
    });
    const { result: props } = await cdp.send("Runtime.getProperties", {
      objectId: result.objectId,
      ownProperties: true,
    });
    const figures = {},
      figureSubtrees = {};
    let figureCount = 0;
    for (const p of props)
      if (/^\d+$/.test(p.name) && p.value?.objectId) {
        figureCount++;
        for (const [k, v] of Object.entries(await listenersOf(cdp, p.value.objectId)))
          bump(figures, k, v);
        // Charts may bind below the figure (svg, stage); -1 walks the whole subtree.
        for (const [k, v] of Object.entries(await listenersOf(cdp, p.value.objectId, -1)))
          bump(figureSubtrees, k, v);
      }
    const total = (m) => Object.values(m).reduce((s, v) => s + v, 0);
    return {
      window: out.window,
      document: out.document,
      figures: sorted(figures),
      figureSubtrees: sorted(figureSubtrees),
      figureCount,
      total: total(out.window) + total(out.document) + total(figureSubtrees),
    };
  } finally {
    await cdp.send("Runtime.releaseObjectGroup", { objectGroup: group });
  }
}
async function heapSample(cdp) {
  await cdp.send("HeapProfiler.collectGarbage");
  await cdp.send("HeapProfiler.collectGarbage");
  const heap = await cdp.send("Runtime.getHeapUsage"),
    dom = await cdp.send("Memory.getDOMCounters");
  return {
    jsHeapUsedBytes: heap.usedSize,
    jsHeapTotalBytes: heap.totalSize,
    domNodes: dom.nodes,
    jsEventListeners: dom.jsEventListeners,
    documents: dom.documents,
  };
}
const minus = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k] - b[k]]));
async function detachedNative(cdp) {
  const chunks = [];
  const on = (e) => chunks.push(e.chunk);
  cdp.on("HeapProfiler.addHeapSnapshotChunk", on);
  try {
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false });
    const { snapshot, nodes } = JSON.parse(chunks.join(""));
    const f = snapshot.meta.node_fields,
      detached = f.indexOf("detachedness"),
      type = f.indexOf("type");
    if (detached < 0 || type < 0) throw new Error("Heap snapshot has no detachedness metadata");
    const native = snapshot.meta.node_types[type].indexOf("native");
    let count = 0;
    for (let i = 0; i < nodes.length; i += f.length)
      if (nodes[i + detached] === 2 && nodes[i + type] === native) count++;
    return count;
  } finally {
    cdp.off("HeapProfiler.addHeapSnapshotChunk", on);
  }
}

async function heap(h, o) {
  const base = h.workload("line-3x120"),
    tier = o.tier ?? "raw",
    arm = "axylo";
  if (!["raw", "default"].includes(tier)) throw new Error("heap --tier must be raw or default");
  const mounts = [];
  for (const n of o.counts) {
    const w = { ...base, charts: Array(n).fill("line") };
    const t = await h.open({ w, tier, arm, dpr: 1 });
    try {
      const blank = await heapSample(t.cdp);
      await t.page.evaluate((x) => window.c7.prepare(x), w);
      const fixture = await heapSample(t.cdp);
      await t.page.evaluate(() => window.c7.mount());
      const mounted = await heapSample(t.cdp);
      const delta = minus(mounted, fixture);
      mounts.push({
        charts: n,
        blank,
        fixture,
        mounted,
        mountedMinusFixture: delta,
        perChartJsHeapBytes: Math.round(delta.jsHeapUsedBytes / n),
        restingInputListeners: await restingListeners(t.cdp),
      });
    } finally {
      await t.close();
    }
  }
  const t = await h.open({ w: base, tier, arm, dpr: 1 });
  let cycle;
  try {
    const at0 = { ...(await heapSample(t.cdp)), detachedNativeNodes: await detachedNative(t.cdp) };
    for (let i = 0; i < o.cycles; i++) {
      await t.page.evaluate((x) => window.c7.prepare(x), base);
      await t.page.evaluate(() => window.c7.mount());
      await t.page.evaluate(() => window.c7.release());
    }
    const atN = { ...(await heapSample(t.cdp)), detachedNativeNodes: await detachedNative(t.cdp) };
    cycle = { cycles: o.cycles, at0, ["at" + o.cycles]: atN, delta: minus(atN, at0) };
  } finally {
    await t.close();
  }
  return { workload: base.id, arm, tier, mounts, cycle };
}

async function all(h, o) {
  const s = await stream(h, { ...o, dpr: undefined });
  const g = await geometry(h, { ...o, dpr: 2 });
  const zoomLayers = [];
  for (const dpr of [1, 1.5, 2])
    zoomLayers.push(await layers(h, o, { workload: "zoom-1x100k", dpr, tier: o.tier ?? "raw" }));
  const hoverLayers = await layers(h, o, {
    workload: "hover-3x120-multi",
    dpr: 1,
    tier: "polished",
  });
  const m = await heap(h, { ...o, tier: o.tier === "default" ? "default" : "raw" });
  const layerSummary = (l) => ({
    workload: l.workload,
    tier: l.tier,
    dpr: [l.devicePixelRatio, l.windowDevicePixelRatio],
    drawnLayers: l.drawnLayers,
    paintCount: l.paintCount,
    ops: l.ops,
    trace: l.trace,
    ...(l.hoverMisses !== undefined && { hoverMisses: l.hoverMisses }),
  });
  return {
    stream: {
      verifiedWindows: s.verifiedWindows,
      windowsWithChildList: s.membership.windowsWithChildList,
      yWindows: s.yChanges.windows,
      records: s.totals.records,
      byKey: s.totals.byKey,
    },
    geometry: {
      arm: g.arm,
      dpr: g.dpr,
      count: g.count,
      mount: g.mount,
      z1: g.z1,
      z30: g.z30,
      z60: g.z60,
    },
    layers: [...zoomLayers.map(layerSummary), layerSummary(hoverLayers)],
    heap: {
      mounts: m.mounts.map((x) => ({
        charts: x.charts,
        jsHeapBytes: x.mountedMinusFixture.jsHeapUsedBytes,
        perChartJsHeapBytes: x.perChartJsHeapBytes,
        domNodes: x.mountedMinusFixture.domNodes,
        jsEventListeners: x.mountedMinusFixture.jsEventListeners,
        restingInputListeners: x.restingInputListeners.total,
      })),
      cycle: { cycles: m.cycle.cycles, delta: m.cycle.delta },
    },
  };
}

const commands = { stream, geometry, layers, heap, all };

export async function main(argv) {
  const o = options(argv);
  if (o.help || !o.command) {
    process.stdout.write(usage + "\n");
    return o.help ? 0 : 2;
  }
  const command = commands[o.command];
  if (!command) throw new Error("Unknown command " + o.command + "\n\n" + usage);
  const result = await harness(o, async (h) => ({
    command: o.command,
    product: h.source,
    profile: o.profile,
    renderer: h.runtime.record.renderer,
    seed: h.protocol.seed,
    result: await command(h, o),
  }));
  process.stdout.write(JSON.stringify(result, null, o.command === "all" ? 0 : 2) + "\n");
  return 0;
}

if (resolve(process.argv[1] ?? "") === import.meta.filename) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(
      "c7-structure: " + (process.env.C7_DEBUG ? e?.stack : (e?.message ?? e)) + "\n",
    );
    process.exitCode = 1;
  }
}
