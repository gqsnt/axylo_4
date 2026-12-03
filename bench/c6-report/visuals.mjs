// Editorial CSS and pure inline-SVG primitives. Every primitive returns a string and
// escapes all text, so the report stays readable with scripting disabled.
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);

const fixed = (v, d) => (Object.is(Number(v.toFixed(d)), -0) ? (0).toFixed(d) : v.toFixed(d));
export function fmtNumber(v, d = 1) {
  if (!Number.isFinite(v)) return "—";
  const s = fixed(v, d);
  const [i, f] = s.split(".");
  const g = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return f ? g + "." + f : g;
}
export function fmtMs(v) {
  if (!Number.isFinite(v)) return "—";
  const a = Math.abs(v);
  return fmtNumber(v, a >= 100 ? 0 : a >= 10 ? 1 : 2) + " ms";
}
export function fmtBytes(v, unit) {
  if (!Number.isFinite(v)) return "—";
  if (v === 0) return "0 B";
  const u = unit ?? (Math.abs(v) >= 1048576 ? "MiB" : Math.abs(v) >= 1024 ? "KiB" : "B");
  const div = { B: 1, KiB: 1024, MiB: 1048576 }[u];
  return fmtNumber(v / div, u === "B" ? 0 : u === "KiB" ? 1 : 2) + " " + u;
}
export function fmtValue(v, metric) {
  if (!Number.isFinite(v)) return "—";
  if (metric === "jsHeapRetainedBytes" || metric === "gpuPssBytes") return fmtBytes(v, "KiB");
  if (metric === "rendererPssBytes") return fmtBytes(v, "MiB");
  if (metric === "canvasBackingBytes") return v === 0 ? "0 B" : fmtBytes(v, "MiB");
  if (/BytesPerCycle$/.test(metric)) return fmtNumber(v, 1) + " B/c";
  if (/Bytes$/.test(metric)) return fmtBytes(v);
  if (/Ms$/.test(metric)) return fmtMs(v);
  return fmtNumber(v, 0);
}
export const fmtPct = (p) =>
  Number.isFinite(p)
    ? (p > 0 ? "+" : p < 0 ? "−" : "±") + fmtNumber(Math.abs(p), Math.abs(p) >= 10 ? 0 : 1) + "%"
    : "—";
export function fmtTimes(ratio, metric = "mainThreadCpuMs") {
  if (!Number.isFinite(ratio) || ratio <= 0) return "—";
  const speed = /Ms$/.test(metric);
  return ratio < 1
    ? fmtNumber(1 / ratio, 2) + (speed ? "× faster" : "× lower")
    : fmtNumber(ratio, 2) + (speed ? "× slower" : "× higher");
}

