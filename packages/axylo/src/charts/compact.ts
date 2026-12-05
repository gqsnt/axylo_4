/**
 * Ultra-lean sparkline / compact chart (`axylo/charts/compact`) for KPI cards, tables, and dense
 * multi-chart dashboards.
 *
 * Renders synchronously into exactly 2 SVG DOM nodes (`<svg class="axylo-compact"><path/></svg>`)
 * with zero tab stops (`role="img"`, `aria-label`, no `tabindex`), skips `ResizeObserver` when fixed
 * `width` and `height` are provided, and applies DPR-aware min/max column decimation when
 * `values.length > 2 * width * dpr`. Nothing runs at import time.
 */

import { SeriesPaint, validDomain } from "./basic-core.js";
import { SVG_NS } from "../shell/dom.js";

export interface CompactOptions {
  readonly values: ArrayLike<number>;
  readonly kind?: "line" | "area" | "bar";
  readonly color?: string;
  readonly width?: number;
  readonly height?: number;
  readonly yDomain?: readonly [number, number];
  readonly label?: string;
  readonly strokeWidth?: number;
}

export interface CompactHandle {
  readonly ready: Promise<void>;
  update(options: CompactOptions): void;
  resize(width?: number, height?: number): void;
  destroy(): void;
}

let resolvedReady: Promise<void> | undefined;
let sharedRO: WeakMap<Document, { ro: ResizeObserver; cbs: Map<Element, () => void> }> | undefined;

function watchCompactSize(
  doc: Document,
  win: Window & typeof globalThis,
  el: Element,
  onResize: () => void,
): () => void {
  const map = (sharedRO ??= new WeakMap());
  let entry = map.get(doc);
  if (!entry) {
    const cbs = new Map<Element, () => void>();
    const notify = (target: Element, cb: (() => void) | undefined) => {
      if (target.isConnected === false) {
        ro.unobserve(target);
        cbs.delete(target);
      } else cb?.();
    };
    const ro = new win.ResizeObserver((entries: readonly ResizeObserverEntry[]) => {
      if (entries?.length) {
        for (const { target } of entries) notify(target, cbs.get(target));
      } else {
        for (const [target, cb] of [...cbs]) notify(target, cb);
      }
      if (!cbs.size && map.get(doc) === entry) {
        ro.disconnect();
        map.delete(doc);
      }
    });
    entry = { ro, cbs };
    map.set(doc, entry);
  }
  entry.cbs.set(el, onResize);
  entry.ro.observe(el);
  return () => {
    // A detach delivery may already have retired this registration and its observer.
    if (entry!.cbs.get(el) !== onResize) return;
    entry!.cbs.delete(el);
    entry!.ro.unobserve(el);
    if (!entry!.cbs.size) {
      entry!.ro.disconnect();
      map.delete(doc);
    }
  };
}

/** Fast integer-tenth coordinate formatter (`123.45` -> `"123.5"`, `10.02` -> `"10"`). */
function fmt(v: number): string {
  const n = Math.round(v * 10);
  const d = n % 10;
  return d ? (n > 0 ? `${(n - d) / 10}.${d}` : `-${(-n + d) / 10}.${-d}`) : String(n / 10);
}

const isFiniteNum = (v: number): boolean => v === v && v !== Infinity && v !== -Infinity;

