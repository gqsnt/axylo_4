// axylo/features/tooltip: lazy pointer readout with rAF coalescing and cached layout.
import type { LineOptions } from "../charts/line.js";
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
  svgNode,
  type ColumnReading,
  type ColumnRow,
  type HoverPayload,
} from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";
import {
  attributeWriter,
  guideLine,
  pointerFrame,
  positionGuide,
  readouts,
  type PointerReadout,
} from "./pointer-frame.js";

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
        hitIndex = -1,
        pinned = false,
        stage: HTMLElement | null = null,
        view: Window | null = null,
        width = 0,
        height = 0,
        strip = false,
        tipWidth = 0,
        tipHeight = 0,
        anchorX = 0,
        anchorY = 0,
        jump = true,
        lastX = NaN,
        lastY = NaN,
        gliding = false,
        lastEmphasis: number | "" | undefined;
      let lastLookup: Readable | null | undefined;
      let lastHover: HoverDetail | HoverPayload | null = null;
      let columnRows: readonly ColumnRow[] | undefined;
      let observer: ResizeObserver | undefined;
      let legendObserver: MutationObserver | undefined;
      adoptFeelCss(feelRoot(host.element), AXYLO_FEEL_READOUT_CSS);
      const setStageState = (): void => {
        if (!stage) return;
        const old = stage.getAttribute("class") ?? "";
        const cls =
          old.replace(/ axylo-(tip-strip|pinned)\b/g, "") +
          (strip ? " axylo-tip-strip" : "") +
          (pinned ? " axylo-pinned" : "");
        if (old !== cls) stage.setAttribute("class", cls);
      };
      const place = (resized = false): void => {
        const el = tip!;
        if (!resized && !tipWidth) {
          // The width is intrinsic to the readout. Measure again when its content or available space changes.
          tipWidth = el.offsetWidth;
          tipHeight = el.offsetHeight;
        }
        const beside = (p: number, size: number, span: number): number =>
          Math.max(0, Math.min(span - size, p + 12 + size <= span ? p + 12 : p - 12 - size));
        const x = strip ? 0 : beside(anchorX, tipWidth, width),
          y = beside(anchorY, tipHeight, height);
        // A short same-side move glides; first show, flips, resizes, pins, streams and big jumps are instant.
        // A flip moves the tip by 24px plus its size, so the distance rule alone keeps flips instant.
        const moved = x !== lastX || y !== lastY;
        if (resized && !moved) return;
        const glide =
          !resized && !jump && !pinned && Math.max(Math.abs(x - lastX), Math.abs(y - lastY)) <= 24;
        if (!resized) jump = false;
        if (glide !== gliding) {
          gliding = glide;
          el.className = glide ? "axylo-tooltip axylo-tip-glide" : "axylo-tooltip";
        }
        // Property assignment through CSSOM works with style-src 'self'. The tooltip exists only after input.
        if (moved) {
          lastX = x;
          lastY = y;
          el.style.transform = `translate(${x}px,${y}px)`;
        }
      };
      const follow = (px: number, py: number, reanchor = false): void => {
        const dx = px - anchorX,
          dy = py - anchorY;
        // Keep a route across the gap to the readout when the pointer stays near the same datum.
        if (reanchor || dx * dx + dy * dy > 324) {
          anchorX = px;
          anchorY = py;
        }
        place();
      };
      const viewport = (): Rect => {
        if (rect) return rect;
        if (!readout.bounds) {
          readout.bounds = viewport;
          view = svg!.ownerDocument.defaultView;
          watchView(true);
        }
        const { left, top, width: bw, height: bh } = svg!.getBoundingClientRect();
        const w = svg!.clientWidth || bw;
        const h = svg!.clientHeight || bh;
        width = Math.min(w, stage?.clientWidth || w);
        height = Math.min(h, stage?.clientHeight || h);
        const narrow = width < 200 || height < 120;
        if (strip !== narrow) {
          strip = narrow;
          setStageState();
        }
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
        view?.[method]?.("scroll", invalidateRect, { capture: true, passive: true });
        view?.[method]?.("resize", invalidateRect, { passive: true });
      };
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      const emphasis = (series: number | ""): void => {
        if (stage && lastEmphasis !== series)
          stage.setAttribute("data-axylo-emphasis", String((lastEmphasis = series)));
      };
      // The scrub guide plus a halo and dot per visible series, on the transient overlay and reused by
      // position. It lives in this feature, so a chart mounted without a tooltip carries none of it.
      let scrub: SVGGElement | undefined;
      let positionScrub: ReturnType<typeof positionGuide>;
      const series: number[] = [];
      const dots: ReturnType<typeof attributeWriter>[] = [];
      const syncScrub = (index: number): void => {
        if (!scrub && series.length < 2) return;
        const marks =
          index >= 0 &&
          series.length > 1 &&
          inner?.driver.hoverColumn?.(inner.state(), index, series);
        const shown = !!marks;
        if (scrub && readout.scrubbing !== shown)
          scrub.setAttribute("display", shown ? "inline" : "none");
        readout.scrubbing = shown;
        if (!marks) return;
        const doc = svg!.ownerDocument;
        if (!scrub) {
          scrub = svgNode(doc, "g", {
            class: "axylo-scrub",
            "data-axylo-transient": 1,
            display: "inline",
          });
          const guide = guideLine(doc, "axylo-scrub-guide", { "stroke-opacity": 0.5 });
          positionScrub = positionGuide(guide, true);
          scrub.append(guide);
          guideLayer(inner!)().append(scrub);
        }
        positionScrub(marks.x, marks.top, marks.top + marks.height);
        let at = 0;
        for (const { x, y, color } of marks.dots) {
          // Halo then dot: a 3px ring of the series colour at 22% behind a solid dot.
          for (let k = 0; k < 2; k++) {
            let set = dots[at];
            if (!set) {
              const circle = svgNode(doc, "circle", {
                "data-axylo-transient": 1,
                ...(k
                  ? { class: "axylo-scrub-dot", r: 4 }
                  : {
                      class: "axylo-halo",
                      r: 6.5,
                      fill: "none",
                      "stroke-width": 3,
                      "stroke-opacity": 0.22,
                    }),
              });
              scrub.append(circle);
              set = dots[at] = attributeWriter(circle);
            }
            at++;
            set("cx", x);
            set("cy", y);
            set(k ? "fill" : "stroke", color);
          }
        }
        while (dots.length > at) {
          dots.pop();
          scrub.lastElementChild!.remove();
        }
      };
      // Only layout changes (resize, scroll) expire the rect; a resize already reads layout, so a pin re-places.
      const invalidateRect = (): void => {
        rect = null;
        if (!observer) tipWidth = 0;
        jump = true;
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
      const div = (cls: string): HTMLDivElement => {
        const el = svg!.ownerDocument.createElement("div");
        el.className = cls;
        return el;
      };
      // Reused nodes and textContent only: no innerHTML and no style attribute, so strict CSP and Trusted
      // Types pages render the same readout.
      const writeText = (el: Element, text: string, last?: string): string => {
        if (last !== text) {
          if (!observer && last?.length !== text.length) tipWidth = 0;
          el.textContent = text;
        }
        return text;
      };
      let head: HTMLDivElement | undefined;
      let more: HTMLDivElement | undefined;
      let tipText = "",
        headText = "",
        moreText = "",
        visibleRows = 0;
      const rowEls: HTMLDivElement[] = [],
        rowNames: string[] = [],
        rowValues: string[] = [],
        rowColors: string[] = [];
      const render = (header: string, rows: readonly ColumnRow[]): void => {
        const el = tip!;
        const count = Math.min(rows.length, MAX_ROWS);
        if (!observer && visibleRows !== count) tipWidth = 0;
        if (!visibleRows) {
          tipText = writeText(el, "", tipText);
          el.append((head ??= div("axylo-tip-head")));
        }
        headText = writeText(head!, header, headText);
        const doc = svg!.ownerDocument;
        for (let k = 0; k < count; k++) {
          const r = rows[k]!;
          let row = rowEls[k];
          if (!row) {
            row = rowEls[k] = div("axylo-tip-row");
            const swatch = svgNode(doc, "svg", { class: "axylo-tip-swatch", width: 8, height: 8 });
            swatch.append(svgNode(doc, "circle", { cx: 4, cy: 4, r: 4 }));
            row.append(swatch, doc.createElement("span"), doc.createElement("span"));
          }
          if (row.parentNode !== el) el.append(row);
          if (row.hidden) row.hidden = false;
          const c = row.children;
          if (rowColors[k] !== r.color)
            c[0]!.children[0]!.setAttribute("fill", (rowColors[k] = r.color));
          rowNames[k] = writeText(c[1]!, r.name, rowNames[k]);
          rowValues[k] = writeText(c[2]!, r.value, rowValues[k]);
        }
        for (let k = count; k < visibleRows; k++) rowEls[k]!.hidden = true;
        visibleRows = count;
        const extra = rows.length - count;
        if (extra) {
          more ??= div("axylo-tip-more");
          if (more.parentNode !== el) el.append(more);
          moreText = writeText(more, `+${extra} more`, moreText);
        }
        if (more && more.hidden === !!extra) {
          more.hidden = !extra;
          if (!observer) tipWidth = 0;
        }
      };

      const clearHover = (): void => {
        lastLookup = columnRows = undefined;
        if (current < 0) return;
        tip!.hidden = true;
        jump = true;
        current = hitIndex = -1;
        lastHover = null;
        if (pinned) {
          pinned = false;
          setStageState();
        }
        svg!.ownerDocument.removeEventListener?.("keydown", key);
        syncScrub(-1);
        emphasis("");
        if (inner) inner.hover(-1);
        else host.emit?.("hover", null);
      };
      const maskChanged = (hidden: boolean): boolean =>
        !hidden
          ? !!columnRows && columnRows.length !== series.length
          : columnRows
            ? columnRows.some(
                ({ seriesIndex }) =>
                  isSeriesVisible(host.chart, seriesIndex) !== series.includes(seriesIndex),
              )
            : !visible(current, (lastHover as HoverPayload | null)?.point);
      const makeTip = (): HTMLDivElement => {
        const el = div("axylo-tooltip");
        el.setAttribute("role", "presentation");
        // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
        el.addEventListener("pointerleave", leave);
        stage?.append(el);
        const win = svg!.ownerDocument.defaultView;
        if (win?.ResizeObserver) {
          observer = new win.ResizeObserver((entries) => {
            const entry = entries[entries.length - 1];
            if (!entry || current < 0) return;
            const box = entry.borderBoxSize?.[0];
            const w = box?.inlineSize ?? (el.offsetWidth || entry.contentRect.width);
            const h = box?.blockSize ?? (el.offsetHeight || entry.contentRect.height);
            if (Math.abs(w - tipWidth) >= 0.5 || Math.abs(h - tipHeight) >= 0.5) {
              tipWidth = w;
              tipHeight = h;
              place(true);
            }
          });
          observer.observe(el, { box: "border-box" });
        }
        // Restoring the last hidden series changes the legend without a shell render or focus event.
        const legend = host.figure?.querySelector?.(".axylo-legend");
        if (legend && win?.MutationObserver) {
          legendObserver = new win.MutationObserver(refreshMask);
          legendObserver.observe(legend, { subtree: true, attributeFilter: ["aria-pressed"] });
        }
        return el;
      };
      const apply = (
        px: number,
        py: number,
        focus?: KeyboardReading<unknown>,
        coords?: FocusCoords,
        refresh = -1,
      ): void => {
        if (!svg || (pinned && refresh < 0)) return;
        const lookup = host.lookup?.() as Readable | null | undefined;
        const hidden = hasHiddenSeries(host.chart);
        let index = refresh >= 0 ? refresh : (focus?.index ?? -1);
        if (index < 0) {
          const hit = lookup?.hit(px, py, mode);
          if (!hit || !(hit.distance <= radius)) return clearHover();
          index = hit.index;
          if (
            !opts.text &&
            !lookup?.read &&
            index === hitIndex &&
            lookup === lastLookup &&
            current >= 0 &&
            !maskChanged(hidden)
          ) {
            follow(px, py);
            // Unsnapped guides and callers still receive the latest pointer coordinates.
            const d = lastHover;
            host.emit?.(
              "hover",
              d && (px !== d.px || py !== d.py ? (lastHover = { ...d, px, py }) : d),
            );
            return;
          }
        }
        lastLookup = lookup;
        hitIndex = index;
        // The aligned line driver formats every series in describe(); a plain read already has the single value.
        const column =
          !opts.text &&
          mode === "x" &&
          (inner?.kind !== "line" ||
            (host.options() as Partial<LineOptions>).data?.series?.length !== 1)
            ? lookup?.describe?.(index)
            : null;
        columnRows = column?.rows;
        const rows = hidden
          ? columnRows?.filter((r) => isSeriesVisible(host.chart, r.seriesIndex))
          : columnRows;
        const multi = !!rows && rows.length > 1;
        if (!pinned && rows?.length && !rows.some((r) => r.index === index)) index = rows[0]!.index;
        if (index === dismissed) return clearHover();
        const reading = focus?.index === index ? focus : inner?.readPoint(index);
        const text = opts.text
          ? opts.text(index)
          : lookup?.read
            ? lookup.read(index)
            : reading?.text;
        if (
          !text ||
          gone ||
          (pinned && inner && !reading) ||
          ((pinned || !multi) && hidden && !visible(index, reading?.point))
        )
          return clearHover();
        dismissed = -1;
        tip ??= makeTip();
        const reanchor = current !== index;
        if (current < 0) {
          tip.hidden = false;
          svg.ownerDocument.addEventListener?.("keydown", key);
        }
        current = index;
        if (multi) render(column!.header, rows);
        else {
          visibleRows = 0;
          tipText = writeText(tip, text, tipText);
        }
        // Rendering can run inside the shell's write phase; defer a fallback measurement to pointer input.
        if (refresh < 0) follow(px, py, reanchor);
        series.length = rows?.length ?? 0;
        for (let k = 0; k < series.length; k++) series[k] = rows![k]!.seriesIndex;
        if (inner) {
          guideLayer(inner);
          const point = coords ?? inner.driver.focusCoords?.(inner.state(), index);
          const detail = (lastHover = hoverReading(index, reading ?? null, point, text, px, py));
          syncScrub(index);
          emphasis(multi ? "" : ((detail?.point as { seriesIndex?: number })?.seriesIndex ?? ""));
          inner.hover(index, detail, point ?? null);
        } else host.emit?.("hover", (lastHover = { index, px, py, label: text }));
      };
      const onRender = (): void => {
        jump = true;
        if (current >= 0)
          apply(lastHover?.px ?? anchorX, lastHover?.py ?? anchorY, undefined, undefined, current);
      };
      const refreshMask = (): void => {
        if (current >= 0 && maskChanged(hasHiddenSeries(host.chart))) {
          lastEmphasis = undefined;
          onRender();
        }
      };

      // Keyboard focus already supplies local coordinates and the exact reading index.
      const onFocus = (detail: unknown): void => {
        const reading = detail as KeyboardReading<unknown> | null;
        const c =
          svg &&
          reading &&
          svg.ownerDocument.activeElement === svg &&
          inner?.driver.focusCoords?.(inner.state(), reading.index);
        if (c && reading) {
          viewport();
          if (pinned) {
            pinned = false;
            setStageState();
          }
          apply(c.x, c.y, reading, c);
        } else refreshMask();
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
        if (e.key !== "Escape" || current < 0) return;
        dismissed = current;
        pointer.cancel();
        const wasPinned = pinned;
        clearHover();
        // Unpinning hands the keyboard back to the chart, so arrow keys continue from the reading focus.
        if (wasPinned) svg?.focus?.();
      };
      // Click pins the active datum; a second click releases it and the readout follows the pointer again.
      const click = (): void => {
        if (current < 0) return;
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
      const events = {
        pointermove: pointer.move,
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
        current = -1;
        readouts.delete(host);
        observer?.disconnect();
        legendObserver?.disconnect();
        pointer.cancel();
        listen(false);
        watchView(false);
        for (const unsubscribe of off) unsubscribe?.();
        strip = pinned = false;
        setStageState();
        if (tip) {
          tip.removeEventListener("pointerleave", leave);
          svg!.ownerDocument.removeEventListener?.("keydown", key);
        }
        stage?.removeAttribute("data-axylo-emphasis");
        scrub?.remove();
        tip?.remove();
        svg = tip = rect = stage = null;
      };
    },
  };
}