export const CSS = `
:root{--bg:#fbfbf9;--fg:#1c1f24;--mute:#5d6470;--faint:#8a919c;--line:#e3e4e0;--panel:#ffffff;--soft:#f3f3ef;
--win:#0b7a5c;--win-bg:#e3f4ec;--par:#5d6470;--par-bg:#eeefeb;--lag:#b4441c;--lag-bg:#fbe8dd;--amber:#9a6a00;--amber-bg:#fbf0d3;
--bad:#a3192b;--bad-bg:#fbe1e4;--accent:#3269c8;--s1:#3269c8;--s2:#0c8875;--s3:#be542d;--s4:#8b53bb;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#121417;--fg:#e7e8ea;--mute:#a2a8b2;--faint:#757c87;--line:#2a2e34;--panel:#171a1e;--soft:#1d2126;
--win:#4fd1a5;--win-bg:#123328;--par:#a2a8b2;--par-bg:#22262c;--lag:#ff9a73;--lag-bg:#3a2219;--amber:#f0c060;--amber-bg:#352a12;--bad:#ff7d8d;--bad-bg:#3d1a20;--accent:#7aa5ff;--s1:#7aa5ff;--s2:#4fd1a5;--s3:#ff9a73;--s4:#c79bf0;color-scheme:dark}}
:root[data-theme=dark]{--bg:#121417;--fg:#e7e8ea;--mute:#a2a8b2;--faint:#757c87;--line:#2a2e34;--panel:#171a1e;--soft:#1d2126;
--win:#4fd1a5;--win-bg:#123328;--par:#a2a8b2;--par-bg:#22262c;--lag:#ff9a73;--lag-bg:#3a2219;--amber:#f0c060;--amber-bg:#352a12;--bad:#ff7d8d;--bad-bg:#3d1a20;--accent:#7aa5ff;--s1:#7aa5ff;--s2:#4fd1a5;--s3:#ff9a73;--s4:#c79bf0;color-scheme:dark}
*{box-sizing:border-box}html{background:var(--bg);color:var(--fg)}
body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1320px;margin:0 auto;padding:0 28px 80px}
code,.mono,td.num,.num{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
h1{font-size:30px;letter-spacing:-.02em;margin:0 0 6px}h2{font-size:21px;letter-spacing:-.01em;margin:56px 0 6px;padding-top:12px;border-top:1px solid var(--line)}
h3{font-size:16px;margin:28px 0 8px}p.lede,.note{color:var(--mute);max-width:78ch}.note{font-size:13px}
a{color:var(--accent)}a.anchor{color:inherit;text-decoration:none}a.anchor:hover::after{content:" #";color:var(--faint)}
header.mast{padding:36px 0 18px;border-bottom:1px solid var(--line)}
nav.toc{position:sticky;top:0;z-index:5;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 0;font-size:13px;display:flex;gap:16px;flex-wrap:wrap;align-items:center}
nav.toc a{color:var(--mute);text-decoration:none}nav.toc a:hover{color:var(--fg)}
#theme{margin-left:auto;font:inherit;font-size:12px;background:var(--panel);color:var(--mute);border:1px solid var(--line);border-radius:6px;padding:2px 8px;cursor:pointer}
.badges{display:flex;flex-wrap:wrap;gap:6px;margin:10px 0}.badge{font-size:12px;border:1px solid var(--line);background:var(--panel);border-radius:999px;padding:2px 10px;color:var(--mute)}
.badge b{color:var(--fg);font-weight:600}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin:22px 0}
.kpi{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:14px 16px}
.kpi .k{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--faint)}.kpi .v{font-size:26px;font-weight:650;letter-spacing:-.02em;margin:4px 0}
.kpi .d{font-size:12.5px;color:var(--mute)}
.cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}@media (max-width:860px){.cols{grid-template-columns:1fr}}
.callout{border:1px solid var(--line);border-radius:10px;padding:14px 18px;background:var(--panel)}.callout.win{border-left:4px solid var(--win)}.callout.gap{border-left:4px solid var(--lag)}
.callout ul{margin:6px 0 0;padding-left:18px;font-size:13.5px}.callout li{margin:3px 0}
figure{margin:18px 0;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px 14px;overflow-x:auto}figcaption{font-size:12.5px;color:var(--mute);margin-top:6px}
svg{display:block;max-width:100%;height:auto}svg text{font-family:system-ui,sans-serif;fill:var(--fg)}svg .m{fill:var(--mute)}svg .f{fill:var(--faint)}
.tablewrap{overflow:auto;max-height:86vh;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{padding:5px 8px;text-align:right;white-space:nowrap;border-bottom:1px solid var(--line)}
th:first-child,td:first-child,td.l,th.l{text-align:left}
thead th{position:sticky;top:0;background:var(--soft);font-weight:600;font-size:12px;color:var(--mute);z-index:2}
tr.grp th{background:var(--bg);text-align:left;font-size:13px;color:var(--fg);position:static;padding-top:14px}
tbody.wl tr:last-child td{border-bottom:2px solid var(--line)}tbody.wl td.wl{vertical-align:top;font-weight:600}
td .sub{display:block;font-size:11px;color:var(--faint)}
td.win{background:var(--win-bg)}td.lag{background:var(--lag-bg)}td.par{background:var(--par-bg)}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;border:1px solid transparent;font-family:system-ui,sans-serif}
.t-certified{background:var(--win-bg);color:var(--win);border-color:var(--win)}.t-median-1{background:var(--win-bg);color:var(--win)}
.t-parity{background:var(--par-bg);color:var(--par)}.t-trailing{background:var(--lag-bg);color:var(--lag);border-color:var(--lag)}
.t-floor{background:var(--amber-bg);color:var(--amber)}.t-nr{color:var(--faint);border-color:var(--line)}
.s-excluded{color:var(--faint);font-size:11px}.s-unsupported{color:var(--mute);font-size:11px;text-decoration:underline dotted}
.s-timeout,.s-error{background:var(--bad-bg);color:var(--bad);font-weight:600;font-size:11px;padding:1px 6px;border-radius:4px}
.s-unavailable,.s-missing{color:var(--faint);font-size:11px}.s-partial{color:var(--faint);font-size:10px;vertical-align:super}
.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--mute);margin:8px 0}
footer{margin-top:60px;color:var(--mute);font-size:12.5px}footer td,footer th{font-size:12px}
@media print{nav.toc,#theme{display:none}body{font-size:11px}main{max-width:none;padding:0}thead th{position:static}h2{break-before:auto;break-after:avoid}
figure,.kpi,.callout,tbody.wl{break-inside:avoid}.tablewrap{overflow:visible;max-height:none}a{color:inherit}}
`;

