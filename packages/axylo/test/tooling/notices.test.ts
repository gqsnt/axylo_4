/**
 * The offline notices check (scripts/notices.mjs) on synthetic repositories: the release inventory of
 * THIRD-PARTY-NOTICES.md must list exactly what package.json "files" ships. The expected problems come from the
 * files and rows written into each fixture, not from running the checker.
 */
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error scripts/notices.mjs is plain JavaScript without declarations
import * as untyped from '../../../../scripts/notices.mjs';

interface Options { repoRoot?: string; noticesPath?: string }
interface Io extends Options { log?: (line: string) => void; error?: (line: string) => void }
const noticesModule = untyped as {
  checkNotices: (options?: Options) => { ok: boolean; errors: string[]; missing: { pkg: string; file: string }[]; stale: { pkg: string; file: string }[]; shipped: number; rows: number };
  parseInventory: (text: string) => { pkg: string; file: string; origin: string; license: string; line: number }[];
  rewriteInventory: (options?: Options) => { text: string | null; errors: string[]; added: string[]; removed: string[] };
  runCli: (args: string[], io?: Io) => number;
  shippedFiles: (pkgDir: string) => { files: string[]; errors: string[] };
};
const { checkNotices, parseInventory, rewriteInventory, runCli, shippedFiles } = noticesModule;

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

type Files = Record<string, string>;

/** Writes a repository: every file of `files`, relative to its root. */
function repository(files: Files): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axylo-notices-'));
  made.push(dir);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  return dir;
}

const row = (file: string, origin: string) => `| \`axylo\` | \`${file}\` | ${origin} | MIT |`;
const notices = (rows: string[]) => ['# Third-party notices', '', '## Release inventory', '', '| Package | File | Origin | License |', '|---|---|---|---|', ...rows, '', 'How the origins are checked.', '', '## Notices', '', 'None.', ''].join('\n');

const BUILT = 'built from `packages/axylo/src`';
const ROWS = [
  row('package.json', 'package metadata'),
  row('README.md', 'package metadata'),
  row('LICENSE', 'package metadata'),
  row('dist/axylo.css', 'generated from `packages/axylo/src/theme/css.ts`'),
  row('dist/charts/line.d.ts', 'emitted from `packages/axylo/src/charts/line.ts`'),
  row('dist/index.d.ts', 'emitted from `packages/axylo/src/index.ts`'),
  row('dist/prod/chunks/chunk-*.js', BUILT),
  row('dist/prod/index.js', BUILT),
];
/** A package shaped like Axylo's: named files, a directory of declarations, and a flavour with hashed chunks. */
const REPO: Files = {
  'packages/axylo/package.json': JSON.stringify({ name: 'axylo', files: ['dist/prod', 'dist/axylo.css', 'dist/index.d.ts', 'dist/charts'] }),
  'packages/axylo/README.md': '# axylo\n',
  'packages/axylo/LICENSE': 'MIT License\n',
  'packages/axylo/dist/axylo.css': '.axylo{}',
  'packages/axylo/dist/index.d.ts': 'export {};\n',
  'packages/axylo/dist/charts/line.d.ts': 'export {};\n',
  'packages/axylo/dist/prod/index.js': 'export{};',
  'packages/axylo/dist/prod/chunks/chunk-AB12CD34.js': 'export{};',
  'packages/axylo/dist/prod/chunks/chunk-EF56GH78.js': 'export{};',
  // tsc emits a declaration for every source file; this one is on disk but outside "files", so it does not ship
  'packages/axylo/dist/core/contracts.d.ts': 'export {};\n',
  'packages/axylo/src/index.ts': 'export {};\n',
  'packages/axylo/src/charts/line.ts': 'export {};\n',
  'packages/axylo/src/charts/area.ts': 'export {};\n',
  'THIRD-PARTY-NOTICES.md': notices(ROWS),
};

