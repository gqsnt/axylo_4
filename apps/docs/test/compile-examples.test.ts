import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);
const examples = resolve(import.meta.dirname, "../examples");
const read = (file: string) => readFileSync(file, "utf8");

it("type-checks the docs examples against public source entries", () => {
  const project = resolve(examples, "tsconfig.json");
  const { paths } = JSON.parse(read(project)).compilerOptions;
  const manifest = JSON.parse(read(resolve(examples, "../../../packages/axylo/package.json")));
  for (const specifier of Object.keys(paths)) {
    const subpath = specifier.replace(/^axylo/, ".");
    expect(manifest.exports[subpath]?.types, specifier).toBeDefined();
  }

  const typescript = require.resolve("typescript/package.json");
  const compiler = resolve(dirname(typescript), require(typescript).bin.tsc);
  execFileSync(process.execPath, [compiler, "-p", project, "--noEmit"], {
    stdio: ["ignore", "inherit", "inherit"],
  });
});

it("keeps the README quickstarts identical to their compiled examples", () => {
  const readme = read(resolve(examples, "../../../README.md"));
  for (const name of ["line-defaults", "line-features"]) {
    expect(readme).toContain("```ts\n" + read(resolve(examples, name + ".ts")) + "```");
  }
});