export const THEME_SCRIPT =
  "(function(){var b=document.getElementById('theme');if(!b)return;var r=document.documentElement;" +
  "var order=['auto','light','dark'];var i=0;b.hidden=false;b.addEventListener('click',function(){i=(i+1)%3;" +
  "if(order[i]==='auto')r.removeAttribute('data-theme');else r.setAttribute('data-theme',order[i]);" +
  "b.textContent='Theme: '+order[i];});})();";

// Symmetric log axis: x = log(ratio); left is faster for Axylo.
export function logScale(min, max, x0, x1) {
  const a = Math.log(min),
    b = Math.log(max);
  return (r) => x0 + ((Math.log(Math.min(Math.max(r, min), max)) - a) / (b - a)) * (x1 - x0);
}

// A CI is only drawable as a whisker when it is a finite, positive [lo, hi] pair.
export const validCi = (ci) =>
  Array.isArray(ci) &&
  ci.length === 2 &&
  ci.every((v) => Number.isFinite(v) && v > 0) &&
  ci[0] <= ci[1];

// Every inline SVG gets a root <title> and an aria-label so none is unnamed to assistive tech.
export function svgOpen(attrs, label) {
  const name = esc(label || "chart");
  return `<svg ${attrs} role="img" aria-label="${name}"><title>${name}</title>`;
}

const ratioColor = (r) =>
  r < 1 - 0.05 ? "var(--win)" : r > 1 + 0.05 ? "var(--lag)" : "var(--par)";

export function diffStrip(cmp, width = 120, label) {
  if (!cmp || !Number.isFinite(cmp.ratio) || cmp.ratio <= 0) return "";
  const s = logScale(0.1, 4, 2, width - 2);
  const x = s(cmp.ratio),
    one = s(1);
  let whisk = "";
  if (validCi(cmp.ci95))
    whisk = `<line x1="${s(cmp.ci95[0]).toFixed(1)}" x2="${s(cmp.ci95[1]).toFixed(1)}" y1="7" y2="7" stroke="${ratioColor(cmp.ratio)}" stroke-width="1.5"/>`;
  const shape =
    cmp.source === "paired"
      ? `<circle cx="${x.toFixed(1)}" cy="7" r="3.5" fill="${ratioColor(cmp.ratio)}"/>`
      : `<circle cx="${x.toFixed(1)}" cy="7" r="3" fill="none" stroke="${ratioColor(cmp.ratio)}" stroke-width="1.5"/>`;
  const name =
    (label ? label + ": " : "") +
    "ratio " +
    fmtNumber(cmp.ratio, 3) +
    (validCi(cmp.ci95)
      ? " [" + fmtNumber(cmp.ci95[0], 3) + ", " + fmtNumber(cmp.ci95[1], 3) + "]"
      : " (no paired CI)");
  return `${svgOpen(`width="${width}" height="14" viewBox="0 0 ${width} 14"`, name)}<line x1="${one.toFixed(1)}" x2="${one.toFixed(1)}" y1="0" y2="14" stroke="var(--line)"/><line x1="2" x2="${width - 2}" y1="7" y2="7" stroke="var(--line)" stroke-dasharray="1 3"/>${whisk}${shape}</svg>`;
}

