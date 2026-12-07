import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build, type BuildOptions } from "esbuild";
import { describe, expect, test } from "vitest";

const packages = ["framework-core", "react", "vue", "svelte", "solid", "preact"];
const bundleOptions = {
  write: false,
  bundle: true,
  format: "esm",
  minify: true,
  external: ["react", "vue", "solid-js", "preact", "preact/hooks", "axylo", "axylo/*", "@axylo/*"],
  logLevel: "silent",
} satisfies BuildOptions;

describe.each(packages)("@axylo/%s", (name) => {
  const packageDir = new URL(`../../${name}/`, import.meta.url);
  const entry = "./src/index.ts";

  test("bundles the source entry as minified ESM under 8 KB", async () => {
    const result = await build({
      ...bundleOptions,
      entryPoints: [fileURLToPath(new URL(entry, packageDir))],
    });

    expect(result.errors).toEqual([]);
    expect(result.outputFiles).toHaveLength(1);
    expect(result.outputFiles[0]!.contents.byteLength).toBeLessThan(8 * 1024);
  });

  test("declares sideEffects: false and tree-shakes a bare import to zero bytes", async () => {
    const manifest = JSON.parse(await readFile(new URL("package.json", packageDir), "utf8"));
    expect(manifest.sideEffects).toBe(false);

    // Resolve the entry locally so the @axylo/* external rule cannot skip it.
    const result = await build({
      ...bundleOptions,
      stdin: {
        contents: `import "${entry}";`,
        resolveDir: fileURLToPath(packageDir),
      },
    });

    expect(result.errors).toEqual([]);
    expect(result.outputFiles).toHaveLength(1);
    expect(result.outputFiles[0]!.contents.byteLength).toBe(0);
  });
});
