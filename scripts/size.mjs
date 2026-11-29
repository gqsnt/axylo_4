// What a consumer downloads, minified and gzipped, measured from the packed tarballs (spec DX7, P6; plan M7).
//
//   node scripts/size.mjs           pack packages/*/dist (scripts/pack.mjs --no-build), measure, print, write bench/size-latest.json
//   node scripts/size.mjs --check   the same, and exit 1 when a row exceeds its target: total gzip bytes
//                                   compared as integers against targetKiB * 1024 (158 KiB means 161,792 B)
//   node scripts/size.mjs --no-pack measure the fixtures already in tests/dist/fixtures
//
// Every row is built the way a consumer's bundler would build it: esbuild, from inside a fixture that installed
// the tarball, minified, with the `production` export condition, so only the packed files and their `exports`
// are read. The script-tag row is the two files the documented snippet loads, as shipped.
//
// Stylesheet: the JavaScript carries the stylesheet as a string and applies it at run time, so a bundler page
// downloads it inside its JavaScript and needs no axylo.css; the script-tag snippet also links axylo.css, so
// that row adds the file. "total" is what each page downloads.
//
// Targets (spec DX7; owner decision 2026-11-27, aligned with the post-R2 / Wave 4 2b3868f measurements of
// 132.91 KiB line and 155.28 KiB everything): 158 KiB everything, 135 KiB a page that uses only `line`. The
// growth over the 2026-11-24 targets (128 / 108 KiB) came from the 2026-11-25 R2 speed/memory campaign; deeper
// architectural size cuts are deferred to a later campaign (docs/progress/n10a-hardening-ledger.md).
// CI runs this script without --check until the targets are met: the flag is correct,
// but it is not a gate yet. The rows for each other chart kind alone and for `validate` alone have no target;
// they show what tree-shaking leaves.
//
// The per-module breakdown cannot come from the packed files, which are one pre-bundled file each: it rebuilds
// packages/axylo/src with the release build's production settings, imported from scripts/build.mjs (the
// minified stylesheet, PRODUCTION constants), reads esbuild's metafile, and states how far that rebuild is from
// the packed axylo.js.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { PRODUCTION, VNEXT_ENTRIES, stylesheetPlugin, stylesheets, vnextTreeProdPlugin } from './build.mjs';
import { fixtureGuard, pack } from './pack.mjs';

const root = path.resolve(import.meta.dirname, '..');
const fixtures = path.join(root, 'tests/dist/fixtures');
const LEVEL = 9;
const gzip = bytes => gzipSync(bytes, { level: LEVEL }).length;
const kib = bytes => +(bytes / 1024).toFixed(2);

/**
 * The size targets (spec DX7, updated by the owner on 2026-11-27 after the p2_ext_gap_audit), by row:
 * the one place they are written. The acceptance checker reads them from here, not from a measurement record.
 */
