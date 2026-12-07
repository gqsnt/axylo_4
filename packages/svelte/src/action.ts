import type { AxyloFrameworkEvents, AxyloFrameworkProps } from "@axylo/framework-core";
import { hydrate } from "@axylo/ssr/client";
import {
  mount,
  type AnyFeature,
  type ShellChartBase,
  type ShellEvent,
  type ShellHost,
} from "axylo/shell";

export interface AxyloActionParams<Options, State, Point, Delta = never>
  extends AxyloFrameworkProps<
    Options,
    State,
    Point,
    Delta,
    readonly AnyFeature<ShellHost<Options, Point, Delta>>[]
  > {
  readonly hydrate?: boolean;
  readonly events?: AxyloFrameworkEvents;
}

const shellEvents: readonly ShellEvent[] = [
  "focus", "select", "diagnostic", "resize", "render", "view", "hover",
];

/** Mount a chart with Svelte's `use:axylo` directive. */
export function axylo<Options, State, Point, Delta = never>(
  node: HTMLElement,
  params: AxyloActionParams<Options, State, Point, Delta>,
) {
  let { driver, features, theme, focusable, options, events } = params;
  let { width, height } = params.size ?? {};

  function mountChart(current: AxyloActionParams<Options, State, Point, Delta>) {
    const shouldHydrate =
      current.hydrate !== false &&
      Array.from(node.children).some((child) => child.hasAttribute("data-axylo-ssr"));
    const create = shouldHydrate ? hydrate : mount;
    const mounted = create(node, current.driver, current);
    for (const event of shellEvents) {
      mounted.on(event, (detail) => events?.[event]?.(detail));
    }
    return mounted;
  }

  let chart: ShellChartBase<Options, Point> | undefined = mountChart(params);
  let destroyed = false;

  function destroyChart() {
    const mounted = chart;
    chart = undefined;
    mounted?.destroy();
  }

  return {
    update(nextParams: AxyloActionParams<Options, State, Point, Delta>) {
      if (destroyed) return;
      const remount =
        driver !== nextParams.driver ||
        features !== nextParams.features ||
        theme !== nextParams.theme ||
        focusable !== nextParams.focusable;
      const optionsChanged = options !== nextParams.options;
      const nextWidth = nextParams.size?.width;
      const nextHeight = nextParams.size?.height;
      const resized = nextWidth !== width || nextHeight !== height;
      ({ driver, features, theme, focusable, options, events } = nextParams);
      width = nextWidth;
      height = nextHeight;

      if (!chart || remount) {
        destroyChart();
        if (!destroyed) chart = mountChart(nextParams);
        return;
      }

      if (optionsChanged) chart.update(options);
      if (resized) chart?.resize(width, height);
    },
    destroy() {
      destroyed = true;
      destroyChart();
    },
  };
}
