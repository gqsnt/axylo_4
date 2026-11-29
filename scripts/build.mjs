// Builds packages/axylo/dist: ESM (production and development flavours), script-tag files, CSS and type declarations.
//
// Importing this file builds nothing: it exports what another build of the library from source needs to
// reproduce these files (bench/build.mjs): `stylesheets()` and `stylesheetPlugin(text)`, and the `define`
// objects. Run directly (`node scripts/build.mjs`, `npm run build`), it builds.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const pkg = path.join(root, 'packages/axylo');

/** Runs a source module through esbuild and imports it, for the values the build needs from the library. */
async function evaluate(entry) {
  const r = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'));
}

/**
 * The stylesheet's source of truth is src/theme/css.ts, a string in the library (it is also applied at run time
 * without a <style> element). The production files get it minified (src/theme/minify.ts: comments and layout
 * whitespace only) as a literal, so they do no work at import time, and dist/axylo.css is that same text. The
 * development files keep css.ts as written, so they stay what a plain build of the source gives.
 */
export async function stylesheets() {
  const { AXYLO_CSS: readable } = await evaluate(path.join(pkg, 'src/theme/css.ts'));
  const { minifyCss } = await evaluate(path.join(pkg, 'src/theme/minify.ts'));
  return { readable, minified: minifyCss(readable) };
}

/** Replaces src/theme/css.ts with the given stylesheet text as a literal. */
export function stylesheetPlugin(text) {
  const module = path.join(pkg, 'src/theme/css.ts');
  return {
    name: 'axylo-stylesheet',
    setup(b) {
      b.onLoad({ filter: /[\\/]theme[\\/]css\.ts$/ }, args => path.resolve(args.path) === module
        ? { contents: `export const AXYLO_CSS = ${JSON.stringify(text)};`, loader: 'js' } : undefined);
    },
  };
}

/**
 * Build-time constants. __BENCH__ carries the benchmark instrumentation (src/core/instrument.ts): false in every
 * shipped file (the development files have it through __DEV__); a benchmark build sets it true.
 */
export const PRODUCTION = { __DEV__: 'false', __BENCH__: 'false' };
export const DEVELOPMENT = { __DEV__: 'true', __BENCH__: 'false' };

