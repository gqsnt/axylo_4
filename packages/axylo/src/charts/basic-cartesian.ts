import { formatExact, formatSig6 } from "../format/fast.js";
import type { DiagnosticSink, LookupIndex, RenderEnv } from "../shell/contracts.js";
import { clearSvg, report, type BasicOptions } from "./basic-core.js";
import {
  type Domain,
  type FrameAxis,
  type Plot,
  linearTicks,
  renderCartesianFrame,
} from "./cartesian-core.js";

export interface AxisOptions {
  readonly label?: string;
  readonly format?: (value: number) => string;
}

export interface CartesianOptions extends BasicOptions {
  readonly xDomain?: Domain;
  readonly yDomain?: Domain;
  readonly xAxis?: AxisOptions;
  readonly yAxis?: AxisOptions;
}

export function validDomains(options: CartesianOptions, sink: DiagnosticSink): boolean {
  for (const field of ["xDomain", "yDomain"] as const) {
    const d = options[field];
    if (d && (!Number.isFinite(d[0]) || !Number.isFinite(d[1]) || d[0] >= d[1])) {
      report(
        sink,
        { code: "AX199", severity: "error", field },
        __DEV__ ? `${field} must contain two increasing finite numbers.` : "",
      );
      return false;
    }
  }
  return true;
}

export function zeroDomain(domain: Domain | undefined, sink: DiagnosticSink): Domain | undefined {
  if (!domain || (domain[0] <= 0 && domain[1] >= 0)) return domain;
  report(
    sink,
    { code: "AX110", severity: "warning", field: "yDomain" },
    __DEV__ ? "The value domain was widened to include zero." : "",
  );
  return [Math.min(0, domain[0]), Math.max(0, domain[1])];
}

export function axes(
  svg: SVGSVGElement,
  env: RenderEnv,
  plot: Plot,
  options: CartesianOptions,
  sink: DiagnosticSink,
  xDomain: Domain,
  yDomain: Domain,
  xCategories?: readonly string[],
  yCategories?: readonly string[],
  zero?: "x" | "y",
  yDescending?: boolean,
): Element {
  const axis = (
    domain: Domain,
    span: number,
    space: number,
    opt: AxisOptions | undefined,
    field: "xAxis" | "yAxis",
    categories?: readonly string[],
  ): FrameAxis => {
    const count = Math.max(2, Math.floor(span / space));
    const step = categories ? Math.max(1, Math.ceil(categories.length / count)) : 1;
    const ticks: number[] = categories ? [] : linearTicks(domain[0], domain[1], count);
    if (categories) for (let i = 0; i < categories.length; i += step) ticks.push(i);
    if ((field === "xAxis" ? zero === "x" : zero === "y") && !ticks.includes(0)) {
      ticks.push(0);
      ticks.sort((a, b) => a - b);
    }
    let warned = false;
    const format = (value: number): string => {
      if (categories) return categories[value] ?? "";
      if (opt?.format) {
        try {
          return opt.format(value);
        } catch {
          if (!warned)
            report(
              sink,
              { code: "AX160", severity: "warning", field },
              __DEV__ ? "The axis formatter threw. Default formatting is used." : "",
            );
          warned = true;
        }
      }
      return formatSig6(value, env.locale);
    };
    return { label: opt?.label, ticks, format };
  };
  renderCartesianFrame(svg, {
    plot,
    xDomain,
    yDomain,
    x: axis(xDomain, plot.width, 75, options.xAxis, "xAxis", xCategories),
    y: axis(yDomain, plot.height, 36, options.yAxis, "yAxis", yCategories),
    paths: [],
    colors: [],
    yDescending,
  });
  return svg.children[4]!;
}

export function plotFor(svg: SVGSVGElement, { width, height }: RenderEnv): Plot | null {
  const plot = { left: 48, top: 12, width: width - 60, height: height - 40 };
  if (!(plot.width > 1 && plot.height > 1) || !Number.isFinite(width + height)) {
    clearSvg(svg);
    return null;
  }
  svg.setAttribute("viewBox", `0 0 ${width} ${height}`);
  return plot;
}

export const numberText = (value: number): string =>
  Number.isFinite(value) ? formatExact(value) : "No data";

