import type {
  AnyFeature,
  CapabilitiesOf,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { setAttr, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import {
  navigateIndex,
  luminance,
  noHit,
  pageOf,
  plotOf,
  report,
  indexKeys,
  type BasicOptions,
} from "./basic-core.js";
import { clampIndex, inRange, numberText, plotFor, round } from "./basic-cartesian.js";
import { fitLeft, fitTick, type Plot } from "./cartesian-core.js";
import { cursorSlots, beginCursor, gridLayer } from "./cursor.js";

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
  readonly bins: Uint8Array;
  readonly finiteCells: number;
  /** Palette membership changes since the last paint, including accepted updates coalesced into one frame. */
  changed: number;
  geometry?: string;
  paths: string[];
}

// Bounded palette: dense grids batch one path per bucket, so the bucket count bounds the node count.
const BUCKETS = 24;
// Light then dark ramp per scheme, sequential first. The ramp's quiet end sits near its scheme's background and
// its loud end far from it: a light-scheme ramp on a dark page would make the lowest cells (or a diverging
// neutral) the brightest, glaring and inverting what reads as "more".
const PALETTES = [
  [
    ["#f7fbff", "#6baed6", "#08306b"],
    ["#1c2638", "#2369aa", "#a0cdf5"],
  ],
  [
    ["#2166ac", "#f7f7f7", "#b2182b"],
    ["#5ea0e6", "#282a30", "#f0af6e"],
  ],
] as const;

/** Bucket of a finite value in [0, BUCKETS). */
export function heatmapBucket(value: number, low: number, high: number, mid?: number): number {
  if (!(high > low)) return BUCKETS >> 1;
  // Diverging scales pin the neutral colour to mid even when the domain is asymmetric about it.
  const t =
    mid === undefined || !(mid > low && mid < high)
      ? (value - low) / (high - low)
      : value < mid
        ? (0.5 * (value - low)) / (mid - low)
        : 0.5 + (0.5 * (value - mid)) / (high - mid);
  return Math.max(0, Math.min(BUCKETS - 1, Math.floor(t * BUCKETS)));
}

function paint(bucket: number, stops: readonly string[]): string {
  // End buckets take the end stops exactly; piecewise about the neutral bucket so it samples the middle stop.
  const half = BUCKETS >> 1,
    t =
      (bucket <= half
        ? (0.5 * bucket) / half
        : 0.5 + (0.5 * (bucket - half)) / (BUCKETS - 1 - half)) *
      (stops.length - 1),
    k = Math.min(stops.length - 2, Math.floor(t)),
    f = t - k,
    a = parseInt(stops[k]!.slice(1), 16),
    b = parseInt(stops[k + 1]!.slice(1), 16);
  let rgb = 0;
  for (let shift = 16; shift >= 0; shift -= 8) {
    const from = (a >> shift) & 255,
      to = (b >> shift) & 255;
    rgb = (rgb << 8) | Math.round(from + (to - from) * f);
  }
  return "#" + rgb.toString(16).padStart(6, "0");
}

const schemePaint = (light: string, dark: string) => `light-dark(${light},${dark})`;

function valueInk(fill: string): string {
  // At this crossover, both black and white reach WCAG AA for normal text. A default fill is light-dark(), so
  // each scheme's ink follows its own fill.
  const [light, dark] = fill
    .match(/#\w{6}/g)!
    .map((hex) => (luminance(hex.slice(1)) >= 0.179 ? "#000" : "#fff"));
  return dark && dark !== light ? schemePaint(light!, dark) : light!;
}

const cellOf = (s: HeatmapState, index: number): HeatmapCell => {
  const row = (index / s.cols) | 0,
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

const GRID = "axylo-heatmap";
const longest = (names: readonly string[]): number =>
  names.reduce((chars, label) => Math.max(chars, ("" + label).length), 0);

export const heatmapDriver: TableDriver<HeatmapOptions, HeatmapState, HeatmapCell> = {
  cssTheme: true,
  adoptSvg: { slots: cursorSlots, layer: GRID },
  kind: "heatmap",
  defaultLookupMode: "nearest",
  prepare(options, sink, previous) {
    const { values } = options,
      fin = Number.isFinite,
      cols = options.xLabels?.length ?? options.cols ?? 0,
      rows =
        options.yLabels?.length ?? options.rows ?? (cols ? Math.ceil(values.length / cols) : 0);
    if (
      // A remainder is NaN for an infinite count, so `% 1` rejects it along with fractions.
      !(cols > 0 && rows > 0) ||
      cols % 1 ||
      rows % 1 ||
      cols * rows !== values.length
    ) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "values" },
        // An empty grid has matching counts (0 entries, 0 × 0), so the count message alone would not say what is wrong.
        __DEV__
          ? cols > 0 && rows > 0 && !(cols % 1) && !(rows % 1)
            ? `The values column has ${values.length} entries; the grid needs ${cols} × ${rows}.`
            : `The grid needs at least one whole column and row; it has ${cols} × ${rows}.`
          : "",
      );
      return { ok: false };
    }
    let low = Infinity,
      high = -Infinity,
      invalid = 0,
      first = -1,
      finiteCells = values.length;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (!fin(v)) {
        finiteCells--;
        if (!Number.isNaN(v) && !invalid++) first = i;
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
    const color = options.color ?? {},
      diverging = color.scheme === "diverging";
    let colorBad = false,
      mid = color.mid ?? 0;
    if (!fin(mid)) ((colorBad = true), (mid = 0));
    const d = color.domain;
    if (d && fin(d[0]) && fin(d[1]) && d[0] < d[1] && (!diverging || (mid > d[0] && mid < d[1]))) {
      if (low <= high && (high < d[0] || low > d[1])) colorBad = true;
      [low, high] = d;
    } else {
      if (d) colorBad = true;
      if (diverging && low <= high) {
        const half = Math.max(Math.abs(low - mid), Math.abs(high - mid));
        low = mid - half;
        high = mid + half;
      }
    }
    const [light, dark] = PALETTES[diverging ? 1 : 0];
    let stops = color.stops;
    if (
      stops !== undefined &&
      (stops.length < 2 || !stops.every((c) => /^#[0-9a-f]{6}$/i.test(c)))
    ) {
      stops = undefined;
      colorBad = true;
    }
    // Author stops are taken as given in every scheme; the defaults follow the chart's used colour scheme.
    const palette: string[] = [];
    for (let b = 0; b < BUCKETS; b++) {
      const fill = paint(b, stops ?? light);
      palette.push(stops ? fill : schemePaint(fill, paint(b, dark)));
    }
    if (colorBad)
      report(
        sink,
        { code: "AX184", severity: "warning", field: "color" },
        __DEV__ ? "The heatmap color option cannot be used." : "",
      );
    if (values.length > 50_000)
      report(
        sink,
        { code: "AX186", severity: "hint", count: values.length },
        __DEV__ ? "More than 50,000 cells: building may be slow; consider aggregating." : "",
      );
    if (options.strict && (invalid || colorBad)) return { ok: false };
    const bins = new Uint8Array(values.length),
      prior = previous?.bins.length === bins.length ? previous : undefined;
    // The compact paint index keeps resize independent of the borrowed magnitude column.
    let changed = prior?.changed ?? -1;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      const id = (bins[i] = fin(v)
        ? (1 + heatmapBucket(v, low, high, diverging ? mid : undefined)) | 0
        : Number.isNaN(v)
          ? 0
          : BUCKETS + 1);
      if (prior && prior.bins[i] !== id) changed |= (1 << prior.bins[i]!) | (1 << id);
    }
    return {
      ok: true,
      dirty: 31,
      state: {
        options,
        sink,
        cols,
        rows,
        low,
        high,
        mid,
        diverging,
        palette,
        plot: null,
        finiteCells,
        bins,
        changed,
        paths: prior?.paths.slice() ?? [],
        geometry: prior?.geometry,
      },
    };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const rowLabels = s.options.yLabels;
    if (rowLabels) fitLeft(plot, env.width, longest(rowLabels));
    const group = gridLayer(svg, GRID),
      out = beginCursor(group),
      { cols, rows, bins, paths } = s,
      w = plot.width / cols,
      h = plot.height / rows,
      fin = Number.isFinite,
      // Shared rounded edges: neighbours meet on the same coordinate, so no hairline seam opens between them.
      edge = (c: number) => round(plot.left + c * w);
    if (w < 1 || h < 1)
      report(
        s.sink,
        { code: "AX185", severity: "hint" },
        __DEV__ ? "Heatmap cells are smaller than 1 CSS px and merge on screen." : "",
      );
    const values = s.options.values,
      dense = bins.length > 500,
      invalid = BUCKETS + 1,
      geometry = [cols, plot.left, plot.top, w, h].join(),
      changed = dense && geometry === s.geometry ? s.changed : -1,
      edges: string[] = [],
      // Share row and column text across runs and assemble each rebuilt colour path with one join.
      parts: string[][] = [];
    const xEdge = (c: number) => (edges[c] ??= String(edge(c)));
    // A failed paint must rebuild any partially written paths on its next attempt.
    s.geometry = undefined;
    for (let id = 1; id <= invalid; id++) if (changed & (1 << id)) parts[id] = [];
    if (changed)
      for (let r = 0, i = 0; r < rows; r++) {
        const y0 = round(plot.top + r * h),
          y1 = round(plot.top + (r + 1) * h),
          ch = round(y1 - y0),
          upper = `,${y0}H`,
          lower = `V${y1}H`;
        for (let c = 0; c < cols; c++, i++) {
          const id = bins[i]!;
          if (!(changed & (1 << id)) || (!id && (dense || !fin(values[i]!)))) continue;
          if (!dense || id === invalid) {
            const x = edge(c),
              width = round(edge(c + 1) - x);
            if (id === invalid)
              parts[id]!.push(`M${x},${y0}l${width},${ch}m0,${-ch}l${-width},${ch}`);
            else
              out.write("rect", {
                class: "axylo-cell",
                x,
                y: y0,
                width,
                height: ch,
                fill: s.palette[id - 1]!,
              });
            continue;
          }
          let e = c + 1;
          while (e < cols && bins[i + 1] === id) (e++, i++);
          const x = xEdge(c);
          parts[id]!.push("M", x, upper, xEdge(e), lower, x, "Z");
          c = e - 1;
        }
      }
    let heavy = s.finiteCells >= 4_096;
    for (let id = 1; id <= invalid; id++) {
      const d = parts[id] ? (paths[id] = parts[id]!.join("")) : paths[id];
      if (!d) continue;
      heavy ||= d.length >= 65_536;
      if (id === invalid)
        out.write("path", { class: "axylo-cell-invalid", d, stroke: "currentColor", fill: "none" });
      else out.write("path", { class: "axylo-cell", d, fill: s.palette[id - 1]! });
    }
    // Row names sit left of the grid; column names centre under it in the bottom margin, thinned to every
    // step-th column so that up to 8 glyphs (7 px each) fit, and clipped to the room the kept ones span.
    [rowLabels, s.options.xLabels].forEach((names, column) => {
      if (!names) return;
      // Ceil of a positive room over a finite cell size is at least 1, so the loop always advances.
      const step = Math.ceil(column ? (Math.min(longest(names), 8) * 7 + 6) / w : 16 / h),
        labels = beginCursor(
          out.write("g", {
            class: "axylo-axis",
            "text-anchor": column ? "middle" : "end",
            "dominant-baseline": "central",
          }),
        );
      for (let r = 0; r < names.length; r += step) {
        const at = column ? edge(r + 0.5) : round(plot.top + (r + 0.5) * h);
        labels.write(
          "text",
          { x: column ? at : plot.left - 6, y: column ? plot.top + plot.height + 12 : at },
          // A missing name falls back to the 1-based position, as the readout and the table name the cell.
          fitTick(names[r] ?? "" + (r + 1), column ? step * w - 6 : plot.left - 12),
        );
      }
      labels.finish();
    });
    if (s.options.showValues && w >= 28 && h >= 14) {
      const inks = s.palette.map(valueInk);
      for (let i = 0; i < values.length; i++) {
        const v = values[i]!;
        if (!fin(v)) continue;
        const row = (i / cols) | 0,
          col = i - row * cols,
          label = numberText(v);
        // 12 px digits need about 7 px each across and 14 px down, or they spill into the neighbouring cells.
        if (label.length * 7 + 4 > w) continue;
        out.write(
          "text",
          {
            class: "axylo-cell-value",
            fill: inks[bins[i]! - 1]!,
            "font-size": 12,
            x: edge(col + 0.5),
            y: round(plot.top + (row + 0.5) * h),
            "text-anchor": "middle",
            "dominant-baseline": "central",
          },
          label,
        );
      }
    }
    out.finish();
    s.geometry = geometry;
    s.changed = 0;
    setAttr(group, "data-axylo-dense", heavy ? "" : null);
  },
  summary: (s) =>
    `${s.options.label ?? "Heatmap"}: ${s.rows} rows by ${s.cols} columns, values from ${numberText(s.low)} to ${numberText(s.high)}.`,
  readPoint(s, index) {
    if (!inRange(index, s.options.values.length)) return null;
    const point = cellOf(s, index);
    return {
      index,
      point,
      text: `${point.rowLabel}, ${point.colLabel}: ${valueText(point.value)}`,
    };
  },
  navigate(s, index, key) {
    const count = s.options.values.length;
    // An update may leave the shell's cursor past fewer cells: restart from the clamped walk.
    if (!inRange(index, count)) return navigateIndex(count, index, key);
    const row = (index / s.cols) | 0,
      col = index - row * s.cols;
    if (key === "ArrowLeft") return col ? index - 1 : index;
    if (key === "ArrowRight") return col < s.cols - 1 ? index + 1 : index;
    if (key === "ArrowUp") return row ? index - s.cols : index;
    if (key === "ArrowDown") return row < s.rows - 1 ? index + s.cols : index;
    if (key === "Home") return row * s.cols;
    if (key === "End") return row * s.cols + s.cols - 1;
    return navigateIndex(count, index, key);
  },
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Row", "Column", "Value"], s.options.values.length, page, size, (i) => {
      const c = cellOf(s, i);
      return [c.rowLabel, c.colLabel, raw ? raw(c.value ?? NaN) : valueText(c.value)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    return {
      hit(x, y) {
        const col = Math.floor(((x - plot.left) / plot.width) * s.cols),
          row = Math.floor(((y - plot.top) / plot.height) * s.rows);
        return col >= 0 && col < s.cols && row >= 0 && row < s.rows
          ? { index: row * s.cols + col, distance: 0 }
          : null;
      },
    };
  },
  geometry: plotOf,
  focusCoords(s, i) {
    const p = s.plot;
    if (!p || !inRange(i, s.options.values.length)) return null;
    const width = p.width / s.cols,
      height = p.height / s.rows;
    return {
      x: p.left + (i % s.cols) * width,
      y: p.top + ((i / s.cols) | 0) * height,
      width,
      height,
    };
  },
  keyOf(s, i) {
    if (!inRange(i, s.options.values.length)) return null;
    const r = (i / s.cols) | 0,
      c = i % s.cols;
    return `${s.options.yLabels?.[r] ?? r}:${s.options.xLabels?.[c] ?? c}`;
  },
  resolveKey(s, key, si = 0) {
    if (typeof key !== "string") return -1;
    const { xLabels: xl, yLabels: yl } = s.options,
      // Lazy first-match maps, one per axis: rows + cols entries, never one per cell. The palette is rebuilt by
      // every prepare, so it can own the column map the way the state owns the row map.
      at = (t: string, ls: readonly string[] | undefined, owner: object, limit = 0): number => {
        const i = ls ? indexKeys(owner, ls, t) : -1;
        return i >= 0 ? i : +t < limit && /^\d+$/.test(t) ? +t : -1;
      },
      k = key.indexOf(":");
    if (k >= 0) {
      const r = at(key.slice(0, k), yl, s, s.rows),
        c = at(key.slice(k + 1), xl, s.palette, s.cols);
      if (r >= 0 && c >= 0) return r * s.cols + c;
    }
    const c = at(key, xl, s.palette),
      r = at(key, yl, s);
    return c >= 0 ? clampIndex(s.rows, si) * s.cols + c : r >= 0 ? r * s.cols : -1;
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
  extra?: Omit<
    MountOptions<HeatmapOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<HeatmapOptions, HeatmapCell>;
export function heatmap(
  element: HTMLElement,
  options: HeatmapOptions,
  extra?: Omit<MountOptions<HeatmapOptions, readonly HeatmapFeature[] | undefined>, "options">,
): ShellChart<HeatmapOptions, HeatmapCell> {
  return mount(element, heatmapDriver, { ...extra, options });
}
