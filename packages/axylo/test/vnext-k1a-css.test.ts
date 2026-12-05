// K1a: the pruned vNext stylesheet and the shell DOM that replaces its :has() and pointer-events rules.
import sizeCaps from '../../../scripts/size-caps.json' with { type: 'json' };
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { AXYLO_BASE_CSS as AXYLO_CSS } from '../src/theme/css';
import { feelCss } from '../src/theme/feel-css';
import { minifyCss } from '../src/theme/minify';
import { createSkeleton } from '../src/shell/dom';
import { closeTable, openTable } from '../src/shell/table';

const { sourceGzip9Bytes } = sizeCaps;

class FakeClassList {
  constructor(private readonly node: FakeNode) {}
  private list(): string[] { return (this.node.attrs.class ?? '').split(/\s+/).filter(Boolean); }
  add(name: string): void { const l = this.list(); if (!l.includes(name)) this.node.attrs.class = [...l, name].join(' '); }
  remove(name: string): void { this.node.attrs.class = this.list().filter((c) => c !== name).join(' '); }
  contains(name: string): boolean { return this.list().includes(name); }
}

class FakeNode {
  attrs: Record<string, string> = {};
  children: FakeNode[] = [];
  parentElement: FakeNode | null = null;
  textContent = '';
  tabIndex = -1;
  disabled = false;
  type = '';
  style: Record<string, string> = {};
  readonly classList = new FakeClassList(this);
  constructor(readonly ownerDocument: FakeDoc, readonly tagName: string) {}
  get className(): string { return this.attrs.class ?? ''; }
  set className(v: string) { this.attrs.class = v; }
  get id(): string { return this.attrs.id ?? ''; }
  set id(v: string) { this.attrs.id = v; }
  setAttribute(k: string, v: string): void { this.attrs[k] = v; }
  append(...nodes: FakeNode[]): void { for (const n of nodes) { n.remove(); n.parentElement = this; this.children.push(n); } }
  replaceChildren(...nodes: FakeNode[]): void { for (const c of this.children) c.parentElement = null; this.children = []; this.append(...nodes); }
  remove(): void { const p = this.parentElement; if (p) { p.children = p.children.filter((c) => c !== this); this.parentElement = null; } }
  addEventListener(): void {}
  focus(): void { this.ownerDocument.activeElement = this; }
}

class FakeDoc {
  activeElement: FakeNode | null = null;
  createElement(tag: string): FakeNode { return new FakeNode(this, tag); }
  createElementNS(_ns: string, tag: string): FakeNode { return new FakeNode(this, tag); }
}

const page = { page: 0, pageSize: 100, total: 1, columns: ['x', 'y'], rows: [['1', '2']] };

function shell() {
  const doc = new FakeDoc();
  const sk = createSkeleton(doc as unknown as Document, 'chart', 'summary');
  return { doc, sk, figure: sk.figure as unknown as FakeNode, stage: sk.stage as unknown as FakeNode, svg: sk.svg as unknown as FakeNode };
}

