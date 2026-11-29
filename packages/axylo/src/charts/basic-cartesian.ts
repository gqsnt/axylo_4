import type { DiagnosticSink, RenderEnv } from "../shell/contracts.js";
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
        `${field} must contain two increasing finite numbers.`,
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
    "The value domain was widened to include zero.",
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
    const formatter = new Intl.NumberFormat(env.locale, { maximumSignificantDigits: 6 });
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
              "The axis formatter threw. Default formatting is used.",
            );
          warned = true;
        }
      }
      return formatter.format(value);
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

let exact: Intl.NumberFormat | undefined;
export const numberText = (value: number): string =>
  Number.isFinite(value)
    ? (exact ??= new Intl.NumberFormat(undefined, { maximumSignificantDigits: 21 })).format(value)
    : "No data";
