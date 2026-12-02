// axylo/features/crosshair: transient SVG crosshair lines in the shell overlay, synced to hover or pointermove.
import type { FeaturePlugin } from "../shell/contracts.js";
import { guideLayer, internalsOf, setAttrs } from "../shell/runtime.js";
import type { PointerHost } from "./tooltip.js";
import { pointerFrame, readouts, type PointerReadout } from "./pointer-frame.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const STROKE = "var(--axylo-axis, var(--axylo-default-axis, #5f6470))";
// Radial, hierarchy, flow, network and geo charts have no x/y axis a guide could read against.
const NON_CARTESIAN =
  /^(donut|pie|treemap|sunburst|icicle|radar|polarBar|gauge|sankey|chord|graph|funnel|choropleth|tree)$/;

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

function positionLine(line: SVGLineElement, x1: number, x2: number, y1: number, y2: number): void {
  setAttr(line, "x1", String(x1));
  setAttr(line, "x2", String(x2));
  setAttr(line, "y1", String(y1));
  setAttr(line, "y2", String(y2));
  if (line.hasAttribute("display")) line.removeAttribute("display");
}

function makeLine(doc: Document): SVGLineElement {
  return setAttrs(doc.createElementNS(SVG_NS, "line"), {
    class: "axylo-crosshair",
    "data-axylo-transient": 1,
    stroke: STROKE,
    "stroke-width": 1,
    "stroke-dasharray": "3 3",
    "pointer-events": "none",
    display: "none",
  });
}

export function crosshair(
  opts: CrosshairOptions = {},
): FeaturePlugin<PointerHost, void, "crosshair"> {
  return {
    id: "crosshair",
    setup(host) {
      let inner = internalsOf(host.chart);
      let readout: PointerReadout | undefined;
      const axis = opts.axis ?? "x";
      const wantX = axis === "x" || axis === "both";
      const wantY = axis === "y" || axis === "both";
      let svg: SVGSVGElement | null = null,
        view: Window | null = null,
        vLine: SVGLineElement | null = null,
        hLine: SVGLineElement | null = null,
        rect: Rect | null = null,
        hoverActive = false,
        gone = false;

      const invalidateRect = (): void => {
        rect = null;
      };

      const bounds = (): Rect => {
        if (rect) return rect;
        const box = svg!.getBoundingClientRect();
        if (box.width > 0 || box.height > 0) rect = box;
        return box;
      };

      const hide = (): void => {
        if (vLine) setAttr(vLine, "display", "none");
        if (hLine) setAttr(hLine, "display", "none");
      };

      const ensureLines = (): boolean => {
        if (vLine || hLine) return true;
        const overlay = inner ? guideLayer(inner)() : host.overlay?.();
        if (!overlay) return false;
        const doc = overlay.ownerDocument;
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
        if (gone || NON_CARTESIAN.test(inner?.kind ?? "")) return;
        const geom = host.geometry?.();
        if (gone) return;
        let left = 0,
          top = 0,
          width = 0,
          height = 0;
        if (geom?.plot) {
          ({ left, top, width, height } = geom.plot);
        } else if (svg) {
          const box = readout?.bounds?.() ?? bounds();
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
        // The tooltip's column scrub already draws one solid guide; a second dashed line on it reads as noise.
        const scrub = vLine?.parentElement?.querySelector?.(".axylo-scrub");
        if (vLine && scrub && scrub.getAttribute("display") !== "none")
          setAttr(vLine, "display", "none");
        else if (vLine) positionLine(vLine, x, x, top, bottom);
        if (hLine) positionLine(hLine, left, right, y, y);
      };

      const applyPointer = (clientX: number, clientY: number): void => {
        // While a hover carries datum coordinates the guide stays snapped there; the cursor is the fallback.
        if (gone || !svg || hoverActive) return;
        const box = bounds();
        place(clientX - box.left, clientY - box.top, false);
      };

      let pointer: ReturnType<typeof pointerFrame> | undefined;
      const move = (event: PointerEvent): void => {
        if (!gone) (pointer ??= pointerFrame(applyPointer, view)).move(event);
      };
      const freeGuide = (x: number, y: number): void => {
        if (!hoverActive) place(x, y, false);
      };

      const leave = (): void => {
        pointer?.cancel();
        hoverActive = false;
        hide();
      };

      const offResize = host.chart.on?.("resize", invalidateRect);
      // Only resize and scroll expire the rect: a render repaints inside the same box, and re-reading it there
      // would force a layout in the write phase.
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
          svg = host.svg ?? inner?.svg ?? null;
          if (!svg) return;
          svg.addEventListener("pointerleave", leave);
          readout = readouts.get(host);
          if (readout) {
            readout.guide = freeGuide;
            return;
          }
          const v = svg.ownerDocument.defaultView;
          view = v;
          svg.addEventListener("pointermove", move);
          if (v && typeof v.addEventListener === "function") {
            v.addEventListener("scroll", invalidateRect, { passive: true, capture: true });
            v.addEventListener("resize", invalidateRect, { passive: true });
          }
        },
        () => {},
      );

      return () => {
        if (gone) return;
        gone = true;
        pointer?.cancel();
        pointer = undefined;
        offResize?.();
        offHover?.();
        if (readout?.guide === freeGuide) delete readout.guide;
        if (!readout) {
          view?.removeEventListener?.("scroll", invalidateRect, true);
          view?.removeEventListener?.("resize", invalidateRect);
          svg?.removeEventListener("pointermove", move);
        }
        readout = undefined;
        view = null;
        svg?.removeEventListener("pointerleave", leave);
        vLine?.remove();
        hLine?.remove();
        vLine = hLine = svg = rect = inner = null;
        host = undefined as never;
      };
    },
  };
}
