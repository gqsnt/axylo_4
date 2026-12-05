// @axylo/ssr/client: zero-flash atomic client hydration for SSR-rendered axylo charts.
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
import { adoptServerFrame } from "axylo/shell/adopt";

/** Adopts a compatible server frame, or mounts a replacement and transfers focus at first paint. */
export function hydrate<
  Options,
  State,
  Point,
  Delta = never,
  const Features extends readonly AnyFeature<
    ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>
  >[] = readonly [],
>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<Features>> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<Options, Point, CapabilitiesOf<Features>>;
export function hydrate<
  Options,
  State,
  Point,
  Delta = never,
  const Features extends
    | readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[]
    | undefined = undefined,
>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<Options, Point>;
export function hydrate(
  element: HTMLElement,
  driver: ChartDriver<unknown, unknown, unknown, unknown>,
  mountOptions: MountOptions<
    unknown,
    readonly AnyFeature<ShellHost<unknown, unknown, unknown>>[] | undefined
  >,
): ShellChart<unknown, unknown> {
  const marker = "data-axylo-ssr";
  const figure = Array.from(element.children ?? []).find(
    (child) => child.getAttribute?.(marker) != null,
  ) as HTMLElement | undefined;
  if (!figure) return mount(element, driver, mountOptions);
  const doc = element.ownerDocument;
  const focusRoot = (element.getRootNode?.() ?? doc) as ShadowRoot | Document;
  const claimSsr = (label: string, text: string, state: unknown) => {
    const [summary, stage, third, fourth] = figure.children as HTMLCollectionOf<HTMLElement>;
    const live = fourth ?? third;
    const svg = stage?.firstElementChild as SVGSVGElement | null;
    const size = mountOptions.size;
    if (!stage || !svg || !summary || !live) return;
    const w = size?.width ?? (stage.clientWidth || element.clientWidth);
    const h = size?.height ?? (stage.clientHeight || element.clientHeight);
    if (
      svg.getAttribute("viewBox") !== `0 0 ${w} ${h}` ||
      svg.getAttribute("width") !== String(w) ||
      svg.getAttribute("height") !== String(h)
    )
      return;
    return adoptServerFrame(driver, state, label, text, mountOptions.focusable, {
      figure,
      summary: summary as HTMLParagraphElement,
      stage: stage as HTMLDivElement,
      svg,
      live: live as HTMLDivElement,
    });
  };
  const within = (active: Element | null) => {
    for (; active; active = active.parentNode as Element | null) if (active === figure) return true;
    return false;
  };
  const options = { ...mountOptions, claimSsr };
  const chart = mount(element, driver, options);
  let focused = within(focusRoot.activeElement);
  const track = () => {
    focused = true;
  };
  figure.addEventListener?.("focusin", track);
  const stop = () => figure.removeEventListener?.("focusin", track);
  chart.ready.then(() => {
    stop();
    const active = focusRoot.activeElement;
    if (
      !figure.parentNode &&
      focused &&
      mountOptions.focusable !== false &&
      (!active || active === doc.body || active === doc.documentElement || within(active))
    )
      chart.focus();
  }, stop);
  return chart;
}
