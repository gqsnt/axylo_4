// axylo/features/tooltip: lazy pointer readout with rAF coalescing and cached layout.
import type {
  ChartGeometry,
  FeaturePlugin,
  LookupIndex,
  LookupMode,
  ShellEvent,
} from "../shell/contracts.js";
import {
  hoverDetail,
  internalsOf,
  type ColumnReading,
  type ColumnRow,
  type TableDriver,
} from "../shell/runtime.js";
import { adoptFeelCss, AXYLO_FEEL_READOUT_CSS, feelRoot } from "../theme/feel-css.js";
import { hasHiddenSeries, isSeriesVisible } from "../inspection/visibility.js";
import { pointerFrame } from "./pointer-frame.js";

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
const set = (el: Element, attrs: Record<string, string | number>): Element => {
  for (const k in attrs) el.setAttribute(k, "" + attrs[k]);
  return el;
};
type Rect = {
  readonly left: number;
  readonly top: number;
  readonly sx: number;
  readonly sy: number;
};

export function tooltip(opts: TooltipOptions = {}): FeaturePlugin<PointerHost, void, "tooltip"> {
  return {
    id: "tooltip",
    setup(host) {
      const inner = internalsOf(host.chart);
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
        // The structured readout's signature, so an unchanged column rewrites nothing.
        shown = "";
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
        tip.style.transform = `translate(${x}px,${y}px)`;
      };
      const bounds = (): Rect => {
        const box = svg!.getBoundingClientRect();
        const w = svg!.clientWidth || box.width;
        const h = svg!.clientHeight || box.height;
        width = Math.min(w, stage?.clientWidth || w);
        height = Math.min(h, stage?.clientHeight || h);
        strip = width < 200 || height < 120;
        return (rect = {
          left: box.left,
          top: box.top,
          sx: box.width / w || 1,
          sy: box.height / h || 1,
        });
      };
      // A series the legend hid is not inspectable: its hit reads as no hit.
      const visibleHit = (index: number): boolean => {
        if (!hasHiddenSeries(host.chart)) return true;
        const at = (
          inner?.readPoint(index)?.point as { readonly seriesIndex?: unknown } | null | undefined
        )?.seriesIndex;
        return typeof at !== "number" || isSeriesVisible(host.chart, at);
      };
      const mode: LookupMode =
        opts.mode && opts.mode !== "auto" ? opts.mode : (host.defaultLookupMode ?? "nearest");
      const radius = opts.radius ?? (mode === "x" ? Infinity : 40);
      // A shell mount paints the hover mark and emits the unified payload itself; bare hosts get the event only.
      const mark = (
        index: number,
        label?: string,
        px?: number,
        py?: number,
        column?: readonly number[],
      ): void => {
        if (inner) {
          const detail = hoverDetail(inner, index, label, px, py);
          // The scrub guide is in place before 'hover' fires, so a crosshair can see it and stand down.
          scrubbed = index < 0 ? undefined : column;
          syncScrub(index);
          inner.hover(index, detail);
          // CSS dims the other series from one stage attribute, so emphasis costs no SVG repaint; a column
          // scrub reads every series at once and dims none, and a cleared hover has no detail.
          stage?.setAttribute(
            "data-axylo-emphasis",
            column
              ? ""
              : "" + ((detail?.point as { seriesIndex?: number } | undefined)?.seriesIndex ?? ""),
          );
        } else host.emit?.("hover", label ? { index, px, py, label } : null);
      };
      // The scrub guide plus a halo and dot per visible series, on the transient overlay and reused by
      // position. It lives in this feature, so a chart mounted without a tooltip carries none of it.
      let scrub: SVGGElement | null = null,
        scrubbed: readonly number[] | undefined;
      const syncScrub = (index: number): void => {
        const marks =
          scrubbed && inner
            ? (inner.driver as TableDriver<unknown, unknown, unknown>).hoverColumn?.(
                inner.state(),
                index,
                scrubbed,
              )
            : null;
        if (!marks || !host.overlay) {
          scrub?.setAttribute("display", "none");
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
        }
        const overlay = host.overlay();
        if (scrub.parentNode !== overlay) overlay.append(scrub);
        scrub.setAttribute("display", "inline");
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
      const onRender = (): void => {
        // New data can retire the pinned datum; a pin must never describe a point that is gone.
        if (pinned && inner?.readPoint(current) === null) {
          pinned = false;
          setStageState();
          clearHover();
        }
        // A render or streamed append repaints inside the same box: re-reading geometry here would force a
        // layout in the write phase, and the cached rect, tip size and place all stay valid. Moves that follow
        // a repaint jump, so a streaming chart never animates its readout. The scrub dots follow new data.
        jump = true;
        if (tip && !tip.hidden) syncScrub(current);
      };

      // The visible series of the hit's column, when the lookup can describe one and two or more remain;
      // `hit` is the hit itself when visible, else null so the first visible row stands in for it.
      const visibleRows = (
        lookup: Readable | null | undefined,
        at: number,
      ): { header: string; rows: readonly ColumnRow[]; hit: number | null } | null => {
        const col = lookup?.describe?.(at);
        if (!col) return null;
        const hidden = hasHiddenSeries(host.chart);
        const rows = hidden
          ? col.rows.filter((r) => isSeriesVisible(host.chart, r.seriesIndex))
          : col.rows;
        if (rows.length < 2) return null;
        return { header: col.header, rows, hit: rows.some((r) => r.index === at) ? at : null };
      };
      const div = (cls: string): HTMLDivElement => {
        const el = svg!.ownerDocument.createElement("div");
        el.className = cls;
        return el;
      };
      // Reused nodes and textContent only: no innerHTML and no style attribute, so strict CSP and Trusted
      // Types pages render the same readout.
      const render = (header: string, rows: readonly ColumnRow[]): void => {
        const extra = rows.length - MAX_ROWS;
        const list = rows.slice(0, MAX_ROWS);
        let sig = header + extra;
        for (const r of list) sig += "\n" + r.color + "\t" + r.name + "\t" + r.value;
        if (sig === shown) return;
        shown = sig;
        tipWidth = 0;
        (head ??= div("axylo-tip-head")).textContent = header;
        const doc = svg!.ownerDocument;
        const nodes: Element[] = [head];
        list.forEach((r, k) => {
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
          const [sw, name, value] = row.children as unknown as [Element, Element, Element];
          sw.children[0]!.setAttribute("fill", r.color);
          name.textContent = r.name;
          value.textContent = r.value;
          nodes.push(row);
        });
        if (extra > 0) {
          (more ??= div("axylo-tip-more")).textContent = `+${extra} more`;
          nodes.push(more);
        }
        // One call swaps a plain-text readout or the previous rows for the reused nodes.
        tip!.replaceChildren(...nodes);
      };

      const clearHover = (): void => {
        if (tip && !tip.hidden) {
          tip.hidden = true;
          jump = true;
          svg!.ownerDocument.removeEventListener?.("keydown", key);
          mark(-1);
        }
      };
      const apply = (clientX: number, clientY: number, focused = -1): void => {
        if (gone || !svg || pinned) return;
        const box = rect ?? bounds();
        const px = (clientX - box.left) / box.sx,
          py = (clientY - box.top) / box.sy;
        const lookup = host.lookup?.() as Readable | null | undefined;
        const probe = lookup?.hit(px, py, mode);
        // Keyboard focus names its datum: a probe at a bar's top edge can round to just outside it (or onto a
        // neighbour), which would clear the readout, so the focused index wins over the geometric hit.
        const hit = focused >= 0 && probe?.index !== focused ? { index: focused, distance: 0 } : probe;
        // Custom text wins, then the lookup's own reader, then the driver's keyboard reading (every chart has one);
        // an explicit null from the first available reader still suppresses the tip.
        const label =
          hit && visibleHit(hit.index) && hit.distance <= radius
            ? opts.text
              ? opts.text(hit.index)
              : lookup?.read
                ? lookup.read(hit.index)
                : inner?.readPoint(hit.index)?.text
            : null;
        // Default x inspection of an aligned chart reads the whole column; custom text stays a plain override.
        const column =
          !opts.text && mode === "x" && hit && hit.distance <= radius
            ? visibleRows(lookup, hit.index)
            : null;
        const index = column ? (column.hit ?? column.rows[0]!.index) : (hit?.index ?? -1);
        const text = column
          ? lookup?.read
            ? lookup.read(index)
            : inner?.readPoint(index)?.text
          : label;
        if (!text || !hit || index === dismissed) {
          clearHover();
          return;
        }
        dismissed = -1;
        if (!tip) {
          tip = svg.ownerDocument.createElement("div");
          tip.className = "axylo-tooltip";
          tip.setAttribute("role", "presentation");
          // Inside the stage, chrome above the plot (title, legend) cannot shift the tip off its datum.
          tip.addEventListener("pointerleave", leave);
          stage?.append(tip);
        }
        // Leave a stable route through the gap between the pointer and the readout.
        if (tip.hidden || current !== index || Math.hypot(px - anchorX, py - anchorY) > 18) {
          anchorX = px;
          anchorY = py;
        }
        current = index;
        tip.hidden = false;
        // Escape anywhere dismisses an open tip (WCAG 1.4.13), so the document listener lives only while it shows.
        svg.ownerDocument.addEventListener?.("keydown", key);
        if (column) render(column.header, column.rows);
        else if (shown || tip.textContent !== text) {
          shown = "";
          tip.textContent = text;
          tipWidth = 0;
        }
        place();
        mark(
          index,
          text,
          px,
          py,
          column?.rows.map((r) => r.seriesIndex),
        );
      };

      // Arrow keys drive the same readout, guide and dots as the pointer, read at the focused datum; only on
      // the chart holding DOM focus, so a synced peer's focus opens no second readout.
      const onFocus = (detail: unknown): void => {
        const c =
          svg?.ownerDocument.activeElement === svg &&
          inner?.driver.focusCoords?.(
            inner.state(),
            (detail as { readonly index: number } | null)?.index ?? -1,
          );
        const box = c && (rect ?? bounds());
        // A pin follows the keyboard: the readout moves with the focus instead of staying on the clicked datum.
        if (box) {
          pinned = false;
          apply(c.x * box.sx + box.left, c.y * box.sy + box.top, (detail as { readonly index: number }).index);
          setStageState();
        }
      };
      const pointer = pointerFrame(apply, () => svg?.ownerDocument.defaultView);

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
        if (e.pointerType !== "mouse") apply(e.clientX, e.clientY);
      };

      // The figure is attached only after setup returns, so the svg is bound once the chart is ready.
      // One table for attach and detach, so the two cannot drift apart.
      const listeners: readonly (readonly [string, EventListener])[] = [
        ["pointermove", pointer.move as EventListener],
        ["pointerleave", leave as EventListener],
        ["pointerdown", tap as EventListener],
        ["keydown", key as EventListener],
        ["click", click],
      ];
      const offResize = host.chart.on?.("resize", invalidateRect);
      const offRender = host.chart.on?.("render", onRender);
      const offFocus = host.chart.on?.("focus", onFocus);
      const viewListeners = [
        ["scroll", true],
        ["resize", false],
      ] as const;

      host.chart.ready.then(
        () => {
          if (gone) return;
          svg = host.svg ?? inner?.svg ?? null;
          if (!svg) return;
          stage = svg.parentElement ?? host.figure ?? host.element;
          for (const [type, listener] of listeners) svg.addEventListener(type, listener);
          const v = svg.ownerDocument.defaultView;
          for (const [type, capture] of viewListeners)
            v?.addEventListener?.(type, invalidateRect, { passive: true, capture });
        },
        () => {},
      );

      return () => {
        gone = true;
        pointer.cancel();
        offResize?.();
        offRender?.();
        offFocus?.();
        const v = svg?.ownerDocument.defaultView;
        for (const [type, capture] of viewListeners)
          v?.removeEventListener?.(type, invalidateRect, capture);
        for (const [type, listener] of listeners) svg?.removeEventListener(type, listener);
        pinned = false;
        setStageState(false);
        clearHover();
        tip?.remove();
        svg = tip = rect = stage = null;
      };
    },
  };
}
