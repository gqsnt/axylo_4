// axylo/features/brush: pointer selection and brush-to-zoom overlay in the shell's transient layer.
import type { ChartGeometry, DiagnosticSink, FeaturePlugin, PlotRect, ShellEvent } from "../shell/contracts.js";
import { svgOf } from "../shell/runtime.js";
import { committedLineData } from "./committed.js";

const SVG_NS = "http://www.w3.org/2000/svg";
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

type Rect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

const setAttr = (el: Element, k: string, v: string): void => {
  if (el.getAttribute(k) !== v) el.setAttribute(k, v);
};

function normalizePair(p: readonly [number, number] | undefined): readonly [number, number] | undefined {
  if (!p || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || p[0] === p[1]) return undefined;
  return p[0] < p[1] ? [p[0], p[1]] : [p[1], p[0]];
}

function projectX(geom: ChartGeometry | null, plot: PlotRect, value: number): number {
  if (geom?.projectX) return geom.projectX(value);
  if (geom?.xDomain) {
    const [x0, x1] = geom.xDomain;
    return plot.left + ((value - x0) / (x1 - x0)) * plot.width;
  }
  return value;
}

function invertX(geom: ChartGeometry | null, plot: PlotRect, px: number): number {
  if (geom?.invertX) return geom.invertX(px);
  if (geom?.xDomain) {
    const [x0, x1] = geom.xDomain;
    return x0 + ((px - plot.left) / (plot.width || 1)) * (x1 - x0);
  }
  return px;
}

function projectY(geom: ChartGeometry | null, plot: PlotRect, value: number): number {
  if (geom?.projectY) return geom.projectY(value);
  if (geom?.yDomain) {
    const [y0, y1] = geom.yDomain;
    return plot.top + plot.height - ((value - y0) / (y1 - y0)) * plot.height;
  }
  return value;
}

