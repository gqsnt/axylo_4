#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const BENCH = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_INPUT = join(BENCH, "results/final-bench-latest.json");
export const DEFAULT_HTML = join(BENCH, "results/final-bench-report.html");
export const DEFAULT_MARKDOWN = join(BENCH, "../docs/progress/final-benchmark-report.md");

const LIBRARY = { uplot: "uPlot", chartjs: "Chart.js", echarts: "ECharts", axylo: "Axylo" };
const TIER = { raw: "Raw", default: "Default", polished: "Polished" };
const SIZE = {
  "single-line": "Single line",
  "single-bar": "Single bar",
  "single-donut": "Single donut",
  "mixed-dashboard": "Mixed dashboard",
  everything: "Everything",
};
const METRIC = { mount: "First frame", hover: "Hover", zoom: "Zoom", stream: "Stream" };
const number = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});
const integer = new Intl.NumberFormat("en-US");
const ms = (value) => (Number.isFinite(value) ? number.format(value) : "—");
const count = (value) => (Number.isFinite(value) ? integer.format(value) : "—");
const size = (value) => (Number.isFinite(value) ? `${number.format(value / 1024)} KiB` : "—");
const escapeHtml = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char],
  );
const escapeMd = (value) =>
  String(value ?? "")
    .replace(/[<>]/g, (char) => (char === "<" ? "&lt;" : "&gt;"))
    .replace(/\|/g, "\\|")
    .replace(/[\r\n]+/g, " ");

function tierModel(data, tier) {
  const rows = data.rows.filter((row) => row.tier === tier);
  const libraries = Object.keys(LIBRARY).filter((library) =>
    rows.some((row) => row.library === library),
  );
  const index = new Map(rows.map((row) => [`${row.scenario}/${row.library}`, row]));
  const cases = data.scenarios.map((scenario) => {
    const records = libraries.map((library) => index.get(`${scenario.id}/${library}`));
    const axylo = index.get(`${scenario.id}/axylo`);
    return { scenario, records, axylo };
  });
  return { tier, rows, libraries, cases };
}

function comparison(axylo, other, key = "median") {
  if (
    axylo?.status !== "ok" ||
    other?.status !== "ok" ||
    other.library === "axylo" ||
    !(axylo[key] > 0) ||
    !(other[key] > 0)
  )
    return null;
  const ratio = axylo[key] / other[key];
  if (Math.abs(ratio - 1) < 0.005) return { text: "≈ equal", ratio };
  return {
    text: `${ms(ratio > 1 ? ratio : 1 / ratio)}× ${ratio > 1 ? "slower" : "faster"}`,
    ratio,
  };
}

function bottlenecks(model) {
  const high = (values) =>
    values.reduce((best, row) => (!best || row.median > best.median ? row : best), null);
  const axylo = model.rows.filter((row) => row.library === "axylo" && row.status === "ok");
  const calls = [
    [
      "Slowest Axylo chart mount",
      high(axylo.filter((row) => row.metric === "mount" && row.chartCount === 1)),
    ],
    ["Slowest Axylo dashboard", high(axylo.filter((row) => row.chartCount > 1))],
    ...["hover", "zoom", "stream"].map((key) => [
      `Axylo ${key}`,
      high(axylo.filter((row) => row.metric === key)),
    ]),
  ].flatMap(([label, row]) =>
    row
      ? [
          {
            label,
            title: row.scenario,
            value: `${ms(row.median)} ${row.unit} median · ${ms(row.p95)} p95`,
          },
        ]
      : [],
  );
  let worst;
  for (const { scenario, records, axylo: row } of model.cases) {
    for (const other of records) {
      const match = comparison(row, other);
      if (match?.ratio > (worst?.ratio ?? 1)) worst = { ...match, scenario, other };
    }
  }
  if (worst)
    calls.push({
      label: "Largest Axylo slowdown",
      title: worst.scenario.id,
      value: `${worst.text} than ${LIBRARY[worst.other.library]}`,
    });
  const errors = model.rows.filter(({ status }) => status !== "ok" && status !== "unsupported");
  if (errors.length)
    calls.push({
      label: "Incomplete evidence",
      title: `${errors.length} ${errors.length === 1 ? "case" : "cases"}`,
      value: "Inspect the case status and reason in the tables.",
    });
  return calls;
}

