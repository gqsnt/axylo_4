#!/usr/bin/env node
// Assembles the single self-contained Campaign 6 HTML report from validated receipts.
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ARMS,
  ARM_LABEL,
  PEERS,
  CATEGORY_ORDER,
  CATEGORY_LABEL,
  PARITY_BAND,
  loadReceipt,
  loadSize,
  buildReport,
  pctDiff,
} from "./data.mjs";
import {
  esc,
  fmtNumber,
  fmtValue,
  fmtPct,
  fmtTimes,
  fmtBytes,
  fmtMs,
  CSS,
  THEME_SCRIPT,
  diffStrip,
  forest,
  stackedBars,
  capBar,
  armBars,
} from "./visuals.mjs";

const TIER_LETTER = { raw: "R", default: "D", polished: "P" };
const VERDICT_LABEL = {
  certified: "Certified #1",
  "median-1": "Median #1",
  parity: "≈ Parity",
  trailing: "Trailing",
  "no-peer": "no peer",
  "no-axylo": "no Axylo reading",
};
const short = (sha) => esc(String(sha ?? "").slice(0, 7));

function cellHtml(cell, metric) {
  // Wall latency is secondary evidence: it stays visible even when the primary
  // metric is unavailable, so a partial row never hides a reading it has.
  const wall =
    cell.wall && Number.isFinite(cell.wall.median)
      ? `<span class="sub" title="${esc(cell.wall.metric)}">wall ${esc(fmtMs(cell.wall.median))}</span>`
      : "";
  switch (cell.state) {
    case "excluded":
      return `<span class="s-excluded" title="${esc(cell.reason)}">excl.</span>`;
    case "unsupported":
      return `<span class="s-unsupported" title="${esc(cell.reason)}">n/s</span>`;
    case "timeout":
      return `<span class="s-timeout" title="${esc(cell.reason)}">timeout</span>`;
    case "error":
      return `<span class="s-error" title="${esc(cell.reason)}">err</span>`;
    case "missing":
      return `<span class="s-missing" title="${esc(cell.reason)}">missing</span>`;
    case "unavailable":
      return `<span class="s-unavailable" title="${esc(cell.reason)}">unavail.</span>${wall}`;
  }
  const r = cell.reading;
  const partial =
    cell.state === "partial" ? `<span class="s-partial" title="${esc(cell.reason)}">ᵖ</span>` : "";
  return `${esc(fmtValue(r.median, metric))}${partial}<span class="sub">IQR ${esc(fmtValue(r.iqr, metric))}</span>${wall}`;
}

function tint(cmp) {
  if (!cmp || !Number.isFinite(cmp.ratio)) return "";
  // Peer cell is green when Axylo beats this peer.
  return cmp.ratio < 1 - PARITY_BAND ? "win" : cmp.ratio > 1 + PARITY_BAND ? "lag" : "par";
}

function cmpText(cmp, metric) {
  if (!cmp) return "—";
  if (cmp.source === "delta")
    return "Δ " + (cmp.delta > 0 ? "+" : "") + fmtValue(cmp.delta, metric) + " (abs.)";
  const ci = cmp.ci95
    ? ` [${fmtPct(pctDiff(cmp.ci95[0]))}, ${fmtPct(pctDiff(cmp.ci95[1]))}]`
    : " derived";
  return fmtPct(pctDiff(cmp.ratio)) + ci;
}

function verdictTag(t) {
  const tags = [
    `<span class="tag t-${esc(t.verdict)}">${esc(VERDICT_LABEL[t.verdict] ?? t.verdict)}</span>`,
  ];
  if (t.floorBound)
    tags.push(
      `<span class="tag t-floor" title="Raw Axylo is within 15% of the null control or null accounts for more than 70% of its CPU">floor-bound</span>`,
    );
  if (t.nonRanking)
    tags.push(`<span class="tag t-nr" title="Default tier is non-ranking">non-ranking</span>`);
  return tags.join(" ");
}

