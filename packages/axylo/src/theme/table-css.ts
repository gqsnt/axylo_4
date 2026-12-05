/** Table controls and pager styles shared by the combined sheet and styles(). */
export const AXYLO_TABLE_CSS = `@layer axylo {
  /* Toggled by shell/table.ts while the data table is open, so a tall table scrolls inside the figure. */
  .axylo-figure.axylo-table-open { overflow: auto; }
  .axylo {
    /* Keep a committed data window readable without wrapping its description inside a 1px box. */
    p.axylo-sr { white-space: nowrap !important; }
    .axylo-cartesian-table-button { position: absolute; right: 0; bottom: 0; z-index: 1; }
    :is(.axylo-table-scroll, .axylo-pager button):focus-visible {
      outline: 2px solid var(--axylo-focus, var(--axylo-default-focus)); outline-offset: -2px;
    }
    .axylo-stage > .axylo-table {
      display: flex; flex-direction: column; gap: .5em; overflow: auto; position: absolute; inset: 0; z-index: 4; box-sizing: border-box; min-height: 180px;
      background: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); color: var(--axylo-text, currentColor);
      > .axylo-table-scroll { flex: auto; }
    }
    .axylo-table-scroll { overflow: auto; box-sizing: border-box; min-height: 4.5em; border: 1px solid var(--axylo-grid, var(--axylo-default-grid)); }
    .axylo-table {
      table { border-collapse: separate; border-spacing: 0; width: max-content; min-width: 100%; font-size: max(12px, .875em); }
      caption { caption-side: top; padding: 4px 8px; text-align: start; font-weight: 600; }
      th, td { padding: 2px 8px; border-bottom: 1px solid var(--axylo-grid, var(--axylo-default-grid)); text-align: end; white-space: nowrap; }
      thead th:first-child { text-align: start; }
      thead th { position: sticky; top: 0; border-bottom-color: var(--axylo-axis, var(--axylo-default-axis)); background: var(--axylo-background, var(--axylo-backdrop, var(--axylo-default-background))); }
    }
    .axylo-pager { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: max(12px, .875em); }
    .axylo-pager button { min-height: 24px; font: inherit; &:disabled { color: var(--axylo-muted, var(--axylo-default-muted)); } }
  }
  @media (prefers-reduced-motion: reduce) {
    .axylo :is(.axylo-table-scroll, .axylo-pager button) { transition: none !important; animation: none !important; scroll-behavior: auto !important; }
  }
}`;
