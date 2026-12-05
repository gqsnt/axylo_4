import type {
  AnyFeature,
  CapabilitiesOf,
  Diagnostic,
  DiagnosticSink,
  FeatureIdCheck,
  MountOptions,
  ShellChart,
  ShellHost,
} from "../shell/contracts.js";
import { setAttr, svgNode, type NumberText, type TableDriver } from "../shell/runtime.js";
import { mountCssChart as mount } from "./basic-core.js";
import { navigateIndex, noHit, pageOf, report, wrapPrepared } from "./basic-core.js";
import {
  axes,
  boxPath,
  inPlot,
  inRange,
  numberText,
  plotFor,
  plotGeometry,
  pointFocusCoords,
  resolveOrderedX,
  round,
  sortFiniteX,
  xReadout,
  validDomains,
  type CartesianOptions,
} from "./basic-cartesian.js";
import { domainOf, lowerBound, project, type Domain, type Plot } from "./cartesian-core.js";
import { beginMarks } from "./extension-core.js";
import { BG_INK } from "./polar-core.js";

export interface CandlestickOptions extends CartesianOptions {
  /** Columns are borrowed, never copied. */
  readonly x: ArrayLike<number>;
  readonly open: ArrayLike<number>;
  readonly high: ArrayLike<number>;
  readonly low: ArrayLike<number>;
  readonly close: ArrayLike<number>;
  readonly volume?: ArrayLike<number>;
  readonly upColor?: string;
  readonly downColor?: string;
}
export interface CandlestickPoint {
  readonly index: number;
  readonly x: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number | null;
}
interface CandlestickState {
  readonly options: CandlestickOptions;
  readonly formatX: NumberText;
  readonly sink: DiagnosticSink;
  /** Source rows in x order (null when already sorted). */
  readonly order: Uint32Array | null;
  /** Only invalid price rows need a mask; invalid volume does not hide a candle. */
  readonly omitted: Uint8Array | null;
  readonly finiteX: number;
  readonly shown: number;
  readonly xDomain: Domain;
  readonly yDomain: Domain;
  readonly maxVolume: number;
  plot: Plot | null;
  pricePlot: Plot | null;
  first: number;
  end: number;
  /** Ranks of drawn candles in x order, built on the first hit test. */
  hits: Uint32Array | null;
}

const rowOf = (s: CandlestickState, rank: number): number => s.order?.[rank] ?? rank;

function paintBodies(
  marks: ReturnType<typeof beginMarks>,
  kind: "candle" | "volume",
  paths: readonly string[],
  colors: readonly string[],
): void {
  const opacity = kind === "volume" ? 0.5 : null;
  // Paths are up, the rising hollows (candles only) and down. The hollows sit between the
  // bodies, which they never overlap: a falling body that disappears is then the last path
  // and is removed rather than recycled.
  paths.forEach((d, i) => {
    if (d)
      marks.write("path", {
        class: `axylo-${kind}-${["up", "hollow", "down"][i]}`,
        d,
        fill: colors[i]!,
        "fill-opacity": opacity,
      });
  });
  marks.finish();
}

function pointOf(s: CandlestickState, rank: number): CandlestickPoint {
  const i = rowOf(s, rank),
    o = s.options;
  return {
    index: i,
    x: o.x[i]!,
    open: o.open[i]!,
    high: o.high[i]!,
    low: o.low[i]!,
    close: o.close[i]!,
    volume: o.volume?.[i] ?? null,
  };
}

export const candlestickDriver: TableDriver<
  CandlestickOptions,
  CandlestickState,
  CandlestickPoint
