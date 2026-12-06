import { elementRoot } from "./root.js";
import { AXYLO_TABLE_CSS } from "./table-css.js";
export { elementRoot as feelRoot } from "./root.js";

/**
 * The feel stylesheet: rules only an interaction feature needs. They are apart from theme/css.ts so a chart
 * mounted without features ships none of them, and split so each feature carries only the rules it uses.
 *
 * The strings are plain literals, so a bundler drops them from a bare import and
 * the build can evaluate it alone: dist/axylo.css is `AXYLO_CSS + feelCss()`. Same `axylo` layer as the base
 * sheet, so any unlayered page rule still wins.
 *
 * Forced colours drop box-shadow, the pinned tooltip's only cue, so there it takes an inset system-colour ring.
 */
// Inlining the literals keeps both the split and combined forms removable in source bundles.
// No rgb() fallback before color-mix(): these rules are nested, and every browser that parses CSS nesting has
// color-mix(), so a fallback declaration could never apply.
// Layout: a side legend makes the figure a wrapping row; the editorial title, subtitle and source paragraphs
// (the only <p> children of a figure) take a whole line each, so they keep the full figure width.
// The stage's basis is half the row: with a 0 basis a long-label side legend kept its max-content width beside
// it and left a 320 px plot a sliver; now a legend wider than the other half wraps under the plot instead.
const enum Feel {
  Readout = `@layer axylo {.axylo{.axylo-stage{touch-action:pan-y pinch-zoom}.axylo-transient-svg{position:absolute;inset:0 auto auto 0;contain:paint;will-change:opacity}.axylo-tooltip>[hidden]{display:none!important}[data-axylo-coord] .axylo-line[data-axylo-dense]{pointer-events:none}.axylo-tooltip, .axylo-readout {contain: layout style;position:absolute;inset:0 auto auto 0;z-index:3;box-sizing:border-box;max-width:min(50% - 12px,320px);max-height:100%;padding:8px 10px;border:1px solid #8884;border-radius:10px;--axylo-tip-bg:var(--axylo-readout-bg,var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background,light-dark(#fff,#20232b)))));background:var(--axylo-tip-bg);background:color-mix(in srgb,var(--axylo-tip-bg) 98%,transparent);box-shadow:0 1px 2px #0002,0 8px 24px -6px #0003;color:var(--axylo-readout-fg,var(--axylo-text,currentColor));font-size:max(14px,.875em);line-height:1.4;font-variant-numeric:tabular-nums;overflow:auto;overflow-wrap:anywhere}.axylo-tip-glide{transition:transform 100ms cubic-bezier(.16,1,.3,1)}.axylo-tip-head{font-weight:600}.axylo-tip-row{display:grid;grid-template-columns:8px 1fr auto;align-items:center;gap:8px}.axylo-tip-row>:last-child{text-align:right}.axylo-tip-strip>.axylo-tooltip{width:100%;max-width:none;border-radius:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;>*{display:inline-flex;gap:4px;margin-right:8px}}.axylo-pinned>.axylo-tooltip{box-shadow:inset 0 0 0 1px var(--axylo-axis,var(--axylo-default-axis)),0 1px 2px #0002,0 8px 24px -6px #0003}.axylo-hover{fill:var(--axylo-hover-fill,#ffffff3d);fill-rule:evenodd;stroke:var(--axylo-hover-stroke,var(--axylo-text,currentColor));stroke-width:1.5;stroke-opacity:.42;stroke-linejoin:round}.axylo-active{fill:var(--axylo-active,var(--axylo-focus,var(--axylo-default-focus)))}.axylo-hover-dot,.axylo-active,.axylo-scrub-dot{stroke:var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background)))}.axylo-dim,[data-axylo-emphasis]:not([data-axylo-emphasis=""]) [data-series]:not([data-axylo-emphasized]){opacity:var(--axylo-dim,.35);transition:opacity 140ms}@media (forced-colors: active){--axylo-active:Highlight!important;--axylo-dim:1!important;--axylo-readout-bg:Canvas!important;--axylo-readout-fg:CanvasText!important;.axylo-hover{stroke:Highlight!important;stroke-opacity:1;fill:none!important}.axylo-halo{display:none}:is(.axylo-hover,.axylo-hover-dot){forced-color-adjust:none}.axylo-pinned>.axylo-tooltip{outline:2px solid Highlight;outline-offset:-4px}}@media (prefers-reduced-motion: reduce){:is(.axylo-tooltip,.axylo-readout,.axylo-hover,.axylo-hover-dot,.axylo-active,.axylo-dim,[data-series]){transition:none!important;animation:none!important}}}}`,
  Legend = `@layer axylo {.axylo{.axylo-legend { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 2px 4px; padding: 4px 4px 2px; }.axylo-legend[hidden]{display:none}.axylo-legend button {display:inline-flex;align-items:center;gap:5px;min-height:24px;font:inherit;color:inherit;appearance: none;background:none;border:1px solid transparent;border-radius: 999px;padding: 2px 7px;cursor:pointer;transition: opacity 140ms, background-color 140ms;&:hover{background-color:color-mix(in srgb,currentColor 10%,transparent)}&:focus-visible{outline:2px solid var(--axylo-focus,var(--axylo-default-focus));outline-offset:1px}@media (forced-colors:active){border-color:ButtonText}@media (prefers-reduced-motion:reduce){transition:none}}.axylo-legend [aria-pressed="false"] { color: var(--axylo-muted, var(--axylo-default-muted)); text-decoration: line-through; }.axylo-legend [aria-pressed="false"] .axylo-legend-swatch { opacity: .45; }}@media (forced-colors:active){.axylo .axylo-legend-swatch{opacity:1!important}}}`,
  Layout = `@layer axylo {.axylo{.axylo-legend[data-align="start"] { justify-content: flex-start; }.axylo-legend[data-align="end"] { justify-content: flex-end; }&[data-legend-side] { flex-direction: row; flex-wrap: wrap; }&[data-legend-side] > .axylo-stage { flex: 1 1 50%; min-width: 0; }&[data-legend-side] > .axylo-legend { flex-direction: column; align-items: flex-start; justify-content: center; padding: 4px 8px; }&[data-legend-side]>.axylo-legend[data-align="center"]{align-items:center}&[data-legend-side]>.axylo-legend[data-align="end"]{align-items:flex-end}&[data-legend-side]>p{flex:0 0 100%}}}`,
  Title = `@layer axylo {.axylo{.axylo-title{font-weight:600}.axylo-subtitle{opacity:.75}&[data-legend-side] > .axylo-title-bar { flex: 0 0 100%; order: -1; }}}`,
  // Unlayered like the copy line() adopts, so linking dist/axylo.css keeps the same cascade as the adopted sheet.
  // C28 craft: long words and source URLs wrap; the source keeps the 11 px floor and clears its rule; label
  // halos follow the page scheme (Canvas) without base.css and use round joins to clear sharp glyph corners.
  // Rule order is free (no two rules set one property at equal specificity); this order gzips smallest after the
  // feel sheet, which keeps the linked axylo.css under its cap.
  Editorial = "[data-axylo-size=l] .axylo-ed-label{font-size:13px}.axylo-ed-label{paint-order:stroke;stroke:var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background,Canvas)));stroke-width:3px;stroke-linejoin:round;font-size:11px}.axylo-ed-title{font-weight:700;margin:0;overflow-wrap:anywhere}.axylo-tooltip b,.axylo-ed-label{font-weight:700}.axylo-ed-sub,.axylo-ed-source{opacity:.75;margin:0 0 .4em;overflow-wrap:anywhere}.axylo-ed-source{font-size:max(11px,.8em);padding-top:.3em;border-top:1px solid color-mix(in srgb,currentColor 18%,transparent)}",
  // line()'s adopted copy: the grid rule plus the editorial rules, folded into one literal at compile time so a
  // bare import keeps nothing (a top-level `+` of two imports is an expression a bundler may not drop).
  EditorialChart = ".axylo-grid line{vector-effect:non-scaling-stroke;shape-rendering:crispEdges}" + Editorial,
  Solid = `@layer axylo{.axylo .axylo-legend [data-axylo-swatch]::before{content:"";box-sizing:border-box;width:18px;height:2px;flex:none;margin-block:4px;border:1px solid var(--axylo-swatch);border-radius:1px}.axylo [aria-pressed=false][data-axylo-swatch]::before{opacity:.45}@media(forced-colors:active){.axylo [aria-pressed=false][data-axylo-swatch]::before{opacity:1}}}`,
  LineLegend = Legend + Solid,
  FullLegend = Legend + Layout,
  Chrome = FullLegend + Title + Solid,
}

