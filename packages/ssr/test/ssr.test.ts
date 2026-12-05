import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ChartDriver } from 'axylo/shell';
import {
  areaDriver,
  barDriver,
  bubbleDriver,
  bulletDriver,
  calendarDriver,
  candlestickDriver,
  cartesianDriver,
  chordDriver,
  donutDriver,
  dumbbellDriver,
  funnelDriver,
  gaugeDriver,
  graphDriver,
  heatmapDriver,
  histogramDriver,
  lineDriver,
  lollipopDriver,
  parallelDriver,
  pieDriver,
  polarBarDriver,
  radarDriver,
  sankeyDriver,
  scatterDriver,
  slopeDriver,
  sunburstDriver,
  treeDriver,
  treemapDriver,
  waterfallDriver,
} from 'axylo';
import {
  renderCompactToString,
  renderTableHtml,
  renderToString,
  VirtualDocument,
} from '../src/index.js';
import { hydrate } from '../src/client.js';

const MINI_HIERARCHY = {
  id: 'root',
  label: 'Company',
  children: [
    {
      id: 'eng',
      label: 'Engineering',
      children: [
        { id: 'core', label: 'Core', value: 45 },
        { id: 'infra', label: 'Infra', value: 30 },
      ],
    },
    {
      id: 'prod',
      label: 'Product',
      children: [
        { id: 'design', label: 'Design', value: 25 },
        { id: 'research', label: 'Research', value: 15 },
      ],
    },
  ],
};

interface DriverCase {
  readonly name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly driver: ChartDriver<any, any, any, never>;
  readonly options: unknown;
}

