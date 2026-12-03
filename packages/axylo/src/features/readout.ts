// Shared readout for default and opt-in mounts.
import type {
  FeaturePlugin,
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  LookupMode,
} from "../shell/contracts.js";
import {
  guideLayer,
  hoverReading,
  internalsOf,
  matchSeries,
  setAttr,
  svgNode,
  type ColumnReading,
  type ColumnRow,
  type MountInternals,
  type SeriesIdentity,
  type HoverPayload,
} from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";
import {
  drawGuide,
  emphasizeSeries,
  makeGuide,
  pointerFrame,
  readouts,
  watchPosition,
  type PointerReadout,
  listen,
} from "./pointer-frame.js";

const within = (target: Element, related: Node | null): boolean =>
  !!related && (target === related || !!target.contains?.(related));
import type { PointerHost, TooltipOptions } from "./tooltip.js";

type Readable = LookupIndex & {
  readonly read?: (index: number) => string | null;
  /** Private structural extension: every series at the hit's x column or category. */
  readonly describe?: (index: number) => ColumnReading | null;
};
/** Rows shown before the readout folds the rest into a "+N more" footer. */
const MAX_ROWS = 8;
type Rect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly sx: number;
  readonly sy: number;
};

export function tooltip(opts: TooltipOptions = {}): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      const inner = internalsOf(host.chart);
      const shared: PointerReadout = {};
      readouts.set(host, shared);
      let cleanup: (() => void) | undefined;
      const attach = (svg?: SVGSVGElement) => {
        if (svg && readouts.get(host) === shared) {
          const mode =
            opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
          cleanup = bindReadout(host, svg, inner, mode, opts, shared);
        }
      };
      const svg = host.svg ?? inner?.svg;
      if (svg) attach(svg);
      else
        host.chart.ready.then(
          () => attach(host.svg),
          () => {},
        );
      return () => {
        readouts.delete(host);
        cleanup?.();
      };
    },
  };
}

export function lineReadout(): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      return bindReadout(host, host.svg!, internalsOf(host.chart), "x", {});
    },
  };
}

function bindReadout(
  host: PointerHost,
  svg: SVGSVGElement,
  inner: MountInternals | null,
  mode: LookupMode,
  opts: TooltipOptions,
  shared?: PointerReadout,
): () => void {
  let active: ReturnType<typeof openReadout> | undefined;
  const open = () => (active ??= openReadout(host, svg, inner, opts, mode, shared));
  const off = listen(svg, {
    pointermove: (e) => open().pointermove(e),
    pointerdown: (e) => {
      if (e.pointerType && e.pointerType !== "mouse") open().tap(e);
    },
    pointerleave: (e) => active?.leave(e),
    keydown: (e) => active?.key(e),
    click: () => active?.click(),
  });
  const offFocus = host.chart.on?.("focus", (detail) => {
    if (detail && feelRoot(svg).activeElement === svg)
      open().focusReading(detail as KeyboardReading<unknown>);
  });
  return () => {
    off();
    offFocus?.();
    active?.close();
    active = undefined;
  };
}

function seriesOf(options: unknown): readonly SeriesIdentity[] | undefined {
  const { data, series, layers } = (options ?? {}) as {
    readonly data?: { readonly series?: readonly SeriesIdentity[] };
    readonly series?: readonly SeriesIdentity[];
    readonly layers?: readonly SeriesIdentity[];
  };
  return data?.series ?? series ?? layers;
}

function seriesAt(inner: MountInternals | null, index: number, point: unknown): number | undefined {
  return (
    inner?.driver.seriesIndex?.(inner.state(), index) ??
    (point as { seriesIndex?: number })?.seriesIndex
  );
}

/** Bind a pin to the driver's exact domain key and the series that supplied the reading. */
function captureDatum(inner: MountInternals, index: number): () => number {
  const key = inner.keyOf(index);
  if (key == null) return () => index;
  let series = seriesAt(inner, index, inner.readPoint(index)?.point);
  let source = seriesOf(inner.host.options());
  return () => {
    const next = seriesOf(inner.host.options());
    if (source && series !== undefined && source !== next) {
      series = next ? matchSeries(source, next).indexOf(series) : -1;
      source = next;
    }
    const at = series === -1 ? -1 : inner.resolveKey(key, series);
    // Peer sync can resolve a nearby key; a pin stays on the exact value.
    return at >= 0 && inner.keyOf(at) === key ? at : -1;
  };
}

