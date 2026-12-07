import { createEffect, onCleanup } from "solid-js";
import type { Accessor } from "solid-js";
import {
  createAxyloController,
  type AxyloController,
  type AxyloControllerConfig,
} from "../../framework-core/src/controller.js";

/** Mounts and updates a chart for the lifetime of the current Solid owner. */
export function createAxyloChart<Options, State, Point, Delta = never>(
  getContainer: Accessor<HTMLElement | null | undefined>,
  getConfig: Accessor<AxyloControllerConfig<Options, State, Point, Delta>>,
): void {
  let container: HTMLElement | null | undefined;
  let controller: AxyloController<Options, Point> | undefined;

  createEffect(() => {
    const nextContainer = getContainer();
    if (container !== nextContainer) {
      controller?.destroy();
      controller = undefined;
      container = nextContainer;
    }
    if (!nextContainer) return;

    // Read reactive props here and give the controller a snapshot to compare on the next run.
    const config = { ...getConfig() };
    if (config.size) config.size = { width: config.size.width, height: config.size.height };
    if (controller) controller.update(config);
    else controller = createAxyloController(nextContainer, config);
  });

  onCleanup(() => controller?.destroy());
}

export function AxyloChart<Options, State, Point, Delta = never>(
  props: AxyloControllerConfig<Options, State, Point, Delta>,
): HTMLDivElement {
  const container = document.createElement("div");
  createAxyloChart(() => container, () => props);
  return container;
}
