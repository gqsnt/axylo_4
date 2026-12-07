import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const workspacePath = (path: string) => fileURLToPath(new URL(path, import.meta.url));

// Unit and property tests run in Node. Browser tests (*.browser.test.ts) drive system Chrome through
// Playwright against the built bundle: run `npm run build` first, then `npm run test:browser`.
export default defineConfig({
  cacheDir: process.env.VITE_CACHE_DIR ?? workspacePath("./.prism-cache/loupe/vite"),
  define: { __DEV__: "true" },
  resolve: {
    // Package imports must resolve inside the test snapshot even when node_modules is shared.
    alias: [
      {
        find: "@axylo/framework-core",
        replacement: workspacePath("./packages/framework-core/src/index.ts"),
      },
      { find: "@axylo/react", replacement: workspacePath("./packages/react/src/index.ts") },
      { find: "@axylo/vue", replacement: workspacePath("./packages/vue/src/index.ts") },
      { find: "@axylo/svelte", replacement: workspacePath("./packages/svelte/src/index.ts") },
      { find: "@axylo/solid", replacement: workspacePath("./packages/solid/src/index.ts") },
      { find: "@axylo/preact", replacement: workspacePath("./packages/preact/src/index.ts") },
      { find: "@axylo/ssr/client", replacement: workspacePath("./packages/ssr/src/client.ts") },
      { find: "@axylo/ssr", replacement: workspacePath("./packages/ssr/src/index.ts") },
      {
        find: "@axylo/web-components",
        replacement: workspacePath("./packages/web-components/src/index.ts"),
      },
      {
        find: "axylo/shell/adopt",
        replacement: workspacePath("./packages/axylo/src/shell/adopt.ts"),
      },
      { find: "axylo/shell", replacement: workspacePath("./packages/axylo/src/shell/index.ts") },
      {
        find: /^axylo\/((?:features|charts)\/.+|cartesian|finance|spatial|hierarchy|stats|sync|export|polar|funnel|flow|network|parallel)$/,
        replacement: workspacePath("./packages/axylo/src/$1.ts"),
      },
      { find: /^axylo$/, replacement: workspacePath("./packages/axylo/src/index.ts") },
    ],
  },
  test: {
    fsModuleCachePath:
      process.env.VITEST_FS_MODULE_CACHE_PATH ?? workspacePath("./.prism-cache/loupe/vitest-fs"),
    include: process.env.AXYLO_BROWSER
      ? ["packages/*/test/**/*.browser.test.ts", "apps/docs/test/**/*.browser.test.ts"]
      : ["packages/*/test/**/*.test.ts", "apps/docs/test/**/*.test.ts"],
    exclude: process.env.AXYLO_BROWSER
      ? ["**/node_modules/**"]
      : ["**/node_modules/**", "**/*.browser.test.ts"],
    // Forked processes with --expose-gc: the store's tests force a collection to check that dropped rows are
    // released, and fail loudly when they cannot.
    pool: "forks",
    execArgv: ["--expose-gc"],
    testTimeout: process.env.AXYLO_BROWSER ? 60000 : 10000,
    fileParallelism: !process.env.AXYLO_BROWSER,
  },
});
