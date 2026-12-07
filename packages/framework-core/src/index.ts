import type { ChartDriver, MountOptions, ShellChartBase, ShellEvent } from "axylo/shell";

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
