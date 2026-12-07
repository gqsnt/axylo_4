import { useEffect, useRef } from "react";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

export function useAxyloChart<Options, State, Point, Delta = never>(
  containerRef: { readonly current: HTMLElement | null },
  config: AxyloControllerConfig<Options, State, Point, Delta> | null,
) {
  const mounted = useRef<{
    container: HTMLElement;
    controller: AxyloController<Options, Point>;
  } | null>(null);

  const helper = useRef({
    getChart() {
      return mounted.current?.controller.chart ?? null;
    },
    resize(width?: number, height?: number) {
      mounted.current?.controller.resize(width, height);
    },
    openTable(page?: number) {
      mounted.current?.controller.chart?.openTable(page);
    },
    closeTable() {
      mounted.current?.controller.chart?.closeTable();
    },
    focusPoint(index?: number) {
      mounted.current?.controller.chart?.focus(index);
    },
    destroy() {
      const previous = mounted.current;
      mounted.current = null;
      previous?.controller.destroy();
    },
  }).current;

  useEffect(() => () => helper.destroy(), [helper]);

  // React assigns the host ref during commit, so read it after every render.
  useEffect(() => {
    const container = containerRef.current;
    if (mounted.current && (!config || mounted.current.container !== container)) {
      helper.destroy();
    }
    if (!container || !config) return;

    if (mounted.current) {
      mounted.current.controller.update(config);
    } else {
      mounted.current = { container, controller: createAxyloController(container, config) };
    }
  });

  return helper;
}
