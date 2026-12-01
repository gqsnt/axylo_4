/**
 * The library's default stylesheet as a string. `installStyles` (features/styles.ts) adopts it as a
 * constructable stylesheet; the build writes the same string to dist/axylo.css for pages that load it themselves.
 *
 * Everything sits in the `axylo` cascade layer so that any unlayered rule of the page wins over a default
 * without a specificity contest, whichever order the sheets arrive in.
 *
 * Tokens: the sheet defines only new private defaults (`--axylo-default-axis`, `--axylo-default-series-1`, …)
 * on `.axylo`, each as `light-dark()` so the chart's used colour scheme picks it. The public names it consumes
 * (`--axylo-axis`, `--axylo-grid`, `--axylo-muted`, `--axylo-focus`, `--axylo-background`, `--axylo-backdrop`,
 * `--axylo-text`, `--axylo-font-*`) are never set outside forced colors, so a page may set them anywhere,
 * including `:root`, and inheritance carries them in; every use reads `var(--axylo-x, var(--axylo-default-x))`.
 * The chart drivers' own public tokens (`--axylo-series-N`, `--axylo-surface-muted`) carry literal
 * fallbacks in the drivers and are likewise never set here outside forced colors.
 *
 * Never set `color-scheme` or `color` on `.axylo`: the page's values must reach the chart by inheritance.
 *
 * Component selectors are scoped beneath `.axylo`, so a page's own `.axylo-text` is left alone.
 *
 * Feature-only rules (tooltip, hover mark, legend, title bar, brush) live in theme/feel-css.ts, which the
 * features adopt themselves; this sheet must not import it, so a bare chart stays lean.
 */
import { DARK, LIGHT, type SchemeColors } from './palette';

/** Each default as `light-dark(light, dark)`: the browser picks by the chart's used colour scheme. */
function following(light: SchemeColors, dark: SchemeColors): string {
  const pair = (a: string, b: string) => `light-dark(${a}, ${b})`;
  const series = light.series.map((v, i) => `    --axylo-default-series-${i + 1}: ${pair(v, dark.series[i]!)};`).join('\n');
  return `${series}
    --axylo-default-background: ${pair(light.background, dark.background)};
    --axylo-default-axis: ${pair(light.axis, dark.axis)};
    --axylo-default-grid: ${pair(light.grid, dark.grid)};
    --axylo-default-muted: ${pair(light.muted, dark.muted)};
    --axylo-default-reference: ${pair(light.reference, dark.reference)};
    --axylo-default-focus: ${pair(light.focus, dark.focus)};`;
}

// Forced colors: every paint becomes a system color. `!important` so an author's custom property, whether
// inherited or set on the chart, cannot leak a brand color into a mode where the user chose the colors.
// `--axylo-forced-series` overrides the hierarchy drivers' series paints (hierarchy/draw.ts paints each as
// `var(--axylo-forced-series, var(--axylo-series-N, …))`), so they return when forced colors ends.
const forced = [
  ...LIGHT.series.map((_, i) => `    --axylo-series-${i + 1}: CanvasText !important;`),
  '    --axylo-forced-series: CanvasText !important;',
  '    --axylo-background: Canvas !important;',
  '    --axylo-default-background: Canvas !important;',
  '    --axylo-text: CanvasText !important;',
  '    --axylo-axis: CanvasText !important;',
  '    --axylo-grid: GrayText !important;',
  '    --axylo-muted: GrayText !important;',
  '    --axylo-reference: CanvasText !important;',
  '    --axylo-focus: Highlight !important;',
].join('\n');