function encodeCompactPath(
  values: ArrayLike<number>,
  kind: "line" | "area" | "bar",
  w: number,
  h: number,
  sw: number,
  dpr: number,
  explicitDomain?: readonly [number, number],
): string {
  const n = values.length;
  if (!n || !(w > 0 && h > 0)) return "";

  let y0 = Infinity,
    y1 = -Infinity;
  if (validDomain(explicitDomain)) {
    [y0, y1] = explicitDomain;
  } else {
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (isFiniteNum(v)) {
        if (v < y0) y0 = v;
        if (v > y1) y1 = v;
      }
    }
    if (y0 > y1) return "";
    if (kind === "bar") {
      if (y0 > 0) y0 = 0;
      if (y1 < 0) y1 = 0;
      if (y0 === y1) y1 = 1;
    } else if (y0 === y1) {
      const pad = Math.abs(y0) * 0.1 || 1;
      y0 -= pad;
      y1 += pad;
    }
  }

  const scale = dpr > 1 && Number.isFinite(dpr) ? dpr : 1;
  const decimate = n > 2 * w * scale;
  const baseVal = y0 <= 0 && y1 >= 0 ? 0 : y0 > 0 ? y0 : y1;

  if (kind === "bar") {
    const ky = h / (y1 - y0);
    const yOff = h + y0 * ky;
    const baseY = yOff - baseVal * ky;
    const cols = decimate ? Math.max(1, Math.floor(w * scale)) : n;
    const slot = w / cols;
    const bw = decimate ? slot : Math.max(0.5, slot * (n > w * 0.5 ? 1 : 0.8));
    const offset = (slot - bw) / 2;
    const width = fmt(bw),
      back = fmt(-bw);
    let d = "";
    const bar = (col: number, lo: number, hi: number) => {
      const highY = yOff - hi * ky,
        lowY = yOff - lo * ky;
      const top = baseY < highY ? baseY : highY;
      const height = (baseY > lowY ? baseY : lowY) - top;
      d += `M${fmt(col * slot + offset)},${fmt(top)}h${width}v${fmt(height > 0.5 ? height : 0.5)}h${back}Z`;
    };
    if (decimate) {
      let i = 0;
      for (let col = 0; col < cols; col++) {
        const end = Math.floor(((col + 1) * n) / cols);
        let lo = Infinity,
          hi = -Infinity;
        for (; i < end; i++) {
          const value = values[i]!;
          if (isFiniteNum(value)) {
            if (value < lo) lo = value;
            if (value > hi) hi = value;
          }
        }
        if (lo <= hi) bar(col, lo, hi);
      }
    } else {
      for (let i = 0; i < n; i++) {
        const value = values[i]!;
        if (isFiniteNum(value)) bar(i, value, value);
      }
    }
    return d;
  }

  const padY = Math.min(sw, h / 4);
  const padX = kind === "line" ? Math.min(sw / 2, w / 4) : 0;
  const plotW = Math.max(1, w - 2 * padX);
  const plotH = Math.max(1, h - 2 * padY);
  const bottom = padY + plotH;
  const ky = plotH / (y1 - y0);
  const yOff = bottom + y0 * ky;
  const isArea = kind === "area";
  const baseYStr = isArea ? fmt(yOff - baseVal * ky) : "";

  if (n === 1) {
    const v = values[0]!;
    if (!isFiniteNum(v)) return "";
    const yStr = fmt(yOff - v * ky);
    return isArea
      ? `M${fmt(padX)},${baseYStr}L${fmt(padX)},${yStr}L${fmt(padX + plotW)},${yStr}L${fmt(padX + plotW)},${baseYStr}Z`
      : `M${fmt(w / 2 - 0.5)},${yStr}L${fmt(w / 2 + 0.5)},${yStr}`;
  }

  const xScale = plotW / (n - 1);
  let d = "",
    inRun = false,
    lone = false,
    lastXStr = "";

  // A one-vertex line run is a bare moveto, which paints nothing; the zero-length
  // lineto lets the round cap draw the sample as a dot, as the full line chart does.
  const closeRun = (): void => {
    if (inRun) d += isArea ? `L${lastXStr},${baseYStr}Z` : lone ? "h0" : "";
    inRun = false;
  };
  const visit = (rank: number, value: number): void => {
    const x = fmt(padX + rank * xScale);
    if (!inRun && isArea) d += `M${x},${baseYStr}`;
    lone = !inRun;
    d += (inRun || isArea ? "L" : "M") + x + "," + fmt(yOff - value * ky);
    inRun = true;
    lastXStr = x;
  };
  const pixelsPerSample = xScale * scale;
  for (let i = 0; i < n;) {
    const first = i++;
    const value = values[first]!;
    if (!isFiniteNum(value)) {
      closeRun();
      continue;
    }
    visit(first, value);
    if (!decimate) continue;

    const column = Math.floor(first * pixelsPerSample);
    // Multiplication decides column membership. Division gives a conservative
    // boundary so projecting every interior sample is unnecessary.
    const stop = Math.ceil((column + 0.999999) / pixelsPerSample);
    let min = value,
      max = value,
      low = first,
      high = first;
    for (; i < n && (i < stop || Math.floor(i * pixelsPerSample) === column); i++) {
      const next = values[i]!;
      if (!isFiniteNum(next)) break;
      if (next < min) {
        min = next;
        low = i;
      }
      if (next > max) {
        max = next;
        high = i;
      }
    }
    const earlier = Math.min(low, high),
      later = Math.max(low, high);
    if (earlier > first) visit(earlier, values[earlier]!);
    if (later > earlier) visit(later, values[later]!);
    if (i - 1 > later) visit(i - 1, values[i - 1]!);
  }
  closeRun();
  return d;
}