function matrixSection(model) {
  const head = `<thead><tr><th class="l">Workload</th><th class="l">Tier</th>${ARMS.map((a) => `<th>${esc(ARM_LABEL[a])}</th>`).join("")}<th class="l">Rank &amp; status</th><th class="l">vs best peer (paired CI95)</th><th>Off-main</th></tr></thead>`;
  const groups = CATEGORY_ORDER.map((cat) => {
    const ws = model.matrix.filter((w) => w.category === cat);
    if (!ws.length) return "";
    const bodies = ws
      .map((w) => {
        const rows = w.tiers
          .map((t, i) => {
            const cells = ARMS.map((arm) => {
              const c = t.cells[arm];
              const cls = arm !== "axylo" && arm !== "null" ? tint(c.cmp) : "";
              const vs =
                c.cmp && arm !== "axylo"
                  ? `<span class="sub">${esc(c.cmp.source === "delta" ? "abs. Δ" : fmtNumber(c.cmp.ratio, 2) + "×" + (c.cmp.source === "derived" ? " d" : ""))}</span>`
                  : "";
              return `<td class="num ${cls}">${cellHtml(c, w.metric)}${vs}</td>`;
            }).join("");
            const best = t.best;
            const diff = best
              ? `${diffStrip(best.cmp, 120, w.caseId + " " + t.tier + " Axylo vs " + ARM_LABEL[best.arm])}<span class="mono">${esc(cmpText(best.cmp, w.metric))}</span> <span class="sub">vs ${esc(ARM_LABEL[best.arm])}</span>`
              : "—";
            const first =
              i === 0
                ? `<td class="wl l" rowspan="${w.tiers.length}" id="w-${esc(w.caseId)}"><a class="anchor" href="#w-${esc(w.caseId)}">${esc(w.caseId)}</a><span class="sub">${esc(w.metric)}</span></td>`
                : "";
            return `<tr>${first}<td class="l">${esc(TIER_LETTER[t.tier] ?? t.tier)}</td>${cells}<td class="l">${verdictTag(t)}</td><td class="l">${diff}</td><td class="num">${esc(t.offMain ? fmtMs(t.offMain.median) : "—")}</td></tr>`;
          })
          .join("");
        return `<tbody class="wl">${rows}</tbody>`;
      })
      .join("");
    return `<tbody><tr class="grp"><th colspan="${ARMS.length + 5}">${esc(CATEGORY_LABEL[cat])} (${ws.length})</th></tr></tbody>${bodies}`;
  }).join("");
  return `<section id="matrix"><h2><a class="anchor" href="#matrix">Master matrix — all workloads × Raw / Default / Polished</a></h2>
<p class="lede">Primary metric per family: main-thread CPU for speed, retained JS heap for <code>memory-24x-line</code>, heap slope per cycle for the leak workload. Lower is better everywhere. Peer cells are tinted by Axylo's paired ratio against that peer: emerald when Axylo leads, neutral within ±${PARITY_BAND * 100}%, coral when the peer leads. Ratios marked <code>d</code> are derived from medians (no paired CI published); <code>abs. Δ</code> means the denominator is ≤ 0.</p>
<div class="legend"><span><span class="s-excluded">excl.</span> arm not in tier</span><span><span class="s-unsupported">n/s</span> outside support matrix</span><span><span class="s-timeout">timeout</span> / <span class="s-error">err</span> run failed</span><span>ᵖ partial row (secondary evidence unavailable; primary valid)</span></div>
<div class="tablewrap"><table>${head}${groups}</table></div></section>`;
}

