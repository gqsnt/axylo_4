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
  resolveKeyMap,
  type BasicOptions,
} from "./basic-core.js";
import { clampIndex, inRange, numberText, plotFor, reuseLayer, round } from "./basic-cartesian.js";
import { fitLeft, fitTick, type Plot } from "./cartesian-core.js";
import { adoptCursors, beginCursor } from "./cursor.js";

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
// Light then dark ramp per scheme, sequential first. The ramp's quiet end sits near its scheme's background and
// its loud end far from it: a light-scheme ramp on a dark page would make the lowest cells (or a diverging
// neutral) the brightest, glaring and inverting what reads as "more".
const PALETTES = [
  [
    [
      [247, 251, 255],
      [107, 174, 214],
      [8, 48, 107],
    ],
    [
      [28, 38, 56],
      [35, 105, 170],
      [160, 205, 245],
    ],
  ],
  [
    [
      [33, 102, 172],
      [247, 247, 247],
      [178, 24, 43],
    ],
    [
      [94, 160, 230],
      [40, 42, 48],
      [240, 110, 110],
    ],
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

function paint(bucket: number, stops: readonly (readonly number[])[]): string {
  // End buckets take the end stops exactly; piecewise about the neutral bucket so it samples the middle stop.
  const half = BUCKETS >> 1,
    t =
      (bucket <= half
        ? (0.5 * bucket) / half
        : 0.5 + (0.5 * (bucket - half)) / (BUCKETS - 1 - half)) *
      (stops.length - 1),
    k = Math.min(stops.length - 2, Math.floor(t)),
    f = t - k,
    a = stops[k]!,
    b = stops[k + 1]!;
  let out = "#";
  for (let i = 0; i < 3; i++)
    out += Math.round(a[i]! + (b[i]! - a[i]!) * f)
      .toString(16)
      .padStart(2, "0");
  return out;
}

function valueInk(fill: string): string {
  // At this crossover, both black and white reach WCAG AA for normal text. A default fill is light-dark(), so
  // each scheme's ink follows its own fill.
  const inks = fill
    .match(/#\w{6}/g)!
    .map((hex) => (luminance(hex.slice(1)) >= 0.179 ? "#000" : "#fff"));
  return inks[1] && inks[1] !== inks[0] ? `light-dark(${inks[0]},${inks[1]})` : inks[0]!;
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

export const heatmapDriver: TableDriver<HeatmapOptions, HeatmapState, HeatmapCell> = {
  cssTheme: true,
  adoptSvg(svg, state, seeds) {
    const group = svg.firstElementChild;
    if (group?.getAttribute("class") === "axylo-heatmap") {
      adoptCursors(group, seeds);
      state.group = group as SVGGElement;
    }
  },
  kind: "heatmap",
  defaultLookupMode: "nearest",
  prepare(options, sink) {
    const { values } = options,
      fin = Number.isFinite,
      cols = options.xLabels?.length ?? options.cols ?? 0,
      rows =
        options.yLabels?.length ?? options.rows ?? (cols ? Math.ceil(values.length / cols) : 0);
    if (
      !(Number.isInteger(cols) && Number.isInteger(rows) && cols > 0 && rows > 0) ||
      cols * rows !== values.length
    ) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "values" },
        __DEV__
          ? `The values column has ${values.length} entries; the grid needs ${cols} × ${rows}.`
          : "",
      );
      return { ok: false };
    }
    let low = Infinity,
      high = -Infinity,
      invalid = 0,
      first = -1;
    for (let i = 0; i < values.length; i++) {
      const v = values[i]!;
      if (Number.isNaN(v)) continue;
      if (!fin(v)) {
        if (!invalid++) first = i;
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
    let accepted = false;
    if (d && fin(d[0]) && fin(d[1]) && d[0] < d[1] && (!diverging || (mid > d[0] && mid < d[1]))) {
      if (low <= high && (high < d[0] || low > d[1])) colorBad = true;
      [low, high] = d;
      accepted = true;
    } else if (d) colorBad = true;
    if (!accepted && diverging && low <= high) {
      const half = Math.max(Math.abs(low - mid), Math.abs(high - mid));
      low = mid - half;
      high = mid + half;
    }
    const [light, dark] = PALETTES[diverging ? 1 : 0];
    let stops: readonly (readonly number[])[] | null = null;
    if (color.stops !== undefined) {
      const parsed = color.stops.map((c) =>
        /^#[0-9a-f]{6}$/i.test(c) ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : null,
      );
      if (parsed.length >= 2 && parsed.every(Boolean)) stops = parsed as number[][];
      else colorBad = true;
    }
    // Author stops are taken as given in every scheme; the defaults follow the chart's used colour scheme.
    const palette: string[] = [];
    for (let b = 0; b < BUCKETS; b++)
      palette.push(stops ? paint(b, stops) : `light-dark(${paint(b, light)},${paint(b, dark)})`);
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
    return options.strict && (invalid || colorBad)
      ? { ok: false }
      : {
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
            group: null,
          },
        };
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env, s.sink));
    if (!plot) return;
    const rowLabels = s.options.yLabels;
    if (rowLabels) {
      let chars = 0;
      for (const label of rowLabels) chars = Math.max(chars, label.length);
      fitLeft(plot, env.width, chars);
    }
    // One prepared state keeps its layer across resizes so the cursor can retain nodes; a new state starts from
    // a cleared layer, so nothing the cursor did not write survives into it.
    const group = (s.group =
        s.group?.parentNode === svg ? s.group : reuseLayer(svg, s.group, "axylo-heatmap")),
      out = beginCursor(group),
      { cols, rows, low, high } = s,
      w = plot.width / cols,
      h = plot.height / rows,
      mid = s.diverging ? s.mid : undefined,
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
      dense = values.length > 500,
      paths = new Array<string>(BUCKETS).fill(""),
      // Reuse serialized column edges across adjacent runs and rows.
      edges: string[] = [];
    let crossed = "",
      batched = 0,
      nextY = round(plot.top);
    for (let r = 0, i = 0; r < rows; r++) {
      const y0 = nextY,
        y1 = (nextY = round(plot.top + (r + 1) * h)),
        ch = round(y1 - y0);
      for (let c = 0; c < cols; c++, i++) {
        const v = values[i]!;
        if (Number.isNaN(v)) continue;
        const valid = fin(v);
        if (!dense || !valid) {
          const x = edge(c),
            width = round(edge(c + 1) - x);
          if (valid)
            out.write("rect", {
              class: "axylo-cell",
              x,
              y: y0,
              width,
              height: ch,
              fill: s.palette[heatmapBucket(v, low, high, mid)]!,
            });
          else crossed += `M${x},${y0}l${width},${ch}m0,${-ch}l${-width},${ch}`;
          continue;
        }
        const bucket = heatmapBucket(v, low, high, mid);
        // A same-colour run along the row is one subpath; missing, invalid or differently coloured cells end it.
        let e = c + 1;
        while (
          e < cols &&
          fin(values[i + 1]!) &&
          heatmapBucket(values[i + 1]!, low, high, mid) === bucket
        )
          (e++, i++);
        const x = (edges[c] ??= String(edge(c)));
        paths[bucket] += `M${x},${y0}H${(edges[e] ??= String(edge(e)))}V${y1}H${x}Z`;
        batched += e - c;
        c = e - 1;
      }
    }
    // Run merging shortens the path text, but the layer still paints every cell; the dense hint follows the
    // painted cell count (~16 path characters per unmerged cell put 4,096 cells at the old 65,536 mark).
    let heavy = crossed.length >= 65_536 || batched >= 4_096;
    for (let b = 0; b < BUCKETS; b++) {
      const d = paths[b]!;
      if (!d) continue;
      heavy ||= d.length >= 65_536;
      out.write("path", { class: "axylo-cell", d, fill: s.palette[b]! });
    }
    if (crossed)
      out.write("path", {
        class: "axylo-cell-invalid",
        d: crossed,
        stroke: "currentColor",
        fill: "none",
      });
    if (rowLabels) {
      const labels = beginCursor(
        out.write("g", {
          class: "axylo-axis",
          "text-anchor": "end",
          "dominant-baseline": "central",
        }),
      );
      for (let r = 0, step = Math.max(1, Math.ceil(16 / h)); r < rowLabels.length; r += step)
        labels.write(
          "text",
          {
            x: plot.left - 6,
            y: round(plot.top + (r + 0.5) * h),
          },
          fitTick(rowLabels[r]!, plot.left - 12),
        );
      labels.finish();
    }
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
            fill: inks[heatmapBucket(v, low, high, mid)]!,
            "font-size": 12,
            x: round(plot.left + (col + 0.5) * w),
            y: round(plot.top + (row + 0.5) * h),
            "text-anchor": "middle",
            "dominant-baseline": "central",
          },
          label,
        );
      }
    }
    out.finish();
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
    if (index < 0) return navigateIndex(count, index, key);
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
      find = (t: string, ls: readonly string[] | undefined, owner: object): number =>
        ls ? (resolveKeyMap(owner, ls.length, (i) => ls[i]).get(t) ?? -1) : -1,
      at = (t: string, ls: readonly string[] | undefined, owner: object, lim: number): number => {
        const i = find(t, ls, owner);
        return i >= 0 ? i : /^\d+$/.test(t) && +t < lim ? +t : -1;
      },
      k = key.indexOf(":");
    if (k >= 0) {
      const r = at(key.slice(0, k), yl, s, s.rows),
        c = at(key.slice(k + 1), xl, s.palette, s.cols);
      if (r >= 0 && c >= 0) return r * s.cols + c;
    }
    const c = find(key, xl, s.palette),
      r = find(key, yl, s);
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
