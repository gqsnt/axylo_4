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

const fmt = (v: number): string => String(Math.round(v * 10) / 10);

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
    const baseY = h - (baseVal - y0) * ky;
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
        const yTop = Math.min(baseY, h - (hi - y0) * ky);
        const yBot = Math.max(baseY, h - (lo - y0) * ky);
        d += `M${fmt(c * bw)},${fmt(yTop)}h${bwStr}v${fmt(Math.max(0.5, yBot - yTop))}h${negBwStr}Z`;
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
        const yv = h - (v - y0) * ky;
        const yTop = Math.min(baseY, yv);
        d += `M${fmt(i * slot + off)},${fmt(yTop)}h${bwStr}v${fmt(Math.max(0.5, Math.abs(baseY - yv)))}h${negBwStr}Z`;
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
  const isArea = kind === "area";
  const baseYStr = isArea ? fmt(bottom - (baseVal - y0) * ky) : "";

  if (n === 1) {
    const v = values[0]!;
    if (!isFiniteNum(v)) return "";
    const yStr = fmt(bottom - (v - y0) * ky);
    return isArea
      ? `M${fmt(padX)},${baseYStr}L${fmt(padX)},${yStr}L${fmt(padX + plotW)},${yStr}L${fmt(padX + plotW)},${baseYStr}Z`
      : `M${fmt(w / 2 - 0.5)},${yStr}L${fmt(w / 2 + 0.5)},${yStr}`;
  }

  const xScale = plotW / (n - 1);
  let d = "",
    inRun = false,
    lastX = 0;

  const emit = (i: number): void => {
    const xv = padX + i * xScale;
    const xStr = fmt(xv);
    const yStr = fmt(bottom - (values[i]! - y0) * ky);
    if (!inRun) {
      d += isArea ? `M${xStr},${baseYStr}L${xStr},${yStr}` : `M${xStr},${yStr}`;
      inRun = true;
    } else {
      d += `L${xStr},${yStr}`;
    }
    lastX = xv;
  };
  const closeRun = (): void => {
    if (inRun && isArea) d += `L${fmt(lastX)},${baseYStr}Z`;
    inRun = false;
  };

  if (!decimate) {
    for (let i = 0; i < n; i++) {
      if (isFiniteNum(values[i]!)) emit(i);
      else closeRun();
    }
    closeRun();
    return d;
  }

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
  svg.setAttribute("class", "axylo-compact");
  svg.setAttribute("role", "img");
  const path = doc.createElementNS(SVG, "path");
  svg.append(path);
  element.append(svg);

  let current = options;
  let explicitW: number | undefined;
  let explicitH: number | undefined;
  let lastW = -1,
    lastH = -1;
  let observer: ResizeObserver | null = null;
  let destroyed = false;

  const fixedW = (): number | undefined => current.width ?? explicitW;
  const fixedH = (): number | undefined => current.height ?? explicitH;

  const paint = (): void => {
    if (destroyed) return;
    const fw = fixedW(),
      fh = fixedH();
    const w = fw !== undefined && Number.isFinite(fw) && fw > 0 ? fw : element.clientWidth || 120;
    const h = fh !== undefined && Number.isFinite(fh) && fh > 0 ? fh : element.clientHeight || 32;
    lastW = w;
    lastH = h;
    const kind = current.kind ?? "line";
    const paintColor = current.color ?? SERIES_PAINT[0];
    const sw = current.strokeWidth ?? 1.5;
    const label = current.label?.trim() || "Sparkline";
    const dpr = win?.devicePixelRatio || 1;

    svg.setAttribute("aria-label", label);
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("width", String(w));
    svg.setAttribute("height", String(h));

    path.setAttribute("fill", kind === "line" ? "none" : paintColor);
    path.setAttribute("stroke", kind === "bar" ? "none" : paintColor);
    if (kind === "area") path.setAttribute("fill-opacity", "0.25");
    else path.removeAttribute?.("fill-opacity");
    if (kind === "bar") {
      path.removeAttribute?.("stroke-width");
    } else {
      path.setAttribute("stroke-width", String(sw));
      path.setAttribute("stroke-linejoin", "round");
      if (kind === "line") path.setAttribute("stroke-linecap", "round");
    }

    path.setAttribute("d", encodeCompactPath(current.values, kind, w, h, sw, dpr, current.yDomain));
  };

  const syncObserver = (): void => {
    const needObserver = fixedW() === undefined || fixedH() === undefined;
    if (!needObserver) {
      observer?.disconnect();
      observer = null;
      return;
    }
    if (!observer && win && typeof win.ResizeObserver === "function") {
      observer = new win.ResizeObserver(() => {
        if (destroyed) return;
        const w = fixedW() ?? (element.clientWidth || 120);
        const h = fixedH() ?? (element.clientHeight || 32);
        if (w !== lastW || h !== lastH) paint();
      });
      observer.observe(element);
    }
  };

  paint();
  syncObserver();

  return {
    ready: Promise.resolve(),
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
      observer?.disconnect();
      observer = null;
      svg.remove();
    },
  };
}

/** Alias for `compact`: ultra-lean 2-DOM-node sparkline for KPI cards and tables. */
export const sparkline = compact;
