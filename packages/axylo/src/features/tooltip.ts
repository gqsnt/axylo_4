// axylo/features/tooltip: lazy pointer readout with rAF coalescing and cached layout.
import type {
  ChartGeometry,
  FeaturePlugin,
  LookupIndex,
  LookupMode,
  ShellEvent,
} from "../shell/contracts.js";
import { hoverDetail, internalsOf } from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";
import { pointerFrame } from "./pointer-frame.js";

export interface TooltipOptions {
  /** Text for a hit; defaults to the lookup's reader, else the chart driver's keyboard reading of the point. */
  readonly text?: (index: number) => string | null;
  /** Hits farther than this many pixels are ignored (default 40; unlimited in 'x' mode so sparse lines still read). */
  readonly radius?: number;
  /** Hit-test mode: 'auto' (default) resolves to host.defaultLookupMode ?? 'nearest'. */
  readonly mode?: "auto" | LookupMode;
}

export interface HoverDetail {
  readonly index: number;
  readonly px: number;
  readonly py: number;
  readonly label: string;
  /** The driver's keyboard reading of the datum, when the chart is a live shell mount. */
  readonly reading?: unknown;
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
type Rect = {
  readonly left: number;
  readonly top: number;
  readonly sx: number;
  readonly sy: number;
};

export function tooltip(opts: TooltipOptions = {}): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      const inner = internalsOf(host.chart);
      let svg: SVGSVGElement | null = null,
        tip: HTMLDivElement | null = null,
        rect: Rect | null = null,
        gone = false,
        // The datum Escape dismissed; the tip stays hidden until the pointer reaches another one.
        dismissed = -1,
        current = -1,
        pinned = false,
        stage: HTMLElement | null = null,
        width = 0,
        height = 0,
        strip = true,
        tipWidth = 0,
        tipHeight = 0,
        anchorX = 0,
        anchorY = 0;
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      const setStageState = (showStrip = strip): void => {
        if (!stage) return;
        const cls = stage.getAttribute("class") ?? "";
        const next =
          cls.replace(/ axylo-(tip-strip|pinned)\b/g, "") +
          (showStrip ? " axylo-tip-strip" : "") +
          (pinned ? " axylo-pinned" : "");
        if (cls !== next) stage.setAttribute("class", next);
      };
      const place = (): void => {
        if (!tip) return;
        if (!tipWidth) {
          setStageState();
          // The width is intrinsic to the readout. Measure again when its content or available space changes.
          tipWidth = tip.offsetWidth;
          tipHeight = tip.offsetHeight;
        }
        const beside = (p: number, size: number, span: number): number =>
          Math.max(0, Math.min(span - size, p + 12 + size <= span ? p + 12 : p - 12 - size));
        // Property assignment through CSSOM works with style-src 'self'. The tooltip exists only after input.
        tip.style.transform = `translate(${strip ? 0 : beside(anchorX, tipWidth, width)}px,${beside(anchorY, tipHeight, height)}px)`;
      };
      const bounds = (): Rect => {
        const box = svg!.getBoundingClientRect();
        const w = svg!.clientWidth || box.width;
        const h = svg!.clientHeight || box.height;
        width = Math.min(w, stage?.clientWidth || w);
        height = Math.min(h, stage?.clientHeight || h);
        strip = width < 200 || height < 120;
        return (rect = {
          left: box.left,
          top: box.top,
          sx: box.width / w || 1,
          sy: box.height / h || 1,
        });
      };
      // A series the legend hid is not inspectable: its hit reads as no hit.
      const visibleHit = (index: number): boolean => {
        if (!hasHiddenSeries(host.chart)) return true;
        const at = (
          inner?.readPoint(index)?.point as { readonly seriesIndex?: unknown } | null | undefined
        )?.seriesIndex;
        return typeof at !== "number" || isSeriesVisible(host.chart, at);
      };
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      // A shell mount paints the hover mark and emits the unified payload itself; bare hosts get the event only.
      const mark = (index: number, label?: string, px?: number, py?: number): void => {
        if (inner) inner.hover(index, hoverDetail(inner, index, label, px, py));
        else host.emit?.("hover", label ? { index, px, py, label } : null);
      };
      // Only layout changes (resize, scroll) expire the rect; a resize already reads layout, so a pin re-places.
      const invalidateRect = (): void => {
        rect = null;
        tipWidth = 0;
        if (pinned) {
          bounds();
          place();
        }
      };
      const onRender = (): void => {
        // New data can retire the pinned datum; a pin must never describe a point that is gone.
        if (pinned && inner?.readPoint(current) === null) {
          pinned = false;
          setStageState();
          clearHover();
        }
        // A render or streamed append repaints inside the same box: re-reading geometry here would force a
        // layout in the write phase, and the cached rect, tip size and place all stay valid.
      };