export const SIZE_TARGETS = Object.freeze({
  "line only (export { line } from 'axylo')": 12,
  "line (export * from 'axylo/charts/line')": 12,
  "everything (export * from 'axylo')": 80,
  "stats (export * from 'axylo/stats')": 3.5,
  "radar (export * from 'axylo/charts/radar')": 14,
  "polar-bar (export * from 'axylo/charts/polar-bar')": 14,
  "gauge (export * from 'axylo/charts/gauge')": 14,
  "bullet (export * from 'axylo/charts/bullet')": 14,
  "funnel (export * from 'axylo/charts/funnel')": 14,
  "polar (export * from 'axylo/polar')": 14,
  "funnel (export * from 'axylo/funnel')": 14,
  "sankey (export * from 'axylo/charts/sankey')": 16,
  "chord (export * from 'axylo/charts/chord')": 16,
  "flow (export * from 'axylo/flow')": 16,
  "tree (export * from 'axylo/charts/tree')": 18,
  "graph (export * from 'axylo/charts/graph')": 18,
  "network (export * from 'axylo/network')": 18.5,
  "parallel (export * from 'axylo/charts/parallel')": 16,
  "parallel (export * from 'axylo/parallel')": 16,
  "sync (export * from 'axylo/sync')": 3.5,
  "export (export * from 'axylo/export')": 3.5,
  "compact (export * from 'axylo/charts/compact')": 3.0,
  "features/tooltip (export * from 'axylo/features/tooltip')": 2.0,
  "features/crosshair (export * from 'axylo/features/crosshair')": 2.0,
  "features/zoom (export * from 'axylo/features/zoom')": 2.5,
  "features/brush (export * from 'axylo/features/brush')": 3.0,
  "features/chrome (export * from 'axylo/features/chrome')": 3.5,
  "@axylo/geo (export * from '@axylo/geo')": 14,
  "@axylo/geo/choropleth (export * from '@axylo/geo/choropleth')": 10,
  "@axylo/ssr (export * from '@axylo/ssr')": 3.5,
  "@axylo/ssr/client (export * from '@axylo/ssr/client')": 0.8,
  "@axylo/web-components (export * from '@axylo/web-components')": 2.0,
  // Exactly nothing: a bare import must bundle to zero bytes (the row measures raw bytes, not a gzip frame).
  "bare import (import 'axylo')": 0,
  "bare import (import '@axylo/geo')": 0,
  "bare import (import '@axylo/ssr')": 0,
  "bare import (import '@axylo/web-components')": 0,
});

/** Whether `totalBytes` is over a target given in KiB: integer bytes against targetKiB * 1024, never rounded KiB. */
export const exceeds = (totalBytes, targetKiB) => targetKiB !== null && totalBytes > targetKiB * 1024;

