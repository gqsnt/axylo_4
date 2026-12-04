/**
 * Builds the documentation site from the Markdown pages, the runnable examples, the diagnostics data file
 * and the packed packages, installed into a consumer of their own (lib/consumer.mjs).
 *
 * - Every example is bundled from the consumer by esbuild under the `development` condition, as an
 *   application would bundle it, and runs in its own page (examples/<name>.html), framed beside its source.
 * - Axylo's development entries, their chunks and the standalone stylesheet are checked against the source
 *   build before publication. Per-code pages use the packed development entries to verify their examples.
 * - The conformance page is generated from the specification and the acceptance checker's report
 *   (lib/conformance.mjs), and the size table from scripts/size.mjs's last measurement, shown only when it
 *   measured the very tarball installed here.
 * - Every link stays inside the site: a link to a file of the repository publishes that file as a source page
 *   under source/, with one anchor per line, at the revision the site was built from.
 * - The site is built into a temporary directory, checked (links, anchors, unique ids), and only then
 *   replaces the previous output, so a failed build leaves the last good site in place.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { checkHref, codeBlock, escapeHtml, markdownToHtml, renderInline, uniqueId, wordCount } from './markdown.mjs';
import { docsRoot, hostOf, htmlScripts, listExamples, listHelpers, repoRoot, writeConsumerSources } from './examples.mjs';
import { consumerDir, guard, importDevelopment, installed, prepareConsumer } from './consumer.mjs';
import { readThemeDefaults } from './theme.mjs';
import { readConformance } from './conformance.mjs';
import { nav, pages } from '../data/nav.mjs';

const pagesDir = path.join(docsRoot, 'pages');
const siteDir = path.join(docsRoot, 'site');
const HEX = /^#[0-9a-f]{3,8}$/i;

/** Generated tables, and the one file each `[table: …](target)` directive must name. */
const TABLES = {
  'diagnostic codes': 'apps/docs/data/diagnostics.mjs',
  'theme tokens': 'apps/docs/data/tokens.mjs',
  'internal tokens': 'apps/docs/data/tokens.mjs',
  palette: 'packages/axylo/src/theme/palette.ts',
  conformance: 'acceptance/check.mjs',
  sizes: 'bench/size-latest.json',
};
/** Where `[source: …]` may quote from. */
const SOURCE_ROOTS = ['examples/first-chart/', 'research/harness/src/libs/', 'apps/docs/examples/'];

export { readThemeDefaults };

function gitRevision() {
  try {
    const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: repoRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim() !== '';
    return { sha, short: sha.slice(0, 7), dirty };
  } catch {
    return { sha: 'unknown', short: 'unknown', dirty: true };
  }
}

/** Match the packed development entries and shared chunks byte for byte with the shipping build. */
async function checkSameRevision(css, { unchecked = false, log = () => {} } = {}) {
  const problems = [];
  const { stylesheets, stylesheetPlugin, VNEXT_ENTRIES, DEVELOPMENT } = await import(
    pathToFileURL(path.join(repoRoot, 'scripts/build.mjs')).href
  );
  const { readable, minifiedCombined } = await stylesheets();
  if (minifiedCombined !== css) problems.push('the installed axylo.css differs from the standalone stylesheet');
  const outdir = path.join(repoRoot, 'packages/axylo/dist/dev');
  const rebuilt = await build({
    entryPoints: VNEXT_ENTRIES, bundle: true, splitting: true, target: 'es2022', legalComments: 'none',
    format: 'esm', chunkNames: 'chunks/[name]-[hash]', define: DEVELOPMENT, plugins: [stylesheetPlugin(readable)],
    write: false, absWorkingDir: repoRoot, outdir, logLevel: 'silent',
  });
  for (const file of rebuilt.outputFiles) {
    const relative = path.relative(outdir, file.path);
    const shipped = path.join(installed('axylo'), 'dist/dev', relative);
    if (!fs.existsSync(shipped) || !fs.readFileSync(shipped).equals(file.contents)) {
      problems.push(`the installed dev/${relative} differs from its source build`);
    }
  }
  const source = JSON.parse(fs.readFileSync(path.join(repoRoot, 'packages/axylo/package.json'), 'utf8')).version;
  const shipped = JSON.parse(fs.readFileSync(path.join(installed('axylo'), 'package.json'), 'utf8')).version;
  if (source !== shipped) problems.push(`version ${shipped} installed, ${source} in source`);
  if (problems.length && !unchecked) {
    throw new Error(`The packed library and its source differ (run \`npm run build\`, then build the site again):\n  ${problems.join('\n  ')}`);
  }
  for (const p of problems) log(`unchecked library: ${p}`);
  return problems;
}

const DIST = path.join(docsRoot, 'dist');
/** Where a build that skipped the revision check goes: never the site's own output. */
export const UNCHECKED_DIR = path.join(docsRoot, '.cache/unchecked-site');

