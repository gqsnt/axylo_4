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
  let frame = 0,
    scheduled = false,
    pending: PointerEvent | undefined;
  return {
    move(event: PointerEvent): void {
      if (scheduled) {
        pending = event;
        return;
      }
      apply(event.clientX, event.clientY);
      const view = viewOf();
      if (typeof view?.requestAnimationFrame !== "function") return;
      scheduled = true;
      frame = view.requestAnimationFrame(() => {
        scheduled = false;
        const event = pending;
        pending = undefined;
        if (event) apply(event.clientX, event.clientY);
      });
    },
    cancel(): void {
      pending = undefined;
      if (scheduled) {
        scheduled = false;
        viewOf()?.cancelAnimationFrame?.(frame);
      }
    },
  };
}
