import type { ChartDriver, MountOptions } from "axylo/shell";
import type { AxyloControllerConfig } from "./controller.js";

export type DriverBoundProps<Options, Features extends readonly unknown[] | undefined> =
  Omit<AxyloControllerConfig<Options, unknown, unknown>, "driver" | "features"> &
  Pick<MountOptions<Options, Features>, "features">;

export function bindDriverConfig<Options, State, Point, Delta = never>(
  driver: ChartDriver<Options, State, Point, Delta>,
  props: Omit<AxyloControllerConfig<NoInfer<Options>, NoInfer<State>, NoInfer<Point>, NoInfer<Delta>>, "driver">,
): AxyloControllerConfig<Options, State, Point, Delta> {
  return { ...props, driver };
}
