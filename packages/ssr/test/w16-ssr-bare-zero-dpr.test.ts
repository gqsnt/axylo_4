// 1. `@axylo/ssr` declares `sideEffects: false`, but a bundler that ignores that flag and pure annotations still
//    keeps every top-level call. A bare import of the server code must leave nothing of it behind.
// 2. `renderCompactToString` takes the same client-hint ratio as `renderToString` (`Number(headers['sec-ch-dpr'])`),
//    which is NaN when the header is absent and any number a client sends otherwise. A ratio that is not a finite
//    positive number is read as 1, as `renderToString` already does.
import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { renderCompactToString } from "../src/index.js";
import { SVG_NS } from "../src/vdom.js";

const here = fileURLToPath(new URL(".", import.meta.url));

async function bareImport(entry: string): Promise<string> {
  const result = await build({
    stdin: { contents: `import ${JSON.stringify(entry)};`, resolveDir: here },
    bundle: true,
    write: false,
    format: "esm",
    minify: true,
    ignoreAnnotations: true,
    external: ["axylo", "axylo/*"],
    logLevel: "silent",
  });
  return result.outputFiles[0]!.text;
}

// An import of an external peer is the peer's code, kept because the peer is not side-effect free to the bundler.
const withoutPeerImports = (code: string): string =>
  code.replace(/import\s*(?:\{[^}]*\}\s*from\s*)?"axylo[^"]*";?/g, "").trim();

describe("@axylo/ssr bare import with ignoreAnnotations", () => {
  it("vdom.ts emits zero bytes", async () => {
    expect(await bareImport("../src/vdom.ts")).toBe("");
  });

  it("index.ts emits no @axylo/ssr statements", async () => {
    expect(withoutPeerImports(await bareImport("../src/index.ts"))).toBe("");
  });
});

describe("renderCompactToString with a degenerate dpr", () => {
  const options = { values: [3, 1, 4, 1, 5], width: 120, height: 32, label: "Load" };
  const baseline = renderCompactToString(options, { dpr: 1 });

  it("baseline is a standalone SVG", () => {
    expect(baseline.startsWith("<svg")).toBe(true);
    expect(baseline).toContain(`xmlns="${SVG_NS}"`);
    expect(baseline.endsWith("</svg>")).toBe(true);
  });

  for (const dpr of [Number.NaN, 0, -2, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    it(`dpr ${dpr} renders as dpr 1`, () => {
      let svg = "";
      expect(() => {
        svg = renderCompactToString(options, { dpr });
      }).not.toThrow();
      expect(svg).not.toMatch(/NaN|Infinity/);
      expect(svg).toBe(baseline);
    });
  }
});
