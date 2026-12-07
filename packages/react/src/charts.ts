import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import type { ChartDriver } from "axylo/shell";
import { createElement, forwardRef } from "react";
import { AxyloChart, type AxyloChartProps, type AxyloChartRef } from "./component.js";

export type ReactChartProps<Options, Point, Delta = never> = Omit<
  AxyloChartProps<Options, unknown, Point, Delta>,
  "driver"
>;

export function createReactChart<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
) {
  return forwardRef<AxyloChartRef<Options, Point>, ReactChartProps<Options, Point, Delta>>(
    (props, ref) => createElement(AxyloChart<Options, State, Point, Delta>, { ...props, driver, ref }),
  );
}

export const AxyloLine = /* @__PURE__ */ createReactChart(lineDriver);
export const AxyloBar = /* @__PURE__ */ createReactChart(barDriver);
export const AxyloScatter = /* @__PURE__ */ createReactChart(scatterDriver);
export const AxyloDonut = /* @__PURE__ */ createReactChart(donutDriver);
