/**
 * The feel stylesheet: rules only an interaction feature needs. They are apart from theme/css.ts so a chart
 * mounted without features ships none of them, and in two parts so each feature carries only its own:
 * the readout part (tooltip, hover mark, pin) and the chrome part (legend, title bar).
 *
 * This module imports nothing and its strings are plain literals, so a bundler drops it from a bare import and
 * the build can evaluate it alone: dist/axylo.css is `AXYLO_CSS + feelCss()`. Same `axylo` layer as the base
 * sheet, so any unlayered page rule still wins.
 */
export const AXYLO_FEEL_READOUT_CSS = `@layer axylo {.axylo{--axylo-tip-solid:#fff;.axylo-transient-svg{position:absolute;left:0;top:0;pointer-events:none;contain:paint;will-change:opacity}.axylo-tooltip>[hidden]{display:none!important}.axylo-tooltip, .axylo-readout {contain: layout style;position:absolute;inset:0 auto auto 0;z-index:3;box-sizing:border-box;max-width:min(320px,100%);max-height:100%;padding:8px 10px;border:1px solid #8884;border-radius:10px;--axylo-tip-bg:var(--axylo-readout-bg,var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background,var(--axylo-tip-solid)))));background:var(--axylo-tip-bg);box-shadow:0 1px 2px #0002,0 8px 24px -6px #0003;color:var(--axylo-readout-fg,var(--axylo-text,currentColor));font-size:max(14px,.875em);line-height:1.4;font-variant-numeric:tabular-nums;overflow:auto;overflow-wrap:anywhere}.axylo-tip-glide{transition:transform 100ms cubic-bezier(.16,1,.3,1)}.axylo-tip-head{font-weight:600}.axylo-tip-row{display:grid;grid-template-columns:8px 1fr auto;align-items:center;gap:8px}.axylo-tip-row>:last-child{text-align:right}.axylo-tip-strip>.axylo-tooltip{width:100%;max-width:none;border-radius:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.axylo-tip-strip>.axylo-tooltip>*{display:inline-flex;gap:4px;margin-right:8px}.axylo-pinned>.axylo-tooltip{box-shadow:inset 0 0 0 1px var(--axylo-axis,var(--axylo-default-axis)),0 1px 2px #0002,0 8px 24px -6px #0003}.axylo-hover{fill:var(--axylo-hover-fill,#ffffff3d);fill-rule:evenodd;stroke:var(--axylo-hover-stroke,var(--axylo-text,currentColor));stroke-width:1.5;stroke-opacity:.42;stroke-linejoin:round}.axylo-active{fill:var(--axylo-active,var(--axylo-focus,var(--axylo-default-focus)))}.axylo-hover-dot,.axylo-active,.axylo-scrub-dot{stroke:var(--axylo-background,var(--axylo-backdrop,var(--axylo-default-background)))}.axylo-dim,[data-axylo-emphasis]:where(:not([data-axylo-emphasis=""])) [data-series]{opacity:var(--axylo-dim,.35);transition:opacity 140ms}:is([data-axylo-emphasis="0"] [data-series="0"],[data-axylo-emphasis="1"] [data-series="1"],[data-axylo-emphasis="2"] [data-series="2"],[data-axylo-emphasis="3"] [data-series="3"],[data-axylo-emphasis="4"] [data-series="4"],[data-axylo-emphasis="5"] [data-series="5"],[data-axylo-emphasis="6"] [data-series="6"],[data-axylo-emphasis="7"] [data-series="7"]){opacity:1}}@supports (background:color-mix(in srgb,red 96%,red)){.axylo :is(.axylo-tooltip,.axylo-readout){background:color-mix(in srgb,var(--axylo-tip-bg) 96%,transparent);backdrop-filter:blur(8px)}}@media (prefers-color-scheme: dark){.axylo{--axylo-tip-solid:#20232b}}@media (forced-colors: active){.axylo{--axylo-active:Highlight!important;--axylo-dim:1!important;--axylo-readout-bg:Canvas!important;--axylo-readout-fg:CanvasText!important}.axylo .axylo-hover{stroke:Highlight!important;stroke-opacity:1;fill:none!important}.axylo .axylo-halo{display:none}.axylo :is(.axylo-hover,.axylo-hover-dot){forced-color-adjust:none}}@media (prefers-reduced-motion: reduce){.axylo :is(.axylo-tooltip,.axylo-readout,.axylo-hover,.axylo-hover-dot,.axylo-active,.axylo-dim,[data-series]){transition:none!important;animation:none!important}}}`;

