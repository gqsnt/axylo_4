/**
 * The vNext subpaths, as packed (phase M3). Node only: bundles are built with esbuild from the npm fixture that
 * installed the tarball, so every import resolves to the packed files through the fixture guard.
 *
 * - package.json: every vNext export (root, shell, the families, stats/sync/export, the charts and the
 *   features) names a types, development and default file, and each was packed; the legacy `./static` and
 *   `./stream` entries are retired; the two stylesheets are plain file exports.
 * - A bare import under either condition reads the file the condition names and bundles to 0 raw bytes.
 * - What each measured entry exports, gzip-9, stays under the registry cap for that subpath.
 */
import sizeCaps from '../../scripts/size-caps.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fixture, fixtureGuard, installed, out, packedJson } from './paths';

const cwd = fixture('npm');
const { gzip9Bytes } = sizeCaps;

const CHARTS = ['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel', 'boxplot', 'violin', 'ridgeline', 'horizon'];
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
  const packedAxyloJs = Object.entries(gzip9Bytes).filter(([specifier]) =>
    specifier === 'axylo' || (specifier.startsWith('axylo/') && !specifier.endsWith('.css')),
  );
  for (const [specifier, cap] of packedAxyloJs) {
    it(`${specifier}: everything it exports is at most ${cap} B gzip-9`, async () => {
      const r = await consumerBuild(`export * from '${specifier}';`);
      const text = r.outputFiles?.[0]?.text ?? '';
      expect(text.length).toBeGreaterThan(0);
      const gz = gzipSync(Buffer.from(text), { level: 9 }).length;
      console.info(`${specifier}: ${gz} B gzip-9`);
      expect(gz).toBeLessThanOrEqual(cap);
    });
  }

  it(`the interactive line from axylo is at most ${gzip9Bytes['root:line']} B gzip-9`, async () => {
    const r = await consumerBuild("export { line } from 'axylo';");
    const bytes = r.outputFiles![0]!.contents;
    expect(bytes.length).toBeGreaterThan(0);
    expect(gzipSync(bytes, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes['root:line']);
  });
});


describe('packed stylesheet budget', () => {
  it('ships the same combined CSS under both capped filenames', () => {
    const combined = fs.readFileSync(installed('axylo', 'dist', 'axylo.css'));
    const alias = fs.readFileSync(installed('axylo', 'dist', 'style.css'));
    expect(alias.equals(combined)).toBe(true);
    expect(gzipSync(combined, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes['axylo/axylo.css']);
  });
});
