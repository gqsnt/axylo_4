import type { FocusCoords, KeyboardReading } from "../shell/contracts.js";
import { setAttr, setAttrs, svgNode, type ColumnRow, type MountRecord } from "../shell/runtime.js";

export interface ColumnOverlay {
  readonly active: boolean;
  contains(x: number, y: number): boolean;
  paint(
    header: string,
    rows: readonly ColumnRow[],
    x: number,
    y: number,
    width: number,
    height: number,
    point?: FocusCoords | null,
  ): boolean;
  clear(): void;
}

/** A tooltip dispatches the free guide after its lookup, in the same local coordinates. */
export interface PointerReadout {
  bounds?: () => { width: number; height: number };
  overlay?: ColumnOverlay;
  guide?: (x: number, y: number) => void;
  leave?: () => void;
}
export const readouts = new WeakMap<object, PointerReadout>();

export function htmlEl<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const el = doc.createElement(tag);
  el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

type Handlers = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };
/** Listeners sit on the chart's own nodes, so teardown releases them with the figure. */
export function listen(target: EventTarget, handlers: Handlers, capture?: boolean): () => void {
  const toggle = (method: "addEventListener" | "removeEventListener") => {
    for (const type in handlers)
      target[method]?.(type, handlers[type as "click"] as EventListener, capture);
  };
  toggle("addEventListener");
  return () => toggle("removeEventListener");
}

/** Respond immediately, then keep only the latest pointer position until the next frame. */
export function pointerFrame(
  apply: (x: number, y: number) => void,
  viewOf: () => Window | null | undefined,
) {
  const view = viewOf();
  const timeline = view?.document?.timeline;
  let frame: number | undefined;
  let pending: PointerEvent | undefined;
  let last: CSSNumberish | null | undefined;
  const dispatch = (event: PointerEvent) => {
    last = timeline?.currentTime;
    apply(event.clientX, event.clientY);
  };
  return {
    move(event: PointerEvent): void {
      if (frame !== undefined) {
        pending = event;
        return;
      }
      const time = timeline?.currentTime;
      // The document clock advances with animation frames, so an isolated move needs no rAF.
      if (view?.requestAnimationFrame && (time == null || time === last)) {
        if (time != null) pending = event;
        frame = 0;
        const id = view.requestAnimationFrame(() => {
          frame = undefined;
          const latest = pending;
          pending = undefined;
          if (latest) dispatch(latest);
        });
        if (frame !== undefined) frame = id;
        if (time != null) return;
      }
      dispatch(event);
    },
    cancel(): void {
      pending = last = undefined;
      if (frame !== undefined) view?.cancelAnimationFrame?.(frame);
      frame = undefined;
    },
  };
}

/** CSS handles the dimming; the marker works for any paint index and is reapplied to replaced marks. */
export function emphasizeSeries(
  svg: SVGSVGElement,
  index: number | "" | null,
  force = false,
  stage = svg.parentElement,
): void {
  const value = index === null ? null : "" + index;
  if (!stage || (!force && stage.getAttribute("data-axylo-emphasis") === value)) return;
  setAttr(stage, "data-axylo-emphasis", value);
  for (const mark of svg.querySelectorAll?.("[data-series]") ?? [])
    setAttr(mark, "data-axylo-emphasized", value === mark.getAttribute("data-series") ? 1 : null);
}

export function watchPosition(view: Window | null, expire: () => void): (() => void) | undefined {
  return view ? listen(view, { scroll: expire, resize: expire }, true) : undefined;
}

export function announceView(svg: SVGSVGElement | null, text: string): void {
  for (const node of svg?.parentNode?.parentElement?.children ?? []) {
    if (node.getAttribute("aria-live") === "polite") {
      node.textContent = text;
      break;
    }
  }
}

export function capturePointer(
  svg: SVGSVGElement | null,
  id: number | undefined,
  release = false,
): void {
  if (id === undefined) return;
  try {
    if (release) svg?.releasePointerCapture?.(id);
    else svg?.setPointerCapture?.(id);
  } catch {
    // Synthetic or already released pointers have no capture to change.
  }
}

export function guideLine(doc: Document, cls: string): SVGLineElement {
  return svgNode(doc, "line", {
    class: cls,
    "data-axylo-transient": 1,
    stroke: "var(--axylo-axis, var(--axylo-default-axis, #5f6470))",
  });
}

export function makeGuide(layer: Element): SVGLineElement {
  const line = guideLine(layer.ownerDocument, "axylo-crosshair");
  setAttrs(line, { "stroke-width": 1, "stroke-dasharray": "3 3", "pointer-events": "none" });
  layer.append(line);
  return line;
}

