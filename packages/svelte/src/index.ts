export { axylo, type AxyloActionParams } from "./action.js";
export {
  axyloBar,
  axyloDonut,
  axyloLine,
  axyloScatter,
  createSvelteChartAction,
} from "./charts.js";
export { createAxyloState, type AxyloControllerConfig, type AxyloState } from "./controller.js";
export type { AxyloFrameworkProps as AxyloSvelteProps } from "@axylo/framework-core";

export interface AxyloSvelteActionResult<Parameter = undefined> {
  update?: (parameter: Parameter) => void;
  destroy?: () => void;
}
