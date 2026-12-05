// Page sections. Lens- and metric-specific blocks are all rendered up front and tagged with
// data-lenses / data-metric, so switching is a single attribute change on <body>.
import * as fig from "./figures.mjs";
import {
  ARMS,
  BUNDLE_GROUPS,
  HARD_WORKLOADS,
  METRICS,
  PHASES,
  RATIO_DIRECTION,
  SIZE_SCOPES,
  UNRANKED,
  armTag,
  bundleGroupLabel,
  coldStartupMs,
  entryMotionNote,
  esc,
  fmtBytes,
  fmtMs,
  fmtValue,
  lineBundle,
  outcome,
  ratioDirection,
  ratioLabel,
  ratioTitle,
  sizeScope,
} from "./shared.mjs";

const perLens = (model, render) =>
  model.lensIds
    .map((id) => `<div data-lenses="${id}">${render(id, model.lens(id))}</div>`)
    .join("");
const section = (id, n, title, lede, body) =>
  `<section id="${id}" aria-labelledby="${id}-h"><header class="sec-head"><span class="sec-n">${n}</span><h2 id="${id}-h">${title}</h2><p>${lede}</p></header>${body}</section>`;
const toggle = (name, options) =>
  `<div class="seg" role="group">${options.map(([v, l], i) => `<button type="button" data-set="${name}" data-value="${v}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>`;

export function header(model) {
  const { run } = model;
  const tabs = model.lensIds
    .map(model.lens)
    .map(
      (l, i) =>
        `<button type="button" role="tab" id="tab-${l.id}" data-lens="${l.id}" aria-selected="${l.id === model.firstLens}" tabindex="${l.id === model.firstLens ? 0 : -1}"><kbd>${i + 1}</kbd>${esc(l.label)} <small>${l.kind}</small></button>`,
    )
    .join("");
  const s = run.sampling ?? {};
  const ribbon = perLens(model, (id, L) => {
    const sum = model.summary(id);
    return `<span><b>Profile</b> ${esc(model.profile)} · ${esc(run.spec.profiles?.[model.profile]?.label ?? "")}</span><span><b>Sampling</b> n=${s.runs ?? "?"} runs / ${s.traceRuns ?? "?"} traces${model.preview ? ' <em class="pill pill-preview">Preview n&lt;5</em>' : ""}</span><span><b>Motion policy</b> ${esc(L.spec.motionPolicy ?? run.spec.motionPolicy)} · entry ${esc(L.spec.entry)}</span><span><b>Matched pairs</b> ${sum.pairs} ranked ${RATIO_DIRECTION} pairs over ${sum.ranked} workloads${L.measured ? "" : " · lens not in this run"}</span>`;
  });
  const dirty = model.dirty
    ? `<p class="callout callout-dirty" role="alert"><b>DIRTY TREE</b> — measured from uncommitted changes; not reproducible from this commit.</p>`
    : "";
  return `<header class="top">${dirty}<div class="brand"><h1>Axylo Bench v3</h1><span class="muted">${esc(run.axylo?.commit?.slice(0, 10) ?? "")} · ${esc(run.finishedAt ?? "")}</span><button type="button" id="theme-toggle" aria-label="Toggle light and dark theme">◐ Theme</button></div><nav role="tablist" aria-label="Comparison lens">${tabs}</nav><div class="ribbon">${ribbon}</div></header>`;
}

const card = (eyebrow, figure, micro, qualifier) =>
  `<article class="card"><p class="eyebrow">${eyebrow}</p><p class="big">${figure}</p>${micro}<p class="qual">${qualifier}</p></article>`;