export function drawGuide(
  line: SVGLineElement,
  x1: number,
  x2: number,
  y1: number,
  y2: number,
  alongsideScrub = false,
): void {
  const scrub = alongsideScrub && line.parentElement?.querySelector?.(".axylo-scrub");
  // A guide hidden behind the scrub guide skips its endpoint writes on every move.
  setAttrs(
    line,
    scrub && scrub.getAttribute("display") !== "none"
      ? { display: "none" }
      : { x1, x2, y1, y2, display: null },
  );
}

/** Create a separate viewport on intent so hover writes leave the chart's SVG alone. */
export function guideLayer(inner: MountRecord): SVGElement {
  if (inner.guides) return inner.guides();
  const { svg, host } = inner;
  const fallback = host.overlay!;
  inner.guides = fallback;
  if (!("viewBox" in svg) || !svg.parentElement?.matches?.(".axylo-stage")) return fallback();
  const doc = svg.ownerDocument;
  const layer = svgNode(doc, "svg", {
    class: "axylo-transient-svg",
    "aria-hidden": "true",
    "pointer-events": "none",
  });
  const sync = () => {
    for (const attr of ["viewBox", "width", "height", "preserveAspectRatio"])
      setAttr(layer, attr, svg.getAttribute(attr));
  };
  sync();
  svg.after(layer);
  // A base-sheet-only mount has no positioning rule for this sibling.
  if (doc.defaultView?.getComputedStyle(layer).position === "static") {
    layer.remove();
    return fallback();
  }
  inner.guides = () => layer;
  const off = host.chart.on("render", sync);
  inner.onDestroy(() => {
    off();
    layer.replaceChildren();
    layer.remove();
  });
  return layer;
}

// Exact references win globally so an earlier duplicate can't consume a later item's surviving identity.
export interface SeriesIdentity {
  readonly name?: string;
  readonly label?: string;
  readonly values?: unknown;
}

export function seriesAt(
  inner: MountRecord | null,
  index: number,
  reading?: KeyboardReading<unknown> | null,
): number {
  return (
    inner?.driver.seriesIndex?.(inner.state(), index) ??
    (
      (reading === undefined ? inner?.readPoint(index) : reading)?.point as {
        seriesIndex?: number;
      } | null
    )?.seriesIndex ??
    -1
  );
}

export function matchSeries(
  previous: readonly SeriesIdentity[],
  next: readonly SeriesIdentity[],
): Int32Array {
  const matches = new Int32Array(next.length).fill(-1);
  const used = new Uint8Array(previous.length);
  for (const key of [
    (s: SeriesIdentity) => s,
    (s: SeriesIdentity) => s.values,
    (s: SeriesIdentity) => s.name ?? s.label ?? "",
  ]) {
    next.forEach((item, i) => {
      const value = key(item);
      if (matches[i]! >= 0 || value == null) return;
      const j = previous.findIndex((other, j) => !used[j] && value === key(other));
      if (j >= 0) {
        matches[i] = j;
        used[j] = 1;
      }
    });
  }
  return matches;
}

function seriesOf(options: unknown): readonly SeriesIdentity[] | undefined {
  const { data, series, layers } = (options ?? {}) as {
    readonly data?: { readonly series?: readonly SeriesIdentity[] };
    readonly series?: readonly SeriesIdentity[];
    readonly layers?: readonly SeriesIdentity[];
  };
  return data?.series ?? series ?? layers;
}

/** Bind a pin to the driver's exact domain key and the series that supplied the reading. */
export function captureDatum(inner: MountRecord, index: number): () => number {
  const keyAt = (i: number) => inner.driver.keyOf?.(inner.state(), i);
  const key = keyAt(index);
  if (key == null) return () => index;
  const initial = seriesAt(inner, index);
  let series = initial < 0 ? undefined : initial;
  let source = seriesOf(inner.host.options());
  return () => {
    const next = seriesOf(inner.host.options());
    if (source && series !== undefined && source !== next) {
      series = next ? matchSeries(source, next).indexOf(series) : -1;
      source = next;
    }
    const at = series === -1 ? -1 : inner.driver.resolveKey?.(inner.state(), key, series);
    // Peer sync can resolve a nearby key; a pin stays on the exact value. A driver without
    // resolveKey leaves `at` undefined, and `undefined >= 0` is false, so that pin is gone too.
    return at! >= 0 && keyAt(at!) === key ? at! : -1;
  };
}
