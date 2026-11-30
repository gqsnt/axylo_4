// Inventory and source-rule gate for the gallery. Expected values come from the owner's brief (14 showcases in four
// customization tiers, 25 pages, niche charts only in the reference showcase) and from the CSP rules, never from a
// run of the gallery.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG, CHART_KINDS, FEATURES, TIERS, type ChartKind } from '../manifest.ts';
import type { ShowcaseDefinition } from '../shell/kit.ts';

const here = path.resolve(import.meta.dirname, '..');
const walk = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d => {
  const p = path.join(dir, d.name);
  if (d.isDirectory()) return d.name === 'dist' || d.name === 'node_modules' || d.name === 'test' ? [] : walk(p);
  return /\.(ts|mjs|html|css)$/.test(d.name) ? [p] : [];
});
const sources = walk(here);
const read = (p: string) => fs.readFileSync(p, 'utf8');
const rel = (p: string) => path.relative(here, p);
const built = fs.readdirSync(path.join(here, 'showcases')).filter(d => fs.existsSync(path.join(here, 'showcases', d, 'index.ts'))).sort();

// The owner's brief: 14 showcases, max 50, four customization tiers, everyday pages free of niche charts.
const EVERYDAY: readonly ChartKind[] = ['line', 'area', 'bar', 'donut', 'cartesian', 'waterfall', 'lollipop', 'funnel', 'heatmap', 'slope', 'candlestick', 'histogram', 'gauge', 'scatter'];
const NICHE: readonly ChartKind[] = ['treemap', 'icicle', 'sunburst', 'sankey', 'chord', 'radar', 'polarBar', 'bullet', 'bubble', 'graph', 'parallel', 'tree', 'dendrogram', 'calendar', 'dumbbell', 'pie'];

