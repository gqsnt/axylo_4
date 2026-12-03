// axylo/features/tooltip: lazy pointer readout with rAF coalescing and cached layout.
import type {
  ChartGeometry,
  FeaturePlugin,
  FocusCoords,
  KeyboardReading,
  LookupIndex,
  LookupMode,
  ShellEvent,
} from "../shell/contracts.js";
import {
  guideLayer,
  hoverReading,
  internalsOf,
  setAttr,
  svgNode,
  type ColumnReading,
  type ColumnRow,
} from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";
import { pointerFrame, readouts, type PointerReadout } from "./pointer-frame.js";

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
      const doc = host.element.ownerDocument;
      const inner = internalsOf(host.chart);
      const readout: PointerReadout = {};
      readouts.set(host, readout);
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
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      const setStageState = (): void => {
        if (stage)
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
        if (!readout.bounds) {
          readout.bounds = viewport;
          watchView(true);
        }
        const { left, top, width: bw, height: bh } = svg!.getBoundingClientRect();
        const w = svg!.clientWidth || bw;
        const h = svg!.clientHeight || bh;
        width = Math.min(w, stage?.clientWidth || w);
        height = Math.min(h, stage?.clientHeight || h);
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
      const watchView = (add: boolean): void => {
        const method = add ? "addEventListener" : "removeEventListener";
        const view = doc.defaultView;
        view?.[method]?.("scroll", invalidateRect, { capture: true, passive: true });
        view?.[method]?.("resize", invalidateRect, { passive: true });
      };
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      const emphasize = (series: string | number | null): void => {
        if (stage) setAttr(stage, "data-axylo-emphasis", series);
      };
      // The scrub guide plus a halo and dot per visible series, on the transient overlay and reused by
      // position. It lives in this feature, so a chart mounted without a tooltip carries none of it.
      let scrub: SVGGElement | null = null;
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
          inner!.guides!().append(scrub);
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
        if (pinned) {
          viewport();
          place();
        }
      };
      const visible = (index: number, point: unknown): boolean =>
        !inner ||
        isSeriesVisible(
          host.chart,
          inner.driver.seriesIndex?.(inner.state(), index) ??
            (point as { seriesIndex?: number })?.seriesIndex ??
            -1,
        );
      const visibleRow = (r: ColumnRow): boolean => isSeriesVisible(host.chart, r.seriesIndex);
      const onRender = (): void => {
        // A keyboard focus paint follows the input that already placed the tip.
        if (!keyboard) {
          column = undefined;
          snap();
        }
        keyboard = false;
        // New data can retire the pinned datum; a pin must never describe a point that is gone.
        if (!tip || tip.hidden) return;
        if (inner && (pinned || hasHiddenSeries(host.chart))) {
          const reading = inner.readPoint(current);
          if (!reading || !visible(current, reading.point)) {
            pinned = false;
            setStageState();
            return clearHover();
          }
        }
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
        if (!tip || tip.hidden) return;
        tip.hidden = true;
        snap();
        doc.removeEventListener?.("keydown", key);
        displayed = undefined;
        if (scrub) setAttr(scrub, "display", "none");
        emphasize("");
        if (inner) inner.hover(-1, null);
        else host.emit?.("hover", null);
      };
      const apply = (
        px: number,
        py: number,
        focus?: KeyboardReading<unknown>,
        coords?: FocusCoords,
      ): void => {
        if (!svg || pinned) return;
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
        if (table && !table.some(hitRow)) index = table[0]!.index;
        if (index === dismissed) return clearHover();
        const reading = focus?.index === index ? focus : inner?.readPoint(index);
        if (!table && hidden && !visible(index, reading?.point)) return clearHover();
        const text = opts.text
          ? opts.text(index)
          : lookup?.read
            ? lookup.read(index)
            : reading?.text;
        if (!text || gone) return clearHover();
        dismissed = -1;
        if (!tip) {
          tip = div("axylo-tooltip");
          tip.hidden = true;
          tip.setAttribute("role", "presentation");
          // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
          tip.addEventListener("pointerleave", leave);
          stage?.append(tip);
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
          doc.addEventListener?.("keydown", key);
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
        keyboard = !!focus;
        place();
        if (inner) {
          const point = coords ?? inner.driver.focusCoords?.(inner.state(), index);
          const detail = hoverReading(index, reading ?? null, point, text, px, py);
          emphasize(
            visibleRows ? "" : ((detail?.point as { seriesIndex?: number })?.seriesIndex ?? ""),
          );
          inner.hover(index, detail, point ?? null);
        } else host.emit?.("hover", { index, px, py, label: text });
      };

      // Keyboard focus already supplies local coordinates and the exact reading index.
      const onFocus = (detail: unknown): void => {
        const reading = detail as KeyboardReading<unknown> | null;
        const c =
          svg &&
          reading &&
          doc.activeElement === svg &&
          inner?.driver.focusCoords?.(inner.state(), reading.index);
        if (c && reading) {
          viewport();
          pinned = false;
          apply(c.x, c.y, reading, c);
          setStageState();
        }
      };
      const move = (clientX: number, clientY: number): void => {
        const box = viewport();
        const x = (clientX - box.left) / box.sx,
          y = (clientY - box.top) / box.sy;
        apply(x, y);
        readout.guide?.(x, y);
      };
      const pointer = pointerFrame(move, () => doc.defaultView);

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
        snap();
        setStageState();
      };
      // Touch and pen have no hover: a tap inspects, without preventDefault, so the page still scrolls.
      const tap = (e: PointerEvent): void => {
        if (e.pointerType !== "mouse") {
          lastSide = -1;
          move(e.clientX, e.clientY);
        }
      };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
      // One table for attach and detach, so the two cannot drift apart.
      const off = [
        host.chart.on?.("resize", invalidateRect),
        host.chart.on?.("render", onRender),
        host.chart.on?.("focus", onFocus),
      ];
      const events = {
        pointermove(e: PointerEvent) {
          if (e.pointerType === "touch") lastSide = -1;
          pointer.move(e);
        },
        pointerleave: leave,
        pointerdown: tap,
        keydown: key,
        click,
      };
      const listen = (add: boolean): void => {
        if (!svg) return;
        const method = add ? "addEventListener" : "removeEventListener";
        for (const [type, handler] of Object.entries(events))
          svg[method](type, handler as EventListener, { passive: true });
      };

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? inner?.svg ?? null;
          if (!svg) return;
          stage = svg.parentElement ?? host.figure ?? host.element;
          listen(true);
        },
        () => {},
      );

      return () => {
        gone = true;
        readouts.delete(host);
        observer?.disconnect();
        pointer.cancel();
        listen(false);
        if (readout.bounds) watchView(false);
        for (const unsubscribe of off) unsubscribe?.();
        strip = pinned = false;
        setStageState();
        if (tip) {
          tip.removeEventListener("pointerleave", leave);
          doc.removeEventListener?.("keydown", key);
        }
        emphasize(null);
        scrub?.remove();
        tip?.remove();
        svg = tip = rect = stage = null;
      };
    },
  };
}