// Minified by hand: this string ships inside axylo/features/chrome, whose gzip budget is tight. Side legends turn the
// figure (the .axylo element itself, hence `&`) into a wrapping row: title bar first at full width, stage and legend side by side.
export const AXYLO_FEEL_CHROME_CSS = `@layer axylo {.axylo{.axylo-title{font-weight:600}.axylo-subtitle{opacity:.75}.axylo-legend { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 2px 4px; padding: 4px 4px 2px; }.axylo-legend[hidden]{display:none}.axylo-legend[data-align="start"] { justify-content: flex-start; }.axylo-legend[data-align="end"] { justify-content: flex-end; }&[data-legend-side] { flex-direction: row; flex-wrap: wrap; }&[data-legend-side] > .axylo-title-bar { flex: 0 0 100%; order: -1; }&[data-legend-side] > .axylo-stage { flex: 1 1 0; min-width: 0; }&[data-legend-side] > .axylo-legend { flex-direction: column; align-items: flex-start; justify-content: center; padding: 4px 8px; }&[data-legend-side]>.axylo-legend[data-align="center"]{align-items:center}&[data-legend-side]>.axylo-legend[data-align="end"]{align-items:flex-end}.axylo-legend button {display:inline-flex;align-items:center;gap:5px;min-height:24px;font:inherit;color:inherit;appearance: none;background:none;border:1px solid transparent;border-radius: 999px;padding: 2px 7px;cursor:pointer;transition: opacity 140ms, background-color 140ms;&:hover{background-color:rgb(127 127 127/.14);background-color:color-mix(in srgb,currentColor 10%,transparent)}&:focus-visible{outline:2px solid var(--axylo-focus,var(--axylo-default-focus));outline-offset:1px}@media (forced-colors:active){border-color:ButtonText}@media (prefers-reduced-motion:reduce){transition:none}}.axylo-legend [aria-pressed="false"] { color: var(--axylo-muted, var(--axylo-default-muted)); text-decoration: line-through; }.axylo-legend [aria-pressed="false"] .axylo-legend-swatch { opacity: .45; }}@media (forced-colors:active){.axylo .axylo-legend-swatch{opacity:1!important}}}`;

/** The whole feel sheet, for dist/axylo.css. A function, so nothing is concatenated at import time. */
export function feelCss(): string {
  return AXYLO_FEEL_READOUT_CSS + AXYLO_FEEL_CHROME_CSS;
}

// Sheet identity at its last slot makes repeat calls cheap even in roots with many author sheets.
const adopted = new WeakMap<Document | ShadowRoot, Map<string, [CSSStyleSheet, number]>>();

export function feelRoot(element: HTMLElement): Document | ShadowRoot {
  const root = element.getRootNode?.();
  return root?.nodeType === 11 && "host" in root ? (root as ShadowRoot) : element.ownerDocument;
}

/**
 * Adopts one part of the feel sheet into `doc` once, as a constructable stylesheet: no <style> element, so it
 * passes `style-src 'self'`. Returns false where constructable sheets are unavailable; a page there loads
 * dist/axylo.css, which carries the same rules.
 */
export function adoptFeelCss(doc: Document | ShadowRoot | null | undefined, css: string): boolean {
  const sheets = doc?.adoptedStyleSheets;
  if (!doc || !sheets) return false;
  const parts = adopted.get(doc) ?? new Map<string, [CSSStyleSheet, number]>();
  const part = parts.get(css);
  if (part && (sheets[part[1]] === part[0] || (part[1] = sheets.indexOf(part[0])) >= 0))
    return true;
  const root = doc as Document;
  const view = (root.ownerDocument ?? root).defaultView;
  const Sheet = view?.CSSStyleSheet;
  if (!Sheet) return false;
  const rootEl = (doc as Document).documentElement;
  if (
    rootEl &&
    !sheets.length &&
    view?.getComputedStyle?.(rootEl)?.getPropertyValue("--axylo-stylesheet").trim() === "1"
  )
    return false;
  const sheet = new Sheet();
  sheet.replaceSync(css);
  parts.set(css, [sheet, sheets.push(sheet) - 1]);
  adopted.set(doc, parts);
  return true;
}
