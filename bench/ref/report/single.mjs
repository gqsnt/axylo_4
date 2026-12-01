import {
  armName,
  badge,
  cell,
  ci,
  cli,
  compact,
  competitors,
  emit,
  esc,
  geoMean,
  md,
  metric,
  missing,
  number,
  options,
  page,
  palette,
  primary,
  quotient,
  rankable,
  ratio,
  readRun,
  scope,
  section,
  stackedBar,
  status,
  table,
  unique,
} from "./shared.mjs";

const categories = {
  single: "Chart-by-Chart",
  multi: "Multi-Chart Dashboards",
  interactive: "Steady-State Interactive",
  memory: "Memory & 100-Cycle Leak Regression Slope",
};
const parts = [
  ["JS", "jsMs"],
  ["Style/Layout", "styleLayoutMs"],
  ["Paint/Composite", "paintCompositeMs"],
  ["Off-Main/GPU", "offMainCpuMs"],
];
const sizeFields = {
  jsMinBytes: "JS min (B)",
  jsGzipBytes: "JS Gzip (B)",
  jsBrotliBytes: "JS Brotli (B)",
  cssGzipBytes: "CSS Gzip (B)",
  cssBrotliBytes: "CSS Brotli (B)",
  totalGzipBytes: "Gzip-9 total (B)",
  totalBrotliBytes: "Brotli-11 total (B)",
  v8CompileMs: "V8 compile (ms)",
  v8EvaluateMs: "V8 evaluate (ms)",
};
const costs = ["totalGzipBytes", "totalBrotliBytes", "v8CompileMs", "v8EvaluateMs"];
const median = (row, id) => metric(row, id)?.summary.median;
const card = (name, value, note) =>
  '<div class="card"><span>' +
  esc(name) +
  "</span><b>" +
  esc(value) +
  "</b><small>" +
  esc(note) +
  "</small></div>";
