// axylo/features/tooltip: lazy pointer readout with rAF coalescing, cached rect, and zero forced layouts.
import type {
  ChartGeometry,
  FeaturePlugin,
  LookupIndex,
  LookupMode,
  ShellEvent,
  ShellHost,
} from "../shell/contracts.js";
import { hoverDetail, internalsOf, lookupOf, readPointOf, svgOf } from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";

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
        gone = false,
        // The datum Escape dismissed; the tip stays hidden until the pointer reaches another one.
        dismissed = -1,
        current = -1,
        // The datum a click pinned; while >= 0 the readout ignores pointer moves and leaves.
        pinned = -1,
        dockEl: HTMLElement | null = null,
        dock = "",
        docked = "";
      adoptFeelCss(host.element.ownerDocument, AXYLO_FEEL_READOUT_CSS);
      // The readout is docked by classes on its parent (the stage), never by inline left/top: strict CSP
      // forbids style=, and the tip's own class stays exactly "axylo-tooltip" for existing selectors.
      const applyDock = (): void => {
        const next = dock + (pinned >= 0 ? " axylo-pinned" : "");
        if (!dockEl || next === docked) return;
        docked = next;
        const base = String(dockEl.className ?? "").replace(/\s*axylo-(tip-[a-z]+|pinned)/g, "");
        dockEl.className = next ? (base ? base + " " : "") + next : base;
      };
      // A series the legend hid is not inspectable: its hit reads as no hit.
      const hiddenHit = (index: number): boolean => {
        if (!hasHiddenSeries(host.chart)) return false;
        const at = (readPointOf(host.chart, index)?.point as { readonly seriesIndex?: unknown } | null | undefined)?.seriesIndex;
        return typeof at === "number" && !isSeriesVisible(host.chart, at);
      };
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      // A shell mount paints the hover mark and emits the unified payload itself; bare hosts get the event only.
      const mark = (index: number, detail: HoverDetail | null): { readonly fx?: number; readonly fy?: number } | null => {
        const inner = internalsOf(host.chart);
        if (!inner) { host.emit?.("hover", detail); return null; }
        const payload = hoverDetail(inner, index, detail?.label, detail?.px, detail?.py);
        inner.hover(index, payload);
        return payload;
      };
      const invalidateRect = (): void => {
        rect = null;
      };
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", () => {
        rect = null;
        // New data can retire the pinned datum; a pin must never describe a point that is gone.
        if (pinned >= 0 && readPointOf(host.chart, pinned) === null) { pinned = -1; applyDock(); clearHover(); }
      });

      const clearHover = (): void => {
        if (tip && !tip.hidden) tip.hidden = true;
        if (hovered) { hovered = false; mark(-1, null); }
      };
      const cancelRaf = (): void => {
        hasPending = false;
        if (rafPending) { svg?.ownerDocument.defaultView?.cancelAnimationFrame?.(rafId); rafPending = false; rafId = 0; }
      };

      const apply = (clientX: number, clientY: number): void => {
        if (gone || !svg || pinned >= 0) return;
        let box = rect;
        if (!box) {
          box = svg.getBoundingClientRect();
          if (box.width > 0 || box.height > 0) rect = box;
        }
        const px = clientX - box.left,
          py = clientY - box.top;
        const lookup = (host.lookup ? host.lookup() : lookupOf(host as unknown as ShellHost)) as Readable | null;
        const found = lookup?.hit(px, py, mode);
        const hit = found && hiddenHit(found.index) ? null : found;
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
        if (!label || !hit || hit.index === dismissed) {
          clearHover();
          return;
        }
        dismissed = -1;
        current = hit.index;
        if (!tip) {
          tip = svg.ownerDocument.createElement("div");
          tip.className = "axylo-tooltip";
          tip.setAttribute("role", "presentation");
          // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
          dockEl = svg.parentElement ?? host.figure ?? host.element;
          dockEl.append(tip);
        }
        if (tip.hidden) tip.hidden = false;
        if (tip.textContent !== label) tip.textContent = label;
        hovered = true;
        const at = mark(hit.index, { index: hit.index, px, py, label });
        // Dock in the corner opposite the active mark (its datum position when the driver knows it, else the
        // pointer), from the cached SVG box alone: no layout read, no measured tip size.
        const ax = at?.fx ?? px,
          ay = at?.fy ?? py;
        dock =
          "axylo-tip-" + (ay < box.height / 2 ? "b" : "t") + (ax < box.width / 2 ? "r" : "l") +
          (box.width < 240 || box.height < 140 ? " axylo-tip-strip" : "");
        applyDock();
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

      const leave = (): void => { cancelRaf(); if (pinned < 0) clearHover(); };
      const key = (e: KeyboardEvent): void => {
        if (e.key !== "Escape" || !hovered) return;
        const wasPinned = pinned >= 0;
        pinned = -1;
        applyDock();
        dismissed = current;
        cancelRaf();
        clearHover();
        // Unpinning hands the keyboard back to the chart, so arrow keys continue from the reading focus.
        if (wasPinned) svg?.focus?.();
      };
      // Click pins the active datum; a second click releases it and the readout follows the pointer again.
      const click = (): void => {
        if (pinned >= 0) pinned = -1;
        else if (hovered) pinned = current;
        else return;
        applyDock();
      };
      // Touch and pen have no hover: a tap inspects, without preventDefault, so the page still scrolls.
      const tap = (e: PointerEvent): void => { if (e.pointerType !== "mouse") apply(e.clientX, e.clientY); };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
      // One table for attach and detach, so the two cannot drift apart.
      const listeners: readonly (readonly [string, EventListener])[] = [
        ["pointermove", move as EventListener],
        ["pointerleave", leave],
        ["pointerdown", tap as EventListener],
        ["keydown", key as EventListener],
        ["click", click],
      ];

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          for (const [type, listener] of listeners) svg.addEventListener(type, listener);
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
        cancelRaf();
        offResize?.();
        offRender?.();
        if (view) {
          view.removeEventListener("scroll", invalidateRect, { capture: true });
          view.removeEventListener("resize", invalidateRect);
          view = null;
        }
        for (const [type, listener] of listeners) svg?.removeEventListener(type, listener);
        pinned = -1;
        dock = "";
        applyDock();
        clearHover();
        tip?.remove();
        svg = tip = rect = dockEl = null;
      };
    },
  };
}
