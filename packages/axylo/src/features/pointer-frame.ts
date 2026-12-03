import { svgNode } from "../shell/runtime.js";

/** A tooltip dispatches the free guide after its lookup, in the same local coordinates. */
export interface PointerReadout {
  bounds?: () => { width: number; height: number };
  guide?: (x: number, y: number) => void;
}
export const readouts = new WeakMap<object, PointerReadout>();

/** Respond immediately, then keep only the latest pointer position until the next frame. */
export function pointerFrame(
  apply: (x: number, y: number) => void,
  viewOf: () => Window | null | undefined,
) {
  let frame: number | undefined, pending: PointerEvent | undefined;
  return {
    move(event: PointerEvent): void {
      if (frame !== undefined) {
        pending = event;
        return;
      }
      const view = viewOf();
      if (typeof view?.requestAnimationFrame === "function") {
        frame = 0;
        const id = view.requestAnimationFrame(() => {
          frame = undefined;
          const event = pending;
          pending = undefined;
          if (event) apply(event.clientX, event.clientY);
        });
        if (frame !== undefined) frame = id;
      }
      apply(event.clientX, event.clientY);
    },
    cancel(): void {
      pending = undefined;
      if (frame !== undefined) {
        viewOf()?.cancelAnimationFrame?.(frame);
        frame = undefined;
      }
    },
  };
}

export function guideLine(
  doc: Document,
  cls: string,
  attrs: Record<string, string | number>,
): SVGLineElement {
  return svgNode(doc, "line", {
    class: cls,
    "data-axylo-transient": 1,
    stroke: "var(--axylo-axis, var(--axylo-default-axis, #5f6470))",
    "stroke-width": 1,
    ...attrs,
  });
}
