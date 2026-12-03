import { svgAttr, svgNode } from "../shell/runtime.js";

/** A tooltip dispatches the free guide after its lookup, in the same local coordinates. */
export interface PointerReadout {
  bounds?: () => { width: number; height: number };
  guide?: (x: number, y: number) => void;
  scrubbing?: boolean;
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

export function attributeWriter(el: Element) {
  const values: Record<string, string | number> = {};
  return (name: string, value: string | number): void => {
    if (values[name] === value) return;
    svgAttr(el, name, (values[name] = value));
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

export function positionGuide(node: SVGLineElement, vertical: boolean) {
  const set = attributeWriter(node);
  const along = vertical ? "x" : "y",
    across = vertical ? "y" : "x";
  const a1 = along + "1",
    a2 = along + "2",
    b1 = across + "1",
    b2 = across + "2";
  return (position: number, lo: number, hi: number): void => {
    set(a1, position);
    set(a2, position);
    set(b1, lo);
    set(b2, hi);
  };
}
