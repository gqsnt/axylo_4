/**
 * What the tarballs contain against what their package.json promises (plan M7). Expected files are derived
 * from the packed package.json (`exports`, `types`, `files`), from the declarations those entries import,
 * and from the documented script-tag files; anything else in the tarball is reported.
 */
import sizeCaps from "../../scripts/size-caps.json" with { type: "json" };
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { build } from "esbuild";
import { gzipSync } from "node:zlib";
import {
  exportTargets,
  fixture,
  fixtureGuard,
  installed,
  manifest,
  packedJson,
  repo,
} from "./paths";

const { gzip9Bytes, testGzip9Bytes } = sizeCaps;

type Name = "axylo";
const NAMES: Name[] = ["axylo"];

/** npm adds these whatever `files` says. */
const ALWAYS = ["package.json", "README.md", "LICENSE"];
/**
 * The script-tag flavours (plan 1.6: a development and a production file; examples/first-chart/script.html
 * loads the production one). They are not in `exports`, because a bundler never imports them.
 */
const SCRIPT_TAG: Record<Name, string[]> = {
  axylo: ["dist/axylo.iife.js", "dist/axylo.iife.min.js"],
};

const strip = (p: string): string => p.replace(/^\.\//, "");

/** Declaration files reachable from `entry` through relative imports, and the bare specifiers they import. */
const M1B1 = [
  "charts/line",
  "features/tooltip",
  "features/zoom",
  "features/stream",
  "features/time",
  "features/rows",
];
// M1-B2: the hierarchy pilot charts.
const M1B2 = ["charts/treemap", "charts/sunburst"];
const M2A = [
  "charts/area",
  "charts/bar",
  "charts/histogram",
  "charts/scatter",
  "charts/donut",
  "charts/pie",
] as const;
const M2B1 = ["charts/cartesian"] as const;
const M2B2 = ["charts/candlestick", "charts/heatmap", "charts/bubble"] as const;
const E1A = ["charts/waterfall", "charts/lollipop", "charts/dumbbell", "charts/slope", "charts/calendar"] as const;
const E1B = ["charts/radar", "charts/polar-bar", "charts/gauge", "charts/bullet", "charts/funnel"] as const;
const E2A = ["charts/sankey", "charts/chord"] as const;
const E2B = ["charts/tree", "charts/graph"] as const;
const E2C = ["charts/parallel"] as const;
const C15 = ["charts/boxplot", "charts/violin", "charts/ridgeline", "charts/horizon"] as const;
const S1 = ["charts/compact", "charts/line-base", "features/regular-x", "features/crosshair", "features/brush", "features/chrome"];
// UX polish: the tooltip + crosshair preset.
const UX = ["features/interactive", "features/animate", "features/external-css"];
const BARRELS = [
  "index",
  "cartesian",
  "finance",
  "spatial",
  "hierarchy",
  "stats",
  "sync",
  "export",
  "polar",
  "funnel",
  "flow",
  "network",
  "parallel",
];
const VNEXT = [...BARRELS, "shell", "shell/adopt", "features/styles", ...M1B1, ...M1B2, ...M2A, ...M2B1, ...M2B2, ...E1A, ...E1B, ...E2A, ...E2B, ...E2C, ...C15, ...S1, ...UX];

/** Relative .js modules reachable under `tree` (`dist/prod` or `dist/dev`) from the listed vNext entries. */
function jsClosure(
  name: Name,
  tree: "dist/prod" | "dist/dev",
  entries: readonly string[],
): { files: Set<string>; missing: string[] } {
  const files = new Set<string>();
  const missing: string[] = [];
  const queue = entries.map((e) => `${tree}/${e}.js`);
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    const abs = installed(name, file);
    if (!fs.existsSync(abs)) {
      missing.push(file);
      continue;
    }
    files.add(file);
    const text = fs.readFileSync(abs, "utf8");
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/g)) {
      const spec = m[1]!;
      if (!spec.startsWith(".")) continue;
      const resolved = path.posix.join(path.posix.dirname(file), spec);
      if (resolved.startsWith(`${tree}/`) && resolved.endsWith(".js")) queue.push(resolved);
    }
  }
  return { files, missing };
}

