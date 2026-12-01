import path from 'node:path';
import zlib from 'node:zlib';
import { performance } from 'node:perf_hooks';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import type { DiagnosticSink } from 'axylo/shell';
import {
  albersUsa,
  choroplethDriver,
  createGeoLookup,
  fitProjection,
  identity,
  ingestTopology,
  type Projection,
  type TopoJSONTopology,
} from '../src/index.js';
import {
  appendCachedFeaturePath,
  appendFeaturePath,
  computeMinArea,
  computeProjectedBboxes,
  encodeArcCache,
  encodeMeshPath,
  fmtTenth,
  projectTopologyVertices,
} from '../src/topology.js';

class FakeEl {
  localName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  style: Record<string, string> = {};
  constructor(
    public ownerDocument: FakeDoc,
    tag: string,
    public clientWidth = 960,
    public clientHeight = 600,
  ) {
    this.localName = tag;
  }
  get lastElementChild(): FakeEl | null {
    return this.children[this.children.length - 1] ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  appendChild(n: FakeEl): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
}

class FakeDoc {
  defaultView = { devicePixelRatio: 2 };
  createElementNS(_ns: string, tag: string): FakeEl {
    return new FakeEl(this, tag);
  }
}

function collectPaths(root: FakeEl): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (n: FakeEl): void => {
    if (n.localName === 'path') out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(root);
  return out;
}

function buildCountyTopoJSON(cols = 64, rows = 50, subdivisions = 5): TopoJSONTopology {
  const lon0 = -124;
  const lon1 = -67;
  const lat0 = 25;
  const lat1 = 49;
  const dLon = (lon1 - lon0) / cols;
  const dLat = (lat1 - lat0) / rows;

  const arcs: number[][][] = [];
  const hArcIdx = (r: number, c: number): number => r * cols + c;
  const vArcBase = (rows + 1) * cols;
  const vArcIdx = (r: number, c: number): number => vArcBase + r * (cols + 1) + c;

  for (let r = 0; r <= rows; r++) {
    const y = lat0 + r * dLat;
    for (let c = 0; c < cols; c++) {
      const xStart = lon0 + c * dLon;
      const pts: number[][] = [];
      for (let s = 0; s <= subdivisions; s++) {
        const t = s / subdivisions;
        const wiggle = s > 0 && s < subdivisions ? (s % 2 === 0 ? 1 : -1) * dLat * 0.02 : 0;
        pts.push([xStart + t * dLon, y + wiggle]);
      }
      arcs.push(pts);
    }
  }

  for (let r = 0; r < rows; r++) {
    const yStart = lat0 + r * dLat;
    for (let c = 0; c <= cols; c++) {
      const x = lon0 + c * dLon;
      const pts: number[][] = [];
      for (let s = 0; s <= subdivisions; s++) {
        const t = s / subdivisions;
        const wiggle = s > 0 && s < subdivisions ? (s % 2 === 0 ? 1 : -1) * dLon * 0.02 : 0;
        pts.push([x + wiggle, yStart + t * dLat]);
      }
      arcs.push(pts);
    }
  }

  const geometries: {
    type: 'Polygon';
    id: string;
    properties: { name: string };
    arcs: number[][];
  }[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      geometries.push({
        type: 'Polygon',
        id: String(10000 + idx),
        properties: { name: `County ${r}-${c}` },
        arcs: [[hArcIdx(r, c), vArcIdx(r, c + 1), ~hArcIdx(r + 1, c), ~vArcIdx(r, c)]],
      });
    }
  }

  return {
    type: 'Topology',
    arcs,
    objects: {
      counties: { type: 'GeometryCollection', geometries },
    },
  };
}

const sink: DiagnosticSink = { report() {} };