// rows: [{label, group, points:[{tier, ratio, ci95, source, peer}]}]
// The right gutter holds two "R 10.00×↓ ECharts Canvas" notes per row; at 10.5px system
// fonts that is ~300 units, so it is sized for the longest peer label, not the average.
export const FOREST_GUTTER = 340;
export function forest(rows, { width = 1380 } = {}) {
  const left = 230,
    right = width - FOREST_GUTTER,
    rowH = 18,
    top = 34;
  let y = top,
    body = "";
  const s = logScale(0.1, 2, left, right);
  const ticks = [0.1, 0.2, 0.5, 1, 1.5, 2];
  let lastGroup = null;
  const groupGap = 22;
  const lines = [];
  for (const row of rows) {
    if (row.group !== lastGroup) {
      if (lastGroup !== null) y += 6;
      lines.push(
        `<text x="0" y="${y + 12}" font-size="12" font-weight="650">${esc(row.group)}</text>`,
      );
      y += groupGap;
      lastGroup = row.group;
    }
    lines.push(`<text x="12" y="${y + 12}" font-size="11.5" class="m">${esc(row.label)}</text>`);
    lines.push(
      `<line x1="${left}" x2="${right}" y1="${y + 8}" y2="${y + 8}" stroke="var(--line)" stroke-width=".5"/>`,
    );
    let note = [];
    row.points.forEach((p, i) => {
      const cy = y + 4 + i * 8;
      if (!Number.isFinite(p.ratio) || p.ratio <= 0) {
        note.push(p.tier[0].toUpperCase() + " n/a");
        return;
      }
      const c = ratioColor(p.ratio);
      const ci = validCi(p.ci95) ? p.ci95 : null;
      if (ci)
        lines.push(
          `<line x1="${s(ci[0]).toFixed(1)}" x2="${s(ci[1]).toFixed(1)}" y1="${cy}" y2="${cy}" stroke="${c}" stroke-width="1.4"/>`,
        );
      const x = s(p.ratio).toFixed(1);
      const title = `<title>${esc(row.label + " " + p.tier + " vs " + p.peer + ": " + fmtNumber(p.ratio, 3) + (ci ? " [" + fmtNumber(ci[0], 3) + ", " + fmtNumber(ci[1], 3) + "]" : " (no paired CI)"))}</title>`;
      lines.push(
        p.tier === "raw"
          ? `<circle cx="${x}" cy="${cy}" r="3.6" fill="${c}"${p.source === "paired" ? "" : ' fill-opacity=".35"'}>${title}</circle>`
          : `<rect x="${(+x - 3.4).toFixed(1)}" y="${cy - 3.4}" width="6.8" height="6.8" fill="${p.source === "paired" ? c : "none"}" stroke="${c}">${title}</rect>`,
      );
      note.push(
        p.tier[0].toUpperCase() +
          " " +
          fmtTimes(p.ratio, row.metric)
            .replace(/ (faster|lower)$/, "↓")
            .replace(/ (slower|higher)$/, "↑") +
          " " +
          p.peer,
      );
    });
    lines.push(
      `<text x="${right + 8}" y="${y + 12}" font-size="10.5" class="f">${esc(note.join(" · "))}</text>`,
    );
    y += rowH;
  }
  const h = y + 30;
  body += ticks
    .map(
      (t) =>
        `<line x1="${s(t).toFixed(1)}" x2="${s(t).toFixed(1)}" y1="${top - 6}" y2="${y}" stroke="${t === 1 ? "var(--fg)" : "var(--line)"}" stroke-width="${t === 1 ? 1 : 0.6}"/><text x="${s(t).toFixed(1)}" y="${top - 12}" font-size="11" text-anchor="middle" class="m">${t === 1 ? "1× parity" : t < 1 ? fmtNumber(1 / t, 0) + "× faster" : fmtNumber(t, 1) + "× slower"}</text>`,
    )
    .join("");
  body += `<text x="${left}" y="${h - 8}" font-size="11" class="f">← Axylo faster (log scale)</text><text x="${right}" y="${h - 8}" font-size="11" class="f" text-anchor="end">peer faster →</text>`;
  return `${svgOpen(`viewBox="0 0 ${width} ${h}" width="${width}"`, "Axylo versus best eligible peer, all workloads (Raw and Polished)")}${body}${lines.join("")}</svg>`;
}