export function hero(model) {
  return `<section id="hero" aria-label="Executive summary">${perLens(model, (id, L) => {
    const s = model.summary(id);
    const gm = L.peers.map((p) => [p, s.geomean[p]]).filter((x) => x[1]);
    const mem = (arm, m) => model.stat(model.cell(id, "memory-24x-line", arm), m)?.v ?? null;
    const peerBacking = Math.max(0, ...L.peers.map((p) => mem(p, "canvasBackingBytes") ?? 0));
    const szEntry = (arm) => lineBundle(model, L, arm);
    const sz = (arm) => szEntry(arm)?.totalGzipBytes ?? null;
    const axSize = szEntry("axylo");
    const v8 = coldStartupMs(axSize);
    const one = (x) =>
      x ? `${ratioLabel(x.r)} <small>${esc(x.w.id)} vs ${ARMS[x.peer].label}</small>` : "—";
    return `<div class="hero">${[
      card(
        "Axylo leads",
        `${s.leads} <small>/ ${s.ranked}</small>`,
        fig.microBar([
          { v: s.leads, color: "#34d399" },
          { v: s.ranked - s.leads, color: "#fb7185" },
        ]),
        "ranked workloads where Axylo beats every measured peer",
      ),
      card(
        "Geometric mean vs peers",
        // The headline pools every ranked pair; the per-peer split sits right under it.
        s.overall ? ratioLabel(s.overall) : "—",
        fig.microRatio(s.overall),
        gm
          .map(
            ([p, v]) =>
              `<span title="${esc(ratioTitle(v, p))}">${ARMS[p].glyph} ${ratioLabel(v)}</span>`,
          )
          .join(" · ") || "no ranked pairs",
      ),
      card(
        "Biggest win &amp; worst gap",
        `<span class="o-${outcome(s.best?.r)}">${s.best ? ratioLabel(s.best.r).split(" ")[0] : "—"}</span> <small>/</small> <span class="o-${outcome(s.worst?.r)}">${s.worst ? ratioLabel(s.worst.r).split(" ")[0] : "—"}</span>`,
        fig.microRatio(s.worst?.r),
        `win: ${one(s.best)}<br>gap: ${one(s.worst)}`,
      ),
      card(
        "24-chart memory &amp; canvas backing",
        fmtBytes(mem("axylo", "jsHeapRetainedBytes")),
        fig.microBar(
          L.arms.map((a) => ({ v: mem(a, "jsHeapRetainedBytes"), color: ARMS[a].color })),
        ),
        `JS heap · <span class="pill o-win">${fmtBytes(mem("axylo", "canvasBackingBytes"))}</span> vs <span class="pill o-loss">${fmtBytes(peerBacking)}</span> backing`,
      ),
      card(
        model.hasConsumerSizes
          ? `${SIZE_SCOPES.consumer} transfer size`
          : "Representative transfer size",
        fmtBytes(sz("axylo")),
        fig.microBar(L.arms.map((a) => ({ v: sz(a), color: ARMS[a].color }))),
        "line recipe, gzip · " +
          L.peers.map((p) => `${ARMS[p].glyph} ${fmtBytes(sz(p))}`).join(" · ") +
          (model.hasConsumerSizes
            ? `<br>V8 cold startup ${fmtMs(v8)} · bench adapter excluded`
            : ""),
      ),
    ].join("")}</div>`;
  })}</section>`;
}

export function overview(model) {
  const legend = `<p class="legend">${model.legendPeers.map(armTag).join("")}<span>solid = ranked</span><span>hollow = unranked</span><span>whisker = bootstrap 95% CI</span><span>ratio = ${RATIO_DIRECTION}</span><span>log scale 100× faster … 2× slower; arrow = beyond the scale</span><span>${UNRANKED.hover.pill} = hover never activated, not ranked</span></p>`;
  return section(
    "overview",
    1,
    "Overview",
    `Every workload on one shared log scale from 100× faster to 2× slower. Left of the parity rule Axylo costs less. Click a row for evidence.`,
    legend + perLens(model, (id) => fig.forest(model, id)),
  );
}

function parityPills(p, state) {
  const pills = [];
  const atRest = state === "mounted" ? " at rest" : "";
  if (p.tooltipVisible != null)
    pills.push((p.tooltipVisible ? "✓ Tooltip" : "○ No tooltip") + atRest);
  if (p.guideVisible != null)
    pills.push((p.guideVisible ? "✓ Crosshair" : "○ No crosshair") + atRest);
  if (p.legendItems != null)
    pills.push(p.legendItems > 0 ? `✓ Legend (${p.legendItems})` : "○ No legend");
  if (p.animatedObserved) pills.push("≈ First and settled frames differ");
  return pills;
}