function forestSection(model) {
  const rows = [];
  for (const cat of CATEGORY_ORDER)
    for (const w of model.matrix.filter((x) => x.category === cat))
      rows.push({
        group: CATEGORY_LABEL[cat],
        label: w.caseId,
        metric: w.metric,
        points: ["raw", "polished"].map((tier) => {
          const t = w.tiers.find((x) => x.tier === tier);
          const b = t?.best;
          return {
            tier,
            ratio: b?.cmp?.ratio ?? null,
            ci95: b?.cmp?.ci95 ?? null,
            source: b?.cmp?.source ?? null,
            peer: b ? ARM_LABEL[b.arm] : "—",
          };
        }),
      });
  return `<section id="overview"><h2><a class="anchor" href="#overview">Overview — Axylo vs best eligible peer</a></h2>
<p class="lede">Each row is one workload. ● Raw, ■ Polished; whiskers are the published paired 95% CI. Hollow or faded marks are median ratios derived without a paired interval. Points left of the 1× rule are Axylo leads.</p>
<figure>${forest(rows)}<figcaption>Log scale, clamped to 10× faster … 2× slower. Best peer = lowest-median eligible peer in that tier.</figcaption></figure></section>`;
}

function kpiSection(model) {
  const k = model.kpis;
  const ranking = Object.entries(k.byTier).filter(([, b]) => !b.nonRanking);
  const tierLine = ranking
    .map(([t, b]) => `${TIER_LETTER[t] ?? t} ${b.wins}/${b.ranked}`)
    .join(" · ");
  const certLine = ranking
    .map(([t, b]) => `${TIER_LETTER[t] ?? t} ${b.certified}/${b.ranked}`)
    .join(" · ");
  const rankingNames = ranking.map(([t]) => t[0].toUpperCase() + t.slice(1)).join(" + ");
  const desc = k.descriptive.ranked
    ? `<div class="d">Default (non-ranking, descriptive only): ${k.descriptive.wins}/${k.descriptive.ranked} lowest median — never certified</div>`
    : "";
  const sp = k.speedups
    .map(
      (s) =>
        `<div class="d">vs ${esc(ARM_LABEL[s.peer])} (${esc(s.tier)}): <b>${esc(s.medianRatio ? fmtTimes(s.medianRatio) : "—")}</b> <span class="f">n=${s.n}</span></div>`,
    )
    .join("");
  const ax = k.memory.find((m) => m.arm === "axylo");
  const peersMem = k.memory.filter((m) => m.arm !== "axylo" && Number.isFinite(m.heap));
  const memD = peersMem
    .map((m) => `${ARM_LABEL[m.arm]} ${fmtValue(m.heap, "jsHeapRetainedBytes")}`)
    .join(" · ");
  const b = k.bundle;
  const bundle = b
    ? `<div class="v">${esc(b.everything ? fmtNumber(b.everything.totalKiB, 2) + " KiB" : "—")}</div><div class="d">full · lean <code>charts/line</code> ${esc(b["charts/line"] ? fmtNumber(b["charts/line"].totalKiB, 2) + " KiB" : "—")} · <code>line</code> only ${esc(b["line only"] ? fmtNumber(b["line only"].totalKiB, 2) + " KiB" : "—")}</div><div class="d">${model.size.over.length ? `<b class="s-error">${model.size.over.length} over cap</b>` : "0 entries over cap"}</div>`
    : `<div class="v">—</div><div class="d">no <code>--size</code> input</div>`;
  return `<div class="kpis">
<div class="kpi"><div class="k">Median #1 (ranked)</div><div class="v">${k.wins} / ${k.ranked}</div><div class="d">${esc(rankingNames)} cells · ${esc(tierLine)}</div>${desc}</div>
<div class="kpi"><div class="k">Certified #1</div><div class="v">${k.certified} / ${k.ranked}</div><div class="d">${esc(rankingNames)} ranked cells · ${esc(certLine)}</div><div class="d">paired CI95 upper bound &lt; 1.0 vs every eligible peer; Default excluded</div></div>
<div class="kpi"><div class="k">Median speedup</div>${sp}</div>
<div class="kpi"><div class="k">24-chart memory</div><div class="v">${esc(ax ? fmtValue(ax.heap, "jsHeapRetainedBytes") : "—")}</div><div class="d">Axylo heap · canvas backing ${esc(ax ? fmtValue(ax.canvas, "canvasBackingBytes") : "—")}</div><div class="d">${esc(memD)}</div></div>
<div class="kpi"><div class="k">Packed bundle (gzip)</div>${bundle}</div></div>`;
}

