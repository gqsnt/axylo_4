/**
 * Development-only diagnostics and stylesheet hints stay out of the production files (spec DX7):
 * `__DEV__` branches in the shell and charts are present in `dist/dev/*` and stripped from
 * `dist/prod/*` and `dist/axylo.iife.min.js`. Read from the packed files the npm fixture installed.
 *
 * Markers are string literals a minifier keeps. Each is first required in the development build,
 * so a rename that made a marker vanish fails here instead of passing.
 */
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fixture } from './paths';

const MARKERS: readonly [string, RegExp][] = [
  ['the dev-only stylesheet hint message', /Import 'axylo\/style\.css' or install the styles\(\) feature/],
  ['the dev-only duplicate feature id message', /collides with the chart handle/],
];

function readDirJs(relDir: string): string {
  const dir = fixture('npm', 'node_modules/axylo/dist', relDir);
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) out.push(fs.readFileSync(full, 'utf8'));
    }
  };
  walk(dir);
  return out.join('\n');
}

const file = (name: string) => fs.readFileSync(fixture('npm', 'node_modules/axylo/dist', name), 'utf8');

describe('development-only diagnostics are absent from the production files', () => {
  const development = readDirJs('dev');
  const production = {
    'prod/*': readDirJs('prod'),
    'axylo.iife.min.js': file('axylo.iife.min.js'),
  };
  for (const [what, marker] of MARKERS) {
    it(what, () => {
      expect(development).toMatch(marker);
      for (const [name, text] of Object.entries(production)) expect(text, name).not.toMatch(marker);
    });
  }
});
