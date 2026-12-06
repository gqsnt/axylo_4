import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const entry = fileURLToPath(new URL("../src/features/animate.ts", import.meta.url));

describe("w15 animate: bare import is free", () => {
  // A bundler that ignores purity annotations (and package sideEffects) must still drop an unused import:
  // module scope may hold only literals and function definitions, never a call evaluated at load time.
  it("leaves zero bytes when imported for side effects with ignoreAnnotations", async () => {
    const out = await build({
      stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: process.cwd() },
      bundle: true,
      minify: true,
      format: "esm",
      write: false,
      ignoreAnnotations: true,
      logLevel: "silent",
    });
    expect(out.outputFiles[0]!.text.trim()).toBe("");
  });
});
