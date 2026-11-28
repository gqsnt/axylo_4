// Run from the repo root with Node: violin-benchmark.ts <original src directory> <candidate src directory>.
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ViolinResult } from "../../src/stats";

export function violinFixture() {
  let state = 12345;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const g: string[] = [],
    v = new Float64Array(50_000);
  for (let i = 0; i < v.length; i++) {
    const group = i % 10;
    g.push("group" + group);
    v[i] = group + random() + random() + random() - 1.5;
  }
  return { columns: { g, v } };
}

/** Alternate execution order so a consistently warmer CPU or a GC phase does not favour either implementation. */
export function pairedTimings(
  before: () => unknown,
  after: () => unknown,
  warmup = 7,
  repeats = 11,
) {
  const measure = (f: () => unknown) => {
    const start = performance.now();
    f();
    return performance.now() - start;
  };
  const original: number[] = [],
    candidate: number[] = [];
  for (let i = 0; i < warmup + repeats; i++) {
    const pair =
      i % 2 ? [measure(after), measure(before)].reverse() : [measure(before), measure(after)];
    if (i >= warmup) {
      original.push(pair[0]!);
      candidate.push(pair[1]!);
    }
  }
  const median = (values: number[]) =>
    [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
  return { original, candidate, before: median(original), after: median(candidate) };
}

async function benchmark(original: string, candidate: string) {
  const { build } = await import("esbuild");
  const { PRODUCTION } = await import(pathToFileURL(resolve("scripts/build.mjs")).href);
  const data = violinFixture();
  const load = async (source: string) => {
    const result = await build({
      entryPoints: [resolve(source, "stats.ts")],
      bundle: true,
      define: PRODUCTION,
      target: "es2022",
      format: "esm",
      minify: true,
      legalComments: "none",
      write: false,
      logLevel: "silent",
    });
    const { violinData } = await import(
      "data:text/javascript;base64," +
        Buffer.from(result.outputFiles[0]!.contents).toString("base64")
    );
    return (): ViolinResult => violinData(data, { group: "g", value: "v" });
  };
  const before = await load(original),
    after = await load(candidate);
  const baseline = before(),
    current = after();
  assert.equal(current.groups.length, baseline.groups.length);
  let maxRelative = 0,
    zeros = 0;
  baseline.groups.forEach(({ x, label, kde }, i) => {
    const group = current.groups[i]!;
    assert.deepEqual(
      [group.x, group.label, group.kde.grid, group.kde.bandwidth, group.kde.summary],
      [x, label, kde.grid, kde.bandwidth, kde.summary],
    );
    kde.density.forEach((v, k) => {
      if (v === 0) {
        zeros++;
        assert.equal(group.kde.density[k], 0);
      } else {
        maxRelative = Math.max(maxRelative, Math.abs(group.kde.density[k]! / v - 1));
      }
    });
  });
  assert.ok(maxRelative < 1e-4);
  const times = pairedTimings(before, after);
  console.log({ ...times, speedup: times.before / times.after, maxRelative, zeros });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [original, candidate] = process.argv.slice(2);
  assert.ok(original && candidate, "Pass the original and candidate src directories");
  await benchmark(original, candidate);
}