describe('shippedFiles', () => {
  it('lists named files, the files beneath named directories and the metadata, with chunk hashes folded', () => {
    const r = shippedFiles(path.join(repository(REPO), 'packages/axylo'));
    expect(r.errors).toEqual([]);
    expect(r.files).toEqual([
      'LICENSE', 'README.md', 'dist/axylo.css', 'dist/charts/line.d.ts', 'dist/index.d.ts', 'dist/prod/chunks/chunk-*.js', 'dist/prod/index.js', 'package.json',
    ]);
  });

  it('reports a files entry that is not built yet, and a pattern it cannot match', () => {
    const files = { ...REPO, 'packages/axylo/package.json': JSON.stringify({ files: ['dist/dev', 'dist/*.d.ts', 'dist/index.d.ts'] }) };
    expect(shippedFiles(path.join(repository(files), 'packages/axylo')).errors).toEqual([
      'package.json: files entry "dist/dev" is not on disk (dist/dev); build first',
      'package.json: files entry "dist/*.d.ts" is a pattern this check cannot match exactly; list paths',
    ]);
  });
});

describe('checkNotices', () => {
  it('accepts an inventory that lists exactly the shipped files', () => {
    const r = checkNotices({ repoRoot: repository(REPO) });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    // the eight rows above; the two chunks share one row
    expect(r.rows).toBe(8);
    expect(r.shipped).toBe(8);
  });

  it('fails on a newly shipped declaration that has no row, naming the file', () => {
    const r = checkNotices({ repoRoot: repository({ ...REPO, 'packages/axylo/dist/charts/area.d.ts': 'export {};\n' }) });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual([{ pkg: 'axylo', file: 'dist/charts/area.d.ts' }]);
    expect(r.errors).toEqual([
      'THIRD-PARTY-NOTICES.md: no inventory row for axylo/dist/charts/area.d.ts, which packages/axylo/package.json "files" ships; add it (node scripts/notices.mjs --write)',
    ]);
  });

  it('fails on a row for a file that no longer ships, naming its line', () => {
    const files = { ...REPO };
    // dist/prod keeps its chunks, so the directory is still built and only this file is gone
    delete files['packages/axylo/dist/prod/index.js'];
    const r = checkNotices({ repoRoot: repository(files) });
    expect(r.stale).toEqual([{ pkg: 'axylo', file: 'dist/prod/index.js' }]);
    // six lines precede the table rows (title, blank, heading, blank, two header lines); this row is the eighth
    expect(r.errors).toEqual([
      'THIRD-PARTY-NOTICES.md: line 14 lists axylo/dist/prod/index.js, which packages/axylo does not ship; remove it (node scripts/notices.mjs --write)',
    ]);
  });

  it('fails on a file listed twice', () => {
    const r = checkNotices({ repoRoot: repository({ ...REPO, 'THIRD-PARTY-NOTICES.md': notices([...ROWS, ROWS[5]!]) }) });
    expect(r.errors).toEqual(['THIRD-PARTY-NOTICES.md: axylo/dist/index.d.ts is listed twice (lines 12 and 15)']);
  });

  it('does not call rows stale when the package is not built, and says to build', () => {
    const files = Object.fromEntries(Object.entries(REPO).filter(([f]) => !f.startsWith('packages/axylo/dist/')));
    const r = checkNotices({ repoRoot: repository(files) });
    expect(r.ok).toBe(false);
    expect(r.stale).toEqual([]);
    expect(r.errors).toContain('packages/axylo/package.json: files entry "dist/prod" is not on disk (dist/prod); build first');
  });

  it('fails when the notices have no inventory table', () => {
    const r = checkNotices({ repoRoot: repository({ ...REPO, 'THIRD-PARTY-NOTICES.md': '# Third-party notices\n\nNone.\n' }) });
    expect(r.errors).toContain('THIRD-PARTY-NOTICES.md: no "## Release inventory" table');
  });
});

describe('parseInventory', () => {
  it('reads the rows of the inventory section only', () => {
    const text = `${notices(ROWS.slice(0, 1))}\n| \`axylo\` | \`dist/later.js\` | ${BUILT} | MIT |\n`;
    expect(parseInventory(text)).toEqual([{ pkg: 'axylo', file: 'package.json', origin: 'package metadata', license: 'MIT', line: 6 }]);
  });
});

