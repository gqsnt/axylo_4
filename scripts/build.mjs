// Builds packages/axylo/dist: ESM (production and development flavours), script-tag files, CSS and type declarations.
//
// Importing this file builds nothing: it exports what another build of the library from source needs to
// reproduce these files (bench/build.mjs): `stylesheets()` and `stylesheetPlugin(text)`, and the `define`
// objects. Run directly (`node scripts/build.mjs`, `npm run build`), it builds.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { declarationSpecifiers } from './check-dist-closure.mjs';

const root = path.resolve(import.meta.dirname, '..');
const pkg = path.join(root, 'packages/axylo');

/** Runs a source module through esbuild and imports it, for the values the build needs from the library. */
async function evaluate(entry) {
  const r = await build({ entryPoints: [entry], bundle: true, format: 'esm', write: false, logLevel: 'silent' });
  return import('data:text/javascript;base64,' + Buffer.from(r.outputFiles[0].contents).toString('base64'));
}

/**
 * The bundled base stylesheet stays small for charts without features. The combined stylesheet also
 * carries the interaction rules for consumers loading CSS themselves.
 */
export async function stylesheets() {
  const { AXYLO_BASE_CSS: base, AXYLO_CSS: readable } = await evaluate(path.join(pkg, 'src/theme/css.ts'));
  const { feelCss, AXYLO_EDITORIAL_CSS: editorial } = await evaluate(path.join(pkg, 'src/theme/feel-css.ts'));
  const { minifyCss } = await evaluate(path.join(pkg, 'src/theme/minify.ts'));
  return {
    readable,
    minified: tightenCss(minifyCss(readable)),
    minifiedBase: tightenCss(minifyCss(base)),
    // The root line() adopts the editorial rules itself unless a page links this sheet, so the sheet carries them.
    minifiedCombined: joinSiblings(joinLayers(tightenCss(minifyCss(base + feelCss())))) + editorial,
  };
}

/**
 * The spaces minifyCss keeps as written but that separate nothing in this library's sheets: after the `:` of a
 * declaration or media feature, after a `,`, around a `>` combinator and before `!important`. Strings are left
 * alone. A selector's descendant space (`.axylo :is(`) comes before its colon, so it stays; `calc(a - b)` and
 * `16 / 9` have none of these pairs. The source stays readable and the shipped text loses only bytes.
 */
