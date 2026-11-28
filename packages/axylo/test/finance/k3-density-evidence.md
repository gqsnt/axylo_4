# Wave 2-C density measurements · 2026-11-28

The candidate passed the Node synchronous and total time limits and the 35% reduction requirement on all three workloads. Finance saved 4.207 ms per paired create and first frame. Smooth heatmaps saved 2.037 ms and block heatmaps saved 1.086 ms. The packed consumers came in 1,750 B under the finance cap and 318 B under the spatial cap.

**Comparison.** The baseline is post-Wave-1 commit `e971b40097a96c26773368c49fc38470363a496f`. A recursive diff against the Coordinator's `initial/` snapshot matched the entire library source, host and SVG fixtures, release scripts, manifest and lockfile. The candidate includes the reviewed changes to `finance/{core,layout}.ts` and `spatial/heatmap/{core,render}.ts`. The repair adds measurement code and this report. The measured gains came primarily from finance normalization and layout, and heatmap normalization and filled-path encoding.

## Paired Node measurements

Node 24.21.0, Linux x86-64, Intel i5-13600K, esbuild 0.28.2. Each chart had 20 warmup pairs and 60 measured pairs in one Node process, alternating baseline-first and candidate-first. Each observation created new input arrays outside the timer and opened a new chart. Both revisions used the same [controller benchmark](density-controller.bench.ts), production constants, static controller, SVG renderer, recording host and fake SVG document.

`sync` spans wrapper entry through return, including normalization and view creation. `frame` spans return through one manually dispatched and committed frame. `total` is the end minus the start of that same observation. The named inner stages are timed directly inside those intervals. The two saving columns are medians of the *per-pair* differences and percentage reductions. Positive values mean the candidate was faster.

The finance fixture uses the checked-in C7 numeric x and five typed OHLCV columns. The heatmap uses the C7 smooth and block value formulas, with 250 columns (`C0…C249`) and 200 rows (`R0…R199`) in row-major order as in the brief. Both use the corresponding recorded 960 px wide chart box, 476.609375 px high for finance and 434.21875 px for heatmap. The SW/GPU history records give the boxes and browser output, and omit the generator, source representation and text metrics. The Node host uses seven pixels per character, DPR 1 and a single marks SVG. Chrome counted 24 nodes and 49,118 path bytes for finance and 59 nodes and 349,893 path bytes for heatmap. These fixture and host differences limit comparison with Chrome. [Software record](../../../../bench/history/20261128T151703Z-n11-density-sweep-sw.json) · [GPU record](../../../../bench/history/20261128T151759Z-n11-density-sweep-gpu.json)

The benchmark checked zero diagnostics, a committed draw, and equality of node count, path count, byte length and SHA-256 of the ordered path strings for every pair. It exited 0. Its timing checks require at least 35% savings on sync and total and apply the brief's absolute limits of 10/24 ms for finance and 6.5/22 ms for heatmap.

```text
finance {"nodes":23,"paths":7,"bytes":46612,"sha256":"059885239cd9886203b1af45a6cd1079375248bea21483de51648e4cb9bd9a9f"}
ms        baseline candidate pairedSaving pairedSaving%
sync      3.976 0.736 3.223 81.2
normalize 3.781 0.522 3.241 85.9
view      0.113 0.110 0.003 3.1
frame     3.672 2.695 0.961 26.6
layout    3.271 2.306 0.965 29.7
scene     0.106 0.117 -0.006 -4.4
draw      0.146 0.147 0.001 0.9
total     7.655 3.436 4.207 55.0
heatmap-smooth {"nodes":39,"paths":32,"bytes":302438,"sha256":"6e1d70113805fb5cac6ddb23988249b4fb99c1bdd9ce4d95019893d30bf56651"}
ms        baseline candidate pairedSaving pairedSaving%
sync      2.338 1.092 1.248 53.3
normalize 2.262 1.006 1.252 55.5
view      0.003 0.003 0.000 6.3
frame     1.676 0.884 0.785 47.2
layout    0.023 0.021 0.001 5.0
scene     0.246 0.240 0.003 1.0
draw      1.313 0.534 0.777 59.3
total     4.031 1.984 2.037 50.8
heatmap-blocks {"nodes":15,"paths":8,"bytes":3064,"sha256":"350f20ee9e050276d1beb615a87b55b115e5becd9788056502e7df0e5fd6e7a9"}
ms        baseline candidate pairedSaving pairedSaving%
sync      2.043 0.956 1.085 53.1
normalize 1.991 0.897 1.095 54.9
view      0.002 0.002 0.000 0.1
frame     0.174 0.170 0.000 0.3
layout    0.012 0.014 -0.001 -11.4
scene     0.088 0.088 -0.000 -0.3
draw      0.023 0.018 0.004 19.5
total     2.215 1.129 1.086 49.0
```

