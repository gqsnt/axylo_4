/**
 * vNext tree-shaking and size, measured the way a consumer's bundler builds the packed package: esbuild,
 * minified, production condition, from the fixture that installed the tarball (never from the source tree).
 *
 * - A bare import (`import 'axylo/…'`) of every JavaScript export, with the package's `sideEffects` hint
 *   ignored, must bundle to exactly 0 bytes: no entry does work at import time, which is what lets one
 *   prebundled file per entry be shaken at all.
 * - Everything an entry exports (`export * from …`), gzip level 9, stays under the phase M3 caps. Caps are the
 *   plan's fixed numbers, not observed sizes, so a regression fails instead of moving the line.
 */
import { describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fixture, fixtureGuard, installed, out } from './paths';

const KiB = 1024;
/** gzip-9 caps per entry, in bytes. */
const CAPS: Record<string, number> = {
  'axylo/charts/line': 13.8125 * KiB,
  'axylo/charts/donut': 11.5 * KiB,
  'axylo/charts/pie': 11.5 * KiB,
  'axylo/charts/treemap': 16 * KiB,
  'axylo/charts/sunburst': 16 * KiB,
  // The 20 KiB cartesian cap is the chart entry; the axylo/cartesian family entry also re-exports
  // line/area/bar/histogram/scatter and is held only by the everything cap.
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
  'axylo/stats': 3.5 * KiB,
  'axylo/sync': 3.5 * KiB,
  'axylo/export': 3.5 * KiB,
};

/** Every JavaScript export of the vNext manifest (the stylesheets are checked by bundlers.test.ts). */
const ENTRIES = [
  'axylo', 'axylo/shell', 'axylo/cartesian', 'axylo/finance', 'axylo/spatial', 'axylo/hierarchy',
  'axylo/stats', 'axylo/sync', 'axylo/export', 'axylo/polar', 'axylo/funnel', 'axylo/flow', 'axylo/network', 'axylo/parallel',
  ...['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel'].map(c => `axylo/charts/${c}`),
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
  for (const [entry, cap] of Object.entries(CAPS)) {
    it(`${entry}: at most ${cap / KiB} KiB`, async () => {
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

  it('saves at least 1,024 B of JavaScript and linked CSS with line, interactive and legend', async () => {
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
    expect(savings).toBeGreaterThanOrEqual(1024);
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
