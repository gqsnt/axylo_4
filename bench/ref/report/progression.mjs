import {
  armName,
  badge,
  cell,
  ci,
  cli,
  compact,
  emit,
  esc,
  md,
  metric,
  missing,
  number,
  options,
  page,
  rankable,
  readRun,
  scope,
  section,
  sparkline,
  status,
  table,
  unique,
} from "./shared.mjs";

const sizeMetrics = {
  totalGzipBytes: "Gzip-9",
  totalBrotliBytes: "Brotli-11",
  jsMinBytes: "Minified JS",
  jsGzipBytes: "JS Gzip",
  jsBrotliBytes: "JS Brotli",
  cssGzipBytes: "CSS Gzip",
  cssBrotliBytes: "CSS Brotli",
  v8CompileMs: "V8 compile",
  v8EvaluateMs: "V8 evaluate",
};
const sizeUnit = (id) => (id.endsWith("Bytes") ? "B" : "ms");
const sameCohort = (a, b) => a.specHash === b.specHash && a.envHash === b.envHash;
const dimensions = (k) => [k.caseId, k.profile, k.tier, k.category];
function collect(runs, property, identity) {
  const groups = new Map();
  runs.forEach((run, i) => {
    for (const row of run[property]) {
      const key = identity(row);
      if (!groups.has(key)) groups.set(key, Array(runs.length).fill(null));
      const revisions = groups.get(key);
      if (revisions[i])
        throw new Error("Duplicate " + property + " key " + key + " in " + run.axylo.commit);
      revisions[i] = row;
    }
  });
  return [...groups.values()].sort((a, b) =>
    identity(a.find(Boolean)).localeCompare(identity(b.find(Boolean)), "en"),
  );
}
function delta(a, b, unit, comparable, eligible) {
  if (!comparable) return badge("cohort mismatch", "warn");
  if (!Number.isFinite(a) || !Number.isFinite(b)) return missing;
  if (!eligible) return badge("non-ranking");
  if (a === b) return badge("unchanged");
  const sign = (v) => (v > 0 ? "+" : "");
  const diff = b - a;
  const bytes = ["bytes", "b"].includes(unit.toLowerCase());
  const absolute = bytes
    ? sign(diff) + compact(diff / 1024) + " KiB"
    : sign(diff) + compact(diff) + " " + unit;
  const relative = a > 0 ? sign(diff) + compact((diff / a) * 100) + "%" : "";
  const speed =
    unit === "ms" && a > 0 && b > 0
      ? b < a
        ? compact(a / b) + "× faster"
        : compact(b / a) + "× slower"
      : "";
  return badge(
    [absolute, relative, speed].filter(Boolean).join(" · "),
    unit === "ms" || bytes ? (diff < 0 ? "good" : "warn") : "neutral",
  );
}
function caseMatrix(groups, labels, comparable) {
  const lines = [];
  for (const records of groups) {
    const key = records.find(Boolean).key;
    const ids = unique(records.flatMap((r) => Object.keys(r?.metrics ?? {}))).sort();
    for (const id of ids.length ? ids : [""]) {
      const format = (row) => {
        if (!row) return "not recorded";
        const s = metric(row, id)?.summary;
        const note = status(row);
        if (row.status === "not-in-rev")
          return cell("not-in-rev", '<span title="' + esc(note) + '">not-in-rev</span>');
        if (!s)
          return [
            note,
            row.metrics[id]?.status === "unavailable"
              ? "unavailable"
              : row.status === "ok" || row.status === "partial"
                ? "no measurement"
                : "",
          ]
            .filter(Boolean)
            .join(" · ");
        return (
          number(s.median) +
          " " +
          row.metrics[id].unit +
          (s.ci95 ? " " + ci(s) : "") +
          (row.status === "ok" &&
          !row.reason &&
          !row.nonRanking &&
          row.key.tier.toLowerCase() !== "default" &&
          row.visualCheck?.status !== "failed"
            ? ""
            : " · " + note)
        );
      };
      const a = records[0],
        b = records.at(-1),
        am = metric(a, id),
        bm = metric(b, id);
      const change =
        am && bm && am.unit !== bm.unit
          ? badge("unit mismatch", "warn")
          : delta(
              am?.summary.median,
              bm?.summary.median,
              am?.unit ?? "",
              comparable,
              rankable(a, id) && rankable(b, id),
            );
      lines.push([
        ...dimensions(key),
        key.family,
        armName(key.arm),
        id || missing,
        ...records.map(format),
        change,
      ]);
    }
  }
  return table(
    [
      "Scenario",
      "Profile",
      "Tier",
      "Category",
      "Family",
      "Arm",
      "Metric",
      ...labels,
      "Baseline → latest",
    ],
    lines,
  );
}
function sizeMatrix(groups, labels, comparable) {
  const lines = [];
  for (const records of groups) {
    const s = records.find(Boolean);
    for (const [id, title] of Object.entries(sizeMetrics)) {
      const a = records[0]?.[id],
        b = records.at(-1)?.[id];
      lines.push([
        s.workload,
        s.tier,
        armName(s.arm),
        title + " (" + sizeUnit(id) + ")",
        ...records.map((r) => (r ? number(r[id]) : "not recorded")),
        delta(a, b, sizeUnit(id), comparable, true),
      ]);
    }
  }
  return table(
    ["Workload", "Tier", "Arm", "Size or timing", ...labels, "Baseline → latest"],
    lines,
  );
}
function figures(title, note, plots, labels, breaks) {
  if (!plots.length) return section(title, note, '<p class="empty">No measured series.</p>');
  const select =
    "<label>Series group <select data-plot-picker>" +
    options(
      plots.map((_, i) => String(i)),
      plots.map((p) => p.name),
    ) +
    "</select></label>";
  return section(
    title,
    note,
    '<div class="plot-set"><div class="controls">' +
      select +
      "</div>" +
      plots
        .map(
          ({ name, series, unit }, i) =>
            '<figure data-plot="' +
            i +
            '"' +
            (i ? " hidden" : "") +
            "><figcaption>" +
            esc(name + " · " + unit) +
            "</figcaption>" +
            sparkline(labels, series, unit, breaks) +
            "</figure>",
        )
        .join("") +
      "</div>",
  );
}
function plotGroups(groups, descriptors) {
  const plots = new Map();
  for (const group of groups) {
    for (const d of descriptors(group)) {
      if (!d.values.some(Number.isFinite)) continue;
      const k = JSON.stringify(d.key);
      if (!plots.has(k)) plots.set(k, { name: d.key.join(" / "), unit: d.unit, series: [] });
      plots.get(k).series.push({ name: d.name, values: d.values });
    }
  }
  return [...plots.values()];
}
function casePlots(groups, ids) {
  return plotGroups(groups, (group) => {
    const k = group.find(Boolean).key;
    return ids.flatMap((id) => {
      // Keeping units in the identity prevents a changed unit from sharing a scale.
      const units = unique(group.map((r) => metric(r, id)?.unit).filter(Boolean));
      return units.map((unit) => ({
        key: [...dimensions(k), k.family, id, unit],
        name: armName(k.arm),
        unit,
        values: group.map((r) =>
          metric(r, id)?.unit === unit ? metric(r, id).summary.median : null,
        ),
      }));
    });
  });
}
function coverageSeries(runs) {
  const arms = unique(
    runs.flatMap((r) =>
      r.cases.filter((c) => c.key.category === "single").map((c) => armName(c.key.arm)),
    ),
  );
  return arms.map((name) => ({
    name,
    values: runs.map((r) => {
      const rows = r.cases.filter(
        (c) => c.key.category === "single" && armName(c.key.arm) === name,
      );
      return rows.length
        ? unique(
            rows
              .filter((c) => c.status === "ok" && c.visualCheck?.status !== "failed")
              .map((c) => c.key.caseId),
          ).length
        : null;
    }),
  }));
}
const filterScript = `
for(const picker of document.querySelectorAll("[data-plot-picker]")){
  picker.onchange=()=>{for(const panel of picker.closest(".plot-set").querySelectorAll("[data-plot]"))panel.hidden=panel.dataset.plot!==picker.value};
}
const filter=document.querySelector("#search");
filter.oninput=()=>{const q=filter.value.toLowerCase().trim();for(const row of document.querySelectorAll("#cases tbody tr"))row.hidden=!Array.from(row.cells).slice(0,7).map(c=>c.textContent.toLowerCase()).join(" ").includes(q)};
`;
export async function generateProgressionReport(runJsonList, paths) {
  if (!Array.isArray(runJsonList) || !runJsonList.length)
    throw new Error("Provide at least one Run v2 JSON file");
  const runs = await Promise.all(runJsonList.map(readRun));
  const dated = runs.every((r) => Number.isFinite(Date.parse(r.axylo.date)));
  if (dated) runs.sort((a, b) => Date.parse(a.axylo.date) - Date.parse(b.axylo.date));
  const commits = runs.map((r) => r.axylo.commit);
  const labels = commits.map((c, i) =>
    unique(commits.filter((v) => v.slice(0, 7) === c.slice(0, 7))).length > 1
      ? c
      : commits.indexOf(c) !== commits.lastIndexOf(c)
        ? c.slice(0, 7) + " #" + (i + 1)
        : c.slice(0, 7),
  );
  const breaks = runs.map((r, i) => i > 0 && !sameCohort(r, runs[i - 1]));
  const comparable = sameCohort(runs[0], runs.at(-1));
  const selectionKey = (s) =>
    JSON.stringify([s.profiles, s.tiers, s.caseIds].map((arr) => [...arr].sort()));
  const notes = [
    dated
      ? "Revisions follow Axylo commit date, with input order breaking ties."
      : "At least one commit date is unavailable. Revisions follow input order.",
  ];
  for (const field of ["specHash", "envHash"])
    if (unique(runs.map((r) => r[field])).length > 1)
      notes.push("Cohort mismatch · " + field + " differs across revisions.");
  if (unique(runs.map((r) => selectionKey(r.selection))).length > 1)
    notes.push("Selection differs across revisions. Coverage reflects the recorded selection.");
  notes.push(
    "Lines break at missing values and cohort boundaries. Deltas require matching endpoint hashes, units and eligible measurements.",
  );
  const audit = table(
    [
      "Revision",
      "Ref",
      "Commit date",
      "Subject",
      "Version",
      "specHash",
      "envHash",
      "Runner",
      "Issues",
    ],
    runs.map((r, i) => [
      labels[i] + " · " + r.axylo.commit,
      r.axylo.requestedRef,
      r.axylo.date,
      r.axylo.subject,
      r.axylo.version,
      r.specHash,
      r.envHash,
      r.runnerCommit,
      r.issues.length,
    ]),
  );
  const caseGroups = collect(runs, "cases", (r) => JSON.stringify([scope(r.key), r.key.arm]));
  const sizeGroups = collect(runs, "sizes", (s) => JSON.stringify([s.workload, s.tier, s.arm]));
  const scenarios = caseMatrix(caseGroups, labels, comparable);
  const sizes = sizeMatrix(sizeGroups, labels, comparable);
  const bundlePlots = plotGroups(sizeGroups, (group) => {
    const s = group.find(Boolean);
    return ["totalGzipBytes", "totalBrotliBytes"].map((id) => ({
      key: [s.workload, s.tier],
      name: armName(s.arm) + " · " + sizeMetrics[id],
      unit: "KiB",
      values: group.map((r) => (Number.isFinite(r?.[id]) ? r[id] / 1024 : null)),
    }));
  });
  const coverage = coverageSeries(runs);
  const breadth = table(
    ["Arm", ...labels],
    coverage.map((s) => [s.name, ...s.values.map(number)]),
  );
  const subtitle =
    labels[0] +
    " → " +
    labels.at(-1) +
    " · " +
    runs.length +
    " recorded revision" +
    (runs.length === 1 ? "" : "s");
  const caseNote =
    "Cells show medians and available 95% CIs. Explicit not-in-rev means the runner recorded absence in that revision. Missing case keys are shown as not recorded. Default dense and marked cases are non-ranking.";
  const coverageNote =
    "Distinct chart-by-chart case IDs with an OK result and no failed visual check, across the recorded profiles and tiers.";
  let html = section("Revision ledger", notes.join(" "), audit.html);
  html += figures(
    "Speed over commits",
    "Each series follows one arm for the same scenario, profile, tier and metric.",
    casePlots(
      caseGroups.filter((g) => g.find(Boolean).key.family === "speed"),
      [
        "mainThreadCpuMs",
        "offMainCpuMs",
        "wallFirstVisibleMs",
        "wallSettledMs",
        "syncMountMs",
        "opWallMs",
      ],
    ),
    labels,
    breaks,
  );
  html += figures(
    "Bundle size over commits",
    "Compressed JS and CSS totals per workload and tier.",
    bundlePlots,
    labels,
    breaks,
  );
  html += figures(
    "Memory & DOM over commits",
    "Each group uses one resource and unit throughout.",
    casePlots(caseGroups, [
      "jsHeapRetainedBytes",
      "backingStorageBytes",
      "domNodes",
      "eventListeners",
      "canvasBackingBytes",
      "rendererPssBytes",
      "gpuPssBytes",
      "leakSlopeBytesPerCycle",
    ]),
    labels,
    breaks,
  );
  html += section(
    "Chart-breadth coverage",
    coverageNote,
    sparkline(labels, coverage, "cases", breaks) + breadth.html,
  );
  html += section(
    "Scenario matrix",
    caseNote,
    '<div class="controls"><label>Filter scenarios, arms or metrics<input id="search" type="search"></label></div><div id="cases">' +
      scenarios.html +
      "</div>",
  );
  html += section(
    "Bundle & V8 matrix",
    "Changes compare the first and last revisions in the ledger.",
    sizes.html,
  );
  const markdown = [
    "# Historical progression",
    md(subtitle),
    "## Revision ledger",
    notes.join(" "),
    audit.markdown,
    "## Chart-breadth coverage",
    coverageNote,
    breadth.markdown,
    "## Scenario matrix",
    caseNote,
    scenarios.markdown,
    "## Bundle & V8 matrix",
    sizes.markdown,
  ].join("\n\n");
  await emit(paths, page("Historical progression", subtitle, html, filterScript), markdown);
}
await cli(import.meta.url, generateProgressionReport, true);
