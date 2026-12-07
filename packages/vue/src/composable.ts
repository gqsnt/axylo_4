import { onMounted } from "vue";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

/** Mount a chart in a Vue component. Call sync after config changes and destroy on teardown. */
export function useAxyloChart<Options, State, Point, Delta = never>(
  containerRef: { readonly value: HTMLElement | null },
  getConfig: () => AxyloControllerConfig<Options, State, Point, Delta> | null,
) {
  // Keep the controller and its chart out of Vue's reactive state.
  let controller: AxyloController<Options, Point> | null = null;
  let mounted = false;
  let destroyed = false;

  function sync() {
    if (!mounted || destroyed) return;
    const config = getConfig();
    if (!config || destroyed) return;
    if (controller) {
      controller.update(config);
      return;
    }

    const container = containerRef.value;
    if (!container) return;
    const created = createAxyloController(container, config);
    if (destroyed) created.destroy();
    else controller = created;
  }

  onMounted(() => {
    mounted = true;
    sync();
  });

  return {
    getChart() {
      return controller?.chart ?? null;
    },
    sync,
    resize(width?: number, height?: number) {
      controller?.resize(width, height);
    },
    openTable(page?: number) {
      controller?.chart?.openTable(page);
    },
    closeTable() {
      controller?.chart?.closeTable();
    },
    focusPoint(index?: number) {
      controller?.chart?.focus(index);
    },
    destroy() {
      destroyed = true;
      const current = controller;
      controller = null;
      current?.destroy();
    },
  };
}
