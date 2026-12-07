import type { AxyloChartHandle } from "@axylo/framework-core";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

export type { AxyloControllerConfig } from "../../framework-core/src/controller.js";

export interface AxyloState<Options, State, Point, Delta = never> {
  readonly chart: AxyloChartHandle<Options, Point> | null;
  mount(node: HTMLElement): void;
  update(nextConfig: AxyloControllerConfig<Options, State, Point, Delta>): void;
  resize(width?: number, height?: number): void;
  openTable(page?: number): void;
  closeTable(): void;
  focusPoint(index?: number): void;
  destroy(): void;
}

/** Mount and destroy from a Svelte effect, and pass reactive config changes to update. */
export function createAxyloState<Options, State, Point, Delta = never>(
  initialConfig: AxyloControllerConfig<Options, State, Point, Delta>,
): AxyloState<Options, State, Point, Delta> {
  let config = initialConfig;
  let controller: AxyloController<Options, Point> | undefined;

  function destroy() {
    const mounted = controller;
    controller = undefined;
    mounted?.destroy();
  }

  return {
    get chart() {
      return controller?.chart ?? null;
    },
    mount(node) {
      destroy();
      controller = createAxyloController(node, config);
    },
    update(nextConfig) {
      config = nextConfig;
      controller?.update(nextConfig);
    },
    resize(width, height) {
      controller?.resize(width, height);
    },
    openTable(page) {
      controller?.chart?.openTable(page);
    },
    closeTable() {
      controller?.chart?.closeTable();
    },
    focusPoint(index) {
      controller?.chart?.focus(index);
    },
    destroy,
  };
}
