import { setAttr, setAttrs, svgNode } from "../shell/runtime.js";

/** A tooltip dispatches the free guide after its lookup, in the same local coordinates. */
export interface PointerReadout {
  bounds?: () => { width: number; height: number };
  guide?: (x: number, y: number) => void;
  leave?: () => void;
}
export const readouts = new WeakMap<object, PointerReadout>();

type Handlers = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
/** Listeners sit on the chart's own nodes, so teardown releases them with the figure. */
export function listen(target: EventTarget, handlers: Handlers): () => void {
  for (const type in handlers)
    target.addEventListener?.(type, handlers[type as "click"] as EventListener);
  return () => {
    for (const type in handlers)
      target.removeEventListener?.(type, handlers[type as "click"] as EventListener);
  };
}

/** Respond immediately, then keep only the latest pointer position until the next frame. */
export function pointerFrame(
  apply: (x: number, y: number) => void,
  viewOf: () => Window | null | undefined,
) {
  let frame: number | undefined,
    pending: PointerEvent | undefined,
    last: CSSNumberish | null | undefined;
  const flush = (): void => {
    frame = undefined;
    const event = pending;
    pending = undefined;
    if (event) {
      last = viewOf()?.document?.timeline?.currentTime;
      apply(event.clientX, event.clientY);
    }
  };
  return {
    move(event: PointerEvent): void {
      if (frame !== undefined) {
        pending = event;
        return;
      }
      const view = viewOf(),
        time = view?.document?.timeline?.currentTime;
      // The document clock advances with animation frames, so an isolated move needs no rAF.
      if (view?.requestAnimationFrame && (time == null || time === last)) {
        if (time != null) pending = event;
        frame = 0;
        const id = view.requestAnimationFrame(flush);
        if (frame !== undefined) frame = id;
        if (time != null) return;
      }
      last = time;
      apply(event.clientX, event.clientY);
    },
    cancel(): void {
      pending = undefined;
      last = undefined;
      if (frame !== undefined) viewOf()?.cancelAnimationFrame?.(frame);
      frame = undefined;
    },
  };
}

/** CSS handles the dimming; the marker works for any paint index and is reapplied to replaced marks. */
export function emphasizeSeries(
  svg: SVGSVGElement,
  index: number | "" | null,
  force = false,
  stage = svg.parentElement,
): void {
  const value = index === null ? null : "" + index;
  if (!stage || (!force && stage.getAttribute("data-axylo-emphasis") === value)) return;
  setAttr(stage, "data-axylo-emphasis", value);
  for (const mark of svg.querySelectorAll?.("[data-series]") ?? [])
    setAttr(mark, "data-axylo-emphasized", value === mark.getAttribute("data-series") ? 1 : null);
}

export function watchPosition(view: Window | null, expire: () => void): () => void {
  view?.addEventListener?.("scroll", expire, true);
  view?.addEventListener?.("resize", expire);
  return () => {
    view?.removeEventListener?.("scroll", expire, true);
    view?.removeEventListener?.("resize", expire);
  };
}

export function makeGuide(layer: Element): SVGLineElement {
  const line = svgNode(layer.ownerDocument, "line", {
    class: "axylo-crosshair",
    "data-axylo-transient": 1,
    stroke: "var(--axylo-axis, var(--axylo-default-axis, #5f6470))",
    "stroke-width": 1,
    "stroke-dasharray": "3 3",
    "pointer-events": "none",
  });
  layer.append(line);
  return line;
}

export function drawGuide(
  line: SVGLineElement,
  x1: number,
  x2: number,
  y1: number,
  y2: number,
  alongsideScrub = false,
): void {
  const scrub = alongsideScrub && line.parentElement?.querySelector?.(".axylo-scrub");
  setAttrs(line, {
    x1,
    x2,
    y1,
    y2,
    display: scrub && scrub.getAttribute("display") !== "none" ? "none" : null,
  });
}