export const AXYLO_FEEL_READOUT_CSS = Feel.Readout;
export const AXYLO_FEEL_LEGEND_CSS = Feel.Legend;
export const AXYLO_LINE_LEGEND_CSS = Feel.LineLegend;
export const AXYLO_FEEL_LEGEND_LAYOUT_CSS = Feel.Layout;
export const AXYLO_FEEL_FULL_LEGEND_CSS = Feel.FullLegend;
export const AXYLO_FEEL_TITLE_CSS = Feel.Title;
export const AXYLO_FEEL_CHROME_CSS = Feel.Chrome;
export const AXYLO_EDITORIAL_CSS = Feel.Editorial;
export const AXYLO_EDITORIAL_CHART_CSS = Feel.EditorialChart;

/** The whole feel sheet, for dist/axylo.css. A function, so nothing is concatenated at import time. */
export function feelCss(): string {
  return AXYLO_FEEL_READOUT_CSS + AXYLO_FEEL_CHROME_CSS + AXYLO_TABLE_CSS;
}

// Sheets map to the css they carry, so identity survives reordering. Documents map to the last stylesheet
// probe, keyed by sheet count: count means dist/axylo.css was absent, ~count means it was present.
const adopted = new WeakMap<CSSStyleSheet | Document, string | number>();

