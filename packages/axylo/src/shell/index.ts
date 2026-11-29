// axylo/shell: the vNext chart shell.
import type {
  AnyFeature, CapabilitiesOf, ChartDriver, FeatureIdCheck, MountOptions, ShellChart, ShellHost,
} from './contracts.js';
import { mountChart } from './runtime.js';

export type * from './contracts.js';

/** The widest chart handle: any mounted chart is assignable to it, for code that stores charts of mixed kinds. */
export type AnyChart = import('./contracts.js').ShellChartBase<never, unknown>;

export const SHELL_VERSION = 0;

/**
 * Mounts `driver` into `element`. Pure at import, so a bare import tree-shakes to nothing.
 *
 * Options, Point and Delta come from the driver alone (`NoInfer` elsewhere), so neither the mount options nor
 * a plugin can widen them; plugins must accept this chart's host, including the driver's stream Delta.
 * Delta defaults to never: a driver whose type carries no patchFast leaves nothing to infer it from, and an
 * uninferred Delta would become unknown and admit any stream plugin.
 *
 * First overload: a feature list that is certainly present, typed with its exact capabilities. Fallback:
 * no list, or one that may be undefined; ids and hosts are still checked, but only the base handle is
 * promised because the list may be absent.
 */
export function mount<
  Options, State, Point, Delta = never,
  const Features extends readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[] = readonly [],
>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  options: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<Features>> & { readonly features: Features & FeatureIdCheck<Features> },
): ShellChart<Options, Point, CapabilitiesOf<Features>>;
export function mount<
  Options, State, Point, Delta = never,
  const Features extends readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[] | undefined = undefined,
>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  // Undefined is stripped only to validate ids; it still decides that no capability is promised.
  options: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<Options, Point>;
export function mount(element: HTMLElement, driver: ChartDriver<unknown, unknown, unknown, unknown>, options: MountOptions<unknown, readonly AnyFeature<ShellHost<unknown, unknown, unknown>>[] | undefined>): ShellChart<unknown, unknown> {
  return mountChart(element, driver, options);
}
