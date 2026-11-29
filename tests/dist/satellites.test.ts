/**
 * Packed satellite package hygiene & Node-only @axylo/ssr verification:
 * verifies @axylo/geo, @axylo/ssr, and @axylo/web-components directly from
 * the offline-installed tarballs in tests/dist/fixtures/npm.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { fixture, packed } from './paths';

const SATELLITES = ['@axylo/geo', '@axylo/ssr', '@axylo/web-components'] as const;

describe('packed satellite packages (@axylo/geo, @axylo/ssr, @axylo/web-components)', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(packed, 'manifest.json'), 'utf8')) as {
    packages: Record<string, { tarball: string; files: string[] }>;
  };

  for (const name of SATELLITES) {
    it(`${name}: clean tarball (zero runtime deps, MIT LICENSE, README, no src/test leaks)`, () => {
      const entry = manifest.packages[name];
      expect(entry, `${name} in pack manifest`).toBeDefined();
      if (!entry) throw new Error(`${name} missing from manifest`);
      const installedDir = fixture('npm', 'node_modules', name);
      const pkg = JSON.parse(fs.readFileSync(path.join(installedDir, 'package.json'), 'utf8')) as {
        name: string;
        license?: string;
        sideEffects?: boolean;
        dependencies?: Record<string, string>;
        peerDependencies?: Record<string, string>;
        exports?: Record<string, unknown>;
      };

      expect(pkg.name).toBe(name);
      expect(pkg.license).toBe('MIT');
      expect(pkg.sideEffects).toBe(false);
      expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
      expect(Object.keys(pkg.peerDependencies ?? {})).toEqual(['axylo']);
      expect(entry.files).toContain('LICENSE');
      expect(entry.files).toContain('README.md');
      expect(entry.files.some(f => f.startsWith('src/') || f.startsWith('test/') || f.includes('.test.'))).toBe(false);
      expect(entry.files.some(f => f.startsWith('dist/prod/'))).toBe(true);
      expect(entry.files.some(f => f.startsWith('dist/dev/'))).toBe(true);
      expect(entry.files.some(f => f.endsWith('.d.ts'))).toBe(true);
    });
  }

  it('@axylo/ssr executes in pure Node from the packed tarball with zero DOM globals and zero inline styles', () => {
    const script = `
      import { renderToString, renderCompactToString } from '@axylo/ssr';
      import { lineDriver } from 'axylo/charts/line';
      import { choroplethDriver } from '@axylo/geo/choropleth';
      const topo = {
        type: 'Topology',
        arcs: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
        objects: { regions: { type: 'GeometryCollection', geometries: [{ type: 'Polygon', id: 'A', properties: { name: 'Alpha' }, arcs: [[0]] }] } },
      };
      const lineOut = renderToString(lineDriver, { label: 'SSR Line', data: { x: [1, 2, 3], series: [{ name: 'S', values: [10, 20, 15] }] } }, { width: 400, height: 220, idPrefix: 'ssr1', includeTable: true });
      const geoOut = renderToString(choroplethDriver, { label: 'SSR Map', topology: topo, object: 'regions', values: { A: 42 } }, { width: 400, height: 220, idPrefix: 'ssr2' });
      const compactHtml = renderCompactToString({ label: 'Spark', values: [1, 4, 2, 5], width: 120, height: 32 });
      console.log(JSON.stringify({
        hasGlobalDoc: typeof document !== 'undefined',
        lineHtml: lineOut.html,
        geoHtml: geoOut.html,
        compactHtml,
        lineStyleAttr: /\\sstyle=/.test(lineOut.html),
        geoStyleAttr: /\\sstyle=/.test(geoOut.html),
        compactStyleAttr: /\\sstyle=/.test(compactHtml),
      }));
    `;
    const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
      cwd: fixture('npm'),
      encoding: 'utf8',
    });
    const parsed = JSON.parse(out.trim()) as {
      hasGlobalDoc: boolean;
      lineHtml: string;
      geoHtml: string;
      compactHtml: string;
      lineStyleAttr: boolean;
      geoStyleAttr: boolean;
      compactStyleAttr: boolean;
    };
    expect(parsed.hasGlobalDoc).toBe(false);
    expect(parsed.lineHtml).toContain('data-axylo-ssr="1"');
    expect(parsed.lineHtml).toContain('<svg');
    expect(parsed.lineHtml).toContain('<table');
    expect(parsed.geoHtml).toContain('data-axylo-ssr="1"');
    expect(parsed.geoHtml).toContain('<svg');
    expect(parsed.compactHtml).toContain('axylo-compact');
    expect(parsed.lineStyleAttr).toBe(false);
    expect(parsed.geoStyleAttr).toBe(false);
    expect(parsed.compactStyleAttr).toBe(false);
  });
});
