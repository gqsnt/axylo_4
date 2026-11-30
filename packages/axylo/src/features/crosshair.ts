// axylo/features/crosshair: transient SVG crosshair lines in the shell overlay, synced to hover or pointermove.
import type { FeaturePlugin } from "../shell/contracts.js";
import { svgOf } from "../shell/runtime.js";
import type { PointerHost } from "./tooltip.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const STROKE = "var(--axylo-axis, var(--axylo-default-axis, #5f6470))";

export interface CrosshairOptions {
  /** Which guideline(s) to draw: 'x' (vertical, default), 'y' (horizontal), or 'both'. */
  readonly axis?: "x" | "y" | "both";
  /**
   * Anchor the guide to the hovered datum's own position instead of the pointer (default false, the behaviour
   * of earlier releases; `interactive()` turns it on). Synced peers always follow the datum.
   */
  readonly snap?: boolean;
}

type Rect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

const setAttr = (el: Element, k: string, v: string): void => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};

function makeLine(doc: Document): SVGLineElement {
  const line = doc.createElementNS(SVG_NS, "line") as SVGLineElement;
  line.setAttribute("class", "axylo-crosshair");
  line.setAttribute("data-axylo-transient", "1");
  line.setAttribute("stroke", STROKE);
  line.setAttribute("stroke-width", "1");
  line.setAttribute("stroke-dasharray", "3 3");
  line.setAttribute("pointer-events", "none");
  line.setAttribute("display", "none");
  return line;
}

export function crosshair(
  opts: CrosshairOptions = {},
): FeaturePlugin<PointerHost, void, "crosshair"> {
  return {
    id: "crosshair",
    setup(host) {
      const axis = opts.axis ?? "x";
      const wantX = axis === "x" || axis === "both";
      const wantY = axis === "y" || axis === "both";
      let svg: SVGSVGElement | null = null,
        view: Window | null = null,
        vLine: SVGLineElement | null = null,
        hLine: SVGLineElement | null = null,
        rect: Rect | null = null,
        rafId = 0,
        rafPending = false,
        hasPending = false,
        pendingX = 0,
        pendingY = 0,
        hoverActive = false,
        gone = false;

      const invalidateRect = (): void => {
        rect = null;
      };

      const hide = (): void => {
        if (vLine) setAttr(vLine, "display", "none");
        if (hLine) setAttr(hLine, "display", "none");
      };

      const ensureLines = (): boolean => {
        if (vLine || hLine) return true;
        const overlay = host.overlay?.();
        const doc = overlay?.ownerDocument ?? svg?.ownerDocument ?? host.element.ownerDocument;
        if (!overlay || !doc) return false;
        if (wantX) {
          vLine = makeLine(doc);
          overlay.append(vLine);
        }
        if (wantY) {
          hLine = makeLine(doc);
          overlay.append(hLine);
        }
        return true;
      };

      const place = (px: number, py: number, clampToPlot: boolean): void => {
        if (gone) return;
        const geom = host.geometry?.();
        let left = 0,
          top = 0,
          width = 0,
          height = 0;
        if (geom?.plot) {
          ({ left, top, width, height } = geom.plot);
        } else if (svg) {
          let box = rect;
          if (!box) {
            box = svg.getBoundingClientRect();
            if (box.width > 0 || box.height > 0) rect = box;
          }
          width = box.width;
          height = box.height;
        }
        if (!(width > 0 && height > 0)) {
          hide();
          return;
        }
        const right = left + width,
          bottom = top + height;
        if (!clampToPlot && (px < left || px > right || py < top || py > bottom)) {
          if (!hoverActive) hide();
          return;
        }
        if (!ensureLines()) return;
        const x = Math.min(right, Math.max(left, px));
        const y = Math.min(bottom, Math.max(top, py));
        if (vLine) {
          const xs = String(x);
          setAttr(vLine, "x1", xs);
          setAttr(vLine, "x2", xs);
          setAttr(vLine, "y1", String(top));
          setAttr(vLine, "y2", String(bottom));
          if (vLine.hasAttribute("display")) vLine.removeAttribute("display");
        }
        if (hLine) {
          const ys = String(y);
          setAttr(hLine, "x1", String(left));
          setAttr(hLine, "x2", String(right));
          setAttr(hLine, "y1", ys);
          setAttr(hLine, "y2", ys);
          if (hLine.hasAttribute("display")) hLine.removeAttribute("display");
        }
      };

      const applyPointer = (clientX: number, clientY: number): void => {
        // While a hover carries datum coordinates the guide stays snapped there; the cursor is the fallback.
        if (gone || !svg || hoverActive) return;
        let box = rect;
        if (!box) {
          box = svg.getBoundingClientRect();
          if (box.width > 0 || box.height > 0) rect = box;
        }
        place(clientX - box.left, clientY - box.top, false);
      };

      const move = (e: PointerEvent): void => {
        if (gone || !svg) return;
        if (!rafPending) {
          applyPointer(e.clientX, e.clientY);
          const v = svg.ownerDocument.defaultView;
          if (typeof v?.requestAnimationFrame === "function") {
            rafPending = true;
            rafId = v.requestAnimationFrame(() => {
              rafPending = false;
              rafId = 0;
              if (hasPending) {
                hasPending = false;
                applyPointer(pendingX, pendingY);
              }
            });
          }
        } else {
          pendingX = e.clientX;
          pendingY = e.clientY;
          hasPending = true;
        }
      };

      const leave = (): void => {
        hasPending = false;
        hoverActive = false;
        if (rafPending) {
          svg?.ownerDocument.defaultView?.cancelAnimationFrame?.(rafId);
          rafPending = false;
          rafId = 0;
        }
        hide();
      };

      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", invalidateRect);
      const offHover = host.chart.on?.("hover", (detail) => {
        if (gone) return;
        const d = detail as
          | {
              readonly px?: number;
              readonly py?: number;
              readonly fx?: number;
              readonly fy?: number;
            }
          | null
          | undefined;
        // With `snap` the guide sits on the datum (fx/fy); otherwise on px/py, which is the pointer for a local
        // hover and already the datum for a synced peer.
        const x = (opts.snap ? d?.fx : undefined) ?? d?.px,
          y = (opts.snap ? d?.fy : undefined) ?? d?.py;
        if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x + y)) {
          hoverActive = false;
          hide();
          return;
        }
        hoverActive = true;
        place(x, y, true);
      });

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          svg.addEventListener("pointermove", move);
          svg.addEventListener("pointerleave", leave);
          const v = svg.ownerDocument.defaultView;
          if (v && typeof v.addEventListener === "function") {
            view = v;
            view.addEventListener("scroll", invalidateRect, { passive: true, capture: true });
            view.addEventListener("resize", invalidateRect, { passive: true });
          }
        },
        () => {},
      );

      return () => {
        gone = true;
        hasPending = false;
        if (rafPending) {
          svg?.ownerDocument.defaultView?.cancelAnimationFrame?.(rafId);
          rafPending = false;
          rafId = 0;
        }
        offResize?.();
        offRender?.();
        offHover?.();
        if (view) {
          view.removeEventListener("scroll", invalidateRect, { capture: true });
          view.removeEventListener("resize", invalidateRect);
          view = null;
        }
        svg?.removeEventListener("pointermove", move);
        svg?.removeEventListener("pointerleave", leave);
        vLine?.remove();
        hLine?.remove();
        vLine = hLine = svg = rect = null;
      };
    },
  };
}
