// axylo/features/zoom: universal cartesian wheel zoom, drag pan, pinch zoom, and keyboard zoom/pan.
import type { ChartGeometry, DiagnosticSink, FeaturePlugin, ShellEvent } from "../shell/contracts.js";
import type { LineOptions, LineState } from "../charts/line.js";
import { internalsOf, svgOf } from "../shell/runtime.js";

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
type Rect = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

// Internal, for axylo/sync: listeners for domain changes this capability actually applied (wheel, pan,
// pinch, keyboard, setDomain, reset). Lazily allocated so a bare import stays 0 B.
let domainListeners: WeakMap<object, Set<(domain: Domain | null) => void>> | undefined;

/** Internal: subscribe to applied domain changes of one zoom capability; returns the unsubscribe. */
export function onZoomDomain(cap: ZoomCapability, listener: (domain: Domain | null) => void): () => void {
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
    readonly data?: { readonly x?: ArrayLike<number> };
    readonly x?: ArrayLike<number>;
    readonly series?: readonly { readonly x?: ArrayLike<number> }[];
    readonly layers?: readonly { readonly x?: ArrayLike<number> }[];
  };
  if (opts.data?.x) return extent(opts.data.x);
  if (opts.x) return extent(opts.x);
  const list = opts.series ?? opts.layers;
  if (list) {
    let lo = Infinity,
      hi = -Infinity;
    for (const item of list) {
      if (!item.x) continue;
      const e = extent(item.x);
      if (e) {
        if (e[0] < lo) lo = e[0];
        if (e[1] > hi) hi = e[1];
      }
    }
    if (hi > lo) return [lo, hi];
  }
  return null;
}

// The columns a line mount last committed, as views cut to the logical length. The shell's options() only
// advances on a full prepare, so rebuilding options from it would discard what a fast stream patch adopted.
function committedState(chart: object): LineState | null {
  const st = internalsOf(chart)?.state() as LineState | null | undefined;
  return st && st.x && st.ys && st.options && typeof st.n === "number" && Array.isArray(st.options.data?.series)
    ? st
    : null;
}

function committedData(st: LineState | null): LineOptions["data"] | null {
  if (!st) return null;
  const n = st.n,
    cut = (c: ArrayLike<number>): ArrayLike<number> =>
      c.length === n
        ? c
        : c instanceof Float64Array
          ? c.subarray(0, n)
          : Array.prototype.slice.call(c, 0, n);
  const given = st.options.data.series;
  return {
    x: cut(st.x),
    series: st.ys.map((values, i) => ({ name: st.names[i], values: cut(values), color: given[i]?.color })),
  };
}