export function gallery(model) {
  const shots = (model.run.gallery ?? []).filter(
    (g) => g.dataUri && g.key.profile === model.profile && g.key.arm !== "null",
  );
  // A capture is shown under every lens whose recipe for that arm is the captured config.
  const lensesFor = (g) =>
    model.lensIds.filter((id) => model.run.spec.lenses[id].recipes[g.key.arm] === g.key.config);
  const ids = [...new Set(shots.map((g) => g.key.caseId))];
  const rows = ids
    .map((id) => {
      const mine = shots.filter((g) => g.key.caseId === id);
      const lensSet = [...new Set(mine.flatMap(lensesFor))];
      const tiles = mine
        .map((g) => {
          const cap = `${ARMS[g.key.arm].label} (${g.key.config}) · ${g.state}`;
          return `<figure class="tile" data-wl="${esc(id)}" data-arm="${g.key.arm}" data-state="${esc(g.state)}" data-lenses="${lensesFor(g).join(" ")}" data-cap="${esc(cap)}"><div class="stage"><img data-zoom loading="lazy" width="${g.width}" height="${g.height}" src="${esc(g.dataUri)}" alt="${esc(id + " — " + cap)}"></div><figcaption>${armTag(g.key.arm)} <small>${esc(g.key.config)}</small><span class="pills">${parityPills(
            g.parity ?? {},
            g.state,
          )
            .map((t) => `<span class="pill pill-parity">${t}</span>`)
            .join(
              "",
            )}${g.stable === false ? '<span class="pill pill-timeout">unstable</span>' : ""}</span></figcaption></figure>`;
        })
        .join("");
      return `<div class="gal-row" data-lenses="${lensSet.join(" ")}"><h3>${esc(id)}</h3><div class="gal-grid">${tiles}</div></div>`;
    })
    .join("");
  const empty = perLens(model, (id) =>
    shots.some((g) => lensesFor(g).includes(id))
      ? ""
      : `<p class="empty">No screenshots for this lens. Re-run with <code>--gallery inline</code> (this receipt: <code>--gallery ${esc(model.run.galleryMode ?? "none")}</code>) to capture mounted and hover states.</p>`,
  );
  return section(
    "gallery",
    2,
    "Visual Parity Gallery",
    "Pills show what was visible when each screenshot was taken. Select Hover to see how each chart responded to the pointer.",
    toggle("state", [
      ["mounted", "Mounted"],
      ["hover", "Hover"],
    ]) +
      rows +
      empty,
  ).replace('<section id="gallery"', '<section id="gallery" data-state="mounted"');
}

const unrankedPill = (why) =>
  `<span class="pill pill-motion pill-unranked" title="${esc(UNRANKED[why].title)}">${esc(UNRANKED[why].pill)}</span>`;

function matrixCell(a, unit, max) {
  const partial = a.cell?.status === "partial" && a.stat;
  const { ratio, peer, outcome: result, unranked } = a;
  const pill = partial ? "" : fig.statusPill(a.cell);
  if (pill)
    return `<td class="mc">${pill}${ratio && a.unranked && a.unranked !== "descriptive" ? unrankedPill(a.unranked) : ""}</td>`;
  if (!a.stat) return `<td class="mc muted" title="Metric not measured for this workload">—</td>`;
  const marker = partial ? `<sup class="muted" title="${esc(a.cell.reason)}">partial</sup>` : "";
  const ci =
    a.stat.lo != null
      ? `<i class="ci" title="95% CI ${esc(fmtValue(a.stat.lo, unit))} – ${esc(fmtValue(a.stat.hi, unit))}">±</i>`
      : `<i class="ci ci-none" title="No CI: n=${a.stat.n} (&lt; 2)">·</i>`;
  let r = "";
  let tint = "";
  if (ratio) {
    tint = " t-" + result;
    if (unranked !== "hover") {
      const label = ratioLabel(ratio.ratio);
      const value = peer === "svg-floor" ? `${ratio.ratio.toFixed(3)} (${label})` : label;
      r = `<span class="rl o-${result}" title="${esc(ratioTitle(ratio.ratio, peer))}">${value}</span>`;
    }
    if (unranked) r += unrankedPill(unranked);
  }
  return `<td class="mc${tint}"><span class="bar" style="width:${Math.max(1, (a.stat.v / max) * 100).toFixed(1)}%"></span><span class="num">${esc(fmtValue(a.stat.v, unit))}</span>${marker}${ci}${r}</td>`;
}

