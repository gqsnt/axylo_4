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
} from 'axylo/shell';

function findSsrFigure(element: HTMLElement): Element | null {
  const children = element.children;
  if (!children) return null;
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child?.getAttribute?.('data-axylo-ssr') != null) return child;
  }
  return null;
}

function isWithin(root: Element, target: Element | null): boolean {
  if (!target) return false;
  if (typeof root.contains === 'function') return root.contains(target);
  let cur: Node | null = target;
  while (cur) {
    if (cur === root) return true;
    cur = cur.parentNode;
  }
  return false;
}

/**
 * Hydrates an SSR-rendered chart container by mounting `driver` and atomically replacing `[data-axylo-ssr]`
 * on first paint (zero flash), while preserving keyboard focus if the SSR chart was focused.
 */
export function hydrate<
  Options,
  State,
  Point,
  Delta = never,
  const Features extends readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[] = readonly [],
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
  const Features extends readonly AnyFeature<ShellHost<NoInfer<Options>, NoInfer<Point>, NoInfer<Delta>>>[] | undefined = undefined,
>(
  element: HTMLElement,
  driver: ChartDriver<Options, State, Point, Delta>,
  mountOptions: MountOptions<NoInfer<Options>, Features & FeatureIdCheck<NonNullable<Features>>>,
): ShellChart<Options, Point>;
export function hydrate(
  element: HTMLElement,
  driver: ChartDriver<unknown, unknown, unknown, unknown>,
  mountOptions: MountOptions<unknown, readonly AnyFeature<ShellHost<unknown, unknown, unknown>>[] | undefined>,
): ShellChart<unknown, unknown> {
  const doc = element.ownerDocument;
  const ssrFigure = findSsrFigure(element);
  let hadFocus = !!(ssrFigure && isWithin(ssrFigure, doc?.activeElement ?? null));
  const onFocusIn =
    ssrFigure && typeof ssrFigure.addEventListener === 'function'
      ? () => {
          hadFocus = true;
        }
      : null;
  if (onFocusIn) ssrFigure!.addEventListener('focusin', onFocusIn);

  const chart = mount(element, driver, mountOptions);
  chart.ready.then(
    () => {
      if (onFocusIn) ssrFigure!.removeEventListener('focusin', onFocusIn);
      if (!hadFocus || mountOptions.focusable === false) return;
      const active = doc?.activeElement ?? null;
      if (
        !active ||
        active === doc?.body ||
        active === doc?.documentElement ||
        active === ssrFigure ||
        (ssrFigure !== null && isWithin(ssrFigure, active))
      ) {
        chart.focus();
      }
    },
    () => {
      if (onFocusIn) ssrFigure!.removeEventListener('focusin', onFocusIn);
    },
  );
  return chart;
}