function summarySection(model) {
  const item = (x) =>
    x.ratio === null
      ? `<li><a href="#w-${esc(x.caseId)}"><code>${esc(x.caseId)}</code></a> ${esc(TIER_LETTER[x.tier])} — <b>Δ ${esc((x.delta > 0 ? "+" : "") + fmtValue(x.delta, x.metric))}</b> vs ${esc(ARM_LABEL[x.peer])} <span class="f mono">(absolute Axylo − peer; signed metric, no ratio)</span>${x.nonRanking ? ' <span class="tag t-nr">non-ranking</span>' : ""}</li>`
      : `<li><a href="#w-${esc(x.caseId)}"><code>${esc(x.caseId)}</code></a> ${esc(TIER_LETTER[x.tier])} — <b>${esc(fmtTimes(x.ratio, x.metric))}</b> than ${esc(ARM_LABEL[x.peer])} <span class="f mono">(${esc(fmtPct(pctDiff(x.ratio)))}${x.ci95 ? ", CI " + esc(fmtNumber(x.ci95[0], 2) + "–" + fmtNumber(x.ci95[1], 2)) : ", derived"})</span>${x.floorBound ? ' <span class="tag t-floor">floor-bound</span>' : ""}${x.nonRanking ? ' <span class="tag t-nr">non-ranking</span>' : ""}</li>`;
  const gaps = model.summary.gaps.length
    ? model.summary.gaps.map(item).join("")
    : "<li>No trailing cell beyond the ±5% band.</li>";
  return `<div class="cols"><div class="callout win"><h3>Where Axylo dominates</h3><ul>${model.summary.wins.map(item).join("") || "<li>None.</li>"}</ul></div>
<div class="callout gap"><h3>Honest gaps &amp; physical floors</h3><ul>${gaps}</ul><p class="note">Every trailing cell more than ${PARITY_BAND * 100}% behind the best peer is listed, including Default tier; signed metrics whose peer value is ≤ 0 are listed by absolute difference. Floor-bound cells are where the null control (page + harness, no chart) takes most of the measured CPU.</p></div></div>`;
}

function phaseSection(model) {
  const figs = model.phases
    .map((p) => {
      const bars = p.arms.map((a) => {
        if (a.main === undefined)
          return {
            label: ARM_LABEL[a.arm],
            segments: [],
            tail: a.state === "excluded" ? "excl." : a.state === "unsupported" ? "n/s" : a.state,
          };
        const split = Number.isFinite(a.js) && Number.isFinite(a.style) && Number.isFinite(a.paint);
        const segs = split
          ? [
              { value: a.js, color: "var(--s1)", name: "JS", text: fmtMs(a.js) },
              { value: a.style, color: "var(--s4)", name: "Style+Layout", text: fmtMs(a.style) },
              { value: a.paint, color: "var(--s2)", name: "Paint+Composite", text: fmtMs(a.paint) },
            ]
          : [
              {
                value: a.main,
                color: "var(--s1)",
                name: "Main-thread (unsplit)",
                text: fmtMs(a.main),
              },
            ];
        segs.push({
          value: a.off,
          color: "var(--s3)",
          name: "Off-main GPU/compositor",
          text: fmtMs(a.off),
        });
        return {
          label: ARM_LABEL[a.arm],
          segments: segs,
          tail: fmtMs(a.main) + " + " + fmtMs(a.off) + " off",
        };
      });
      return `<figure><h3 style="margin:0 0 6px"><code>${esc(p.caseId)}</code> <span class="note">${esc(p.tier)}</span></h3>${stackedBars(bars, { label: p.caseId + " " + p.tier + ": main-thread CPU phases and off-main CPU by arm" })}</figure>`;
    })
    .join("");
  return `<section id="phases"><h2><a class="anchor" href="#phases">CPU phases &amp; off-main GPU</a></h2>
<p class="lede">Stacked medians: <span style="color:var(--s1)">■ JS</span> <span style="color:var(--s4)">■ Style+Layout</span> <span style="color:var(--s2)">■ Paint+Composite</span> <span style="color:var(--s3)">■ Off-main</span>. Interactive workloads only publish total main-thread CPU, drawn as one segment. Phase medians are independent and need not sum exactly to the main-thread median.</p>
<div class="cols">${figs}</div></section>`;
}

