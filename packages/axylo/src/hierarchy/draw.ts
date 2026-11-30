/**
 * Shared drawing helpers of the two hierarchy charts: SVG elements, late-resolved paints and label fitting.
 * Paints are CSS expressions set through CSSOM (never a style attribute), so they follow the page's live theme,
 * forced colors included, and work under a strict Content-Security-Policy.
 */
import type { HierarchyModel } from './tree';

export const SVG_NS = 'http://www.w3.org/2000/svg';

export interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number }

/** Measures text in CSS px for one font. */
export type Measure = (text: string) => number;

export interface RenderContext {
  readonly doc: Document;
  readonly model: HierarchyModel;
  readonly root: number;
  readonly width: number;
  readonly height: number;
  readonly marks: SVGGElement;
  readonly labels: SVGGElement;
  readonly measure: Measure;
  readonly lineHeight: number;
  /** A translucent separator must composite each touching stroke separately, in source order. */
  readonly needsSeparateStrokes?: () => boolean;
}

export interface Rendered {
  /** Refreshes dense marks from this layout when the separator opacity changes. */
  readonly syncStrokes: (() => void) | undefined;
  pick(px: number, py: number): number;
  /** Where a node is drawn, for the tooltip; null when it has no visible geometry. */
  anchor(node: number): Box | null;
  /** Draws an outline of `node` into `group` (focus or hover). */
  outline(group: SVGGElement, node: number, kind: 'focus' | 'hover'): void;
  /** How many nodes carry a visible label, for tests and the reader's note. */
  readonly labelled: number;
}

export interface Driver {
  readonly type: 'treemap' | 'sunburst';
  render(ctx: RenderContext): Rendered;
}

export function svg<K extends keyof SVGElementTagNameMap>(doc: Document, name: K, attrs: Readonly<Record<string, string | number>> = {}): SVGElementTagNameMap[K] {
  const e = doc.createElementNS(SVG_NS, name) as SVGElementTagNameMap[K];
  for (const key of Object.keys(attrs)) e.setAttribute(key, String(attrs[key]));
  return e;
}

// Presentation attributes, never inline style: strict CSP forbids `style=`, and attributes accept var() paints.
export function paint(e: Element, property: string, value: string): void {
  e.setAttribute(property, value);
}

/** Paints as CSS expressions: the author's public property first, then the hierarchy stylesheet's default (styles.ts). */
export const TOKENS = {
  background: 'var(--axylo-background, var(--axylo-h-bg))',
  text: 'var(--axylo-text, var(--axylo-h-text))',
  muted: 'var(--axylo-muted, var(--axylo-h-muted))',
  axis: 'var(--axylo-axis, var(--axylo-h-axis))',
  focus: 'var(--axylo-focus, var(--axylo-h-focus))',
} as const;

/** Palette slot k (0-based) of the eight; forced colors replace every slot with one system color. */
export const seriesPaint = (k: number): string => {
  const slot = (k % 8) + 1;
  return `var(--axylo-forced-series, var(--axylo-series-${slot}, var(--axylo-h-series-${slot})))`;
};

/** Pre-order keeps a whole top-level family together; a drilled subtree starts in that same palette slot. */
export function familySlot(m: HierarchyModel, node: number): number {
  while (m.parent[node]! > 0) node = m.parent[node]!;
  return m.sibling[node]! % 8;
}

const SINGLE_MARK_LIMIT = 256;

/** Count painted geometry, so a sparse view of a large model keeps its individual marks. */
function isDense(from: number, end: number, visible: (i: number) => boolean): boolean {
  if (end - from > SINGLE_MARK_LIMIT) {
    let count = 0;
    for (let i = from; i < end; i++) if (visible(i) && ++count > SINGLE_MARK_LIMIT) return true;
  }
  return false;
}

export function clearMarks(marks: SVGGElement): void {
  marks.replaceChildren();
  marks.removeAttribute('data-axylo-dense');
}

export function renderMarks(
  ctx: RenderContext, from: number, end: number, visible: (i: number) => boolean,
  draw: (paths: string[] | null, withLabels: boolean) => void,
): Rendered['syncStrokes'] {
  const dense = isDense(from, end, visible);
  const probe = dense ? ctx.needsSeparateStrokes : undefined;
  let separate = probe?.() ?? false;
  clearMarks(ctx.marks);
  ctx.labels.replaceChildren();
  draw(dense && !separate ? [] : null, true);
  if (probe) return () => {
    const next = probe();
    if (next === separate) return;
    clearMarks(ctx.marks);
    draw(next ? null : [], false);
    separate = next;
  };
}

/** Isolate only costly paths from the transient hover/focus layer. SVG path commands here are all ASCII. */
export function flushPaths(ctx: RenderContext, paths: string[], append: (slot: number, d: string) => void): void {
  paths.forEach((d, slot) => {
    append(slot, d);
    // will-change has no attribute form and inline style is forbidden (strict CSP), so the layer is flagged
    // for a stylesheet rule ([data-axylo-dense] { will-change: transform }) instead.
    if (d.length >= 65_536) ctx.marks.setAttribute('data-axylo-dense', '');
  });
  paths.length = 0;
}

/** Label text with a halo of the background, so it reads on any fill in every scheme and under forced colors. */
export function label(ctx: RenderContext, text: string, x: number, y: number, anchor: 'start' | 'middle', weight?: number): SVGTextElement {
  const t = svg(ctx.doc, 'text', { x: round(x), y: round(y), 'text-anchor': anchor, 'dominant-baseline': 'central' });
  // These text properties also need to survive the exporter's inline-style removal.
  t.setAttribute('paint-order', 'stroke');
  t.setAttribute('font-size', '12px');
  if (weight) t.setAttribute('font-weight', String(weight));
  t.textContent = text;
  paint(t, 'fill', TOKENS.text);
  paint(t, 'stroke', TOKENS.background);
  paint(t, 'stroke-width', '3px');
  paint(t, 'paint-order', 'stroke');
  paint(t, 'stroke-linejoin', 'round');
  paint(t, 'font-size', '12px');
  if (weight) paint(t, 'font-weight', String(weight));
  ctx.labels.appendChild(t);
  return t;
}

export const round = (v: number): number => Math.round(v * 100) / 100;

// Layout coordinates recur at hundredth-pixel precision. Reuse the fractional strings when
// serializing large paths without keeping a cache of the chart's coordinates.
let fractions: string[] | undefined;
export function pathNumber(v: number): string {
  const cents = Math.round(v * 100);
  if (!(cents >= 0 && cents < 2e9)) return String(cents / 100);
  fractions ??= Array.from({ length: 100 }, (_, i) => String(i / 100).slice(1));
  return Math.floor(cents / 100) + fractions[cents % 100]!;
}

const ELLIPSIS = '…';

/**
 * The longest prefix of `text` (with an ellipsis when cut) for which `fits(width)` holds, or null when not even
 * one character fits. Binary search over the prefix length: measuring is the cost.
 */
export function fitLabel(text: string, measure: Measure, fits: (width: number) => boolean): string | null {
  if (!text) return null;
  if (fits(measure(text))) return text;
  const chars = Array.from(text);
  let lo = 1, hi = chars.length - 1, best: string | null = null;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = chars.slice(0, mid).join('').trimEnd() + ELLIPSIS;
    if (fits(measure(candidate))) { best = candidate; lo = mid + 1; } else hi = mid - 1;
  }
  return best;
}
