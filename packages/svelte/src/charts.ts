import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import type { ChartDriver } from "axylo/shell";
import { axylo, type AxyloActionParams } from "./action.js";

type ChartActionParams<Options, Point, Delta> = Omit<
  AxyloActionParams<Options, unknown, Point, Delta>,
  "driver"
>;

/** Bind a chart driver to an action for Svelte's `use:` directive. */
export function createSvelteChartAction<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
) {
  return (node: HTMLElement, params: ChartActionParams<Options, Point, Delta>) => {
    const action = axylo(node, { ...params, driver });
    return {
      update(nextParams: ChartActionParams<Options, Point, Delta>) {
        action.update({ ...nextParams, driver });
      },
      destroy: action.destroy,
    };
  };
}

export const axyloLine = /* @__PURE__ */ createSvelteChartAction(lineDriver);
export const axyloBar = /* @__PURE__ */ createSvelteChartAction(barDriver);
export const axyloScatter = /* @__PURE__ */ createSvelteChartAction(scatterDriver);
export const axyloDonut = /* @__PURE__ */ createSvelteChartAction(donutDriver);