export const AXYLO_CSS = `/* Axylo default stylesheet */
@layer axylo {
  /* Sentinel that lets a page or dev check tell that this sheet is loaded. */
  :root { --axylo-stylesheet: 1; }

  /* Private defaults that follow the chart's used colour scheme (spec L4), so a scheme change needs no redraw. */
  .axylo {
${following(LIGHT, DARK)}
  }

  /* Text drawn over marks or the page: a stroke in the page colour, painted under the glyphs, keeps it legible. */
  .axylo .axylo-text-halo { paint-order: stroke fill; stroke: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); stroke-width: 2.5px; stroke-opacity: .72; stroke-linejoin: round; }

  @media (forced-colors: active) {
    .axylo {
${forced}
    }
    .axylo .axylo-cell { fill: Canvas; stroke: CanvasText; }
    .axylo .axylo-cell-value { fill: CanvasText; }
    .axylo .axylo-text-halo { fill: CanvasText; stroke: Canvas; forced-color-adjust: none; }
    /* Slice labels sit on a CanvasText slice here, so they take the halo whatever ink was picked. */
    .axylo .axylo-slice-label { fill: CanvasText; stroke: Canvas; stroke-width: 3.5px; paint-order: stroke; forced-color-adjust: none; }
  }

  .axylo-visually-hidden {
    position: absolute !important; width: 1px !important; height: 1px !important; margin: -1px !important;
    padding: 0 !important; border: 0 !important; overflow: hidden !important; clip-path: inset(50%) !important;
    white-space: nowrap !important;
  }
  /* The figure fills a container that has a definite height; otherwise it is as tall as its content. */
  .axylo-figure {
    position: relative; display: flex; flex-direction: column; box-sizing: border-box;
    font-family: var(--axylo-font-family, inherit); letter-spacing: var(--axylo-letter-spacing, inherit);
    font-size: var(--axylo-font-size, max(12px, 1em)); font-weight: var(--axylo-font-weight, inherit);
    line-height: var(--axylo-line-height, inherit); margin: 0; padding: 0; height: 100%; min-width: 0; min-height: 0;
  }
  /* Toggled by shell/table.ts while the data table is open, so a tall table scrolls inside the figure. */
  .axylo-figure.axylo-table-open { overflow: auto; }
  /*
   * The stage's content is a spacer that is 16:9 of its width, clamped to 160–480 px (spec L3): that is its
   * height when the container has none of its own, and only its starting size when it does.
   */
  .axylo-stage { position: relative; display: flex; flex-direction: column; flex: auto; min-height: 0; min-width: 0; }
  .axylo-stage::before { content: ""; display: block; width: 100%; aspect-ratio: 16 / 9; min-height: 160px; max-height: 480px; }

  .axylo {
    /*
     * The svg keeps native pointer input: tooltip, brush and pick listen on it directly. The legacy shell set
     * pointer-events: none here and re-enabled it inline per chart; vNext needs neither.
     */
    /*
     * SVG text otherwise falls back to black, unreadable on a dark page. Set on the svg and inherited, so every
     * .axylo .axylo-svg text without a fill of its own gets the theme ink, while a fill attribute on the text or
     * an ancestor (and the .axylo-axis rule) still wins; a rule on text itself would beat those attributes.
     */
    .axylo-svg { display: block; position: absolute; left: 0; top: 0; overflow: hidden; fill: var(--axylo-text, currentColor); }
    .axylo-axis { fill: var(--axylo-axis, var(--axylo-default-axis)); font-size: 12px; }
    /* Aligned digits, so ticks and values do not jitter as numbers change. */
    .axylo-axis, .axylo-tick, .axylo-value { font-variant-numeric: tabular-nums; }
    .axylo-cartesian-table-button { position: absolute; right: 0; bottom: 0; z-index: 1; }
    .axylo-note { font-size: max(12px, .875em); color: var(--axylo-text, currentColor); fill: var(--axylo-muted, var(--axylo-default-muted)); }
    /* The chart's focus stops (svg, table scroller, pager buttons) share one ring. */
    :is(.axylo-svg, .axylo-table-scroll, .axylo-pager button):focus-visible {
      outline: 2px solid var(--axylo-focus, var(--axylo-default-focus)); outline-offset: -2px;
    }
    [hidden] { display: none !important; }
    .axylo-stage > .axylo-table {
      display: flex; flex-direction: column; gap: .5em; overflow: auto; position: absolute; inset: 0; z-index: 4; box-sizing: border-box; min-height: 180px;
      background: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); color: var(--axylo-text, currentColor);
      > .axylo-table-scroll { flex: auto; }
    }
    .axylo-table-scroll { overflow: auto; box-sizing: border-box; min-height: 4.5em; border: 1px solid var(--axylo-grid, var(--axylo-default-grid)); }
    .axylo-table {
      table { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; font-size: max(12px, .875em); font-variant-numeric: tabular-nums; }
      caption { caption-side: top; padding: 4px 8px; text-align: start; font-weight: 600; }
      th, td { padding: 2px 8px; border-bottom: 1px solid var(--axylo-grid, var(--axylo-default-grid)); text-align: end; white-space: nowrap; }
      thead th:first-child { text-align: start; }
      thead th { position: sticky; top: 0; border-bottom-color: var(--axylo-axis, var(--axylo-default-axis)); background: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); }
    }
    .axylo-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: max(12px, .875em); }
    .axylo-pager button { min-height: 24px; font: inherit; &:disabled { color: var(--axylo-muted, var(--axylo-default-muted)); } }
  }
  /* A dashed mark carries both patterns as custom properties (spec A5), so contrast needs no redraw. */
  @media (prefers-contrast: more), (forced-colors: active) {
    .axylo .axylo-svg .axylo-dashed { stroke-dasharray: var(--axylo-dash-contrast, none) !important; }
  }
  /* vNext redraws without CSS motion; this keeps any page-added transition off the interactive parts. */
  @media (prefers-reduced-motion: reduce) {
    .axylo :is(.axylo-svg, .axylo-tooltip, .axylo-table-scroll, .axylo-pager button) { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
  }
}
`;