function openReadout(
  host: PointerHost,
  svg: SVGSVGElement,
  inner: MountInternals | null,
  opts: TooltipOptions,
  mode: LookupMode,
  readout?: PointerReadout,
) {
  const doc = svg.ownerDocument;
  const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
  const stage = svg.parentElement ?? host.figure ?? host.element;
  let tip: HTMLDivElement | null = null,
    rect: Rect | null = null,
    gone = false,
    stopEscape: (() => void) | undefined,
    stopTip: (() => void) | undefined,
    unwatch: (() => void) | undefined,
    // The datum Escape dismissed; the tip stays hidden until the pointer reaches another one.
    dismissed = -1,
    current = -1,
    pinned: (() => number) | undefined,
    width = 0,
    height = 0,
    strip = true,
    tipWidth = 0,
    tipHeight = 0,
    anchorX = 0,
    anchorY = 0,
    lastX = -1,
    lastY = 0,
    lastSide = -1,
    lastPlaceMs = 0,
    keyboard = false,
    visibleRows = 0;
  let columnLookup: Readable | null | undefined;
  let column: ColumnReading | null | undefined;
  let displayed: readonly ColumnRow[] | undefined;
  let observer: ResizeObserver | undefined;
  let head: HTMLDivElement | undefined;
  const rowEls: HTMLDivElement[] = [];
  let more: HTMLDivElement | null = null;
  const setStageState = (): void => {
    setAttr(
      stage,
      "class",
      (stage.getAttribute("class") ?? "").replace(/ axylo-(tip-strip|pinned)\b/g, "") +
        (strip ? " axylo-tip-strip" : "") +
        (pinned ? " axylo-pinned" : ""),
    );
  };
  const snap = (): void => {
    lastSide = -1;
    if (tip) setAttr(tip, "class", "axylo-tooltip");
  };
  const place = (): void => {
    const el = tip!;
    if (!tipWidth) {
      setStageState();
      // The width is intrinsic to the readout. Measure again when its content or available space changes.
      tipWidth = el.offsetWidth;
      tipHeight = el.offsetHeight;
    }
    const beside = (p: number, size: number, span: number): number =>
      Math.max(0, Math.min(span - size, p + 12 + size <= span ? p + 12 : p - 12 - size));
    const x = strip ? 0 : beside(anchorX, tipWidth, width),
      y = beside(anchorY, tipHeight, height),
      side = +(x > anchorX) + 2 * +(y > anchorY),
      now = performance.now(),
      moved = x !== lastX || y !== lastY;
    setAttr(
      el,
      "class",
      moved &&
        !pinned &&
        side === lastSide &&
        Math.max(Math.abs(x - lastX), Math.abs(y - lastY)) <= 24 &&
        now - lastPlaceMs >= 100
        ? "axylo-tooltip axylo-tip-glide"
        : "axylo-tooltip",
    );
    lastSide = side;
    lastPlaceMs = now;
    if (moved) {
      lastX = x;
      lastY = y;
      // CSSOM keeps the transform compatible with style-src 'self'.
      el.style.transform = `translate(${x}px,${y}px)`;
    }
  };
  const viewport = (): Rect => {
    if (rect) return rect;
    if (!unwatch) {
      if (readout) readout.bounds = viewport;
      unwatch = watchPosition(doc.defaultView, invalidateRect);
    }
    const { left, top, width: bw, height: bh } = svg.getBoundingClientRect();
    const w = svg.clientWidth || bw;
    const h = svg.clientHeight || bh;
    width = Math.min(w, stage.clientWidth || w);
    height = Math.min(h, stage.clientHeight || h);
    strip = width < 200 || height < 120;
    return (rect = {
      width: w,
      height: h,
      left,
      top,
      sx: bw / w || 1,
      sy: bh / h || 1,
    });
  };
  let scrub: SVGGElement | undefined;
  const syncScrub = (index: number): void => {
    const marks =
      visibleRows &&
      displayed &&
      inner?.driver.hoverColumn?.(
        inner.state(),
        index,
        displayed.map((row) => row.seriesIndex),
      );
    if (!marks) {
      if (scrub) setAttr(scrub, "display", "none");
      return;
    }
    if (!scrub) {
      scrub = svgNode(doc, "g", { class: "axylo-scrub", "data-axylo-transient": 1 });
      scrub.append(
        svgNode(doc, "line", {
          class: "axylo-scrub-guide",
          "data-axylo-transient": 1,
          stroke: "var(--axylo-axis, var(--axylo-default-axis, #5f6470))",
          "stroke-opacity": 0.5,
        }),
      );
      guideLayer(inner!)().append(scrub);
    }
    setAttr(scrub, "display", "inline");
    const line = scrub.children[0]!;
    setAttr(line, "x1", marks.x);
    setAttr(line, "x2", marks.x);
    setAttr(line, "y1", marks.top);
    setAttr(line, "y2", marks.top + marks.height);
    let at = 1;
    for (const { x, y, color } of marks.dots) {
      // Halo then dot: a 3px ring of the series colour at 22% behind a solid dot.
      for (let k = 0; k < 2; k++) {
        let c = scrub.children[at++];
        if (!c) {
          c = svgNode(
            doc,
            "circle",
            k
              ? { "data-axylo-transient": 1, class: "axylo-scrub-dot", r: 4 }
              : {
                  "data-axylo-transient": 1,
                  class: "axylo-halo",
                  r: 6.5,
                  fill: "none",
                  "stroke-width": 3,
                  "stroke-opacity": 0.22,
                },
          );
          scrub.append(c);
        }
        setAttr(c, "cx", x);
        setAttr(c, "cy", y);
        setAttr(c, k ? "fill" : "stroke", color);
      }
    }
    // Re-read the children each pass: some DOM adapters replace the collection on removal.
    while (scrub.children.length > at) scrub.lastElementChild!.remove();
  };
  // Only layout changes (resize, scroll) expire the rect; a resize already reads layout, so a pin re-places.
  const invalidateRect = (): void => {
    rect = null;
    tipWidth = 0;
    snap();
  };
  const visibleRow = (r: ColumnRow): boolean => isSeriesVisible(host.chart, r.seriesIndex);
  const onRender = (): void => {
    // A keyboard focus paint follows the input that already placed the tip.
    if (!keyboard) {
      column = undefined;
      snap();
    }
    keyboard = false;
    if (tip?.hidden !== false) return;
    if (inner && (pinned || hasHiddenSeries(host.chart))) {
      const index = pinned?.() ?? current;
      const reading = inner.readPoint(index);
      if (!reading || !isSeriesVisible(host.chart, seriesAt(inner, index, reading.point) ?? -1)) {
        unpin();
        return clearHover();
      }
      if (pinned) {
        if (!rect) viewport();
        const coords = inner.driver.focusCoords?.(inner.state(), index);
        apply(coords?.x ?? anchorX, coords?.y ?? anchorY, reading, coords, true);
        return;
      }
    }
    const emphasis = stage.getAttribute("data-axylo-emphasis");
    if (emphasis) emphasizeSeries(svg, +emphasis, true);
    // A render or streamed append repaints inside the same box: re-reading geometry here would force a
    // layout in the write phase, and the cached rect, tip size and place all stay valid. Moves that follow
    // a repaint jump, so a streaming chart never animates its readout. The scrub dots follow new data.
    syncScrub(current);
  };

  const div = (cls: string): HTMLDivElement => {
    const el = doc.createElement("div");
    el.className = cls;
    return el;
  };
  // Reuse nodes and write labels as text so the same readout works under Trusted Types.
  const writeText = (el: Element, text: string): void => {
    const old = el.textContent;
    if (old === text) return;
    // Tabular digits usually change the value without changing the box. Browsers report the
    // actual border box asynchronously, including font and wrapping changes of equal-length text.
    if (!observer && old?.length !== text.length) tipWidth = 0;
    el.textContent = text;
  };
  const render = (header: string, rows: readonly ColumnRow[]): void => {
    const el = tip!;
    const count = Math.min(rows.length, MAX_ROWS);
    if (visibleRows !== count) tipWidth = 0;
    if (!visibleRows) {
      el.textContent = "";
      el.append((head ??= div("axylo-tip-head")));
    }
    writeText(head!, header);
    for (let k = 0; k < count; k++) {
      const r = rows[k]!;
      let row = rowEls[k];
      if (!row) {
        row = rowEls[k] = div("axylo-tip-row");
        const sw = svgNode(doc, "svg", {
          class: "axylo-tip-swatch",
          width: 8,
          height: 8,
        });
        sw.append(svgNode(doc, "circle", { cx: 4, cy: 4, r: 4 }));
        row.append(sw, doc.createElement("span"), doc.createElement("span"));
      }
      if (row.parentNode !== el) el.append(row);
      if (row.hidden) row.hidden = false;
      const children = row.children;
      setAttr(children[0]!.children[0]!, "fill", r.color);
      writeText(children[1]!, r.name);
      writeText(children[2]!, r.value);
    }
    for (let k = count; k < visibleRows; k++) rowEls[k]!.hidden = true;
    visibleRows = count;
    const extra = rows.length - count;
    if (extra) {
      more ??= div("axylo-tip-more");
      if (more.parentNode !== el) el.append(more);
      writeText(more, `+${extra} more`);
    }
    if (more && more.hidden === !!extra) {
      more.hidden = !extra;
      tipWidth = 0;
    }
  };

  const clearHover = (): void => {
    if (tip?.hidden !== false) return;
    tip.hidden = true;
    snap();
    stopEscape?.();
    stopEscape = undefined;
    displayed = undefined;
    if (scrub) setAttr(scrub, "display", "none");
    emphasizeSeries(svg, "");
    if (inner) inner.hover(-1, null);
    else host.emit?.("hover", null);
  };
  const apply = (
    px: number,
    py: number,
    focus?: KeyboardReading<unknown>,
    coords?: FocusCoords | null,
    refresh = false,
  ): void => {
    if (pinned && !refresh) return;
    const lookup = host.lookup?.() as Readable | null | undefined;
    let index = focus?.index ?? -1;
    if (index < 0) {
      const hit = lookup?.hit(px, py, mode);
      if (!hit || !(hit.distance <= radius)) return clearHover();
      index = hit.index;
    }
    const hidden = hasHiddenSeries(host.chart);
    // A new lookup reflects new data or geometry. Row indices identify a rank across series.
    const hitRow = (r: ColumnRow): boolean => r.index === index;
    const sameColumn = lookup === columnLookup && column?.rows.some(hitRow);
    if (!sameColumn) {
      columnLookup = lookup;
      column =
        !opts.text &&
        mode === "x" &&
        lookup?.describe &&
        (inner?.state() as { ys?: readonly unknown[] } | undefined)?.ys?.length !== 1
          ? lookup.describe(index)
          : null;
    }
    let rows = column?.rows;
    if (rows && hidden) {
      let k = 0;
      rows =
        sameColumn &&
        displayed &&
        rows.every((r) => !visibleRow(r) || r === displayed![k++]) &&
        k === displayed.length
          ? displayed
          : rows.filter(visibleRow);
    }
    const table = rows?.[1] ? rows : undefined;
    if (!refresh && table && !table.some(hitRow)) index = table[0]!.index;
    if (index === dismissed) return clearHover();
    const reading = focus?.index === index ? focus : inner?.readPoint(index);
    if (
      !table &&
      hidden &&
      !isSeriesVisible(host.chart, seriesAt(inner, index, reading?.point) ?? -1)
    )
      return clearHover();
    const text = opts.text ? opts.text(index) : lookup?.read ? lookup.read(index) : reading?.text;
    if (!text || gone) return clearHover();
    dismissed = -1;
    if (!tip) {
      tip = div("axylo-tooltip");
      tip.hidden = true;
      tip.setAttribute("role", "presentation");
      // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
      stopTip = listen(tip, { pointerleave: leave });
      stage.append(tip);
      if (inner) guideLayer(inner);
      const Observer = doc.defaultView?.ResizeObserver;
      if (Observer) {
        // The observer runs after layout, including for font changes and wrapping with unchanged text length.
        observer = new Observer(([entry]) => {
          const box = entry?.borderBoxSize?.[0];
          if (!box || tip?.hidden !== false) return;
          const w = Math.round(box.inlineSize),
            h = Math.round(box.blockSize);
          if (w && (w !== tipWidth || h !== tipHeight)) {
            tipWidth = w;
            tipHeight = h;
            snap();
            place();
          }
        });
        observer.observe(tip, { box: "border-box" });
      }
    }
    // Leave a stable route through the gap between the pointer and the readout.
    if (
      refresh ||
      tip.hidden ||
      (!(table && visibleRows && sameColumn) &&
        (current !== index || Math.hypot(px - anchorX, py - anchorY) > 18))
    ) {
      anchorX = px;
      anchorY = py;
    }
    current = index;
    if (tip.hidden) {
      tip.hidden = false;
      stopEscape = listen(doc, { keydown: key });
    }
    if (!table) {
      if (visibleRows) {
        visibleRows = tipWidth = 0;
        tip.textContent = text;
      } else writeText(tip, text);
    }
    if (rows !== displayed) {
      if (table) render(column!.header, table);
      displayed = rows;
      syncScrub(index);
    }
    keyboard = !!focus && !refresh;
    place();
    if (inner) {
      const point = coords ?? inner.driver.focusCoords?.(inner.state(), index);
      const detail = hoverReading(index, reading ?? null, point, text, px, py);
      const series = seriesAt(inner, index, reading?.point) ?? -1;
      emphasizeSeries(svg, visibleRows || series < 0 ? "" : series, refresh);
      inner.hover(index, detail, point ?? null);
    } else host.emit?.("hover", { index, px, py, label: text });
  };

  const focusReading = (reading: KeyboardReading<unknown>): void => {
    if (pinned) unpin();
    const c = inner?.driver.focusCoords?.(inner.state(), reading.index);
    if (!c) return;
    viewport();
    apply(c.x, c.y, reading, c);
  };
  const move = (clientX: number, clientY: number): void => {
    if (pinned) return;
    const box = viewport();
    const x = (clientX - box.left) / box.sx,
      y = (clientY - box.top) / box.sy;
    apply(x, y);
    readout?.guide?.(x, y);
  };
  const pointer = pointerFrame(move, () => doc.defaultView);

  const leave = (e: PointerEvent): void => {
    pointer.cancel();
    const related = e.relatedTarget as Node | null;
    if (!pinned && !within(svg, related) && !(tip && within(tip, related))) {
      clearHover();
      readout?.leave?.();
    }
  };
  const key = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !tip || tip.hidden) return;
    dismissed = current;
    pointer.cancel();
    clearHover();
    // Unpinning hands the keyboard back to the chart, so arrow keys continue from the reading focus.
    if (pinned) {
      unpin();
      svg.focus?.();
    }
  };
  const unpin = () => {
    pinned = undefined;
    setStageState();
  };
  // Click pins the active datum; a second click releases it and the readout follows the pointer again.
  const click = (): void => {
    if (tip?.hidden !== false) return;
    pinned = pinned ? undefined : inner ? captureDatum(inner, current) : () => current;
    setStageState();
    snap();
  };
  // Touch and pen have no hover: a tap inspects, without preventDefault, so the page still scrolls.
  const tap = (e: PointerEvent): void => {
    lastSide = -1;
    move(e.clientX, e.clientY);
  };

  if (inner) inner.legendChanged = onRender;
  const offResize = host.chart.on?.("resize", invalidateRect);
  const offRender = host.chart.on?.("render", onRender);
  return {
    pointermove(e: PointerEvent) {
      if (e.pointerType === "touch") lastSide = -1;
      pointer.move(e);
    },
    tap,
    leave,
    key,
    click,
    focusReading,
    close() {
      gone = true;
      observer?.disconnect();
      pointer.cancel();
      unwatch?.();
      offResize?.();
      offRender?.();
      if (inner) inner.legendChanged = undefined;
      if (readout) delete readout.bounds;
      stopEscape?.();
      stopTip?.();
      pinned = undefined;
      strip = false;
      setStageState();
      emphasizeSeries(svg, null);
      scrub?.remove();
      tip?.remove();
    },
  };
}

/** Default line only snaps one vertical guide; it has no free-pointer controller. */
export function snappedLineGuide(): FeaturePlugin<PointerHost, void, "crosshair"> {
  return {
    id: "crosshair",
    setup(host) {
      const inner = internalsOf(host.chart)!;
      let line: SVGLineElement | undefined;
      const off = host.chart.on?.("hover", (detail) => {
        const x = (detail as HoverPayload | null)?.fx;
        const plot = host.geometry?.()?.plot;
        if (x === undefined || !plot) {
          if (line) setAttr(line, "display", "none");
          return;
        }
        const at = Math.max(plot.left, Math.min(plot.left + plot.width, x));
        line ??= makeGuide(guideLayer(inner)());
        drawGuide(line, at, at, plot.top, plot.top + plot.height, true);
      });
      return () => {
        off?.();
        line?.remove();
      };
    },
  };
}
