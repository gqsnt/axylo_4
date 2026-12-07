import type { ChartDriver, MountOptions, ShellChartBase, ShellEvent } from "axylo/shell";
import type { AxyloControllerConfig } from "./controller.js";

export { createAxyloController, type AxyloControllerConfig } from "./controller.js";
export { bindFrameworkEvents, SHELL_EVENTS } from "./events.js";
export { hasSsrFrame, mountOrHydrate } from "./ssr.js";

export interface AxyloFrameworkProps<
  Options,
  State,
  Point,
  Delta = never,
  Features extends readonly unknown[] | undefined = undefined,
> extends MountOptions<Options, Features> {
  readonly driver: ChartDriver<Options, State, Point, Delta>;
}

export type AxyloFrameworkEvents = Partial<Record<ShellEvent, (detail: unknown) => void>>;

export type AxyloChartHandle<Options, Point> = ShellChartBase<Options, Point>;

export interface AxyloController<Options, Point> {
  readonly chart: AxyloChartHandle<Options, Point> | null;
  update(options: Options): void;
  destroy(): void;
}

export function createDriverConfig<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
  rest: Omit<AxyloControllerConfig<NoInfer<Options>, NoInfer<State>, NoInfer<Point>, NoInfer<Delta>>, "driver">,
): AxyloControllerConfig<Options, State, Point, Delta> {
  return { ...rest, driver };
}
