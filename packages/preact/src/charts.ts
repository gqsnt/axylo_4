import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import type { ChartDriver } from "axylo/shell";
import { AxyloChart, type AxyloChartProps } from "./component.js";

export function createPreactChart<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
) {
  return function BoundChart(props: Omit<AxyloChartProps<Options, unknown, Point, Delta>, "driver">) {
    return AxyloChart({ ...props, driver });
  };
}

export const AxyloLine = /* @__PURE__ */ createPreactChart(lineDriver);
export const AxyloBar = /* @__PURE__ */ createPreactChart(barDriver);
export const AxyloScatter = /* @__PURE__ */ createPreactChart(scatterDriver);
export const AxyloDonut = /* @__PURE__ */ createPreactChart(donutDriver);