export function tightenCss(css) {
  return css.split(/("[^"]*"|'[^']*')/).map((part, i) => i % 2 ? part
    : part.replace(/([:,]) /g, '$1').replace(/ ?> ?/g, '>').replace(/ !important/g, '!important')
      .replace(/@media \(/g, '@media(').replace(/ \/ /g, '/')
      // Whole tens of milliseconds below a second are shorter in seconds: 140ms is .14s.
      .replace(/(?<![\w.#-])(\d{2,3})ms\b/g, (ms, n) => +n % 10 ? ms : String(n / 1000).slice(1) + 's')).join('')
    // An identifier needs no quotes as an attribute value; an empty or digit-led value keeps them.
    .replace(/="([A-Za-z][\w-]*)"\]/g, '=$1]');
}

/**
 * The combined sheet is a run of top-level `@layer axylo{…}` blocks (base, then each feel part). Adjacent blocks
 * of one layer are one block, so the run becomes one: same cascade, fewer bytes. Only a brace that closes a
 * depth-0 layer block directly followed by another is joined; strings are skipped.
 */
export function joinLayers(css) {
  const open = '@layer axylo{';
  let out = '', depth = 0, quote = '';
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (quote) { if (c === quote) quote = ''; }
    else if (c === '"' || c === "'") quote = c;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0 && css.startsWith(open, i + 1) && out.startsWith(open)) {
      i += open.length;
      depth = 1;
      continue;
    }
    out += c;
  }
  return out;
}

/**
 * Inside the joined layer, feel parts still open their own `.axylo{…}` one after another. Two adjacent sibling
 * blocks with the same prelude are one block with both bodies in order, so the cascade is unchanged. Only
 * directly adjacent siblings are joined (never across another rule), and strings are skipped.
 */
export function joinSiblings(css) {
  let i = 0;
  const parse = () => {
    const items = [];
    while (i < css.length && css[i] !== '}') {
      const start = i;
      let quote = '';
      for (; i < css.length; i++) {
        const c = css[i];
        if (quote) { if (c === quote) quote = ''; }
        else if (c === '"' || c === "'") quote = c;
        else if (c === '{' || c === ';' || c === '}') break;
      }
      const text = css.slice(start, i);
      if (css[i] === '{') {
        i++;
        const body = parse();
        i++;
        const last = items.at(-1);
        if (last?.body && last.prelude === text) last.body.push(...body);
        else items.push({ prelude: text, body });
      } else {
        if (css[i] === ';') i++;
        items.push({ text });
      }
    }
    return items;
  };
  const print = items => items.map((item, k) => item.body ? `${item.prelude}{${print(item.body)}}`
    : item.text + (k < items.length - 1 ? ';' : '')).join('');
  return print(parse());
}

export function linkedBaseCss(css) {
  // The marker satisfies the shell's stylesheet check while allowing features to adopt their own CSS.
  return css.replace('--axylo-stylesheet:1', '--axylo-stylesheet:2')
    .replace(':is(.axylo-svg,.axylo-tooltip)', '.axylo-svg');
}

/**
 * Replaces src/theme/css.ts with the given stylesheet text as a literal. In a minifying build it also minifies
 * the feel literals of src/theme/feel-css.ts (minifyCss then tightenCss, the text dist/axylo.css carries): a
 * JavaScript minifier leaves the inside of a string alone, and the features would ship the layout whitespace.
 * Keyed on the build's own `minify` so every rebuild with the release settings (scripts/size.mjs) gets the same bytes.
 */
export function stylesheetPlugin(text) {
  const module = path.join(pkg, 'src/theme/css.ts');
  const feel = path.join(pkg, 'src/theme/feel-css.ts');
  const literal = /^(  (?:Readout|Legend|Layout|Title) = )`([^`]*)`,$/gm;
  return {
    name: 'axylo-stylesheet',
    setup(b) {
      b.onLoad({ filter: /[\\/]theme[\\/]css\.ts$/ }, args => path.resolve(args.path) === module
        ? { contents: `export const AXYLO_CSS = ${JSON.stringify(text)};`, loader: 'js' } : undefined);
      if (!b.initialOptions.minify) return;
      b.onLoad({ filter: /[\\/]theme[\\/]feel-css\.ts$/ }, async args => {
        if (path.resolve(args.path) !== feel) return undefined;
        const { minifyCss } = await evaluate(path.join(pkg, 'src/theme/minify.ts'));
        let found = 0;
        const contents = fs.readFileSync(args.path, 'utf8').replace(literal, (_, head, css) => {
          // The literal is read as text, not evaluated: an escape or a substitution would not survive that.
          if (/[\\$]/.test(css)) throw new Error('stylesheetPlugin: feel literal must be plain text');
          found++;
          return `${head}${JSON.stringify(tightenCss(minifyCss(css)))},`;
        });
        if (found !== 4) throw new Error(`stylesheetPlugin: expected 4 feel literals, found ${found}`);
        return { contents, loader: 'ts' };
      });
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
export const VNEXT_ENTRIES = { ...TOP_ENTRIES, shell: 'packages/axylo/src/shell/index.ts', 'shell/adopt': 'packages/axylo/src/shell/adopt.ts', 'features/styles': 'packages/axylo/src/features/styles.ts',
  ...Object.fromEntries(['charts/line', 'charts/treemap', 'charts/sunburst', 'charts/area', 'charts/bar', 'charts/histogram', 'charts/scatter', 'charts/donut', 'charts/pie', 'charts/cartesian', 'charts/candlestick', 'charts/heatmap', 'charts/bubble', 'charts/waterfall', 'charts/lollipop', 'charts/dumbbell', 'charts/slope', 'charts/calendar', 'charts/radar', 'charts/polar-bar', 'charts/gauge', 'charts/bullet', 'charts/funnel', 'charts/sankey', 'charts/chord', 'charts/tree', 'charts/graph', 'charts/parallel', 'charts/boxplot', 'charts/violin', 'charts/ridgeline', 'charts/horizon', 'charts/compact', 'charts/line-base', 'features/regular-x', 'features/tooltip', 'features/crosshair', 'features/animate', 'features/interactive', 'features/zoom', 'features/brush', 'features/chrome', 'features/external-css', 'features/stream', 'features/time', 'features/rows'].map(n => [n, `packages/axylo/src/${n}.ts`])) };

const SATELLITES = [
  {
    dir: 'packages/ssr',
    entries: Object.fromEntries(['index', 'client'].map(n => [n, `packages/ssr/src/${n}.ts`])),
  },
  {
    dir: 'packages/web-components',
    entries: { index: 'packages/web-components/src/index.ts' },
  },
  {
    dir: 'packages/framework-core',
    entries: { index: 'packages/framework-core/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*'],
  },
  {
    dir: 'packages/react',
    entries: { index: 'packages/react/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*', 'react'],
  },
  {
    dir: 'packages/vue',
    entries: { index: 'packages/vue/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*', 'vue'],
  },
  {
    dir: 'packages/svelte',
    entries: { index: 'packages/svelte/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*', 'svelte'],
  },
  {
    dir: 'packages/solid',
    entries: { index: 'packages/solid/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*', 'solid-js'],
  },
  {
    dir: 'packages/preact',
    entries: { index: 'packages/preact/src/index.ts' },
    external: ['axylo', 'axylo/*', '@axylo/*', 'preact', 'preact/hooks'],
  },
];

/** Retain public type entries and the declarations their consumers need to resolve them. */
function pruneDeclarations(dist) {
  const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
  const entries = [manifest.types, ...Object.values(manifest.exports).map(entry => entry.types)];
  const pending = entries.filter(Boolean).map(file => path.resolve(pkg, file));
  const retained = new Set();
  while (pending.length) {
    const file = pending.pop();
    if (retained.has(file)) continue;
    retained.add(file);
    for (const spec of declarationSpecifiers(fs.readFileSync(file, 'utf8'))) {
      if (spec.startsWith('.')) pending.push(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.d.ts')));
    }
  }
  for (const file of fs.readdirSync(dist, { recursive: true })) {
    if (!file.endsWith('.d.ts')) continue;
    const absolute = path.join(dist, file);
    if (!retained.has(absolute)) fs.rmSync(absolute);
  }
}

async function main() {
  const dist = path.join(pkg, 'dist');
  fs.rmSync(dist, { recursive: true, force: true });
  const { readable, minified, minifiedBase, minifiedCombined } = await stylesheets();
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
  // the base-only sheet can omit the tooltip from the shared reduced-motion rule.
  fs.writeFileSync(path.join(dist, 'base.css'), linkedBaseCss(minifiedBase));
  fs.writeFileSync(path.join(dist, 'axylo.css'), minifiedCombined);
  fs.writeFileSync(path.join(dist, 'style.css'), minifiedCombined);
  execFileSync('npx', ['tsc', '-p', path.join(pkg, 'tsconfig.build.json')], { stdio: 'inherit', cwd: root });
  pruneDeclarations(dist);
  // Build satellite workspace packages (@axylo/ssr, @axylo/web-components) with axylo externalized.
  for (const sat of SATELLITES) {
    const satPkg = path.join(root, sat.dir);
    if (!fs.existsSync(satPkg)) continue;
    const satDist = path.join(satPkg, 'dist');
    fs.rmSync(satDist, { recursive: true, force: true });
    await Promise.all([
      { outdir: path.join(satDist, 'prod'), minify: true, define: PRODUCTION },
      { outdir: path.join(satDist, 'dev'), define: DEVELOPMENT },
    ].map(flavour => build({
      ...common,
      entryPoints: sat.entries,
      external: sat.external ?? ['axylo', 'axylo/*'],
      splitting: true,
      format: 'esm',
      chunkNames: 'chunks/[name]-[hash]',
      ...flavour,
    })));
    execFileSync('npx', ['tsc', '-p', path.join(satPkg, 'tsconfig.build.json')], { stdio: 'inherit', cwd: root });
  }
  console.log('built', fs.readdirSync(dist).filter(f => !fs.statSync(path.join(dist, f)).isDirectory()).join(', '));
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) await main();
