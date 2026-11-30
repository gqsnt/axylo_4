/**
 * The feel stylesheet: rules only an interaction feature needs. They are apart from theme/css.ts so a chart
 * mounted without features ships none of them, and in two parts so each feature carries only its own:
 * the readout part (tooltip, hover mark, pin) and the chrome part (legend, title bar).
 *
 * This module imports nothing and its strings are plain literals, so a bundler drops it from a bare import and
 * the build can evaluate it alone: dist/axylo.css is `AXYLO_CSS + feelCss()`. Same `axylo` layer as the base
 * sheet, so any unlayered page rule still wins.
 *
 * Readout docking: the tooltip is never positioned inline (strict CSP: no `style=`). Its parent carries one of
 * `axylo-tip-tl|tr|bl|br` (the corner opposite the active mark) and, on hosts under 240×140, `axylo-tip-strip`.
 */
export const AXYLO_FEEL_READOUT_CSS = `@layer axylo {
  .axylo {
    .axylo-tooltip, .axylo-readout {
      contain: layout style; position: absolute; inset: 8px auto auto 8px; z-index: 3; box-sizing: border-box; pointer-events: none;
      max-width: min(320px, calc(100% - 16px)); padding: 4px 8px; border: 1px solid var(--axylo-axis, var(--axylo-default-axis)); border-radius: 4px;
      background: var(--axylo-readout-bg, var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))));
      color: var(--axylo-readout-fg, var(--axylo-text, currentColor));
      font-size: max(14px, .875em); line-height: 1.4; font-variant-numeric: tabular-nums; overflow: hidden; overflow-wrap: anywhere;
    }
    .axylo-tip-tr > .axylo-tooltip { inset: 8px 8px auto auto; }
    .axylo-tip-bl > .axylo-tooltip { inset: auto auto 8px 8px; }
    .axylo-tip-br > .axylo-tooltip { inset: auto 8px 8px auto; }
    /* The strip spans the top edge, or the bottom one for the two bottom corners (a strip always has a corner). */
    .axylo-tip-strip > .axylo-tooltip { inset: 0 0 auto; max-width: none; border-radius: 0; white-space: nowrap; text-overflow: ellipsis; }
    .axylo-tip-strip:is(.axylo-tip-bl, .axylo-tip-br) > .axylo-tooltip { inset: auto 0 0; }
    .axylo-pinned > .axylo-tooltip { border-width: 2px; }
    /* The pointer-hover mark: a filled dot with a background halo, apart from the keyboard ring's outline. */
    .axylo-hover, .axylo-active { fill: var(--axylo-active, var(--axylo-focus, var(--axylo-default-focus))); stroke: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); }
    .axylo-dim { opacity: var(--axylo-dim, .35); }
  }
  @media (forced-colors: active) {
    .axylo { --axylo-active: Highlight !important; --axylo-dim: 1 !important; --axylo-readout-bg: Canvas !important; --axylo-readout-fg: CanvasText !important; }
  }
  @media (prefers-reduced-motion: reduce) {
    .axylo :is(.axylo-tooltip, .axylo-readout, .axylo-hover, .axylo-active, .axylo-dim) { transition: none !important; animation: none !important; }
  }
}
`;

export const AXYLO_FEEL_CHROME_CSS = `@layer axylo {
  .axylo {
    .axylo-title { font-weight: 600; }
    .axylo-subtitle { opacity: .75; }
    .axylo-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .axylo-legend button { display: inline-flex; align-items: center; gap: 6px; min-height: 24px; font: inherit; }
    .axylo-legend [aria-pressed="false"] { opacity: .45; }
  }
  @media (forced-colors: active) {
    .axylo .axylo-legend [aria-pressed="false"] { opacity: 1; text-decoration: line-through; }
  }
}
`;

/** The whole feel sheet, for dist/axylo.css. A function, so nothing is concatenated at import time. */
export function feelCss(): string {
  return AXYLO_FEEL_READOUT_CSS + AXYLO_FEEL_CHROME_CSS;
}

// Which parts each document (or shadow root) already adopted.
const adopted = new WeakMap<object, string[]>();

/**
 * Adopts one part of the feel sheet into `doc` once, as a constructable stylesheet: no <style> element, so it
 * passes `style-src 'self'`. Returns false where constructable sheets are unavailable; a page there loads
 * dist/axylo.css, which carries the same rules.
 */
export function adoptFeelCss(doc: Document | ShadowRoot | null | undefined, css: string): boolean {
  if (!doc) return false;
  let parts = adopted.get(doc);
  if (parts?.includes(css)) return true;
  const view = (doc as Document).defaultView ?? (doc as ShadowRoot).ownerDocument?.defaultView;
  const Sheet = view?.CSSStyleSheet;
  if (!Sheet || !("adoptedStyleSheets" in doc)) return false;
  const rootEl = (doc as Document).documentElement;
  if (rootEl && !doc.adoptedStyleSheets.length && view?.getComputedStyle?.(rootEl)?.getPropertyValue("--axylo-stylesheet").trim() === "1") return false;
  const sheet = new Sheet();
  sheet.replaceSync(css);
  doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  if (!parts) adopted.set(doc, (parts = []));
  parts.push(css);
  return true;
}