/**
 * Adopts one part of the feel sheet into `doc` once, as a constructable stylesheet: no <style> element, so it
 * passes `style-src 'self'`. Returns false where constructable sheets are unavailable; a page there loads
 * dist/axylo.css, which carries the same rules.
 */
export function adoptFeelCss(doc: Document | ShadowRoot | null | undefined, css: string): boolean {
  const root = doc as Document;
  const sheets = root?.adoptedStyleSheets;
  if (!sheets) return false;
  if (sheets.some((sheet) => adopted.get(sheet) === css)) return true;
  const view = (root.ownerDocument ?? root).defaultView;
  const Sheet = view?.CSSStyleSheet;
  if (!Sheet) return false;
  if (root.documentElement && sheets.every(adopted.has, adopted)) {
    const count = root.styleSheets?.length ?? 0;
    const cached = adopted.get(root);
    // Complementing the sheet count distinguishes a linked stylesheet from a cached miss.
    if (
      cached === ~count ||
      (cached !== count &&
        view
          .getComputedStyle?.(root.documentElement)
          ?.getPropertyValue("--axylo-stylesheet")
          .trim() === "1")
    ) {
      adopted.set(root, ~count);
      return false;
    }
    adopted.set(root, count);
  }
  const sheet = new Sheet();
  sheet.replaceSync(css);
  adopted.set(sheet, css);
  sheets.push(sheet);
  return true;
}

/** Read the linked-sheet result of the adoption probe. */
export function hasLinkedFeelCss(root: Document | ShadowRoot): boolean {
  const count = adopted.get(root as Document);
  return typeof count === "number" && count < 0;
}

export function adoptReadoutCss(element: HTMLElement): void {
  adoptFeelCss(elementRoot(element), AXYLO_FEEL_READOUT_CSS);
}