describe('rewriteInventory and --write', () => {
  it('adds a declaration and a script in path order, drops a stale row and keeps every other line as written', () => {
    const files: Files = { ...REPO, 'packages/axylo/dist/charts/area.d.ts': 'export {};\n', 'packages/axylo/dist/prod/sync.js': 'export{};' };
    delete files['packages/axylo/dist/axylo.css'];
    files['packages/axylo/package.json'] = JSON.stringify({ name: 'axylo', files: ['dist/prod', 'dist/index.d.ts', 'dist/charts'] });
    const root = repository(files);
    const r = rewriteInventory({ repoRoot: root });
    expect(r.errors).toEqual([]);
    expect(r.added).toEqual(['axylo/dist/charts/area.d.ts', 'axylo/dist/prod/sync.js']);
    expect(r.removed).toEqual(['axylo/dist/axylo.css']);
    expect(r.text).toBe(notices([
      ROWS[0]!, ROWS[1]!, ROWS[2]!,
      row('dist/charts/area.d.ts', 'emitted from `packages/axylo/src/charts/area.ts`'),
      ROWS[4]!, ROWS[5]!, ROWS[6]!, ROWS[7]!,
      row('dist/prod/sync.js', BUILT),
    ]));

    const out: string[] = [];
    const err: string[] = [];
    expect(runCli(['--write'], { repoRoot: root, log: l => out.push(l), error: l => err.push(l) })).toBe(0);
    expect(err).toEqual([]);
    expect(out).toEqual([
      'added axylo/dist/charts/area.d.ts', 'added axylo/dist/prod/sync.js', 'removed axylo/dist/axylo.css',
      // the eight rows, two added and one removed
      'notices ok: 9 inventory rows match the 9 shipped files',
    ]);
    expect(fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')).toBe(r.text);
  });

  it('refuses to invent an origin for a stylesheet or for a declaration without a source file, and writes nothing', () => {
    const files = { ...REPO, 'packages/axylo/dist/charts/ghost.d.ts': 'export {};\n', 'packages/axylo/dist/prod/extra.css': '.x{}' };
    const root = repository(files);
    const err: string[] = [];
    expect(runCli(['--write'], { repoRoot: root, log: () => {}, error: l => err.push(l) })).toBe(1);
    expect(err).toEqual([
      'notices not written: 2 problems',
      '  THIRD-PARTY-NOTICES.md: axylo/dist/charts/ghost.d.ts ships, and its origin cannot be derived; write its row by hand',
      '  THIRD-PARTY-NOTICES.md: axylo/dist/prod/extra.css ships, and its origin cannot be derived; write its row by hand',
    ]);
    expect(fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')).toBe(REPO['THIRD-PARTY-NOTICES.md']);
  });
});

describe('the scripts/notices.mjs command line', () => {
  const run = (root: string, ...args: string[]) => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const status = runCli(args, { repoRoot: root, log: l => stdout.push(l), error: l => stderr.push(l) });
    return { status, stdout, stderr };
  };

  it('exits 0 with one summary line when the inventory matches, with --check or without', () => {
    const root = repository(REPO);
    for (const args of [[], ['--check']]) {
      expect(run(root, ...args)).toEqual({ status: 0, stdout: ['notices ok: 8 inventory rows match the 8 shipped files'], stderr: [] });
    }
  });

  it('exits 1 with one line per problem, and changes nothing', () => {
    const root = repository({ ...REPO, 'packages/axylo/dist/charts/area.d.ts': 'export {};\n' });
    const r = run(root, '--check');
    expect(r.status).toBe(1);
    expect(r.stdout).toEqual([]);
    expect(r.stderr).toEqual([
      'notices check failed: 1 problem',
      '  THIRD-PARTY-NOTICES.md: no inventory row for axylo/dist/charts/area.d.ts, which packages/axylo/package.json "files" ships; add it (node scripts/notices.mjs --write)',
    ]);
    expect(fs.readFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), 'utf8')).toBe(REPO['THIRD-PARTY-NOTICES.md']);
  });

  it('refuses arguments it does not know', () => {
    expect(run(repository(REPO), '--fix')).toEqual({ status: 1, stdout: [], stderr: ['usage: node scripts/notices.mjs [--check | --write]'] });
  });
});

describe('the real THIRD-PARTY-NOTICES.md', () => {
  // Runs only when a build has left packages/axylo/dist in place (as ./tools/loupe verify does); without one the
  // directories in "files" cannot be listed.
  const built = fs.existsSync(path.resolve(import.meta.dirname, '../../dist/prod'));
  it.skipIf(!built)('lists exactly what packages/axylo ships', () => {
    expect(checkNotices().errors).toEqual([]);
  });
});