/** Strips AX190-AX192 remediation prose from tree.ts in the vNext production build only, keeping all metadata. */
export function vnextTreeProdPlugin() {
  const module = path.join(pkg, 'src/hierarchy/tree.ts');
  const pattern = /const at = rows\?\.length[\s\S]*?const message = details\.detail \?\? \([\s\S]*?\);/;
  const overflowDetailPattern = /detail:\s*`The hierarchy has \$\{overflow\}[^`]*`,/;
  return {
    name: 'axylo-vnext-tree-prod',
    setup(b) {
      b.onLoad({ filter: /[\\/]hierarchy[\\/]tree\.ts$/ }, args => {
        if (path.resolve(args.path) !== module) return undefined;
        const src = fs.readFileSync(args.path, 'utf8');
        if (!pattern.test(src)) throw new Error('vnextTreeProdPlugin: createHierarchyDiagnostic message block not found');
        if (!overflowDetailPattern.test(src)) throw new Error('vnextTreeProdPlugin: AX190 overflow detail template not found');
        return {
          contents: src.replace(pattern, "const message = '';").replace(overflowDetailPattern, ''),
          loader: 'ts',
        };
      });
    },
  };
}

/** The top-level entries (`axylo`, `axylo/cartesian`, ...): pure re-exports of, or helpers beside, the leaves. */
export const TOP_ENTRIES = Object.fromEntries(['index', 'cartesian', 'finance', 'spatial', 'hierarchy', 'stats', 'sync', 'export', 'polar', 'funnel', 'flow', 'network', 'parallel']
  .map(n => [n, `packages/axylo/src/${n}.ts`]));

/** Every ESM entry, built as one shared chunk graph per flavour so the subpaths share code instead of copying it. */
export const VNEXT_ENTRIES = { ...TOP_ENTRIES, shell: 'packages/axylo/src/shell/index.ts', 'features/styles': 'packages/axylo/src/features/styles.ts',
  ...Object.fromEntries(['charts/line', 'charts/treemap', 'charts/sunburst', 'charts/area', 'charts/bar', 'charts/histogram', 'charts/scatter', 'charts/donut', 'charts/pie', 'charts/cartesian', 'charts/candlestick', 'charts/heatmap', 'charts/bubble', 'charts/waterfall', 'charts/lollipop', 'charts/dumbbell', 'charts/slope', 'charts/calendar', 'charts/radar', 'charts/polar-bar', 'charts/gauge', 'charts/bullet', 'charts/funnel', 'charts/sankey', 'charts/chord', 'charts/tree', 'charts/graph', 'charts/parallel', 'charts/compact', 'features/regular-x', 'features/tooltip', 'features/crosshair', 'features/interactive', 'features/zoom', 'features/brush', 'features/chrome', 'features/stream', 'features/time', 'features/rows'].map(n => [n, `packages/axylo/src/${n}.ts`])) };

const SATELLITES = [
  {
    dir: 'packages/geo',
    entries: Object.fromEntries(['index', 'topology', 'projections', 'choropleth', 'bubble', 'flow']
      .map(n => [n, `packages/geo/src/${n}.ts`])),
  },
  {
    dir: 'packages/ssr',
    entries: Object.fromEntries(['index', 'client'].map(n => [n, `packages/ssr/src/${n}.ts`])),
  },
  {
    dir: 'packages/web-components',
    entries: { index: 'packages/web-components/src/index.ts' },
  },
];

async function main() {
  const dist = path.join(pkg, 'dist');
  fs.rmSync(dist, { recursive: true, force: true });
  const { readable, minified } = await stylesheets();
  const common = { bundle: true, target: 'es2022', legalComments: 'none', logLevel: 'warning', absWorkingDir: root };
  const script = { ...common, entryPoints: [path.join(pkg, 'src/index.ts')], format: 'iife', globalName: 'Axylo' };
  await Promise.all([
    // Script-tag files: the root entry as one global, for pages without a bundler.
    build({ ...script, define: DEVELOPMENT, plugins: [stylesheetPlugin(readable)], outfile: path.join(dist, 'axylo.iife.js') }),
    build({ ...script, define: PRODUCTION, plugins: [stylesheetPlugin(minified), vnextTreeProdPlugin()], minify: true, outfile: path.join(dist, 'axylo.iife.min.js') }),
    ...[
      { outdir: path.join(dist, 'prod'), minify: true, define: PRODUCTION, plugins: [stylesheetPlugin(minified), vnextTreeProdPlugin()] },
      { outdir: path.join(dist, 'dev'), define: DEVELOPMENT, plugins: [stylesheetPlugin(readable)] },
    ].map(flavour => build({
      ...common, entryPoints: VNEXT_ENTRIES, splitting: true, format: 'esm', chunkNames: 'chunks/[name]-[hash]', ...flavour,
    })),
  ]);
  // For pages that prefer to load the stylesheet themselves, for example under a strict Content Security Policy;
  // both names carry the same text.
  fs.writeFileSync(path.join(dist, 'axylo.css'), minified);
  fs.writeFileSync(path.join(dist, 'style.css'), minified);
  execFileSync('npx', ['tsc', '-p', path.join(pkg, 'tsconfig.build.json')], { stdio: 'inherit', cwd: root });
  // Internal chart/feature helpers not re-exported by any public declaration do not ship in the tarball.
  for (const internalDts of ['charts/band-path.d.ts', 'charts/line-bridge.d.ts', 'features/committed.d.ts']) {
    fs.rmSync(path.join(dist, internalDts), { force: true });
  }
  // Build satellite workspace packages (@axylo/geo, @axylo/ssr, @axylo/web-components) with axylo externalized.
  for (const sat of SATELLITES) {
    const satPkg = path.join(root, sat.dir);
    if (!fs.existsSync(satPkg)) continue;
    const satDist = path.join(satPkg, 'dist');
    fs.rmSync(satDist, { recursive: true, force: true });
    await Promise.all([
      { outdir: path.join(satDist, 'prod'), minify: true, define: PRODUCTION },
      { outdir: path.join(satDist, 'dev'), define: DEVELOPMENT },
    ].map(flavour => build({
      ...common, entryPoints: sat.entries, external: ['axylo', 'axylo/*'], splitting: true, format: 'esm', chunkNames: 'chunks/[name]-[hash]', ...flavour,
    })));
    execFileSync('npx', ['tsc', '-p', path.join(satPkg, 'tsconfig.build.json')], { stdio: 'inherit', cwd: root });
  }
  console.log('built', fs.readdirSync(dist).filter(f => !fs.statSync(path.join(dist, f)).isDirectory()).join(', '));
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) await main();