function memorySection(model) {
  if (!model.memory.length) return "";
  const blocks = model.memory
    .map((w) => {
      const head = `<thead><tr><th class="l">Tier</th><th class="l">Arm</th>${w.metrics.map((m) => `<th><code>${esc(m)}</code></th>`).join("")}</tr></thead>`;
      const body = w.tiers
        .map((t) =>
          t.arms
            .map(
              (a) =>
                `<tr><td class="l">${esc(TIER_LETTER[t.tier] ?? t.tier)}</td><td class="l">${esc(ARM_LABEL[a.arm])}</td>${w.metrics
                  .map((m) =>
                    Number.isFinite(a.values[m])
                      ? `<td class="num">${esc(fmtValue(a.values[m], m))}</td>`
                      : `<td class="num"><span class="s-${esc(a.state === "ok" || a.state === "partial" ? "unavailable" : a.state)}" title="${esc(a.reason ?? m + " unavailable")}">—</span></td>`,
                  )
                  .join("")}</tr>`,
            )
            .join(""),
        )
        .join("");
      return `<h3><code>${esc(w.caseId)}</code></h3><div class="tablewrap"><table>${head}<tbody>${body}</tbody></table></div>`;
    })
    .join("");
  return `<section id="memory"><h2><a class="anchor" href="#memory">Desktop memory &amp; leak detail</a></h2>
<p class="lede">Receipt medians per arm. Negative GPU PSS means the process released GPU memory relative to the fixture-only baseline; signed leak slopes are bytes per mount/unmount cycle, beside the null control's slope and the DOM node delta.</p>${blocks}</section>`;
}

function retinaSection(model) {
  if (!model.retina)
    return `<section id="retina"><h2><a class="anchor" href="#retina">Retina 2×</a></h2><p class="note">No <code>--retina</code> receipt supplied.</p></section>`;
  const r = model.retina;
  const blocks = r.workloads
    .map((w) => {
      const tiers = w.tiers
        .map(
          (t) =>
            `<div><h3 style="margin:8px 0 4px">${esc(TIER_LETTER[t.tier])} · ${esc(t.tier)} <span class="tag t-${esc(t.verdict)}">${esc(VERDICT_LABEL[t.verdict] ?? t.verdict)}</span></h3>${t.metrics
              .map(
                (m) =>
                  `<div class="note mono">${esc(m.metric)}</div>${armBars(
                    m.arms.map((a) => ({
                      arm: a.arm,
                      label: ARM_LABEL[a.arm],
                      value: a.value,
                      note:
                        a.state === "excluded"
                          ? "excl."
                          : a.state === "unsupported"
                            ? "n/s"
                            : a.state,
                    })),
                    {
                      metric: m.metric,
                      label: "Retina " + w.caseId + " " + t.tier + ": " + m.metric + " by arm",
                    },
                  )}`,
              )
              .join("")}</div>`,
        )
        .join("");
      return `<figure><h3 style="margin:0"><code>${esc(w.caseId)}</code></h3><div class="cols" style="grid-template-columns:repeat(auto-fit,minmax(380px,1fr))">${tiers}</div></figure>`;
    })
    .join("");
  return `<section id="retina"><h2><a class="anchor" href="#retina">Retina 2× (DPR ${esc(r.dpr)}) — ${esc(r.profile)}</a></h2>
<p class="lede">High-DPI receipt. Canvas libraries allocate backing stores at device pixels; Axylo draws SVG, so its canvas backing is 0 B. Negative GPU PSS means the process released GPU memory relative to the fixture-only baseline.</p>${blocks}</section>`;
}