## Packed production consumers

Both full packages were built inside worker scratch with the checked-in release script and packed offline. For the candidate, the build step ran inside Loupe. The unmodified package manifests and extracted `dist/finance.js` and `dist/spatial.js` matched the corresponding inputs byte for byte. The second esbuild pass used the `scripts/size.mjs` consumer settings and verified the resolved production export in its metafile. Gzip used level 9. Finance grew 54 B to 120,250 B (cap 122,000 B), and spatial grew 602 B to 141,482 B (cap 141,800 B). Each bare import produced zero raw bytes in both modes. The 20 B alongside each empty output is the gzip wrapper.

```text
base export { candlestick } from 'axylo/finance'; ignoreAnnotations=false raw=327312 gzip9=120196
base import 'axylo/finance'; ignoreAnnotations=false raw=0 gzip9=20
base import 'axylo/finance'; ignoreAnnotations=true raw=0 gzip9=20
base export * from 'axylo/spatial'; ignoreAnnotations=false raw=375108 gzip9=140880
base import 'axylo/spatial'; ignoreAnnotations=false raw=0 gzip9=20
base import 'axylo/spatial'; ignoreAnnotations=true raw=0 gzip9=20
candidate export { candlestick } from 'axylo/finance'; ignoreAnnotations=false raw=327323 gzip9=120250
candidate import 'axylo/finance'; ignoreAnnotations=false raw=0 gzip9=20
candidate import 'axylo/finance'; ignoreAnnotations=true raw=0 gzip9=20
candidate export * from 'axylo/spatial'; ignoreAnnotations=false raw=376343 gzip9=141482
candidate import 'axylo/spatial'; ignoreAnnotations=false raw=0 gzip9=20
candidate import 'axylo/spatial'; ignoreAnnotations=true raw=0 gzip9=20
```

<details>
<summary>Reproduce the timings and packed sizes</summary>

From the candidate root, use a fresh scratch directory under `$TMPDIR`. For this run `$repo` was the clean `axylo-wt-k3w2c` checkout. The build mirrors had the worker's installed, lockfile-matched tools and the local workspace package link. The following commands reproduce the two source trees and measurement passes.

```bash
set -eu
d="$TMPDIR/k3-repair"
repo=/home/canarit/projects/axylo-wt-k3w2c
bench=packages/axylo/test/finance/density-controller.bench.ts
mkdir -p "$d/base" "$d/candidate"
git -C "$repo" archive e971b40097a96c26773368c49fc38470363a496f \
  packages scripts package.json package-lock.json tsconfig.base.json | tar -x -C "$d/base"
cp -a packages scripts package.json package-lock.json tsconfig.base.json "$d/candidate/"
cp "$bench" "$d/base/$bench"
for rev in base candidate; do
  cp -a node_modules "$d/$rev/"
  node_modules/.bin/esbuild "$d/$rev/$bench" --bundle --platform=node --target=node24 \
    --format=esm --define:__DEV__=false --define:__BENCH__=false --outfile="$d/$rev.mjs"
done
node "$d/candidate.mjs" "$d/base.mjs"

export npm_config_cache="$LOUPE_STATE_DIR/npm-cache" npm_config_offline=true
for rev in base candidate; do
  pkg="$d/$rev/packages/axylo"
  dst="$d/$rev-pack"
  mkdir -p "$dst/node_modules/axylo"
  (cd "$d/$rev" && node scripts/build.mjs)
  (cd "$pkg" && npm pack --offline --ignore-scripts --pack-destination "$dst" --json) > "$dst/pack.json"
  tar -xzf "$dst/axylo-0.0.0.tgz" --strip-components=1 -C "$dst/node_modules/axylo"
  for f in package.json dist/finance.js dist/spatial.js; do cmp "$pkg/$f" "$dst/node_modules/axylo/$f"; done
done
```