> = {
  cssTheme: true,
  adoptSvg: true,
  kind: "candlestick",
  defaultLookupMode: "x",
  prepare(options, sink) {
    if (!validDomains(options, sink)) return { ok: false };
    const { x, open, high, low, close, volume } = options,
      n = x.length,
      fin = Number.isFinite;
    if (
      open.length !== n ||
      high.length !== n ||
      low.length !== n ||
      close.length !== n ||
      (volume && volume.length !== n)
    ) {
      report(
        sink,
        { code: "AX100", severity: "error", field: "open" },
        __DEV__
          ? "The x, open, high, low, close and volume columns must have the same length."
          : "",
      );
      return { ok: false };
    }
    let omitted: Uint8Array | null = null;
    let xmin = Infinity,
      xmax = -Infinity,
      ymin = Infinity,
      ymax = -Infinity,
      maxVolume = 0,
      sorted = true,
      previousX = -Infinity,
      finiteX = 0,
      bad = 0,
      firstBad = -1,
      ohlc = 0,
      firstOhlc = -1,
      neg = 0,
      firstNeg = -1,
      badVol = 0,
      firstBadVol = -1;
    for (let i = 0; i < n; i++) {
      const t = x[i]!,
        o = open[i]!,
        h = high[i]!,
        l = low[i]!,
        c = close[i]!;
      const hasX = fin(t);
      if (hasX) finiteX++;
      const key = hasX ? t : Infinity;
      if (key < previousX) sorted = false;
      previousX = key;
      // Checked one by one: a sum of finite values can overflow, and Infinity - Infinity hides which column failed.
      const finite = hasX && fin(o) && fin(h) && fin(l) && fin(c);
      if (!finite || l > Math.min(o, c) || h < Math.max(o, c)) {
        (omitted ??= new Uint8Array(n))[i] = 1;
        if (finite) {
          if (!ohlc++) firstOhlc = i;
        } else if (!bad++) firstBad = i;
        continue;
      }
      if (t < xmin) xmin = t;
      if (t > xmax) xmax = t;
      if (l < ymin) ymin = l;
      if (h > ymax) ymax = h;
      if (volume) {
        const v = volume[i]!;
        if (!fin(v)) {
          if (!badVol++) firstBadVol = i;
        } else if (v < 0) {
          if (!neg++) firstNeg = i;
        } else if (v > maxVolume) maxVolume = v;
      }
    }
    const warn = (
      code: Diagnostic["code"],
      field: string,
      index: number,
      count: number,
      msg: string,
    ): void => {
      if (count) report(sink, { code, severity: "warning", field, index, count }, msg);
    };
    warn(
      "AX103",
      "x",
      firstBad,
      bad,
      __DEV__ ? "Candles with a non-finite value are omitted." : "",
    );
    warn(
      "AX180",
      "high",
      firstOhlc,
      ohlc,
      __DEV__
        ? `${ohlc} candles have a high below the larger of open and close, or a low above the smaller; they are left out and stay in the table.`
        : "",
    );
    warn("AX181", "volume", firstNeg, neg, __DEV__ ? "Negative volume bars are left out." : "");
    warn(
      "AX103",
      "volume",
      firstBadVol,
      badVol,
      __DEV__ ? "Non-finite volume bars are left out." : "",
    );
    if (options.strict && (bad || ohlc || neg || badVol)) return { ok: false };
    return wrapPrepared({
      options,
      formatX: xReadout(options, sink),
      sink,
      order: sorted ? null : sortFiniteX(x),
      omitted,
      finiteX,
      shown: n - bad - ohlc,
      maxVolume,
      plot: null,
      pricePlot: null,
      first: 0,
      end: 0,
      hits: null,
      xDomain: options.xDomain ?? domainOf(xmin, xmax),
      yDomain: options.yDomain ?? domainOf(ymin, ymax),
    });
  },
  measureAndRender(s, env, svg, dirty) {
    if (!(dirty & 3) && s.plot) return;
    const full = (s.plot = plotFor(svg, env, s.sink));
    if (!full) {
      s.pricePlot = null;
      return;
    }
    const o = s.options,
      fin = Number.isFinite,
      // The volume pane takes the bottom fifth of the plot, below the price pane.
      pane = o.volume ? Math.max(0, Math.round(full.height * 0.2)) : 0,
      price: Plot = (s.pricePlot = {
        left: full.left,
        top: full.top,
        width: full.width,
        height: full.height - pane - (pane ? 4 : 0),
      }),
      group = axes(
        svg,
        env,
        price,
        o,
        s.sink,
        s.xDomain,
        s.yDomain,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      ),
      xg = svg.children[2];
    full.left = price.left;
    full.width = price.width;
    if (xg) setAttr(xg, "transform", pane ? `translate(0,${full.height - price.height})` : null);
    s.hits = null;
    const at = (rank: number): number => o.x[rowOf(s, rank)]!,
      [x0, x1] = s.xDomain,
      // Candles in view, not in the data, so a zoomed window of a long series keeps its bodies.
      n = Math.max(1, lowerBound(s.finiteX, x1, at, true) - lowerBound(s.finiteX, x0, at)),
      dense = n > full.width,
      body = Math.max(1, (full.width / n) * 0.7),
      right = full.left + full.width,
      base = full.top + full.height,
      px = (rank: number): number => project(at(rank), s.xDomain, full.left, full.width),
      py = (v: number): number => project(v, s.yDomain, price.top + price.height, -price.height),
      { open, close, high, low, volume: vol } = o,
      volumeAt = (i: number): number => {
        const v = vol?.[i] ?? -1;
        return fin(v) && v >= 0 ? v : -1;
      };
    // Sparse glyphs can cross an edge even with their centre outside. Dense bars are already
    // confined to plot columns, so their envelopes only take samples whose centres are in view.
    const position = dense ? at : px;
    const first = (s.first = lowerBound(
      s.finiteX,
      dense ? x0 : full.left - body / 2,
      position,
      !dense,
    ));
    const end = (s.end = lowerBound(
      s.finiteX,
      dense ? x1 : right + body / 2,
      position,
      dense,
      first,
    ));
    // Rising and falling differ in fill as well as hue (the hollow-candle convention), so the
    // direction survives colour-vision deficiency, greyscale print and forced colours: the two
    // default inks are only 1.26:1 apart in luminance. Bodies keep their full outline; a
    // background-coloured inset (bodies[1]) leaves a 1px rim in the rising ink and hides the wick.
    const bodies = ["", "", ""],
      bars = ["", "", ""];
    let wicks = "",
      saturated = 0,
      maxVol = 0;
    const volumeHeight = (value: number) => (value / maxVol) * pane;
    const drawVolume = (direction: number, left: number, width: number, height: number): void => {
      const w = round(width);
      bars[direction] += `M${round(left)},${round(base - height)}h${w}V${base}h${-w}Z`;
    };
    const draw = (
      cx: number,
      left: number,
      bw: number,
      oo: number,
      cc: number,
      hi: number,
      lo: number,
    ): number => {
      // 0 rising, 2 falling: the index of its body path.
      const direction = cc >= oo ? 0 : 2,
        top = py(Math.max(oo, cc)),
        height = Math.max(1, py(Math.min(oo, cc)) - top);
      wicks += `M${round(cx)},${round(py(hi))}V${round(py(lo))}`;
      bodies[direction] += boxPath(round(left), round(top), round(bw), round(height));
      if (!direction && bw >= 4 && height >= 3)
        bodies[1] += boxPath(round(left + 1), round(top + 1), round(bw - 2), round(height - 2));
      return direction;
    };
    if (!dense) {
      if (pane)
        for (let rank = first; rank < end; rank++) {
          const i = rowOf(s, rank);
          if (!s.omitted?.[i]) maxVol = Math.max(maxVol, volumeAt(i));
        }
      for (let rank = first; rank < end; rank++) {
        const i = rowOf(s, rank);
        if (s.omitted?.[i]) continue;
        const cx = px(rank),
          left = cx - body / 2,
          direction = draw(cx, left, body, open[i]!, close[i]!, high[i]!, low[i]!);
        if (maxVol > 0) {
          const v = volumeAt(i);
          if (v < 0) continue;
          // The volume layer sits outside the price clip.
          const entering = cx < full.left || cx > right;
          const vl = entering ? Math.max(full.left, left) : left;
          drawVolume(
            direction,
            vl,
            entering ? Math.min(right, left + body) - vl : body,
            volumeHeight(v),
          );
        }
      }
    } else if (first < end) {
      // The sorted run is a finished price candle as soon as its column changes. Only
      // volume needs to wait until the largest visible column sum is known.
      const w = Math.ceil(full.width);
      const volume = pane ? new Float64Array(2 * Math.min(w, end - first)) : null;
      const columnAt = (rank: number): number =>
        Math.min(w - 1, Math.max(0, Math.floor(project(at(rank), s.xDomain, 0, full.width))));
      let used = 0;
      const { omitted } = s;
      let nextColumn = columnAt(first);
      for (let rank = first; rank < end;) {
        const column = nextColumn;
        let stop = rank + 1;
        // Sorted x puts every intervening rank in this column when the block's last rank is here.
        while (stop + 16 <= end && columnAt(stop + 15) === column) stop += 16;
        while (stop < end && (nextColumn = columnAt(stop)) === column) stop++;
        let firstRow = -1,
          lastRow = -1,
          peak = -Infinity,
          trough = Infinity,
          sum = -1;
        for (; rank < stop; rank++) {
          const i = rowOf(s, rank);
          if (omitted?.[i]) continue;
          if (firstRow < 0) firstRow = i;
          lastRow = i;
          peak = Math.max(peak, high[i]!);
          trough = Math.min(trough, low[i]!);
          if (volume) {
            const v = volumeAt(i);
            if (v >= 0) sum = Math.max(0, sum) + v;
          }
        }
        if (firstRow < 0) continue;
        const left = full.left + column;
        const direction = draw(left + 0.5, left, 1, open[firstRow]!, close[lastRow]!, peak, trough);
        if (volume && sum >= 0) {
          if (fin(sum)) maxVol = Math.max(maxVol, sum);
          else saturated++;
          // A signed one-based column keeps the direction even at column zero.
          volume[used++] = direction ? -(column + 1) : column + 1;
          volume[used++] = sum;
        }
      }
      for (let j = 0; j < used; j += 2) {
        const key = volume![j]!,
          v = volume![j + 1]!;
        drawVolume(
          key < 0 ? 2 : 0,
          full.left + (Math.abs(key) - 1),
          1,
          fin(v) ? (maxVol > 0 ? volumeHeight(v) : 0) : pane,
        );
      }
    }
    if (saturated)
      report(
        s.sink,
        { code: "AX181", severity: "warning", field: "volume", count: saturated },
        __DEV__
          ? `${saturated} volume columns sum past the largest number and are drawn at the top of the volume scale.`
          : "",
      );
    const colors = [
      o.upColor ?? "#2a9d58",
      // The chart's own surface: empty on a dark page, Canvas in forced colours.
      BG_INK,
      o.downColor ?? "#d1495b",
    ];
    setAttr(group, "data-series", 0);
    const marks = beginMarks(group);
    if (wicks)
      marks.write("path", { class: "axylo-wick", d: wicks, stroke: "currentColor", fill: "none" });
    paintBodies(marks, "candle", bodies, colors);
    let volume: Element | undefined;
    let overlay: Element | null = null;
    for (const child of svg.children) {
      const cls = child.getAttribute("class");
      if (cls === "axylo-volume") volume = child;
      else if (cls === "axylo-overlay") overlay = child;
    }
    if (pane) {
      volume ??= svg.insertBefore(
        svgNode(svg.ownerDocument, "g", { class: "axylo-volume", "data-series": 0 }),
        overlay,
      );
      paintBodies(beginMarks(volume), "volume", bars, colors);
    } else volume?.remove();
  },
  summary(s) {
    const { shown } = s;
    const n = s.options.x.length;
    return `${s.options.label ?? "Candlestick chart"}: ${n} candles${shown < n ? `, ${shown} drawn` : ""}, x from ${numberText(s.xDomain[0])} to ${numberText(s.xDomain[1])}, prices from ${numberText(s.yDomain[0])} to ${numberText(s.yDomain[1])}${s.options.volume ? `, volume up to ${numberText(s.maxVolume)}` : ""}.`;
  },
  readPoint(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const p = pointOf(s, index);
    return {
      index,
      point: p,
      text: `${s.formatX(p.x)}: open ${numberText(p.open)}, high ${numberText(p.high)}, low ${numberText(p.low)}, close ${numberText(p.close)}${p.volume === null ? "" : `, volume ${numberText(p.volume)}`}`,
    };
  },
  navigate: (s, index, key) => navigateIndex(s.options.x.length, index, key),
  table: (s, page, size, raw: NumberText = numberText) =>
    pageOf(["X", "Open", "High", "Low", "Close", "Volume"], s.options.x.length, page, size, (i) => {
      const p = pointOf(s, i);
      return [
        raw(p.x),
        raw(p.open),
        raw(p.high),
        raw(p.low),
        raw(p.close),
        p.volume === null ? "" : raw(p.volume),
      ];
    }),
  createLookup(s) {
    const plot = s.plot;
    if (!plot) return { hit: noHit };
    const x = s.options.x,
      [x0, x1] = s.xDomain;
    const { first, end, omitted } = s;
    if (omitted && !s.hits) {
      const ranks = new Uint32Array(end - first);
      let k = 0;
      for (let rank = first; rank < end; rank++) if (!omitted[rowOf(s, rank)]) ranks[k++] = rank;
      s.hits = ranks.subarray(0, k);
    }
    const ranks = s.hits;
    const count = ranks?.length ?? end - first;
    if (!count) return { hit: noHit };
    const rankAt = (k: number) => ranks?.[k] ?? first + k;
    const at = (k: number) => x[rowOf(s, rankAt(k))]!;
    return {
      hit(px, py) {
        if (!inPlot(plot, px, py)) return null;
        const target = x0 + ((px - plot.left) / plot.width) * (x1 - x0);
        let lo = lowerBound(count - 1, target, at);
        if (lo > 0 && Math.abs(at(lo - 1) - target) <= Math.abs(at(lo) - target)) lo--;
        return {
          index: rankAt(lo),
          distance: Math.abs(project(at(lo), s.xDomain, plot.left, plot.width) - px),
        };
      },
    };
  },
  geometry: (s) => plotGeometry(s.pricePlot, s.xDomain, s.yDomain),
  focusCoords(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const i = rowOf(s, index);
    return !s.omitted?.[i]
      ? pointFocusCoords(s.pricePlot, s.options.x[i]!, s.options.close[i]!, s.xDomain, s.yDomain)
      : null;
  },
  keyOf(s, index) {
    if (!inRange(index, s.options.x.length)) return null;
    const xv = s.options.x[rowOf(s, index)]!;
    return Number.isFinite(xv) ? xv : null;
  },
  resolveKey: (s, key) => resolveOrderedX(s.options.x, s.order, s.finiteX, key),
};

