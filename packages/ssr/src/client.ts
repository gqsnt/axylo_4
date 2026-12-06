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
  // Every server figure is a candidate, in document order: a stale one ahead of the compatible one (a cached
  // fragment, a frame rendered for another kind or size) must neither block its adoption nor hide where focus was.
  const figures = Array.from(element.children ?? []).filter(
    (child) => child.getAttribute?.(marker) != null,
  ) as HTMLElement[];
  if (!figures.length) return mount(element, driver, mountOptions);
  const doc = element.ownerDocument;
  const focusRoot = (element.getRootNode?.() ?? doc) as ShadowRoot | Document;
  const claimSsr = (label: string, text: string, state: unknown) => {
    for (const figure of figures) {
      const [summary, stage, third, fourth] = figure.children as HTMLCollectionOf<HTMLElement>;
      const live = fourth ?? third;
      const svg = stage?.firstElementChild as SVGSVGElement | null;
      const size = mountOptions.size;
      if (!stage || !svg || !summary || !live) continue;
      const w = size?.width ?? (stage.clientWidth || element.clientWidth);
      const h = size?.height ?? (stage.clientHeight || element.clientHeight);
      if (
        svg.getAttribute("viewBox") !== `0 0 ${w} ${h}` ||
        svg.getAttribute("width") !== String(w) ||
        svg.getAttribute("height") !== String(h)
      )
        continue;
      const frame = adoptServerFrame(driver, state, label, text, mountOptions.focusable, {
        figure,
        summary: summary as HTMLParagraphElement,
        stage: stage as HTMLDivElement,
        svg,
        live: live as HTMLDivElement,
      });
      if (frame) return frame;
    }
  };
  /** The server figure that holds `active`, if one does. */
  const holder = (active: Element | null) => {
    for (; active; active = active.parentNode as Element | null)
      if (figures.includes(active as HTMLElement)) return active as HTMLElement;
  };
  const options = { ...mountOptions, claimSsr };
  const chart = mount(element, driver, options);
  let focused = holder(focusRoot.activeElement);
  const stops = figures.map((figure) => {
    const track = () => {
      focused = figure;
    };
    figure.addEventListener?.("focusin", track);
    return () => figure.removeEventListener?.("focusin", track);
  });
  const stop = () => stops.forEach((off) => off());
  chart.ready.then(() => {
    stop();
    const active = focusRoot.activeElement;
    // An adopted figure stays in the document with its focus; only a figure that first paint removed hands it on.
    if (
      focused &&
      !focused.parentNode &&
      mountOptions.focusable !== false &&
      (!active || active === doc.body || active === doc.documentElement || holder(active))
    )
      chart.focus();
  }, stop);
  return chart;
}
