// axylo/features/brush: pointer selection and brush-to-zoom overlay in the shell's transient layer.
import type {
  ChartGeometry,
  DiagnosticSink,
  FeaturePlugin,
  PlotRect,
  ShellEvent,
} from "../shell/contracts.js";
import { setAttr, setAttrs, svgNode, svgOf } from "../shell/runtime.js";
import { committedLineData } from "./committed.js";
import { project, type Domain } from "../charts/cartesian-core.js";

import { announceView, capturePointer, listen, watchPosition } from "./pointer-frame.js";
const FOCUS = "var(--axylo-focus, var(--axylo-default-focus, #1f5fcc))";

export interface BrushRange {
  readonly x?: readonly [number, number];
  readonly y?: readonly [number, number];
}

export interface BrushOptions {
  /** Which axis(es) to brush: 'x' (default), 'y', or 'xy'. */
  readonly axis?: "x" | "y" | "xy";
  /** 'select' keeps the shaded selection (default); 'zoom' applies the brushed range to the chart domain on release. */
  readonly mode?: "select" | "zoom";
  /** Called whenever the active brush range changes or is cleared. */
  readonly onChange?: (range: BrushRange | null) => void;
}

export interface BrushCapability {
  range(): BrushRange | null;
  setRange(range: BrushRange | null): void;
  clear(): void;
  onRange(listener: (range: BrushRange | null) => void): () => void;
}

export interface BrushHost {
  readonly element: HTMLElement;
  readonly chart: {
    readonly ready: Promise<void>;
    readonly update: (options: never) => void;
    readonly on?: (event: ShellEvent, listener: (detail: unknown) => void) => () => void;
  };
  options(): unknown;
  readonly sink?: DiagnosticSink;
  readonly svg?: SVGSVGElement;
  readonly overlay?: () => SVGGElement;
  readonly geometry?: () => ChartGeometry | null;
  readonly viewFast?: (domain: readonly [number, number]) => boolean;
  readonly emit?: (event: "view" | "hover", detail: unknown) => void;
}

type Rect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function normalizePair(
  p: readonly [number, number] | undefined,
): readonly [number, number] | undefined {
  if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] === p[1]) return undefined;
  return p[0] < p[1] ? [p[0], p[1]] : [p[1], p[0]];
}

function invert(value: number, domain: Domain | undefined, start: number, span: number): number {
  return domain ? domain[0] + ((value - start) / span) * (domain[1] - domain[0]) : value;
}