function declarationClosure(
  name: Name,
  entry: string,
): { files: Set<string>; bare: Set<string>; missing: string[] } {
  const files = new Set<string>();
  const bare = new Set<string>();
  const missing: string[] = [];
  const queue = [entry];
  while (queue.length) {
    const file = queue.pop()!;
    if (files.has(file)) continue;
    const abs = installed(name, file);
    if (!fs.existsSync(abs)) {
      missing.push(file);
      continue;
    }
    files.add(file);
    const text = fs.readFileSync(abs, "utf8");
    for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*)['"]([^'"]+)['"]/g)) {
      const spec = m[1]!;
      if (!spec.startsWith(".")) {
        bare.add(spec);
        continue;
      }
      const base = path.posix.join(path.posix.dirname(file), spec).replace(/\.(js|d\.ts|ts)$/, "");
      const candidates = [`${base}.d.ts`, `${base}/index.d.ts`];
      queue.push(candidates.find((c) => fs.existsSync(installed(name, c))) ?? candidates[0]!);
    }
  }
  return { files, bare, missing };
}

describe.each(NAMES)("%s tarball", (name) => {
  const pkg = packedJson(name);
  const files = manifest().packages[name].files;

  it("is the workspace package.json, unchanged by packing", () => {
    const workspace = JSON.parse(
      fs.readFileSync(path.join(repo, manifest().packages[name].directory, "package.json"), "utf8"),
    );
    expect(pkg).toEqual(workspace);
    expect(pkg.version).toBe("0.0.0");
  });

  it("contains every file its exports map names, under every condition", () => {
    const targets = exportTargets(pkg.exports);
    expect(targets.length).toBeGreaterThan(0);
    for (const { subpath, condition, target } of targets) {
      expect(files, `exports["${subpath}"].${condition} → ${target}`).toContain(strip(target));
    }
  });

  it("contains its top-level types, main and module entries, where declared", () => {
    for (const field of ["types", "main", "module"] as const) {
      const value = (pkg as unknown as Record<string, string | undefined>)[field];
      if (value !== undefined) expect(files, `${field}: ${value}`).toContain(strip(value));
    }
  });

  it('matches at least one shipped file with each "files" entry', () => {
    expect(pkg.files?.length ?? 0).toBeGreaterThan(0);
    for (const entry of pkg.files ?? []) {
      const e = strip(entry).replace(/\/$/, "");
      expect(
        files.some((f) => f === e || f.startsWith(`${e}/`)),
        `files entry ${entry}`,
      ).toBe(true);
    }
  });

  it("ships a README and the MIT LICENSE", () => {
    expect(files).toContain("README.md");
    expect(files).toContain("LICENSE");
  });

  it("ships the declarations its types entries import, and they import no other package (it has no peers)", () => {
    const typeEntries = exportTargets(pkg.exports)
      .filter((t) => t.condition === "types")
      .map((t) => strip(t.target));
    expect(typeEntries.length).toBeGreaterThan(0);
    for (const entry of typeEntries) {
      const { bare, missing } = declarationClosure(name, entry);
      expect(missing, `declarations imported from ${entry} but not shipped`).toEqual([]);
      const allowed = new Set(Object.keys(pkg.peerDependencies ?? {}));
      for (const spec of bare) {
        const root = spec.startsWith("@")
          ? spec.split("/").slice(0, 2).join("/")
          : spec.split("/")[0]!;
        expect(allowed.has(root), `${entry} imports ${spec}, which is not a peer dependency`).toBe(
          true,
        );
      }
    }
  });

  it("ships nothing that is not an entry, a declaration an entry imports, a script-tag file or npm metadata", () => {
    const expected = new Set<string>(ALWAYS);
    for (const { condition, target } of exportTargets(pkg.exports)) {
      expected.add(strip(target));
      if (condition === "types")
        for (const f of declarationClosure(name, strip(target)).files) expected.add(f);
    }
    if (name === "axylo") {
      for (const tree of ["dist/prod", "dist/dev"] as const) {
        const { files: chunks, missing } = jsClosure(name, tree, VNEXT);
        expect(missing, `${tree} vNext entries import unshipped chunks`).toEqual([]);
        for (const f of chunks) expected.add(f);
      }
    }
    for (const f of SCRIPT_TAG[name]) expected.add(f);
    expect(files.filter((f) => !expected.has(f))).toEqual([]);
  });

  it("ships no source, tests, source maps or build state", () => {
    const forbidden = files.filter(
      (f) =>
        /^src\//.test(f) ||
        /(^|\/)(test|tests|__tests__)\//.test(f) ||
        /\.(test|spec)\./.test(f) ||
        /\.map$/.test(f) ||
        /\.tsbuildinfo$/.test(f) ||
        (/\.tsx?$/.test(f) && !/\.d\.ts$/.test(f)),
    );
    expect(forbidden).toEqual([]);
    for (const f of files.filter((f) => /\.js$/.test(f))) {
      expect(
        fs.readFileSync(installed(name, f), "utf8"),
        `${f} refers to a source map`,
      ).not.toMatch(/sourceMappingURL/);
    }
  });

  if (name === "axylo") {
    it("ships both script-tag flavours", () => {
      for (const f of SCRIPT_TAG.axylo) expect(files).toContain(f);
    });

    it("exports a capped base stylesheet and keeps feature rules in the combined stylesheet", () => {
      expect(pkg.exports?.["./base.css"]).toBe("./dist/base.css");
      const resolve = createRequire(fixture("npm", "package.json")).resolve;
      const basePath = resolve("axylo/base.css");
      expect(basePath).toBe(installed("axylo", "dist/base.css"));
      const base = fs.readFileSync(basePath);
      const baseText = base.toString("utf8");
      const combined = fs.readFileSync(installed("axylo", "dist/axylo.css"), "utf8");

      expect(baseText).toContain("--axylo-stylesheet:2");
      expect(baseText).not.toContain("--axylo-stylesheet:1");
      expect(combined).toMatch(/--axylo-stylesheet:\s*1\b/);
      expect(fs.readFileSync(installed("axylo", "dist/style.css"), "utf8")).toBe(combined);
      expect(gzipSync(base, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/base.css"]);
      for (const rule of ["@layer axylo", ".axylo-svg"]) {
        expect(baseText).toContain(rule);
        expect(combined).toContain(rule);
      }
      for (const selector of [".axylo-tooltip", ".axylo-legend", ".axylo-title", ".axylo-transient-svg", ".axylo-table", ".axylo-pager"]) {
        expect(baseText).not.toContain(selector);
        expect(combined).toContain(selector);
      }
    });

    // The exact inventory, written out by hand (plan M7): every subpath ships its production and development
    // files and one self-contained declaration file (W4: ./spatial and ./hierarchy), nothing more and nothing less.
    it("ships exactly the documented inventory", () => {
      const subpaths = [
        "cartesian",
        "stats",
        "sync",
        "export",
        "finance",
        "spatial",
        "hierarchy",
        "polar",
        "funnel",
        "flow",
        "network",
        "parallel",
      ];
      const inventory = [
        ...ALWAYS,
        ...SCRIPT_TAG.axylo,
        "dist/axylo.css",
        "dist/base.css",
        "dist/index.d.ts",
        ...subpaths.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        // vNext (M0): ./shell from the shared chunk builds, its declarations, and the ./style.css alias.
        "dist/prod/shell.js",
        "dist/dev/shell.js",
        "dist/prod/shell/adopt.js",
        "dist/dev/shell/adopt.js",
        "dist/shell/index.d.ts",
        "dist/shell/contracts.d.ts",
        "dist/shell/adopt.d.ts",
        "dist/shell/dom.d.ts",
        "dist/style.css",
        // M1-A: the opt-in ./features/styles entry.
        "dist/prod/features/styles.js",
        "dist/dev/features/styles.js",
        "dist/features/styles.d.ts",
        // M1-B1: ./charts/line and the five line features, each with both flavours and its declarations.
        ...M1B1.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        "dist/charts/cartesian-core.d.ts",
        ...M1B2.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        "dist/charts/hierarchy-core.d.ts",
        ...M2A.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...M2B1.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...M2B2.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...E1A.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...E1B.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...E2A.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...E2B.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...E2C.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...C15.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...S1.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        ...UX.flatMap((n) => [`dist/prod/${n}.js`, `dist/dev/${n}.js`, `dist/${n}.d.ts`]),
        "dist/charts/polar-core.d.ts",
        "dist/charts/extension-core.d.ts",
        "dist/charts/cartesian-density.d.ts",
        "dist/charts/aligned-core.d.ts",
        "dist/charts/basic-cartesian.d.ts",
        "dist/charts/basic-core.d.ts",
        // Split chunks, but only those some vNext entry actually reaches: an orphan chunk fails the comparison.
        ...(["dist/prod", "dist/dev"] as const).flatMap((tree) => {
          const { files: chunks, missing } = jsClosure(name, tree, VNEXT);
          expect(missing, `${tree} vNext entries import unshipped chunks`).toEqual([]);
          return [...chunks];
        }),
        // Declarations the entry d.ts files reach transitively; an unreferenced declaration still fails.
        ...["index", ...subpaths, "shell/index", "features/styles", ...M1B1, ...M1B2, ...M2A, ...M2B1, ...M2B2, ...E1A, ...E1B, ...S1, ...UX].flatMap(
          (n) => [...declarationClosure(name, `dist/${n}.d.ts`).files],
        ),
      ];
      expect([...files].sort()).toEqual([...new Set(inventory)].sort());
      for (const n of [
        "spatial",
        "hierarchy",
        "shell/index",
        "features/styles",
        ...M1B1,
        ...M1B2,
        ...M2A,
        ...M2B1,
        ...M2B2,
        ...E1A,
        ...E1B,
        ...S1,
        ...UX,
      ]) {
        const { files: closure, missing } = declarationClosure(name, `dist/${n}.d.ts`);
        expect(missing, `dist/${n}.d.ts imports unshipped declarations`).toEqual([]);
        for (const f of closure) expect(files, `${f} (from dist/${n}.d.ts)`).toContain(f);
      }
    });
  }
});

// M1-A: the packed ./shell entry as a consumer's bundler sees it, from the npm fixture root.
describe("axylo/shell packed resolution", () => {
  const root = fixture("npm");
  const flavour = {
    development: installed("axylo", "dist/dev"),
    production: installed("axylo", "dist/prod"),
  } as const;
  const bundle = async (contents: string, condition: "development" | "production") => {
    const r = await build({
      stdin: { contents, resolveDir: root },
      bundle: true,
      write: false,
      minify: true,
      metafile: true,
      format: "esm",
      conditions: [condition],
      absWorkingDir: root,
      plugins: [fixtureGuard([root])],
      logLevel: "silent",
    });
    const inputs = Object.keys(r.metafile.inputs)
      .map((p) => path.resolve(root, p))
      .filter((p) => !p.includes("<stdin>") && !p.endsWith("stdin"));
    return { code: r.outputFiles[0]!.text, inputs };
  };

  for (const condition of ["development", "production"] as const) {
    it(`resolves every module of axylo/shell from the packed ${condition} files`, async () => {
      const { inputs } = await bundle(`export * from 'axylo/shell';`, condition);
      expect(inputs.length).toBeGreaterThan(0);
      for (const p of inputs) expect(p.startsWith(flavour[condition] + path.sep), p).toBe(true);
    });

    it(`a bare import of axylo/shell is 0 raw bytes under ${condition}`, async () => {
      const { code } = await bundle(`import 'axylo/shell';`, condition);
      expect(code.length).toBe(0);
    });
  }

  it("production drops the development stylesheet hint and stays within the shell gzip-9 cap", async () => {
    const prod = await bundle(`export * from 'axylo/shell';`, "production");
    const dev = await bundle(`export * from 'axylo/shell';`, "development");
    // The hint reads --axylo-stylesheet only under __DEV__, so the marker is a fair witness of stripping.
    expect(dev.code).toContain("--axylo-stylesheet");
    expect(prod.code).not.toContain("--axylo-stylesheet");
    expect(prod.code).not.toContain("axylo/style.css' or install");
    expect(prod.code).not.toMatch(/\b__(DEV|BENCH)__\b/);
    expect(gzipSync(prod.code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/shell"]);
  });

  for (const subpath of [...M1B1, ...M1B2, ...M2A, ...M2B1, ...M2B2, ...E1A, ...E1B, "polar", "funnel", ...E2A, "flow", ...E2B, "network", ...E2C, "parallel"]) {
    for (const condition of ["development", "production"] as const) {
      it(`resolves used axylo/${subpath} under ${condition} from its manifest entry and selected flavour only`, async () => {
        const tree = condition === "development" ? "dist/dev" : "dist/prod";
        const entryRel = `${tree}/${subpath}.js`;
        const shipped = manifest().packages.axylo.files;
        expect(shipped).toContain(entryRel);
        const { inputs } = await bundle(`export * from 'axylo/${subpath}';`, condition);
        expect(inputs.length).toBeGreaterThan(0);
        expect(inputs).toContain(installed("axylo", entryRel));
        for (const p of inputs) expect(p.startsWith(flavour[condition] + path.sep), p).toBe(true);
      });

      it(`a bare import of axylo/${subpath} is 0 raw bytes under ${condition}`, async () => {
        const { code } = await bundle(`import 'axylo/${subpath}';`, condition);
        expect(code.length).toBe(0);
      });
    }
  }

  it("keeps the six packed M2-A production chart bundles inside the gzip-9 caps", async () => {
    await Promise.all(
      M2A.map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
      }),
    );
  });

  it("keeps packed production axylo/charts/cartesian within its gzip-9 cap", async () => {
    const { code } = await bundle("export * from 'axylo/charts/cartesian';", "production");
    expect(gzipSync(code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/cartesian"]);
  });

  it("keeps packed production axylo/charts/candlestick, heatmap and bubble within their gzip-9 caps", async () => {
    await Promise.all(
      M2B2.map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
      }),
    );
  });

  it("keeps the five packed E1-A production chart bundles within their gzip-9 caps", async () => {
    await Promise.all(
      E1A.map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
      }),
    );
  });

  it("keeps the five packed E1-B production chart bundles and the polar/funnel barrels within their gzip-9 caps", async () => {
    await Promise.all(
      ([...E1B, "polar", "funnel"] as const).map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
      }),
    );
  });

  it("keeps packed production axylo/charts/line free of E1-B modules and within the gzip-9 cap", async () => {
    const { code, inputs } = await bundle(`export * from 'axylo/charts/line';`, "production");
    expect(inputs.filter((f) => /radar|polar|gauge|bullet|funnel/.test(path.basename(f)))).toEqual([]);
    expect(gzipSync(code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });

  it("keeps the two packed E2-A production chart bundles and the flow barrel within their gzip-9 caps, without development prose", async () => {
    await Promise.all(
      ([...E2A, "flow"] as const).map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
        expect(code).not.toMatch(/form a cycle|cannot be negative|must be finite|does not exist|must be square/);
      }),
    );
  });

  it("keeps packed production axylo/charts/line free of E2-A modules and within the gzip-9 cap", async () => {
    const { code, inputs } = await bundle(`export * from 'axylo/charts/line';`, "production");
    expect(inputs.filter((f) => /sankey|chord|flow/.test(path.basename(f)))).toEqual([]);
    expect(gzipSync(code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);
  });

  it("keeps the two packed E2-B production chart bundles and the network barrel within their gzip-9 caps, without development prose", async () => {
    await Promise.all(
      ([...E2B, "network"] as const).map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
        expect(code).not.toMatch(/too small to draw|must be unique|does not exist|finite number|than maxElements|The hierarchy has|was skipped/);
      }),
    );
  });

  it("keeps packed production axylo/charts/line free of E2-B modules", async () => {
    const { inputs } = await bundle(`export * from 'axylo/charts/line';`, "production");
    expect(inputs.filter((f) => /^(tree|graph|network)\.js$/.test(path.basename(f)))).toEqual([]);
  });

  it("keeps the packed E2-C production chart bundle and the parallel barrel within their gzip-9 caps, without development prose", async () => {
    await Promise.all(
      ([...E2C, "parallel"] as const).map(async (subpath) => {
        const { code } = await bundle(`export * from 'axylo/${subpath}';`, "production");
        expect(gzipSync(code, { level: 9 }).length, subpath).toBeLessThanOrEqual(gzip9Bytes[`axylo/${subpath}`]);
        expect(code).not.toMatch(/too small to draw|at least two dimensions|than maxLines|every dimension index|two finite numbers/);
      }),
    );
  });

  it("keeps packed production axylo/charts/line free of E2-C modules", async () => {
    const { inputs } = await bundle(`export * from 'axylo/charts/line';`, "production");
    expect(inputs.filter((f) => /^parallel\.js$/.test(path.basename(f)))).toEqual([]);
  });

  it("has no orphan or missing chunks across vNext dev and prod trees", () => {
    const shipped = manifest().packages.axylo.files;
    for (const tree of ["dist/prod", "dist/dev"] as const) {
      const { files: reachable, missing } = jsClosure("axylo", tree, VNEXT);
      expect(missing, `${tree} missing chunks`).toEqual([]);
      const actual = shipped.filter((f) => f.startsWith(`${tree}/`) && f.endsWith(".js"));
      expect(actual.sort()).toEqual([...reachable].sort());
    }
  });

  it("keeps packed production axylo/charts/line and combined M1-B1 bundles within gzip-9 caps", async () => {
    const lineProd = await bundle(`export * from 'axylo/charts/line';`, "production");
    expect(gzipSync(lineProd.code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/line"]);

    const combinedSrc = [
      ...M1B1.map((s, i) => `import * as m${i} from 'axylo/${s}';`),
      `export { ${M1B1.map((_, i) => `m${i}`).join(", ")} };`,
    ].join("\n");
    const combinedProd = await bundle(combinedSrc, "production");
    expect(gzipSync(combinedProd.code, { level: 9 }).length).toBeLessThanOrEqual(testGzip9Bytes["line+features"]);
  });
  it("keeps packed axylo/charts/treemap and sunburst within gzip-9 caps and shares one shell across line, treemap and sunburst", async () => {
    for (const mode of ["production", "development"] as const) {
      const line = await bundle(`export * from 'axylo/charts/line';`, mode);
      const tree = await bundle(`export * from 'axylo/charts/treemap';`, mode);
      const sun = await bundle(`export * from 'axylo/charts/sunburst';`, mode);
      const chunkDir = path.join(flavour[mode], "chunks") + path.sep;
      const entries = [line, tree, sun];
      const union = [...new Set(entries.flatMap((e) => e.inputs))];
      // Both runtime and document services must resolve to a single shared chunk across all three entries.
      const runtimeWitness =
        mode === "development" ? "function mountChart" : "axylo/shell: options rejected";
      const servicesWitness = mode === "development" ? "function servicesFor" : "ResizeObserver";
      const providersOf = (files: readonly string[], witness: string): string[] =>
        files.filter((p) => fs.readFileSync(p, "utf8").includes(witness));
      const unionRuntime = providersOf(union, runtimeWitness);
      const unionServices = providersOf(union, servicesWitness);
      expect(unionRuntime, `${mode}: exactly one runtime provider`).toHaveLength(1);
      expect(unionServices, `${mode}: exactly one services provider`).toHaveLength(1);
      expect(unionRuntime[0]!.startsWith(chunkDir), `${mode}: runtime in shared chunk`).toBe(true);
      expect(unionServices[0]!.startsWith(chunkDir), `${mode}: services in shared chunk`).toBe(
        true,
      );
      for (const entry of entries) {
        expect(providersOf(entry.inputs, runtimeWitness)).toEqual(unionRuntime);
        expect(providersOf(entry.inputs, servicesWitness)).toEqual(unionServices);
      }
      if (mode === "development") {
        expect(tree.code).toContain("Give every leaf a finite value");
        expect(tree.code).toContain("above the largest double");
        expect(sun.code).toContain("Give every leaf a finite value");
        expect(sun.code).toContain("above the largest double");
      } else {
        expect(gzipSync(tree.code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/treemap"]);
        expect(gzipSync(sun.code, { level: 9 }).length).toBeLessThanOrEqual(gzip9Bytes["axylo/charts/sunburst"]);
        expect(tree.code).not.toContain("Give every leaf a finite value");
        expect(tree.code).not.toContain("above the largest double");
        expect(sun.code).not.toContain("Give every leaf a finite value");
        expect(sun.code).not.toContain("above the largest double");
      }
    }
    const mixed = await bundle(
      `import * as a from 'axylo/charts/line'; import * as b from 'axylo/charts/treemap'; import * as c from 'axylo/charts/sunburst'; export { a, b, c };`,
      "production",
    );
    expect(gzipSync(mixed.code, { level: 9 }).length).toBeLessThanOrEqual(testGzip9Bytes["dashboard:line+treemap+sunburst:namespaces"]);
  });
});
