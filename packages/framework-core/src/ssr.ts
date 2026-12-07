import { hydrate as hydrateChart } from "@axylo/ssr/client";
import {
  mount,
  type AnyFeature,
  type CapabilitiesOf,
  type ChartDriver,
  type FeatureIdCheck,
  type MountOptions,
  type ShellChart,
  type ShellHost,
} from "axylo/shell";

/** Whether any direct child carries the server frame marker. */
export function hasSsrFrame(container: { readonly children: ArrayLike<Pick<Element, "getAttribute">> }): boolean {
  return Array.from(container.children).some((child) => child.getAttribute("data-axylo-ssr") !== null);
}

export function mountOrHydrate<
  Options,
  State,
  Point,
  Delta = never,
  const Features extends readonly AnyFeature<
    ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>
  >[] = readonly [],
>(
  container: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<Features>> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
  hydrate?: boolean,
): ShellChart<Options, Point, CapabilitiesOf<Features>>;
export function mountOrHydrate<
  Options,
  State,
  Point,
  Delta = never,
  const Features extends
    | readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[]
    | undefined = undefined,
>(
  container: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<NonNullable<Features>>>,
  hydrate?: boolean,
): ShellChart<Options, Point>;
export function mountOrHydrate(
  container: HTMLElement,
  driver: ChartDriver<unknown, unknown, unknown, unknown>,
  mountOptions: MountOptions<unknown, readonly AnyFeature<ShellHost<unknown, unknown, unknown>>[] | undefined>,
  hydrate = true,
): ShellChart<unknown, unknown> {
  return hydrate && hasSsrFrame(container)
    ? hydrateChart(container, driver, mountOptions)
    : mount(container, driver, mountOptions);
}