export function zoom(opts: ZoomOptions = {}): FeaturePlugin<ZoomHost, ZoomCapability, "zoom"> {
  return {
    id: "zoom",
    setup(host) {
      const initial = host.options().xDomain;
      const factor = opts.factor ?? 1.2;
      let current: Domain | null = initial ?? null;
      let svg: SVGSVGElement | null = null,
        view: Window | null = null,
        rect: Rect | null = null,
        drag: { id: number; x: number; d: Domain; span: number } | null = null,
        pinch: { ids: [number, number]; dist: number; midX: number; d: Domain; left: number; width: number } | null = null,
        gone = false;
      const pointers = new Map<number, { x: number; y: number }>();

      const invalidateRect = (): void => {
        rect = null;
      };
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", invalidateRect);

      const getRect = (): Rect => {
        if (rect) return rect;
        const b = svg!.getBoundingClientRect();
        if (b.width > 0 || b.height > 0) rect = b;
        return b;
      };

      const apply = (d: Domain | undefined): void => {
        if (d && !(Number.isFinite(d[0]) && Number.isFinite(d[1]) && d[1] > d[0])) return;
        current = d ?? null;
        // Fast path: viewFast updates the x view in-place without re-running prepare() and emits 'view' itself.
        const fast = !!d && !!host.viewFast?.(d);
        if (!fast) {
          const o = host.options();
          const data = committedData(committedState(host.chart));
          (host.chart.update as (next: unknown) => void)(data ? { ...o, data, xDomain: d } : { ...o, xDomain: d });
          host.emit?.("view", current);
        }
        for (const l of [...(domainListeners?.get(capability) ?? [])]) l(current);
      };

      const base = (): Domain | null => {
        if (current) return current;
        const gd = host.geometry?.()?.xDomain;
        if (gd && Number.isFinite(gd[0]) && Number.isFinite(gd[1]) && gd[1] > gd[0]) return gd;
        const st = committedState(host.chart),
          data = committedData(st);
        // A committed stream can hold a single x; its prepared x domain is then the only extent there is.
        if (data) return extent(data.x) ?? (st!.xDomain[1] > st!.xDomain[0] ? st!.xDomain : null);
        return fallbackExtent(host.options());
      };

      const wheel = (e: WheelEvent): void => {
        if (!svg) return;
        if (opts.requireModifier) {
          const active = svg.ownerDocument.activeElement;
          if (!e.ctrlKey && !e.metaKey && active !== svg) return;
        }
        const d = base();
        if (!d) return;
        e.preventDefault();
        const box = getRect();
        const geom = host.geometry?.();
        const left = box.width > 0 ? box.left : (geom?.plot.left ?? box.left);
        const span = box.width > 0 ? box.width : (geom?.plot.width || 1);
        const k = e.deltaY > 0 ? factor : 1 / factor;
        const f = Math.min(1, Math.max(0, (e.clientX - left) / span));
        const pivot = d[0] + (d[1] - d[0]) * f;
        apply([pivot - (pivot - d[0]) * k, pivot + (d[1] - pivot) * k]);
      };

      const down = (e: PointerEvent): void => {
        if (!svg) return;
        const id = e.pointerId ?? 0;
        pointers.set(id, { x: e.clientX, y: e.clientY ?? 0 });
        if (e.pointerId !== undefined) {
          try {
            svg.setPointerCapture?.(e.pointerId);
          } catch {
            // Synthetic events without an active browser pointer cannot be captured.
          }
        }
        const d = base();
        if (!d) return;
        const box = getRect();
        const geom = host.geometry?.();
        const span = box.width > 0 ? box.width : (geom?.plot.width || 1);
        if (pointers.size === 2) {
          drag = null;
          const entries = [...pointers.entries()];
          const [id0, p0] = entries[0]!;
          const [id1, p1] = entries[1]!;
          const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          const left = box.width > 0 ? box.left : (geom?.plot.left ?? box.left);
          pinch = { ids: [id0, id1], dist, midX: (p0.x + p1.x) / 2, d, left, width: span };
        } else if (pointers.size === 1) {
          drag = { id, x: e.clientX, d, span };
        }
      };

      const move = (e: PointerEvent): void => {
        const id = e.pointerId ?? 0;
        if (pointers.has(id)) pointers.set(id, { x: e.clientX, y: e.clientY ?? 0 });
        if (pinch) {
          const a = pointers.get(pinch.ids[0]);
          const b = pointers.get(pinch.ids[1]);
          if (!a || !b) return;
          const dist = Math.hypot(b.x - a.x, b.y - a.y);
          if (pinch.dist > 0 && dist > 0) {
            const k = pinch.dist / dist;
            const f = Math.min(1, Math.max(0, (pinch.midX - pinch.left) / pinch.width));
            const pivot = pinch.d[0] + (pinch.d[1] - pinch.d[0]) * f;
            apply([pivot - (pivot - pinch.d[0]) * k, pivot + (pinch.d[1] - pivot) * k]);
          }
          return;
        }
        if (!drag || id !== drag.id) return;
        const shift = ((drag.x - e.clientX) / drag.span) * (drag.d[1] - drag.d[0]);
        if (shift) apply([drag.d[0] + shift, drag.d[1] + shift]);
      };

      const endPointer = (e: PointerEvent): void => {
        const id = e.pointerId ?? 0;
        pointers.delete(id);
        if (e.pointerId !== undefined) {
          try {
            svg?.releasePointerCapture?.(e.pointerId);
          } catch {
            // Ignore when pointer was not captured.
          }
        }
        if (pointers.size < 2) pinch = null;
        if (drag && drag.id === id) drag = null;
      };

      const keydown = (e: KeyboardEvent): void => {
        if (!svg) return;
        const active = svg.ownerDocument.activeElement;
        if (active != null && active !== svg) return;
        const key = e.key;
        if (key === "0") {
          e.preventDefault?.();
          apply(initial);
          return;
        }
        const d = base();
        if (!d) return;
        const span = d[1] - d[0];
        if (key === "+" || key === "=") {
          e.preventDefault?.();
          const mid = (d[0] + d[1]) / 2;
          const half = span / (2 * factor);
          apply([mid - half, mid + half]);
        } else if (key === "-" || key === "_") {
          e.preventDefault?.();
          const mid = (d[0] + d[1]) / 2;
          const half = (span * factor) / 2;
          apply([mid - half, mid + half]);
        } else if (e.shiftKey && (key === "ArrowLeft" || key === "ArrowRight")) {
          e.preventDefault?.();
          const step = span * 0.1 * (key === "ArrowRight" ? 1 : -1);
          apply([d[0] + step, d[1] + step]);
        }
      };

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? svgOf(host.chart);
          if (!svg) return;
          svg.addEventListener("wheel", wheel, { passive: false });
          svg.addEventListener("pointerdown", down);
          svg.addEventListener("pointermove", move);
          svg.addEventListener("pointerup", endPointer);
          svg.addEventListener("pointercancel", endPointer);
          svg.addEventListener("keydown", keydown);
          const v = svg.ownerDocument.defaultView;
          if (v && typeof v.addEventListener === "function") {
            view = v;
            view.addEventListener("scroll", invalidateRect, { passive: true, capture: true });
            view.addEventListener("resize", invalidateRect, { passive: true });
          }
        },
        () => {},
      );

      const capability: ZoomCapability = {
        reset: () => apply(initial),
        setDomain: (d) => apply([d[0], d[1]]),
        domain: () => current,
      };

      return {
        capability,
        cleanup() {
          gone = true;
          domainListeners?.delete(capability);
          offResize?.();
          offRender?.();
          if (view) {
            view.removeEventListener("scroll", invalidateRect, { capture: true });
            view.removeEventListener("resize", invalidateRect);
            view = null;
          }
          svg?.removeEventListener("wheel", wheel);
          svg?.removeEventListener("pointerdown", down);
          svg?.removeEventListener("pointermove", move);
          svg?.removeEventListener("pointerup", endPointer);
          svg?.removeEventListener("pointercancel", endPointer);
          svg?.removeEventListener("keydown", keydown);
          pointers.clear();
          drag = pinch = null;
          svg = rect = null;
        },
      };
    },
  };
}
