// What a consumer downloads, minified and gzipped, measured from the packed tarballs (spec DX7, P6; plan M7).
//
//   node scripts/size.mjs               pack packages/*/dist, measure, print, and write bench/size-latest.json
//   node scripts/size.mjs --check       the same, and exit 1 when a row exceeds its byte cap in size-caps.json
//   node scripts/size.mjs --check-fresh check the existing receipt against HEAD without packing or measuring
//   node scripts/size.mjs --no-pack     measure the fixtures already in tests/dist/fixtures
//   node scripts/size.mjs --fixtures <dir>  measure fixtures installed somewhere else (never packs; combine with --check)
//
// The two last forms run no npm, so they work where npm cannot (offline workers): --no-pack after anything that
// packed (`node scripts/pack.mjs`, `npm run test:dist`), --fixtures on a tree laid out like tests/dist/fixtures
// (`<dir>/npm/node_modules/<package>` unpacked from the tarballs, and `<dir>/../.packed/manifest.json` when the
// pack report came along). Both stop with the missing path when the install is not there. The tracked receipt
// attests to this tree's own pack, so it is written only for tests/dist/fixtures with its pack manifest.
//
// Each JavaScript import is built the way a consumer's bundler would build it: esbuild, from inside a fixture that installed
// the tarball, minified, with the `production` export condition, so only the packed files and their `exports`
// are read. The stylesheets and the two files the documented script-tag snippet loads are measured as shipped.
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
import { PACKAGES, fixtureGuard, pack } from './pack.mjs';
import sizeCaps from './size-caps.json' with { type: 'json' };

const root = path.resolve(import.meta.dirname, '..');
const ownFixtures = path.join(root, 'tests/dist/fixtures');
const receiptPath = path.join(root, 'bench/size-latest.json');
const LEVEL = 9;
const gzip = bytes => gzipSync(bytes, { level: LEVEL }).length;
const kib = bytes => +(bytes / 1024).toFixed(2);

const exceedsBytes = (totalBytes, targetBytes) => totalBytes > targetBytes;

// The acceptance checker also accepts overrides in KiB.
export const exceeds = (totalBytes, targetKiB) => targetKiB !== null && exceedsBytes(totalBytes, targetKiB * 1024);

function targetFor(key) {
  if (key === 'line:with-base-css') return targetFor('axylo/charts/line') + targetFor('axylo/base.css');
  const targetBytes = sizeCaps.gzip9Bytes[key];
  if (!Number.isSafeInteger(targetBytes) || targetBytes < 0) {
    throw new Error(`Missing or invalid gzip-9 cap for ${key} in scripts/size-caps.json`);
  }
  return targetBytes;
}

const CHARTS = ['line', 'line-base', 'area', 'bar', 'histogram', 'scatter', 'donut', 'pie', 'treemap', 'sunburst', 'cartesian', 'candlestick', 'heatmap', 'bubble', 'waterfall', 'lollipop', 'dumbbell', 'slope', 'calendar', 'radar', 'polar-bar', 'gauge', 'bullet', 'funnel', 'sankey', 'chord', 'tree', 'graph', 'parallel', 'boxplot', 'violin', 'ridgeline', 'horizon', 'compact'];
const FEATURES = ['tooltip', 'crosshair', 'animate', 'interactive', 'zoom', 'brush', 'chrome', 'stream'];
const row = (key, entry, contents, external) => ({ key, entry, contents, external });
const exportAll = (label, specifier, external) => row(specifier, `${label} (export * from '${specifier}')`, `export * from '${specifier}';`, external);
const bareImport = (specifier, external) => row(`bare:${specifier}`, `bare import (import '${specifier}')`, `import '${specifier}';`, external);
const peerExt = ['axylo', 'axylo/*'];
const cases = [
  row('root:line', "line only (export { line } from 'axylo')", "export { line } from 'axylo';"),
  { ...row('line:with-base-css', 'lean line and linked base stylesheet', "export { line } from 'axylo/charts/line';"), cssFile: 'base.css' },
  { ...row('line-base:with-base-css', 'line-base and linked base stylesheet', "export { line } from 'axylo/charts/line-base';"), cssFile: 'base.css' },
  exportAll('everything', 'axylo'),
  ...CHARTS.map(name => exportAll(name, `axylo/charts/${name}`)),
  ...FEATURES.map(name => exportAll(`features/${name}`, `axylo/features/${name}`)),
  ...['polar', 'funnel', 'flow', 'network', 'parallel', 'shell', 'stats', 'sync', 'export'].map(name => exportAll(name, `axylo/${name}`)),
  row('dashboard:line+treemap+sunburst', 'dashboard (line + treemap + sunburst)', "export { line } from 'axylo/charts/line'; export { treemap } from 'axylo/charts/treemap'; export { sunburst } from 'axylo/charts/sunburst';"),
  ...['@axylo/ssr', '@axylo/ssr/client', '@axylo/web-components'].map(name => exportAll(name, name, peerExt)),
  bareImport('axylo'),
  bareImport('@axylo/ssr', peerExt),
  bareImport('@axylo/web-components', peerExt),
  bareImport('axylo/features/animate'),
  ...['line-base', 'boxplot', 'violin', 'ridgeline', 'horizon'].map(name => bareImport(`axylo/charts/${name}`)),
  { key: 'script-tag', entry: 'script tag (axylo.iife.min.js + axylo.css)', jsFile: 'axylo.iife.min.js', cssFile: 'axylo.css' },
  { key: 'axylo/axylo.css', entry: 'combined stylesheet (axylo/axylo.css)', cssFile: 'axylo.css' },
  { key: 'axylo/axylo.css', entry: 'combined stylesheet alias (axylo/style.css)', cssFile: 'style.css' },
  { key: 'axylo/base.css', entry: 'base stylesheet (axylo/base.css)', cssFile: 'base.css' },
];