const ALL_30_DRIVERS: readonly DriverCase[] = [
  {
    name: '1. line',
    driver: lineDriver,
    options: {
      label: 'Line Trend',
      data: { x: [1, 2, 3, 4], series: [{ name: 'A', values: [10, 22, 18, 30] }] },
    },
  },
  {
    name: '2. area',
    driver: areaDriver,
    options: {
      label: 'Area Volume',
      data: { x: [1, 2, 3, 4], series: [{ name: 'A', values: [5, 12, 9, 18] }] },
    },
  },
  {
    name: '3. bar',
    driver: barDriver,
    options: {
      label: 'Quarterly Bar',
      categories: ['Q1', 'Q2', 'Q3', 'Q4'],
      series: [{ name: 'Sales', values: [12, 19, 15, 24] }],
    },
  },
  {
    name: '4. histogram',
    driver: histogramDriver,
    options: {
      label: 'Score Distribution',
      values: [1, 2, 2, 3, 3, 3, 4, 5, 5, 6, 7, 8, 9, 10],
    },
  },
  {
    name: '5. scatter',
    driver: scatterDriver,
    options: {
      label: 'Height vs Weight',
      series: [{ name: 'Group A', x: [1, 2, 3, 4], y: [3, 6, 4, 9] }],
    },
  },
  {
    name: '6. donut',
    driver: donutDriver,
    options: {
      label: 'Market Share',
      data: [
        { label: 'Alpha', value: 40 },
        { label: 'Beta', value: 35 },
        { label: 'Gamma', value: 25 },
      ],
    },
  },
  {
    name: '7. pie',
    driver: pieDriver,
    options: {
      label: 'Budget Split',
      data: [
        { label: 'R&D', value: 50 },
        { label: 'Ops', value: 30 },
        { label: 'Sales', value: 20 },
      ],
    },
  },
  {
    name: '8. treemap',
    driver: treemapDriver,
    options: { label: 'Org Treemap', data: MINI_HIERARCHY },
  },
  {
    name: '9. sunburst',
    driver: sunburstDriver,
    options: { label: 'Org Sunburst', data: MINI_HIERARCHY },
  },
  {
    name: '10. cartesian',
    driver: cartesianDriver,
    options: {
      label: 'Combo Cartesian',
      layers: [
        { kind: 'bar', name: 'Units', x: [1, 2, 3, 4], y: [10, 14, 12, 18] },
        { kind: 'line', name: 'Target', x: [1, 2, 3, 4], y: [11, 13, 15, 17] },
      ],
    },
  },
  {
    name: '11. candlestick',
    driver: candlestickDriver,
    options: {
      label: 'OHLC Price',
      x: [1, 2, 3, 4],
      open: [100, 104, 102, 108],
      high: [108, 110, 109, 115],
      low: [98, 100, 99, 105],
      close: [104, 102, 108, 112],
      volume: [1200, 1500, 1100, 1900],
    },
  },
  {
    name: '12. heatmap',
    driver: heatmapDriver,
    options: {
      label: 'Correlation Matrix',
      rows: 2,
      cols: 3,
      xLabels: ['A', 'B', 'C'],
      yLabels: ['R1', 'R2'],
      values: [1, 4, 2, 5, 3, 6],
    },
  },
  {
    name: '13. bubble',
    driver: bubbleDriver,
    options: {
      label: 'Portfolio Bubbles',
      series: [{ name: 'Funds', x: [1, 2, 3], y: [4, 7, 5], size: [10, 30, 20] }],
    },
  },
  {
    name: '14. waterfall',
    driver: waterfallDriver,
    options: {
      label: 'Cash Flow',
      steps: [
        { label: 'Start', value: 100, kind: 'total' },
        { label: 'Revenue', value: 45 },
        { label: 'Costs', value: -20 },
        { label: 'End', kind: 'total' },
      ],
    },
  },
  {
    name: '15. lollipop',
    driver: lollipopDriver,
    options: {
      label: 'Feature Ranking',
      categories: ['Speed', 'Size', 'A11y'],
      values: [95, 88, 99],
    },
  },
  {
    name: '16. dumbbell',
    driver: dumbbellDriver,
    options: {
      label: 'Before vs After',
      categories: ['API', 'SSR', 'DOM'],
      start: [40, 65, 50],
      end: [85, 92, 88],
    },
  },
  {
    name: '17. slope',
    driver: slopeDriver,
    options: {
      label: 'Year over Year',
      columns: ['2025', '2026'],
      series: [
        { name: 'North', values: [30, 52] },
        { name: 'South', values: [48, 41] },
      ],
    },
  },
  {
    name: '18. calendar',
    driver: calendarDriver,
    options: {
      label: 'Activity Calendar',
      entries: [
        { date: '2026-01-01', value: 3 },
        { date: '2026-01-02', value: 7 },
        { date: '2026-01-05', value: 5 },
        { date: '2026-01-12', value: 9 },
      ],
    },
  },
  {
    name: '19. radar',
    driver: radarDriver,
    options: {
      label: 'System Profile',
      axes: ['CPU', 'Memory', 'IO', 'Network', 'Disk'],
      series: [{ name: 'Node A', values: [80, 65, 90, 75, 85] }],
    },
  },
  {
    name: '20. polarBar',
    driver: polarBarDriver,
    options: {
      label: 'Wind Rose',
      categories: ['N', 'E', 'S', 'W'],
      values: [14, 22, 18, 27],
    },
  },
  {
    name: '21. gauge',
    driver: gaugeDriver,
    options: {
      label: 'CPU Load',
      value: 72,
      min: 0,
      max: 100,
      target: 80,
      zones: [
        { to: 60, label: 'OK' },
        { to: 85, label: 'Warn' },
        { to: 100, label: 'Crit' },
      ],
    },
  },
  {
    name: '22. bullet',
    driver: bulletDriver,
    options: {
      label: 'Revenue Target',
      value: 275,
      target: 250,
      ranges: [150, 225, 300],
    },
  },
  {
    name: '23. funnel',
    driver: funnelDriver,
    options: {
      label: 'Signup Funnel',
      stages: [
        { name: 'Visit', value: 1000 },
        { name: 'Signup', value: 420 },
        { name: 'Activate', value: 180 },
      ],
    },
  },
  {
    name: '24. sankey',
    driver: sankeyDriver,
    options: {
      label: 'Energy Flow',
      links: [
        { source: 'Solar', target: 'Grid', value: 40 },
        { source: 'Wind', target: 'Grid', value: 35 },
        { source: 'Grid', target: 'Homes', value: 50 },
        { source: 'Grid', target: 'Industry', value: 25 },
      ],
    },
  },
  {
    name: '25. chord',
    driver: chordDriver,
    options: {
      label: 'Trade Flows',
      labels: ['US', 'EU', 'APAC'],
      matrix: [
        [0, 30, 20],
        [25, 0, 15],
        [18, 22, 0],
      ],
    },
  },
  {
    name: '26. tree',
    driver: treeDriver,
    options: { label: 'Org Tree', data: MINI_HIERARCHY, layout: 'tree' },
  },
  {
    name: '27. dendrogram',
    driver: treeDriver,
    options: { label: 'Org Dendrogram', data: MINI_HIERARCHY, layout: 'dendrogram' },
  },
  {
    name: '28. icicle',
    driver: treeDriver,
    options: { label: 'Org Icicle', data: MINI_HIERARCHY, layout: 'icicle' },
  },
  {
    name: '29. graph',
    driver: graphDriver,
    options: {
      label: 'Service Graph',
      nodes: [
        { id: 'gw', label: 'Gateway' },
        { id: 'auth', label: 'Auth' },
        { id: 'db', label: 'Database' },
      ],
      edges: [
        { source: 'gw', target: 'auth', weight: 2 },
        { source: 'auth', target: 'db', weight: 1 },
      ],
    },
  },
  {
    name: '30. parallel',
    driver: parallelDriver,
    options: {
      label: 'Model Comparison',
      names: ['M1', 'M2', 'M3'],
      dimensions: [
        { label: 'Latency', values: [12, 24, 18] },
        { label: 'Accuracy', values: [0.91, 0.96, 0.94] },
        { label: 'Cost', values: [1.2, 3.5, 2.1] },
      ],
    },
  },
];

