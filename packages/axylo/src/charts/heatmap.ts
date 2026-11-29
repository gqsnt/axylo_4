import type {
  AnyFeature,
  CapabilitiesOf,
  ChartDriver,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import { clearSvg, navigateIndex, noHit, pageOf, report, svgChild, type BasicOptions } from "./basic-core.js";
import { numberText, plotFor } from "./basic-cartesian.js";
import type { Plot } from "./cartesian-core.js";

export interface HeatmapColor {
  /** `sequential` (default) runs low → high; `diverging` is centred on `mid`. */
  readonly scheme?: "sequential" | "diverging";
  readonly domain?: readonly [number, number];
  readonly mid?: number;
  /** Colour stops as `#rrggbb` strings, evenly spaced from the low end to the high end (at least 2; the
   * middle stop of a diverging scale sits on `mid`). Unusable stops report AX184 and use the default palette. */
  readonly stops?: readonly string[];
}
export interface HeatmapOptions extends BasicOptions {
  /** Row-major: the value of row r, column c is `values[r * cols + c]`. Borrowed, never copied. */
  readonly values: ArrayLike<number>;
  readonly xLabels?: readonly string[];
  readonly yLabels?: readonly string[];
  readonly cols?: number;
  readonly rows?: number;
  readonly color?: HeatmapColor;
  /** Draws each cell's value when the cell is large enough for the text. */
  readonly showValues?: boolean;
}
export interface HeatmapCell {
  readonly row: number;
  readonly col: number;
  readonly rowLabel: string;
  readonly colLabel: string;
  readonly value: number | null;
}
interface HeatmapState {
  readonly options: HeatmapOptions;
  readonly sink: DiagnosticSink;
  readonly cols: number;
  readonly rows: number;
  readonly low: number;
  readonly high: number;
  readonly mid: number;
  readonly diverging: boolean;
  readonly palette: readonly string[];
  plot: Plot | null;
  group: Element | null;
}

// Bounded palette: dense grids batch one path per bucket, so the bucket count bounds the node count.
const BUCKETS = 24;
const SEQUENTIAL: readonly (readonly [number, number, number])[] = [
  [247, 251, 255],
  [107, 174, 214],
  [8, 48, 107],
];
const DIVERGING: readonly (readonly [number, number, number])[] = [
  [33, 102, 172],
  [247, 247, 247],
  [178, 24, 43],
];

function prepare(
  options: HeatmapOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<HeatmapOptions, HeatmapState, HeatmapCell>["prepare"]> {
  const { values } = options;
  const cols = options.xLabels?.length ?? options.cols ?? 0;
  const rows = options.yLabels?.length ?? options.rows ?? (cols ? Math.ceil(values.length / cols) : 0);
  if (!(Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0) || cols * rows !== values.length) {
    report(
      sink,
      { code: "AX100", severity: "error", field: "values" },
      __DEV__ ? `The values column has ${values.length} entries; the grid needs ${cols} × ${rows}.` : "",
    );
    return { ok: false };
  }
  let low = Infinity,
    high = -Infinity,
    invalid = 0,
    first = -1;
  for (let i = 0; i < values.length; i++) {
    const v = values[i]!;
    if (Number.isNaN(v)) continue; // NaN in a typed column is missing, not invalid
    if (!Number.isFinite(v)) {
      if (!invalid) first = i;
      invalid++;
      continue;
    }
    if (v < low) low = v;
    if (v > high) high = v;
  }
  if (invalid)
    report(
      sink,
      { code: "AX183", severity: "warning", field: "values", index: first, count: invalid },
      __DEV__ ? "Heatmap values that are not finite are crossed out." : "",
    );
  const color = options.color ?? {};
  const diverging = color.scheme === "diverging";
  let colorBad = false;
  let mid = color.mid ?? 0;
  if (!Number.isFinite(mid)) {
    colorBad = true;
    mid = 0;
  }
  const domain = color.domain;
  let accepted = false;
  if (
    domain &&
    (Number.isFinite(domain[0]) && Number.isFinite(domain[1]) && domain[0] < domain[1]
      ? !diverging || (mid > domain[0] && mid < domain[1])
      : false)
  ) {
    // Finite data that lies wholly outside the given domain would paint as a single clamped colour.
    if (low <= high && (high < domain[0] || low > domain[1])) colorBad = true;
    low = domain[0];
    high = domain[1];
    accepted = true;
  } else if (domain) colorBad = true;
  // A rejected domain falls back to the data domain (symmetric about mid when diverging), never to a guess.
  if (!accepted && diverging && low <= high) {
    const half = Math.max(Math.abs(low - mid), Math.abs(high - mid));
    low = mid - half;
    high = mid + half;
  }
  let stops: readonly (readonly number[])[] = diverging ? DIVERGING : SEQUENTIAL;
  if (color.stops !== undefined) {
    const parsed = color.stops.map((c) => (/^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null));
    if (parsed.length >= 2 && parsed.every((c) => c !== null)) stops = parsed as number[][];
    else colorBad = true;
  }
  const palette: string[] = [];
  for (let b = 0; b < BUCKETS; b++) palette.push(paint(b, stops));
  if (colorBad)
    report(sink, { code: "AX184", severity: "warning", field: "color" }, __DEV__ ? "The heatmap color option cannot be used." : "");
  if (values.length > 50_000)
    report(
      sink,
      { code: "AX186", severity: "hint", count: values.length },
      __DEV__ ? "More than 50,000 cells: building may be slow; consider aggregating." : "",
    );
  if (options.strict && (invalid || colorBad)) return { ok: false };
  return { ok: true, dirty: 31, state: { options, sink, cols, rows, low, high, mid, diverging, palette, plot: null, group: null } };
}

/** Bucket of a finite value in [0, BUCKETS). */
export function heatmapBucket(value: number, low: number, high: number, mid?: number): number {
  if (!(high > low)) return BUCKETS >> 1;
  // Diverging scales pin the neutral colour to mid even when the domain is asymmetric about it.
  const t = Math.min(
    1,
    Math.max(
      0,
      mid === undefined || !(mid > low && mid < high)
        ? (value - low) / (high - low)
        : value < mid
          ? (0.5 * (value - low)) / (mid - low)
          : 0.5 + (0.5 * (value - mid)) / (high - mid),
    ),
  );
  return Math.min(BUCKETS - 1, Math.floor(t * BUCKETS));
}
function paint(bucket: number, stops: readonly (readonly number[])[]): string {
  // End buckets take the end stops exactly so caller endpoints render as given.
  // Piecewise about the neutral bucket so it samples exactly half the stop range (a provided middle stop).
  const half = BUCKETS >> 1;
  const t =
    (bucket <= half ? (0.5 * bucket) / half : 0.5 + (0.5 * (bucket - half)) / (BUCKETS - 1 - half)) * (stops.length - 1);
  const k = Math.min(stops.length - 2, Math.floor(t)),
    f = t - k;
  const a = stops[k]!,
    b = stops[k + 1]!;
  let out = "#";
  for (let i = 0; i < 3; i++) out += Math.round(a[i]! + (b[i]! - a[i]!) * f).toString(16).padStart(2, "0");
  return out;
}

const cellOf = (s: HeatmapState, index: number): HeatmapCell => {
  const row = Math.floor(index / s.cols),
    col = index - row * s.cols,
    v = s.options.values[index]!;
  return {
    row,
    col,
    rowLabel: s.options.yLabels?.[row] ?? String(row + 1),
    colLabel: s.options.xLabels?.[col] ?? String(col + 1),
    value: Number.isNaN(v) ? null : v,
  };
};
const valueText = (v: number | null): string =>
  v === null ? "No data" : Number.isFinite(v) ? numberText(v) : "Invalid value";

export const heatmapDriver: TableDriver<HeatmapOptions, HeatmapState, HeatmapCell> = {
  cssTheme: true,
  kind: "heatmap",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env));
    if (!plot) {
      report(s.sink, { code: "AX142", severity: "hint" }, __DEV__ ? "The plot is too small to draw." : "");
      return;
    }
    // Reuse one layer so a re-render replaces the cells instead of stacking them.
    // An accepted update starts with group null: adopt the previous layer so its stale cells are cleared, not stacked.
    if (s.group?.parentNode !== svg) {
      let prior: Element | null = null;
      for (const n of Array.from(svg.children)) if (n.getAttribute("class") === "axylo-heatmap") prior = n;
      s.group = prior ?? svgChild(svg, "g", { class: "axylo-heatmap" });
    }
    const group = s.group as SVGGElement;
    clearSvg(group);
    const w = plot.width / s.cols,
      h = plot.height / s.rows;
    if (w < 1 || h < 1)
      report(s.sink, { code: "AX185", severity: "hint" }, __DEV__ ? "Heatmap cells are smaller than 1 CSS px and merge on screen." : "");
    const values = s.options.values;
    const dense = values.length > 500;
    const paths: string[] = new Array<string>(BUCKETS).fill("");
    let crossed = "";
    const texts: number[] = [];
    const r = (v: number): number => Math.round(v * 100) / 100;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (Number.isNaN(v)) continue;
      const row = Math.floor(i / s.cols),
        col = i - row * s.cols;
      const x = r(plot.left + col * w),
        y = r(plot.top + row * h);
      if (!Number.isFinite(v)) {
        crossed += `M${x},${y}l${r(w)},${r(h)}m0,${-r(h)}l${-r(w)},${r(h)}`;
        continue;
      }
      const bucket = heatmapBucket(v, s.low, s.high, s.diverging ? s.mid : undefined);
      if (dense) paths[bucket] += `M${x},${y}h${r(w)}v${r(h)}h${-r(w)}Z`;
      else svgChild(group, "rect", { class: "axylo-cell", x, y, width: r(w), height: r(h), fill: s.palette[bucket]! });
      // Value text depends on cell size only; batching the fills must not drop labels that fit.
      if (s.options.showValues && w >= 28 && h >= 14) texts.push(i);
    }
    let heavy = false;
    for (let b = 0; b < BUCKETS; b++) {
      const d = paths[b]!;
      if (!d) continue;
      heavy ||= d.length >= 65_536;
      svgChild(group, "path", { class: "axylo-cell", d, fill: s.palette[b]! });
    }
    if (crossed) svgChild(group, "path", { class: "axylo-cell-invalid", d: crossed, stroke: "currentColor", fill: "none" });
    // Text is appended after every fill so batched paths cannot paint over it.
    for (const i of texts) {
      const row = Math.floor(i / s.cols),
        col = i - row * s.cols;
      svgChild(group, "text", {
        class: "axylo-cell-value",
        x: r(plot.left + col * w + w / 2),
        y: r(plot.top + row * h + h / 2),
        "text-anchor": "middle",
        "dominant-baseline": "central",
      }).textContent = numberText(values[i]!);
    }
    heavy ||= crossed.length >= 65_536;
    group.style.willChange = heavy ? "transform" : "";
  },
  summary: (s) =>
    `${s.options.label ?? "Heatmap"}: ${s.rows} rows by ${s.cols} columns, values from ${numberText(s.low)} to ${numberText(s.high)}.`,
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.options.values.length) return null;
    const point = cellOf(s, index);
    return { index, point, text: `${point.rowLabel}, ${point.colLabel}: ${valueText(point.value)}` };
  },
  navigate(s, index, key) {
    const count = s.options.values.length;
    if (index < 0) return navigateIndex(count, index, key);
    const row = Math.floor(index / s.cols),
      col = index - row * s.cols;
    switch (key) {
      case "ArrowLeft":
        return col > 0 ? index - 1 : index;
      case "ArrowRight":
        return col < s.cols - 1 ? index + 1 : index;
      case "ArrowUp":
        return row > 0 ? index - s.cols : index;
      case "ArrowDown":
        return row < s.rows - 1 ? index + s.cols : index;
      case "Home":
        return row * s.cols;
      case "End":
        return row * s.cols + s.cols - 1;
      default:
        return navigateIndex(count, index, key);
    }
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Row", "Column", "Value"], s.options.values.length, page, size, (i) => {
      const c = cellOf(s, i);
      return [c.rowLabel, c.colLabel, raw ? raw(c.value ?? NaN) : valueText(c.value)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    // O(1): the cell is computed from the coordinates, no index is built.
    return {
      hit(x, y) {
        const col = Math.floor(((x - plot.left) / plot.width) * s.cols),
          row = Math.floor(((y - plot.top) / plot.height) * s.rows);
        if (!(col >= 0 && col < s.cols && row >= 0 && row < s.rows)) return null;
        return { index: row * s.cols + col, distance: 0 };
      },
    };
  },
};

export type HeatmapHost = ShellHost<HeatmapOptions, HeatmapCell>;
type HeatmapFeature = AnyFeature<HeatmapHost>;

export function heatmap<const Features extends readonly HeatmapFeature[]>(
  element: HTMLElement,
  options: HeatmapOptions,
  extra: Omit<MountOptions<HeatmapOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<HeatmapOptions, HeatmapCell, CapabilitiesOf<Features>>;
export function heatmap<const Features extends readonly HeatmapFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: HeatmapOptions,
  extra?: Omit<MountOptions<HeatmapOptions, Features & FeatureIdCheck<NonNullable<Features>>>, "options">,
): ShellChart<HeatmapOptions, HeatmapCell>;
export function heatmap(
  element: HTMLElement,
  options: HeatmapOptions,
  extra?: Omit<MountOptions<HeatmapOptions, readonly HeatmapFeature[] | undefined>, "options">,
): ShellChart<HeatmapOptions, HeatmapCell> {
  return mount(element, heatmapDriver, { ...extra, options });
}