function sizeSection(model) {
  let a = `<p class="note">No <code>--size</code> input supplied.</p>`;
  if (model.size) {
    const rows = model.size.rows
      .map(({ key, row }) =>
        row
          ? `<tr><td class="l"><code>${esc(key)}</code></td><td class="num">${esc(fmtNumber(row.totalKiB, 2))} KiB</td><td class="num">${esc(row.targetKiB == null ? "no cap" : fmtNumber(row.targetKiB, 2) + " KiB")}</td><td class="l">${capBar(row.totalGzipBytes, row.targetBytes, { label: key + " gzip " + fmtBytes(row.totalGzipBytes) + (row.targetBytes ? " of cap " + fmtBytes(row.targetBytes) : ", no cap") })}</td><td class="num">${esc(row.targetBytes ? fmtBytes(row.targetBytes - row.totalGzipBytes) + " headroom" : "—")}</td></tr>`
          : `<tr><td class="l"><code>${esc(key)}</code></td><td colspan="4" class="l s-missing">not in size-latest.json</td></tr>`,
      )
      .join("");
    const bare = model.size.bare
      .map((r) => `<code>${esc(r.entry.split(" (")[0])}</code>`)
      .join(", ");
    const p = model.size.packed;
    a = `<p class="note">${esc(model.size.method)} · measured ${esc(model.size.date)}${p ? ` · packed from <code>${short(p.commit)}</code>${p.dirty ? " (dirty tree)" : ""}` : ""}. ${model.size.driftBytes === null ? "Packed-vs-rebuilt drift is not recorded in this input, so it is not shown." : `Packed vs rebuilt minified drift: <b class="mono">${esc(fmtBytes(model.size.driftBytes))} drift</b> (<code>breakdown.driftBytes</code>).`}</p>
<div class="tablewrap"><table><thead><tr><th class="l">Entry</th><th>gzip</th><th>C6 cap</th><th class="l">cap usage</th><th>headroom</th></tr></thead><tbody>${rows}</tbody></table></div>
<p class="note">0 B bare imports (${model.size.bare.length}): ${bare || "none"}.</p>`;
  }
  const b = model.refSizes
    .map(
      (g) =>
        `<tbody><tr class="grp"><th colspan="7"><code>${esc(g.workload)}</code></th></tr>${g.rows.map((s) => `<tr><td class="l">${esc(TIER_LETTER[s.tier] ?? s.tier)}</td><td class="l">${esc(ARM_LABEL[s.arm] ?? s.arm)}</td><td class="num">${esc(fmtBytes(s.jsGzipBytes, "KiB"))}</td><td class="num">${esc(fmtBytes(s.cssGzipBytes, "KiB"))}</td><td class="num">${esc(fmtBytes(s.totalGzipBytes, "KiB"))}</td><td class="num">${esc(fmtBytes(s.totalBrotliBytes, "KiB"))}</td><td class="num">${esc(s.v8CompileMs == null ? "—" : fmtMs(s.v8CompileMs))}</td></tr>`).join("")}</tbody>`,
    )
    .join("");
  return `<section id="size"><h2><a class="anchor" href="#size">Bundle size &amp; tree-shaking</a></h2>
<h3>A. Axylo packed consumer budgets (<code>size-latest.json</code>)</h3>${a}
<h3>B. Reference-harness transfer footprint (<code>desktop.sizes[]</code>)</h3>
<p class="note">Harness bundles include adapter code and CSS per workload and tier; they are not the consumer budgets above and must not be compared with them.</p>
<div class="tablewrap"><table><thead><tr><th class="l">Tier</th><th class="l">Arm</th><th>JS gzip</th><th>CSS gzip</th><th>total gzip</th><th>total Brotli</th><th>V8 compile</th></tr></thead>${b}</table></div></section>`;
}