// Acceptance evidence uses the same receipt labels and renders caps in KiB.
export const SIZE_TARGETS = Object.freeze(Object.fromEntries(cases.map(c => [c.entry, targetFor(c.key) / 1024])));

/**
 * Where the measured packages are installed, read from the command line: `--fixtures <dir>` (or `--fixtures=<dir>`)
 * names a tree other than tests/dist/fixtures, which this repository's pack does not fill, so it implies --no-pack.
 *
 * @param {string[]} args
 * @returns {{ fixtures: string, pack: boolean, own: boolean }}
 */
export function fixtureOptions(args) {
  let dir;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--fixtures') dir = args[++i] ?? '';
    else if (args[i].startsWith('--fixtures=')) dir = args[i].slice('--fixtures='.length);
  }
  if (dir === undefined) return { fixtures: ownFixtures, pack: !args.includes('--no-pack'), own: true };
  if (dir === '' || dir.startsWith('--')) throw new Error('--fixtures needs a directory');
  const fixtures = path.resolve(dir);
  return { fixtures, pack: false, own: fixtures === ownFixtures };
}

/**
 * What stops an unpacked run from measuring `fixtures`, one line per problem: each published package must be
 * installed in the npm fixture as real files. A link would measure the workspace rather than a tarball.
 *
 * @param {string} fixtures
 * @returns {string[]}
 */
export function fixtureProblems(fixtures) {
  const problems = [];
  for (const name of Object.keys(PACKAGES)) {
    const at = path.join(fixtures, 'npm/node_modules', name);
    const st = fs.lstatSync(at, { throwIfNoEntry: false });
    if (st === undefined) problems.push(`${name} is not installed at ${at}`);
    else if (st.isSymbolicLink()) problems.push(`${at} is a link, not an installed tarball`);
    else if (!fs.existsSync(path.join(at, 'package.json'))) problems.push(`${at} has no package.json`);
  }
  return problems;
}