      const clearHover = (): void => {
        if (tip && !tip.hidden) {
          tip.hidden = true;
          svg!.ownerDocument.removeEventListener?.("keydown", key);
          mark(-1);
        }
      };
      const apply = (clientX: number, clientY: number): void => {
        if (gone || !svg || pinned) return;
        const box = rect ?? bounds();
        const px = (clientX - box.left) / box.sx,
          py = (clientY - box.top) / box.sy;
        const lookup = host.lookup?.() as Readable | null | undefined;
        const hit = lookup?.hit(px, py, mode);
        // Custom text wins, then the lookup's own reader, then the driver's keyboard reading (every chart has one);
        // an explicit null from the first available reader still suppresses the tip.
        const label =
          hit && visibleHit(hit.index) && hit.distance <= radius
            ? opts.text
              ? opts.text(hit.index)
              : lookup?.read
                ? lookup.read(hit.index)
                : inner?.readPoint(hit.index)?.text
            : null;
        if (!label || !hit || hit.index === dismissed) {
          clearHover();
          return;
        }
        dismissed = -1;
        if (!tip) {
          tip = svg.ownerDocument.createElement("div");
          tip.className = "axylo-tooltip";
          tip.setAttribute("role", "presentation");
          // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
          tip.addEventListener("pointerleave", leave);
          stage?.append(tip);
        }
        // Leave a stable route through the gap between the pointer and the readout.
        if (tip.hidden || current !== hit.index || Math.hypot(px - anchorX, py - anchorY) > 18) {
          anchorX = px;
          anchorY = py;
        }
        current = hit.index;
        tip.hidden = false;
        // Escape anywhere dismisses an open tip (WCAG 1.4.13), so the document listener lives only while it shows.
        svg.ownerDocument.addEventListener?.("keydown", key);
        if (tip.textContent !== label) {
          tip.textContent = label;
          tipWidth = 0;
        }
        place();
        mark(hit.index, label, px, py);
      };

      const pointer = pointerFrame(apply, () => svg?.ownerDocument.defaultView);

      const leave = (e: PointerEvent): void => {
        pointer.cancel();
        if (!pinned && e.relatedTarget !== tip && e.relatedTarget !== svg) clearHover();
      };
      const key = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || !tip || tip.hidden) return;
        dismissed = current;
        pointer.cancel();
        clearHover();
        // Unpinning hands the keyboard back to the chart, so arrow keys continue from the reading focus.
        if (pinned) {
          pinned = false;
          setStageState();
          svg!.focus?.();
        }
      };
      // Click pins the active datum; a second click releases it and the readout follows the pointer again.
      const click = (): void => {
        if (!tip || tip.hidden) return;
        pinned = !pinned;
        setStageState();
      };
      // Touch and pen have no hover: a tap inspects, without preventDefault, so the page still scrolls.
      const tap = (e: PointerEvent): void => {
        if (e.pointerType !== "mouse") apply(e.clientX, e.clientY);
      };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
      // One table for attach and detach, so the two cannot drift apart.
      const listeners: readonly (readonly [string, EventListener])[] = [
        ["pointermove", pointer.move as EventListener],
        ["pointerleave", leave as EventListener],
        ["pointerdown", tap as EventListener],
        ["keydown", key as EventListener],
        ["click", click],
      ];
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", onRender);
      const viewListeners = [
        ["scroll", true],
        ["resize", false],
      ] as const;

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? inner?.svg ?? null;
          if (!svg) return;
          stage = svg.parentElement ?? host.figure ?? host.element;
          for (const [type, listener] of listeners) svg.addEventListener(type, listener);
          const v = svg.ownerDocument.defaultView;
          for (const [type, capture] of viewListeners)
            v?.addEventListener?.(type, invalidateRect, { passive: true, capture });
        },
        () => {},
      );

      return () => {
        gone = true;
        pointer.cancel();
        offResize?.();
        offRender?.();
        const v = svg?.ownerDocument.defaultView;
        for (const [type, capture] of viewListeners)
          v?.removeEventListener?.(type, invalidateRect, capture);
        for (const [type, listener] of listeners) svg?.removeEventListener(type, listener);
        pinned = false;
        setStageState(false);
        clearHover();
        tip?.remove();
        svg = tip = rect = stage = null;
      };
    },
  };
}
