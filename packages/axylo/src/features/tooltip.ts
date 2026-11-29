// axylo/features/tooltip: lazy pointer readout with rAF coalescing, cached rect, and zero forced layouts.
import type {
  ChartGeometry,
  FeaturePlugin,
  LookupIndex,
  LookupMode,
  ShellEvent,
  ShellHost,
} from "../shell/contracts.js";
import { lookupOf, readPointOf, svgOf } from "../shell/runtime.js";

export interface TooltipOptions {
  /** Text for a hit; defaults to the lookup's reader, else the chart driver's keyboard reading of the point. */
  readonly text?: (index: number) => string | null;
  /** Hits farther than this many pixels are ignored (default 40). */
  readonly radius?: number;
  /** Hit-test mode: 'auto' (default) resolves to host.defaultLookupMode ?? 'nearest'. */
  readonly mode?: "auto" | LookupMode;
}

export interface HoverDetail {
  readonly index: number;
  readonly px: number;
  readonly py: number;
  readonly label: string;
}

/** Structural host subset for pointer-driven features; installs on any chart's ShellHost. */
export interface PointerHost {
  readonly element: HTMLElement;
  readonly chart: {
    readonly ready: Promise<void>;
    readonly on?: (event: ShellEvent, listener: (detail: unknown) => void) => () => void;
  };
  // Kept for source compatibility with hosts typed against earlier releases; the stage comes from the handle.
  options(): unknown;
  readonly svg?: SVGSVGElement;
  readonly figure?: HTMLElement;
  readonly overlay?: () => SVGGElement;
  readonly lookup?: () => LookupIndex | null;
  readonly defaultLookupMode?: LookupMode;
  readonly geometry?: () => ChartGeometry | null;
  readonly emit?: (event: "view" | "hover", detail: unknown) => void;
}

type Readable = LookupIndex & { readonly read?: (index: number) => string | null };
type Rect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

export function tooltip(opts: TooltipOptions = {}): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      let svg: SVGSVGElement | null = null,
        tip: HTMLDivElement | null = null,
        view: Window | null = null,
        rect: Rect | null = null,
        rafId = 0,
        rafPending = false,
        hasPending = false,
        pendingX = 0,
        pendingY = 0,
        hovered = false,
        gone = false;
      const radius = opts.radius ?? 40;
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const invalidateRect = (): void => {
        rect = null;
      };
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", invalidateRect);

      const hideTip = (): void => {
        if (tip && !tip.hidden) tip.hidden = true;
      };
      const clearHover = (): void => {
        hideTip();
        if (hovered) {
          hovered = false;
          host.emit?.("hover", null);
        }
      };

      const apply = (clientX: number, clientY: number): void => {
        if (gone || !svg) return;
        let box = rect;
        if (!box) {
          box = svg.getBoundingClientRect();
          if (box.width > 0 || box.height > 0) rect = box;
        }
        const px = clientX - box.left,
          py = clientY - box.top;
        const lookup = (host.lookup ? host.lookup() : lookupOf(host as unknown as ShellHost)) as Readable | null;
        const hit = lookup?.hit(px, py, mode);
        // Custom text wins, then the lookup's own reader, then the driver's keyboard reading (every chart has one);
        // an explicit null from the first available reader still suppresses the tip.
        const label =
          hit && hit.distance <= radius
            ? opts.text
              ? opts.text(hit.index)
              : lookup?.read
                ? lookup.read(hit.index)
                : (readPointOf(host.chart, hit.index)?.text ?? null)
            : null;
        if (!label || !hit) {
          clearHover();
          return;
        }
        const figure = host.figure ?? svg.closest("figure") ?? host.element;
        if (!tip) {
          tip = svg.ownerDocument.createElement("div");
          tip.className = "axylo-tooltip";
          tip.setAttribute("role", "presentation");
          figure.append(tip);
        }
        if (tip.hidden) tip.hidden = false;
        if (tip.textContent !== label) tip.textContent = label;
        // Zero forced synchronous layouts: position strictly from the cached SVG box and estimated tip bounds
        // (never reading offsetWidth/offsetHeight or clientWidth/clientHeight after writing textContent).
        const fw = box.width;
        const fh = box.height;
        const maxW = fw > 0 ? Math.min(320, fw) : 320;
        const rawW = label.length * 8 + 20;
        const tw = Math.min(maxW, Math.max(80, rawW));
        const th = Math.max(1, Math.ceil(rawW / Math.max(80, maxW))) * 20 + 8;
        const leftPx = `${Math.max(0, Math.min(px + 12, Math.max(0, fw - tw)))}px`;
        const topPx = `${Math.max(0, Math.min(py - 28, Math.max(0, fh - th)))}px`;
        if (tip.style.left !== leftPx) tip.style.left = leftPx;
        if (tip.style.top !== topPx) tip.style.top = topPx;
        hovered = true;
        host.emit?.("hover", { index: hit.index, px, py, label } satisfies HoverDetail);
      };

      const move = (e: PointerEvent): void => {
        if (gone || !svg) return;
        if (!rafPending) {
          apply(e.clientX, e.clientY);
          const v = svg.ownerDocument.defaultView;
          if (typeof v?.requestAnimationFrame === "function") {
            rafPending = true;
            rafId = v.requestAnimationFrame(() => {
              rafPending = false;
              rafId = 0;
              if (hasPending) {
                hasPending = false;
                apply(pendingX, pendingY);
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
        if (rafPending) {
          svg?.ownerDocument.defaultView?.cancelAnimationFrame?.(rafId);
          rafPending = false;
          rafId = 0;
        }
        clearHover();
      };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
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
        if (view) {
          view.removeEventListener("scroll", invalidateRect, { capture: true });
          view.removeEventListener("resize", invalidateRect);
          view = null;
        }
        svg?.removeEventListener("pointermove", move);
        svg?.removeEventListener("pointerleave", leave);
        tip?.remove();
        svg = tip = rect = null;
      };
    },
  };
}