function progressionSection(model) {
  const p = model.progression;
  if (!p)
    return `<section id="progression"><h2><a class="anchor" href="#progression">Campaign 6 progression</a></h2><p class="note">No <code>--baseline</code> receipt supplied.</p></section>`;
  const gated = p.cohort.spec && p.cohort.env;
  const rows = p.rows
    .map((r) => {
      const change = !p.comparable
        ? "cohort mismatch"
        : r.ratio !== null
          ? fmtPct(pctDiff(r.ratio))
          : r.delta !== null
            ? "Δ " + fmtValue(r.delta, r.metric)
            : "—";
      const cls =
        p.comparable && r.ratio !== null
          ? r.ratio < 1 - PARITY_BAND
            ? "win"
            : r.ratio > 1 + PARITY_BAND
              ? "lag"
              : ""
          : "";
      return `<tr><td class="l"><code>${esc(r.caseId)}</code></td><td class="l">${esc(TIER_LETTER[r.tier] ?? r.tier)}</td><td class="num">${esc(fmtValue(r.before, r.metric))}</td><td class="num">${esc(fmtValue(r.after, r.metric))}</td><td class="num ${cls}">${esc(change)}</td><td class="l">${esc(VERDICT_LABEL[r.beforeVerdict] ?? r.beforeVerdict ?? "—")} → ${esc(VERDICT_LABEL[r.afterVerdict] ?? r.afterVerdict ?? "—")}</td></tr>`;
    })
    .join("");
  return `<section id="progression"><h2><a class="anchor" href="#progression">Campaign 6 progression — <code>${short(p.baseCommit)}</code> → <code>${short(p.headCommit)}</code></a></h2>
<p class="lede">Cohort gate: spec hash ${p.cohort.spec ? "<b>matches</b>" : '<b class="s-error">differs</b>'}, env hash ${p.cohort.env ? "<b>matches</b>" : '<b class="s-error">differs</b>'}. ${gated ? "Deltas compare a compatible cohort." : "The cohorts are not comparable, so both medians are shown but deltas and direction are suppressed."} Governor: base ${esc(p.governor.base ?? "unrecorded")}, head ${esc(p.governor.head ?? "unrecorded")}; no_turbo base ${esc(p.noTurbo.base ?? "unrecorded")}, head ${esc(p.noTurbo.head ?? "unrecorded")}. Boot/reboot provenance is not recorded in the receipts.</p>
<div class="tablewrap"><table><thead><tr><th class="l">Workload</th><th class="l">Tier</th><th>Baseline</th><th>Head</th><th>Change</th><th class="l">Verdict</th></tr></thead><tbody>${rows}</tbody></table></div></section>`;
}

function footer(model) {
  const m = model.meta;
  const inputs = model.inputs
    .map(
      (i) =>
        `<tr><td class="l">${esc(i.role)}</td><td class="l"><code>${esc(basename(i.path))}</code></td><td class="num">${esc(fmtNumber(i.bytes, 0))} B</td><td class="l"><code>${esc(i.sha256)}</code></td></tr>`,
    )
    .join("");
  const pk = Object.entries(m.packages)
    .map(([k, v]) => `<code>${esc(k)} ${esc(v)}</code>`)
    .join(" · ");
  const st = Object.entries(m.statusCounts)
    .sort()
    .map(([k, v]) => `${esc(k)} ${v}`)
    .join(" · ");
  return `<footer id="method"><h2><a class="anchor" href="#method">Methodology &amp; provenance</a></h2>
<p>Ratios are <code>axylo / peer</code>: below 1.0 means Axylo is lower (faster or smaller). Signed % diff = (ratio − 1) × 100. Published paired ratios and their bootstrap CI95 from <code>run.ratios[]</code> are used verbatim. Where none is published (memory, leak, null control) the median ratio is derived and labelled; no pairwise interval is built from two single-arm intervals. When the denominator is ≤ 0 the absolute delta is shown.</p>
<p><b>Verdicts.</b> Certified #1: lowest median and every eligible peer's paired CI upper bound &lt; 1.0. Median #1: lowest median without that certainty. Parity: within ${PARITY_BAND * 100}% of the best peer. Trailing: more than ${PARITY_BAND * 100}% behind. Floor-bound (Raw speed only): Axylo within 15% of the null control or null &gt; 70% of Axylo's CPU.</p>
<p><b>Default tier is non-ranking.</b> Chart.js and ECharts animate their entrance by default while Axylo and uPlot render a settled frame immediately, so Default gaps measure animation policy as much as rendering cost. It is shown beside Raw and Polished as a descriptive median comparison, but it never earns Certified #1 and is excluded from the ranked headline counts.</p>
<p><b>Partial rows.</b> Most speed rows are <code>partial</code> because secondary metrics (critical path, dropped frames) were unavailable; their primary metrics are valid and are used.</p>
<p>Status counts: ${st}. Issues recorded: ${m.issues}. Spec <code>${esc(m.specHash)}</code> · env <code>${esc(m.envHash)}</code> · runner <code>${esc(m.runnerCommit)}</code> · ${esc(m.hardware.chromeFull)} · ${esc(m.hardware.os)} · Node ${esc(m.hardware.node)}.</p>
<p>Peer versions: ${pk}</p>
<div class="tablewrap"><table><thead><tr><th class="l">Role</th><th class="l">File</th><th>Bytes</th><th class="l">SHA-256</th></tr></thead><tbody>${inputs}</tbody></table></div></footer>`;
}

