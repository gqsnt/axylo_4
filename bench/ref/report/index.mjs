// Bench v3 report: one self-contained HTML file plus a Markdown summary.
// Usage: node bench/ref/report/index.mjs <run.json> [--retina <ret.json>] [--baseline <base.json>] [--out <out.html>]
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

import { clientScript } from "./client.mjs";
import { buildModel } from "./model.mjs";
import * as sections from "./sections.mjs";
import {
  ARMS,
  LENSES,
  METRICS,
  RATIO_DIRECTION,
  UNRANKED,
  entryMotionNote,
  esc,
  fmtValue,
  ratioDirection,
  ratioLabel,
} from "./shared.mjs";

const css = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

// One rule per lens/metric keeps switching a pure attribute change with no re-render.
const switchCss = (model) =>
  model.lensIds
    .map((id) => `body[data-lens="${id}"] [data-lenses]:not([data-lenses~="${id}"])`)
    .join(",") +
  "{display:none!important}" +
  METRICS.map(
    (m) => `body[data-metric="${m.id}"] table[data-metric]:not([data-metric="${m.id}"])`,
  ).join(",") +
  "{display:none}";

export function renderHtml(model) {
  const json = JSON.stringify(model.client).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="en" data-theme="dark"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Axylo Bench v3 — ${esc(model.run.axylo?.commit?.slice(0, 10) ?? "report")}</title>
<style>${css}${switchCss(model)}</style></head>
<body data-lens="${model.firstLens}" data-metric="${METRICS[0].id}">
${sections.header(model)}
<main>
${sections.hero(model)}
${sections.overview(model)}
${sections.gallery(model)}
${sections.matrix(model)}
${sections.phasesSection(model)}
${sections.memory(model)}
${sections.retina(model)}
${sections.bundle(model)}
${sections.method(model)}
</main>
${sections.overlays()}
<script type="application/json" id="report-model">${json}</script>
<script>${clientScript.replace(/<\/script/gi, "<\\/script")}</script>
</body></html>
`;
}

export function renderMarkdown(model) {
  const { run } = model;
  const motionNote = entryMotionNote(run.spec);
  const out = [
    "# Axylo Bench v3",
    "",
    ...(model.dirty
      ? [
          "> **DIRTY TREE** — this receipt was measured from uncommitted changes; it is not reproducible from the commit below.",
          "",
        ]
      : []),
    `- Axylo commit: \`${run.axylo?.commit}\` (${run.axylo?.subject ?? ""})`,
    `- Profile: ${model.profile} · sampling n=${run.sampling?.runs} runs / ${run.sampling?.traceRuns} traces${model.preview ? " (**preview**, n<5)" : ""} · motion policy ${run.spec.motionPolicy}`,
    ...(motionNote ? [`- ${motionNote}`] : []),
    `- Ratio direction everywhere: **${RATIO_DIRECTION}** (below 1 = Axylo faster / lower cost)`,
    `- Retina companion: ${model.retina.length ? "attached" : "none"} · gallery captures: ${(run.gallery ?? []).length}`,
    ...(model.retinaWarning ? [`- **Warning:** ${model.retinaWarning}`] : []),
    "",
    "## Lens summary",
    "",
    "| Lens | Axylo leads | Geomean per peer | Biggest win | Worst gap |",
    "| --- | --- | --- | --- | --- |",
  ];
  const one = (x) =>
    x ? `${ratioLabel(x.r)} (${x.r.toFixed(3)}) ${x.w.id} vs ${ARMS[x.peer].label}` : "—";
  for (const id of model.lensIds) {
    const s = model.summary(id);
    const gm = Object.entries(s.geomean)
      .filter((e) => e[1])
      .map(([p, v]) => `${ARMS[p].label} ${v.toFixed(3)} (${ratioLabel(v)})`)
      .join("; ");
    out.push(
      `| ${LENSES.find((l) => l.id === id).label} | ${s.leads} / ${s.ranked} | ${gm || "—"} | ${one(s.best)} | ${one(s.worst)} |`,
    );
  }
  const first = model.firstLens;
  const L = model.lens(first);
  const rows = model.workloads.map((w) => model.row(first, w, w.primary));
  const row = (cells) => `| ${cells.join(" | ")} |`;
  const headers = [
    "Workload",
    "Axylo",
    ...L.peers.flatMap((p) => [ARMS[p].label, ratioDirection(p)]),
  ];
  out.push(
    "",
    `## Workloads (${L.label} lens, primary metric)`,
    "",
    row(headers),
    row(headers.map(() => "---")),
  );
  for (const r of rows) {
    const val = (a) =>
      !a.cell
        ? "missing"
        : a.cell.status === "ok"
          ? fmtValue(a.stat?.v, r.unit)
          : a.stat?.v != null
            ? `${fmtValue(a.stat.v, r.unit)} (${a.cell.status})`
            : a.cell.status;
    out.push(
      row([
        r.w.id,
        val(r.ax),
        ...r.peers.flatMap((p) => [
          val(p),
          p.ratio
            ? p.ratio.ratio.toFixed(3) +
              " (" +
              ratioLabel(p.ratio.ratio) +
              ")" +
              (p.unranked ? " · " + UNRANKED[p.unranked].pill : "")
            : "—",
        ]),
      ]),
    );
  }
  const cpu = (value) => fmtValue(value, "ms");
  const netRows = rows.filter((r) => r.nullCpu != null);
  if (netRows.length) {
    const labels = [
      "Workload",
      "Null CPU",
      "Axylo net CPU",
      ...L.peers.map((peer) => `${ARMS[peer].label} net CPU`),
    ];
    out.push(
      "",
      "### Net main-thread CPU",
      "",
      "Each value is the arm median minus the null control median for the same workload and profile.",
      "",
      row(labels),
      row(labels.map(() => "---")),
    );
    for (const r of netRows)
      out.push(
        row([r.w.id, cpu(r.nullCpu), cpu(r.ax.netCpu), ...r.peers.map((p) => cpu(p.netCpu))]),
      );
  }
  const bad = run.cases.filter((c) => c.status !== "ok");
  out.push(
    "",
    "## Exceptions",
    "",
    ...(bad.length
      ? bad.map(
          (c) =>
            `- ${c.key.caseId} · ${ARMS[c.key.arm].label} (${c.key.config}): **${c.status}** — ${c.reason}`,
        )
      : ["- none"]),
    "",
  );
  return out.join("\n");
}