function status(row) {
  if (!row) return "—";
  if (row.status === "unsupported") return "Unsupported/timeout policy";
  if (row.status === "not-run" || row.status === "pending") return "Not run";
  if (row.status === "timeout") return "Timed out";
  return "Error";
}

function htmlTable(headers, rows, label) {
  if (!rows.length) return '<p class="empty">No cases selected.</p>';
  const esc = escapeHtml;
  return `<div class="table-wrap" role="region" aria-label="${esc(label)}" tabindex="0">
<table><thead><tr>${headers.map((value) => `<th scope="col">${esc(value)}</th>`).join("")}</tr></thead>
<tbody>${rows
    .map(
      ([head, ...cells]) =>
        `<tr><th scope="row">${esc(head)}</th>${cells.map((cell) => `<td>${cell}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
}

function htmlTiming(model, multi) {
  return htmlTable(
    ["Scenario", "Metric", ...model.libraries.map((key) => LIBRARY[key])],
    model.cases
      .filter(({ scenario }) => scenario.charts.length > 1 === multi)
      .map(({ scenario, records, axylo }) => [
        scenario.id,
        escapeHtml(scenario.operation ? METRIC[scenario.operation] : "First frame"),
        ...records.map((row) => {
          if (row?.status !== "ok") {
            return `<span class="muted">${status(row)}</span>${row?.reason ? `<small>${escapeHtml(row.reason)}</small>` : ""}`;
          }
          const relative = comparison(axylo, row);
          const unit = escapeHtml(row.unit);
          const speed = relative
            ? `<small class="${relative.ratio > 1 ? "slower" : "faster"}">Axylo ${relative.text}</small>`
            : "";
          return `<strong>${ms(row.median)} <small class="unit">${unit}</small></strong>
<small>p95 ${ms(row.p95)} · ${count(row.domNodes)} nodes</small>${speed}`;
        }),
      ]),
    multi ? "Multi-chart timing" : "Chart-by-chart timing",
  );
}

function htmlDistribution(model) {
  return htmlTable(
    [
      "Scenario",
      "Library",
      "Metric",
      "Median",
      "p95",
      "Min",
      "Max",
      "IQR",
      "Mount call",
      "First frame",
      "Sync operation",
      "DOM nodes",
      "Runs",
    ],
    model.rows
      .filter(({ status }) => status === "ok")
      .map((row) => [
        row.scenario,
        LIBRARY[row.library],
        escapeHtml(row.unit),
        ms(row.median),
        ms(row.p95),
        ms(row.min),
        ms(row.max),
        ms(row.iqr),
        ms(row.syncMount?.median),
        ms(row.firstFrame?.median),
        ms(row.syncOperation?.median),
        count(row.domNodes),
        count(row.count),
      ]),
    "Full timing distribution",
  );
}

function sizeIndex(sizes) {
  return new Map(sizes.map((row) => [`${row.workload}/${row.tier}/${row.library}`, row]));
}

function htmlSizes(data) {
  const index = sizeIndex(data.sizes);
  return htmlTable(
    ["Workload", "Tier", "Library", "Minified", "Gzip-9", "CSS gzip-9", "Axylo size", "Entry"],
    data.sizes.map((row) => {
      const axylo = index.get(`${row.workload}/${row.tier}/axylo`);
      const ratio =
        row.status === "ok" && axylo?.status === "ok" && row.library !== "axylo"
          ? `${ms(axylo.gzipBytes / row.gzipBytes)}×`
          : "—";
      return [
        escapeHtml(SIZE[row.workload] ?? row.workload),
        escapeHtml(TIER[row.tier] ?? "Full"),
        escapeHtml(LIBRARY[row.library] ?? row.library),
        size(row.minBytes),
        size(row.gzipBytes),
        size(row.cssGzipBytes),
        ratio,
        `<small>${escapeHtml(row.status === "ok" ? row.entry : row.reason)}</small>`,
      ];
    }),
    "Bundle sizes",
  );
}

const CSS = `
:root{color-scheme:light;--text:#172638;--muted:#52647a;--card:#fff;--line:#dce4ef;--accent:#2453ad;--base:#f3f6fa;font:15px/1.5 system-ui,sans-serif}
*{box-sizing:border-box}body{margin:0;color:var(--text);background:var(--base)}
main{max-width:1390px;margin:auto;padding:clamp(16px,4vw,48px)}
a{color:var(--accent)}a:focus-visible,button:focus-visible,summary:focus-visible,.table-wrap:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
nav{display:flex;flex-wrap:wrap;gap:18px;font-size:.92rem;margin:14px 0}
h1,h2,h3,p{margin:0}h1{font-size:clamp(2rem,4vw,3.8rem);letter-spacing:-.05em;line-height:1.04}
h2{font-size:1.65rem;letter-spacing:-.03em}h3{font-size:1.15rem;margin:24px 0 8px}
header .meta,.section-copy{margin:10px 0;color:var(--muted)}
section{scroll-margin-top:16px;margin-top:30px}
[hidden]{display:none!important}.tabs{display:flex;flex-wrap:wrap;gap:6px;margin:16px 0}
.tabs button{cursor:pointer;border:1px solid var(--line);border-radius:8px;padding:8px 18px;font:inherit;background:var(--card);color:var(--text)}
.tabs button[aria-selected=true]{background:var(--accent);border-color:var(--accent);color:white}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,190px),1fr));gap:10px;margin:14px 0}
.card{background:var(--card);border:1px solid var(--line);padding:12px 14px;border-radius:10px;overflow-wrap:anywhere}
.card span,.muted,small,.empty{color:var(--muted)}
.card strong{display:block;margin:3px 0;font-size:1.02rem}
.table-wrap{overflow:auto;background:var(--card);border:1px solid var(--line);border-radius:10px;margin:8px 0}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:9px 13px;border-bottom:1px solid var(--line);vertical-align:top}
th{white-space:nowrap}thead{background:#e8eef8}tbody tr:last-child>*{border-bottom:0}
td strong{white-space:nowrap}td small{display:block;min-width:100px;overflow-wrap:anywhere}
td .unit{display:inline;min-width:0;font-weight:400}.faster{color:#176247}.slower{color:#a33620}
details{margin-top:14px}summary{cursor:pointer;color:var(--accent);width:fit-content}
.method{background:var(--card);padding:18px 22px;border:1px solid var(--line);border-radius:10px;margin-top:12px}
.method p+p{margin-top:9px}.issue{border-left:3px solid #a33620;padding:8px 12px;color:#8e3020;margin:12px 0}
`;

function tabs() {
  const buttons = [...document.querySelectorAll("[role=tab]")];
  const hash = () =>
    buttons.find((button) => `#${button.getAttribute("aria-controls")}` === location.hash);
  function show(active, focus = false) {
    for (const button of buttons) {
      const selected = button === active;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
      document.getElementById(button.getAttribute("aria-controls")).hidden = !selected;
    }
    if (focus) active.focus();
  }
  for (const [i, button] of buttons.entries()) {
    button.addEventListener("click", () => show(button));
    button.addEventListener("keydown", (event) => {
      const next = {
        ArrowRight: (i + 1) % buttons.length,
        ArrowLeft: (i + buttons.length - 1) % buttons.length,
        Home: 0,
        End: buttons.length - 1,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      show(buttons[next], true);
    });
  }
  if (buttons.length) show(hash() ?? buttons[0]);
  window.addEventListener("hashchange", () => {
    if (hash()) show(hash());
  });
}

function meta(data) {
  const options = data.options;
  const environment = [
    data.chrome ? `Chrome ${data.chrome}` : "Chrome unavailable",
    `Node ${data.node}`,
    `${data.platform}/${data.arch}`,
    ...(data.cpu ? [data.cpu] : []),
    `${options.runs} runs + ${options.warmup} warmups`,
    `${data.viewport.width} × ${data.viewport.height}, DPR ${data.viewport.dpr}`,
  ];
  const versions = Object.entries(data.versions).map(
    ([name, version]) => `${LIBRARY[name] ?? name} ${version}`,
  );
  return [
    data.startedAt,
    environment.join(" · "),
    versions.join(" · "),
    `Axylo build ${data.axyloDist}`,
  ];
}

export function renderHtml(data) {
  const esc = escapeHtml;
  const models = data.options.tiers.map((tier) => tierModel(data, tier));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Axylo benchmark report</title><style>${CSS}</style></head>
<body><main>
<header><h1>Axylo benchmark report</h1><p class="meta">${meta(data).map(esc).join("<br>")}</p></header>
<nav aria-label="Report sections"><a href="#timings">Timings</a><a href="#bundle-size">Bundle size</a><a href="#method">Method</a></nav>
${data.issues.map((issue) => `<p class="issue">${esc(issue)}</p>`).join("")}
<section id="timings"><h2>Timings</h2>
<p class="section-copy">Median and p95 in milliseconds. Speed ratios compare Axylo with the library in the same cell. DOM counts sum the elements inside all chart hosts.</p>
<div class="tabs" role="tablist" aria-label="Benchmark tier">
${models.map(({ tier }) => `<button id="tab-${esc(tier)}" type="button" role="tab" aria-controls="tier-${esc(tier)}" aria-selected="false">${esc(TIER[tier])}</button>`).join("")}
</div>
${models
  .map(
    (
      model,
    ) => `<div id="tier-${esc(model.tier)}" role="tabpanel" aria-labelledby="tab-${esc(model.tier)}">
<h3>Top bottlenecks</h3>
<div class="cards">${
      bottlenecks(model)
        .map(
          ({ label, title, value }) =>
            `<div class="card"><span>${esc(label)}</span><strong>${esc(title)}</strong>${esc(value)}</div>`,
        )
        .join("") || '<p class="empty">No verified Axylo measurements for this tier.</p>'
    }</div>
<h3>Chart-by-chart</h3>${htmlTiming(model, false)}
<h3>Multi-chart</h3>${htmlTiming(model, true)}
<details><summary>Full timing distributions</summary>${htmlDistribution(model)}</details></div>`,
  )
  .join("")}
</section>
<section id="bundle-size"><h2>Bundle size</h2>
<p class="section-copy">Both totals include published CSS where required. Axylo size is its gzip total divided by the library’s gzip total for the same entry and tier.</p>
${htmlSizes(data)}</section>
<section id="method"><h2>Method</h2><div class="method">
${Object.values(data.method)
  .map((value) => `<p>${esc(value)}</p>`)
  .join("")}
<p>Percentiles use linear interpolation across timed repetitions. IQR is the 75th percentile minus the 25th percentile.</p>
</div></section>
</main><script>(${tabs.toString()})();</script></body></html>\n`;
}

function mdTable(headers, rows) {
  if (!rows.length) return "No cases selected.";
  const row = (cells) => `| ${cells.map(escapeMd).join(" | ")} |`;
  return [row(headers), row(headers.map(() => "---")), ...rows.map(row)].join("\n");
}

function mdTiming(model, multi) {
  return mdTable(
    ["Scenario", "Unit", ...model.libraries.map((key) => LIBRARY[key])],
    model.cases
      .filter(({ scenario }) => scenario.charts.length > 1 === multi)
      .map(({ scenario, records, axylo }) => [
        scenario.id,
        records.find(Boolean)?.unit ?? "—",
        ...records.map((row) => {
          if (row?.status !== "ok")
            return row?.reason ? `${status(row)} (${row.reason})` : status(row);
          const relative = comparison(axylo, row);
          return `${ms(row.median)} / ${ms(row.p95)}${relative ? ` (Axylo ${relative.text})` : ""}`;
        }),
      ]),
  );
}

export function renderMarkdown(data) {
  const sizes = sizeIndex(data.sizes);
  const parts = [
    "# Axylo benchmark report",
    meta(data).map(escapeMd).join("  \n"),
    "Timings are median / p95 in milliseconds. Ratios compare Axylo with the library in the same cell.",
  ];
  if (data.issues.length)
    parts.push("## Run issues", data.issues.map((issue) => `- ${escapeMd(issue)}`).join("\n"));
  for (const tier of data.options.tiers) {
    const model = tierModel(data, tier);
    parts.push(
      `## ${TIER[tier]}`,
      "### Chart-by-chart",
      mdTiming(model, false),
      "### Multi-chart",
      mdTiming(model, true),
    );
  }
  parts.push(
    "## Bundle size",
    "Totals are bytes, including published CSS where required. Axylo size is its gzip total divided by the library’s gzip total for the same entry and tier.",
    mdTable(
      [
        "Workload",
        "Tier",
        "Library",
        "Minified bytes",
        "Gzip-9 bytes",
        "CSS gzip-9 bytes",
        "Axylo size",
      ],
      data.sizes.map((row) => {
        const axylo = sizes.get(`${row.workload}/${row.tier}/axylo`);
        const ratio =
          row.status === "ok" && axylo?.status === "ok" && row.library !== "axylo"
            ? `${ms(axylo.gzipBytes / row.gzipBytes)}×`
            : "—";
        return [
          SIZE[row.workload] ?? row.workload,
          TIER[row.tier] ?? "Full",
          LIBRARY[row.library],
          row.status === "ok" ? count(row.minBytes) : row.reason,
          count(row.gzipBytes),
          count(row.cssGzipBytes),
          ratio,
        ];
      }),
    ),
    "## Method",
    Object.values(data.method)
      .map((value) => `- ${escapeMd(value)}`)
      .join("\n"),
  );
  return parts.join("\n\n") + "\n";
}

export async function generateReports(
  input = DEFAULT_INPUT,
  { html = DEFAULT_HTML, markdown = DEFAULT_MARKDOWN } = {},
) {
  const paths = [input, html, markdown].map((path) => resolve(path));
  if (new Set(paths).size !== paths.length)
    throw new Error("JSON, HTML, and Markdown paths must differ");
  const data = JSON.parse(await readFile(paths[0], "utf8"));
  if (
    data.schema !== "axylo-final-bench/1" ||
    !Array.isArray(data.options?.tiers) ||
    !data.options.tiers.every((tier) => Object.hasOwn(TIER, tier)) ||
    !["scenarios", "rows", "sizes", "issues"].every((key) => Array.isArray(data[key]))
  )
    throw new Error("Expected an axylo-final-bench/1 results file");
  const rendered = [renderHtml(data), renderMarkdown(data)];
  const outputs = paths.slice(1);
  await Promise.all(
    outputs.map(async (path, i) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, rendered[i]);
    }),
  );
  return { html: paths[1], markdown: paths[2] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [input, ...extra] = process.argv.slice(2);
  if (input === "--help" || input === "-h") {
    console.log("Usage: node bench/final-report.mjs [benchmark-results.json]");
  } else if (extra.length) {
    console.error("Usage: node bench/final-report.mjs [benchmark-results.json]");
    process.exitCode = 1;
  } else {
    generateReports(input)
      .then(({ html, markdown }) => {
        console.log(`Wrote ${html}\nWrote ${markdown}`);
      })
      .catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
      });
  }
}