export type CandlestickHost = ShellHost<CandlestickOptions, CandlestickPoint>;
type CandlestickFeature = AnyFeature<CandlestickHost>;

export function candlestick<const Features extends readonly CandlestickFeature[]>(
  element: HTMLElement,
  options: CandlestickOptions,
  extra: Omit<MountOptions<CandlestickOptions, Features & FeatureIdCheck<Features>>, "options"> & {
    readonly features: Features & FeatureIdCheck<Features>;
  },
): ShellChart<CandlestickOptions, CandlestickPoint, CapabilitiesOf<Features>>;
export function candlestick<
  const Features extends readonly CandlestickFeature[] | undefined = undefined,
>(
  element: HTMLElement,
  options: CandlestickOptions,
  extra?: Omit<
    MountOptions<CandlestickOptions, Features & FeatureIdCheck<NonNullable<Features>>>,
    "options"
  >,
): ShellChart<CandlestickOptions, CandlestickPoint>;
export function candlestick(
  element: HTMLElement,
  options: CandlestickOptions,
  extra?: Omit<
    MountOptions<CandlestickOptions, readonly CandlestickFeature[] | undefined>,
    "options"
  >,
): ShellChart<CandlestickOptions, CandlestickPoint> {
  return mount(element, candlestickDriver, { ...extra, options });
}