export async function generateReport(runData, paths) {
  const model = buildModel(runData, {
    retina: paths.retina ?? null,
    baseline: paths.baseline ?? null,
  });
  model.retinaPath = paths.retinaPath ?? null;
  model.baselinePath = paths.baselinePath ?? null;
  if (paths.json) {
    try {
      model.receiptSha256 = createHash("sha256")
        .update(await readFile(paths.json))
        .digest("hex");
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  }
  // The runner publishes to fresh paths and must never clobber a receipt's report.
  const flag = paths.overwrite ? "w" : "wx";
  await Promise.all([
    writeFile(paths.html, renderHtml(model), { flag }),
    writeFile(paths.md, renderMarkdown(model), { flag }),
  ]);
  return { html: paths.html, md: paths.md };
}

async function main(argv) {
  const opt = {};
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const m = /^--(retina|baseline|out)$/.exec(argv[i]);
    if (m) opt[m[1]] = argv[++i];
    else if (argv[i].startsWith("--")) throw new Error("Unknown option " + argv[i]);
    else rest.push(argv[i]);
  }
  if (rest.length !== 1 || ["retina", "baseline", "out"].some((k) => k in opt && !opt[k])) {
    console.error(
      "Usage: node bench/ref/report/index.mjs <run.json> [--retina <ret.json>] [--baseline <base.json>] [--out <out.html>]",
    );
    process.exitCode = 2;
    return;
  }
  const load = async (p) => (p ? JSON.parse(await readFile(p, "utf8")) : null);
  const [run, retina, baseline] = await Promise.all([
    load(rest[0]),
    load(opt.retina),
    load(opt.baseline),
  ]);
  if (retina && !retina.selection?.profiles?.includes("retina-gpu"))
    throw new Error("--retina receipt lacks retina-gpu profile");
  const html = opt.out ?? rest[0].replace(/\.json$/i, "") + ".html";
  const res = await generateReport(run, {
    json: rest[0],
    html,
    md: html.replace(/\.html?$/i, "") + ".md",
    retina,
    baseline,
    retinaPath: opt.retina,
    baselinePath: opt.baseline,
    overwrite: true,
  });
  console.log(res.html + "\n" + res.md);
}
if (resolve(process.argv[1] ?? "") === import.meta.filename) await main(process.argv.slice(2));
