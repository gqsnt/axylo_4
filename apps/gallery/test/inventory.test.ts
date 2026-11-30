// Inventory and source-rule gate for the gallery (plan §3.1). Expected values come from the plan's catalog
// (30 showcases, 76 pages, 33 charts) and from the CSP rules, never from a run of the gallery.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG, CHART_KINDS, FAMILIES, FEATURES } from '../manifest.ts';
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
const built = fs.readdirSync(path.join(here, 'showcases')).filter(d => /^\d\d$/.test(d) && fs.existsSync(path.join(here, 'showcases', d, 'index.ts'))).sort();

describe('manifest', () => {
  it('lists exactly 30 showcases, 01–30 in order, with 76 pages in total', () => {
    expect(CATALOG.map(s => s.id)).toEqual(Array.from({ length: 30 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(CATALOG.reduce((s, e) => s + e.pages, 0)).toBe(76);
  });
  it('knows 33 distinct chart kinds, each in exactly one family', () => {
    expect(new Set(CHART_KINDS).size).toBe(33);
    const families = Object.values(FAMILIES).flat();
    expect(families.length).toBe(33);
    expect(new Set(families)).toEqual(new Set(CHART_KINDS));
  });
  it('only names known charts and features, and covers 33/33 charts', () => {
    for (const s of CATALOG) {
      for (const c of s.charts) expect(CHART_KINDS).toContain(c);
      for (const f of s.features) expect(FEATURES).toContain(f);
      expect(s.pages).toBeGreaterThanOrEqual(1);
    }
    expect(new Set(CATALOG.flatMap(s => s.charts))).toEqual(new Set(CHART_KINDS));
  });
  it('covers every chart in >= 3 showcases other than #30 and every feature in >= 2', () => {
    const others = CATALOG.filter(s => s.id !== '30');
    const short = CHART_KINDS.filter(k => others.filter(s => s.charts.includes(k)).length < 3);
    expect(short).toEqual([]);
    const thin = FEATURES.filter(f => CATALOG.filter(s => s.features.includes(f)).length < 2);
    expect(thin).toEqual([]);
  });
  it('marks 01 as template A and 30 as template B with all 33 charts', () => {
    expect(CATALOG[0]!.template).toBe('A');
    expect(CATALOG[29]!.template).toBe('B');
    expect(new Set(CATALOG[29]!.charts)).toEqual(new Set(CHART_KINDS));
  });
});

describe('built showcases match their catalog rows', () => {
  it('has the two templates', () => { expect(built).toEqual(expect.arrayContaining(['01', '30'])); });
  for (const id of built) {
    it(`showcase ${id}: id, page count, unique page ids, a render function per page`, async () => {
      const mod = (await import(`../showcases/${id}/index.ts`)) as { default: ShowcaseDefinition };
      const def = mod.default;
      const entry = CATALOG.find(s => s.id === id)!;
      expect(def.id).toBe(id);
      expect(def.pages.length).toBe(entry.pages);
      expect(new Set(def.pages.map(p => p.id)).size).toBe(def.pages.length);
      for (const p of def.pages) {
        expect(typeof p.render).toBe('function');
        expect(p.title.length).toBeGreaterThan(0);
        expect(p.summary.length).toBeGreaterThan(0);
      }
    });
  }
  it('showcase 30 has a fixture for every one of the 33 charts', () => {
    const src = read(path.join(here, 'showcases/30/index.ts'));
    const missing = CHART_KINDS.filter(k => !new RegExp(`^\\s+${k}: h =>`, 'm').test(src));
    expect(missing).toEqual([]);
  });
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
