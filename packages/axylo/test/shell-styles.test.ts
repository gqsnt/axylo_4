// M1-A: opt-in styles feature and the one-time development stylesheet hint.
import { describe, expect, it, vi } from 'vitest';
import { installStyles, styles } from '../src/features/styles';
import { AXYLO_CSS } from '../src/theme/css';

function fakeDoc() {
  const doc = { adoptedStyleSheets: [] as unknown[], defaultView: {} as Record<string, unknown> };
  const replaced: string[] = [];
  doc.defaultView.CSSStyleSheet = class { replaceSync(t: string) { replaced.push(t); } };
  return { doc: doc as unknown as Document, replaced, raw: doc };
}

describe('axylo/features/styles', () => {
  it('adopts the stylesheet once per document', () => {
    const { doc, replaced, raw } = fakeDoc();
    expect(installStyles(doc)).toBe(true);
    expect(installStyles(doc)).toBe(true);
    expect(raw.adoptedStyleSheets).toHaveLength(1);
    expect(replaced).toEqual([AXYLO_CSS]);
    const other = fakeDoc();
    styles().setup({ element: { ownerDocument: other.doc } as unknown as HTMLElement });
    expect(other.raw.adoptedStyleSheets).toHaveLength(1);
    expect(styles().id).toBe('styles');
  });

  it('reports false without constructable sheets instead of injecting a <style>', () => {
    expect(installStyles({ defaultView: {} } as unknown as Document)).toBe(false);
  });

  it('emits the development hint once when --axylo-stylesheet is unset', async () => {
    vi.resetModules();
    const { mount } = await import('../src/shell/index');
    const make = () => {
      const node = (): Record<string, unknown> => ({ setAttribute() {}, append() {}, addEventListener() {}, removeEventListener() {}, remove() {}, clientWidth: 1, clientHeight: 1 });
      const doc: Record<string, unknown> = { createElement: node, createElementNS: node, defaultView: { getComputedStyle: () => ({ getPropertyValue: () => '' }) } };
      doc.documentElement = { ...node(), lang: 'en' };
      const el = { ...node(), ownerDocument: doc } as unknown as HTMLElement;
      const codes: string[] = [];
      const driver = { kind: 'k', prepare: () => ({ ok: true, state: 0, dirty: 1 }), measureAndRender() {}, summary: () => '', readPoint: () => null, navigate: () => 0, table: () => ({ columns: [], rows: [], page: 0, pageSize: 1, total: 0 }) };
      const chart = mount(el, driver, { options: {}, sink: { report: (d) => codes.push(`${d.code}:${d.severity}`) } });
      return { chart, codes };
    };
    const a = make(), b = make();
    await a.chart.ready; await b.chart.ready;
    expect(a.codes).toEqual(['AX199:hint']);
    expect(b.codes).toEqual([]);
  });
});
