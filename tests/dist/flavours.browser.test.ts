/**
 * Development-only behaviour, pinned by what each flavour does in a browser:
 * - In development builds (`dist/dev/*`, `axylo.iife.js`), diagnostic messages are populated.
 * - In production builds (`dist/prod/*`, `axylo.iife.min.js`), diagnostic messages are stripped
 *   while `code` and `severity` are still delivered.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';
import { bundle, closeBrowser, drawn, launch, open, startServer, type Server } from './browser';
import { fixture, here } from './paths';

let server: Server;
const pages = path.join(here, 'pages');
let classic = '';
beforeAll(async () => {
  server = await startServer();
  await launch();
  classic = (await bundle({ name: 'flavour-classic', cwd: pages, contents: `import { run } from './flavour';\nrun((window as unknown as { Axylo: Parameters<typeof run>[0] }).Axylo);` })).url;
});
afterAll(async () => { await closeBrowser(); await server?.close(); });

const page = (body: string) =>
  `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>flavour</title><link rel="stylesheet" href="/pages/page.css"><link rel="stylesheet" href="/npm/node_modules/axylo/dist/style.css"></head><body>${body}</body></html>`;

const CORE = {
  'ESM, development condition (dist/dev/index.js)': {
    development: true,
    script: async () => `<script type="module" src="${(await bundle({ name: 'flavour-esm-dev', cwd: fixture('npm'), format: 'esm', conditions: ['development'], allow: [pages], contents: `import * as A from 'axylo';\nimport { run } from ${JSON.stringify(path.join(pages, 'flavour'))};\nrun(A);` })).url}"></script>`,
  },
  'ESM, production condition (dist/prod/index.js)': {
    development: false,
    script: async () => `<script type="module" src="${(await bundle({ name: 'flavour-esm-prod', cwd: fixture('npm'), format: 'esm', conditions: ['production'], allow: [pages], contents: `import * as A from 'axylo';\nimport { run } from ${JSON.stringify(path.join(pages, 'flavour'))};\nrun(A);` })).url}"></script>`,
  },
  'script tag, development (axylo.iife.js)': {
    development: true,
    script: async () => `<script src="/script/node_modules/axylo/dist/axylo.iife.js"></script><script src="${classic}"></script>`,
  },
  'script tag, production (axylo.iife.min.js)': {
    development: false,
    script: async () => `<script src="/script/node_modules/axylo/dist/axylo.iife.min.js"></script><script src="${classic}"></script>`,
  },
};

describe.each(Object.entries(CORE))('%s', (label, flavour) => {
  it(`populates diagnostic messages in development (${flavour.development}) and strips them in production`, async () => {
    const at = `/flavour/${label.replace(/\W+/g, '-')}.html`;
    server.pages.set(at, { html: page(`<div class="chart" id="hinted"></div><div class="chart" id="untitled"></div>${await flavour.script()}`) });
    const w = await open(server);
    await w.page.goto(`${server.origin}${at}`);
    expect((await drawn(w.page, '#hinted')).marks).toBeGreaterThan(0);
    expect((await drawn(w.page, '#untitled')).marks).toBeGreaterThan(0);
    const diagnostics = await w.page.evaluate(() => (window as unknown as { __diagnostics: { code: string; severity: string; message?: string }[] }).__diagnostics);
    const ax199 = diagnostics.find(d => d.code === 'AX199');
    expect(ax199).toBeDefined();
    expect(ax199!.severity).toBe('error');
    if (flavour.development) {
      expect(typeof ax199!.message).toBe('string');
      expect(ax199!.message!.length).toBeGreaterThan(0);
    } else {
      expect(ax199!.message).toBeUndefined();
    }
    expect(w.errors).toEqual([]);
    await w.context.close();
  });
});