function invertY(geom: ChartGeometry | null, plot: PlotRect, py: number): number {
  if (geom?.invertY) return geom.invertY(py);
  if (geom?.yDomain) {
    const [y0, y1] = geom.yDomain;
    return y0 + ((plot.top + plot.height - py) / (plot.height || 1)) * (y1 - y0);
  }
  return py;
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
        view: Window | null = null,
        rectEl: SVGRectElement | null = null,
        boxCache: Rect | null = null,
        current: BrushRange | null = null,
        drag: { id: number; x0: number; y0: number; x1: number; y1: number; plot: PlotRect; box: Rect } | null = null,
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
        const b = box ?? (svg ? getBox() : { left: 0, top: 0, width: 1, height: 1 });
        return { left: 0, top: 0, width: b.width || 1, height: b.height || 1 };
      };

      const ensureRect = (): SVGRectElement | null => {
        if (rectEl) return rectEl;
        const overlay = host.overlay?.();
        const doc = overlay?.ownerDocument ?? svg?.ownerDocument ?? host.element.ownerDocument;
        if (!overlay || !doc) return null;
        rectEl = doc.createElementNS(SVG_NS, "rect") as SVGRectElement;
        rectEl.setAttribute("class", "axylo-brush");
        rectEl.setAttribute("data-axylo-transient", "1");
        rectEl.setAttribute("fill", FOCUS);
        rectEl.setAttribute("fill-opacity", "0.14");
        rectEl.setAttribute("stroke", FOCUS);
        rectEl.setAttribute("stroke-width", "1");
        rectEl.setAttribute("pointer-events", "none");
        rectEl.setAttribute("display", "none");
        overlay.append(rectEl);
        return rectEl;
      };

      const hideRect = (): void => {
        if (rectEl) setAttr(rectEl, "display", "none");
      };

      const paintPixels = (plot: PlotRect, x0: number, y0: number, x1: number, y1: number): void => {
        const el = ensureRect();
        if (!el) return;
        const rx = wantX ? Math.min(x0, x1) : plot.left;
        const rw = wantX ? Math.abs(x1 - x0) : plot.width;
        const ry = wantY ? Math.min(y0, y1) : plot.top;
        const rh = wantY ? Math.abs(y1 - y0) : plot.height;
        setAttr(el, "x", String(rx));
        setAttr(el, "y", String(ry));
        setAttr(el, "width", String(rw));
        setAttr(el, "height", String(rh));
        if (el.hasAttribute("display")) el.removeAttribute("display");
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
        const x0 = r.x ? clamp(projectX(geom, plot, r.x[0]), plot.left, plot.left + plot.width) : plot.left;
        const x1 = r.x ? clamp(projectX(geom, plot, r.x[1]), plot.left, plot.left + plot.width) : plot.left + plot.width;
        const y0 = r.y ? clamp(projectY(geom, plot, r.y[0]), plot.top, plot.top + plot.height) : plot.top;
        const y1 = r.y ? clamp(projectY(geom, plot, r.y[1]), plot.top, plot.top + plot.height) : plot.top + plot.height;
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
        if (!svg || gone || ((host.chart as { zoom?: unknown }).zoom && e.shiftKey)) return;
        const box = getBox();
        const plot = plotOf(box);
        const px = clamp(e.clientX - box.left, plot.left, plot.left + plot.width);
        const py = clamp(e.clientY - box.top, plot.top, plot.top + plot.height);
        const id = e.pointerId ?? 0;
        if (e.pointerId !== undefined) {
          try {
            svg.setPointerCapture?.(e.pointerId);
          } catch {
            // Synthetic pointer events cannot be captured by the browser.
          }
        }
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
        if (e.pointerId !== undefined) {
          try {
            svg?.releasePointerCapture?.(e.pointerId);
          } catch {
            // Ignore uncaptured pointer release.
          }
        }
        const dx = Math.abs(active.x1 - active.x0);
        const dy = Math.abs(active.y1 - active.y0);
        const tooSmall = (wantX && dx < 2) || (wantY && dy < 2);
        if (cancelled || tooSmall) {
          hideRect();
          if (current !== null) notify(null);
          return;
        }
        const geom = host.geometry?.() ?? null;
        if (mode === "zoom" && ((wantX && !geom?.xDomain && !geom?.invertX) || (wantY && !geom?.yDomain && !geom?.invertY))) {
          hideRect();
          host.sink?.report(
            __DEV__
              ? { code: "AX199", severity: "warning", field: "brush", message: "Brush zoom requires a cartesian chart with numeric axis geometry." }
              : { code: "AX199", severity: "warning", field: "brush" },
          );
          return;
        }
        const x = wantX ? normalizePair([invertX(geom, active.plot, active.x0), invertX(geom, active.plot, active.x1)]) : undefined;
        const y = wantY ? normalizePair([invertY(geom, active.plot, active.y0), invertY(geom, active.plot, active.y1)]) : undefined;
        if ((wantX && !x) || (wantY && !y)) {
          hideRect();
          return;
        }
        const next: BrushRange = { ...(x ? { x } : {}), ...(y ? { y } : {}) };
        if (mode === "zoom") {
          hideRect();
          notify(next);
          if (gone) return;
          if (x && !y) {
            if (!host.viewFast?.(x)) {
              const o = host.options() as Record<string, unknown>;
              const data = committedLineData(host.chart);
              (host.chart.update as (u: unknown) => void)(data ? { ...o, data, xDomain: x } : { ...o, xDomain: x });
              host.emit?.("view", x);
            }
          } else {
            const o = host.options() as Record<string, unknown>;
            const data = committedLineData(host.chart);
            (host.chart.update as (u: unknown) => void)({
              ...o,
              ...(data ? { data } : {}),
              ...(x ? { xDomain: x } : {}),
              ...(y ? { yDomain: y } : {}),
            });
            host.emit?.("view", x ?? null);
          }
        } else {
          paintPixels(active.plot, active.x0, active.y0, active.x1, active.y1);
          notify(next);
        }
      };

      const up = (e: PointerEvent): void => endDrag(e, false);
      const cancel = (e: PointerEvent): void => endDrag(e, true);

      const keydown = (e: KeyboardEvent): void => {
        if (e.key !== "Escape") return;
        if (!drag && current === null) return;
        e.preventDefault?.();
        drag = null;
        hideRect();
        if (current !== null) notify(null);
      };

      const offResize = host.chart.on?.("resize", invalidateBox);
      // Box stays cached across renders: only layout movement (resize/scroll) can shift it.
      const offRender = host.chart.on?.("render", () => {
        if (current && !drag && mode === "select") paintRange(current);
      });

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          svg.addEventListener("pointerdown", down);
          svg.addEventListener("pointermove", move);
          svg.addEventListener("pointerup", up);
          svg.addEventListener("pointercancel", cancel);
          // Lost capture before pointerup cancels the preview; endDrag is a no-op once drag is null.
          svg.addEventListener("lostpointercapture", cancel);
          svg.addEventListener("keydown", keydown);
          const v = svg.ownerDocument.defaultView;
          if (v && typeof v.addEventListener === "function") {
            view = v;
            view.addEventListener("scroll", invalidateBox, { passive: true, capture: true });
            view.addEventListener("resize", invalidateBox, { passive: true });
          }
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
          if (view) {
            view.removeEventListener("scroll", invalidateBox, { capture: true });
            view.removeEventListener("resize", invalidateBox);
            view = null;
          }
          svg?.removeEventListener("pointerdown", down);
          svg?.removeEventListener("pointermove", move);
          svg?.removeEventListener("pointerup", up);
          svg?.removeEventListener("pointercancel", cancel);
          svg?.removeEventListener("lostpointercapture", cancel);
          svg?.removeEventListener("keydown", keydown);
          rectEl?.remove();
          rectEl = svg = boxCache = null;
        },
      };
    },
  };
}
