// C7 W1E: styles() adopts into the host's real root (document or shadow root, owner realm), re-adopts after
// external removal, never injects <style>; SSR <svg>/<figure> accessible names match the client skeleton.
import { describe, expect, it } from 'vitest';
import { installStyles, styles } from '../src/features/styles';
import { createSkeleton } from '../src/shell/dom';
import { AXYLO_CSS } from '../src/theme/css';
import { lineDriver } from '../src/index';

// A runtime specifier keeps @axylo/ssr sources out of this package's tsc program (rootDir is packages/axylo).
type Render = (driver: unknown, options: unknown, opts?: { idPrefix?: string }) => { html: string };
const ssrPath = '../../ssr/src/index';
const { renderToString } = (await import(/* @vite-ignore */ ssrPath)) as { renderToString: Render };

class GlobalSheet { replaceSync(): void { throw new Error('global realm sheet used'); } }

function realm() {
  const made: unknown[] = [];
  const created: string[] = [];
  class Sheet { text = ''; constructor() { made.push(this); } replaceSync(t: string) { this.text = t; } }
  const doc = {
    adoptedStyleSheets: [] as unknown[],
    defaultView: { CSSStyleSheet: Sheet },
    createElement: (tag: string) => { created.push(tag); return {}; },
  };
  return { doc, made, created, Sheet };
}

function host(root: unknown, ownerDocument: unknown) {
  return { element: { ownerDocument, getRootNode: () => root } as unknown as HTMLElement };
}

describe('styles() root adoption', () => {
  const g = globalThis as { CSSStyleSheet?: unknown };
  const saved = g.CSSStyleSheet;

  it('adopts into the document for a light-DOM host', () => {
    const r = realm();
    styles().setup(host(r.doc, r.doc));
    expect(r.doc.adoptedStyleSheets).toHaveLength(1);
    expect((r.doc.adoptedStyleSheets[0] as { text: string }).text).toBe(AXYLO_CSS);
    styles().setup(host(r.doc, r.doc));
    expect(r.doc.adoptedStyleSheets).toHaveLength(1);
    expect(r.created).not.toContain('style');
  });

  for (const mode of ['open', 'closed'] as const) {
    it(`adopts into a ${mode} ShadowRoot using the owner realm's CSSStyleSheet`, () => {
      g.CSSStyleSheet = GlobalSheet;
      try {
        const r = realm();
        // A closed root is still what getRootNode() returns to the host itself.
        const shadow = { mode, ownerDocument: r.doc, adoptedStyleSheets: [] as unknown[] };
        styles().setup(host(shadow, r.doc));
        expect(shadow.adoptedStyleSheets).toHaveLength(1);
        expect(shadow.adoptedStyleSheets[0]).toBeInstanceOf(r.Sheet);
        expect(r.doc.adoptedStyleSheets).toHaveLength(0);
        styles().setup(host(shadow, r.doc));
        expect(shadow.adoptedStyleSheets).toHaveLength(1);
        expect(r.created).toEqual([]);
      } finally { g.CSSStyleSheet = saved; }
    });
  }

  it('re-adopts after external code removes the sheet, without building a second sheet', () => {
    const r = realm();
    const shadow = { ownerDocument: r.doc, adoptedStyleSheets: [] as unknown[] };
    const other = { marker: true };
    styles().setup(host(shadow, r.doc));
    const first = shadow.adoptedStyleSheets[0];
    shadow.adoptedStyleSheets = [other];
    styles().setup(host(shadow, r.doc));
    expect(shadow.adoptedStyleSheets).toEqual([other, first]);
    expect(r.made).toHaveLength(1);
    expect(installStyles(r.doc as unknown as Document)).toBe(true);
    r.doc.adoptedStyleSheets = [];
    expect(installStyles(r.doc as unknown as Document)).toBe(true);
    expect(r.doc.adoptedStyleSheets).toHaveLength(1);
  });

  it('falls back to ownerDocument for a detached host and reports false without constructable sheets', () => {
    const r = realm();
    const el = { ownerDocument: r.doc } as Record<string, unknown>;
    el.getRootNode = () => el;
    styles().setup({ element: el as unknown as HTMLElement });
    expect(r.doc.adoptedStyleSheets).toHaveLength(1);
    expect(installStyles({ defaultView: {}, adoptedStyleSheets: [] } as unknown as Document)).toBe(false);
    expect(installStyles({ ownerDocument: { defaultView: null }, adoptedStyleSheets: [] } as unknown as ShadowRoot)).toBe(false);
  });
});

function fakeDoc() {
  const el = (tag: string) => {
    const attrs = new Map<string, string>();
    return { tag, attrs, setAttribute: (k: string, v: string) => attrs.set(k, v), append() {}, className: '', id: '', textContent: '' };
  };
  return { createElement: el, createElementNS: (_: string, tag: string) => el(tag) } as unknown as Document;
}

const attr = (html: string, tag: string, name: string): string | undefined =>
  new RegExp(`<${tag}\\b[^>]*\\s${name}="([^"]*)"`).exec(html)?.[1];

describe('SSR accessible-name parity with the client skeleton', () => {
  const data = { x: [1, 2, 3, 4], series: [{ name: 'S', values: [2, 5, 3, 8] }] };
  const cases = [
    { name: 'titled', options: { label: 'Revenue', data }, label: 'Revenue' },
    { name: 'untitled', options: { data }, label: 'line' },
  ];
  for (const c of cases) {
    for (const idPrefix of [undefined, 'w1e']) {
      it(`${c.name} chart, idPrefix=${idPrefix ?? 'none'}`, () => {
        const client = createSkeleton(fakeDoc(), c.label, 's') as unknown as Record<'figure' | 'svg', { attrs: Map<string, string> }>;
        const { html } = renderToString(lineDriver, c.options, idPrefix === undefined ? undefined : { idPrefix });
        for (const name of ['aria-label', 'role', 'aria-roledescription']) {
          expect(attr(html, 'svg', name)).toBe(client.svg.attrs.get(name));
          expect(attr(html, 'figure', name)).toBe(client.figure.attrs.get(name));
        }
        expect(attr(html, 'svg', 'aria-label')).toBe(c.label);
        const describedBy = attr(html, 'figure', 'aria-describedby');
        expect(describedBy).toBeTruthy();
        expect(html).toContain(`<p class="axylo-sr axylo-visually-hidden" id="${describedBy}"`);
        if (idPrefix) {
          expect(describedBy).toBe('w1e-summary');
          expect(renderToString(lineDriver, c.options, { idPrefix }).html).toBe(html);
        }
      });
    }
  }
});
