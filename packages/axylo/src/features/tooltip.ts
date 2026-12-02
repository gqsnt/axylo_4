// axylo/features/tooltip: lazy pointer readout with rAF coalescing and cached layout.
import type {
  ChartGeometry,
  FeaturePlugin,
  FocusCoords,
  LookupIndex,
  LookupMode,
  ShellEvent,
} from "../shell/contracts.js";
import {
  guideLayer,
  hoverReading,
  internalsOf,
  setAttrs as set,
  type ColumnReading,
  type ColumnRow,
  type HoverPayload,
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
const SVG_NS = "http://www.w3.org/2000/svg";
/** Rows shown before the readout folds the rest into a "+N more" footer. */
const MAX_ROWS = 8;
/** Same-side moves up to this many pixels glide; anything larger (or a flip) jumps. */
const GLIDE = 24;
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
      const inner = internalsOf(host.chart);
      const overlayOf = inner ? guideLayer(inner) : host.overlay;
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
        // Where the tip was last placed, and whether the next placement must jump rather than glide.
        lastX = 0,
        lastY = 0,
        jump = true,
        visibleRows = 0;
      let observer: ResizeObserver | undefined;
      let head: HTMLDivElement | null = null;
      const rowEls: HTMLDivElement[] = [];
      let more: HTMLDivElement | null = null;
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      const setStageState = (showStrip = strip): void => {
        if (!stage) return;
        const cls = stage.getAttribute("class") ?? "";
        const next =
          cls.replace(/ axylo-(tip-strip|pinned)\b/g, "") +
          (showStrip ? " axylo-tip-strip" : "") +
          (pinned ? " axylo-pinned" : "");
        if (cls !== next) stage.setAttribute("class", next);
      };
      const place = (): void => {
        if (!tip) return;
        if (!tipWidth) {
          setStageState();
          // The width is intrinsic to the readout. Measure again when its content or available space changes.
          tipWidth = tip.offsetWidth;
          tipHeight = tip.offsetHeight;
        }
        const beside = (p: number, size: number, span: number): number =>
          Math.max(0, Math.min(span - size, p + 12 + size <= span ? p + 12 : p - 12 - size));
        const x = strip ? 0 : beside(anchorX, tipWidth, width),
          y = beside(anchorY, tipHeight, height);
        // A short same-side move glides; first show, flips, resizes, pins, streams and big jumps are instant.
        // A flip moves the tip by 24px plus its size, so the distance rule alone keeps flips instant.
        const glide =
          !jump && !pinned && Math.abs(x - lastX) <= GLIDE && Math.abs(y - lastY) <= GLIDE;
        jump = false;
        lastX = x;
        lastY = y;
        const cls = glide ? "axylo-tooltip axylo-tip-glide" : "axylo-tooltip";
        if (tip.className !== cls) tip.className = cls;
        // Property assignment through CSSOM works with style-src 'self'. The tooltip exists only after input.
        const transform = `translate(${x}px,${y}px)`;
        if (tip.style.transform !== transform) tip.style.transform = transform;
      };
      const bounds = (): Rect => {
        const box = svg!.getBoundingClientRect();
        const w = svg!.clientWidth || box.width;
        const h = svg!.clientHeight || box.height;
        width = Math.min(w, stage?.clientWidth || w);
        height = Math.min(h, stage?.clientHeight || h);
        strip = width < 200 || height < 120;
        return (rect = {
          width: w,
          height: h,
          left: box.left,
          top: box.top,
          sx: box.width / w || 1,
          sy: box.height / h || 1,
        });
      };
      const viewport = (): Rect => rect ?? bounds();
      readout.bounds = viewport;
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      // A shell mount paints the hover mark and emits the unified payload itself; bare hosts get the event only.
      const mark = (
        index: number,
        detail: HoverPayload | null,
        coords?: FocusCoords | null,
        column?: readonly ColumnRow[],
      ): void => {
        scrubbed = column?.map((row) => row.seriesIndex);
        syncScrub(index);
        inner!.hover(index, detail, coords);
        if (stage)
          set(stage, {
            "data-axylo-emphasis": column
              ? ""
              : ((detail?.point as { seriesIndex?: number })?.seriesIndex ?? ""),
          });
      };
      // The scrub guide plus a halo and dot per visible series, on the transient overlay and reused by
      // position. It lives in this feature, so a chart mounted without a tooltip carries none of it.
      let scrub: SVGGElement | null = null,
        scrubbed: readonly number[] | undefined;
      const syncScrub = (index: number): void => {
        const marks =
          scrubbed && inner ? inner.driver.hoverColumn?.(inner.state(), index, scrubbed) : null;
        if (!marks || !overlayOf) {
          if (scrub) set(scrub, { display: "none" });
          return;
        }
        const doc = svg!.ownerDocument;
        const make = (tag: string, cls: string): Element =>
          set(doc.createElementNS(SVG_NS, tag), { class: cls, "data-axylo-transient": 1 });
        if (!scrub) {
          scrub = make("g", "axylo-scrub") as SVGGElement;
          scrub.append(
            set(make("line", "axylo-scrub-guide"), {
              stroke: "var(--axylo-axis,var(--axylo-default-axis,#5f6470))",
              "stroke-opacity": 0.5,
              "stroke-width": 1,
            }),
          );
          overlayOf().append(scrub);
        }
        set(scrub, { display: "inline" });
        set(scrub.children[0]!, {
          x1: marks.x,
          x2: marks.x,
          y1: marks.top,
          y2: marks.top + marks.height,
        });
        marks.dots.forEach((d, i) => {
          // Halo then dot: a 3px ring of the series colour at 22% behind a solid dot.
          for (let k = 0; k < 2; k++) {
            let c = scrub!.children[1 + 2 * i + k];
            if (!c) {
              c = make("circle", k ? "axylo-scrub-dot" : "axylo-halo");
              set(
                c,
                k ? { r: 4 } : { r: 6.5, fill: "none", "stroke-width": 3, "stroke-opacity": 0.22 },
              );
              scrub!.append(c);
            }
            set(c, { cx: d.x, cy: d.y, [k ? "fill" : "stroke"]: d.color });
          }
        });
        // Re-read the children each pass: some DOM adapters replace the collection on removal.
        while (scrub.children.length > 1 + 2 * marks.dots.length) scrub.lastElementChild!.remove();
      };
      // Only layout changes (resize, scroll) expire the rect; a resize already reads layout, so a pin re-places.
      const invalidateRect = (): void => {
        rect = null;
        tipWidth = 0;
        jump = true;
        if (pinned) {
          bounds();
          place();
        }
      };
      const hidden = (index: number, point: unknown): boolean =>
        !!inner &&
        hasHiddenSeries(host.chart) &&
        !isSeriesVisible(
          host.chart,
          inner.driver.seriesIndex?.(inner.state(), index) ??
            (point as { seriesIndex?: number })?.seriesIndex ??
            -1,
        );
      const onRender = (): void => {
        // New data can retire the pinned datum; a pin must never describe a point that is gone.
        if (inner && tip && !tip.hidden && (pinned || hasHiddenSeries(host.chart))) {
          const reading = inner.readPoint(current);
          if ((pinned && !reading) || hidden(current, reading?.point)) {
            pinned = false;
            setStageState();
            clearHover();
          }
        }
        // A render or streamed append repaints inside the same box: re-reading geometry here would force a
        // layout in the write phase, and the cached rect, tip size and place all stay valid. Moves that follow
        // a repaint jump, so a streaming chart never animates its readout. The scrub dots follow new data.
        jump = true;
        if (tip && !tip.hidden) syncScrub(current);
      };

      const div = (cls: string): HTMLDivElement => {
        const el = svg!.ownerDocument.createElement("div");
        el.className = cls;
        return el;
      };
      // Reused nodes and textContent only: no innerHTML and no style attribute, so strict CSP and Trusted
      // Types pages render the same readout.
      const writeText = (el: Element, text: string): void => {
        const old = el.textContent;
        if (old === text) return;
        // Tabular digits usually change the value without changing the box. Browsers report the
        // actual border box asynchronously, including font and wrapping changes of equal-length text.
        if (!observer && old?.length !== text.length) tipWidth = 0;
        el.textContent = text;
      };
      const render = (header: string, rows: readonly ColumnRow[]): void => {
        const count = Math.min(rows.length, MAX_ROWS);
        if (visibleRows !== count) tipWidth = 0;
        if (!visibleRows) {
          tip!.textContent = "";
          tip!.append((head ??= div("axylo-tip-head")));
        }
        writeText(head!, header);
        const doc = svg!.ownerDocument;
        for (let k = 0; k < count; k++) {
          const r = rows[k]!;
          let row = rowEls[k];
          if (!row) {
            row = rowEls[k] = div("axylo-tip-row");
            const sw = set(doc.createElementNS(SVG_NS, "svg"), {
              class: "axylo-tip-swatch",
              width: 8,
              height: 8,
            });
            sw.append(set(doc.createElementNS(SVG_NS, "circle"), { cx: 4, cy: 4, r: 4 }));
            row.append(sw, doc.createElement("span"), doc.createElement("span"));
          }
          if (row.parentNode !== tip) tip!.append(row);
          if (row.hidden) row.hidden = false;
          const [sw, name, value] = row.children as unknown as [Element, Element, Element];
          set(sw.children[0]!, { fill: r.color });
          writeText(name, r.name);
          writeText(value, r.value);
        }
        for (let k = count; k < visibleRows; k++) rowEls[k]!.hidden = true;
        visibleRows = count;
        const extra = rows.length - count;
        if (extra) {
          more ??= div("axylo-tip-more");
          if (more.parentNode !== tip) tip!.append(more);
          writeText(more, `+${extra} more`);
        }
        if (more && more.hidden === !!extra) {
          more.hidden = !extra;
          tipWidth = 0;
        }
      };

      const clearHover = (): void => {
        if (tip && !tip.hidden) {
          tip.hidden = true;
          jump = true;
          svg!.ownerDocument.removeEventListener?.("keydown", key);
          if (inner) mark(-1, null);
          else host.emit?.("hover", null);
        }
      };
      const apply = (px: number, py: number, focused = -1, focusCoords?: FocusCoords): void => {
        if (gone || !svg || pinned) return;
        const lookup = host.lookup?.() as Readable | null | undefined;
        const hit = focused >= 0 ? { index: focused, distance: 0 } : lookup?.hit(px, py, mode);
        if (!hit || !(hit.distance <= radius)) return clearHover();
        const column = !opts.text && mode === "x" ? lookup?.describe?.(hit.index) : null;
        const rows =
          column && hasHiddenSeries(host.chart)
            ? column.rows.filter((r) => isSeriesVisible(host.chart, r.seriesIndex))
            : column?.rows;
        const multi = rows && rows.length >= 2;
        const index =
          multi && !rows.some((r) => r.index === hit.index) ? rows[0]!.index : hit.index;
        if (index === dismissed) return clearHover();
        const reading = inner?.readPoint(index);
        if (!multi && hidden(index, reading?.point)) return clearHover();
        const text = opts.text
          ? opts.text(index)
          : lookup?.read
            ? lookup.read(index)
            : reading?.text;
        if (!text) return clearHover();
        dismissed = -1;
        if (!tip) {
          tip = div("axylo-tooltip");
          tip.hidden = true;
          tip.setAttribute("role", "presentation");
          // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
          tip.addEventListener("pointerleave", leave);
          stage?.append(tip);
          const Observer = svg.ownerDocument.defaultView?.ResizeObserver;
          if (Observer) {
            // The observer runs after layout, including for font changes and wrapping with unchanged text length.
            observer = new Observer(() => {
              if (tip && !tip.hidden) {
                tipWidth = 0;
                place();
              }
            });
            observer.observe(tip, { box: "border-box" });
          }
        }
        // Leave a stable route through the gap between the pointer and the readout.
        if (tip.hidden || current !== index || Math.hypot(px - anchorX, py - anchorY) > 18) {
          anchorX = px;
          anchorY = py;
        }
        current = index;
        if (tip.hidden) {
          tip.hidden = false;
          svg.ownerDocument.addEventListener?.("keydown", key);
        }
        if (multi) render(column!.header, rows);
        else {
          if (visibleRows) {
            visibleRows = 0;
            tipWidth = 0;
            tip.textContent = text;
          } else writeText(tip, text);
        }
        place();
        if (inner) {
          const coords = focusCoords ?? inner.driver.focusCoords?.(inner.state(), index) ?? null;
          mark(
            index,
            hoverReading(index, reading!, coords, text, px, py),
            coords,
            multi ? rows : undefined,
          );
        } else host.emit?.("hover", { index, px, py, label: text });
      };

      // Keyboard focus already supplies local coordinates and the exact reading index.
      const onFocus = (detail: unknown): void => {
        const index = (detail as { index?: number } | null)?.index ?? -1;
        const c =
          svg &&
          svg.ownerDocument.activeElement === svg &&
          inner?.driver.focusCoords?.(inner.state(), index);
        if (c) {
          if (!rect) bounds();
          pinned = false;
          apply(c.x, c.y, index, c);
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
      const pointer = pointerFrame(move, () => svg?.ownerDocument.defaultView);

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
        setStageState();
      };
      // Touch and pen have no hover: a tap inspects, without preventDefault, so the page still scrolls.
      const tap = (e: PointerEvent): void => {
        if (e.pointerType !== "mouse") move(e.clientX, e.clientY);
      };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
      // One table for attach and detach, so the two cannot drift apart.
      const off = [
        host.chart.on?.("resize", invalidateRect),
        host.chart.on?.("render", onRender),
        host.chart.on?.("focus", onFocus),
      ];
      function listen(
        target: EventTarget | null,
        type: string,
        listener: EventListener,
        capture = false,
      ): void {
        target?.addEventListener?.(type, listener, { passive: true, capture });
        off.push(() => target?.removeEventListener?.(type, listener, capture));
      }

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? inner?.svg ?? null;
          if (!svg) return;
          stage = svg.parentElement ?? host.figure ?? host.element;
          listen(svg, "pointermove", pointer.move as EventListener);
          listen(svg, "pointerleave", leave as EventListener);
          listen(svg, "pointerdown", tap as EventListener);
          listen(svg, "keydown", key as EventListener);
          listen(svg, "click", click);
          listen(svg.ownerDocument.defaultView, "scroll", invalidateRect, true);
          listen(svg.ownerDocument.defaultView, "resize", invalidateRect);
        },
        () => {},
      );

      return () => {
        gone = true;
        readouts.delete(host);
        observer?.disconnect();
        pointer.cancel();
        for (const unsubscribe of off) unsubscribe?.();
        pinned = false;
        setStageState(false);
        clearHover();
        tip?.remove();
        svg = tip = rect = stage = null;
      };
    },
  };
}