/** Keeps staging on the output filesystem so the finished site can be renamed into place. */
export async function stageSite(outDir, writeSite) {
  const staging = `${outDir}.tmp-${process.pid}`;
  fs.rmSync(staging, { recursive: true, force: true });
  try {
    // Git ignores dist/ directories, so these files cannot invalidate the results the site reads.
    return await writeSite(path.join(staging, 'dist'));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * `uncheckedLibrary`: build even when the packed library is not the build of its current source (while
 * someone else's rebuild is pending), to check the pages, links and generated tables. Such a build goes to
 * UNCHECKED_DIR only, and every page says what it was built against, so it cannot be published by mistake.
 */
export async function buildSite({ outDir, log = () => {}, uncheckedLibrary = false } = {}) {
  outDir ??= uncheckedLibrary ? UNCHECKED_DIR : DIST;
  if (uncheckedLibrary && path.resolve(outDir) === DIST) throw new Error('An unchecked build never replaces apps/docs/dist');
  const revision = gitRevision();
  const packed = prepareConsumer({ log });
  const lib = installed('axylo');
  const css = fs.readFileSync(path.join(lib, 'dist/axylo.css'), 'utf8');
  const unchecked = await checkSameRevision(css, { unchecked: uncheckedLibrary, log });
  const theme = readThemeDefaults(css);

  return stageSite(outDir, async tmp => {
    for (const dir of ['assets', 'examples/js', 'diagnostics', 'source']) fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    const warnings = [];
    writeAssets(tmp, theme);
    for (const file of ['axylo.iife.js', 'axylo.iife.min.js', 'axylo.css', 'style.css']) fs.copyFileSync(path.join(lib, 'dist', file), path.join(tmp, 'examples', file));
    const examples = await buildExamples(tmp);
    const { diagnostics } = await import(pathToFileURL(path.join(docsRoot, 'data/diagnostics.mjs')).href + `?t=${Date.now()}`);
    const { tokens, internalTokens } = await import(pathToFileURL(path.join(docsRoot, 'data/tokens.mjs')).href + `?t=${Date.now()}`);
    const seen = await diagnosticOutput(diagnostics);
    const version = packed.axylo.version;
    const conformance = await readConformance({ root: repoRoot, revision });
    const sizes = readSizes(packed.axylo.integrity);
    const ctx = {
      outDir: tmp, examples, diagnostics, seen, tokens, internalTokens, theme, warnings, version, revision,
      unchecked, conformance, sizes, published: new Set(),
    };

    const report = [];
    for (const [index, entry] of pages.entries()) {
      const source = fs.readFileSync(path.join(pagesDir, `${entry.page}.md`), 'utf8');
      fs.writeFileSync(path.join(tmp, `${entry.page}.html`), renderPage(entry, source, index, ctx));
      report.push({ page: entry.page, words: wordCount(source) });
    }
    for (const d of diagnostics) fs.writeFileSync(path.join(tmp, 'diagnostics', `${d.code}.html`), renderDiagnosticPage(d, ctx));
    // Example sources and helpers are linked from every example block; publish them all.
    for (const e of examples) ctx.published.add(e.repoFile);
    for (const helper of listHelpers()) ctx.published.add(`apps/docs/examples/${helper}`);
    for (const file of ctx.published) writeSourcePage(tmp, file, ctx);

    const problems = checkSite(tmp);
    if (problems.length) throw new Error('The site has broken links or duplicate ids:\n' + problems.join('\n'));
    fs.writeFileSync(path.join(tmp, 'build.json'), JSON.stringify({ revision, unchecked, packed: Object.fromEntries(Object.entries(packed).map(([n, p]) => [n, { tarball: p.tarball, integrity: p.integrity }])), examples }, null, 1));

    // Replace the previous site only now.
    const old = `${outDir}.old-${process.pid}`;
    if (fs.existsSync(outDir)) fs.renameSync(outDir, old);
    fs.renameSync(tmp, outDir);
    fs.rmSync(old, { recursive: true, force: true });
    for (const w of warnings) log('warning: ' + w);
    return { pages: report, examples, warnings, diagnostics: diagnostics.length, published: ctx.published.size, revision, unchecked, outDir };
  });
}

// ---------- assets ----------

function writeAssets(outDir, theme) {
  const pick = (scheme, name) => {
    const value = theme[scheme][`--axylo-default-${name}`];
    if (!value || !HEX.test(value)) throw new Error(`axylo.css: no colour for --axylo-default-${name} (${scheme})`);
    return value;
  };
  // The site's surfaces use the chart's own default tokens, so the pages and the charts match.
  const vars = scheme => ['background', 'axis', 'grid', 'muted', 'focus', 'reference']
    .map(name => `  --site-${name}: ${pick(scheme, name)};`).join('\n');
  const tokens = `/* Generated from the packed axylo.css by apps/docs/lib/site.mjs. */
:root {
${vars('light')}
}
@media (prefers-color-scheme: dark) {
  :root {
${vars('dark')}
  }
}
`;
  fs.writeFileSync(path.join(outDir, 'assets/site.css'), tokens + fs.readFileSync(path.join(siteDir, 'site.css'), 'utf8'));
  for (const file of ['page.js', 'frame.js']) fs.copyFileSync(path.join(siteDir, file), path.join(outDir, 'assets', file));
}

// ---------- examples ----------

/**
 * Bundles every example from the consumer, resolving the installed tarball under the `development`
 * condition, with shared chunks, and writes one page
 * per example. Nothing may resolve outside the consumer.
 */
async function buildExamples(outDir) {
  const examples = listExamples();
  const { src } = writeConsumerSources(consumerDir);
  const entries = [];
  for (const e of examples) {
    if (e.ext !== 'html') entries.push(path.join(src, `${e.name}.${e.ext}`));
    else for (const s of htmlScripts(e).filter(s => s.kind === 'module')) entries.push(path.join(src, s.file));
  }
  await build({
    entryPoints: entries, bundle: true, format: 'esm', splitting: true, target: 'es2022', outdir: path.join(outDir, 'examples/js'),
    conditions: ['development'], logLevel: 'warning',
    absWorkingDir: consumerDir, plugins: [guard()], entryNames: '[name]', chunkNames: 'chunk-[hash]',
  });
  const manifest = [];
  for (const e of examples) {
    fs.writeFileSync(path.join(outDir, 'examples', `${e.name}.html`), examplePage(e));
    manifest.push({ name: e.name, file: e.file, repoFile: e.repoFile, ext: e.ext, raises: e.raises, noMarks: e.noMarks, targets: e.targets });
  }
  fs.writeFileSync(path.join(outDir, 'examples/manifest.json'), JSON.stringify(manifest, null, 2));
  return manifest;
}

function examplePage(e) {
  let body;
  let styles = '';
  if (e.documentPage) {
    // The snippet's own page, with the CDN files answered by the same files from the packed package.
    const page = e.source
      .replace(/https:\/\/cdn\.jsdelivr\.net\/npm\/axylo\/dist\/(style\.css|axylo\.(?:css|iife\.min\.js|iife\.js))/g, '$1')
      .replace(/<link rel="stylesheet"/, '<link rel="icon" href="data:,">\n<link rel="stylesheet" href="../assets/site.css">\n<link rel="stylesheet"');
    if (/https?:\/\//.test(page)) throw new Error(`${e.repoFile}: a URL this site cannot serve remains in the page`);
    return `${page.replace(/\n?$/, '\n')}<script src="../assets/frame.js" defer></script>\n`;
  }
  if (e.ext === 'html') {
    // The example's own <style> goes to the head, where it belongs; each module script becomes its bundle.
    styles = [...e.source.matchAll(/<style>[\s\S]*?<\/style>\n?/g)].map(m => m[0]).join('');
    body = e.source.replace(/<style>[\s\S]*?<\/style>\n?/g, '');
    for (const s of htmlScripts(e).filter(s => s.kind === 'module')) {
      body = body.replace(s.match, `<script type="module" src="js/${escapeHtml(s.file)}"></script>`);
    }
  } else {
    body = e.targets.map(id => `<div id="${escapeHtml(id)}" class="example-target"></div>`).join('\n') +
      `\n<script type="module" src="js/${e.name}.js"></script>`;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>Example: ${escapeHtml(e.name)}</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="../assets/site.css">
<link rel="stylesheet" href="style.css">
<script src="../assets/frame.js" defer></script>
${styles}</head>
<body class="example-page">
${body}
</body>
</html>
`;
}

// ---------- pages ----------

function renderPage(entry, source, index, ctx) {
  const headings = [];
  const ids = reservedIds();
  const where = path.join(pagesDir, `${entry.page}.md`);
  const body = markdownToHtml(source, {
    headings, ids,
    link: url => pageLink(url, where, '', ctx),
    directive: d => directive(d, where, ctx, ids),
  });
  const title = headings.find(h => h.level === 1)?.text ?? entry.label;
  const prev = pages[index - 1];
  const next = pages[index + 1];
  const pager = `<nav class="pager" aria-label="Previous and next page">${prev ? `<a rel="prev" href="${prev.page}.html">← ${escapeHtml(prev.label)}</a>` : '<span></span>'}${next ? `<a rel="next" href="${next.page}.html">${escapeHtml(next.label)} →</a>` : ''}</nav>`;
  return layout({ title, body: body + pager, current: entry.page, base: '', ctx, sourceFile: `apps/docs/pages/${entry.page}.md` });
}

/** Ids the layout itself uses, reserved before a page's headings get theirs. */
const reservedIds = () => new Set(['main']);

const PAGE_NAMES = new Set(pages.map(p => p.page));

/**
 * Rewrites a link written for the Markdown sources (readable on a code host) to its place in the site.
 * `from` is the file the link is written in; `base` is the path from the page being built to the site root.
 * A link to any other file of the repository publishes that file as a source page.
 */
export function pageLink(url, from, base, ctx) {
  checkHref(url);
  if (/^(https|mailto):/i.test(url) || url.startsWith('#')) return url;
  const [file, hash] = url.split('#');
  if (file === 'diagnostics.md' && hash && /^ax\d{3}$/i.test(hash)) return `${base}diagnostics/${hash.toUpperCase()}.html`;
  const name = file.endsWith('.md') && !file.includes('/') ? file.slice(0, -3) : null;
  if (name !== null && PAGE_NAMES.has(name)) return `${base}${name}.html${hash ? '#' + hash : ''}`;
  const absolute = path.resolve(path.dirname(from), file);
  const relative = path.relative(repoRoot, absolute).split(path.sep).join('/');
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`${path.relative(repoRoot, from)}: link ${url} leaves the repository`);
  if (!fs.existsSync(absolute) || fs.statSync(absolute).isDirectory()) throw new Error(`${path.relative(repoRoot, from)}: link ${url} names no file`);
  ctx.published.add(relative);
  const line = hash && /^L(\d+)(?:-L\d+)?$/.exec(hash);
  if (hash && !line) throw new Error(`${path.relative(repoRoot, from)}: link ${url}: only line anchors (#L12, #L12-L20) are kept on source pages`);
  return `${base}${sourcePath(relative)}${line ? `#L${line[1]}` : ''}`;
}

const sourcePath = relative => `source/${relative}.html`;

function directive({ kind, name, target }, where, ctx, ids) {
  if (kind === 'example') return exampleBlock(name, target, where, ctx, ids);
  if (kind === 'source') return sourceBlock(name, target, where, ctx);
  if (kind === 'table') return generatedTable(name, target, where, ctx);
  if (kind === 'output') return diagnosticOutputBlock(name, target, where, ctx);
  throw new Error(`Unknown directive ${kind}`);
}

/** `[output: AX103](../data/diagnostics.mjs)` inserts the message from the verified minimal input. */
function diagnosticOutputBlock(code, target, where, ctx) {
  const relative = repoPath(where, target);
  if (relative !== 'apps/docs/data/diagnostics.mjs') throw new Error(`${path.relative(repoRoot, where)}: [output:] names apps/docs/data/diagnostics.mjs, not ${relative}`);
  const messages = ctx.seen.get(code);
  if (!messages) throw new Error(`${path.relative(repoRoot, where)}: no diagnostic ${code}`);
  return `${codeBlock(messages[0].join('\n'), 'text')}<p class="small">Reported by <a href="diagnostics/${escapeHtml(code)}.html">${escapeHtml(code)}</a>'s minimal input when this site was built.</p>`;
}

function repoPath(where, target) {
  return path.relative(repoRoot, path.resolve(path.dirname(where), target)).split(path.sep).join('/');
}

function listText(items) {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

function exampleBlock(name, target, where, ctx, ids) {
  const relative = repoPath(where, target);
  const example = ctx.examples.find(e => e.repoFile === relative);
  if (!example) throw new Error(`${path.relative(repoRoot, where)}: example ${target} does not exist`);
  if (example.name !== name) throw new Error(`${path.relative(repoRoot, where)}: example link text "${name}" does not match ${example.file}`);
  const full = listExamples().find(e => e.name === example.name);
  const raises = example.raises.length
    ? `<p class="example-note">This example raises ${listText(example.raises.map(c => `<a href="diagnostics/${c}.html">${c}</a>`))} on purpose.</p>`
    : '';
  const host = hostOf(full);
  const helpers = full.helpers.map(h => `<a href="${sourcePath(`apps/docs/examples/${h}`)}">examples/${escapeHtml(h)}</a>`);
  const hostBlock = `<div class="example-host"><p><strong>To run it yourself:</strong> ${renderInline(host.text)}${helpers.length ? ` It also imports ${listText(helpers)}, the shared fixture, which must sit beside it.` : ''}</p>${host.markup ? codeBlock(host.markup, 'html') : ''}</div>`;
  const id = uniqueId(`example-${example.name}`, ids);
  const height = example.ext === 'ts' ? example.targets.length * 470 : 470;
  return `<figure class="example" id="${escapeHtml(id)}">
<div class="example-live"><iframe src="examples/${escapeHtml(example.name)}.html" title="Live example: ${escapeHtml(example.name)}" loading="lazy" style="height: ${height}px"></iframe></div>
${raises}<figcaption><span>Source</span> <a href="${sourcePath(relative)}">${escapeHtml(relative.replace(/^apps\/docs\//, ''))}</a> · <a href="examples/${escapeHtml(example.name)}.html">open on its own</a></figcaption>
${codeBlock(full.source, example.ext)}
${hostBlock}
</figure>`;
}

function sourceBlock(label, target, where, ctx) {
  const [file, range] = target.split('#');
  const relative = repoPath(where, file);
  if (!SOURCE_ROOTS.some(root => relative.startsWith(root))) throw new Error(`${path.relative(repoRoot, where)}: [source:] may only quote ${SOURCE_ROOTS.join(', ')}; not ${relative}`);
  const absolute = path.join(repoRoot, relative);
  if (!fs.existsSync(absolute)) throw new Error(`${path.relative(repoRoot, where)}: quoted file ${relative} does not exist`);
  let text = fs.readFileSync(absolute, 'utf8').replace(/\n$/, '');
  const lines = range && /^L(\d+)-L(\d+)$/.exec(range);
  if (range && !lines) throw new Error(`${path.relative(repoRoot, where)}: bad line range ${range}`);
  if (lines) {
    const all = text.split('\n');
    const [from, to] = [Number(lines[1]), Number(lines[2])];
    if (from < 1 || to > all.length || from > to) throw new Error(`${path.relative(repoRoot, where)}: ${relative} has no lines ${from}–${to}`);
    text = all.slice(from - 1, to).join('\n');
  }
  ctx.published.add(relative);
  const ext = path.extname(file).slice(1);
  const named = label === relative || label === file ? '' : `${escapeHtml(label)} · `;
  return `<figure class="source"><figcaption>${named}<a href="${sourcePath(relative)}${lines ? `#L${lines[1]}` : ''}">${escapeHtml(relative)}${lines ? `, lines ${lines[1]}–${lines[2]}` : ''}</a></figcaption>${codeBlock(text, ext)}</figure>`;
}

function generatedTable(name, target, where, ctx) {
  const expected = TABLES[name];
  if (!expected) throw new Error(`${path.relative(repoRoot, where)}: unknown generated table "${name}"`);
  const relative = repoPath(where, target);
  if (relative !== expected) throw new Error(`${path.relative(repoRoot, where)}: table "${name}" is generated from ${expected}, not ${relative}`);
  ctx.published.add(relative);
  const link = url => pageLink(url, where, '', ctx);
  if (name === 'conformance') return conformanceTables(ctx, link);
  if (name === 'sizes') return sizesTable(ctx);
  const table = name === 'diagnostic codes' ? diagnosticsTable(ctx, link)
    : name === 'theme tokens' ? tokensTable(ctx)
      : name === 'internal tokens' ? internalTokensTable(ctx)
        : paletteTable(ctx);
  const from = name === 'palette' || name === 'theme tokens'
    ? ` Colours read from the packed <code>axylo/axylo.css</code>.` : '';
  return `${table}<p class="small">Generated from <a href="${sourcePath(relative)}">${escapeHtml(relative)}</a>.${from}</p>`;
}

/**
 * The conformance page's tables (lib/conformance.mjs): each WCAG criterion the specification cites, the
 * specification's text for the rows that cite it, and what the acceptance checker recorded for them at this
 * revision; then the result files the checker was given, and the criteria the specification does not cite.
 */
function conformanceTables(ctx) {
  const { criteria, checker, uncited } = ctx.conformance;
  const spec = path.join(repoRoot, 'docs/02-product-spec.md');
  const specLink = url => pageLink(url, spec, '', ctx);
  const specPage = sourcePath('docs/02-product-spec.md');
  ctx.published.add('docs/02-product-spec.md');
  const checkerPage = sourcePath('acceptance/check.mjs');
  const engines = ['chromium', 'firefox', 'webkit', null];
  const engineName = engine => engine === null ? 'Unit tests (Node)' : checker.label(engine);
  const state = checker.refused
    ? `<p><strong>Nothing is counted on this page.</strong> When this site was built, <a href="${checkerPage}">the acceptance checker</a> refused its matrix (${checker.refused.length} ${checker.refused.length === 1 ? 'problem' : 'problems'}), so every result below reads “not recorded” and no cited test is listed. The first problem it gave: <code>${escapeHtml(checker.refused[0])}</code></p>`
    : `<p>Each entry is <a href="${checkerPage}">the acceptance checker</a>’s, run in release mode when this site was built: a result counts only when its recorded provenance matches the revision the site was built from.</p>`;
  const warned = checker.warnings.length ? `<details><summary>The checker's warnings: ${checker.warnings.length}</summary><ul>${checker.warnings.map(w => `<li>${escapeHtml(w)}</li>`).join('')}</ul></details>` : '';
  const tests = c => c.tests.length ? `<details><summary>Tests the matrix cites: ${c.tests.length}</summary><ul>${c.tests.map(t =>
    `<li>${escapeHtml(t.kind)}${t.engine ? `, ${escapeHtml(checker.label(t.engine))}` : ''}: <code>${escapeHtml(t.file)}</code>${t.test ? `, “${escapeHtml(t.test)}”` : ''}</li>`).join('')}</ul></details>` : '';
  const rows = criteria.map(c => [
    `<th scope="row">${escapeHtml(c.sc)} ${escapeHtml(c.name)} <span class="small">(level ${escapeHtml(c.level)})</span></th>`,
    `<td>${c.rows.map(r => `<p><a href="${specPage}">${escapeHtml(r.id)}</a>: ${renderInline(r.criterion, specLink)}</p>`).join('')}</td>`,
    `<td><ul class="evidence">${c.verdict.map(v => `<li>Checker, ${escapeHtml(v.id)}: ${escapeHtml(v.text)}</li>`).join('')}${engines.map(engine =>
      `<li>${escapeHtml(engineName(engine))}: ${escapeHtml(c.engines[String(engine)])}</li>`).join('')}</ul>${tests(c)}</td>`,
  ]);
  const table = `<p>Evidence is recorded per row of the specification, not per criterion: the results and the tests listed under a criterion are those of the specification rows that cite it, and not every one of them bears on that criterion.</p>${htmlTable(['Success criterion', 'What Axylo does (the specification\'s rows that cite it)', 'Evidence at this revision'], rows, 'WCAG criteria the specification cites')}`;
  const files = checker.files.length
    ? htmlTable(['Result file', 'Engine', 'Recorded at commit', 'Counted'], checker.files.map(f => [
      `<th scope="row"><code>${escapeHtml(f.file)}</code></th>`, `<td>${escapeHtml(engineName(f.engine))}</td>`,
      `<td>${f.provenance?.commit ? `<code>${escapeHtml(f.provenance.commit.slice(0, 7))}</code>${f.provenance.dirty ? ', with uncommitted changes' : ''}` : 'not recorded'}</td>`,
      `<td>${checker.refused ? 'No: the checker refused its matrix' : f.counted ? 'Yes' : `No: ${escapeHtml(f.why ?? 'not read by the checker')}`}</td>`,
    ]), 'Result files')
    : '<p>No result files were present in <code>acceptance/results/</code> when this site was built (they are not kept in the repository).</p>';
  const rest = `<p>The specification cites ${criteria.length} of the ${criteria.length + uncited.length} level A and AA success criteria of WCAG 2.2. No test covers the others; why, criterion by criterion, is this documentation's own reading of what a chart renders, and “not assessed” where a criterion can apply and nothing checks it.</p>${htmlTable(['Success criterion', 'Not covered by a test', 'Why'], uncited.map(c => [
    `<th scope="row">${escapeHtml(c.sc)} ${escapeHtml(c.name)} <span class="small">(level ${escapeHtml(c.level)})</span></th>`,
    `<td>${escapeHtml(c.kind[0].toUpperCase() + c.kind.slice(1))}</td>`, `<td>${escapeHtml(c.why)}</td>`,
  ]), 'Criteria the specification does not cite')}`;
  ctx.published.add('apps/docs/data/wcag.mjs');
  return `${state}${warned}${table}<h3>Result files</h3>${files}<h3>Criteria the specification does not cite</h3>${rest}<p class="small">Generated from <a href="${specPage}">docs/02-product-spec.md</a>, <a href="${checkerPage}">acceptance/check.mjs</a> and, for the criteria no row cites, <a href="${sourcePath('apps/docs/data/wcag.mjs')}">apps/docs/data/wcag.mjs</a>.</p>`;
}

/**
 * scripts/size.mjs's last measurement (bench/size-latest.json). Its numbers are shown only when it measured
 * the very tarball this site installed (the same npm integrity); otherwise only the targets are.
 */
function readSizes(integrity) {
  const file = path.join(repoRoot, 'bench/size-latest.json');
  if (!fs.existsSync(file)) return { measured: false, date: null, rows: [] };
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data.rows)) throw new Error('bench/size-latest.json: no rows');
  return { measured: data.packed?.axylo === integrity, date: data.date ?? null, method: data.method ?? '', rows: data.rows };
}

function sizesTable(ctx) {
  const { measured, date, method, rows } = ctx.sizes;
  const note = `<p class="small">From <a href="${sourcePath('bench/size-latest.json')}">bench/size-latest.json</a>, written by <code>scripts/size.mjs</code>${date ? ` on ${escapeHtml(date.slice(0, 10))}` : ''}.</p>`;
  if (!measured) {
    const targets = rows.filter(r => r.targetKiB !== null);
    return `<p>No size measurement of the packed files this site was built from: the last one measured a different build, so no measured size is shown here. The targets:</p>${htmlTable(['What a page loads', 'Target, gzipped'],
      targets.map(r => [`<th scope="row">${escapeHtml(r.entry)}</th>`, `<td>${escapeHtml(String(r.targetKiB))} KiB</td>`]), 'Size targets')}${note}`;
  }
  const status = r => r.targetKiB === null ? 'No target' : r.over ? 'Not met' : 'Met';
  return `${htmlTable(['What a page loads', 'Gzipped, measured', 'Target', 'Target met'], rows.map(r => [
    `<th scope="row">${escapeHtml(r.entry)}</th>`, `<td>${escapeHtml(r.totalKiB.toFixed(2))} KiB</td>`,
    `<td>${r.targetKiB === null ? '–' : `${escapeHtml(String(r.targetKiB))} KiB`}</td>`, `<td>${status(r)}</td>`,
  ]), 'Measured sizes')}<p class="small">Measured from the same packed tarball this site installed (${escapeHtml(method)}).</p>${note}`;
}

function htmlTable(head, rows, caption) {
  const th = head.map(h => `<th scope="col">${escapeHtml(h)}</th>`).join('');
  const body = rows.map(row => `<tr>${row.join('')}</tr>`).join('\n');
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${escapeHtml(caption)}"><table><thead><tr>${th}</tr></thead><tbody>\n${body}\n</tbody></table></div>`;
}

function diagnosticsTable(ctx, link) {
  const rows = ctx.diagnostics.map(d => [
    `<th scope="row"><a href="diagnostics/${d.code}.html">${d.code}</a></th>`,
    `<td><span class="level level-${d.level}">${escapeHtml(d.level)}</span></td>`,
    `<td>${renderInline(d.condition, link)}</td>`,
    `<td>${renderInline(d.drawn, link)}</td>`,
  ]);
  return htmlTable(['Code', 'Level', 'When', 'What is drawn'], rows, 'Diagnostic codes');
}

function swatch(value) {
  // Only a colour read from the library's own stylesheet reaches a style attribute, and only as a hex value.
  if (!HEX.test(value)) throw new Error(`not a hex colour: ${value}`);
  return `<span class="swatch" style="background: ${value}" aria-hidden="true"></span><code>${escapeHtml(value)}</code>`;
}

function tokensTable(ctx) {
  const rows = ctx.tokens.map(t => {
    const cell = scheme => t.default
      ? `<td>${swatch(ctx.theme[scheme][t.default] ?? missing(t.default, scheme))}</td>`
      : `<td>${renderInline(t.unset)}</td>`;
    // What it affects comes before the defaults, so a phone shows it without scrolling the table.
    return [`<th scope="row"><code>${escapeHtml(t.name)}</code></th>`, `<td class="wide">${renderInline(t.affects)}</td>`, cell('light'), cell('dark')];
  });
  return htmlTable(['Property', 'What it affects', 'Light default', 'Dark default'], rows, 'Theme custom properties');
}

function missing(name, scheme) {
  throw new Error(`axylo.css has no ${name} in the ${scheme} scheme`);
}

function internalTokensTable(ctx) {
  const rows = ctx.internalTokens.map(t => [`<th scope="row"><code>${escapeHtml(t.name)}</code></th>`, `<td>${renderInline(t.why)}</td>`]);
  return htmlTable(['Property', 'Why it exists'], rows, 'Internal custom properties');
}

function paletteTable(ctx) {
  const rows = [];
  for (let slot = 1; ; slot++) {
    const name = `--axylo-default-series-${slot}`;
    if (!(name in ctx.theme.light)) break;
    rows.push([`<th scope="row">${slot}</th>`, `<td>${swatch(ctx.theme.light[name])}</td>`, `<td>${swatch(ctx.theme.dark[name])}</td>`]);
  }
  if (rows.length === 0) throw new Error('axylo.css: no series colours');
  return htmlTable(['Slot', 'Light', 'Dark'], rows, 'Default palette');
}

// ---------- diagnostics ----------

/** Verify the fixtures and publish the messages emitted by the packed development entries. */
async function diagnosticOutput(diagnostics) {
  const [lib, { renderToString }] = await Promise.all([importDevelopment('axylo'), importDevelopment('@axylo/ssr')]);
  const out = new Map();
  for (const entry of diagnostics) {
    out.set(entry.code, [entry, ...(entry.cases ?? [])].map(fixture => {
      const where = `${entry.code} (${fixture.label ?? 'minimal input'})`;
      const driver = lib[fixture.driver];
      if (typeof driver?.prepare !== 'function') throw new Error(`${where}: no packed driver ${fixture.driver}`);
      const options = new Function(`return (${fixture.options})`)();
      const severity = entry.level;
      const verify = strict => {
        const found = [];
        const input = { ...options, strict };
        const sink = { report: diagnostic => found.push(diagnostic) };
        // Rejected inputs report through the sink before returning { ok: false }. SSR requires valid input.
        let ok = true;
        if (fixture.size) renderToString(driver, input, { ...fixture.size, sink });
        else ok = driver.prepare(input, sink).ok;
        const rejected = fixture.rejects === 'always' || (strict && fixture.rejects === 'strict');
        if (ok === rejected) throw new Error(`${where}: unexpected preparation result with strict=${strict}`);
        const matching = found.filter(d => d.code === entry.code && d.severity === severity &&
          d.field === fixture.field && d.index === fixture.index && d.count === fixture.count);
        if (matching.length === 0 || matching.some(d => !d.message)) {
          throw new Error(`${where}: expected ${severity} ${entry.code} with strict=${strict}; got ${JSON.stringify(found)}`);
        }
        return matching.map(d => `${d.code} (${d.severity}): ${d.message}`);
      };
      const lines = verify(false);
      verify(true);
      return lines;
    }));
  }
  return out;
}

function diagnosticInput(fixture) {
  const { driver, options, size } = fixture;
  const imports = `import { ${driver} } from 'axylo';`;
  if (size) {
    return `${imports}\nimport { renderToString } from '@axylo/ssr';\n\nconst { diagnostics } = renderToString(${driver}, ${options}, { width: ${size.width}, height: ${size.height} });`;
  }
  return `${imports}\n\nconst diagnostics = [];\nconst result = ${driver}.prepare(${options}, {\n  report: diagnostic => diagnostics.push(diagnostic),\n});`;
}

function renderDiagnosticPage(d, ctx) {
  const ids = reservedIds();
  const md = s => markdownToHtml(s, { ids, link: url => pageLink(url, path.join(pagesDir, 'x.md'), '../', ctx) });
  const index = ctx.diagnostics.indexOf(d);
  const prev = ctx.diagnostics[index - 1];
  const next = ctx.diagnostics[index + 1];
  const how = input => input.size
    ? 'The packed development build reported this diagnostic during server rendering.'
    : 'The packed development build reported this diagnostic through the driver’s preparation sink.';
  const messages = ctx.seen.get(d.code);
  const cases = d.cases ?? [];
  for (const id of ['top', 'what-you-see', 'why', 'how-to-fix', 'minimal-input', 'other-cases', ...cases.map((_, i) => `case-${i + 1}`)]) ids.add(id);
  // The browser test compares each block with the diagnostic reported by the mounted chart.
  const output = i => `<div id="output-${i}">${codeBlock(messages[i].join('\n'), 'text')}</div>`;
  const other = cases.length ? `<h2 id="other-cases">Other inputs that raise it</h2>
${cases.map((c, i) => `<h3 id="case-${i + 1}">${escapeHtml(c.label)}</h3>
${codeBlock(diagnosticInput(c), 'js')}
${output(i + 1)}
${outcomeTable(c, `What this input does: ${c.label}`)}
<p class="small">${how(c)}</p>`).join('\n')}` : '';
  const body = `<p class="crumb"><a href="../diagnostics.html">Diagnostics</a> › ${d.code}</p>
<h1 id="top">${d.code}: ${escapeHtml(d.title)}</h1>
<p><span class="level level-${d.level}">${escapeHtml(d.level)}</span> ${renderInline(levelText(d.level))}</p>
<h2 id="what-you-see">What you see</h2>
${md(d.drawn)}
${output(0)}
<h2 id="why">Why</h2>
${md(d.condition)}
<h2 id="how-to-fix">How to fix it</h2>
${md(d.fix)}
<h2 id="minimal-input">A minimal input that raises it</h2>
${codeBlock(diagnosticInput(d), 'js')}
${outcomeTable(d, 'What the minimal input does')}
<p class="small">${how(d)}</p>
${other}
<nav class="pager" aria-label="Previous and next code">${prev ? `<a rel="prev" href="${prev.code}.html">← ${prev.code}</a>` : '<span></span>'}${next ? `<a rel="next" href="${next.code}.html">${next.code} →</a>` : ''}</nav>`;
  return layout({ title: `${d.code}: ${d.title}`, body, current: 'diagnostics', base: '../', ctx, sourceFile: 'apps/docs/data/diagnostics.mjs' });
}

/** The checked facts of one input: the same ones the tests assert. */
function outcomeTable(input, name) {
  const rows = [
    ...(input.field === undefined ? [] : [['Field', `<code>${escapeHtml(input.field)}</code>`]]),
    ...(input.index === undefined ? [] : [['Index', String(input.index)]]),
    ...(input.count === undefined ? [] : [['Count', String(input.count)]]),
    ['Preparation result', input.rejects === 'always' ? 'Rejected.'
      : input.rejects === 'strict' ? 'Accepted by default. Rejected with <code>strict: true</code>.'
        : 'Accepted, including with <code>strict: true</code>.'],
  ];
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${escapeHtml(name)}"><table><tbody>${rows.map(([k, v]) => `<tr><th scope="row">${k}</th><td>${v}</td></tr>`).join('')}</tbody></table></div>`;
}

function levelText(level) {
  if (level === 'error') return 'The input did not meet a requirement of the chart.';
  if (level === 'warning') return 'The chart may omit values or use a fallback.';
  return 'The chart reports a condition that may affect readability or performance.';
}

// ---------- source pages ----------

function writeSourcePage(outDir, relative, ctx) {
  const text = fs.readFileSync(path.join(repoRoot, relative), 'utf8').replace(/\n$/, '');
  const depth = relative.split('/').length; // source/<relative>.html
  const base = '../'.repeat(depth);
  const numbered = text.split('\n').map((line, i) => `<span class="line" id="L${i + 1}">${escapeHtml(line)}\n</span>`).join('');
  const at = ctx.revision.dirty ? `revision ${ctx.revision.short} with uncommitted changes` : `revision ${ctx.revision.short}`;
  const body = `<p class="crumb">Repository file, as it was at ${escapeHtml(at)} when this site was built</p>
<h1 id="top" class="source-title"><code>${escapeHtml(relative)}</code></h1>
<pre class="source-file" tabindex="0"><code>${numbered}</code></pre>`;
  const file = path.join(outDir, sourcePath(relative));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, layout({ title: relative, body, current: null, base, ctx, sourceFile: relative }));
}

// ---------- layout ----------

function layout({ title, body, current, base, ctx, sourceFile }) {
  const links = () => nav.map(group => `<li><span class="nav-section">${escapeHtml(group.section)}</span><ul>${group.pages.map(p =>
    `<li><a href="${base}${p.page}.html"${p.page === current ? ' aria-current="page"' : ''}>${escapeHtml(p.label)}</a></li>`).join('')}</ul></li>`).join('');
  const at = ctx.revision.dirty ? `${ctx.revision.short} with uncommitted changes` : ctx.revision.short;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} · Axylo</title>
<link rel="icon" href="data:,">
<link rel="stylesheet" href="${base}assets/site.css">
<script src="${base}assets/page.js" defer></script>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<header class="site-header">
<a class="brand" href="${base}index.html">Axylo</a><span class="tagline">Documentation for 1.0</span>
</header>
<details class="nav-mobile"><summary>Pages</summary><nav aria-label="Documentation"><ul class="nav-list">${links()}</ul></nav></details>
<div class="layout">
<nav class="nav-side" aria-label="Documentation"><ul class="nav-list">${links()}</ul></nav>
<main id="main">
<article>
${body}
</article>
<footer class="page-footer"><p>Source of this page: <code>${escapeHtml(sourceFile)}</code>. Built from revision ${escapeHtml(at)}. The live examples run the packed packages (version ${escapeHtml(ctx.version)}, development condition), installed into a clean consumer.</p>${ctx.unchecked.length ? `<p><strong>Not for publishing:</strong> this site was built against a packed library that is not the build of its source (${escapeHtml(ctx.unchecked.join('; '))}).</p>` : ''}</footer>
</main>
</div>
</body>
</html>
`;
}

// ---------- checks ----------

/**
 * Every link in the built site resolves inside it (the deployment root): pages, their anchors (line anchors
 * of source pages included), assets and example pages. No page has two elements with the same id.
 */
export function checkSite(outDir) {
  const problems = [];
  const files = [];
  const walk = dir => {
    for (const f of fs.readdirSync(dir)) {
      const p = path.join(dir, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (f.endsWith('.html')) files.push(p);
    }
  };
  walk(outDir);
  const idsCache = new Map();
  const idsOf = file => {
    if (!idsCache.has(file)) idsCache.set(file, [...fs.readFileSync(file, 'utf8').matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
    return idsCache.get(file);
  };
  for (const file of files) {
    const ids = idsOf(file);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) problems.push(`${path.relative(outDir, file)}: duplicate ids ${[...new Set(dup)].join(', ')}`);
    const html = fs.readFileSync(file, 'utf8');
    for (const m of html.matchAll(/\s(?:href|src)="([^"]+)"/g)) {
      const url = m[1].replace(/&amp;/g, '&');
      if (/^(https:|mailto:|data:)/i.test(url)) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('//')) { problems.push(`${path.relative(outDir, file)} → ${url} (scheme not allowed)`); continue; }
      const [target, hash] = url.split('#');
      const resolved = target === '' ? file : path.resolve(path.dirname(file), decodeURIComponent(target));
      if (!resolved.startsWith(outDir + path.sep)) { problems.push(`${path.relative(outDir, file)} → ${url} (outside the site)`); continue; }
      if (!fs.existsSync(resolved)) { problems.push(`${path.relative(outDir, file)} → ${url}`); continue; }
      if (hash && resolved.endsWith('.html') && !idsOf(resolved).includes(hash)) problems.push(`${path.relative(outDir, file)} → ${url} (no such anchor)`);
    }
  }
  return problems;
}