export function renderHtml(model) {
  const m = model.meta,
    h = m.hardware,
    s = m.schedule;
  const sched = s
    ? `${s.runs} runs / ${s.warmup} warmups / ${s.traceRuns} traces`
    : "schedule unrecorded";
  const badge = (k, v) => `<span class="badge">${esc(k)} <b>${esc(v ?? "unrecorded")}</b></span>`;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark"><title>Axylo Campaign 6 benchmark report — ${short(m.commit)}</title>
<style>${CSS}</style></head><body><main>
<header class="mast"><h1>Axylo benchmark report</h1>
<p class="lede">Campaign 6 Phase 3 · candidate <code>${esc(m.commit)}</code> — ${esc(m.subject)}</p>
<div class="badges">${badge("schedule", sched)}${badge("profile", m.profile)}${badge("CPU", h.cpu)}${badge("GPU", h.gpu)}${badge("Chrome", h.chrome)}${badge("governor", h.governor)}${badge("no_turbo", h.noTurbo)}${badge("window", m.startedAt + " → " + m.finishedAt)}</div></header>
<nav class="toc"><a href="#verdict">Verdict</a><a href="#overview">Overview</a><a href="#matrix">Matrix</a><a href="#phases">Phases</a><a href="#memory">Memory</a><a href="#retina">Retina</a><a href="#size">Size</a><a href="#progression">Progression</a><a href="#method">Method</a><button id="theme" type="button" hidden>Theme: auto</button></nav>
<section id="verdict"><h2><a class="anchor" href="#verdict">Executive verdict</a></h2>${kpiSection(model)}${summarySection(model)}</section>
${forestSection(model)}${matrixSection(model)}${phaseSection(model)}${memorySection(model)}${retinaSection(model)}${sizeSection(model)}${progressionSection(model)}${footer(model)}
</main><script>${THEME_SCRIPT}</script></body></html>
`;
}

export function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const m = /^--(desktop|retina|baseline|size|out)(?:=(.*))?$/.exec(a);
    if (!m) throw new Error("Unknown argument: " + a);
    const v = m[2] ?? argv[++i];
    if (!v) throw new Error("Missing value for --" + m[1]);
    out[m[1]] = v;
  }
  if (!out.desktop) throw new Error("--desktop <receipt.json> is required");
  return out;
}

export function generate(opts) {
  const model = buildReport({
    desktop: loadReceipt(opts.desktop, "desktop"),
    retina: opts.retina ? loadReceipt(opts.retina, "retina") : null,
    baseline: opts.baseline ? loadReceipt(opts.baseline, "baseline") : null,
    size: opts.size ? loadSize(opts.size) : null,
  });
  return renderHtml(model);
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    const html = generate(opts);
    const out = opts.out ?? "c6-report.html";
    mkdirSync(dirname(resolve(out)), { recursive: true });
    writeFileSync(out, html);
    process.stdout.write("wrote " + out + " (" + Buffer.byteLength(html) + " bytes)\n");
  } catch (error) {
    process.stderr.write("c6-report: " + error.message + "\n");
    process.exit(1);
  }
}
