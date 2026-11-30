// Node-only config for the gallery's own tests (the root config does not include apps/gallery):
// `npx vitest run --config apps/gallery/vitest.config.ts`. Aliases point the public package names at the
// workspace sources, as tsconfig.json does for the type checker.
import path from 'node:path';
import { defineConfig } from 'vitest/config';

const root = path.resolve(import.meta.dirname, '../..');
export default defineConfig({
  define: { __DEV__: 'true', __BENCH__: 'false' },
  resolve: {
    alias: [
      { find: /^axylo$/, replacement: path.join(root, 'packages/axylo/src/index.ts') },
      { find: /^axylo\/shell$/, replacement: path.join(root, 'packages/axylo/src/shell/index.ts') },
      { find: /^axylo\/(.+)$/, replacement: path.join(root, 'packages/axylo/src/$1.ts') },
      { find: /^@axylo\/geo$/, replacement: path.join(root, 'packages/geo/src/index.ts') },
      { find: /^@axylo\/geo\/(.+)$/, replacement: path.join(root, 'packages/geo/src/$1.ts') },
      { find: /^@axylo\/ssr$/, replacement: path.join(root, 'packages/ssr/src/index.ts') },
      { find: /^@axylo\/ssr\/(.+)$/, replacement: path.join(root, 'packages/ssr/src/$1.ts') },
      { find: /^@axylo\/web-components$/, replacement: path.join(root, 'packages/web-components/src/index.ts') },
    ],
  },
  test: { root, include: ['apps/gallery/test/**/*.test.ts'], exclude: ['**/node_modules/**'], pool: 'forks' },
});
