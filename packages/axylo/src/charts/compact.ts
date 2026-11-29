/**
 * Ultra-lean sparkline / compact chart (`axylo/charts/compact`) for KPI cards, tables, and dense
 * multi-chart dashboards.
 *
 * Renders synchronously into exactly 2 SVG DOM nodes (`<svg class="axylo-compact"><path/></svg>`)
 * with zero tab stops (`role="img"`, `aria-label`, no `tabindex`), skips `ResizeObserver` when fixed
 * `width` and `height` are provided, and applies DPR-aware min/max column decimation when
 * `values.length > 2 * width * dpr`. Nothing runs at import time.
 */
import { SERIES_PAINT } from "./basic-core.js";

const SVG = "http://www.w3.org/2000/svg";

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

function watchCompactSize(doc: Document, win: Window & typeof globalThis, el: Element, onResize: () => void): () => void {
  const map = (sharedRO ??= new WeakMap());
  let entry = map.get(doc);
  if (!entry) {
    const cbs = new Map<Element, () => void>();
    const ro = new win.ResizeObserver((entries: readonly ResizeObserverEntry[]) => {
      if (entries && entries.length) {
        for (const e of entries) {
          const target = e.target;
          if (target.isConnected === false) { ro.unobserve(target); cbs.delete(target); }
          else cbs.get(target)?.();
        }
      } else {
        for (const [target, cb] of [...cbs]) {
          if (target.isConnected === false) { ro.unobserve(target); cbs.delete(target); }
          else cb();
        }
      }
      if (!cbs.size) { ro.disconnect(); map.delete(doc); }
    });
    entry = { ro, cbs };
    map.set(doc, entry);
  }
  entry.cbs.set(el, onResize);
  entry.ro.observe(el);
  let active = true;
  return () => {
    if (!active) return;
    active = false;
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

  let y0: number, y1: number;
  if (
    explicitDomain &&
    Number.isFinite(explicitDomain[0]) &&
    Number.isFinite(explicitDomain[1]) &&
    explicitDomain[1] > explicitDomain[0]
  ) {
    y0 = explicitDomain[0];
    y1 = explicitDomain[1];
  } else {
    let min = Infinity,
      max = -Infinity;
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (isFiniteNum(v)) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (min > max) return "";
    if (kind === "bar") {
      if (min > 0) min = 0;
      if (max < 0) max = 0;
      y0 = min;
      y1 = min === max ? 1 : max;
    } else if (min === max) {
      const pad = Math.abs(min) * 0.1 || 1;
      y0 = min - pad;
      y1 = max + pad;
    } else {
      y0 = min;
      y1 = max;
    }
  }

  const scale = dpr > 1 && Number.isFinite(dpr) ? dpr : 1;
  const decimate = n > 2 * w * scale;
  const baseVal = y0 <= 0 && y1 >= 0 ? 0 : y0 > 0 ? y0 : y1;

  if (kind === "bar") {
    const ky = h / (y1 - y0);
    const yOff = h + y0 * ky;
    const baseY = yOff - baseVal * ky;
    let d = "";
    if (decimate) {
      const cols = Math.max(1, Math.floor(w * scale));
      const bw = w / cols;
      const bwStr = fmt(bw);
      const negBwStr = fmt(-bw);
      for (let c = 0; c < cols; c++) {
        const i0 = Math.floor((c * n) / cols);
        const i1 = Math.floor(((c + 1) * n) / cols);
        let lo = Infinity,
          hi = -Infinity;
        for (let i = i0; i < i1; i++) {
          const v = values[i]!;
          if (isFiniteNum(v)) {
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
        }
        if (lo > hi) continue;
        const yHi = yOff - hi * ky;
        const yLo = yOff - lo * ky;
        const yTop = baseY < yHi ? baseY : yHi;
        const yBot = baseY > yLo ? baseY : yLo;
        const bh = yBot - yTop;
        d += `M${fmt(c * bw)},${fmt(yTop)}h${bwStr}v${fmt(bh > 0.5 ? bh : 0.5)}h${negBwStr}Z`;
      }
    } else {
      const slot = w / n;
      const bw = Math.max(0.5, slot * (n > w * 0.5 ? 1 : 0.8));
      const off = (slot - bw) / 2;
      const bwStr = fmt(bw);
      const negBwStr = fmt(-bw);
      for (let i = 0; i < n; i++) {
        const v = values[i]!;
        if (!isFiniteNum(v)) continue;
        const yv = yOff - v * ky;
        const yTop = baseY < yv ? baseY : yv;
        const diff = baseY > yv ? baseY - yv : yv - baseY;
        d += `M${fmt(i * slot + off)},${fmt(yTop)}h${bwStr}v${fmt(diff > 0.5 ? diff : 0.5)}h${negBwStr}Z`;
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
    lastXStr = "";

  if (!decimate) {
    if (!isArea) {
      for (let i = 0; i < n; i++) {
        const v = values[i]!;
        if (isFiniteNum(v)) {
          const xStr = fmt(padX + i * xScale);
          const yStr = fmt(yOff - v * ky);
          if (!inRun) {
            d += `M${xStr},${yStr}`;
            inRun = true;
          } else {
            d += `L${xStr},${yStr}`;
          }
        } else {
          inRun = false;
        }
      }
      return d;
    }
    for (let i = 0; i < n; i++) {
      const v = values[i]!;
      if (isFiniteNum(v)) {
        const xStr = fmt(padX + i * xScale);
        const yStr = fmt(yOff - v * ky);
        if (!inRun) {
          d += `M${xStr},${baseYStr}L${xStr},${yStr}`;
          inRun = true;
        } else {
          d += `L${xStr},${yStr}`;
        }
        lastXStr = xStr;
      } else if (inRun) {
        d += `L${lastXStr},${baseYStr}Z`;
        inRun = false;
      }
    }
    if (inRun) d += `L${lastXStr},${baseYStr}Z`;
    return d;
  }

  const emit = (i: number): void => {
    const xStr = fmt(padX + i * xScale);
    const yStr = fmt(yOff - values[i]! * ky);
    if (!inRun) {
      d += isArea ? `M${xStr},${baseYStr}L${xStr},${yStr}` : `M${xStr},${yStr}`;
      inRun = true;
    } else {
      d += `L${xStr},${yStr}`;
    }
    lastXStr = xStr;
  };
  const closeRun = (): void => {
    if (inRun && isArea) d += `L${lastXStr},${baseYStr}Z`;
    inRun = false;
  };

  const kxPix = xScale * scale;
  let col = -1,
    nextK = -1,
    fI = -1,
    mnI = -1,
    mxI = -1,
    lI = -1,
    mnV = Infinity,
    mxV = -Infinity;

  const flush = (): void => {
    if (fI < 0) return;
    const b = Math.min(mnI, mxI),
      c = Math.max(mnI, mxI);
    emit(fI);
    if (b > fI) emit(b);
    if (c > b) emit(c);
    if (lI > c) emit(lI);
    fI = -1;
  };

  for (let i = 0; i < n; i++) {
    const v = values[i]!;
    if (!isFiniteNum(v)) {
      flush();
      closeRun();
      col = -1;
      nextK = -1;
      continue;
    }
    if (!(i < nextK)) {
      const c = Math.floor(i * kxPix);
      if (c !== col) {
        flush();
        col = c;
        nextK = Math.max(i + 1, Math.min(n, Math.ceil((c + 0.999999) / kxPix) || 0));
        fI = mnI = mxI = i;
        mnV = mxV = v;
      } else {
        nextK = i + 1;
      }
    }
    if (v < mnV) {
      mnV = v;
      mnI = i;
    }
    if (v > mxV) {
      mxV = v;
      mxI = i;
    }
    lI = i;
  }
  flush();
  closeRun();
  return d;
}

/** Mounts a zero-tab-stop, 2-DOM-node sparkline/compact chart synchronously into `element`. */
export function compact(element: HTMLElement, options: CompactOptions): CompactHandle {
  const doc = element.ownerDocument;
  const win = doc.defaultView;
  const svg = doc.createElementNS(SVG, "svg") as SVGSVGElement;
  svg.setAttribute("class", "axylo axylo-compact");
  svg.setAttribute("role", "img");
  const path = doc.createElementNS(SVG, "path");
  svg.append(path);
  element.append(svg);

  let current = options;
  let explicitW: number | undefined;
  let explicitH: number | undefined;
  let lastW = -1,
    lastH = -1,
    prevLabel = "",
    prevKind = "",
    prevColor = "",
    prevSw = -1;
  let unobserve: (() => void) | null = null;
  let destroyed = false;

  const fixedW = (): number | undefined => current.width ?? explicitW;
  const fixedH = (): number | undefined => current.height ?? explicitH;

  const paint = (): void => {
    if (destroyed) return;
    const fw = fixedW(),
      fh = fixedH();
    const w = fw !== undefined && Number.isFinite(fw) && fw > 0 ? fw : element.clientWidth || 120;
    const h = fh !== undefined && Number.isFinite(fh) && fh > 0 ? fh : element.clientHeight || 32;
    const kind = current.kind ?? "line";
    const paintColor = current.color ?? SERIES_PAINT[0];
    const sw = current.strokeWidth ?? 1.5;
    const label = current.label?.trim() || "Sparkline";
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
        if (prevKind !== "line" && prevKind !== "area") path.setAttribute("stroke-linejoin", "round");
        if (kind === "line") path.setAttribute("stroke-linecap", "round");
        else if (prevKind === "line") path.removeAttribute?.("stroke-linecap");
      }
      prevKind = kind;
      prevColor = paintColor;
      prevSw = sw;
    }

    path.setAttribute("d", encodeCompactPath(current.values, kind, w, h, sw, dpr, current.yDomain));
  };

  const syncObserver = (): void => {
    const needObserver = fixedW() === undefined || fixedH() === undefined;
    if (!needObserver) {
      unobserve?.();
      unobserve = null;
      return;
    }
    if (!unobserve && win && typeof win.ResizeObserver === "function") {
      unobserve = watchCompactSize(doc, win, element, () => {
        if (destroyed) return;
        const w = fixedW() ?? (element.clientWidth || 120);
        const h = fixedH() ?? (element.clientHeight || 32);
        if (w !== lastW || h !== lastH) paint();
      });
    }
  };

  paint();
  syncObserver();

  return {
    ready: (resolvedReady ??= Promise.resolve()),
    update(next) {
      if (destroyed) return;
      current = next;
      syncObserver();
      paint();
    },
    resize(width, height) {
      if (destroyed) return;
      explicitW = width;
      explicitH = height;
      syncObserver();
      paint();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      unobserve?.();
      unobserve = null;
      svg.remove();
    },
  };
}

/** Alias for `compact`: ultra-lean 2-DOM-node sparkline for KPI cards and tables. */
export const sparkline = compact;
