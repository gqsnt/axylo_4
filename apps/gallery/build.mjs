// Builds the showcase gallery into apps/gallery/dist from the library sources (no packed dist needed).
// Usage: node apps/gallery/build.mjs [--no-size-check]
//
// One ESM chunk per showcase (esbuild splitting over the glob import in catalog.ts), so a route loads only the
// drivers and data it uses. Each showcase may `import './style.css'` from its index.ts; esbuild collects every such
// sheet (lazy chunks included) into the entry's app.css, which is appended to gallery.css below, so no showcase ever
// needs an inline style element or attribute under the strict CSP. The Axylo stylesheet (theme/css.ts, evaluated here) and shell/style.css are
// concatenated into one file, because the page's CSP has no 'unsafe-inline' and only same-origin stylesheets.
// The shell budget (<= 12 KiB gzip JS, excluding Axylo, data and showcases) is measured by a second build in
// which those inputs are external or stubbed, so the number is the shell's own code and nothing else.
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const started = performance.now();
const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '../..');
const out = path.join(here, 'dist');
const SHELL_CAP = 12 * 1024;
const define = { __DEV__: 'false', __BENCH__: 'false' };

/** Maps `axylo`, `axylo/<x>` and `@axylo/geo[/<x>]` to the workspace sources. */
function sourcesPlugin() {
  const pkg = name => path.join(root, 'packages', name, 'src');
  const file = (base, sub) => {
    for (const candidate of [path.join(base, sub + '.ts'), path.join(base, sub, 'index.ts')]) if (fs.existsSync(candidate)) return candidate;
    throw new Error(`gallery build: cannot resolve ${sub} in ${base}`);
  };
  return {
    name: 'axylo-sources',
    setup(b) {
      b.onResolve({ filter: /^axylo(\/.*)?$/ }, a => ({ path: file(pkg('axylo'), a.path === 'axylo' ? 'index' : a.path.slice(6)) }));
      b.onResolve({ filter: /^@axylo\/geo(\/.*)?$/ }, a => ({ path: file(pkg('geo'), a.path === '@axylo/geo' ? 'index' : a.path.slice(11)) }));
      b.onResolve({ filter: /^@axylo\/ssr(\/.*)?$/ }, a => ({ path: file(pkg('ssr'), a.path === '@axylo/ssr' ? 'index' : a.path.slice(11)) }));
      b.onResolve({ filter: /^@axylo\/web-components$/ }, () => ({ path: file(pkg('web-components'), 'index') }));
    },
  };
}

/** For the size measurement only: Axylo is external, data and showcase modules are empty stubs. */
function shellOnlyPlugin() {
  const data = path.join(here, 'data') + path.sep;
  const showcases = path.join(here, 'showcases') + path.sep;
  return {
    name: 'shell-only',
    setup(b) {
      b.onResolve({ filter: /^(axylo|@axylo\/)/ }, a => ({ path: a.path, external: true }));
      b.onLoad({ filter: /\.ts$/ }, a => (a.path.startsWith(data) || a.path.startsWith(showcases) ? { contents: 'export default {};', loader: 'js' } : undefined));
      b.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'css' }));
    },
  };
}

async function axyloCss() {
  const evaluate = async entry => {
    const r = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, logLevel: 'silent', define });
    return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'));
  };
  const { AXYLO_CSS } = await evaluate(path.join(root, 'packages/axylo/src/theme/css.ts'));
  const { feelCss } = await evaluate(path.join(root, 'packages/axylo/src/theme/feel-css.ts'));
  const { minifyCss } = await evaluate(path.join(root, 'packages/axylo/src/theme/minify.ts'));
  return minifyCss(AXYLO_CSS + feelCss());
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const common = { bundle: true, format: 'esm', target: 'es2022', define, logLevel: 'warning', legalComments: 'none' };
const [main, shell, css] = await Promise.all([
  build({ ...common, entryPoints: { app: path.join(here, 'shell/main.ts') }, outdir: out, splitting: true, minify: true, metafile: true, chunkNames: 'chunks/[name]-[hash]', plugins: [sourcesPlugin()] }),
  build({ ...common, entryPoints: [path.join(here, 'shell/main.ts')], write: false, minify: true, outfile: path.join(out, 'shell-measure.js'), plugins: [shellOnlyPlugin()] }),
  axyloCss(),
]);

const galleryCss = fs.readFileSync(path.join(here, 'shell/style.css'), 'utf8');
const showcaseCssFile = path.join(out, 'app.css');
const showcaseCss = fs.existsSync(showcaseCssFile) ? fs.readFileSync(showcaseCssFile, 'utf8') : '';
fs.rmSync(showcaseCssFile, { force: true });
for (const f of fs.readdirSync(path.join(out, 'chunks'), { withFileTypes: true })) if (f.isFile() && f.name.endsWith('.css')) fs.rmSync(path.join(out, 'chunks', f.name));
// The library sheet first, in its own `@layer axylo`; the gallery's rules are unlayered so they win where needed, and
// the showcases' own sheets come last so each recreation can override the shell's defaults on its own page.
fs.writeFileSync(path.join(out, 'gallery.css'), `${css.trim()}\n/* gallery shell */\n${galleryCss.trim()}\n/* showcases */\n${showcaseCss.trim()}\n`);
fs.copyFileSync(path.join(here, 'index.html'), path.join(out, 'index.html'));

const shellBytes = zlib.gzipSync(shell.outputFiles[0].contents, { level: 9 }).length;
const outputs = Object.entries(main.metafile.outputs).filter(([f]) => f.endsWith('.js'));
const totalGzip = outputs.reduce((s, [f]) => s + zlib.gzipSync(fs.readFileSync(path.resolve(root, f)), { level: 9 }).length, 0);
const ms = Math.round(performance.now() - started);
console.log(`gallery: ${outputs.length} JS chunks (${(totalGzip / 1024).toFixed(1)} KiB gzip total) into ${path.relative(root, out)}`);
console.log(`gallery: shell JS ${shellBytes} B gzip (cap ${SHELL_CAP} B, excluding Axylo, data and showcases)`);
console.log(`gallery: built in ${ms} ms (cap 10000 ms)`);
let failed = false;
if (shellBytes > SHELL_CAP && !process.argv.includes('--no-size-check')) { console.error(`gallery: FAIL shell JS ${shellBytes} B > ${SHELL_CAP} B`); failed = true; }
if (ms >= 10000) { console.error(`gallery: FAIL build took ${ms} ms >= 10000 ms`); failed = true; }
if (failed) process.exit(1);