export function matrix(model) {
  const pills = toggle("group", [["all", "All"], ...model.groups.map((g) => [g.id, g.short])]);
  const metricBar = `<div class="seg" role="group" aria-label="Metric">${METRICS.map((m, i) => `<button type="button" data-set-metric="${m.id}" aria-pressed="${i === 0}">${m.label}</button>`).join("")}</div>`;
  const tables = perLens(model, (id, L) =>
    METRICS.map((m) => {
      const rows = model.workloads
        .map((w) => {
          const r = model.row(id, w, m.id);
          const max = Math.max(1e-12, r.ax.stat?.v ?? 0, ...r.peers.map((p) => p.stat?.v ?? 0));
          return `<tr data-wl="${esc(w.id)}" data-group="${w.group}" tabindex="0"><th scope="row">${esc(w.id)}${r.metric !== m.id ? ` <small>${esc(r.metric)}</small>` : ""}</th>${matrixCell(r.ax, r.unit, max)}${r.peers.map((p) => matrixCell(p, r.unit, max)).join("")}</tr>`;
        })
        .join("");
      const tally = model.summary(id, m.id);
      return `<table class="matrix" data-metric="${m.id}"><caption>${esc(m.label)} · ${esc(L.label)} · ratio = ${RATIO_DIRECTION} · <span class="tally">${tally.pairs ? `${tally.wins} wins / ${tally.losses} losses over ${tally.pairs} ranked pairs` : "descriptive only, no ranked pairs"}${tally.excluded ? ` · ${tally.excluded} unranked` : ""}</span></caption><thead><tr><th scope="col">Workload</th>${L.arms.map((a) => `<th scope="col">${armTag(a)}${a === "svg-floor" ? ` <small>${ratioDirection(a)}</small>` : ""}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table>`;
    }).join(""),
  );
  const net = perLens(model, (id, L) => {
    const rows = model.workloads
      .map((w) => model.row(id, w, "mainThreadCpuMs"))
      .filter((r) => r.nullCpu != null);
    if (!rows.length) return "";
    const number = (value) => `<td>${esc(fmtValue(value, "ms"))}</td>`;
    return `<details><summary>Net main-thread CPU</summary><p>Each value is the arm median minus the null control median for the same workload and profile.</p><div class="scroll"><table class="plain"><thead><tr><th>Workload</th><th>Null CPU</th>${L.arms.map((arm) => `<th>${armTag(arm)} net CPU</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr><th scope="row">${esc(r.w.id)}</th>${number(r.nullCpu)}${number(r.ax.netCpu)}${r.peers.map((p) => number(p.netCpu)).join("")}</tr>`).join("")}</tbody></table></div></details>`;
  });
  return section(
    "matrix",
    3,
    "Interactive Comparison Matrix",
    "Absolute medians per arm; the label beside each peer is Axylo relative to that peer.",
    `<div class="controls">${pills}${metricBar}</div><div class="scroll">${tables}</div>${net}`,
  ).replace('<section id="matrix"', '<section id="matrix" data-group="all"');
}

export function phasesSection(model) {
  const legend = `<p class="legend">${PHASES.map((p) => `<span><i class="sw" style="background:${p.color}"></i>${p.label}</span>`).join("")}<span><i class="sw sw-hatch"></i>Off-Main / GPU (runs concurrently; never added to the main-thread bar)</span></p>`;
  const body = perLens(
    model,
    (id) =>
      `<div data-mode="norm">${fig.phases(model, id, "norm")}</div><div data-mode="abs">${fig.phases(model, id, "abs")}</div>`,
  );
  return section(
    "phases",
    4,
    "Thread &amp; GPU-Process Phase Breakdown",
    `Where the time goes on the ${HARD_WORKLOADS.length} hardest workloads, including interactive ones.`,
    toggle("mode", [
      ["norm", "Normalized (%)"],
      ["abs", "Absolute (ms)"],
    ]) +
      legend +
      body,
  ).replace('<section id="phases"', '<section id="phases" data-mode="norm"');
}

export function memory(model) {
  const cols = [
    "jsHeapRetainedBytes",
    "rendererPssBytes",
    "canvasBackingBytes",
    "gpuPssBytes",
    "domNodes",
    "eventListeners",
  ];
  const body = perLens(model, (id, L) => {
    const table = L.arms
      .map((arm) => {
        const c = model.cell(id, "memory-24x-line", arm);
        const lk = model.cell(id, "leak-100x-line-3x120", arm);
        return `<tr><th scope="row">${armTag(arm)}</th>${cols.map((m) => `<td class="num">${esc(fmtValue(model.stat(c, m)?.v, model.units[m] === "bytes" ? "bytes" : ""))}</td>`).join("")}<td class="num">${esc(fmtValue(model.stat(lk, "leakSlopeBytesPerCycle")?.v, "bytes/cycle"))}</td><td class="num">${esc(fmtValue(model.stat(lk, "leakDeltaBytes")?.v, "bytes"))}</td><td class="num">${esc(String(model.stat(lk, "domNodeDelta")?.v ?? "—"))}</td></tr>`;
      })
      .join("");
    const leak = fig.leakChart(model, id);
    return `<h3>24 line charts mounted</h3>${fig.lollipops(model, id)}<h3>100 create/destroy cycles</h3>${leak || '<p class="empty">No leak trajectory in this receipt.</p>'}<details><summary>Exact numbers</summary><div class="scroll"><table class="plain"><thead><tr><th>Arm</th>${cols.map((c) => `<th>${c}</th>`).join("")}<th>leak slope (Theil–Sen)</th><th>leakDeltaBytes</th><th>domNodeDelta</th></tr></thead><tbody>${table}</tbody></table></div></details>`;
  });
  return section(
    "memory",
    5,
    "Memory, GPU Canvas Backing &amp; 100-Cycle Leak",
    "Three aligned panels share the same arm rows. Renderer PSS is a signed delta against the blank page; SVG has no canvas backing store.",
    body,
  );
}

export function retina(model) {
  const cfg = model.retina[0]?.c2.key;
  const body = model.retina.length
    ? `<p class="legend"><span>${esc(cfg.caseId)} · ${esc(cfg.config)} recipe · same arm and config at DPR ${esc(model.baselineDpr ?? "—")} and DPR ${esc(model.retinaDpr ?? "—")}</span>${[...new Set(model.retina.map((p) => p.c2.key.arm))].map(armTag).join("")}</p>${fig.retinaSlope(model)}`
    : model.retinaWarning
      ? `<p class="callout" role="alert">${esc(model.retinaWarning)}</p>`
      : `<p class="callout">No Retina companion attached. Run the <code>retina-gpu</code> profile and attach it: <code>node bench/ref/report/index.mjs run.json --retina retina-gpu.json</code></p>`;
  return section(
    "retina",
    6,
    "Retina 2× High-DPI Scaling",
    "What a higher device pixel ratio costs each renderer.",
    body,
  );
}

export function bundle(model) {
  const all = [...model.sizes.values()];
  const groupsOf = (scope) => [
    ...new Set(
      all
        .filter((s) => sizeScope(s) === scope)
        .flatMap((s) => s.recipes.map((r) => r.bundleGroup ?? null)),
    ),
  ];
  const groups = groupsOf(model.defaultScope);
  // A missing bundle group is the package-wide entry; it must never print as "None".
  const matches = (test) => (g) => (g == null ? test("package") : test(String(g)));
  const want = BUNDLE_GROUPS;
  const recipesFor = (scope) =>
    want
      .map(([label, test]) => ({ label, found: groupsOf(scope).filter(matches(test)) }))
      .filter((r) => r.found.length)
      .map(({ label, found: groups }) => ({ label, groups }));
  const recipes = recipesFor(model.defaultScope);
  const missing = want.filter(([, test]) => !groups.some(matches(test))).map(([l]) => l);
  const scoped = model.hasConsumerSizes
    ? `<div class="size-scope" data-scope="consumer"><h3>${SIZE_SCOPES.consumer}</h3><p class="muted">What an application ships: the library import alone, without the bench adapter.</p>${perLens(model, (id) => fig.bundleFigure(model, id, recipes, "consumer"))}</div>` +
      (recipesFor("harness").length
        ? `<details class="size-scope" data-scope="harness"><summary>${SIZE_SCOPES.harness} artifacts (library + bench adapter, as measured in the timing runs)</summary>${perLens(model, (id) => fig.bundleFigure(model, id, recipesFor("harness"), "harness"))}</details>`
        : "")
    : `<div class="size-scope" data-scope="harness"><p class="muted">${SIZE_SCOPES.harness} artifacts: library + bench adapter. This receipt has no adapter-free consumer bundles.</p>${perLens(model, (id) => fig.bundleFigure(model, id, recipes, "harness"))}</div>`;
  const rows = [...model.sizes.values()]
    .filter((s) => s.recipes.some((r) => r.arm !== "null"))
    .map(
      (s) =>
        `<tr><td>${[...new Set(s.recipes.map((r) => ARMS[r.arm]?.label ?? r.arm))].join(", ")}</td><td>${esc([...new Set(s.recipes.map((r) => r.config))].join(", "))}</td><td>${esc([...new Set(s.recipes.map((r) => bundleGroupLabel(r.bundleGroup)))].join(", "))}</td><td data-scope="${sizeScope(s)}">${SIZE_SCOPES[sizeScope(s)]}</td><td class="num" data-v="${s.totalGzipBytes}">${fmtBytes(s.totalGzipBytes)}</td><td class="num" data-v="${s.totalBrotliBytes}">${fmtBytes(s.totalBrotliBytes)}</td><td class="num" data-v="${s.jsMinBytes}">${fmtBytes(s.jsMinBytes)}</td><td class="num" data-v="${s.v8CompileMs}">${fmtMs(s.v8CompileMs)}</td><td class="num" data-v="${s.v8EvaluateMs}">${fmtMs(s.v8EvaluateMs)}</td><td><code>${esc(s.artifactHash.slice(0, 10))}</code></td></tr>`,
    )
    .join("");
  const clock = [
    ...new Set([...model.sizes.values()].map((s) => `${s.v8Clock} clock, ${s.v8Profile}`)),
  ].join("; ");
  return section(
    "bundle",
    7,
    "Bundle Size &amp; V8 Cold Startup",
    `Tree-shaken named imports per recipe, deduplicated by <code>artifactHash</code> (${model.sizes.size} distinct artifacts). V8 timing source: ${esc(clock)}.`,
    scoped +
      (missing.length
        ? `<p class="muted">Not in this receipt: ${missing.join(", ")} recipe.</p>`
        : "") +
      `<details><summary>All ${model.sizes.size} deduplicated artifacts (click a header to sort)</summary><div class="scroll"><table class="plain sortable"><thead><tr>${["Arm", "Config", "Bundle group", "Scope", "gzip", "brotli", "JS min", "V8 compile", "V8 evaluate", "artifact"].map((h) => `<th data-sort>${h}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div></details>`,
  );
}

export function method(model) {
  const { run } = model;
  const e = run.env ?? {};
  const motionNote = entryMotionNote(run.spec);
  const lensRows = model.lensIds
    .map((id) => {
      const s = run.spec.lenses[id];
      return `<tr><th scope="row">${esc(id)}</th><td>${Object.entries(s.recipes)
        .filter(([a]) => a !== "null")
        .map(([a, c]) => `${ARMS[a].label}: ${esc(c)}`)
        .join(
          " · ",
        )}</td><td>${esc(s.entry)}</td><td>${esc(s.update)}</td><td>${s.motionMismatch ? "descriptive (hollow)" : "ranked"}</td></tr>`;
    })
    .join("");
  const exceptions = run.cases
    .filter((c) => c.status !== "ok")
    .map(
      (c) =>
        `<li><b>${esc(c.key.caseId)}</b> · ${ARMS[c.key.arm].label} (${esc(c.key.config)}) · <span class="pill pill-${c.status === "timeout" ? "timeout" : "scope"}">${esc(c.status)}</span> ${esc(c.reason)}</li>`,
    )
    .join("");
  const animated = run.cases.filter((c) => c.animatedByDesign).length;
  const kv = (rows) =>
    `<dl class="kv">${rows
      .filter((r) => r[1] != null)
      .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
      .join("")}</dl>`;
  const p = e.profiles?.[model.profile] ?? {};
  const acc = (title, inner) =>
    `<details class="acc"><summary>${title}</summary>${inner}</details>`;
  return section(
    "method",
    8,
    "Methodology, Parity Audit &amp; Environment",
    "Everything needed to audit or reproduce the numbers above.",
    [
      acc(
        "Lens definitions &amp; motion policy",
        `${motionNote ? `<p>${esc(motionNote)}</p>` : ""}<div class="scroll"><table class="plain"><thead><tr><th>Lens</th><th>Recipes</th><th>Entry</th><th>Update</th><th>Mount ranking</th></tr></thead><tbody>${lensRows}</tbody></table></div>`,
      ),
      acc(
        "Statistical method",
        `<p>Arms are measured in blocked, interleaved pairs (seed ${esc(run.seed)}). Each ratio is <b>${RATIO_DIRECTION}</b> of block medians: below 1 means Axylo costs less. Intervals are bootstrap 95% CIs over blocks. This run: ${run.sampling?.runs} wall runs, ${run.sampling?.traceRuns} trace runs, ${run.sampling?.warmup} warm-up.${model.preview ? " <b>Quick preview:</b> fewer than 5 runs; metrics with n&lt;2 have no interval and are drawn hollow." : ""}</p>`,
      ),
      acc(
        "Ranking hygiene: what never counts as a win or a loss",
        `<ul class="exc"><li><b>${esc(UNRANKED.hover.pill)}</b> · on hover workloads, a pair where either arm recorded <code>hoverActivePct = 0</code> is unranked: a chart that did nothing on hover did no comparable work.</li><li><b>${esc(UNRANKED.noise.pill)}</b> · an Off-Main GPU pair where both arms are under 1 ms is inside trace noise and is left out of win/loss counts and worst-gap headlines.</li><li><b>Wall Settled</b> · measured at a frame checkpoint after render completion and confirmed by two quiet frames. It is descriptive only.</li></ul>`,
      ),
      ...(model.apiPaths.length
        ? [
            acc(
              "API path per recipe",
              `<p>The library call each recipe drives for the measured operation.</p><div class="scroll"><table class="plain api-paths"><thead><tr><th>Workload</th><th>Arm</th><th>Config</th><th>API path</th></tr></thead><tbody>${model.apiPaths.map((x) => `<tr><th scope="row">${esc(x.caseId)}</th><td>${ARMS[x.arm]?.label ?? esc(x.arm)}</td><td>${esc(x.config)}</td><td><code>${esc(x.path)}</code></td></tr>`).join("")}</tbody></table></div>`,
            ),
          ]
        : []),
      acc(
        "Parity audit &amp; exceptions",
        `<p>${animated} physical cases animate by design; ${run.cases.filter((c) => c.nonRanking).length} are non-ranking controls.</p><ul class="exc">${exceptions || "<li>No timeouts or out-of-scope cases.</li>"}</ul>${(run.issues ?? []).length ? `<p class="muted">${run.issues.length} runner issue(s): ${run.issues.map((i) => esc(i.code + " " + (i.caseKey?.caseId ?? ""))).join(", ")}</p>` : ""}`,
      ),
      acc(
        "Environment, hardware &amp; receipt hashes",
        kv([
          ["CPU", `${e.cpu} (${e.logicalCpus} logical)`],
          ["OS", `${e.os} ${e.arch} ${e.kernel}`],
          ["Governor", `${e.governor} · no_turbo ${e.noTurbo}`],
          ["Chrome", `${e.chrome?.version} · sha256 ${e.chrome?.sha256}`],
          ["Renderer", p.renderer],
          ["Affinity", p.affinity],
          ["Node", e.node],
          [
            "Packages",
            Object.entries(e.packages ?? {})
              .map(([k, v]) => `${k}@${v}`)
              .join(", "),
          ],
          ["Axylo commit", `${run.axylo?.commit} (${run.axylo?.subject})`],
          ["Axylo dist SHA-256", run.axylo?.distSha256],
          ["Runner commit", run.runnerCommit],
          ["Spec hash", run.specHash],
          ["Env hash", run.envHash],
          ["Receipt SHA-256", model.receiptSha256],
          [
            "Retina companion",
            model.retinaRun
              ? `${model.retinaRun.envHash} (${model.retinaPath ?? "embedded"})`
              : "none",
          ],
          [
            "Baseline",
            model.baseline
              ? `${model.baseline.axylo?.commit} (${model.baselinePath ?? "attached"})`
              : "none",
          ],
          ["Started / finished", `${run.startedAt} → ${run.finishedAt}`],
        ]),
      ),
    ].join(""),
  );
}

export function overlays() {
  return `<aside id="drawer" role="dialog" aria-modal="false" aria-labelledby="drawer-title" hidden><button type="button" class="close" data-close aria-label="Close workload detail">✕</button><div id="drawer-body"><h3 id="drawer-title">Workload detail</h3></div></aside><div id="lightbox" role="dialog" aria-label="Screenshot at native resolution" hidden data-close><figure class="stage"><img alt=""><figcaption></figcaption></figure></div>`;
}
