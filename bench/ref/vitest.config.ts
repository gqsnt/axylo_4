import { defineConfig } from "vitest/config";

export default defineConfig({
  define: { __DEV__: "true" },
  test: { include: ["bench/ref/test/*.test.mjs", "bench/ref/report/*.test.mjs"] },
});
