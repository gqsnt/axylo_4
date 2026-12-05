// Keeps the release inventory of THIRD-PARTY-NOTICES.md in step with what the package ships, without packing it.
// tests/dist/licence.test.ts compares the inventory with the packed tarball, which needs npm and so runs late;
// this reads the same answer from package.json "files" and the built dist/, right after the build.
//
//   node scripts/notices.mjs [--check]   exit 0 with one summary line, or 1 with one line per problem
//   node scripts/notices.mjs --write     add the missing rows and drop the stale ones, then check
//
// What ships is every file named in "files", every file beneath a directory named there, and the metadata npm
// always adds. The offline closure check (scripts/check-dist-closure.mjs) already refuses the manifests for
// which that reading would be wrong: patterns, links and ignore files. Only the file list is compared here; the
// origin each row claims stays the business of tests/dist/licence.test.ts.
//
// Importing this file does nothing: it exports the functions below and `runCli(args)`.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

/** The packages the notices cover (the NAMES of tests/dist/licence.test.ts), each with its directory and source. */
export const PACKAGES = { axylo: { dir: 'packages/axylo', src: 'packages/axylo/src' } };

/** What npm packs whatever "files" says, when present. */
const METADATA = ['package.json', 'README.md', 'LICENSE'];
const GLOB = /[*?[\]{}!]/;
/** Chunk names carry a content hash, so the inventory lists them once per flavour (as licence.test.ts reads it). */
const CHUNK = /^(dist\/(?:prod|dev)\/chunks\/)chunk-[A-Z0-9]+\.js$/;
const inventoryName = file => file.replace(CHUNK, '$1chunk-*.js');
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The inventory rows of the notices text: the table lines between `## Release inventory` and the next heading.
 * `line` is the row's index in `text.split('\n')`.
 *
 * @param {string} text
 * @returns {{ pkg: string, file: string, origin: string, license: string, line: number }[]}
 */
