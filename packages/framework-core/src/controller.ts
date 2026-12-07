import { hydrate } from "@axylo/ssr/client";
import {
  mount,
  type AnyFeature,
  type ChartDriver,
  type MountOptions,
  type ShellEvent,
  type ShellHost,
} from "axylo/shell";
import type { AxyloChartHandle, AxyloFrameworkEvents } from "./index.js";

export interface AxyloControllerConfig<Options, State, Point, Delta = never>
  extends MountOptions<Options, readonly AnyFeature<ShellHost<Options, Point, Delta>>[]> {
  readonly driver: ChartDriver<Options, State, Point, Delta>;
  readonly hydrate?: boolean;
  readonly events?: AxyloFrameworkEvents;
  readonly onReady?: (chart: AxyloChartHandle<Options, Point>) => void;
}

export interface AxyloController<Options, Point> {
  readonly chart: AxyloChartHandle<Options, Point> | null;
  update<State, Delta = never>(nextConfig: AxyloControllerConfig<Options, State, Point, Delta>): void;
  resize(width?: number, height?: number): void;
  destroy(): void;
}

type MountedConfig<Options, Point> = MountOptions<Options, readonly unknown[]> & {
  readonly driver: unknown;
  readonly events?: AxyloFrameworkEvents;
  readonly onReady?: (chart: AxyloChartHandle<Options, Point>) => void;
};

const shellEvents = [
  "focus", "select", "diagnostic", "resize", "render", "view", "hover",
] as const satisfies readonly ShellEvent[];

export function createAxyloController<Options, State, Point, Delta = never>(
  container: HTMLElement,
  initialConfig: AxyloControllerConfig<Options, State, Point, Delta>,
): AxyloController<Options, Point> {
  let config: MountedConfig<Options, Point> | null = initialConfig;
  let chart: AxyloChartHandle<Options, Point> | null = null;
  let unsubscribe: (() => void)[] = [];

  function clearChart() {
    const previous = chart;
    chart = null;
    for (const stop of unsubscribe) stop();
    unsubscribe = [];
    return previous;
  }

  function mountChart<NextState, NextDelta>(
    next: AxyloControllerConfig<Options, NextState, Point, NextDelta>,
  ) {
    const mountOrHydrate = next.hydrate === false ? mount : hydrate;
    const mounted = mountOrHydrate(container, next.driver, next);
    if (config !== next) {
      mounted.destroy();
      return;
    }
    chart = mounted;
    // Subscribe once per chart, including events that may only get a callback in a later update.
    unsubscribe = shellEvents.map((event) =>
      mounted.on(event, (detail) => {
        if (chart === mounted) config?.events?.[event]?.(detail);
      }),
    );
    void mounted.ready.then(
      () => {
        if (chart === mounted) config?.onReady?.(mounted);
      },
      () => {
        if (chart === mounted) clearChart();
      },
    );
  }

  mountChart(initialConfig);
  return {
    get chart() {
      return chart;
    },
    update(next) {
      const previous = config;
      if (!previous) return;
      config = next;
      if (
        !chart ||
        previous.driver !== next.driver ||
        previous.features !== next.features ||
        previous.theme !== next.theme ||
        previous.focusable !== next.focusable
      ) {
        clearChart()?.destroy();
        if (config === next) mountChart(next);
        return;
      }

      const current = chart;
      if (previous.options !== next.options) current.update(next.options);
      if (
        chart === current && config === next &&
        (previous.size?.width !== next.size?.width || previous.size?.height !== next.size?.height)
      ) {
        current.resize(next.size?.width, next.size?.height);
      }
    },
    resize(width, height) {
      chart?.resize(width, height);
    },
    destroy() {
      config = null;
      clearChart()?.destroy();
    },
  };
}
