// axylo/features/zoom: universal cartesian wheel zoom, drag pan, pinch zoom, and keyboard zoom/pan.
import type {
  ChartGeometry,
  DiagnosticSink,
  FeaturePlugin,
  ShellEvent,
} from "../shell/contracts.js";
import type { LineState } from "../charts/line.js";
import { mountOf, svgOf } from "../shell/runtime.js";
import { validDomain } from "../charts/cartesian-core.js";
import { committedLineData } from "./committed.js";
import { announceView, capturePointer, listen, watchPosition } from "./pointer-frame.js";

const SHORTCUTS = "aria-keyshortcuts";

export interface ZoomCapability {
  reset(): void;
  setDomain(domain: readonly [number, number]): void;
  domain(): readonly [number, number] | null;
}

export interface ZoomOptions {
  /** Zoom multiplier per wheel/key step (default 1.2). */
  readonly factor?: number;
  /** When true, wheel zoom activates only with Ctrl/Meta held or while the chart SVG has focus (default false). */
  readonly requireModifier?: boolean;
}

/** Minimum options contract for any chart that supports x-domain zooming. */
export interface ZoomableOptions {
  readonly xDomain?: readonly [number, number];
}

/** Structural host subset accepted by zoom(); compatible with line, area, bar, scatter, bubble, candlestick, cartesian. */
export interface ZoomHost {
  readonly element: HTMLElement;
  readonly chart: {
    readonly ready: Promise<void>;
    readonly update: (options: never) => void;
    readonly on?: (event: ShellEvent, listener: (detail: unknown) => void) => () => void;
  };
  options(): ZoomableOptions;
  readonly sink?: DiagnosticSink;
  readonly submit?: (delta: never, next: () => never) => void;
  readonly svg?: SVGSVGElement;
  readonly geometry?: () => ChartGeometry | null;
  readonly viewFast?: (domain: readonly [number, number]) => boolean;
  readonly emit?: (event: "view" | "hover", detail: unknown) => void;
}

type Domain = readonly [number, number];
type Rect = Pick<DOMRectReadOnly, "left" | "width" | "height">;
type Contact = { x: number; y: number };
const separation = (a: Contact, b: Contact) => Math.hypot(b.x - a.x, b.y - a.y);

// Internal, for axylo/sync: listeners for domain changes this capability actually applied (wheel, pan,
// pinch, keyboard, setDomain, reset). Lazily allocated so a bare import stays 0 B.
let domainListeners: WeakMap<object, Set<(domain: Domain | null) => void>> | undefined;

/** Internal: subscribe to applied domain changes of one zoom capability; returns the unsubscribe. */
export function onZoomDomain(
  cap: ZoomCapability,
  listener: (domain: Domain | null) => void,
): () => void {
  const map = (domainListeners ??= new WeakMap());
  let set = map.get(cap);
  if (!set) map.set(cap, (set = new Set()));
  set.add(listener);
  return () => {
    set.delete(listener);
  };
}

