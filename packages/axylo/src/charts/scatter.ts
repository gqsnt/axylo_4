import type {
  AnyFeature,
  CapabilitiesOf,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import type { NumberText } from "../shell/runtime.js";
import { mount } from "../shell/index.js";
import type { TableDriver } from "../shell/runtime.js";
import type { ChartDriver, DiagnosticSink } from "../shell/contracts.js";
import { color, nameOf, navigateIndex, noHit, pageOf, report, svgChild } from "./basic-core.js";
import {
  axes,
  numberText,
  plotFor,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, project, type Domain, type Plot } from "./cartesian-core.js";

export interface ScatterSeries {
  readonly name?: string;
  readonly x: ArrayLike<number>;
  readonly y: ArrayLike<number>;
  readonly color?: string;
  readonly radius?: number;
  readonly opacity?: number;
}
export interface ScatterOptions extends CartesianOptions {
  readonly series: readonly ScatterSeries[];
}
export interface ScatterPoint {
  readonly seriesIndex: number;
  readonly seriesName: string;
  readonly pointIndex: number;
  readonly x: number;
  readonly y: number;
}
interface Series extends ScatterSeries {
  readonly name: string;
  readonly color: string;
  readonly radius: number;
  readonly opacity: number;
}
interface ScatterState {
  readonly options: ScatterOptions;
  readonly sink: DiagnosticSink;
  readonly series: readonly Series[];
  readonly seriesAt: Uint32Array;
  readonly rowAt: Uint32Array;
  readonly order: Uint32Array;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  plot: Plot | null;
}

function prepare(
  options: ScatterOptions,
  sink: DiagnosticSink,
): ReturnType<ChartDriver<ScatterOptions, ScatterState, ScatterPoint>["prepare"]> {
  if (!validDomains(options, sink)) return { ok: false };
  let xmin = Infinity,
    xmax = -Infinity,
    ymin = Infinity,
    ymax = -Infinity;
  let total = 0,
    bad = 0,
    first = -1,
    field = "",
    invalidStyle = false;
  const series: Series[] = [];
  for (let s = 0; s < options.series.length; s++) {
    const entry = options.series[s]!;
    const { x, y, radius = 3, opacity = 1 } = entry;
    if (x.length !== y.length) {
      report(
        sink,
        { code: "AX100", severity: "error", field: `series[${s}]` },
        "The x and y columns must have the same length.",
      );
      return { ok: false };
    }
    if (
      !(
        radius > 0 &&
        Number.isFinite(radius) &&
        Number.isFinite(opacity) &&
        opacity >= 0 &&
        opacity <= 1
      )
    ) {
      invalidStyle = true;
      report(
        sink,
        { code: "AX150", severity: "warning", field: `series[${s}]` },
        "Use a finite positive radius and an opacity between zero and one.",
      );
    }
    series.push({
      ...entry,
      name: nameOf(entry.name, s),
      color: entry.color ?? color(s),
      radius: Number.isFinite(radius) && radius > 0 ? radius : 3,
      opacity: Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1,
    });
    for (let i = 0; i < x.length; i++) {
      const a = x[i]!,
        b = y[i]!;
      if (!(Number.isFinite(a) && Number.isFinite(b))) {
        if (!bad) {
          first = i;
          field = `series[${s}].${Number.isFinite(a) ? "y" : "x"}`;
        }
        bad++;
        continue;
      }
      xmin = Math.min(xmin, a);
      xmax = Math.max(xmax, a);
      ymin = Math.min(ymin, b);
      ymax = Math.max(ymax, b);
      total++;
    }
  }
  if (bad)
    report(
      sink,
      { code: "AX103", severity: "warning", field, index: first, count: bad },
      "Points with a non-finite coordinate are omitted.",
    );
  if (series.length > 8)
    report(
      sink,
      { code: "AX130", severity: "warning", count: series.length },
      "The chart has more than eight series.",
    );
  if (total > 50_000)
    report(
      sink,
      { code: "AX133", severity: "hint", count: total },
      "Drawing more than 50,000 points may be slow.",
    );
  if (options.strict && (bad || invalidStyle || series.length > 8)) return { ok: false };

  const seriesAt = new Uint32Array(total),
    rowAt = new Uint32Array(total),
    order = new Uint32Array(total);
  let n = 0;
  for (let s = 0; s < series.length; s++) {
    const { x, y } = series[s]!;
    for (let i = 0; i < x.length; i++) {
      if (!Number.isFinite(x[i]) || !Number.isFinite(y[i])) continue;
      seriesAt[n] = s;
      rowAt[n] = i;
      order[n] = n;
      n++;
    }
  }
  let sorted = true;
  const compare = (a: number, b: number): number => {
    const A = series[seriesAt[a]!]!,
      B = series[seriesAt[b]!]!;
    const i = rowAt[a]!,
      j = rowAt[b]!;
    return A.x[i]! - B.x[j]! || A.y[i]! - B.y[j]! || a - b;
  };
  for (let i = 1; i < total && sorted; i++) sorted = compare(i - 1, i) <= 0;
  if (!sorted) order.sort(compare);
  return {
    ok: true,
    dirty: 31,
    state: {
      options,
      sink,
      series,
      seriesAt,
      rowAt,
      order,
      plot: null,
      xDomain: options.xDomain ?? domainOf(xmin, xmax),
      yDomain: options.yDomain ?? domainOf(ymin, ymax),
    },
  };
}

function pointOf(s: ScatterState, rank: number): ScatterPoint {
  const at = s.order[rank]!,
    seriesIndex = s.seriesAt[at]!,
    i = s.rowAt[at]!;
  const { name, x, y } = s.series[seriesIndex]!;
  return { seriesIndex, seriesName: name, pointIndex: i, x: x[i]!, y: y[i]! };
}
const round = (v: number): number => Math.round(v * 100) / 100;
function disk(x: number, y: number, radius: number, arc: string): string {
  return `M${round(x - radius)},${y}${arc}${round(2 * radius)},0${arc}${-round(2 * radius)},0Z`;
}

// Culling coincident marks is exact only for paint confirmed opaque at the mark. Only a whole
// literal opaque hex is: a var() resolves at the SVG element, where a host ancestor may override
// it with a translucent value that the shell's theme root never sees, so variables keep every mark.
const opaquePaint = (paint: string): boolean =>
  /^#(?:[\da-f]{3}f?|[\da-f]{6}(?:ff)?)$/i.test(paint.trim());

export const scatterDriver: TableDriver<ScatterOptions, ScatterState, ScatterPoint> = {
  cssTheme: true,
  kind: "scatter",
  prepare,
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const plot = (s.plot = plotFor(svg, env));
    if (!plot) {
      report(s.sink, { code: "AX142", severity: "hint" }, "The plot is too small to draw.");
      return;
    }
    const group = axes(svg, env, plot, s.options, s.sink, s.xDomain, s.yDomain) as SVGGElement;
    const batched = s.order.length > 2_000;
    const ratio = svg.ownerDocument.defaultView?.devicePixelRatio || 1;
    const paths = s.series.map((): string[] => []);
    const occupancy = s.series.map(() => new Map<string, number>());
    let heavy = false;
    const opaque = s.series.map(
      (item) => item.opacity >= 1 && opaquePaint(item.color),
    );
    for (let rank = 0; rank < s.order.length; rank++) {
      const at = s.order[rank]!,
        series = s.seriesAt[at]!,
        i = s.rowAt[at]!;
      const item = s.series[series]!;
      let x = project(item.x[i]!, s.xDomain, plot.left, plot.width);
      let y = project(item.y[i]!, s.yDomain, plot.top + plot.height, -plot.height);
      const r = item.radius;
      if (
        !Number.isFinite(x + y) ||
        x + r < plot.left ||
        x - r > plot.left + plot.width ||
        y + r < plot.top ||
        y - r > plot.top + plot.height ||
        item.opacity === 0
      )
        continue;
      if (!batched) {
        svgChild(group, "circle", {
          class: "axylo-point",
          cx: x,
          cy: y,
          r,
          fill: item.color,
          "fill-opacity": item.opacity,
        });
        continue;
      }
      const cells = occupancy[series]!;
      let layer = 0;
      if (opaque[series]) {
        // Quantize before culling so every removed disk has identical rendered geometry.
        x = Math.round(x * ratio) / ratio;
        y = Math.round(y * ratio) / ratio;
        const key = `${x},${y}`;
        if (cells.has(key)) continue;
        cells.set(key, 0);
      } else {
        // One SVG fill paints overlaps only once. Keep possibly overlapping disks in distinct
        // paths so source-over alpha composition is identical to the individual circles.
        const size = Math.max(0.02, 2 * r + 0.02);
        const cx = Math.floor(x / size),
          cy = Math.floor(y / size);
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            layer = Math.max(layer, (cells.get(`${cx + dx},${cy + dy}`) ?? -1) + 1);
          }
        cells.set(`${cx},${cy}`, layer);
      }
      const parts = paths[series]!;
      const radius = Math.max(0.01, round(r));
      parts[layer] =
        (parts[layer] ?? "") + disk(round(x), round(y), radius, `a${radius},${radius} 0 1 0 `);
    }
    paths.forEach((parts, series) => {
      const { color, opacity } = s.series[series]!;
      for (const d of parts)
        if (d) {
          heavy ||= d.length >= 65_536;
          svgChild(group, "path", {
            class: "axylo-point",
            d,
            fill: color,
            "fill-opacity": opacity,
          });
        }
    });
    group.style.willChange = heavy ? "transform" : "";
  },
  summary: (s) =>
    `${s.options.label ?? "Scatter chart"}: ${s.order.length} points, ${s.series.length} series.`,
  readPoint(s, index) {
    if (!Number.isInteger(index) || index < 0 || index >= s.order.length) return null;
    const point = pointOf(s, index);
    const coincident: string[] = [];
    let first = 0,
      last = index;
    while (first < last) {
      const mid = first + Math.floor((last - first) / 2);
      if (coincidentAt(s, point.x, point.y, mid)) last = mid;
      else first = mid + 1;
    }
    for (
      let i = first;
      i < s.order.length && coincident.length < 8 && coincidentAt(s, point.x, point.y, i);
      i++
    ) {
      if (i !== index) coincident.push(s.series[s.seriesAt[s.order[i]!]!]!.name);
    }
    return {
      index,
      point,
      text: `${point.seriesName}: ${numberText(point.x)}, ${numberText(point.y)}${coincident.length ? `. Also at this position: ${coincident.join(", ")}.` : ""}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.order.length, index, key),
  table: (s, page, size, raw?: NumberText) =>
    pageOf(["Series", "X", "Y"], s.order.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [p.seriesName, (raw ?? numberText)(p.x), (raw ?? numberText)(p.y)];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const radius = 24;
    const cells = new Map<string, number>();
    const next = new Int32Array(s.order.length);
    const xs = new Float64Array(s.order.length),
      ys = new Float64Array(s.order.length);
    for (let rank = 0; rank < s.order.length; rank++) {
      const at = s.order[rank]!,
        item = s.series[s.seriesAt[at]!]!,
        row = s.rowAt[at]!;
      const x = item.x[row]!,
        y = item.y[row]!;
      if (rank + 1 < s.order.length && coincidentAt(s, x, y, rank + 1)) continue;
      const px = project(x, s.xDomain, plot.left, plot.width);
      const py = project(y, s.yDomain, plot.top + plot.height, -plot.height);
      if (
        !(
          px >= plot.left &&
          px <= plot.left + plot.width &&
          py >= plot.top &&
          py <= plot.top + plot.height
        )
      )
        continue;
      const key = `${Math.floor(px / radius)},${Math.floor(py / radius)}`;
      xs[rank] = px;
      ys[rank] = py;
      next[rank] = cells.get(key) ?? -1;
      cells.set(key, rank);
    }
    return {
      hit(x, y) {
        if (
          x < plot.left ||
          x > plot.left + plot.width ||
          y < plot.top ||
          y > plot.top + plot.height
        )
          return null;
        const cx = Math.floor(x / radius),
          cy = Math.floor(y / radius);
        let best = -1,
          distance = radius * radius;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            for (let i = cells.get(`${cx + dx},${cy + dy}`) ?? -1; i >= 0; i = next[i]!) {
              const d = (x - xs[i]!) ** 2 + (y - ys[i]!) ** 2;
              if (d < distance || (d === distance && (best < 0 || s.order[i]! > s.order[best]!))) {
                distance = d;
                best = i;
              }
            }
          }
        return best < 0 ? null : { index: best, distance: Math.sqrt(distance) };
      },
    };
  },
};

function coincidentAt(s: ScatterState, x: number, y: number, rank: number): boolean {
  const at = s.order[rank]!,
    series = s.series[s.seriesAt[at]!]!,
    row = s.rowAt[at]!;
  return series.x[row] === x && series.y[row] === y;
}

export type ScatterHost = ShellHost<ScatterOptions, ScatterPoint>;
type ScatterFeature = AnyFeature<ScatterHost>;

export function scatter<const Features extends readonly ScatterFeature[]>(
  element: HTMLElement,
  options: ScatterOptions,
  extra: Omit<MountOptions<ScatterOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<ScatterOptions, ScatterPoint, CapabilitiesOf<Features>>;
export function scatter<const Features extends readonly ScatterFeature[] | undefined = undefined>(
  element: HTMLElement,
  options: ScatterOptions,
  extra?: Omit<
    MountOptions<ScatterOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<ScatterOptions, ScatterPoint>;
export function scatter(
  element: HTMLElement,
  options: ScatterOptions,
  extra?: Omit<MountOptions<ScatterOptions, readonly ScatterFeature[] | undefined>, "options">,
): ShellChart<ScatterOptions, ScatterPoint> {
  return mount(element, scatterDriver, { ...extra, options });
}