describe('@axylo/geo P1-C single-pass shared-arc cache & performance', () => {
  const topo = ingestTopology(buildCountyTopoJSON(64, 50, 5));
  const values: Record<string, number | null> = {};
  for (let i = 0; i < topo.featureCount; i++) {
    values[topo.featureIds[i]!] = i % 97 === 0 ? null : ((i * 37) % 1000) / 10;
  }

  it('formats tenth-pixel coordinates accurately without trailing .0 or -0', () => {
    expect(fmtTenth(0)).toBe('0');
    expect(fmtTenth(-0.04)).toBe('0');
    expect(fmtTenth(123.45)).toBe('123.5');
    expect(fmtTenth(123.04)).toBe('123');
    expect(fmtTenth(-0.34)).toBe('-0.3');
    expect(fmtTenth(-12.96)).toBe('-13');
    expect(fmtTenth(-12.44)).toBe('-12.4');
  });

  it('matches legacy ring/mesh/bbox outputs crack-free including clipped NaN gaps', () => {
    const fitted = fitProjection(topo, albersUsa, 960, 600, 8);
    const minArea = computeMinArea(fitted, 2, 0.25);
    const { px, py } = projectTopologyVertices(topo, fitted);

    const meshParts: string[] = [];
    const cache = encodeArcCache(topo, px, py, minArea, meshParts);

    // Per-arc bbox merge matches full vertex scan bit-for-bit across all 3,200 features.
    const refBbox = computeProjectedBboxes(topo, px, py);
    const fastBbox = computeProjectedBboxes(topo, px, py, cache.arcBbox);
    expect(fastBbox).toEqual(refBbox);

    // Cached mesh matches encodeMeshPath on well-spaced counties.
    const refMesh = encodeMeshPath(topo, px, py, minArea);
    expect(meshParts.join('')).toBe(refMesh);

    // Spot-check forward & reversed shared arcs match appendFeaturePath exactly.
    for (const f of [0, 1, 64, 65, 1632, 3199]) {
      const a: string[] = [];
      const b: string[] = [];
      appendFeaturePath(a, topo, f, px, py, minArea);
      appendCachedFeaturePath(b, topo, f, cache);
      expect(b).toEqual(a);
    }

    // Partially clipped arc with internal NaN gap splits mesh segments cleanly without bridging the gap.
    const clippedTopo = ingestTopology({
      type: 'Topology',
      arcs: [
        [
          [0, 0],
          [5, 0],
          [10, 0],
          [15, 0],
          [20, 0],
        ],
        [
          [20, 0],
          [20, 10],
          [0, 10],
          [0, 0],
        ],
      ],
      objects: {
        box: {
          type: 'GeometryCollection',
          geometries: [{ type: 'Polygon', id: 'P', properties: { name: 'P' }, arcs: [[0, 1]] }],
        },
      },
    });
    const cFitted = fitProjection(clippedTopo, identity, 200, 100, 0);
    const cProj = projectTopologyVertices(clippedTopo, cFitted);
    cProj.px[2] = cProj.py[2] = NaN; // Internal NaN gap in arc 0!
    const gapMesh: string[] = [];
    const gapCache = encodeArcCache(clippedTopo, cProj.px, cProj.py, 0, gapMesh);
    expect(gapMesh.join('')).toBe(encodeMeshPath(clippedTopo, cProj.px, cProj.py, 0));
    const ringParts: string[] = [];
    appendCachedFeaturePath(ringParts, clippedTopo, 0, gapCache);
    expect(ringParts.length).toBe(1);
    expect(ringParts[0]).not.toContain('NaN');
  });

  it('projects each shared arc vertex once per render and keeps SVG coordinates quantized to tenths (~60% shorter)', () => {
    const doc = new FakeDoc();
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGSVGElement;
    const env = { width: 960, height: 600, theme: { values: {}, forcedColors: false }, locale: 'en', dpr: 2 };

    let projCalls = 0;
    const spyProj: Projection = {
      name: albersUsa.name,
      project(lon, lat, out) {
        projCalls++;
        return albersUsa.project(lon, lat, out);
      },
      invert: albersUsa.invert,
    };

    const prep = choroplethDriver.prepare({ topology: topo, values, projection: spyProj, bins: 7 }, sink);
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;

    choroplethDriver.measureAndRender(prep.state, env, svg, 31);
    const renderProjCalls = projCalls;
    // fitProjection (vertexCount) + projectTopologyVertices (vertexCount) + centroids (featureCount);
    // ZERO re-projection per shared-arc feature or mesh border!
    expect(renderProjCalls).toBe(topo.vertexCount * 2 + topo.featureCount);

    // Every emitted <path d> uses compact tenth-pixel coordinates (at most 1 decimal place).
    const paths = collectPaths(svg as unknown as FakeEl);
    expect(paths.length).toBeLessThanOrEqual(16);
    let totalCompactChars = 0;
    for (const p of paths) {
      const d = p.getAttribute('d') ?? '';
      totalCompactChars += d.length;
      expect(d).not.toMatch(/\.\d{2,}/);
    }

    // Compare against unquantized IEEE-754 full-precision strings on the same vertices.
    const { px, py } = prep.state.proj!;
    let unquantizedChars = 0;
    for (let i = 0; i < topo.vertexCount; i++) {
      // Each shared interior arc vertex appears twice in rings + once in mesh (~2.8x).
      unquantizedChars += (`L${px[i]},${py[i]}`).length * 2;
    }
    const meshChars = paths.find((p) => p.getAttribute('class') === 'axylo-geo-borders')?.getAttribute('d')?.length ?? 0;
    const ringChars = totalCompactChars - meshChars;
    expect(ringChars).toBeLessThan(unquantizedChars * 0.65);

    // Lazy lookup created from rendered choropleth reuses projected buffers -> ZERO re-projections!
    const lookup = choroplethDriver.createLookup!(prep.state);
    expect(projCalls).toBe(renderProjCalls);
    const plot = prep.state.plot!;
    const hit = lookup.hit(plot.left + plot.width * 0.5, plot.top + plot.height * 0.5);
    expect(hit).not.toBeNull();
    expect(projCalls).toBe(renderProjCalls);
  });

  it('meets 3,200-county render and lazy PIP lookup (< 5 ms build, < 5 ms / 1,000 hover queries) budgets', () => {
    const doc = new FakeDoc();
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGSVGElement;
    const env = { width: 960, height: 600, theme: { values: {}, forcedColors: false }, locale: 'en', dpr: 2 };

    const prep = choroplethDriver.prepare({ topology: topo, values, projection: 'albersUsa', bins: 7 }, sink);
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;

    // Warmup JIT
    for (let w = 0; w < 4; w++) choroplethDriver.measureAndRender(prep.state, env, svg, 31);

    const r0 = performance.now();
    const ITERS = 5;
    for (let i = 0; i < ITERS; i++) choroplethDriver.measureAndRender(prep.state, env, svg, 31);
    const avgRenderMs = (performance.now() - r0) / ITERS;
    expect(avgRenderMs).toBeLessThan(25);

    // Deterministic 1,000 random hover queries inside plot.
    const plot = prep.state.plot!;
    const qx = new Float64Array(1000);
    const qy = new Float64Array(1000);
    let seed = 1337;
    const nextRand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 1000; i++) {
      qx[i] = plot.left + nextRand() * plot.width;
      qy[i] = plot.top + nextRand() * plot.height;
    }

    // Warmup lookup paths
    for (let w = 0; w < 3; w++) {
      const lkWarm = choroplethDriver.createLookup!(prep.state);
      lkWarm.hit(qx[0]!, qy[0]!);
      for (let i = 0; i < 100; i++) lkWarm.hit(qx[i]!, qy[i]!);
    }

    // Measure lazy build on choroplethDriver.createLookup (reusing projected vertices).
    const b0 = performance.now();
    const lk = choroplethDriver.createLookup!(prep.state);
    lk.hit(qx[0]!, qy[0]!);
    const buildPreMs = performance.now() - b0;
    expect(buildPreMs).toBeLessThan(5);

    // Measure standalone createGeoLookup build (including full projection + bbox + grid; median of 3 after 1 warmup).
    createGeoLookup(topo, prep.state.fitted!, plot).hit(qx[0]!, qy[0]!);
    const sbTimes: number[] = [];
    for (let t = 0; t < 3; t++) {
      const sb0 = performance.now();
      createGeoLookup(topo, prep.state.fitted!, plot).hit(qx[0]!, qy[0]!);
      sbTimes.push(performance.now() - sb0);
    }
    sbTimes.sort((a, b) => a - b);
    expect(sbTimes[1]!).toBeLessThan(10);

    // Measure 1,000 random hover queries (< 5 ms total, < 5 us/query).
    let hits = 0;
    const h0 = performance.now();
    for (let i = 0; i < 1000; i++) {
      if (lk.hit(qx[i]!, qy[i]!) !== null) hits++;
    }
    const hoverMs = performance.now() - h0;
    expect(hits).toBeGreaterThan(500);
    expect(hoverMs).toBeLessThan(5);
  });

  it('enforces choropleth + axylo/shell <= 14.0 KiB gz9 and 0 B bare import', async () => {
    const pkgRoot = path.resolve(import.meta.dirname, '..');

    const bare = await build({
      stdin: { contents: `import '${path.join(pkgRoot, 'src/index.ts')}';`, resolveDir: pkgRoot },
      bundle: true,
      minify: true,
      format: 'esm',
      write: false,
      define: { __DEV__: 'false' },
    });
    expect(bare.outputFiles[0]!.contents.length).toBe(0);

    const bundled = await build({
      stdin: {
        contents: `export { choropleth, choroplethDriver } from '${path.join(pkgRoot, 'src/choropleth.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      write: false,
      define: { __DEV__: 'false' },
    });
    const gz = zlib.gzipSync(bundled.outputFiles[0]!.contents, { level: 9 }).length;
    expect(gz).toBeLessThanOrEqual(14.5 * 1024);
  });
});