async function main() {
  if (process.argv.includes('--check-fresh')) {
    try {
      checkFresh();
    } catch (error) {
      console.error(`size receipt freshness check failed: ${error.message}`);
      process.exitCode = 1;
    }
    return;
  }

  let options;
  try {
    options = fixtureOptions(process.argv.slice(2));
  } catch (error) {
    console.error(`size: ${error.message}`);
    process.exitCode = 1;
    return;
  }
  const { fixtures } = options;

  // Capture the tree before packing and writing the tracked receipt.
  const { commit, dirty } = treeState();
  if (options.pack) pack({ build: false, log: () => {} });
  else {
    const problems = fixtureProblems(fixtures);
    if (problems.length > 0) {
      console.error(`size: nothing to measure without packing: ${problems.join('; ')}. Run node scripts/pack.mjs first (it needs npm), or pass --fixtures <dir> with the tarballs installed.`);
      process.exitCode = 1;
      return;
    }
  }
  // pack() always writes the manifest; fixtures that were installed elsewhere may come without it.
  const manifestPath = path.join(fixtures, '..', '.packed', 'manifest.json');
  const manifest = options.pack || fs.existsSync(manifestPath) ? JSON.parse(fs.readFileSync(manifestPath, 'utf8')) : null;

  async function consumer({ cwd, contents, external = [] }) {
    const r = await build({
      stdin: { contents, resolveDir: cwd, loader: 'ts', sourcefile: 'consumer.ts' }, absWorkingDir: cwd, bundle: true, minify: true,
      format: 'esm', target: 'es2022', conditions: ['production'], external, write: false, logLevel: 'silent',
      plugins: [fixtureGuard([cwd])],
    });
    return r.outputFiles[0].contents;
  }

  const npm = path.join(fixtures, 'npm');
  const axyloFile = file => fs.readFileSync(path.join(npm, 'node_modules/axylo/dist', file));
  const css = axyloFile('axylo.css');
  const baseCss = axyloFile('base.css');
  const cssSizes = { 'axylo.css': gzip(css), 'style.css': gzip(axyloFile('style.css')), 'base.css': gzip(baseCss) };

  const rows = [];
  for (const c of cases) {
    const bytes = c.contents ? await consumer({ cwd: npm, contents: c.contents, external: c.external })
      : c.jsFile ? axyloFile(c.jsFile) : null;
    // An empty bundle is 0 B on the wire; gzip would still add its 20-byte frame.
    const minBytes = bytes?.length ?? 0;
    const jsGzip = minBytes ? gzip(bytes) : 0;
    const cssGzip = c.cssFile ? cssSizes[c.cssFile] : 0;
    const total = jsGzip + cssGzip;
    const targetBytes = targetFor(c.key);
    rows.push({
      entry: c.entry, minBytes, jsGzipBytes: jsGzip, cssFileGzipBytes: cssGzip, totalGzipBytes: total,
      totalKiB: kib(total), targetKiB: targetBytes / 1024, targetBytes,
      over: exceedsBytes(total, targetBytes),
    });
  }

  const source = manifest
    ? `the packed tarballs (${manifest.packages.axylo.tarball}, packed ${manifest.packedAt})`
    : `the packages installed in ${path.relative(process.cwd(), npm) || '.'} (axylo ${JSON.parse(axyloFile('../package.json')).version}, no pack manifest)`;
  console.log(`Download size from ${source}; esbuild minify, gzip level ${LEVEL}`);
  console.table(rows.map(r => ({
    entry: r.entry, 'min B': r.minBytes, 'js gzip B': r.jsGzipBytes, 'css file gzip B': r.cssFileGzipBytes || '—',
    'total KiB': r.totalKiB, 'target KiB': r.targetKiB, status: r.over ? 'OVER' : 'ok',
  })));
  console.log([
    `Lean charts and the dashboard can link axylo/base.css (${baseCss.length} B, ${cssSizes['base.css']} B gzipped) or use the opt-in styles() feature.`,
    `Full or interactive charts can link axylo/axylo.css (${css.length} B, ${cssSizes['axylo.css']} B gzipped) for base and feature CSS.`,
    'The interactive root line and the tooltip, interactive and chrome entries carry feature CSS.',
    'The full root and script-tag JavaScript also carry base CSS through the styling exports.',
    'The script-tag total includes the linked stylesheet.',
  ].join(' '));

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

  // A receipt says "this commit's pack measured this"; fixtures from elsewhere, or without their pack report,
  // cannot say that, and a receipt stamped with HEAD would pass --check-fresh on their word.
  if (!options.own || manifest === null) {
    console.log(`bench/size-latest.json not written: ${options.own ? 'the fixtures have no pack manifest' : 'the fixtures are not this tree\'s tests/dist/fixtures'}.`);
  } else {
    const measuredAt = new Date().toISOString();
    fs.mkdirSync(path.dirname(receiptPath), { recursive: true });
    fs.writeFileSync(receiptPath, JSON.stringify({
      commit, dirty, measuredAt,
      date: measuredAt,
      method: 'esbuild consumer bundles from tests/dist/fixtures (packed tarballs), minify, production condition; gzip level 9',
      // Keep the tarball integrity for consumers that compare this receipt with the current pack.
      packed: { at: manifest.packedAt, axylo: manifest.packages.axylo.integrity, commit, dirty },
      cssFileBytes: css.length, cssFileGzipBytes: cssSizes['axylo.css'], rows,
      breakdown: { rebuiltMinBytes: rebuilt.outputFiles[0].contents.length, splitRebuiltMinBytes: splitProd, driftBytes: splitProd - packedProd, packedMinBytes: packedProd, directories: dirs, modules },
    }, null, 1));
  }

  if (process.argv.includes('--check') && rows.some(r => r.over)) {
    console.error(`size target exceeded: ${rows.filter(r => r.over).map(r => `${r.entry} ${r.totalGzipBytes} B > ${r.targetBytes} B (${r.targetKiB} KiB)`).join('; ')}`);
    process.exit(1);
  }
}

const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Git metadata may be unavailable in an exported source tree. */
function treeState() {
  try {
    return { commit: git('rev-parse', 'HEAD'), dirty: git('status', '--porcelain', '--untracked-files=normal') !== '' };
  } catch {
    return { commit: null, dirty: null };
  }
}

function checkFresh() {
  const receipt = JSON.parse(fs.readFileSync(receiptPath, 'utf8'));
  const head = git('rev-parse', 'HEAD');
  assertFresh(receipt, head);
  console.log(`size receipt is fresh for ${head} (measured ${receipt.measuredAt})`);
}

export function assertFresh(receipt, head) {
  if (receipt?.commit !== head) {
    throw new Error(`bench/size-latest.json commit ${receipt?.commit ?? '(missing)'} does not match HEAD ${head}`);
  }
  if (receipt.dirty !== false) {
    throw new Error('bench/size-latest.json was measured on a dirty or unknown tree');
  }
  if (typeof receipt.measuredAt !== 'string' || !Number.isFinite(Date.parse(receipt.measuredAt))) {
    throw new Error('bench/size-latest.json has no valid measuredAt timestamp');
  }
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) await main();
