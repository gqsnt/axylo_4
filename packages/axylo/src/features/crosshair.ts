// axylo/features/crosshair: transient SVG guides for standalone and paired pointer input.
import type { FeaturePlugin } from "../shell/contracts.js";
import { internalsOf, setAttr } from "../shell/runtime.js";
import type { PointerHost } from "./tooltip.js";
import {
  drawGuide,
  guideLayer,
  makeGuide,
  pointerFrame,
  readouts,
  watchPosition,
  type PointerReadout,
  listen,
} from "./pointer-frame.js";

const NON_CARTESIAN =
  /^(donut|pie|sunburst|icicle|radar|polarBar|gauge|sankey|chord|graph|funnel|choropleth|tree(map)?|bullet|parallel)$/;

export interface CrosshairOptions {
  /** Which guideline(s) to draw: 'x' (vertical, default), 'y' (horizontal), or 'both'. */
  readonly axis?: "x" | "y" | "both";
  /** Follow the datum's coordinates instead of the pointer when the reading supplies both. */
  readonly snap?: boolean;
}

export function crosshair(
  opts: CrosshairOptions = {},
): FeaturePlugin<PointerHost, void, "crosshair"> {
  return {
    id: "crosshair",
    setup(host) {
      const inner = internalsOf(host.chart);
      if (NON_CARTESIAN.test(inner?.kind ?? "")) return;
      let svg = host.svg ?? inner?.svg;
      let vertical: SVGLineElement | undefined, horizontal: SVGLineElement | undefined;
      let rect: DOMRect | undefined, readout: PointerReadout | undefined;
      let off: (() => void) | undefined, unwatch: (() => void) | undefined;
      let pointer: ReturnType<typeof pointerFrame> | undefined;
      let hovered = false,
        gone = false;
      const expire = () => {
        rect = undefined;
      };
      const bounds = () => (rect ??= svg!.getBoundingClientRect());
      const hide = () => {
        if (vertical) setAttr(vertical, "display", "none");
        if (horizontal) setAttr(horizontal, "display", "none");
      };
      const place = (x: number, y: number, snap: boolean) => {
        const plot = host.geometry?.()?.plot;
        const box = plot ?? (svg && bounds());
        if (!box || !(box.width > 0 && box.height > 0)) {
          hide();
          return;
        }
        const left = plot?.left ?? 0,
          top = plot?.top ?? 0;
        const right = left + box.width,
          bottom = top + box.height;
        if (!snap && (x < left || x > right || y < top || y > bottom)) {
          hide();
          return;
        }
        if (!vertical && !horizontal) {
          const layer = inner ? guideLayer(inner) : host.overlay?.();
          if (!layer) return;
          if (opts.axis !== "y") vertical = makeGuide(layer);
          if (opts.axis === "y" || opts.axis === "both") horizontal = makeGuide(layer);
        }
        x = Math.max(left, Math.min(right, x));
        y = Math.max(top, Math.min(bottom, y));
        if (vertical) drawGuide(vertical, x, x, top, bottom, true);
        if (horizontal) drawGuide(horizontal, left, right, y, y);
      };
      const free = (x: number, y: number) => {
        if (!hovered) place(x, y, false);
      };
      const leave = () => {
        pointer?.cancel();
        hovered = false;
        hide();
      };
      const offResize = host.chart.on?.("resize", expire);
      const offHover = host.chart.on?.("hover", (detail) => {
        const d = detail as { px?: number; py?: number; fx?: number; fy?: number } | null;
        const x = (opts.snap ? d?.fx : undefined) ?? d?.px;
        const y = (opts.snap ? d?.fy : undefined) ?? d?.py;
        hovered = Number.isFinite(x! + y!);
        if (hovered) place(x!, y!, true);
        else hide();
      });
      host.chart.ready.then(
        () => {
          if (gone) return;
          readout = readouts.get(host);
          if (readout) {
            readout.guide = free;
            readout.leave = leave;
            return;
          }
          svg ??= host.svg;
          if (!svg) return;
          const view = svg.ownerDocument.defaultView;
          off = listen(svg, {
            pointermove(e) {
              if (!pointer) {
                unwatch = watchPosition(view, expire);
                pointer = pointerFrame(
                  (x, y) => {
                    const b = bounds();
                    free(x - b.left, y - b.top);
                  },
                  () => view,
                );
              }
              pointer.move(e);
            },
            pointerleave: leave,
          });
        },
        () => {},
      );
      return () => {
        gone = true;
        leave();
        unwatch?.();
        off?.();
        offResize?.();
        offHover?.();
        if (readout) readout.guide = readout.leave = undefined;
        vertical?.remove();
        horizontal?.remove();
      };
    },
  };
}