Save the following as `$d/consumer.mjs` and run `node "$d/consumer.mjs"` from the candidate root.

```js
import { build } from 'esbuild';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fixtureGuard } from './base/scripts/pack.mjs';
for (const rev of ['base', 'candidate']) {
  const cwd = join(import.meta.dirname, rev + '-pack');
  for (const name of ['finance', 'spatial']) {
    const spec = "'axylo/" + name + "'";
    const entry = (name === 'finance' ? 'export { candlestick }' : 'export *') + ' from ' + spec + ';';
    for (const [contents, ignoreAnnotations] of [[entry, false], ['import ' + spec + ';', false], ['import ' + spec + ';', true]]) {
      const result = await build({
        stdin: { contents, resolveDir: cwd, loader: 'ts', sourcefile: 'consumer.ts' },
        absWorkingDir: cwd, bundle: true, minify: true, format: 'esm', target: 'es2022',
        conditions: ['production'], external: [], write: false, metafile: true, logLevel: 'silent',
        plugins: [fixtureGuard([cwd])], ignoreAnnotations,
      });
      const inputs = Object.keys(result.metafile.inputs);
      if (!inputs.includes('node_modules/axylo/dist/' + name + '.js')) throw Error(inputs.join(', '));
      const bytes = result.outputFiles[0].contents;
      const gzip = gzipSync(bytes, { level: 9 }).length;
      console.log(rev, contents, 'ignoreAnnotations=' + ignoreAnnotations, 'raw=' + bytes.length, 'gzip9=' + gzip);
      if (contents === entry ? gzip > (name === 'finance' ? 122000 : 141800) : bytes.length !== 0) process.exitCode = 1;
    }
  }
}
```

</details>

## Verification

Scoped lint and typecheck passed. The scoped Node suite included the heavy-path isolation and speed-campaign challenger tests. The configured verification command also passed in the built candidate mirror, with `AXYLO_BROWSER` unset.

```text
$ ./tools/loupe fast packages/axylo/src/finance packages/axylo/src/spatial/heatmap packages/axylo/test/finance packages/axylo/test/spatial/heatmap
ok fast packages/axylo/src/finance packages/axylo/src/spatial/heatmap packages/axylo/test/finance packages/axylo/test/spatial/heatmap 1s
$ ./tools/loupe test packages/axylo/test/finance packages/axylo/test/spatial packages/axylo/test/speed-campaign-challenger.test.ts
PASS: 342 tests
$ npm run typecheck --silent && npx vitest run packages/axylo/test/finance packages/axylo/test/spatial --reporter=dot
 Test Files  40 passed (40)
      Tests  322 passed (322)
```

## Obstacles

The full headless `./tools/loupe verify` in the candidate mirror passed lint, build, closure and all three TypeScript projects. Two CLI-output assertions in `packages/axylo/test/tooling/check-dist-closure.test.ts` received empty output. A separate `spawnSync(process.execPath, ['scripts/check-dist-closure.mjs', 'packages/axylo'], { encoding: 'utf8' })` probe reproduced the environment error. Direct execution of the same checker succeeded.

```text
 Test Files  1 failed | 225 passed (226)
      Tests  2 failed | 3243 passed (3245)
spawnSync probe: {"status":0,"error":"EPERM","stdout":"","stderr":""}
$ node scripts/check-dist-closure.mjs packages/axylo
dist closure ok: packages/axylo: 33 manifest files, 11 declarations, 22 scripts (25.1 ms)
```

The Chrome SW/GPU sync and ready-frame limits, browser/dist gates, and new cross-provider verdict remain open for the Director and Coordinator. No contract changes were needed.
