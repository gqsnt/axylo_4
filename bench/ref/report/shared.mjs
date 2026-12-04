// Formatting, escaping, units and the single ratio direction used by every report section.
// Ratio direction is always Axylo / Peer: below 1 means Axylo costs less.

export const RATIO_DIRECTION = "Axylo / Peer";

export const ARMS = {
  axylo: { label: "Axylo", glyph: "●", color: "#34d399" },
  uplot: { label: "uPlot", glyph: "▲", color: "#60a5fa" },
  chartjs: { label: "Chart.js", glyph: "■", color: "#c084fc" },
  echarts: { label: "ECharts", glyph: "◆", color: "#fbbf24" },
  null: { label: "Null control", glyph: "○", color: "#9aa7b6" },
};
export const PEERS = ["uplot", "chartjs", "echarts"];

export const LENSES = [
  { id: "default", label: "Default", kind: "4-way" },
  { id: "match-uplot", label: "Match uPlot", kind: "1v1", peer: "uplot" },
  { id: "match-chartjs", label: "Match Chart.js", kind: "1v1", peer: "chartjs" },
  { id: "match-echarts", label: "Match ECharts", kind: "1v1", peer: "echarts" },
  { id: "crafted", label: "Crafted UI/UX", kind: "4-way" },
];

export const GROUPS = [
  { id: "core-cartesian", label: "Core Cartesian", short: "Core" },
  { id: "polar", label: "Polar & Part-to-Whole", short: "Polar" },
  { id: "specialty", label: "Specialty", short: "Specialty" },
  { id: "dashboards", label: "Dashboards", short: "Dashboards" },
  { id: "interactive", label: "Interactive", short: "Interactive" },
  { id: "memory", label: "Memory & Leak", short: "Memory" },
];

export const METRICS = [
  { id: "mainThreadCpuMs", label: "Main CPU" },
  { id: "offMainCpuMs", label: "Off-Main GPU" },
  { id: "totalCpuMs", label: "Total CPU" },
  { id: "firstDataCpuMs", label: "First-Data CPU" },
  { id: "wallSettledMs", label: "Wall Settled" },
];

export const PHASES = [
  { id: "jsMs", label: "JS", color: "#60a5fa" },
  { id: "styleLayoutMs", label: "Style/Layout", color: "#c084fc" },
  { id: "paintCompositeMs", label: "Paint/Composite", color: "#34d399" },
  { id: "otherMainMs", label: "Other Main", color: "#64748b" },
];

export const HARD_WORKLOADS = [
  "zoom-1x100k",
  "stream-w600",
  "hover-3x120-multi",
  "hover-1x100k",
  "line-1x1m",
  "resize-12x-mixed",
  "scatter-1x10k",
  "bubble-1x1k",
];

const ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => ESCAPES[c]);

const finite = (v) => typeof v === "number" && Number.isFinite(v);
const sig = (v) => {
  const a = Math.abs(v);
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : a >= 1 ? v.toFixed(2) : v.toFixed(3);
};

export function fmtMs(v) {
  if (!finite(v)) return "—";
  return Math.abs(v) >= 1000 ? sig(v / 1000) + " s" : sig(v) + " ms";
}

// Signed deltas keep their sign so a negative PSS delta reads as measured, not as a bug.
export function fmtBytes(v, { signed = false } = {}) {
  if (!finite(v)) return "—";
  const sign = v < 0 ? "−" : signed && v > 0 ? "+" : "";
  const a = Math.abs(v);
  if (a === 0) return "0 B";
  if (a < 1024) return sign + a.toFixed(0) + " B";
  if (a < 1024 * 1024) return sign + sig(a / 1024) + " KiB";
  return sign + sig(a / 1024 / 1024) + " MiB";
}

export function fmtValue(v, unit) {
  if (!finite(v)) return "—";
  if (unit === "ms") return fmtMs(v);
  if (unit === "bytes") return fmtBytes(v);
  if (unit === "bytes/cycle") return fmtBytes(v, { signed: true }) + "/cyc";
  if (unit === "%") return sig(v) + "%";
  return (Number.isInteger(v) ? String(v) : sig(v)) + (unit && unit !== "ratio" ? " " + unit : "");
}

export const fmtRatio = (r) => (finite(r) && r > 0 ? sig(r) + "×" : "—");

// Within 2% either way is called parity; the exact ratio always travels with the label.
export function outcome(r) {
  if (!finite(r) || r <= 0) return "none";
  if (r < 0.98) return "win";
  if (r > 1.02) return "loss";
  return "parity";
}

export function ratioLabel(r) {
  const o = outcome(r);
  if (o === "none") return "—";
  if (o === "parity") return "parity";
  const x = o === "win" ? 1 / r : r;
  return (x >= 10 ? x.toFixed(0) : x.toFixed(1)) + "× " + (o === "win" ? "faster" : "slower");
}

export const ratioTitle = (r, peer) =>
  RATIO_DIRECTION +
  " = " +
  (finite(r) ? r.toFixed(3) : "n/a") +
  (peer ? " vs " + ARMS[peer].label : "");

export function geomean(values) {
  const ok = values.filter((v) => finite(v) && v > 0);
  if (!ok.length) return null;
  return Math.exp(ok.reduce((s, v) => s + Math.log(v), 0) / ok.length);
}

// Arm marks pair a colour with a shape so identity survives greyscale printing.
export function mark(arm, x, y, r = 5, { hollow = false, opacity = 1 } = {}) {
  const c = ARMS[arm].color;
  const paint = hollow
    ? `fill="var(--panel)" stroke="${c}" stroke-width="1.6"`
    : `fill="${c}" stroke="var(--panel)" stroke-width="1"`;
  const o = opacity === 1 ? "" : ` opacity="${opacity}"`;
  const f = (n) => n.toFixed(1);
  if (arm === "uplot")
    return `<path class="mk mk-${arm}" d="M${f(x)} ${f(y - r)}L${f(x + r)} ${f(y + r * 0.8)}H${f(x - r)}Z" ${paint}${o}/>`;
  if (arm === "chartjs")
    return `<rect class="mk mk-${arm}" x="${f(x - r * 0.85)}" y="${f(y - r * 0.85)}" width="${f(r * 1.7)}" height="${f(r * 1.7)}" ${paint}${o}/>`;
  if (arm === "echarts")
    return `<path class="mk mk-${arm}" d="M${f(x)} ${f(y - r * 1.15)}L${f(x + r * 1.15)} ${f(y)}L${f(x)} ${f(y + r * 1.15)}L${f(x - r * 1.15)} ${f(y)}Z" ${paint}${o}/>`;
  return `<circle class="mk mk-${arm}" cx="${f(x)}" cy="${f(y)}" r="${f(r)}" ${paint}${o}/>`;
}

export const armTag = (arm) =>
  `<span class="arm arm-${arm}"><i style="color:${ARMS[arm].color}">${ARMS[arm].glyph}</i> ${esc(ARMS[arm].label)}</span>`;