function extent(x: ArrayLike<number>): [number, number] | null {
  let lo = Infinity,
    hi = -Infinity;
  for (let i = 0; i < x.length; i++) {
    const v = x[i]!;
    if (Number.isFinite(v)) {
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return hi > lo ? [lo, hi] : null;
}

function fallbackExtent(o: unknown): Domain | null {
  const opts = o as {
    data?: { x?: ArrayLike<number> };
    x?: ArrayLike<number>;
    series?: readonly { x?: ArrayLike<number> }[];
    layers?: readonly { x?: ArrayLike<number> }[];
  };
  const single = opts.data?.x ?? opts.x;
  if (single) return extent(single);
  // The union of the per-series extents is the extent of their ends.
  const ends: number[] = [];
  for (const item of opts.series ?? opts.layers ?? []) {
    const e = item.x && extent(item.x);
    if (e) ends.push(...e);
  }
  return extent(ends);
}

export function zoom(opts: ZoomOptions = {}): FeaturePlugin<ZoomHost, ZoomCapability, "zoom"> {
  return {
    id: "zoom",
    setup(host) {
      const initial = host.options().xDomain;
      const factor = opts.factor ?? 1.2;
      let current: Domain | null = initial ?? null;
      let svg: SVGSVGElement | null = null,
        offPosition: (() => void) | undefined,
        offInput: (() => void) | undefined,
        rect: Rect | null = null,
        drag: { id: number; x: number; d: Domain; span: number } | null = null,
        pinch: {
          first: Contact;
          second: Contact;
          dist: number;
          anchor: number;
          d: Domain;
        } | null = null,
        gone = false;
      const pointers = new Map<number, Contact>();
      const box = { left: 0, width: 1 };

      const invalidateRect = (): void => {
        rect = null;
      };
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offView = host.chart.on?.("view", (d) => {
        if (d === null) current = initial ?? null;
        else if (Array.isArray(d) && d.length === 2) {
          const domain = [d[0], d[1]] as const;
          if (validDomain(domain)) current = domain;
        }
      });

      const getBox = () => {
        const b = rect ?? svg!.getBoundingClientRect();
        if (!rect && (b.width > 0 || b.height > 0)) rect = b;
        const p = host.geometry?.()?.plot;
        const plotWidth = p && p.width > 0 ? p.width : 0;
        box.left = b.left + (plotWidth ? p!.left : 0);
        box.width = plotWidth || b.width || 1;
        return box;
      };

      const scaleDomain = (d: Domain, f: number, k: number): void => {
        const pivot = d[0] + (d[1] - d[0]) * Math.min(1, Math.max(0, f));
        apply([pivot - (pivot - d[0]) * k, pivot + (d[1] - pivot) * k]);
      };

      const apply = (d: Domain | undefined): void => {
        if (gone || (d && !validDomain(d))) return;
        current = d ?? null;
        // Fast path: viewFast updates the x view in-place without re-running prepare() and emits 'view' itself.
        const fast = !!d && !!host.viewFast?.(d);
        if (gone) return;
        if (!fast) {
          const o = host.options();
          if (!o) return;
          const data = committedLineData(host.chart);
          (host.chart.update as (next: unknown) => void)({
            ...o,
            ...(data && { data }),
            xDomain: d,
          });
          host.emit?.("view", current);
        }
        const listeners = domainListeners?.get(capability);
        if (listeners?.size) for (const listener of [...listeners]) listener(current);
      };

      const base = (): Domain | null => {
        if (current) return current;
        const gd = host.geometry?.()?.xDomain;
        if (validDomain(gd)) return gd;
        const data = committedLineData(host.chart);
        const st = data ? (mountOf(host.chart)?.state() as LineState | null | undefined) : null;
        if (data)
          return extent(data.x) ?? (st && st.xDomain[1] > st.xDomain[0] ? st.xDomain : null);
        return fallbackExtent(host.options());
      };

      // A focused plot inside a shadow tree is retargeted to its host in the document.
      const focused = () =>
        ((svg!.getRootNode?.() ?? svg!.ownerDocument) as Document | ShadowRoot).activeElement;

      const wheel = (e: WheelEvent): void => {
        // Ctrl/Meta+wheel is the browser's page zoom; it is taken only when requireModifier opts into it.
        const pageZoom = e.ctrlKey || e.metaKey;
        // A sideways wheel (Shift+wheel, a trackpad swipe) is a horizontal scroll: it has no zoom direction.
        // Squares, not Math.abs: a synthetic event without deltaX compares as NaN and still zooms.
        if (
          !svg ||
          e.deltaX * e.deltaX >= e.deltaY * e.deltaY ||
          (opts.requireModifier ? !pageZoom && focused() !== svg : pageZoom)
        )
          return;
        const d = base();
        if (!d) return;
        e.preventDefault();
        const { left, width } = getBox();
        scaleDomain(d, (e.clientX - left) / width, e.deltaY > 0 ? factor : 1 / factor);
      };

      const down = (e: PointerEvent): void => {
        // With brush() on the same chart, brush owns the plain drag and pan needs Shift, so captures never clash.
        // A secondary button opens the context menu, which takes the pointerup with it: its pan would never end.
        if (!svg || e.button || ((host.chart as { brush?: unknown }).brush && !e.shiftKey)) return;
        const id = e.pointerId ?? 0;
        pointers.set(id, { x: e.clientX, y: e.clientY ?? 0 });
        capturePointer(svg, e.pointerId);
        const d = base();
        if (!d) return;
        const { left, width } = getBox();
        if (pointers.size === 2) {
          drag = null;
          const [first, second] = pointers.values();
          pinch = {
            first: first!,
            second: second!,
            dist: separation(first!, second!),
            anchor: ((first!.x + second!.x) / 2 - left) / width,
            d,
          };
        } else if (pointers.size === 1) {
          drag = { id, x: e.clientX, d, span: width };
        }
      };

      const move = (e: PointerEvent): void => {
        const id = e.pointerId ?? 0;
        const point = pointers.get(id);
        if (point) {
          point.x = e.clientX;
          point.y = e.clientY ?? 0;
        }
        if (pinch) {
          const dist = separation(pinch.first, pinch.second);
          if (pinch.dist > 0 && dist > 0) scaleDomain(pinch.d, pinch.anchor, pinch.dist / dist);
          return;
        }
        if (!drag || id !== drag.id) return;
        const shift = ((drag.x - e.clientX) / drag.span) * (drag.d[1] - drag.d[0]);
        if (shift) apply([drag.d[0] + shift, drag.d[1] + shift]);
      };

      const endPointer = (e: PointerEvent): void => {
        const id = e.pointerId ?? 0;
        const pointer = pointers.get(id);
        if (!pointers.delete(id) && drag?.id !== id) return;
        if (e.type !== "lostpointercapture") capturePointer(svg, e.pointerId, true);
        if (pinch && (pointer === pinch.first || pointer === pinch.second)) pinch = null;
        if (drag?.id === id) drag = null;
      };

      // A menu opened mid-gesture (Ctrl+click on macOS is a primary button) keeps the release for itself, so
      // the gesture ends here; teardown ends one the same way.
      const menu = (): void => {
        for (const id of pointers.keys()) capturePointer(svg, id, true);
        pointers.clear();
        drag = pinch = null;
      };

      const keydown = (e: KeyboardEvent): void => {
        if (!svg) return;
        const active = focused();
        // Ctrl/Meta with + - 0 is the browser's page zoom (WCAG 1.4.4) and Alt chords are browser commands.
        if ((active != null && active !== svg) || e.ctrlKey || e.metaKey || e.altKey) return;
        const key = e.key;
        if (key === "0") {
          e.preventDefault?.();
          apply(initial);
          return announceView(svg, "Zoom reset");
        }
        const d = base();
        if (!d) return;
        const zoomIn = key === "+" || key === "=";
        if (zoomIn || key === "-" || key === "_") {
          e.preventDefault?.();
          scaleDomain(d, 0.5, zoomIn ? 1 / factor : factor);
          announceView(svg, zoomIn ? "Zoomed in" : "Zoomed out");
        } else if (e.shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) {
          e.preventDefault?.();
          const right = key === "ArrowRight";
          const step = (d[1] - d[0]) * 0.1 * (right ? 1 : -1);
          apply([d[0] + step, d[1] + step]);
          announceView(svg, right ? "Panned right" : "Panned left");
        }
      };
      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          offInput = listen(svg, {
            pointerdown: down,
            pointermove: move,
            pointerup: endPointer,
            pointercancel: endPointer,
            lostpointercapture: endPointer,
            contextmenu: menu,
            keydown,
          });
          svg.addEventListener("wheel", wheel, { passive: false });
          // Screen readers list these with the plot, so keyboard zoom is discoverable without a manual.
          svg.setAttribute?.(SHORTCUTS, "Plus - 0 Shift+ArrowLeft Shift+ArrowRight");
          offPosition = watchPosition(svg.ownerDocument.defaultView, invalidateRect);
        },
        () => {},
      );

      const capability: ZoomCapability = {
        reset: () => apply(initial),
        setDomain(d) {
          if (!gone) apply([d[0], d[1]]);
        },
        domain: () => current,
      };

      return {
        capability,
        cleanup() {
          gone = true;
          domainListeners?.delete(capability);
          offResize?.();
          offView?.();
          offPosition?.();
          offInput?.();
          svg?.removeEventListener("wheel", wheel);
          svg?.removeAttribute?.(SHORTCUTS);
          menu();
          svg = rect = null;
        },
      };
    },
  };
}
