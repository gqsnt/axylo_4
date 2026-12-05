/**
 * vNext tree-shaking and size, measured the way a consumer's bundler builds the packed package: esbuild,
 * minified, production condition, from the fixture that installed the tarball (never from the source tree).
 *
 * - A bare import (`import 'axylo/…'`) of every JavaScript export, with the package's `sideEffects` hint
 *   ignored, must bundle to exactly 0 bytes: no entry does work at import time, which is what lets one
 *   prebundled file per entry be shaken at all.
 * - Everything a measured entry exports (`export * from …`), gzip level 9, stays under the registry cap.
 */
import sizeCaps from '../../scripts/size-caps.json' with { type: 'json' };
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fixture, fixtureGuard, installed, out } from './paths';

const { gzip9Bytes, testGzip9Bytes } = sizeCaps;

/** Every JavaScript export of the vNext manifest (the stylesheets are checked by bundlers.test.ts). */
const ENTRIES = [
  'axylo', 'axylo/shell', 'axylo/cartesian', 'axylo/finance', 'axylo/spatial', 'axylo/hierarchy',
  'axylo/stats', 'axylo/sync', 'axylo/export', 'axylo/polar', 'axylo/funnel', 'axylo/flow', 'axylo/network', 'axylo/parallel',
  ...['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel', 'boxplot', 'violin', 'ridgeline', 'horizon'].map(c => `axylo/charts/${c}`),
  ...['tooltip', 'external-css', 'zoom', 'stream', 'time', 'rows', 'styles'].map(f => `axylo/features/${f}`),
];

async function bundle(contents: string, ignoreAnnotations = false): Promise<string> {
  const cwd = fixture('npm');
  const r = await build({
    stdin: { contents, resolveDir: cwd, loader: 'ts' }, absWorkingDir: cwd, bundle: true, minify: true, format: 'esm',
    target: 'es2022', write: false, conditions: ['production'], ignoreAnnotations, logLevel: 'silent',
    outdir: path.join(out, 'tree-shaking'), plugins: [fixtureGuard([cwd])],
  });
  return r.outputFiles[0]!.text;
}

describe('a bare import of a packed entry', () => {
  for (const entry of ENTRIES) {
    it(`${entry}: bundles to 0 B with side-effect hints ignored`, async () => {
      expect(await bundle(`import ${JSON.stringify(entry)};`, true)).toBe('');
    });
  }
});

describe('everything an entry exports, gzip-9', () => {
  const packedCaps = Object.entries(gzip9Bytes).filter(([entry]) => ENTRIES.includes(entry));
  for (const [entry, cap] of packedCaps) {
    it(`${entry}: at most ${cap} B gzip-9`, async () => {
      const text = await bundle(`export * from ${JSON.stringify(entry)};`);
      expect(text.length, `${entry} bundled to nothing`).toBeGreaterThan(0);
      const gz = zlib.gzipSync(text, { level: 9 }).length;
      console.info(`${entry}: ${gz} B gzip-9 (cap ${cap} B)`);
      expect(gz).toBeLessThanOrEqual(cap);
    });
  }
});

describe('external CSS from the packed package', () => {
  const gzip = (bytes: string | Buffer) => zlib.gzipSync(bytes, { level: 9 }).length;

  it(`saves at least ${testGzip9Bytes['external-css:min-savings']} B of JavaScript and linked CSS with line, interactive and legend`, async () => {
    const line = "export { line } from 'axylo/charts/line';";
    const [defaults, external] = await Promise.all([
      bundle(line + "export { interactive } from 'axylo/features/interactive'; export { legend } from 'axylo/features/chrome';"),
      bundle(line + "export { interactive, legend } from 'axylo/features/external-css';"),
    ]);
    const css = fs.readFileSync(installed('axylo', 'dist', 'style.css'));
    expect(css.toString()).toContain('.axylo-tooltip');
    expect(css.toString()).toContain('.axylo-legend');
    expect(defaults).toContain('@layer axylo');
    expect(external).not.toContain('@layer axylo');
    expect(external).not.toContain('adoptedStyleSheets');
    const cssBytes = gzip(css);
    const defaultTotal = gzip(defaults) + cssBytes;
    const externalTotal = gzip(external) + cssBytes;
    const savings = defaultTotal - externalTotal;
    console.info(`linked CSS ${cssBytes} B gzip-9, defaults ${defaultTotal} B total, external CSS ${externalTotal} B total, saved ${savings} B`);
    expect(savings).toBeGreaterThanOrEqual(testGzip9Bytes['external-css:min-savings']);
  });

  it('exposes all seven factories without bundling feel CSS or accessing the DOM on import', async () => {
    const text = await bundle("export * from 'axylo/features/external-css';");
    expect(text).not.toContain('@layer axylo');
    expect(text).not.toContain('adoptedStyleSheets');
    const specifier = `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
    const mod: Record<string, unknown> = await import(/* @vite-ignore */ specifier);
    expect(Object.keys(mod)).toEqual([
      'annotations', 'caption', 'interactive', 'legend', 'sync', 'title', 'tooltip',
    ]);
    expect(Object.values(mod).every(value => typeof value === 'function')).toBe(true);
  });
});