const reportBlock = (title, note, t) => ({
  html: section(title, note, t.html),
  markdown: "## " + title + "\n\n" + (note ? note + "\n\n" : "") + t.markdown + "\n",
});
function indexArms(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!groups.has(id)) groups.set(id, new Map());
    const group = groups.get(id),
      arm = armName((row.key ?? row).arm);
    if (group.has(arm)) throw new Error("Duplicate benchmark arm in " + id + ": " + arm);
    group.set(arm, row);
  }
  return groups;
}
function paired(groups, id) {
  const pairs = [];
  for (const group of groups.values()) {
    const a = group.get("Axylo");
    if (!rankable(a, id) || a.key.family !== "speed") continue;
    for (const name of competitors) {
      const b = group.get(name);
      if (!rankable(b, id) || metric(a, id)?.unit !== metric(b, id)?.unit) continue;
      const our = median(a, id),
        their = median(b, id),
        r = quotient(their, our);
      if (Number.isFinite(our) && Number.isFinite(their) && our >= 0 && their >= 0)
        pairs.push({ name, our, their, r, caseId: a.key.caseId, tier: a.key.tier });
    }
  }
  return pairs;
}
function speedSummary(rows) {
  const groups = indexArms(rows, (r) => scope(r.key));
  let html = "",
    markdown = "";
  for (const [id, title] of Object.entries(primary)) {
    if (id === "wallSettledMs") {
      const note =
        "Settled wall time is non-ranking. Scenario tables show its recorded medians and confidence intervals.";
      html += '<p data-metric="' + id + '">' + note + "</p>";
      markdown += "### " + title + "\n\n" + note + "\n\n";
      continue;
    }
    const pairs = paired(groups, id);
    const entries = [];
    for (const tier of ["raw", "polished"])
      for (const name of competitors) {
        const ratios = pairs
          .filter((p) => p.tier.toLowerCase() === tier && p.name === name && p.r !== null)
          .map((p) => p.r);
        entries.push([tier, name, ratio(geoMean(ratios)), ratios.length]);
      }
    const cards = competitors
      .map((name, i) =>
        card(
          name,
          entries[i][2] + " / " + entries[i + 4][2],
          "Raw / Polished · " + entries[i][3] + " / " + entries[i + 4][3] + " matched pairs",
        ),
      )
      .join("");
    html +=
      '<div data-metric="' +
      id +
      '"><h3>' +
      esc(title) +
      '</h3><div class="grid">' +
      cards +
      "</div></div>";
    markdown +=
      "### " +
      title +
      "\n\n" +
      table(["Tier", "Peer", "Geometric mean speedup", "Pairs"], entries).markdown +
      "\n\n";
  }
  return reportBlock(
    "Speedup against peers",
    "Raw and Polished are ranked separately. Ratios divide peer median by Axylo median on matched speed cases. Default dense is non-ranking.",
    { html, markdown },
  );
}
function targets(groups) {
  const candidates = ["mainThreadCpuMs", "offMainCpuMs"]
    .flatMap((id) =>
      paired(groups, id)
        .filter((p) => p.our > p.their)
        .map((p) => ({ ...p, id, gap: p.our - p.their })),
    )
    .sort((a, b) => b.gap - a.gap);
  const best = new Map();
  for (const candidate of candidates) {
    const key = JSON.stringify([candidate.caseId, candidate.id]);
    if (!best.has(key)) best.set(key, candidate);
    if (best.size === 5) break;
  }
  const rows = [...best.values()].map((p) => [
    p.caseId,
    primary[p.id],
    p.name,
    number(p.our),
    number(p.their),
    badge("+" + compact(p.gap) + " ms", "warn"),
  ]);
  return reportBlock(
    "Top 5 Axylo optimization targets",
    "Largest observed CPU gaps in this selection. Each scenario and metric appears once, alongside the peer with the lowest median.",
    table(["Scenario", "CPU metric", "Peer", "Axylo (ms)", "Peer (ms)", "Excess CPU"], rows),
  );
}
function breakdown(row) {
  return parts.map(([label, id]) => [label, median(row, id)]);
}
function scenario(category, rows, groups) {
  const label = categories[category],
    note =
      category === "memory"
        ? "Retained resources and signed leak slopes use the units supplied by the runner. Compare the measured slope to the null-control slope in the same row."
        : category === "interactive"
          ? "Operation wall-time percentiles and dropped frames accompany the selected CPU or wall metric."
          : "Bars share a scale within this section. Segments show recorded CPU work in ms and may overlap in elapsed time.";
  const detailed = [];
  for (const row of rows) {
    const entries = Object.entries(row.metrics);
    for (const [id, m] of entries) {
      const s = metric(row, id)?.summary;
      const a = groups.get(scope(row.key)).get("Axylo");
      const peerRatio =
        Object.hasOwn(primary, id) &&
        rankable(a, id) &&
        rankable(row, id) &&
        m.unit === metric(a, id)?.unit
          ? quotient(s?.median, median(a, id))
          : null;
      detailed.push([
        row.key.caseId,
        armName(row.key.arm),
        id,
        m.unit,
        m.status,
        s?.n ?? missing,
        number(s?.min),
        number(s?.median),
        number(s?.p95),
        number(s?.p99),
        number(s?.max),
        number(s?.iqr),
        ci(s),
        ratio(peerRatio),
      ]);
    }
  }
  const exact = table(
    [
      "Scenario",
      "Arm",
      "Metric",
      "Unit",
      "Metric status",
      "n",
      "Min",
      "p50",
      "p95",
      "p99",
      "Max",
      "IQR",
      "95% CI",
      "Peer/Axylo",
    ],
    detailed,
  );
  const maximum = rows.reduce(
    (max, r) =>
      Math.max(
        max,
        breakdown(r).reduce((sum, [, v]) => sum + (v ?? 0), 0),
      ),
    0,
  );
  const measured = rows.map((row) => {
    const lead = [row.key.caseId, armName(row.key.arm), status(row)];
    if (category === "memory")
      return [
        ...lead,
        ...[
          "jsHeapRetainedBytes",
          "rendererPssBytes",
          "gpuPssBytes",
          "domNodes",
          "leakSlopeBytesPerCycle",
          "nullControlSlopeBytesPerCycle",
        ].map((id) => number(median(row, id))),
      ];
    const a = groups.get(scope(row.key)).get("Axylo");
    const readings = Object.keys(primary).map((id) => {
      const s = metric(row, id)?.summary;
      const r =
        rankable(row, id) && rankable(a, id) && metric(row, id)?.unit === metric(a, id)?.unit
          ? quotient(s?.median, median(a, id))
          : null;
      const value = number(s?.median) + " · " + ci(s) + " · " + ratio(r);
      return [
        id,
        value,
        esc(number(s?.median) + " · " + ci(s)) +
          " · " +
          badge(ratio(r), r === null || r === 1 ? "neutral" : r > 1 ? "good" : "warn").html,
      ];
    });
    const data = cell(
      readings[0][1],
      readings.map(([id, , html]) => '<span data-metric="' + id + '">' + html + "</span>").join(""),
    );
    const stack = breakdown(row);
    const description = stack.map(([, v]) => number(v)).join(" / ");
    const extra =
      category === "interactive"
        ? [
            ...["median", "p95", "p99"].map((q) => number(metric(row, "opWallMs")?.summary[q])),
            number(median(row, "droppedFramePct")),
          ]
        : [];
    return [
      ...lead,
      data,
      cell(description, stackedBar(stack, maximum) + esc(description)),
      ...extra,
    ];
  });
  const headers = [
    "Scenario",
    "Arm",
    "Case status",
    ...(category === "memory"
      ? [
          "JS heap (B)",
          "Renderer PSS (B)",
          "GPU PSS (B)",
          "DOM nodes",
          "Slope (B/cycle)",
          "Null slope (B/cycle)",
        ]
      : [
          "Selected p50 (ms) · 95% CI · peer/Axylo",
          "CPU segments (ms)",
          ...(category === "interactive"
            ? ["Op p50 (ms)", "Op p95 (ms)", "Op p99 (ms)", "Dropped (%)"]
            : []),
        ]),
  ];
  const main = table(headers, measured);
  const legend =
    category === "memory"
      ? ""
      : '<div class="legend">' +
        parts
          .map(
            ([name], i) =>
              '<span><i style="background:' + palette[i] + '"></i>' + esc(name) + "</span>",
          )
          .join("") +
        "</div>";
  return reportBlock(label + " (" + unique(rows.map((r) => r.key.caseId)).length + ")", note, {
    html:
      legend +
      main.html +
      "<details><summary>Exact metric summaries</summary>" +
      exact.html +
      "</details>",
    markdown: main.markdown.replace("Selected p50", "Main-thread p50") + "\n\n" + exact.markdown,
  });
}
function resources(rows, sizes) {
  const head = [
    "Workload",
    "Tier",
    "Arm",
    ...Object.values(sizeFields),
    ...costs.map((k) => sizeFields[k] + " / Axylo"),
  ];
  const groups = indexArms(sizes, (s) => JSON.stringify([s.workload, s.tier]));
  const lines = sizes.map((s) => {
    const a = groups.get(JSON.stringify([s.workload, s.tier])).get("Axylo");
    return [
      s.workload,
      s.tier,
      armName(s.arm),
      ...Object.keys(sizeFields).map((k) => number(s[k])),
      ...costs.map((k) => ratio(quotient(s[k], a?.[k]))),
    ];
  });
  let html = "",
    markdown = "";
  for (const k of costs) {
    const ratios = competitors.map((name) => {
      const rs = [...groups.values()]
        .map((g) => quotient(g.get(name)?.[k], g.get("Axylo")?.[k]))
        .filter((v) => v !== null);
      return [name, ratio(geoMean(rs)), rs.length];
    });
    html += card(
      sizeFields[k],
      ratios
        .filter((r) => r[2])
        .map((r) => r[1])
        .join(" / ") || missing,
      ratios
        .filter((r) => r[2])
        .map((r) => r[0] + " (n=" + r[2] + ")")
        .join(" / ") || "No matched workloads",
    );
    markdown +=
      "### " +
      sizeFields[k] +
      "\n\n" +
      table(["Peer", "Peer/Axylo", "Pairs"], ratios).markdown +
      "\n\n";
  }
  const memRows = rows.filter((r) => armName(r.key.arm) === "Axylo" && r.key.family === "memory");
  const memory = ["jsHeapRetainedBytes", "rendererPssBytes", "gpuPssBytes"].map((id) => {
    const measured = memRows
      .filter((r) => Number.isFinite(median(r, id)))
      .sort((a, b) => median(b, id) - median(a, id));
    const r = measured[0];
    return [id, r ? number(median(r, id)) : missing, r?.key.caseId ?? "No measured cases"];
  });
  const matrix = table(head, lines);
  return [
    reportBlock(
      "Memory footprint",
      "Highest observed Axylo median per resource in this profile and tier.",
      {
        html:
          '<div class="grid">' +
          memory
            .map(([id, n, c]) =>
              card(id, n === missing ? n : compact(Number(n) / 1024) + " KiB", c),
            )
            .join("") +
          "</div>",
        markdown: table(["Resource", "Peak median (B)", "Scenario"], memory).markdown,
      },
    ),
    reportBlock(
      "Bundle size & V8 cold parse/eval matrix",
      "Cards show geometric mean peer/Axylo cost ratios across matched workloads. The matrix preserves byte counts and timings.",
      {
        html: '<div class="grid">' + html + "</div>" + matrix.html,
        markdown: markdown + matrix.markdown,
      },
    ),
  ];
}
function tabs(key, values) {
  return (
    "<fieldset><legend>" +
    esc(key) +
    '</legend><div class="tabs">' +
    values
      .map(
        (v, i) =>
          '<button data-tab="' +
          key +
          '" value="' +
          esc(v) +
          '" aria-pressed="' +
          (i === 0) +
          '">' +
          esc(v) +
          "</button>",
      )
      .join("") +
    "</div></fieldset>"
  );
}
const sectionNames = [
  "Speedup against peers",
  "Memory footprint",
  "Top 5 Axylo optimization targets",
  ...Object.values(categories),
  "Bundle size & V8 cold parse/eval matrix",
  "Methodology & environment audit",
];
const controlsScript = `
const choices={};
for(const b of document.querySelectorAll("[data-tab]")){
  if(b.getAttribute("aria-pressed")==="true")choices[b.dataset.tab]=b.value;
  b.onclick=()=>{choices[b.dataset.tab]=b.value;refresh()};
}
function refresh(){
  for(const b of document.querySelectorAll("[data-tab]"))b.setAttribute("aria-pressed",String(b.value===choices[b.dataset.tab]));
  for(const el of document.querySelectorAll("[data-profile]"))el.hidden=el.dataset.profile!==choices.Profile;
  for(const el of document.querySelectorAll("[data-tier]"))el.hidden=el.dataset.tier!==choices.Tier;
  for(const el of document.querySelectorAll("[data-metric]"))el.hidden=el.dataset.metric!==document.querySelector("#metric").value;
}
document.querySelector("#metric").onchange=refresh;
const jump=document.querySelector("#jump");
jump.onchange=()=>{
  const heading=Array.from(document.querySelectorAll("section h2")).find(h=>!h.closest("[hidden]") && h.textContent.startsWith(jump.value));
  if(jump.value && heading){heading.tabIndex=-1;heading.focus();}
  jump.selectedIndex=0;
};
refresh();
`;
export async function generateSingleReport(runJson, paths) {
  const run = await readRun(runJson);
  const profiles = unique([...run.selection.profiles, ...run.cases.map((r) => r.key.profile)]);
  const tiers = unique([
    ...run.selection.tiers,
    ...run.cases.map((r) => r.key.tier),
    ...run.sizes.map((s) => s.tier),
  ]);
  if (!profiles.length) profiles.push("Unspecified");
  if (!tiers.length) tiers.push("Unspecified");
  const subtitle = run.axylo.requestedRef + " · " + run.axylo.commit + " · " + run.axylo.subject;
  let html =
    '<div class="controls">' +
    tabs("Profile", profiles) +
    tabs("Tier", tiers) +
    '<label>Primary metric<select id="metric">' +
    options(Object.keys(primary), Object.values(primary)) +
    '</select></label><label>Jump to section<select id="jump"><option value="">Choose a section</option>' +
    options(sectionNames) +
    "</select></label></div>";
  let markdown = "# Axylo reference benchmark\n\n" + md(subtitle) + "\n\n";
  for (const profile of profiles) {
    const rows = run.cases.filter((r) => r.key.profile === profile);
    const speed = speedSummary(rows);
    html += '<div data-profile="' + esc(profile) + '">' + speed.html;
    markdown += "## Profile · " + md(profile) + "\n\n" + speed.markdown + "\n";
    for (const tier of tiers) {
      const chosen = rows.filter((r) => r.key.tier === tier);
      const groups = indexArms(chosen, (r) => scope(r.key));
      const [memory, bundle] = resources(
        chosen,
        run.sizes.filter((s) => s.tier === tier),
      );
      const blocks = [
        memory,
        targets(groups),
        ...Object.keys(categories).map((c) =>
          scenario(
            c,
            chosen.filter((r) => r.key.category === c),
            groups,
          ),
        ),
        bundle,
      ];
      html += '<div data-tier="' + esc(tier) + '">' + blocks.map((b) => b.html).join("") + "</div>";
      markdown +=
        "## " +
        md(profile) +
        " / " +
        md(tier) +
        "\n\n" +
        blocks.map((b) => b.markdown).join("\n") +
        "\n";
    }
    html += "</div>";
  }
  const audit = Object.entries(run)
    .filter(([k]) => !["cases", "sizes"].includes(k))
    .map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v, null, 2)]);
  const note =
    "Wall milestones follow animation-frame checkpoints. CPU segments describe work on renderer threads. V8 compile and evaluate are distinct cold costs. Resource measurements use the runner’s mounted-minus-fixture baseline. The 100-cycle leak slope is reported alongside its null control. Measurements use the runner’s summaries. Intervals are reported bootstrap 95% CIs for individual medians. A dash means unavailable. Rankings require positive matched medians, successful cases and eligible tiers. Observed ratios are descriptive point estimates. Settled wall time is non-ranking. Failed visual checks and explicit non-ranking cases are excluded.";
  const auditTable = table(
    ["Field", "Recorded value"],
    audit.map(([k, v]) => [k, cell(v, "<pre>" + esc(v) + "</pre>")]),
  );
  const footer = reportBlock("Methodology & environment audit", note, auditTable);
  await emit(
    paths,
    page("Reference benchmark", subtitle, html + footer.html, controlsScript),
    markdown + footer.markdown,
  );
}
await cli(import.meta.url, generateSingleReport, false);