/** Mounts a zero-tab-stop, 2-DOM-node sparkline/compact chart synchronously into `element`. */
export function compact(element: HTMLElement, options: CompactOptions): CompactHandle {
  let doc = element.ownerDocument;
  let win = doc.defaultView;
  let root = doc.createElementNS(SVG_NS, "svg") as SVGSVGElement;
  root.setAttribute("class", "axylo axylo-compact");
  root.setAttribute("role", "img");
  let mark = doc.createElementNS(SVG_NS, "path");
  root.append(mark);
  element.append(root);

  let current: CompactOptions | null = options;
  let explicitW: number | undefined;
  let explicitH: number | undefined;
  let lastW = -1,
    lastH = -1,
    prevLabel = "",
    prevKind = "",
    prevColor = "",
    prevSw = -1;
  let unobserve: (() => void) | null = null;

  const fixedW = (): number | undefined => current?.width ?? explicitW;
  const fixedH = (): number | undefined => current?.height ?? explicitH;

  const paint = (resizeOnly?: true): void => {
    const currentOptions = current;
    if (!currentOptions) return;
    const host = element,
      svg = root,
      path = mark;
    const fw = fixedW(),
      fh = fixedH();
    const w = fw !== undefined && Number.isFinite(fw) && fw > 0 ? fw : host.clientWidth || 120;
    const h = fh !== undefined && Number.isFinite(fh) && fh > 0 ? fh : host.clientHeight || 32;
    if (resizeOnly && w === lastW && h === lastH) return;
    const kind = currentOptions.kind ?? "line";
    const paintColor = currentOptions.color ?? SeriesPaint.First;
    const sw = currentOptions.strokeWidth ?? 1.5;
    const label = currentOptions.label?.trim() || "Sparkline";
    const dpr = win?.devicePixelRatio || 1;

    if (label !== prevLabel) {
      svg.setAttribute("aria-label", label);
      prevLabel = label;
    }
    if (w !== lastW || h !== lastH) {
      svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
      svg.setAttribute("width", String(w));
      svg.setAttribute("height", String(h));
      lastW = w;
      lastH = h;
    }
    if (kind !== prevKind || paintColor !== prevColor || sw !== prevSw) {
      path.setAttribute("fill", kind === "line" ? "none" : paintColor);
      path.setAttribute("stroke", kind === "bar" ? "none" : paintColor);
      if (kind === "area") path.setAttribute("fill-opacity", "0.25");
      else if (prevKind === "area") path.removeAttribute?.("fill-opacity");
      if (kind === "bar") {
        if (prevKind && prevKind !== "bar") {
          path.removeAttribute?.("stroke-width");
          path.removeAttribute?.("stroke-linejoin");
          path.removeAttribute?.("stroke-linecap");
        }
      } else {
        path.setAttribute("stroke-width", String(sw));
        if (prevKind !== "line" && prevKind !== "area")
          path.setAttribute("stroke-linejoin", "round");
        if (kind === "line") path.setAttribute("stroke-linecap", "round");
        else if (prevKind === "line") path.removeAttribute?.("stroke-linecap");
      }
      prevKind = kind;
      prevColor = paintColor;
      prevSw = sw;
    }

    path.setAttribute(
      "d",
      encodeCompactPath(currentOptions.values, kind, w, h, sw, dpr, currentOptions.yDomain),
    );
  };

  const syncObserver = (): void => {
    const needObserver = fixedW() === undefined || fixedH() === undefined;
    if (!needObserver) {
      unobserve?.();
      unobserve = null;
      return;
    }
    if (!unobserve && win && typeof win.ResizeObserver === "function") {
      unobserve = watchCompactSize(doc, win, element, () => paint(true));
    }
  };

  paint();
  syncObserver();

  return {
    ready: (resolvedReady ??= Promise.resolve()),
    update(next) {
      if (!current) return;
      current = next;
      syncObserver();
      paint();
    },
    resize(width, height) {
      if (!current) return;
      explicitW = width;
      explicitH = height;
      syncObserver();
      paint();
    },
    destroy() {
      if (!current) return;
      const svg = root,
        stop = unobserve;
      // The handle can outlive both its borrowed data and its mounting document.
      current = win = null;
      root = mark = element = doc = undefined as never;
      prevLabel = prevColor = "";
      unobserve = null;
      try {
        stop?.();
      } finally {
        svg.remove();
      }
    },
  };
}

/** Alias for `compact`: ultra-lean 2-DOM-node sparkline for KPI cards and tables. */
export const sparkline = compact;
