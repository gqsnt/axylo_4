export { axylo, type AxyloActionParams } from "./action.js";
export { createAxyloState, type AxyloControllerConfig, type AxyloState } from "./controller.js";
export type { AxyloFrameworkProps as AxyloSvelteProps } from "@axylo/framework-core";

export interface AxyloSvelteActionResult<Parameter = undefined> {
  update?: (parameter: Parameter) => void;
  destroy?: () => void;
}
