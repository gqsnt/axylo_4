import type { PointerHost } from "../features/tooltip.js";
import { mountOf, svgNode } from "../shell/runtime.js";

type Cloud = {
  count: number;
  series: readonly { color?: string; paint?: string }[];
};

/** Leave the native readout and guide in charge of input, and keep the dense point highlight off SVG. */
export const cloudHover = {
  id: "cloud-hover",
  setup(host: PointerHost) {
    const inner = mountOf(host.chart)!;
    const { svg, hover } = inner;
    const { ownerDocument: doc, parentElement: stage } = svg;
    const view = doc.defaultView;
    if (!stage || !view?.getComputedStyle || !svg.after) return;
    let forced: MediaQueryList | undefined;
    let dark: MediaQueryList | undefined;
    let off: (() => void) | undefined;
    let ctx: CanvasRenderingContext2D | null | undefined;
    let paints: ReturnType<typeof styles> | undefined;
    let paintedScale = 0;
    let x = 0,
      y = 0,
      extent = 0;
    function clear() {
      if (extent) ctx!.clearRect(x - extent, y - extent, 2 * extent, 2 * extent);
      extent = 0;
    }

    function styles({ series }: Cloud) {
      const probe = svgNode(doc, "circle", {
        class: "axylo-hover-dot",
        visibility: "hidden",
        "stroke-width": 2,
      });
      svg.append(probe);
      const out = series.map(({ paint, color }) => {
        probe.setAttribute("fill", `var(--axylo-active,${paint ?? color})`);
        const { fill, stroke, strokeWidth, fillOpacity, strokeOpacity, opacity } =
          view!.getComputedStyle(probe);
        // Paint servers and independently translucent layers need the native SVG ring.
        if (fillOpacity !== strokeOpacity || /url\(/.test(fill + stroke)) return null;
        return [fill, stroke, parseFloat(strokeWidth) || 0, +fillOpacity * +opacity] as const;
      });
      probe.remove();
      return out;
    }

    const mount = inner as { hover: typeof hover };
    mount.hover = (index, detail, point) => {
      clear();
      const state = inner.state() as Cloud;
      const r = point?.r ?? 5;
      if (
        point &&
        index >= 0 &&
        state.count > 2_000 &&
        Number.isFinite(point.x + point.y + r) &&
        doc.activeElement !== svg &&
        !stage.matches(".axylo-pinned") &&
        !(forced ??= view.matchMedia?.("(forced-colors: active)"))?.matches
      ) {
        if (ctx === undefined) {
          const canvas = doc.createElement("canvas");
          ctx = canvas.getContext?.("2d") ?? null;
          if (ctx) {
            dark = view.matchMedia?.("(prefers-color-scheme: dark)");
            off = host.chart.on?.("render", () => {
              clear();
              paints = undefined;
            });
            canvas.className = "axylo-cloud-hover";
            canvas.setAttribute("aria-hidden", "true");
            canvas.style.cssText =
              "position:absolute;top:0;left:0;pointer-events:none;transform:translateZ(0)";
            svg.after(canvas);
          }
        }
        if (ctx) {
          const dpr = view.devicePixelRatio || 1;
          // A dark palette needs a refresh even when the pixel ratio stays fixed.
          const scale = dark?.matches ? -dpr : dpr;
          if (!paints || paintedScale !== scale) {
            paints = undefined;
            const { canvas } = ctx;
            const { width, height } = svg.viewBox.baseVal;
            if (width && height && width * height * dpr * dpr <= 16_777_216) {
              canvas.width = Math.ceil(width * dpr);
              canvas.height = Math.ceil(height * dpr);
              canvas.style.width = width + "px";
              canvas.style.height = height + "px";
              ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
              paintedScale = scale;
              paints = styles(state);
            }
          }
          const indexOfSeries = (detail?.point as { seriesIndex: number } | undefined)?.seriesIndex;
          const paint = paints?.[indexOfSeries ?? -1];
          if (paint) {
            const [fill, stroke, strokeWidth, alpha] = paint;
            ({ x, y } = point);
            extent = r + strokeWidth / 2 + 2;
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.globalAlpha = alpha;
            if (fill !== "none") {
              ctx.fillStyle = fill;
              ctx.fill();
            }
            if (strokeWidth && stroke !== "none") {
              ctx.strokeStyle = stroke;
              ctx.lineWidth = strokeWidth;
              ctx.stroke();
            }
            return hover(index, detail, null);
          }
        }
      }
      hover(index, detail, point);
    };
    return () => {
      off?.();
      mount.hover = hover;
      ctx?.canvas.remove();
    };
  },
} as const;