describe('manifest', () => {
  it('lists exactly 14 showcases, 01–14 in order (and never more than 50)', () => {
    expect(CATALOG.map(s => s.id)).toEqual(Array.from({ length: 14 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(CATALOG.length).toBeLessThanOrEqual(50);
    expect(CATALOG.reduce((s, e) => s + e.pages, 0)).toBe(25);
  });
  it('groups them into the four tiers: 3 default, 3 small tweak, 3 medium, 5 full custom, in tier order', () => {
    expect(TIERS.map(t => t.id)).toEqual(['default', 'tweak', 'medium', 'custom']);
    const count = (t: string) => CATALOG.filter(s => s.tier === t).length;
    expect([count('default'), count('tweak'), count('medium'), count('custom')]).toEqual([3, 3, 3, 5]);
    const order = CATALOG.map(s => TIERS.findIndex(t => t.id === s.tier));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it('folders are <id>-<slug>, unique, and every row has a DX snippet', () => {
    for (const s of CATALOG) {
      expect(s.folder).toMatch(new RegExp(`^${s.id}-[a-z0-9-]+$`));
      expect(s.dx.trim().length).toBeGreaterThan(20);
    }
    expect(new Set(CATALOG.map(s => s.folder)).size).toBe(CATALOG.length);
  });
  it('only names known charts and features', () => {
    expect(new Set(CHART_KINDS).size).toBe(33);
    for (const s of CATALOG) {
      for (const c of s.charts) expect(CHART_KINDS).toContain(c);
      for (const f of s.features) expect(FEATURES).toContain(f);
      expect(s.pages).toBeGreaterThanOrEqual(1);
    }
  });
  it('keeps niche charts out of everyday showcases (01–13) and collects them in the reference (14)', () => {
    const leaks = CATALOG.filter(s => s.id !== '14').flatMap(s => s.charts.filter(c => NICHE.includes(c)).map(c => `${s.id}: ${c}`));
    expect(leaks).toEqual([]);
    for (const s of CATALOG.filter(x => x.id !== '14')) for (const c of s.charts) expect(EVERYDAY.includes(c) || ['choropleth', 'geoBubble', 'geoFlow'].includes(c)).toBe(true);
    expect(CATALOG[13]!.charts).toEqual(expect.arrayContaining(['treemap', 'icicle', 'sunburst', 'sankey', 'chord', 'radar', 'polarBar', 'bullet', 'scatter', 'bubble', 'graph', 'parallel']));
  });
  it('default-tier showcases use no features, formats or tokens (pure two-argument calls)', () => {
    for (const s of CATALOG.filter(x => x.tier === 'default')) {
      const src = read(path.join(here, 'showcases', s.folder, 'index.ts'));
      expect(src, s.folder).not.toMatch(/features\s*:|Format\s*:|format\s*:|tooltip\(|g-palette|g-brand/);
    }
  });
});

describe('built showcases match their catalog rows', () => {
  it('has exactly the 14 catalog folders and nothing else', () => { expect(built).toEqual(CATALOG.map(s => s.folder)); });
  for (const entry of CATALOG) {
    it(`showcase ${entry.folder}: id, page count, unique page ids, a render function per page`, async () => {
      const mod = (await import(`../showcases/${entry.folder}/index.ts`)) as { default: ShowcaseDefinition };
      const def = mod.default;
      expect(def.id).toBe(entry.id);
      expect(def.title).toBe(entry.title);
      expect(def.pages.length).toBe(entry.pages);
      expect(new Set(def.pages.map(p => p.id)).size).toBe(def.pages.length);
      for (const p of def.pages) {
        expect(typeof p.render).toBe('function');
        expect(p.title.length).toBeGreaterThan(0);
        expect(p.summary.length).toBeGreaterThan(0);
      }
    });
    it(`showcase ${entry.folder}: every catalog chart is actually called in the source`, () => {
      const src = read(path.join(here, 'showcases', entry.folder, 'index.ts'));
      const missing = entry.charts.filter(k => !new RegExp(`\\b${k}\\(`).test(src));
      expect(missing).toEqual([]);
    });
  }
});

describe('source rules (strict CSP, determinism, offline)', () => {
  it('scans a non-trivial set of files', () => { expect(sources.length).toBeGreaterThanOrEqual(12); });
  const rules: readonly (readonly [string, RegExp])[] = [
    ['inline style attribute', /\bstyle\s*=\s*["'{]/i],
    ['<style> element', /<style[\s>]/i],
    ['style property write', /\.style\s*(\.|\[|=)|\.setAttribute\(\s*['"]style['"]|\.cssText\b/],
    ['innerHTML / outerHTML / insertAdjacentHTML', /\.(inner|outer)HTML\b|insertAdjacentHTML/],
    ['Math.random', /Math\.random\b/],
    ['Date.now', /Date\.now\b/],
    ['eval / new Function', /\beval\(|new Function\(/],
    ['inline event handler attribute', /<[a-z][^>]*\son[a-z]+\s*=/i],
  ];
  for (const [name, pattern] of rules) {
    it(`has no ${name}`, () => {
      expect(sources.filter(p => pattern.test(read(p))).map(rel)).toEqual([]);
    });
  }
  it('has no external URLs (only localhost and XML namespaces)', () => {
    const external = sources.flatMap(p => [...read(p).matchAll(/https?:\/\/[^\s'"`)]+/g)].map(m => m[0])
      .filter(u => !/^https?:\/\/(localhost|127\.0\.0\.1|\$\{host\})/.test(u) && !/^http:\/\/www\.w3\.org\//.test(u)).map(u => `${rel(p)}: ${u}`));
    expect(external).toEqual([]);
  });
  it('index.html has no inline script and loads only same-origin files', () => {
    const html = read(path.join(here, 'index.html'));
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
      expect(m[1]).toMatch(/\ssrc="\.\//);
      expect(m[2]!.trim()).toBe('');
    }
    expect(html).not.toMatch(/unsafe-inline/);
  });
  it('serve.mjs sends the required CSP without unsafe-inline', () => {
    const src = read(path.join(here, 'serve.mjs'));
    expect(src).toContain("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:");
    expect(src).not.toMatch(/unsafe-(inline|eval)/);
  });
  it('showcases import only public package entries, shell/kit, data and their own folder', () => {
    const bad: string[] = [];
    for (const p of sources.filter(s => s.includes(`${path.sep}showcases${path.sep}`))) {
      for (const m of read(p).matchAll(/from\s+'([^']+)'|import\(\s*'([^']+)'/g)) {
        const spec = m[1] ?? m[2]!;
        const ok = /^(axylo|axylo\/[a-z/-]+|@axylo\/[a-z-]+(\/[a-z-]+)?)$/.test(spec) || spec === '../../shell/kit.ts' || /^\.\.\/\.\.\/data\/[a-z-]+\.ts$/.test(spec) || /^\.\/[\w./-]+$/.test(spec);
        if (!ok) bad.push(`${rel(p)}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
  });
  it('no page reaches into library internals (src/, core/, shell/contracts)', () => {
    const bad = sources.filter(p => /from\s+'[^']*(packages\/|\/src\/|axylo\/core|shell\/contracts)/.test(read(p))).map(rel);
    expect(bad).toEqual([]);
  });
});
