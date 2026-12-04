/**
 * The vNext subpaths, as packed (phase M3). Node only: bundles are built with esbuild from the npm fixture that
 * installed the tarball, so every import resolves to the packed files through the fixture guard.
 *
 * - package.json: every vNext export (root, shell, the families, stats/sync/export, the 13 charts and the
 *   features) names a types, development and default file, and each was packed; the legacy `./static` and
 *   `./stream` entries are retired; the two stylesheets are plain file exports.
 * - A bare import under either condition reads the file the condition names and bundles to 0 raw bytes.
 * - What each capped entry exports, gzip-9, stays under the plan's caps (shared with tree-shaking.test.ts in
 *   spirit, repeated here so a subpath regression names the subpath).
 */
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fixture, fixtureGuard, installed, out, packedJson } from './paths';

const cwd = fixture('npm');
const KiB = 1024;

const CHARTS = ['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel'];
const FEATURES = ['tooltip', 'interactive', 'external-css', 'zoom', 'stream', 'time', 'rows', 'styles'];
/** Export key -> its source base under dist/<flavour>/ and dist/ (declarations). */
const SUBPATHS: Record<string, { js: string; types: string }> = {
  '.': { js: 'index', types: 'index' },
  './shell': { js: 'shell', types: 'shell/index' },
  ...Object.fromEntries(['cartesian', 'finance', 'spatial', 'hierarchy', 'stats', 'sync', 'export', 'polar', 'funnel', 'flow', 'network', 'parallel'].map(n => [`./${n}`, { js: n, types: n }])),
  ...Object.fromEntries(CHARTS.map(c => [`./charts/${c}`, { js: `charts/${c}`, types: `charts/${c}` }])),
  ...Object.fromEntries(FEATURES.map(f => [`./features/${f}`, { js: `features/${f}`, types: `features/${f}` }])),
};
const specifierOf = (key: string) => (key === '.' ? 'axylo' : `axylo/${key.slice(2)}`);

const CAPS: Record<string, number> = {
  'axylo/charts/line': 13.8125 * KiB,
  'axylo/charts/donut': 11.5 * KiB,
  'axylo/charts/pie': 11.5 * KiB,
  'axylo/charts/treemap': 16 * KiB,
  'axylo/charts/sunburst': 16 * KiB,
  'axylo/charts/cartesian': 20 * KiB,
  'axylo/charts/candlestick': 15 * KiB,
  'axylo/charts/heatmap': 15 * KiB,
  'axylo/charts/waterfall': 14 * KiB,
  'axylo/charts/lollipop': 14 * KiB,
  'axylo/charts/dumbbell': 14 * KiB,
  'axylo/charts/slope': 14 * KiB,
  'axylo/charts/calendar': 14 * KiB,
  'axylo/charts/bubble': 15 * KiB,
  'axylo/charts/radar': 14 * KiB,
  'axylo/charts/polar-bar': 14 * KiB,
  'axylo/charts/gauge': 14 * KiB,
  'axylo/charts/bullet': 14 * KiB,
  'axylo/charts/funnel': 14 * KiB,
  'axylo/polar': 15.125 * KiB,
  'axylo/funnel': 14 * KiB,
  'axylo/charts/sankey': 16 * KiB,
  'axylo/charts/chord': 16 * KiB,
  'axylo/flow': 16 * KiB,
  'axylo/charts/tree': 18 * KiB,
  'axylo/charts/graph': 18 * KiB,
  'axylo/network': 19 * KiB,
  'axylo/charts/parallel': 16 * KiB,
  'axylo/parallel': 16 * KiB,
  axylo: 102.25 * KiB,
  'axylo/features/tooltip': 5.6875 * KiB,
  'axylo/features/interactive': 6.4375 * KiB,
  'axylo/features/chrome': 5.625 * KiB,
  'axylo/stats': 3.5 * KiB,
  'axylo/sync': 3.5 * KiB,
  'axylo/export': 3.5 * KiB,
};

const consumerBuild = (contents: string, extra: Parameters<typeof build>[0] = {}) => build({
  stdin: { contents, resolveDir: cwd, loader: 'ts' }, absWorkingDir: cwd, bundle: true, minify: true, format: 'esm', target: 'es2022',
  write: false, conditions: ['production'], logLevel: 'silent', outdir: path.join(out, 'subpaths'), plugins: [fixtureGuard([cwd])], ...extra,
});

describe('package.json', () => {
  it('exports every vNext subpath with types, development and default files that were packed', () => {
    const json = packedJson('axylo');
    for (const [key, { js, types }] of Object.entries(SUBPATHS)) {
      expect(json.exports?.[key], key).toEqual({ types: `./dist/${types}.d.ts`, development: `./dist/dev/${js}.js`, default: `./dist/prod/${js}.js` });
      for (const file of [`dev/${js}.js`, `prod/${js}.js`, `${types}.d.ts`]) expect(fs.existsSync(installed('axylo', 'dist', file)), file).toBe(true);
    }
    expect(json.exports?.['./style.css']).toBe('./dist/style.css');
    expect(json.exports?.['./axylo.css']).toBe('./dist/axylo.css');
    for (const css of ['style.css', 'axylo.css']) expect(fs.existsSync(installed('axylo', 'dist', css)), css).toBe(true);
    expect(json.exports?.['./static']).toBeUndefined();
    expect(json.exports?.['./stream']).toBeUndefined();
  });
});

describe('import for effect, with side-effect hints ignored', () => {
  for (const [key, { js }] of Object.entries(SUBPATHS)) {
    const specifier = specifierOf(key);
    for (const [condition, flavour] of [['production', 'prod'], ['development', 'dev']] as const) {
      it(`"import '${specifier}'" under ${condition} reads dist/${flavour}/${js}.js and bundles to 0 raw bytes`, async () => {
        const r = await consumerBuild(`import '${specifier}';`, { conditions: [condition], ignoreAnnotations: true, metafile: true });
        const inputs = Object.keys(r.metafile?.inputs ?? {}).filter(p => p !== '<stdin>').map(p => fs.realpathSync(path.resolve(cwd, p)));
        expect(inputs).toContain(fs.realpathSync(installed('axylo', 'dist', flavour, `${js}.js`)));
        expect(r.outputFiles?.[0]?.text.length ?? 0).toBe(0);
      });
    }
  }
});

describe('packed sizes stay under their gzip-9 caps', () => {
  for (const [specifier, cap] of Object.entries(CAPS)) {
    it(`${specifier}: everything it exports is at most ${cap} B gzip-9`, async () => {
      const r = await consumerBuild(`export * from '${specifier}';`);
      const text = r.outputFiles?.[0]?.text ?? '';
      expect(text.length).toBeGreaterThan(0);
      const gz = gzipSync(Buffer.from(text), { level: 9 }).length;
      console.info(`${specifier}: ${gz} B gzip-9`);
      expect(gz).toBeLessThanOrEqual(cap);
    });
  }

  it('the interactive line from axylo is at most 21504 B gzip-9', async () => {
    const r = await consumerBuild("export { line } from 'axylo';");
    const bytes = r.outputFiles![0]!.contents;
    expect(bytes.length).toBeGreaterThan(0);
    expect(gzipSync(bytes, { level: 9 }).length).toBeLessThanOrEqual(21.0 * KiB);
  });
});
