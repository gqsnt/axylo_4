export type { AxyloFrameworkProps as AxyloSvelteProps } from "@axylo/framework-core";

export interface AxyloSvelteActionResult<Parameter = undefined> {
  update?: (parameter: Parameter) => void;
  destroy?: () => void;
}