// bars: [{label, segments:[{value, color, name}], tail?}] — horizontal stacked bars on a shared axis.
export function stackedBars(bars, { width = 560, max, label = "Stacked CPU phase medians" } = {}) {
  const left = 120,
    right = width - 90,
    h = 16;
  const total = (b) =>
    b.segments.reduce((a, s) => a + (Number.isFinite(s.value) ? Math.max(0, s.value) : 0), 0);
  const top = max ?? Math.max(1e-9, ...bars.map(total));
  const sx = (v) => (v / top) * (right - left);
  let y = 4;
  const out = [];
  for (const b of bars) {
    out.push(`<text x="0" y="${y + 12}" font-size="11.5">${esc(b.label)}</text>`);
    let x = left;
    if (!b.segments.length)
      out.push(
        `<text x="${left}" y="${y + 12}" font-size="11" class="f">${esc(b.tail ?? "")}</text>`,
      );
    for (const s of b.segments) {
      if (!Number.isFinite(s.value) || s.value <= 0) continue;
      const w = sx(s.value);
      out.push(
        `<rect x="${x.toFixed(1)}" y="${y + 2}" width="${Math.max(0.5, w).toFixed(1)}" height="${h - 4}" fill="${s.color}"><title>${esc(s.name + ": " + s.text)}</title></rect>`,
      );
      x += w;
    }
    if (b.segments.length)
      out.push(
        `<text x="${(x + 6).toFixed(1)}" y="${y + 12}" font-size="11" class="m">${esc(b.tail ?? "")}</text>`,
      );
    y += h + 4;
  }
  return `${svgOpen(`viewBox="0 0 ${width} ${y + 2}" width="${width}"`, label)}${out.join("")}</svg>`;
}

// Cap usage bar: value against cap, with the cap drawn as a rule.
export function capBar(value, cap, { width = 260, label = "Bundle cap usage" } = {}) {
  if (!Number.isFinite(value) || value < 0)
    return `${svgOpen(`width="${width}" height="14" viewBox="0 0 ${width} 14"`, label + ": no byte count")}<rect x="2" y="3" width="${width - 4}" height="8" fill="var(--soft)"/></svg>`;
  if (!Number.isFinite(cap) || cap <= 0) cap = null;
  const scaleMax = Math.max(value, cap ?? 0) * 1.08 || 1;
  const w = width - 4;
  const vx = (value / scaleMax) * w;
  const color =
    cap && value > cap ? "var(--bad)" : cap && value > cap * 0.98 ? "var(--amber)" : "var(--win)";
  const capLine = cap
    ? `<line x1="${((cap / scaleMax) * w + 2).toFixed(1)}" x2="${((cap / scaleMax) * w + 2).toFixed(1)}" y1="0" y2="14" stroke="var(--fg)" stroke-width="1.2"/>`
    : "";
  return `${svgOpen(`width="${width}" height="14" viewBox="0 0 ${width} 14"`, label)}<rect x="2" y="3" width="${w}" height="8" fill="var(--soft)"/><rect x="2" y="3" width="${vx.toFixed(1)}" height="8" fill="${color}"/>${capLine}</svg>`;
}

// Simple grouped horizontal bars for comparing arms on one metric (handles negatives around 0).
export function armBars(items, { width = 420, metric, label } = {}) {
  const vals = items.map((i) => i.value).filter(Number.isFinite);
  const lo = Math.min(0, ...vals),
    hi = Math.max(0, ...vals, 1e-9);
  const left = 110,
    right = width - 92;
  const sx = (v) => left + ((v - lo) / (hi - lo || 1)) * (right - left);
  let y = 2;
  const out = [
    `<line x1="${sx(0).toFixed(1)}" x2="${sx(0).toFixed(1)}" y1="0" y2="${items.length * 18 + 2}" stroke="var(--line)"/>`,
  ];
  for (const it of items) {
    out.push(`<text x="0" y="${y + 11}" font-size="11.5">${esc(it.label)}</text>`);
    if (Number.isFinite(it.value)) {
      const a = sx(Math.min(0, it.value)),
        b = sx(Math.max(0, it.value));
      out.push(
        `<rect x="${a.toFixed(1)}" y="${y + 2}" width="${Math.max(0.8, b - a).toFixed(1)}" height="11" fill="${it.arm === "axylo" ? "var(--s1)" : "var(--faint)"}"/>`,
      );
      out.push(
        `<text x="${(right + 6).toFixed(1)}" y="${y + 11}" font-size="11" class="m">${esc(fmtValue(it.value, metric))}</text>`,
      );
    } else
      out.push(
        `<text x="${left}" y="${y + 11}" font-size="11" class="f">${esc(it.note ?? "—")}</text>`,
      );
    y += 18;
  }
  return `${svgOpen(`viewBox="0 0 ${width} ${y}" width="${width}"`, label ?? (metric ? metric + " by arm" : "Arm comparison"))}${out.join("")}</svg>`;
}
