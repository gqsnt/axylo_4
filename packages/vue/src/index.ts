import type { AxyloControllerConfig } from "@axylo/framework-core";
import type { useAxyloChart } from "./composable.js";

export type { AxyloFrameworkProps as AxyloVueProps } from "@axylo/framework-core";
export type { AxyloChartHandle, AxyloControllerConfig } from "@axylo/framework-core";
export { AxyloChart } from "./component.js";
export { useAxyloChart } from "./composable.js";
export {
  AxyloBar,
  AxyloDonut,
  AxyloLine,
  AxyloScatter,
  createVueChart,
  type AxyloVueChartProps,
} from "./charts.js";

export type AxyloChartProps<Options, State, Point, Delta = never> = Omit<
  AxyloControllerConfig<Options, State, Point, Delta>,
  "sink" | "events" | "onReady"
>;

export type UseAxyloChartReturn<Options, State, Point, Delta = never> = ReturnType<
  typeof useAxyloChart<Options, State, Point, Delta>
>;
