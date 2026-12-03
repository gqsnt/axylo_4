// Inventory and source-rule gate for the gallery. Expected values come from the owner's brief (30 full-bleed real-world
// site recreations in six domain groups plus the 31st, the chart lab, alone in its own group; ids 01–31, each with its own optional style.css) and from the CSP rules, never
// from a run of the gallery.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CATALOG, CHART_KINDS, FEATURES, GROUPS } from '../catalog.ts';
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

// The owner's brief, verbatim folder names.
const FOLDERS = [
  '01-rte-eco2mix', '02-tradingview-terminal', '03-stripe-dashboard', '04-yahoo-finance', '05-coinbase-exchange',
  '06-github-insights', '07-grafana-apm', '08-vercel-analytics', '09-plausible-analytics', '10-sentry-performance',
  '11-owid-article', '12-ft-economist', '13-nyt-upshot', '14-fred-macro', '15-nasa-climate',
  '16-apple-health', '17-meteo-france', '18-spotify-stats', '19-youtube-studio', '20-oura-recovery',
  '21-shopify-store', '22-airbnb-pricing', '23-zillow-housing', '24-linear-insights', '25-mixpanel-retention',
  '26-flightradar-ops', '27-worldbank-trade', '28-f1-telemetry', '29-city-budget-ssr', '30-steamdb-charts',
  '31-chart-lab',
];

describe('catalog', () => {
  it('lists exactly the 31 showcases, 01–31 in order, with the brief\'s folder names', () => {
    expect(CATALOG.map(s => s.id)).toEqual(Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')));
    expect(CATALOG.map(s => s.folder)).toEqual(FOLDERS);
  });
  it('groups the recreations into the six domains, five each, then the chart lab alone, in group order', () => {
    expect(GROUPS.map(g => g.label)).toEqual(['Energy & Finance', 'DevTools & Observability', 'Editorial & Research', 'Consumer & Health', 'Commerce & SaaS', 'Public Data & Telemetry', 'Chart Lab']);
    for (const g of GROUPS) expect(CATALOG.filter(s => s.group === g.id).length, g.id).toBe(g.id === 'lab' ? 1 : 5);
    const order = CATALOG.map(s => GROUPS.findIndex(g => g.id === s.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
  it('every row names its site in its title and has a DX snippet', () => {
    for (const s of CATALOG) {
      expect(s.title.startsWith(`${s.site} — `), s.id).toBe(true);
      expect(s.dx.trim().length).toBeGreaterThan(20);
    }
  });
  // The snippets are copied by readers, so each is self-contained; tests/dist/c7-gallery-snippets.test.ts compiles them.
  it('every DX snippet imports what it calls from axylo and draws only charts its row lists', () => {
    for (const s of CATALOG) {
      const imported = new Set([...s.dx.matchAll(/^import \{ ([^}]+) \} from 'axylo(?:\/[a-z/-]+)?';$/gm)].flatMap(m => m[1]!.split(', ')));
      const drawn = [...s.dx.matchAll(/\b([a-zA-Z]+)\(host,/g)].map(m => m[1]!);
      expect(s.dx, s.id).toMatch(/^const host = /m);
      expect(drawn.length, s.id).toBeGreaterThan(0);
      for (const name of drawn) {
        expect(imported.has(name), `${s.id} imports ${name}`).toBe(true);
        expect(s.charts as readonly string[], `${s.id} lists ${name}`).toContain(name);
      }
    }
  });
  it('only names known charts and features', () => {
    for (const s of CATALOG) {
      expect(s.charts.length).toBeGreaterThan(0);
      for (const c of s.charts) expect(CHART_KINDS).toContain(c);
      for (const f of s.features) expect(FEATURES).toContain(f);
      expect(s.pages).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('chart lab (31)', () => {
  it('names and calls every chart family', () => {
    const lab = CATALOG.find(s => s.id === '31')!;
    expect([...lab.charts].sort()).toEqual([...CHART_KINDS].sort());
    const src = read(path.join(here, 'showcases', lab.folder, 'index.ts'));
    expect(CHART_KINDS.filter(k => !new RegExp(`\\b${k}\\(`).test(src))).toEqual([]);
    expect(src).toMatch(/\btooltip\(/);
    expect(src).toMatch(/\banimate\(/);
  });
});

describe('built showcases match their catalog rows', () => {
  it('has exactly the 31 catalog folders and nothing else', () => { expect(built).toEqual(FOLDERS); });
  for (const entry of CATALOG) {
    it(`showcase ${entry.folder}: id, title, page count, unique page ids, a render function per page`, async () => {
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
    it(`showcase ${entry.folder}: its stylesheet, if any, is a static import of a file in its own folder`, () => {
      const dir = path.join(here, 'showcases', entry.folder);
      const src = read(path.join(dir, 'index.ts'));
      for (const m of src.matchAll(/import\s+'(\.\/[\w./-]+\.css)'/g)) expect(fs.existsSync(path.join(dir, m[1]!)), m[1]).toBe(true);
    });
    // A placeholder (stub: true) is shown as "not built yet" by the shell; the chart-call check applies once it is real.
    it(`showcase ${entry.folder}: every catalog chart is actually called in the source (unless still a stub)`, async () => {
      const mod = (await import(`../showcases/${entry.folder}/index.ts`)) as { default: ShowcaseDefinition };
      if (mod.default.stub) return;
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
    ['CSS @import of a remote sheet', /@import\s+(url\()?['"]?https?:/i],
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
  it('the shell forces no background, font or width on a showcase route', () => {
    const css = read(path.join(here, 'shell/style.css'));
    expect(css).not.toMatch(/(^|\n)\s*body\s*\{[^}]*(background|font)/);
    const bleed = css.match(/\.g-main--bleed[^{]*\{([^}]*)\}/);
    expect(bleed?.[1] ?? '').not.toMatch(/background|font|max-width/);
  });
  it('serve.mjs sends the required CSP without unsafe-inline', () => {
    const src = read(path.join(here, 'serve.mjs'));
    expect(src).toContain("default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:");
    expect(src).not.toMatch(/unsafe-(inline|eval)/);
  });
  it('showcases import only public package entries, shell/kit, data and their own folder', () => {
    const bad: string[] = [];
    for (const p of sources.filter(s => s.includes(`${path.sep}showcases${path.sep}`))) {
      for (const m of read(p).matchAll(/from\s+'([^']+)'|import\(\s*'([^']+)'|import\s+'([^']+)'/g)) {
        const spec = m[1] ?? m[2] ?? m[3]!;
        const ok = /^(axylo|axylo\/[a-z/-]+|@axylo\/[a-z-]+(\/[a-z-]+)?)$/.test(spec) || spec === '../../shell/kit.ts' || /^\.\/[\w-]+\.css$/.test(spec) || /^\.\.\/\.\.\/data\/[a-z-]+\.ts$/.test(spec) || /^\.\/[\w./-]+$/.test(spec);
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