describe('@axylo/ssr zero-DOM environment & all 30 drivers', () => {
  it('runs in pure Node with zero DOM globals and zero DOM references in vdom.ts', () => {
    expect((globalThis as Record<string, unknown>).document).toBeUndefined();
    expect((globalThis as Record<string, unknown>).window).toBeUndefined();

    const vdomSrc = fs.readFileSync(path.resolve(import.meta.dirname, '../src/vdom.ts'), 'utf8');
    expect(vdomSrc).not.toMatch(/\b(window|document|HTMLElement|SVGElement|XMLSerializer)\b/);
  });

  it('has exactly 30 drivers in the matrix', () => {
    expect(ALL_30_DRIVERS.length).toBe(30);
  });

  for (const item of ALL_30_DRIVERS) {
    it(`renders ${item.name} cleanly with marks, accessible summary, and zero inline styles`, () => {
      const res = renderToString(item.driver, item.options, { width: 640, height: 360, idPrefix: 'test' });
      expect(res.summary.trim().length).toBeGreaterThan(0);
      expect(res.html).toMatch(/^<figure\b[^>]*data-axylo-ssr="1"[^>]*>.*<\/figure>$/);
      expect(res.html).toContain('class="axylo axylo-figure"');
      expect(res.html).toContain('role="figure"');
      expect(res.html).toContain('aria-describedby="test-summary"');
      expect(res.html).toContain('aria-live="polite"');
      expect(res.svg).toMatch(/^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>$/);
      expect(res.svg).toMatch(/<(?:path|rect|circle|polygon)\b/);
      // Strict-CSP guarantee: zero inline style attributes anywhere.
      expect(res.html).not.toMatch(/\sstyle\s*=/i);
      expect(res.svg).not.toMatch(/\sstyle\s*=/i);
    });
  }

  it('throws a clear error when driver.prepare rejects options', () => {
    const invalid = { data: { x: [1, 2], series: [{ name: 'Bad', values: [1] }] } };
    expect(() => renderToString(lineDriver, invalid)).toThrow(/@axylo\/ssr: driver "line" rejected options/);
    expect(() => renderTableHtml(lineDriver, invalid)).toThrow(/@axylo\/ssr: driver "line" rejected options/);
  });
});

