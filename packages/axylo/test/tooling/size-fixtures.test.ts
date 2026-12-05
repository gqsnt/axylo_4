/**
 * Which fixtures scripts/size.mjs measures and when it may skip packing (its header comment): a plain run packs
 * into tests/dist/fixtures, --no-pack measures what is installed there, --fixtures <dir> measures another tree
 * and never packs, and an unpacked run names every package that is not installed instead of failing mid-way.
 */
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error scripts/size.mjs is plain JavaScript without declarations
import * as untyped from '../../../../scripts/size.mjs';

const sizeModule = untyped as {
  fixtureOptions: (args: string[]) => { fixtures: string; pack: boolean; own: boolean };
  fixtureProblems: (fixtures: string) => string[];
};
const { fixtureOptions, fixtureProblems } = sizeModule;

const own = path.resolve(import.meta.dirname, '../../../../tests/dist/fixtures');
/** The packages scripts/pack.mjs publishes, which the size rows import. */
const PUBLISHED = ['axylo', '@axylo/ssr', '@axylo/web-components'];

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A fixtures tree whose npm fixture has `installed` unpacked as real directories with a package.json. */
function fixtures(installed: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'axylo-size-fixtures-'));
  made.push(dir);
  for (const name of installed) {
    const at = path.join(dir, 'npm/node_modules', name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, 'package.json'), JSON.stringify({ name, version: '0.0.0' }));
  }
  return dir;
}

describe('fixtureOptions', () => {
  it('packs into tests/dist/fixtures by default, with or without --check', () => {
    expect(fixtureOptions([])).toEqual({ fixtures: own, pack: true, own: true });
    expect(fixtureOptions(['--check'])).toEqual({ fixtures: own, pack: true, own: true });
  });

  it('measures tests/dist/fixtures as installed with --no-pack', () => {
    expect(fixtureOptions(['--no-pack', '--check'])).toEqual({ fixtures: own, pack: false, own: true });
  });

  it('never packs with --fixtures, in either spelling, and resolves the directory', () => {
    const dir = fixtures([]);
    expect(fixtureOptions(['--check', '--fixtures', dir])).toEqual({ fixtures: dir, pack: false, own: false });
    expect(fixtureOptions([`--fixtures=${dir}`])).toEqual({ fixtures: dir, pack: false, own: false });
    expect(fixtureOptions(['--fixtures', 'some/where'])).toEqual({ fixtures: path.resolve('some/where'), pack: false, own: false });
  });

  it('knows its own fixtures when --fixtures names them', () => {
    expect(fixtureOptions(['--fixtures', own])).toEqual({ fixtures: own, pack: false, own: true });
  });

  it('refuses --fixtures without a directory', () => {
    expect(() => fixtureOptions(['--fixtures'])).toThrow('--fixtures needs a directory');
    expect(() => fixtureOptions(['--fixtures', '--check'])).toThrow('--fixtures needs a directory');
    expect(() => fixtureOptions(['--fixtures='])).toThrow('--fixtures needs a directory');
  });
});

describe('fixtureProblems', () => {
  it('finds nothing wrong when every published package is installed', () => {
    expect(fixtureProblems(fixtures(PUBLISHED))).toEqual([]);
  });

  it('names each package that is not installed, with the path it looked at', () => {
    const dir = fixtures(['axylo']);
    expect(fixtureProblems(dir)).toEqual([
      `@axylo/ssr is not installed at ${path.join(dir, 'npm/node_modules/@axylo/ssr')}`,
      `@axylo/web-components is not installed at ${path.join(dir, 'npm/node_modules/@axylo/web-components')}`,
    ]);
  });

  it('refuses a linked package, which would measure a workspace rather than a tarball', () => {
    const dir = fixtures(['@axylo/ssr', '@axylo/web-components']);
    const elsewhere = fixtures(['axylo']);
    const at = path.join(dir, 'npm/node_modules/axylo');
    fs.symlinkSync(path.join(elsewhere, 'npm/node_modules/axylo'), at);
    expect(fixtureProblems(dir)).toEqual([`${at} is a link, not an installed tarball`]);
  });

  it('refuses an installed directory without a package.json', () => {
    const dir = fixtures(PUBLISHED);
    const at = path.join(dir, 'npm/node_modules/axylo');
    fs.rmSync(path.join(at, 'package.json'));
    expect(fixtureProblems(dir)).toEqual([`${at} has no package.json`]);
  });
});