describe('K1a stylesheet (spec L2–L4, A5, DX6)', () => {
  const minified = minifyCss(AXYLO_CSS);

  it('has no :has() selectors and no @container rules', () => {
    expect(AXYLO_CSS).not.toContain(':has(');
    expect(AXYLO_CSS).not.toContain('@container');
    expect(minified).not.toContain(':has(');
    expect(minified).not.toContain('@container');
  });

  it('keeps changing summaries in one line within the clipped screen-reader box', () => {
    expect(minified).toMatch(/\.axylo-visually-hidden\{[^}]*clip-path:\s*inset\(50%\)\s*!important/);
    expect(minified).toMatch(/\.axylo-visually-hidden\{[^}]*white-space:\s*nowrap\s*!important/);
  });

  it('minifies to at most the base CSS gzip-9 cap', () => {
    const bytes = gzipSync(minified, { level: 9 }).length;
    expect(bytes).toBeLessThanOrEqual(sourceGzip9Bytes['base-css']);
  });

  it('keeps the layer, tokens, system colors, spacer and screen-reader rules', () => {
    for (const needle of ['@layer axylo', 'light-dark(', 'forced-colors', '--axylo-stylesheet', '.axylo-stage::before', '.axylo-visually-hidden', 'prefers-contrast', 'aspect-ratio: 16 / 9'])
      expect(AXYLO_CSS).toContain(needle);
    expect(feelCss()).toContain('.axylo-table-open');
    for (let i = 1; i <= 8; i++) expect(AXYLO_CSS).toContain(`--axylo-default-series-${i}:`);
    // The shell's dev hint checks truthiness; the lane fixes the sentinel's value to 1.
    expect(AXYLO_CSS).toMatch(/:root\s*\{\s*--axylo-stylesheet:\s*1;\s*\}/);
  });

  it('restores the active declarations and scopes contrast and reduced motion to vNext elements', () => {
    expect(feelCss()).toMatch(/\.axylo-tooltip, \.axylo-readout \{[^}]*contain: layout style/);
    expect(AXYLO_CSS).toMatch(/\.axylo-svg \{[^}]*overflow: hidden/);
    expect(AXYLO_CSS).toMatch(/\.axylo-note \{[^}]*font-size: max\(12px, \.875em\);[^}]*color: var\(--axylo-text, currentColor\)/);
    expect(feelCss()).toMatch(/\.axylo-table\s*\{[\s\S]*?caption\s*\{[^}]*caption-side:\s*top/);
    expect(AXYLO_CSS).toContain('.axylo-svg:focus-visible');
    expect(feelCss()).toContain(':is(.axylo-table-scroll, .axylo-pager button):focus-visible');
    expect(AXYLO_CSS).toContain('.axylo .axylo-svg .axylo-dashed { stroke-dasharray: var(--axylo-dash-contrast, none) !important; }');
    const reduced = /@media \(prefers-reduced-motion: reduce\) \{\s*\.axylo :is\(([^)]+)\) \{ transition: none !important; animation: none !important;/g;
    expect([...(`${AXYLO_CSS}${feelCss()}`).matchAll(reduced)].map((match) => match[1])).toEqual([
      '.axylo-svg, .axylo-tooltip', '.axylo-table-scroll, .axylo-pager button',
    ]);
    expect(minified).toContain('prefers-reduced-motion');
    for (const dead of ['.axylo-swatch', 'data-axylo-scheme']) expect(AXYLO_CSS).not.toContain(dead);
  });

  it('drops the legacy pointer-events lock on the svg and the proven-dead legacy rules', () => {
    expect(AXYLO_CSS).not.toMatch(/\.axylo-svg[^{]*\{[^}]*pointer-events:\s*none/);
    for (const dead of ['.axylo-caption', '.axylo-body', '.axylo-controls', '.axylo-toolbar', '.axylo-legend', '.axylo-readout', '.axylo-proxy', '.axylo-focus-ring', '.axylo-selection', '.axylo-jump'])
      expect(AXYLO_CSS).not.toContain(dead);
  });
});

describe('K1a shell DOM', () => {
  it('does not write pointer-events inline on the svg', () => {
    const { svg } = shell();
    expect(svg.style.pointerEvents).toBeUndefined();
  });

  it('toggles .axylo-table-open on the figure across open, refresh, close and reopen', () => {
    const { figure, stage, sk } = shell();
    expect(figure.classList.contains('axylo-table-open')).toBe(false);
    const open = openTable(sk.stage, 'data', page, () => {}, () => {}, null);
    expect(figure.classList.contains('axylo-table-open')).toBe(true);
    expect(figure.classList.contains('axylo')).toBe(true);
    const refreshed = openTable(sk.stage, 'data', { ...page, rows: [['3', '4']] }, () => {}, () => {}, open);
    expect(refreshed).toBe(open);
    expect(figure.classList.contains('axylo-table-open')).toBe(true);
    closeTable(open, sk.svg, true);
    expect(figure.classList.contains('axylo-table-open')).toBe(false);
    expect(stage.children.some((c) => c.className === 'axylo-table')).toBe(false);
    expect(figure.className).toBe('axylo axylo-figure');
    const again = openTable(sk.stage, 'data', page, () => {}, () => {}, null);
    expect(figure.classList.contains('axylo-table-open')).toBe(true);
    // Destroy uses the same closeTable without returning focus.
    closeTable(again, sk.svg, false);
    expect(figure.classList.contains('axylo-table-open')).toBe(false);
  });
});
