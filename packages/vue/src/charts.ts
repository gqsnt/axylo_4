import { barDriver } from "axylo/charts/bar";
import { donutDriver } from "axylo/charts/donut";
import { lineDriver } from "axylo/charts/line";
import { scatterDriver } from "axylo/charts/scatter";
import type { ChartDriver } from "axylo/shell";
import { defineComponent, type PropType } from "vue";
import { AxyloChart } from "./component.js";
import type { AxyloChartProps } from "./index.js";

export type AxyloVueChartProps<Options, Point, Delta = never> = Omit<
  AxyloChartProps<Options, unknown, Point, Delta>,
  "driver"
>;

/** Create a Vue chart component whose driver is fixed at creation time. */
export function createVueChart<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
) {
  type Props = AxyloVueChartProps<Options, Point, Delta>;
  const { options, features, theme, focusable, size, hydrate } = AxyloChart.props;

  return defineComponent({
    name: `Axylo${driver.kind.charAt(0).toUpperCase()}${driver.kind.slice(1)}`,
    props: {
      options,
      features: { ...features, type: features.type as PropType<Props["features"]> },
      theme,
      focusable,
      size,
      hydrate,
    },
    emits: AxyloChart.emits,
    setup(props: Readonly<Props>, context) {
      // Read through Vue's props so AxyloChart's watcher tracks replacements.
      return AxyloChart.setup({
        driver,
        get options() { return props.options; },
        get features() { return props.features; },
        get theme() { return props.theme; },
        get focusable() { return props.focusable; },
        get size() { return props.size; },
        get hydrate() { return props.hydrate; },
      }, context);
    },
  });
}

export const AxyloLine = createVueChart(lineDriver);
export const AxyloBar = createVueChart(barDriver);
export const AxyloScatter = createVueChart(scatterDriver);
export const AxyloDonut = createVueChart(donutDriver);
