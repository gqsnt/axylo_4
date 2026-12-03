// axylo/features/crosshair: transient SVG crosshair lines in the shell overlay, synced to hover or pointermove.
import type { FeaturePlugin } from "../shell/contracts.js";
import { guideLayer, internalsOf } from "../shell/runtime.js";
import type { PointerHost } from "./tooltip.js";
import {
  guideLine,
  pointerFrame,
  positionGuide,
  readouts,
  type PointerReadout,
} from "./pointer-frame.js";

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

function makeLine(overlay: SVGElement, vertical: boolean) {
  const node = guideLine(overlay.ownerDocument, "axylo-crosshair", {
    "stroke-dasharray": "3 3",
    "pointer-events": "none",
  });
  overlay.append(node);
  let shown = true;
  return {
    node,
    place: positionGuide(node, vertical),
    show(visible: boolean): void {
      if (shown === visible) return;
      shown = visible;
      if (visible) node.removeAttribute("display");
      else node.setAttribute("display", "none");
    },
  };
}

export function crosshair(
  opts: CrosshairOptions = {},
): FeaturePlugin<PointerHost, void, "crosshair"> {
  return {
    id: "crosshair",
    setup(host) {
      const inner = internalsOf(host.chart);
      const cartesian = !NON_CARTESIAN.test(inner?.kind ?? "");
      let readout: PointerReadout | undefined;
      const axis = opts.axis ?? "x";
      let svg: SVGSVGElement | null = null,
        view: Window | null = null,
        vLine: ReturnType<typeof makeLine> | undefined,
        hLine: ReturnType<typeof makeLine> | undefined,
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
        vLine?.show(false);
        hLine?.show(false);
      };

      const place = (px: number, py: number, clampToPlot: boolean): void => {
        if (gone || !cartesian) return;
        const plot = host.geometry?.()?.plot;
        const box = plot ?? (svg && (readout?.bounds?.() ?? bounds()));
        if (!box || !(box.width > 0 && box.height > 0)) return hide();
        const left = plot?.left ?? 0,
          top = plot?.top ?? 0;
        const { width, height } = box;
        const right = left + width,
          bottom = top + height;
        if (!clampToPlot && (px < left || px > right || py < top || py > bottom)) {
          if (!hoverActive) hide();
          return;
        }
        if (!vLine && !hLine) {
          const overlay = inner ? guideLayer(inner)() : host.overlay?.();
          if (!overlay) return;
          if (axis !== "y") vLine = makeLine(overlay, true);
          if (axis !== "x") hLine = makeLine(overlay, false);
        }
        const x = Math.min(right, Math.max(left, px));
        const y = Math.min(bottom, Math.max(top, py));
        // The tooltip's column scrub already draws one solid guide; a second dashed line on it reads as noise.
        const scrubbing = !!readout?.scrubbing;
        vLine?.show(!scrubbing);
        if (!scrubbing) vLine?.place(x, top, bottom);
        hLine?.show(true);
        hLine?.place(y, left, right);
      };

      const applyPointer = (clientX: number, clientY: number): void => {
        // While a hover carries datum coordinates the guide stays snapped there; the cursor is the fallback.
        if (gone || !svg || hoverActive) return;
        const box = bounds();
        place(clientX - box.left, clientY - box.top, false);
      };

      let pointer: ReturnType<typeof pointerFrame> | undefined;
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
        if (typeof x === "number" && typeof y === "number" && Number.isFinite(x + y)) {
          hoverActive = true;
          place(x, y, true);
        } else {
          hoverActive = false;
          hide();
        }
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
          pointer = pointerFrame(applyPointer, () => svg?.ownerDocument.defaultView);
          svg.addEventListener("pointermove", pointer.move);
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
        pointer?.cancel();
        offResize?.();
        offHover?.();
        if (view) {
          view.removeEventListener("scroll", invalidateRect, { capture: true });
          view.removeEventListener("resize", invalidateRect);
          view = null;
        }
        if (readout) delete readout.guide;
        if (pointer) svg?.removeEventListener("pointermove", pointer.move);
        svg?.removeEventListener("pointerleave", leave);
        vLine?.node.remove();
        hLine?.node.remove();
      };
    },
  };
}
