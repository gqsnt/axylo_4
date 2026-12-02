/** A tooltip dispatches the free guide after its lookup, in the same local coordinates. */
export interface PointerReadout {
  bounds?: () => { width: number; height: number };
  guide?: (x: number, y: number) => void;
}
export const readouts = new WeakMap<object, PointerReadout>();

/** Respond immediately, then keep only the latest pointer position until the next frame. */
export function pointerFrame(
  apply: (x: number, y: number) => void,
  view: Window | null | undefined,
) {
  let frame: number | null = null;
  let pending = false;
  let x = 0,
    y = 0;
  const flush = (): void => {
    frame = null;
    if (!pending) return;
    pending = false;
    apply(x, y);
  };
  return {
    move(event: PointerEvent): void {
      if (frame !== null) {
        // Keeping coordinates also lets the DOM and its event target go before the frame runs.
        x = event.clientX;
        y = event.clientY;
        pending = true;
        return;
      }
      // Input can destroy the chart from a hover subscriber, so cancellation must already see the frame.
      if (view?.requestAnimationFrame) {
        frame = 0;
        const id = view.requestAnimationFrame(flush);
        // A synchronous DOM adapter may already have run the callback.
        if (frame !== null) frame = id;
      }
      apply(event.clientX, event.clientY);
    },
    cancel(): void {
      pending = false;
      if (frame !== null) view?.cancelAnimationFrame?.(frame);
      frame = null;
    },
  };
}