describe('@axylo/ssr renderCompactToString', () => {
  for (const kind of ['line', 'area', 'bar'] as const) {
    it(`renders ${kind} sparkline without DOM globals or inline styles`, () => {
      const svg = renderCompactToString(
        { values: [4, 9, 6, 13, 11, 17], kind, width: 120, height: 32, label: `KPI ${kind}` },
        { dpr: 2 },
      );
      expect(svg).toMatch(/^<svg\b[^>]*xmlns="http:\/\/www\.w3\.org\/2000\/svg"[^>]*>.*<\/svg>$/);
      expect(svg).toContain('class="axylo axylo-compact"');
      expect(svg).toContain(`aria-label="KPI ${kind}"`);
      expect(svg).toMatch(/<path\b[^>]*d="M/);
      expect(svg).not.toMatch(/\sstyle\s*=/i);
    });
  }
});

describe('@axylo/ssr accessible tables', () => {
  it('renderTableHtml emits semantic table with caption, scope="col", and pagination cap', () => {
    const x = Array.from({ length: 150 }, (_, i) => i + 1);
    const values = x.map((v) => v * 2);
    const full = renderTableHtml(
      lineDriver,
      { label: 'Series Table', data: { x, series: [{ name: 'Double', values }] } },
      { maxRows: 120 },
    );
    expect(full).toContain('<table class="axylo-ssr-table">');
    expect(full).toContain('<caption>Series Table data</caption>');
    expect(full).toContain('<th scope="col">');
    const rowCount = (full.match(/<tbody>([\s\S]*)<\/tbody>/)?.[1]?.match(/<tr>/g) ?? []).length;
    expect(rowCount).toBe(120);
  });

  it('preserves every cell and its order across pages and row caps', () => {
    type Rows = readonly (readonly string[])[];
    const driver: ChartDriver<Rows, Rows, never> = {
      kind: 'test-table',
      prepare: (rows) => ({ ok: true, state: rows, dirty: 31 }),
      summary: () => '',
      measureAndRender() {},
      navigate: (_rows, index) => index,
      readPoint: () => null,
      table: (rows, page, pageSize) => ({
        columns: ['A & B'],
        rows: rows.slice(page * pageSize, (page + 1) * pageSize),
        page,
        pageSize,
        total: rows.length,
      }),
    };
    const cells = fc.constantFrom(
      { text: '', html: '' },
      { text: 'a < b & c > d', html: 'a &lt; b &amp; c &gt; d' },
      { text: 'Café 日本 😀', html: 'Café 日本 😀' },
      { text: 'North\vEast', html: 'North East' },
    );
    fc.assert(
      fc.property(
        fc.array(fc.array(cells, { maxLength: 4 }), { minLength: 201, maxLength: 250 }),
        fc.oneof(fc.integer({ min: 0, max: 260 }), fc.constantFrom(0, 99, 100, 101, 199, 200, 201)),
        (rows, maxRows) => {
          const input = rows.map((row) => row.map((cell) => cell.text));
          const body = rows.slice(0, maxRows)
            .map((row) => `<tr>${row.map((cell) => `<td>${cell.html}</td>`).join('')}</tr>`)
            .join('');
          const html = renderTableHtml(driver, input, { maxRows, caption: '', className: '' });
          expect(html).toBe(
            `<table><thead><tr><th scope="col">A &amp; B</th></tr></thead><tbody>${body}</tbody></table>`,
          );
        },
      ),
      { numRuns: 1_000 },
    );
  });

  it('includeTable embeds a visually-hidden accessible table inside <figure>', () => {
    const res = renderToString(
      barDriver,
      { label: 'Sales', categories: ['A', 'B', 'C'], series: [{ name: 'Rev', values: [10, 20, 30] }] },
      { includeTable: true, maxTableRows: 2, idPrefix: 'tbl' },
    );
    expect(res.html).toContain('<table class="axylo-sr axylo-visually-hidden">');
    expect(res.html).toContain('<caption>Sales data</caption>');
    const tbody = res.html.match(/<tbody>([\s\S]*)<\/tbody>/)?.[1] ?? '';
    expect((tbody.match(/<tr>/g) ?? []).length).toBe(2);
    expect(res.html).not.toMatch(/\sstyle\s*=/i);
  });
});

describe('@axylo/ssr security & XSS escaping', () => {
  const PAYLOAD_SCRIPT = '<script>alert(1)</script>';
  const PAYLOAD_ATTR = '" onmouseover="alert(1)';
  const PAYLOAD_CDATA = ']]><svg onload=alert(1)>';

  it('escapes hostile payloads across labels, series, categories, table cells, and compact', () => {
    const res = renderToString(
      barDriver,
      {
        label: `Title ${PAYLOAD_ATTR} ${PAYLOAD_SCRIPT}`,
        categories: [PAYLOAD_SCRIPT, PAYLOAD_ATTR, PAYLOAD_CDATA],
        series: [{ name: `${PAYLOAD_SCRIPT}${PAYLOAD_ATTR}`, values: [10, 20, 30] }],
      },
      { includeTable: true, idPrefix: 'xss' },
    );
    expect(res.html).not.toContain('<script>');
    expect(res.html).not.toContain('onmouseover="alert(1)"');
    expect(res.html).not.toContain('<svg onload=');
    expect(res.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(res.html).toContain('&quot; onmouseover=&quot;alert(1)');
    expect(res.html).toContain(']]&gt;&lt;svg onload=alert(1)&gt;');

    const compactSvg = renderCompactToString({
      values: [1, 2, 3],
      label: `${PAYLOAD_ATTR} ${PAYLOAD_SCRIPT}`,
    });
    expect(compactSvg).not.toContain('<script>');
    expect(compactSvg).not.toContain('onmouseover="alert(1)"');
    expect(compactSvg).toContain('&quot; onmouseover=&quot;alert(1)');
  });

  it('guards against tag-name and attribute-name injection and suppresses inline style', () => {
    const doc = new VirtualDocument();
    expect(() => doc.createElement('div onclick=alert(1)')).toThrow(/invalid tag name/);
    const el = doc.createElement('div');
    expect(() => el.setAttribute('data-x" onload="1', 'v')).toThrow(/invalid attribute name/);
    el.setAttribute('style', 'color:red');
    el.style.willChange = 'transform';
    el.style.setProperty('fill', 'red');
    el.style.removeProperty('fill');
    expect(el.hasAttribute('style')).toBe(false);
    expect(el.toHTML()).toBe('<div></div>');
  });
});

describe('@axylo/ssr determinism & VirtualDocument mechanics', () => {
  it('produces byte-for-byte identical output when idPrefix is passed (cartesian & icicle clipPaths)', () => {
    const lineOpts = {
      label: 'Deterministic Line',
      data: { x: [1, 2, 3, 4], series: [{ name: 'S', values: [2, 5, 3, 8] }] },
    };
    const a = renderToString(lineDriver, lineOpts, { idPrefix: 'det-line' });
    const b = renderToString(lineDriver, lineOpts, { idPrefix: 'det-line' });
    expect(a.html).toBe(b.html);
    expect(a.svg).toBe(b.svg);
    expect(a.svg).toContain('id="det-line-id-0"');
    expect(a.svg).toContain('clip-path="url(#det-line-id-0)"');

    const icicleOpts = { label: 'Deterministic Icicle', data: MINI_HIERARCHY, layout: 'icicle' as const };
    const i1 = renderToString(treeDriver, icicleOpts, { idPrefix: 'det-ic' });
    const i2 = renderToString(treeDriver, icicleOpts, { idPrefix: 'det-ic' });
    expect(i1.html).toBe(i2.html);
    expect(i1.svg).toBe(i2.svg);
    expect(i1.svg).toContain('det-ic-id-0');
  });

  it('supports classList, insertBefore reparenting, replaceChildren, getBoundingClientRect, getBBox, void tags', () => {
    const doc = new VirtualDocument({ locale: 'fr', dpr: 2 });
    expect(doc.documentElement.lang).toBe('fr');
    expect(doc.defaultView.devicePixelRatio).toBe(2);

    const div = doc.createElement('div');
    div.classList.add('a', 'b');
    expect(div.className).toBe('a b');
    expect(div.classList.contains('b')).toBe(true);
    div.classList.toggle('b');
    expect(div.classList.contains('b')).toBe(false);
    div.classList.toggle('c', true);
    div.classList.remove('a');
    expect(div.className).toBe('c');

    const c1 = doc.createElement('span');
    const c2 = doc.createElement('em');
    div.append(c1, c2);
    // Moving existing child c2 before c1 must not duplicate it.
    div.insertBefore(c2, c1);
    expect(div.children).toEqual([c2, c1]);
    expect(div.firstElementChild).toBe(c2);
    expect(div.lastElementChild).toBe(c1);

    const br = doc.createElement('br');
    div.replaceChildren(br);
    expect(div.toHTML()).toBe('<div class="c"><br></div>');

    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '400');
    svg.setAttribute('height', '200');
    expect(svg.getBoundingClientRect()).toEqual({
      left: 0, top: 0, x: 0, y: 0, width: 400, height: 200, right: 400, bottom: 200,
    });
    const text = doc.createElementNS('http://www.w3.org/2000/svg', 'text');
    text.textContent = 'Hello';
    expect(text.getBBox()).toEqual({ x: 0, y: 0, width: 35, height: 12 });
  });
});

// Minimal interactive mock DOM for testing zero-flash client hydrate() in Node.
class MockNode {
  localName: string;
  tagName: string;
  namespaceURI: string | null;
  ownerDocument: MockDoc;
  parentNode: MockNode | null = null;
  children: MockNode[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, Set<(e: unknown) => void>>();
  style: Record<string, unknown> = { setProperty() {}, removeProperty() { return ''; } };
  clientWidth = 640;
  clientHeight = 360;
  isConnected = true;
  textContent = '';

  constructor(doc: MockDoc, tag: string, ns: string | null) {
    this.ownerDocument = doc;
    this.namespaceURI = ns;
    this.localName = ns ? tag : tag.toLowerCase();
    this.tagName = ns ? tag : tag.toUpperCase();
  }
  get parentElement(): MockNode | null { return this.parentNode; }
  get firstChild(): MockNode | null { return this.children[0] ?? null; }
  get firstElementChild(): MockNode | null { return this.children[0] ?? null; }
  get lastElementChild(): MockNode | null { return this.children[this.children.length - 1] ?? null; }
  get id(): string { return this.attrs.get('id') ?? ''; }
  set id(v: string) { this.attrs.set('id', v); }
  get className(): string { return this.attrs.get('class') ?? ''; }
  set className(v: string) { this.attrs.set('class', v); }
  setAttribute(k: string, v: string): void { this.attrs.set(k, String(v)); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  appendChild(c: MockNode): MockNode {
    if (c.parentNode) c.remove();
    c.parentNode = this;
    this.children.push(c);
    return c;
  }
  append(...nodes: MockNode[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  insertBefore(c: MockNode, ref: MockNode | null): MockNode {
    if (c === ref) return c;
    if (c.parentNode) c.remove();
    const idx = ref ? this.children.indexOf(ref) : -1;
    if (idx >= 0) this.children.splice(idx, 0, c);
    else this.children.push(c);
    c.parentNode = this;
    return c;
  }
  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    const idx = p.children.indexOf(this);
    if (idx >= 0) p.children.splice(idx, 1);
    this.parentNode = null;
    // Simulate browser dropping focus to body when focused subtree is removed.
    if (this.ownerDocument.activeElement && this.contains(this.ownerDocument.activeElement)) {
      this.ownerDocument.activeElement = this.ownerDocument.body;
    }
  }
  contains(target: MockNode | null): boolean {
    let cur = target;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  focus(): void {
    this.ownerDocument.activeElement = this;
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) this.listeners.set(type, (set = new Set()));
    set.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
}

class MockDoc {
  documentElement: MockNode;
  body: MockNode;
  activeElement: MockNode | null;
  defaultView: Record<string, unknown>;
  private rafQueue: (() => void)[] = [];

  constructor() {
    this.documentElement = new MockNode(this, 'html', null);
    this.documentElement.setAttribute('lang', 'en');
    this.body = new MockNode(this, 'body', null);
    this.documentElement.append(this.body);
    this.activeElement = this.body;
    this.defaultView = {
      devicePixelRatio: 1,
      requestAnimationFrame: (cb: () => void) => {
        this.rafQueue.push(cb);
        return this.rafQueue.length;
      },
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
    };
  }
  createElement(tag: string): MockNode { return new MockNode(this, tag, null); }
  createElementNS(ns: string, tag: string): MockNode { return new MockNode(this, tag, ns); }
  flushFrame(): void {
    const q = this.rafQueue.splice(0);
    for (const cb of q) cb();
  }
}

describe('@axylo/ssr/client hydrate()', () => {
  it('keeps SSR figure until first paint, removes [data-axylo-ssr] atomically, and restores focus to live SVG', async () => {
    const doc = new MockDoc();
    const host = doc.createElement('div');
    doc.body.append(host);

    const ssrFigure = doc.createElement('figure');
    ssrFigure.setAttribute('data-axylo-ssr', '1');
    const ssrSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ssrSvg.setAttribute('tabindex', '0');
    ssrFigure.append(ssrSvg);
    host.append(ssrFigure);

    // User focused the SSR chart before client JS ran.
    ssrSvg.focus();
    expect(doc.activeElement).toBe(ssrSvg);

    const chart = hydrate(host as unknown as HTMLElement, lineDriver, {
      options: { data: { x: [1, 2, 3], series: [{ name: 'A', values: [4, 7, 5] }] } },
      size: { width: 640, height: 360 },
    });

    // Before first paint: SSR figure is STILL present (zero flash of blank content!).
    expect(host.children).toContain(ssrFigure);
    expect(host.children.length).toBe(1);

    // Trigger first animation frame.
    doc.flushFrame();
    await chart.ready;

    // SSR figure atomically removed, live figure appended, focus preserved on live <svg>.
    expect(host.children.length).toBe(1);
    const liveFigure = host.children[0]!;
    expect(liveFigure).not.toBe(ssrFigure);
    expect(liveFigure.getAttribute('data-axylo-ssr')).toBeNull();
    const liveStage = liveFigure.children.find((c) => c.className === 'axylo-stage')!;
    const liveSvg = liveStage.firstElementChild!;
    expect(doc.activeElement).toBe(liveSvg);

    chart.destroy();
  });

  it('does not steal focus if user moved focus to another element before hydration paint', async () => {
    const doc = new MockDoc();
    const host = doc.createElement('div');
    const button = doc.createElement('button');
    doc.body.append(host, button);

    const ssrFigure = doc.createElement('figure');
    ssrFigure.setAttribute('data-axylo-ssr', '1');
    const ssrSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ssrFigure.append(ssrSvg);
    host.append(ssrFigure);

    ssrSvg.focus();
    const chart = hydrate(host as unknown as HTMLElement, lineDriver, {
      options: { data: { x: [1, 2, 3], series: [{ name: 'A', values: [4, 7, 5] }] } },
      size: { width: 640, height: 360 },
    });

    // User tabs away to an unrelated button before paint.
    button.focus();
    doc.flushFrame();
    await chart.ready;

    expect(doc.activeElement).toBe(button);
    chart.destroy();
  });

  it('handles destroy() before ready cleanly without stealing focus or unhandled rejections', async () => {
    const doc = new MockDoc();
    const host = doc.createElement('div');
    doc.body.append(host);

    const ssrFigure = doc.createElement('figure');
    ssrFigure.setAttribute('data-axylo-ssr', '1');
    const ssrSvg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ssrFigure.append(ssrSvg);
    host.append(ssrFigure);

    ssrSvg.focus();
    const chart = hydrate(host as unknown as HTMLElement, lineDriver, {
      options: { data: { x: [1, 2, 3], series: [{ name: 'A', values: [4, 7, 5] }] } },
      size: { width: 640, height: 360 },
    });
    chart.destroy();
    await expect(chart.ready).rejects.toThrow(/destroyed before ready/);
    expect(ssrFigure.listeners.get('focusin')?.size ?? 0).toBe(0);
  });
});

describe('@axylo/ssr bundle hygiene & gzip-9 budgets', () => {
  const pkgRoot = path.resolve(import.meta.dirname, '..');

  it('bare imports of @axylo/ssr and @axylo/ssr/client tree-shake to 0 B', async () => {
    for (const entry of ['src/index.ts', 'src/client.ts']) {
      const res = await build({
        stdin: {
          contents: `import '${path.join(pkgRoot, entry)}';`,
          resolveDir: pkgRoot,
        },
        bundle: true,
        minify: true,
        format: 'esm',
        external: ['axylo', 'axylo/*'],
        write: false,
        logLevel: 'silent',
        define: { __DEV__: 'false' },
      });
      expect(res.outputFiles[0]!.contents.length).toBe(0);
    }
  });

  it('standalone @axylo/ssr stays <= 3.5 KiB gz9 and @axylo/ssr/client stays <= 0.8 KiB gz9', async () => {
    const serverRes = await build({
      stdin: {
        contents: `export * from '${path.join(pkgRoot, 'src/index.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      external: ['axylo', 'axylo/*'],
      write: false,
      define: { __DEV__: 'false' },
    });
    const serverMin = serverRes.outputFiles[0]!.contents;
    const serverGz = zlib.gzipSync(serverMin, { level: 9 }).length;

    const clientRes = await build({
      stdin: {
        contents: `export * from '${path.join(pkgRoot, 'src/client.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      external: ['axylo', 'axylo/*'],
      write: false,
      define: { __DEV__: 'false' },
    });
    const clientMin = clientRes.outputFiles[0]!.contents;
    const clientGz = zlib.gzipSync(clientMin, { level: 9 }).length;

    console.log(
      `@axylo/ssr: ${serverMin.length} B min, ${serverGz} B gz9 (budget ${3.5 * 1024} B); ` +
        `@axylo/ssr/client: ${clientMin.length} B min, ${clientGz} B gz9 (budget ${0.8 * 1024} B)`,
    );

    expect(serverGz).toBeLessThanOrEqual(3.5 * 1024);
    expect(clientGz).toBeLessThanOrEqual(0.8 * 1024);
  });
});