async function main() {
  if (!process.argv.includes('--no-pack')) pack({ build: false, log: () => {} });
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'tests/dist/.packed/manifest.json'), 'utf8'));

  async function consumer({ cwd, contents, external = [], metafile = false }) {
    const r = await build({
      stdin: { contents, resolveDir: cwd, loader: 'ts', sourcefile: 'consumer.ts' }, absWorkingDir: cwd, bundle: true, minify: true,
      format: 'esm', target: 'es2022', conditions: ['production'], external, write: false, metafile, logLevel: 'silent',
      plugins: [fixtureGuard([cwd])],
    });
    const inputs = Object.keys(r.metafile?.inputs ?? {});
    return { bytes: r.outputFiles[0].contents, inputs };
  }

  const npm = path.join(fixtures, 'npm');
  const axyloFile = file => fs.readFileSync(path.join(npm, 'node_modules/axylo/dist', file));
  const css = axyloFile('axylo.css');

  const CHARTS = ['line', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel', 'compact'];
  const FEATURES = ['tooltip', 'crosshair', 'zoom', 'brush', 'chrome', 'stream'];
  const row = (entry, contents, external = []) => ({ entry, targetKiB: SIZE_TARGETS[entry] ?? null, cssFile: false, build: () => consumer({ cwd: npm, contents, external }) });
  const peerExt = ['axylo', 'axylo/*'];
  const cases = [
    row("line only (export { line } from 'axylo')", "export { line } from 'axylo';"),
    row("everything (export * from 'axylo')", "export * from 'axylo';"),
    ...CHARTS.map(name => row(`${name} (export * from 'axylo/charts/${name}')`, `export * from 'axylo/charts/${name}';`)),
    ...FEATURES.map(name => row(`features/${name} (export * from 'axylo/features/${name}')`, `export * from 'axylo/features/${name}';`)),
    row("polar (export * from 'axylo/polar')", "export * from 'axylo/polar';"),
    row("funnel (export * from 'axylo/funnel')", "export * from 'axylo/funnel';"),
    row("flow (export * from 'axylo/flow')", "export * from 'axylo/flow';"),
    row("network (export * from 'axylo/network')", "export * from 'axylo/network';"),
    row("parallel (export * from 'axylo/parallel')", "export * from 'axylo/parallel';"),
    row("shell (export * from 'axylo/shell')", "export * from 'axylo/shell';"),
    row("stats (export * from 'axylo/stats')", "export * from 'axylo/stats';"),
    row("sync (export * from 'axylo/sync')", "export * from 'axylo/sync';"),
    row("export (export * from 'axylo/export')", "export * from 'axylo/export';"),
    row('dashboard (line + treemap + sunburst)', "export { line } from 'axylo/charts/line'; export { treemap } from 'axylo/charts/treemap'; export { sunburst } from 'axylo/charts/sunburst';"),
    row("@axylo/geo (export * from '@axylo/geo')", "export * from '@axylo/geo';", peerExt),
    row("@axylo/geo/choropleth (export * from '@axylo/geo/choropleth')", "export * from '@axylo/geo/choropleth';", peerExt),
    row("@axylo/ssr (export * from '@axylo/ssr')", "export * from '@axylo/ssr';", peerExt),
    row("@axylo/ssr/client (export * from '@axylo/ssr/client')", "export * from '@axylo/ssr/client';", peerExt),
    row("@axylo/web-components (export * from '@axylo/web-components')", "export * from '@axylo/web-components';", peerExt),
    row("bare import (import 'axylo')", "import 'axylo';"),
    row("bare import (import '@axylo/geo')", "import '@axylo/geo';", peerExt),
    row("bare import (import '@axylo/ssr')", "import '@axylo/ssr';", peerExt),
    row("bare import (import '@axylo/web-components')", "import '@axylo/web-components';", peerExt),
    { entry: 'script tag (axylo.iife.min.js + axylo.css)', targetKiB: null, build: async () => ({ bytes: axyloFile('axylo.iife.min.js') }), cssFile: true },
  ];

  const rows = [];
  for (const c of cases) {
    const { bytes } = await c.build();
    // An empty bundle is 0 B on the wire; gzip would still add its 20-byte frame.
    const jsGzip = bytes.length ? gzip(bytes) : 0;
    const cssGzip = c.cssFile ? gzip(css) : 0;
    const total = jsGzip + cssGzip;
    rows.push({
      entry: c.entry, minBytes: bytes.length, jsGzipBytes: jsGzip, cssFileGzipBytes: cssGzip, totalGzipBytes: total,
      totalKiB: kib(total), targetKiB: c.targetKiB, targetBytes: c.targetKiB === null ? null : c.targetKiB * 1024,
      over: exceeds(total, c.targetKiB),
    });
  }

  console.log(`Download size from the packed tarballs (${manifest.packages.axylo.tarball}, packed ${manifest.packedAt}); esbuild minify, gzip level ${LEVEL}`);
  console.table(rows.map(r => ({
    entry: r.entry, 'min B': r.minBytes, 'js gzip B': r.jsGzipBytes, 'css file gzip B': r.cssFileGzipBytes || '—',
    'total KiB': r.totalKiB, 'target KiB': r.targetKiB ?? '—', status: r.targetKiB === null ? 'no target' : r.over ? 'OVER' : 'ok',
  })));
  console.log(`The stylesheet is ${css.length} B, ${gzip(css)} B gzipped as a file; the same text is inside every JavaScript row above.`);

  // Where the bytes of "everything" are: the source rebuilt as scripts/build.mjs builds dist/axylo.js.
  const src = path.join(root, 'packages/axylo/src');
  const { minified } = await stylesheets();
  const rebuilt = await build({
    entryPoints: [path.join(src, 'index.ts')], bundle: true, target: 'es2022', legalComments: 'none', format: 'esm', minify: true,
    define: PRODUCTION, plugins: [stylesheetPlugin(minified), vnextTreeProdPlugin()], write: false, metafile: true, logLevel: 'silent', absWorkingDir: root,
  });
  // The packed root is a split graph, so the comparison is against the consumer bundle of `export * from 'axylo'`.
  const packedProd = rows.find(r => r.entry === "everything (export * from 'axylo')").minBytes;
  // The size check rebuilds that same path from source: the dist/prod split graph (scripts/build.mjs settings), then
  // the consumer bundle over it. Chunk boundaries change minified names, so the one-bundle build above (which gives
  // the per-module attribution) differs by a few bytes even from identical source.
  const splitDir = fs.mkdtempSync(path.join(os.tmpdir(), 'axylo-size-'));
  let splitProd;
  try {
    await build({ bundle: true, target: 'es2022', legalComments: 'none', logLevel: 'silent', absWorkingDir: root, entryPoints: VNEXT_ENTRIES, splitting: true, format: 'esm', chunkNames: 'chunks/[name]-[hash]', outdir: splitDir, minify: true, define: PRODUCTION, plugins: [stylesheetPlugin(minified), vnextTreeProdPlugin()] });
    const c = await build({ stdin: { contents: `export * from ${JSON.stringify(path.join(splitDir, 'index.js'))};`, resolveDir: splitDir, loader: 'ts', sourcefile: 'consumer.ts' }, absWorkingDir: splitDir, bundle: true, minify: true, format: 'esm', target: 'es2022', conditions: ['production'], write: false, logLevel: 'silent' });
    splitProd = c.outputFiles[0].contents.length;
  } finally { fs.rmSync(splitDir, { recursive: true, force: true }); }
  const out = Object.values(rebuilt.metafile.outputs)[0];
  const modules = Object.entries(out.inputs).map(([file, v]) => ({ file: path.relative(src, path.resolve(root, file)), bytes: v.bytesInOutput }))
    .sort((a, b) => b.bytes - a.bytes);
  const sum = modules.reduce((n, m) => n + m.bytes, 0);
  const byDir = new Map();
  for (const m of modules) { const d = m.file.includes(path.sep) ? m.file.split(path.sep)[0] : '(root)'; byDir.set(d, (byDir.get(d) ?? 0) + m.bytes); }
  const dirs = [...byDir].sort((a, b) => b[1] - a[1]).map(([dir, bytes]) => ({ directory: dir, 'min B': bytes, share: `${((100 * bytes) / sum).toFixed(1)}%` }));
  console.log(`\nPer-module breakdown of "everything" (source rebuilt with the release settings through the split prod graph: ${splitProd} B minified; the packed everything row is ${packedProd} B, ${splitProd === packedProd ? 'identical in size, 0 B drift' : `a difference of ${splitProd - packedProd} B, so dist was built from different source`}; the one-bundle rebuild attributed below is ${rebuilt.outputFiles[0].contents.length} B). Minified bytes before gzip; gzip does not split by module.`);
  console.table(dirs);
  console.table(modules.slice(0, 25).map(m => ({ module: m.file, 'min B': m.bytes, share: `${((100 * m.bytes) / sum).toFixed(1)}%` })));

  fs.mkdirSync(path.join(root, 'bench'), { recursive: true });
  fs.writeFileSync(path.join(root, 'bench/size-latest.json'), JSON.stringify({
    date: new Date().toISOString(),
    method: 'esbuild consumer bundles from tests/dist/fixtures (packed tarballs), minify, production condition; gzip level 9',
    // The pack measured, by its tarball's integrity (what the acceptance checker compares with the current
    // pack), and the tree it was packed from.
    packed: { at: manifest.packedAt, axylo: manifest.packages.axylo.integrity, ...treeState() },
    cssFileBytes: css.length, cssFileGzipBytes: gzip(css), rows,
    breakdown: { rebuiltMinBytes: rebuilt.outputFiles[0].contents.length, splitRebuiltMinBytes: splitProd, driftBytes: splitProd - packedProd, packedMinBytes: packedProd, directories: dirs, modules },
  }, null, 1));

  if (process.argv.includes('--check') && rows.some(r => r.over)) {
    console.error(`size target exceeded: ${rows.filter(r => r.over).map(r => `${r.entry} ${r.totalGzipBytes} B > ${r.targetBytes} B (${r.targetKiB} KiB)`).join('; ')}`);
    process.exit(1);
  }
}

/** The commit and whether the tree had changes, for the record (the integrity is what binds it to a pack). */
function treeState() {
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=no') !== '' };
  } catch {
    return { commit: null, dirty: null };
  }
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) await main();
