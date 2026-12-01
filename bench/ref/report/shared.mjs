// The reports share a text representation for every table cell, including graphical cells.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export const missing = "—";
export const palette = ["#339dbb", "#bb85da", "#eba345", "#52ae86", "#dd7389", "#838cda"];
export const primary = {
  mainThreadCpuMs: "Main-Thread CPU",
  offMainCpuMs: "Off-Main+GPU CPU",
  wallFirstVisibleMs: "Wall First-Visible",
  wallSettledMs: "Wall Settled",
  syncMountMs: "Sync Mount",
};
export const competitors = ["uPlot", "Chart.js", "ECharts-Canvas", "ECharts-SVG"];
export function armName(arm) {
  const names = {
    axylo: "Axylo",
    uplot: "uPlot",
    chartjs: "Chart.js",
    echartscanvas: "ECharts-Canvas",
    echartssvg: "ECharts-SVG",
  };
  const key = arm.toLowerCase().replace(/[^a-z0-9]/g, "");
  return Object.hasOwn(names, key) ? names[key] : arm;
}
export function esc(value) {
  return String(value).replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
}
export function md(value) {
  return esc(value)
    .replace(/([\\`*_{}\[\]|~])/g, "\\$1")
    .replace(/\r\n?|\n/g, "<br>");
}
export const unique = (values) => [...new Set(values)];
export const number = (n) => (Number.isFinite(n) ? String(n) : missing);
const displayNumber = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });
export const compact = (n) => (Number.isFinite(n) ? displayNumber.format(n) : missing);
export const ratio = (n) => (Number.isFinite(n) && n > 0 ? n.toFixed(2) + "×" : missing);
export function geoMean(values) {
  return values.length
    ? Math.exp(values.reduce((sum, n) => sum + Math.log(n), 0) / values.length)
    : null;
}
export const quotient = (a, b) =>
  Number.isFinite(a) && Number.isFinite(b) && a > 0 && b > 0 ? a / b : null;
export const ci = (summary) =>
  summary?.ci95?.length === 2 ? "[" + summary.ci95.map(number).join(", ") + "]" : missing;
export function metric(row, id) {
  const m = row?.metrics[id];
  return ["ok", "partial"].includes(row?.status) &&
    m?.status === "ok" &&
    Number.isFinite(m.summary?.median)
    ? m
    : null;
}
export const rankable = (row, id) =>
  id !== "wallSettledMs" &&
  row?.status === "ok" &&
  !row.nonRanking &&
  row.visualCheck?.status !== "failed" &&
  row.key.tier.toLowerCase() !== "default";
export const status = (row) =>
  [
    row.status,
    row.reason,
    row.nonRanking || row.key.tier.toLowerCase() === "default" ? "non-ranking" : "",
    row.visualCheck
      ? "visual " +
        row.visualCheck.status +
        (row.visualCheck.nonBgPixels == null ? "" : " (" + row.visualCheck.nonBgPixels + " px)")
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
export const scope = (k) => JSON.stringify([k.family, k.category, k.caseId, k.profile, k.tier]);
export const cell = (text, html) => ({ text, html });
export const badge = (text, tone = "neutral") =>
  cell(text, '<span class="badge ' + tone + '">' + esc(text) + "</span>");
export function table(head, rows) {
  const val = (v) => (typeof v === "object" && v !== null ? v.text : v);
  const html =
    '<div class="scroll"><table><thead><tr>' +
    head.map((h) => '<th scope="col">' + esc(h) + "</th>").join("") +
    "</tr></thead><tbody>" +
    rows
      .map(
        (r) =>
          "<tr>" +
          r
            .map((v, i) => {
              const inner = v?.html ?? esc(val(v));
              return i ? "<td>" + inner + "</td>" : '<th scope="row">' + inner + "</th>";
            })
            .join("") +
          "</tr>",
      )
      .join("") +
    "</tbody></table>" +
    (rows.length ? "" : '<p class="empty">No records in this selection.</p>') +
    "</div>";
  const line = (r) => "| " + r.map((v) => md(val(v))).join(" | ") + " |";
  const markdown = [
    line(head),
    "| " + head.map(() => "---").join(" | ") + " |",
    ...rows.map(line),
    ...(rows.length ? [] : ["", "No records in this selection."]),
  ].join("\n");
  return { html, markdown };
}
export function stackedBar(parts, maximum) {
  let x = 0;
  const rects = parts
    .map(([name, value], i) => {
      if (!Number.isFinite(value) || value <= 0 || !maximum) return "";
      const width = (100 * value) / maximum;
      const rect =
        '<rect x="' +
        x +
        '" y="0" height="9" width="' +
        width +
        '" fill="' +
        palette[i % palette.length] +
        '"><title>' +
        esc(name + " · " + number(value) + " ms") +
        "</title></rect>";
      x += width;
      return rect;
    })
    .join("");
  const label = parts.map(([name, value]) => name + " " + number(value)).join(" / ");
  return (
    '<svg class="bar" role="img" aria-label="' +
    esc(label) +
    '" viewBox="0 0 100 9"><rect width="100" height="9" rx="2" fill="var(--line)"/>' +
    rects +
    "</svg>"
  );
}
export const bar = (name, value, max) => stackedBar([[name, value]], max);
export function sparkline(labels, series, unit, breaks = []) {
  const valid = series.flatMap((s) => s.values.filter(Number.isFinite));
  if (!valid.length) return '<p class="empty">No measured values.</p>';
  const high = valid.reduce((a, b) => Math.max(a, b), 0) || 1,
    low = valid.reduce((a, b) => Math.min(a, b), 0);
  const x = (i) => (labels.length === 1 ? 268 : 60 + (416 * i) / (labels.length - 1));
  const y = (v) => 109 - (88 * (v - low)) / (high - low);
  const lines = series
    .map(({ name, values }, i) => {
      let path = "",
        connected = false,
        points = "";
      const color = palette[i % palette.length];
      values.forEach((v, j) => {
        if (!Number.isFinite(v)) {
          connected = false;
          return;
        }
        path += (connected && !breaks[j] ? "L" : "M") + x(j) + " " + y(v) + " ";
        connected = true;
        points +=
          '<circle cx="' +
          x(j) +
          '" cy="' +
          y(v) +
          '" r="3" fill="' +
          color +
          '"><title>' +
          esc(labels[j] + " · " + name + " · " + number(v) + " " + unit) +
          "</title></circle>";
      });
      return (
        '<path d="' + path + '" stroke="' + color + '" stroke-width="2.5" fill="none"/>' + points
      );
    })
    .join("");
  const axis = [low, (low + high) / 2, high]
    .map(
      (v) =>
        '<line x1="60" x2="476" y1="' +
        y(v) +
        '" y2="' +
        y(v) +
        '" stroke="var(--line)"/><text x="54" y="' +
        (y(v) + 4) +
        '" text-anchor="end">' +
        esc(compact(v)) +
        "</text>",
    )
    .join("");
  const ticks = labels
    .map((v, i) =>
      i === 0 || i === labels.length - 1 || labels.length <= 5
        ? '<text x="' + x(i) + '" y="130" text-anchor="middle">' + esc(v) + "</text>"
        : "",
    )
    .join("");
  return (
    '<svg class="trend" viewBox="0 0 520 142" role="img" aria-label="' +
    esc(series.map((s) => s.name).join(", ") + " over revisions in " + unit) +
    '">' +
    axis +
    lines +
    ticks +
    '</svg><div class="legend">' +
    series
      .map(
        ({ name }, i) =>
          '<span><i style="background:' +
          palette[i % palette.length] +
          '"></i>' +
          esc(name) +
          "</span>",
      )
      .join("") +
    "</div>"
  );
}
export function section(title, note, html) {
  return (
    "<section><h2>" +
    esc(title) +
    "</h2>" +
    (note ? '<p class="note">' + esc(note) + "</p>" : "") +
    html +
    "</section>"
  );
}
export function options(values, labels = values) {
  return values
    .map((v, i) => '<option value="' + esc(v) + '">' + esc(labels[i]) + "</option>")
    .join("");
}
const styles = `
:root{color-scheme:light;--bg:#f4f4ef;--sheet:#fffffc;--ink:#172b30;--muted:#52666a;--line:#cbd5cf;--accent:#006c5b;--wash:#e0eee8;--warn:#984114;--warm:#f9e4d7}
:root[data-theme=dark]{color-scheme:dark;--bg:#101c20;--sheet:#17272d;--ink:#e7f2eb;--muted:#acc1c2;--line:#3a5157;--accent:#8dd9bc;--wash:#203f38;--warn:#ffc19d;--warm:#50352d}
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,sans-serif}
main{width:min(1480px,96%);margin:auto;padding:2rem clamp(.3rem,2vw,2rem) 4rem}header{border-top:5px solid var(--accent);padding:1.2rem 0 2rem;border-bottom:1px solid var(--line)}
.brand,.tools,.legend,.controls{display:flex;align-items:center;gap:.65rem;flex-wrap:wrap}.brand{justify-content:space-between;font:700 .8rem ui-monospace,monospace;text-transform:uppercase;letter-spacing:.13em;color:var(--accent)}
h1,h2,h3,p{margin:0}h1{font:500 clamp(2.5rem,5vw,5rem)/1.04 Georgia,serif;letter-spacing:-.05em;margin:1.5rem 0 .65rem}h2{font:500 1.85rem/1.2 Georgia,serif;letter-spacing:-.03em}h3{font-size:1.02rem;margin:1rem 0 .5rem}.note,.empty,header p{color:var(--muted)}.note{margin:.4rem 0 .9rem}.empty{padding:1rem}
button,select,input{font:inherit;color:var(--ink);background:var(--sheet);border:1px solid var(--line);border-radius:5px;padding:.4rem .65rem;max-width:100%}button,select{cursor:pointer}button[aria-pressed=true]{color:var(--sheet);background:var(--accent);border-color:var(--accent)}:focus-visible{outline:3px solid var(--accent);outline-offset:2px}
.controls{margin:1.3rem 0;align-items:end;gap:1.2rem}.controls label,.controls fieldset{display:grid;gap:.3rem;font-size:.86rem;font-weight:600}.controls fieldset{margin:0;padding:0;border:0}.tabs{display:flex;flex-wrap:wrap;gap:.2rem}
section{margin:1.6rem 0;padding:clamp(.85rem,2vw,1.8rem);background:var(--sheet);border:1px solid var(--line);border-radius:10px;min-width:0}.scroll{overflow-x:auto;margin-top:.7rem}table{width:100%;border-collapse:collapse;font: .84rem/1.4 ui-monospace,monospace;font-variant-numeric:tabular-nums}th,td{text-align:left;padding:.6rem .65rem;border-bottom:1px solid var(--line);vertical-align:top}thead th{color:var(--muted);font:600 .76rem system-ui,sans-serif;background:var(--bg)}tbody th{font-weight:550}tbody tr:hover{background:var(--bg)}
.badge{white-space:nowrap;display:inline-block;padding:.1rem .42rem;border-radius:4px;background:var(--bg)}.good{background:var(--wash);color:var(--accent)}.warn{background:var(--warm);color:var(--warn)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:.8rem;margin:.9rem 0}.card,figure{padding:1rem;border:1px solid var(--line);border-radius:6px;margin:0}.card b{display:block;color:var(--accent);font:500 1.9rem Georgia,serif}.card small,.legend{color:var(--muted)}.bar{width:9rem;display:block;margin:.25rem 0}.trend{width:100%;height:auto}.trend text{fill:var(--muted);font:10px ui-monospace,monospace}.legend{font-size:.8rem}.legend i{display:inline-block;width:.7em;height:.7em;border-radius:50%;margin-right:.3rem}
details{margin:.8rem 0}summary{cursor:pointer;font-weight:600}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.82rem}footer{color:var(--muted)}@media print{.controls,button{display:none}main{width:100%}section{break-inside:auto}.scroll{overflow:visible}table{font-size:8pt}}
`;
export function page(title, subtitle, content, script = "") {
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' +
    esc(title) +
    " · Axylo</title><style>" +
    styles +
    '</style></head><body><main><header><div class="brand">Axylo / Reference benchmark v2<button id="theme" type="button">Dark theme</button></div><h1>' +
    esc(title) +
    "</h1><p>" +
    esc(subtitle) +
    "</p></header>" +
    content +
    '</main><script>const root=document.documentElement;const theme=document.getElementById("theme");function setTheme(dark){root.dataset.theme=dark?"dark":"light";theme.textContent=dark?"Light theme":"Dark theme"} setTheme(matchMedia("(prefers-color-scheme: dark)").matches);theme.onclick=()=>setTheme(root.dataset.theme!=="dark");\n' +
    script +
    "</script></body></html>\n"
  );
}
export async function readRun(input) {
  const run =
    typeof input === "string" || input instanceof URL
      ? JSON.parse(await readFile(input, "utf8"))
      : input;
  if (
    run?.schema !== "axylo-ref/run" ||
    run.specVersion !== 2 ||
    !run.axylo ||
    !run.env ||
    !Array.isArray(run.cases) ||
    !Array.isArray(run.sizes) ||
    !run.specHash ||
    !run.envHash
  )
    throw new Error("Expected an axylo-ref/run v2 with case, size and cohort data");
  return run;
}
export async function emit({ htmlPath, mdPath }, html, markdown) {
  if (resolve(htmlPath) === resolve(mdPath))
    throw new Error("HTML and Markdown require distinct output paths");
  await Promise.all([writeFile(htmlPath, html), writeFile(mdPath, markdown.trimEnd() + "\n")]);
}
export async function cli(meta, generate, multiple) {
  if (!process.argv[1] || pathToFileURL(resolve(process.argv[1])).href !== meta) return;
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { html: { type: "string" }, md: { type: "string" }, help: { type: "boolean" } },
  });
  const usage =
    "Usage: node " +
    (multiple ? "progression" : "single") +
    ".mjs RUN.json " +
    (multiple ? "[RUN.json ...] " : "") +
    "--html report.html --md report.md";
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!positionals.length || (!multiple && positionals.length !== 1) || !values.html || !values.md)
    throw new Error(usage);
  await generate(multiple ? positionals : positionals[0], {
    htmlPath: values.html,
    mdPath: values.md,
  });
}