export function parseInventory(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(l => /^## Release inventory\s*$/.test(l));
  if (start < 0) return [];
  const rows = [];
  for (let i = start + 1; i < lines.length && !/^## /.test(lines[i]); i++) {
    if (!/^\| `/.test(lines[i])) continue;
    const [pkg, file, origin, license] = lines[i].split('|').slice(1, 5).map(c => c.trim().replace(/^`|`$/g, ''));
    rows.push({ pkg, file, origin, license, line: i });
  }
  return rows;
}

/**
 * The files `pkgDir` ships, as the inventory names them (sorted, chunk hashes folded), read from its "files"
 * allowlist and what is on disk. A directory entry ships what was built into it, so an entry that is not there
 * yet is a problem rather than an empty list.
 *
 * @param {string} pkgDir
 * @returns {{ files: string[], errors: string[] }}
 */
export function shippedFiles(pkgDir) {
  const errors = [];
  const files = new Set();
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  } catch (e) {
    return { files: [], errors: [`package.json: cannot read (${e instanceof Error ? e.message : String(e)})`] };
  }
  if (!Array.isArray(pkg?.files) || pkg.files.length === 0) {
    return { files: [], errors: ['package.json: no "files" allowlist; what npm pack ships cannot be decided without it'] };
  }
  const walk = rel => {
    for (const entry of fs.readdirSync(path.join(pkgDir, rel), { withFileTypes: true })) {
      if (entry.isDirectory()) walk(`${rel}/${entry.name}`);
      // npm pack skips links, so only regular files count
      else if (entry.isFile()) files.add(inventoryName(`${rel}/${entry.name}`));
    }
  };
  for (const entry of pkg.files) {
    if (typeof entry !== 'string' || GLOB.test(entry)) {
      errors.push(`package.json: files entry ${JSON.stringify(entry)} is a pattern this check cannot match exactly; list paths`);
      continue;
    }
    const rel = path.posix.normalize(entry).replace(/^\.\//, '').replace(/\/+$/, '');
    if (rel === '' || rel === '.' || rel === '..' || rel.startsWith('../') || rel.startsWith('/')) {
      errors.push(`package.json: files entry ${JSON.stringify(entry)} leaves the package`);
      continue;
    }
    const st = fs.lstatSync(path.join(pkgDir, rel), { throwIfNoEntry: false });
    if (st === undefined) errors.push(`package.json: files entry ${JSON.stringify(entry)} is not on disk (${rel}); build first`);
    else if (st.isDirectory()) walk(rel);
    else if (st.isFile()) files.add(inventoryName(rel));
    else errors.push(`package.json: files entry ${JSON.stringify(entry)} is neither a file nor a directory, so npm pack skips it`);
  }
  for (const file of METADATA) if (file === 'package.json' || fs.existsSync(path.join(pkgDir, file))) files.add(file);
  return { files: [...files].sort(byCodePoint), errors };
}

/**
 * Compares the inventory of `noticesPath` with what each package ships.
 *
 * @param {{ noticesPath?: string, packages?: Record<string, { dir: string, src: string }>, repoRoot?: string }} [options]
 * @returns {{ ok: boolean, errors: string[], missing: { pkg: string, file: string }[], stale: { pkg: string, file: string }[], shipped: number, rows: number }}
 */
export function checkNotices(options = {}) {
  const repoRoot = options.repoRoot ?? root;
  const packages = options.packages ?? PACKAGES;
  const noticesPath = options.noticesPath ?? path.join(repoRoot, 'THIRD-PARTY-NOTICES.md');
  const where = path.basename(noticesPath);
  const errors = [];
  const missing = [];
  const stale = [];
  let shipped = 0;
  let text;
  try {
    text = fs.readFileSync(noticesPath, 'utf8');
  } catch (e) {
    errors.push(`${where}: cannot read (${e instanceof Error ? e.message : String(e)})`);
    return { ok: false, errors, missing, stale, shipped, rows: 0 };
  }
  const rows = parseInventory(text);
  if (rows.length === 0) errors.push(`${where}: no "## Release inventory" table`);

  const listed = new Map();
  for (const row of rows) {
    const key = `${row.pkg}/${row.file}`;
    if (listed.has(key)) errors.push(`${where}: ${key} is listed twice (lines ${listed.get(key).line + 1} and ${row.line + 1})`);
    else listed.set(key, row);
    if (!(row.pkg in packages)) errors.push(`${where}: line ${row.line + 1} names package ${row.pkg}, which this check does not know`);
  }
  for (const [name, { dir }] of Object.entries(packages)) {
    const r = shippedFiles(path.join(repoRoot, dir));
    for (const e of r.errors) errors.push(`${dir}/${e}`);
    // an unreadable shipped set says nothing about which rows are stale
    if (r.errors.length > 0) continue;
    shipped += r.files.length;
    const ships = new Set(r.files);
    for (const file of r.files) {
      if (listed.has(`${name}/${file}`)) continue;
      missing.push({ pkg: name, file });
      errors.push(`${where}: no inventory row for ${name}/${file}, which ${dir}/package.json "files" ships; add it (node scripts/notices.mjs --write)`);
    }
    for (const row of rows) {
      if (row.pkg !== name || ships.has(row.file)) continue;
      // a duplicate row is one stale entry, already reported above
      if (stale.some(s => s.pkg === name && s.file === row.file)) continue;
      stale.push({ pkg: name, file: row.file });
      errors.push(`${where}: line ${row.line + 1} lists ${name}/${row.file}, which ${dir} does not ship; remove it (node scripts/notices.mjs --write)`);
    }
  }
  return { ok: errors.length === 0, errors, missing, stale, shipped, rows: rows.length };
}

/**
 * The origin a new row can claim without a person deciding it, or null. A declaration is emitted from the source
 * file of the same path, which must exist; JavaScript in dist/ is built from the package's source. A stylesheet
 * or anything else has an origin only its author knows.
 */
function derivedOrigin(repoRoot, { src }, file) {
  if (METADATA.includes(file)) return 'package metadata';
  const declaration = /^dist\/(.+)\.d\.ts$/.exec(file);
  if (declaration) {
    const source = `${src}/${declaration[1]}.ts`;
    return fs.existsSync(path.join(repoRoot, source)) ? `emitted from \`${source}\`` : null;
  }
  if (/^dist\/.+\.js$/.test(file)) return `built from \`${src}\``;
  return null;
}

/**
 * Rewrites the inventory table: rows for files that no longer ship go, rows for newly shipped files are added
 * where their origin can be derived, and every other row keeps its text. Rows are ordered as the table already
 * is (metadata first, then by path). Returns the new text, or the problems that stop the rewrite.
 *
 * @param {{ noticesPath?: string, packages?: Record<string, { dir: string, src: string }>, repoRoot?: string }} [options]
 * @returns {{ text: string | null, errors: string[], added: string[], removed: string[] }}
 */
export function rewriteInventory(options = {}) {
  const repoRoot = options.repoRoot ?? root;
  const packages = options.packages ?? PACKAGES;
  const noticesPath = options.noticesPath ?? path.join(repoRoot, 'THIRD-PARTY-NOTICES.md');
  const where = path.basename(noticesPath);
  const errors = [];
  const added = [];
  const removed = [];
  const text = fs.readFileSync(noticesPath, 'utf8');
  const lines = text.split('\n');
  const rows = parseInventory(text);
  if (rows.length === 0) return { text: null, errors: [`${where}: no "## Release inventory" table to rewrite`], added, removed };
  const first = rows[0].line;
  const last = rows[rows.length - 1].line;
  if (last - first + 1 !== rows.length) {
    return { text: null, errors: [`${where}: the inventory rows are not one unbroken table (lines ${first + 1} to ${last + 1}); tidy it by hand first`], added, removed };
  }

  const out = [];
  for (const [name, pkg] of Object.entries(packages)) {
    const r = shippedFiles(path.join(repoRoot, pkg.dir));
    if (r.errors.length > 0) {
      for (const e of r.errors) errors.push(`${pkg.dir}/${e}`);
      continue;
    }
    const kept = new Map();
    for (const row of rows) {
      if (row.pkg !== name) continue;
      if (r.files.includes(row.file) && !kept.has(row.file)) kept.set(row.file, lines[row.line]);
      else removed.push(`${name}/${row.file}`);
    }
    const order = (a, b) => {
      const ma = METADATA.indexOf(a);
      const mb = METADATA.indexOf(b);
      if (ma >= 0 || mb >= 0) return ma >= 0 && mb >= 0 ? ma - mb : ma >= 0 ? -1 : 1;
      return byCodePoint(a, b);
    };
    for (const file of [...r.files].sort(order)) {
      const existing = kept.get(file);
      if (existing !== undefined) {
        out.push(existing);
        continue;
      }
      const origin = derivedOrigin(repoRoot, pkg, file);
      if (origin === null) {
        errors.push(`${where}: ${name}/${file} ships, and its origin cannot be derived; write its row by hand`);
        continue;
      }
      added.push(`${name}/${file}`);
      out.push(`| \`${name}\` | \`${file}\` | ${origin} | MIT |`);
    }
  }
  for (const row of rows) if (!(row.pkg in packages)) errors.push(`${where}: line ${row.line + 1} names package ${row.pkg}, which this check does not know`);
  if (errors.length > 0) return { text: null, errors, added, removed };
  return { text: [...lines.slice(0, first), ...out, ...lines.slice(last + 1)].join('\n'), errors, added, removed };
}

/**
 * The command line as a function, returning the exit code.
 *
 * @param {string[]} args the arguments after the script name
 * @param {{ log?: (line: string) => void, error?: (line: string) => void, noticesPath?: string, packages?: Record<string, { dir: string, src: string }>, repoRoot?: string }} [io]
 * @returns {0 | 1}
 */
export function runCli(args, io = {}) {
  const log = io.log ?? console.log;
  const error = io.error ?? console.error;
  const unknown = args.filter(a => a !== '--check' && a !== '--write');
  if (unknown.length > 0 || (args.includes('--check') && args.includes('--write'))) {
    error('usage: node scripts/notices.mjs [--check | --write]');
    return 1;
  }
  const options = { noticesPath: io.noticesPath, packages: io.packages, repoRoot: io.repoRoot };
  if (args.includes('--write')) {
    const w = rewriteInventory(options);
    if (w.text === null) {
      error(`notices not written: ${w.errors.length} problem${w.errors.length === 1 ? '' : 's'}`);
      for (const e of w.errors) error(`  ${e}`);
      return 1;
    }
    const target = options.noticesPath ?? path.join(options.repoRoot ?? root, 'THIRD-PARTY-NOTICES.md');
    if (w.added.length + w.removed.length > 0) fs.writeFileSync(target, w.text);
    for (const f of w.added) log(`added ${f}`);
    for (const f of w.removed) log(`removed ${f}`);
  }
  const r = checkNotices(options);
  if (r.ok) {
    log(`notices ok: ${r.rows} inventory rows match the ${r.shipped} shipped files`);
    return 0;
  }
  error(`notices check failed: ${r.errors.length} problem${r.errors.length === 1 ? '' : 's'}`);
  for (const e of r.errors) error(`  ${e}`);
  return 1;
}

if (path.resolve(process.argv[1] ?? '') === import.meta.filename) process.exitCode = runCli(process.argv.slice(2));