export function brush(opts: BrushOptions = {}): FeaturePlugin<BrushHost, BrushCapability, "brush"> {
  return {
    id: "brush",
    setup(host) {
      const axis = opts.axis ?? "x";
      const mode = opts.mode ?? "select";
      const wantX = axis === "x" || axis === "xy";
      const wantY = axis === "y" || axis === "xy";
      const rangeListeners = new Set<(range: BrushRange | null) => void>();

      let svg: SVGSVGElement | null = null,
        offPosition: (() => void) | undefined,
        offInput: (() => void) | undefined,
        rectEl: SVGRectElement | null = null,
        boxCache: Rect | null = null,
        current: BrushRange | null = null,
        drag: {
          id: number;
          x0: number;
          y0: number;
          x1: number;
          y1: number;
          plot: PlotRect;
          box: Rect;
        } | null = null,
        gone = false;

      const invalidateBox = (): void => {
        boxCache = null;
      };

      const getBox = (): Rect => {
        if (boxCache) return boxCache;
        const b = svg!.getBoundingClientRect();
        if (b.width > 0 || b.height > 0) boxCache = b;
        return b;
      };

      const plotOf = (box?: Rect): PlotRect => {
        const g = host.geometry?.();
        if (g?.plot) return g.plot;
        const b = box ?? (svg ? getBox() : null);
        return { left: 0, top: 0, width: b?.width || 1, height: b?.height || 1 };
      };

      const ensureRect = (): SVGRectElement | null => {
        if (rectEl) return rectEl;
        const overlay = host.overlay?.();
        if (!overlay) return null;
        rectEl = svgNode(overlay.ownerDocument, "rect", {
          class: "axylo-brush",
          "data-axylo-transient": 1,
          fill: FOCUS,
          "fill-opacity": 0.14,
          stroke: FOCUS,
          "stroke-width": 1,
          "pointer-events": "none",
          display: "none",
        });
        overlay.append(rectEl);
        return rectEl;
      };

      const hideRect = (): void => {
        if (rectEl) setAttr(rectEl, "display", "none");
      };

      const paintPixels = (
        plot: PlotRect,
        x0: number,
        y0: number,
        x1: number,
        y1: number,
      ): void => {
        const el = ensureRect();
        if (!el) return;
        setAttrs(el, {
          x: wantX ? Math.min(x0, x1) : plot.left,
          y: wantY ? Math.min(y0, y1) : plot.top,
          width: wantX ? Math.abs(x1 - x0) : plot.width,
          height: wantY ? Math.abs(y1 - y0) : plot.height,
          display: null,
        });
      };

      const paintRange = (r: BrushRange | null): void => {
        if (!r || mode === "zoom") {
          hideRect();
          return;
        }
        const geom = host.geometry?.() ?? null;
        const plot = geom?.plot ?? (svg ? plotOf() : null);
        if (!plot) {
          hideRect();
          return;
        }
        const { left, top, width, height } = plot;
        const right = left + width,
          bottom = top + height;
        const px = (value: number) =>
          clamp(
            geom?.projectX?.(value) ??
              (geom?.xDomain ? project(value, geom.xDomain, left, width) : value),
            left,
            right,
          );
        const py = (value: number) =>
          clamp(
            geom?.projectY?.(value) ??
              (geom?.yDomain ? project(value, geom.yDomain, bottom, -height) : value),
            top,
            bottom,
          );
        const x0 = r.x ? px(r.x[0]) : left,
          x1 = r.x ? px(r.x[1]) : right;
        const y0 = r.y ? py(r.y[0]) : top,
          y1 = r.y ? py(r.y[1]) : bottom;
        paintPixels(plot, x0, y0, x1, y1);
      };

      const notify = (next: BrushRange | null): void => {
        if (gone) return;
        current = next;
        opts.onChange?.(next);
        for (const cb of [...rangeListeners]) cb(next);
      };

      const setRange = (next: BrushRange | null): void => {
        if (gone) return;
        if (!next) {
          hideRect();
          notify(null);
          return;
        }
        const x = wantX ? normalizePair(next.x) : undefined;
        const y = wantY ? normalizePair(next.y) : undefined;
        if ((wantX && !x) || (wantY && !y)) return;
        const normalized: BrushRange = { ...(x ? { x } : {}), ...(y ? { y } : {}) };
        paintRange(normalized);
        notify(normalized);
      };

      const down = (e: PointerEvent): void => {
        // Shift+drag belongs to zoom() pan when both are mounted, so only one feature captures the pointer.
        // A secondary button opens the context menu, which takes the pointerup with it: its drag would never
        // end, and where the release does arrive it would clear the selection as an empty click.
        if (!svg || gone || e.button || ((host.chart as { zoom?: unknown }).zoom && e.shiftKey))
          return;
        const box = getBox();
        const plot = plotOf(box);
        const px = clamp(e.clientX - box.left, plot.left, plot.left + plot.width);
        const py = clamp(e.clientY - box.top, plot.top, plot.top + plot.height);
        const id = e.pointerId ?? 0;
        capturePointer(svg, e.pointerId);
        drag = { id, x0: px, y0: py, x1: px, y1: py, plot, box };
      };

      const move = (e: PointerEvent): void => {
        if (!drag) return;
        const id = e.pointerId ?? 0;
        if (id !== drag.id) return;
        const { plot, box } = drag;
        drag.x1 = clamp(e.clientX - box.left, plot.left, plot.left + plot.width);
        drag.y1 = clamp(e.clientY - box.top, plot.top, plot.top + plot.height);
        paintPixels(plot, drag.x0, drag.y0, drag.x1, drag.y1);
      };

      const endDrag = (e: PointerEvent, cancelled: boolean): void => {
        if (!drag) return;
        const id = e.pointerId ?? 0;
        if (id !== drag.id) return;
        const active = drag;
        drag = null;
        if (e.type !== "lostpointercapture") capturePointer(svg, e.pointerId, true);
        const dx = Math.abs(active.x1 - active.x0);
        const dy = Math.abs(active.y1 - active.y0);
        const tooSmall = (wantX && dx < 2) || (wantY && dy < 2);
        if (cancelled || tooSmall) {
          hideRect();
          if (current !== null) notify(null);
          return;
        }
        const geom = host.geometry?.() ?? null;
        if (
          mode === "zoom" &&
          ((wantX && !geom?.xDomain && !geom?.invertX) ||
            (wantY && !geom?.yDomain && !geom?.invertY))
        ) {
          hideRect();
          host.sink?.report(
            __DEV__
              ? {
                  code: "AX199",
                  severity: "warning",
                  field: "brush",
                  message: "Brush zoom requires a cartesian chart with numeric axis geometry.",
                }
              : { code: "AX199", severity: "warning", field: "brush" },
          );
          return;
        }
        const { left, top, width, height } = active.plot;
        const xOf = (px: number) =>
          geom?.invertX?.(px) ?? invert(px, geom?.xDomain, left, width || 1);
        const yOf = (py: number) =>
          geom?.invertY?.(py) ?? invert(py, geom?.yDomain, top + height, -(height || 1));
        const x = wantX ? normalizePair([xOf(active.x0), xOf(active.x1)]) : undefined;
        const y = wantY ? normalizePair([yOf(active.y0), yOf(active.y1)]) : undefined;
        if ((wantX && !x) || (wantY && !y)) {
          hideRect();
          return;
        }
        const next: BrushRange = { ...(x ? { x } : {}), ...(y ? { y } : {}) };
        if (mode === "zoom") {
          hideRect();
          notify(next);
          if (gone || (x && !y && host.viewFast?.(x))) return;
          const options = host.options() as Record<string, unknown>;
          const data = committedLineData(host.chart);
          (host.chart.update as (u: unknown) => void)({
            ...options,
            ...(data && { data }),
            ...(x && { xDomain: x }),
            ...(y && { yDomain: y }),
          });
          host.emit?.("view", x ?? null);
        } else {
          paintPixels(active.plot, active.x0, active.y0, active.x1, active.y1);
          notify(next);
        }
      };

      const up = (e: PointerEvent): void => endDrag(e, false);
      const cancel = (e: PointerEvent): void => endDrag(e, true);
      // A menu opened mid-drag (Ctrl+click on macOS is a primary button) keeps the release for itself: only
      // the preview goes, the selection the reader already made stays.
      const menu = (): void => {
        if (!drag) return;
        const { id } = drag;
        drag = null;
        capturePointer(svg, id, true);
        if (current && mode === "select") paintRange(current);
        else hideRect();
      };

      const keydown = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || (!drag && current === null)) return;
        e.preventDefault?.();
        const active = drag;
        drag = null;
        capturePointer(svg, active?.id, true);
        hideRect();
        if (current === null) return;
        notify(null);
        // The cleared filter is otherwise silent to a screen reader; the chart's polite region carries it.
        announceView(svg, "Selection cleared");
      };

      // A drag's pixels belong to the plot it started on; once the plot resizes they no longer invert to what
      // the reader saw, so the gesture ends like a menu interruption and the earlier selection stays.
      const offResize = host.chart.on?.("resize", () => {
        invalidateBox();
        menu();
      });
      // Box stays cached across renders: only layout movement (resize/scroll) can shift it.
      const offRender = host.chart.on?.("render", () => {
        if (current && !drag && mode === "select") paintRange(current);
      });

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          offInput = listen(svg, {
            pointerdown: down,
            pointermove: move,
            pointerup: up,
            pointercancel: cancel,
            // A capture lost before pointerup cancels the preview.
            lostpointercapture: cancel,
            contextmenu: menu,
            keydown,
          });
          offPosition = watchPosition(svg.ownerDocument.defaultView, invalidateBox);
          if (current && mode === "select") paintRange(current);
        },
        () => {},
      );

      const capability: BrushCapability = {
        range: () => current,
        setRange,
        clear: () => setRange(null),
        onRange(listener) {
          if (gone) return () => {};
          rangeListeners.add(listener);
          return () => {
            rangeListeners.delete(listener);
          };
        },
      };

      return {
        capability,
        cleanup() {
          gone = true;
          drag = null;
          current = null;
          rangeListeners.clear();
          offResize?.();
          offRender?.();
          offPosition?.();
          offInput?.();
          rectEl?.remove();
          rectEl = svg = boxCache = null;
        },
      };
    },
  };
}