export const opaquePaint = (paint: string): boolean =>
  /^#(?:[\da-f]{3}f?|[\da-f]{6}(?:ff)?)$/i.test(paint.trim());

export interface PointCloudState {
  readonly count: number;
  readonly series: readonly { readonly name: string; readonly x: ArrayLike<number>; readonly y: ArrayLike<number> }[];
  readonly seriesAt: Uint32Array | null;
  readonly rowAt: Uint32Array | null;
  order: Uint32Array | null;
  orderDirty: boolean;
}

export function ensurePointOrder(s: PointCloudState): Uint32Array | null {
  if (!s.orderDirty) return s.order;
  const { count, series, seriesAt, rowAt } = s;
  const order = new Uint32Array(count);
  for (let i = 0; i < count; i++) order[i] = i;
  order.sort((a, b) => {
    const A = series[seriesAt?.[a] ?? 0]!,
      B = series[seriesAt?.[b] ?? 0]!;
    const i = rowAt?.[a] ?? a,
      j = rowAt?.[b] ?? b;
    return A.x[i]! - B.x[j]! || A.y[i]! - B.y[j]! || a - b;
  });
  s.order = order;
  s.orderDirty = false;
  return order;
}

export function coincidentAt(s: PointCloudState, x: number, y: number, rank: number): boolean {
  const at = s.order?.[rank] ?? rank,
    series = s.series[s.seriesAt?.[at] ?? 0]!,
    row = s.rowAt?.[at] ?? at;
  return series.x[row] === x && series.y[row] === y;
}

export function coincidentSuffix(s: PointCloudState, x: number, y: number, index: number): string {
  const coincident: string[] = [];
  let first = 0,
    last = index;
  while (first < last) {
    const mid = first + Math.floor((last - first) / 2);
    if (coincidentAt(s, x, y, mid)) last = mid;
    else first = mid + 1;
  }
  for (let i = first; i < s.count && coincident.length < 8 && coincidentAt(s, x, y, i); i++)
    if (i !== index) coincident.push(s.series[s.seriesAt?.[s.order?.[i] ?? i] ?? 0]!.name);
  return coincident.length ? `. Also at this position: ${coincident.join(", ")}.` : "";
}

export function pointGridLookup(
  plot: Plot,
  count: number,
  order: Uint32Array | null,
  populate: (add: (rank: number, px: number, py: number) => void) => void,
  radius = 24,
): LookupIndex {
  const { left, top, width, height } = plot,
    right = left + width,
    bottom = top + height;
  const cols = Math.floor(width / radius) + 1,
    rows = Math.floor(height / radius) + 1;
  const heads = new Int32Array(cols * rows).fill(-1),
    next = new Int32Array(count);
  const Arr = count > 4096 ? Float32Array : Float64Array;
  const xs = new Arr(count),
    ys = new Arr(count);
  populate((rank, px, py) => {
    if (!(px >= left && px <= right && py >= top && py <= bottom)) return;
    const cell = Math.floor((py - top) / radius) * cols + Math.floor((px - left) / radius);
    xs[rank] = px;
    ys[rank] = py;
    next[rank] = heads[cell]!;
    heads[cell] = rank;
  });
  return {
    hit(x, y) {
      if (!(x >= left && x <= right && y >= top && y <= bottom)) return null;
      const cx = Math.floor((x - left) / radius),
        cy = Math.floor((y - top) / radius);
      let best = -1,
        distance = radius * radius;
      for (let gy = Math.max(0, cy - 1); gy <= Math.min(rows - 1, cy + 1); gy++)
        for (let gx = Math.max(0, cx - 1); gx <= Math.min(cols - 1, cx + 1); gx++)
          for (let i = heads[gy * cols + gx]!; i >= 0; i = next[i]!) {
            const dx = x - xs[i]!,
              dy = y - ys[i]!,
              d = dx * dx + dy * dy;
            if (d < distance || (d === distance && (best < 0 || (order?.[i] ?? i) > (order?.[best] ?? best)))) {
              distance = d;
              best = i;
            }
          }
      return best < 0 ? null : { index: best, distance: Math.sqrt(distance) };
    },
  };
}
