/**
 * Every "Inspect DX" snippet the gallery displays is meant to be copied. This compiles each one, exactly as the catalog
 * holds it, with tsc against the axylo package that npm pack produced and the global setup installed into the npm
 * fixture, under the fixture's strict options. A snippet that drifts from the published types fails here.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { CATALOG } from '../../apps/gallery/catalog';
import { check, fixture, outsideFixture } from './paths';

const root = fixture('npm');
const installed = path.join(root, 'node_modules', 'axylo', 'package.json');
// Inside the fixture so resolution reaches its installed package; .out is ignored by git and by the fixture's own project.
const scratch = fixture('npm', '.out', 'gallery-snippets');
const file = (id: string): string => `snippet-${id}.ts`;

function compile(): ReturnType<typeof check> {
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true });
  // `export {}` makes each file a module so the snippets' top-level `host` constants do not collide.
  for (const entry of CATALOG) fs.writeFileSync(path.join(scratch, file(entry.id)), `${entry.dx}\nexport {};\n`);
  fs.writeFileSync(path.join(scratch, 'tsconfig.json'), JSON.stringify({
    extends: '../../tsconfig.json',
    include: [...CATALOG.map(entry => file(entry.id)), '../../ambient-css.d.ts'],
  }));
  return check(scratch, 'tsconfig.json');
}

describe('gallery Inspect DX snippets compile against the packed axylo types', () => {
  const ready = fs.existsSync(installed);
  const result = ready ? compile() : { status: null, errors: [], files: [] };

  it('the packed package is installed in the npm fixture', () => {
    expect(ready).toBe(true);
  });

  it('resolves axylo to the packed files, not the workspace', () => {
    expect(result.files.some(f => f.includes(`${path.sep}node_modules${path.sep}axylo${path.sep}`))).toBe(true);
    expect(outsideFixture(result.files, root)).toEqual([]);
  });

  it.each(CATALOG.map(entry => [entry.id, entry] as const))('showcase %s compiles as displayed', (id, entry) => {
    expect(entry.dx).toMatch(/^import .* from 'axylo(\/[a-z/-]+)?';$/m);
    expect(result.errors.filter(line => line.includes(file(id)))).toEqual([]);
  });

  it('tsc exits cleanly', () => {
    expect(result.errors).toEqual([]);
    expect(result.status).toBe(0);
  });
});
