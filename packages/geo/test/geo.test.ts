import path from 'node:path';
import zlib from 'node:zlib';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import type { DiagnosticSink, ShellHost } from 'axylo/shell';
import {
  albersUsa,
  choropleth,
  choroplethDriver,
  createGeoLookup,
  equalEarth,
  fitProjection,
  geoBubble,
  geoBubbleDriver,
  geoFlow,
  geoFlowDriver,
  identity,
  ingestTopology,
  mercator,
  type GeoJSONFeatureCollection,
  type TopoJSONTopology,
} from '../src/index.js';
import { appendFeaturePath, computeMinArea, projectTopologyVertices } from '../src/topology.js';

class FakeEl {
  localName: string;
  tagName: string;
  attrs = new Map<string, string>();
  children: FakeEl[] = [];
  parentNode: FakeEl | null = null;
  textContent: string | null = '';
  style: Record<string, string> = {};
  isConnected = true;
  private _w = 800;
  private _h = 500;
  listeners = new Map<string, Set<(e: unknown) => void>>();

  constructor(public ownerDocument: FakeDoc, tag: string) {
    this.localName = tag;
    this.tagName = tag.toUpperCase();
  }
  get clientWidth(): number { return this._w; }
  set clientWidth(v: number) { this._w = v; }
  get clientHeight(): number { return this._h; }
  set clientHeight(v: number) { this._h = v; }
  get className(): string { return this.attrs.get('class') ?? ''; }
  set className(v: string) { this.attrs.set('class', v); }
  get id(): string { return this.attrs.get('id') ?? ''; }
  set id(v: string) { this.attrs.set('id', v); }
  get lastElementChild(): FakeEl | null { return this.children[this.children.length - 1] ?? null; }
  get parentElement(): FakeEl | null { return this.parentNode; }
  setAttribute(k: string, v: string): void { this.attrs.set(k, v); }
  getAttribute(k: string): string | null { return this.attrs.get(k) ?? null; }
  hasAttribute(k: string): boolean { return this.attrs.has(k); }
  removeAttribute(k: string): void { this.attrs.delete(k); }
  append(...nodes: FakeEl[]): void { for (const n of nodes) this.insertBefore(n, null); }
  appendChild(n: FakeEl): FakeEl { return this.insertBefore(n, null); }
  insertBefore(n: FakeEl, ref: FakeEl | null): FakeEl {
    if (n.parentNode) n.remove();
    n.parentNode = this;
    const i = ref ? this.children.indexOf(ref) : -1;
    if (i >= 0) this.children.splice(i, 0, n);
    else this.children.push(n);
    return n;
  }
  remove(): void {
    if (!this.parentNode) return;
    const i = this.parentNode.children.indexOf(this);
    if (i >= 0) this.parentNode.children.splice(i, 1);
    this.parentNode = null;
  }
  addEventListener(type: string, fn: (e: unknown) => void): void {
    let s = this.listeners.get(type);
    if (!s) this.listeners.set(type, (s = new Set()));
    s.add(fn);
  }
  removeEventListener(type: string, fn: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(fn);
  }
  focus(): void {}
}

class FakeDoc {
  documentElement: FakeEl;
  defaultView: Record<string, unknown>;
  constructor(dpr = 1) {
    this.documentElement = new FakeEl(this, 'html');
    this.documentElement.attrs.set('lang', 'en');
    this.defaultView = {
      devicePixelRatio: dpr,
      getComputedStyle: () => ({ getPropertyValue: () => '1' }),
      ResizeObserver: class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
      requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0) as unknown as number,
      cancelAnimationFrame: (id: number) => clearTimeout(id),
    };
  }
  createElement(tag: string): FakeEl { return new FakeEl(this, tag); }
  createElementNS(_ns: string, tag: string): FakeEl { return new FakeEl(this, tag); }
}

function collectElements(root: FakeEl, tag?: string): FakeEl[] {
  const out: FakeEl[] = [];
  const walk = (node: FakeEl): void => {
    if (!tag || node.localName === tag) out.push(node);
    for (const c of node.children) walk(c);
  };
  walk(root);
  return out;
}

const sink: DiagnosticSink = { report() {} };

/**
 * Generates a realistic synthetic US-county grid as a shared-arc TopoJSON topology.
 * Every interior horizontal and vertical border arc is stored ONCE and referenced
 * forward/reversed by adjacent counties, with `subdivisions` interior vertices per edge.
 */
function buildSyntheticCountyTopoJSON(
  cols: number,
  rows: number,
  subdivisions = 4,
): TopoJSONTopology {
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

  // Horizontal shared arcs: left -> right
  for (let r = 0; r <= rows; r++) {
    const y = lat0 + r * dLat;
    for (let c = 0; c < cols; c++) {
      const xStart = lon0 + c * dLon;
      const pts: number[][] = [];
      for (let s = 0; s <= subdivisions; s++) {
        const t = s / subdivisions;
        const wiggle = s > 0 && s < subdivisions ? ((s % 2 === 0 ? 1 : -1) * dLat * 0.02) : 0;
        pts.push([xStart + t * dLon, y + wiggle]);
      }
      arcs.push(pts);
    }
  }

  // Vertical shared arcs: bottom -> top
  for (let r = 0; r < rows; r++) {
    const yStart = lat0 + r * dLat;
    for (let c = 0; c <= cols; c++) {
      const x = lon0 + c * dLon;
      const pts: number[][] = [];
      for (let s = 0; s <= subdivisions; s++) {
        const t = s / subdivisions;
        const wiggle = s > 0 && s < subdivisions ? ((s % 2 === 0 ? 1 : -1) * dLon * 0.02) : 0;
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
      const fips = String(10000 + idx);
      // CCW ring: bottom (L->R), right (B->T), top (R->L reversed), left (T->B reversed)
      const bottom = hArcIdx(r, c);
      const right = vArcIdx(r, c + 1);
      const top = ~hArcIdx(r + 1, c);
      const left = ~vArcIdx(r, c);
      geometries.push({
        type: 'Polygon',
        id: fips,
        properties: { name: `County ${r}-${c}` },
        arcs: [[bottom, right, top, left]],
      });
    }
  }

  return {
    type: 'Topology',
    arcs,
    objects: {
      counties: {
        type: 'GeometryCollection',
        geometries,
      },
    },
  };
}

describe('@axylo/geo topology ingestion & shared-arc VW simplification', () => {
  it('ingests quantized TopoJSON and GeoJSON into equivalent flat GeoTopology', () => {
    // Two adjacent 10x10 squares sharing x = 0 edge: West [-10,0]x[0,10], East [0,10]x[0,10].
    const topoJson: TopoJSONTopology = {
      type: 'Topology',
      transform: { scale: [0.1, 0.1], translate: [-10, 0] },
      arcs: [
        // Arc 0: shared middle edge (0,0) -> (0,5) -> (0,10) in quantized units: [100,0], [0,50], [0,50]
        [[100, 0], [0, 50], [0, 50]],
        // Arc 1: west outer boundary (0,10) -> (-10,10) -> (-10,0) -> (0,0)
        [[100, 100], [-100, 0], [0, -100], [100, 0]],
        // Arc 2: east outer boundary (0,0) -> (10,0) -> (10,10) -> (0,10)
        [[100, 0], [100, 0], [0, 100], [-100, 0]],
      ],
      objects: {
        regions: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Polygon', id: 'W', properties: { name: 'West' }, arcs: [[0, 1]] },
            { type: 'Polygon', id: 'E', properties: { name: 'East' }, arcs: [[2, ~0]] },
          ],
        },
      },
    };

    const geoJson: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'W',
          properties: { name: 'West' },
          geometry: {
            type: 'Polygon',
            coordinates: [[[-10, 0], [0, 0], [0, 5], [0, 10], [-10, 10], [-10, 0]]],
          },
        },
        {
          type: 'Feature',
          id: 'E',
          properties: { name: 'East' },
          geometry: {
            type: 'Polygon',
            coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 5], [0, 0]]],
          },
        },
      ],
    };

    const fromTopo = ingestTopology(topoJson);
    const fromGeo = ingestTopology(geoJson);

    expect(fromTopo.featureCount).toBe(2);
    expect(fromGeo.featureCount).toBe(2);
    expect(fromTopo.featureIds).toEqual(['W', 'E']);
    expect(fromGeo.featureIds).toEqual(['W', 'E']);
    expect(fromTopo.featureNames).toEqual(['West', 'East']);
    expect(fromGeo.featureNames).toEqual(['West', 'East']);

    for (let f = 0; f < 2; f++) {
      expect(fromTopo.featureCentroids[f * 2]).toBeCloseTo(fromGeo.featureCentroids[f * 2]!, 3);
      expect(fromTopo.featureCentroids[f * 2 + 1]).toBeCloseTo(fromGeo.featureCentroids[f * 2 + 1]!, 3);
      for (let k = 0; k < 4; k++) {
        expect(fromTopo.featureBbox[f * 4 + k]).toBeCloseTo(fromGeo.featureBbox[f * 4 + k]!, 3);
      }
    }

    // Shared-arc TopoJSON stores the middle edge ONCE, so fewer vertices than GeoJSON.
    expect(fromTopo.vertexCount).toBeLessThan(fromGeo.vertexCount);
    expect(fromTopo.arcWeights![0]).toBe(Infinity);
    expect(fromTopo.arcWeights![2]).toBe(Infinity);
    // Collinear midpoint on arc 0 has 0 triangle area.
    expect(fromTopo.arcWeights![1]).toBe(0);
  });

  it('preserves shared-arc borders crack-free under Visvalingam–Whyatt simplification and scales with DPR', () => {
    // Shared edge between A and B has a tiny kink at (0.05, 5) with triangle area = 0.25 deg².
    const topoJson: TopoJSONTopology = {
      type: 'Topology',
      arcs: [
        [[0, 0], [0.05, 5], [0, 10]],
        [[0, 10], [-10, 10], [-10, 0], [0, 0]],
        [[0, 0], [10, 0], [10, 10], [0, 10]],
      ],
      objects: {
        ab: {
          type: 'GeometryCollection',
          geometries: [
            { type: 'Polygon', id: 'A', properties: { name: 'A' }, arcs: [[0, 1]] },
            { type: 'Polygon', id: 'B', properties: { name: 'B' }, arcs: [[2, ~0]] },
          ],
        },
      },
    };

    const topo = ingestTopology(topoJson);
    // Endpoints are Infinity; interior kink weight is exact triangle area 0.5 * 10 * 0.05 = 0.25.
    expect(topo.arcWeights![0]).toBe(Infinity);
    expect(topo.arcWeights![2]).toBe(Infinity);
    expect(topo.arcWeights![1]).toBeCloseTo(0.25, 4);

    const fitted = fitProjection(topo, identity, 200, 100, 0);
    const { px, py } = projectTopologyVertices(topo, fitted);

    // At high minArea (> 0.25), BOTH A and B drop the interior kink vertex and share the exact edge!
    const partsA: string[] = [];
    const partsB: string[] = [];
    appendFeaturePath(partsA, topo, 0, px, py, 0.5);
    appendFeaturePath(partsB, topo, 1, px, py, 0.5);
    // Neither path contains the shifted x coordinate of vertex 1; both share exact endpoints.
    const kinkX = Math.round(px[1]! * 10) / 10;
    const end0 = `${Math.round(px[0]! * 10) / 10},${Math.round(py[0]! * 10) / 10}`;
    const end2 = `${Math.round(px[2]! * 10) / 10},${Math.round(py[2]! * 10) / 10}`;
    expect(partsA[0]).toContain(end0);
    expect(partsA[0]).toContain(end2);
    expect(partsB[0]).toContain(end0);
    expect(partsB[0]).toContain(end2);
    expect(partsA[0]).not.toContain(`${kinkX},`);
    expect(partsB[0]).not.toContain(`${kinkX},`);

    // DPR-aware minArea scales strictly as 1 / (scale * dpr)^2.
    const a1 = computeMinArea(fitted, 1, 0.25);
    const a2 = computeMinArea(fitted, 2, 0.25);
    expect(a1 / a2).toBeCloseTo(4, 6);
  });

  it('supports GeoJSON MultiPolygon and Point geometries', () => {
    const fc: GeoJSONFeatureCollection = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: 'islands',
          properties: { name: 'Two Islands' },
          geometry: {
            type: 'MultiPolygon',
            coordinates: [
              [[[0, 0], [2, 0], [2, 2], [0, 2], [0, 0]]],
              [[[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]]],
            ],
          },
        },
        {
          type: 'Feature',
          id: 'pin',
          properties: { name: 'Pin' },
          geometry: { type: 'Point', coordinates: [5, 5] },
        },
      ],
    };
    const topo = ingestTopology(fc);
    expect(topo.featureCount).toBe(2);
    // Largest-ring centroid for islands should fall in the 10x10 island [15, 5], not in the ocean.
    expect(topo.featureCentroids[0]).toBeCloseTo(15, 3);
    expect(topo.featureCentroids[1]).toBeCloseTo(5, 3);
    // Point centroid is [5, 5].
    expect(topo.featureCentroids[2]).toBeCloseTo(5, 3);
    expect(topo.featureCentroids[3]).toBeCloseTo(5, 3);
  });
});

describe('@axylo/geo projections', () => {
  it('equalEarth projects north-up and inverts accurately across the globe', () => {
    const out: [number, number] = [0, 0];
    const inv: [number, number] = [0, 0];
    const samples: [number, number][] = [
      [0, 0],
      [-74.006, 40.7128],
      [139.6917, 35.6895],
      [-43.1729, -22.9068],
      [151.2093, -33.8688],
      [0, 80],
    ];
    for (const [lon, lat] of samples) {
      expect(equalEarth.project(lon, lat, out)).toBe(true);
      if (lat > 0) expect(out[1]).toBeLessThan(0);
      if (lat < 0) expect(out[1]).toBeGreaterThan(0);
      expect(equalEarth.invert!(out[0], out[1], inv)).toBe(true);
      expect(inv[0]).toBeCloseTo(lon, 4);
      expect(inv[1]).toBeCloseTo(lat, 4);
    }
  });

  it('albersUsa projects CONUS, Alaska (incl. Aleutian cross-180°), and Hawaii cleanly without overlap', () => {
    const ny: [number, number] = [0, 0];
    const la: [number, number] = [0, 0];
    const anc: [number, number] = [0, 0];
    const aleutian: [number, number] = [0, 0];
    const hnl: [number, number] = [0, 0];
    const london: [number, number] = [0, 0];

    expect(albersUsa.project(-74.0, 40.7, ny)).toBe(true);
    expect(albersUsa.project(-118.2, 34.0, la)).toBe(true);
    expect(albersUsa.project(-149.9, 61.2, anc)).toBe(true);
    expect(albersUsa.project(174.1, 52.2, aleutian)).toBe(true);
    expect(albersUsa.project(-157.8, 21.3, hnl)).toBe(true);
    expect(albersUsa.project(-0.1, 51.5, london)).toBe(false);

    // East/West ordering in CONUS: LA is west of NY.
    expect(la[0]).toBeLessThan(ny[0]);
    // Alaska inset is bottom-left, Hawaii inset is to the right of Alaska and below CONUS.
    expect(anc[1]).toBeGreaterThan(la[1]);
    expect(hnl[0]).toBeGreaterThan(anc[0]);
    expect(hnl[1]).toBeGreaterThan(la[1]);

    // Inverse round-trips for CONUS, Alaska, and Hawaii.
    const inv: [number, number] = [0, 0];
    for (const [lon, lat, pt] of [
      [-96, 38, [0, 0] as [number, number]],
      [-74.0, 40.7, ny],
      [-149.9, 61.2, anc],
      [-157.8, 21.3, hnl],
    ] as const) {
      expect(albersUsa.project(lon, lat, pt as [number, number])).toBe(true);
      expect(albersUsa.invert!(pt[0], pt[1], inv)).toBe(true);
      expect(inv[0]).toBeCloseTo(lon, 2);
      expect(inv[1]).toBeCloseTo(lat, 2);
    }
  });

  it('mercator clips cleanly at ±85.05° and identity passes through coordinates', () => {
    const p85: [number, number] = [0, 0];
    const p89: [number, number] = [0, 0];
    const pNeg89: [number, number] = [0, 0];
    expect(mercator.project(10, 85.05, p85)).toBe(true);
    expect(mercator.project(10, 89.9, p89)).toBe(true);
    expect(mercator.project(10, -89.9, pNeg89)).toBe(true);
    expect(p89[1]).toBeCloseTo(p85[1], 8);
    expect(pNeg89[1]).toBeCloseTo(-p85[1], 8);

    const inv: [number, number] = [0, 0];
    expect(mercator.invert!(p85[0], p85[1], inv)).toBe(true);
    expect(inv[0]).toBeCloseTo(10, 5);
    expect(inv[1]).toBeCloseTo(85.05, 4);

    const idOut: [number, number] = [0, 0];
    expect(identity.project(123.5, -45.25, idOut)).toBe(true);
    expect(idOut).toEqual([123.5, -45.25]);
    expect(identity.invert!(123.5, -45.25, inv)).toBe(true);
    expect(inv).toEqual([123.5, -45.25]);
  });
});

describe('@axylo/geo 3,200-county stress test & choropleth driver', () => {
  const COLS = 64;
  const ROWS = 50; // 3,200 counties!
  const topoRaw = buildSyntheticCountyTopoJSON(COLS, ROWS, 5);
  const topo = ingestTopology(topoRaw);

  it('keeps 3,200-county (~40k vertex) typed-array footprint <= 12 B/vertex and < 1.5 MiB total', () => {
    expect(topo.featureCount).toBe(3200);
    expect(topo.vertexCount).toBeGreaterThan(35_000);

    const vertexWeightBytes = topo.lon.byteLength + topo.lat.byteLength + (topo.arcWeights?.byteLength ?? 0);
    expect(vertexWeightBytes / topo.vertexCount).toBeLessThanOrEqual(12);

    const totalTypedBytes =
      vertexWeightBytes +
      topo.arcStarts.byteLength +
      topo.ringArcs.byteLength +
      topo.ringStarts.byteLength +
      topo.featureRingStarts.byteLength +
      topo.featureBbox.byteLength +
      topo.featureCentroids.byteLength;
    expect(totalTypedBytes).toBeLessThan(1.5 * 1024 * 1024);
  });

  it('renders 3,200 counties in <= 16 SVG <path> elements, CSP-safe, with accurate hit-test, azimuth nav, table & sync keys', async () => {
    const values: Record<string, number | null> = {};
    for (let i = 0; i < topo.featureCount; i++) {
      values[topo.featureIds[i]!] = i % 97 === 0 ? null : ((i * 37) % 1000) / 10;
    }

    const doc = new FakeDoc(2);
    const container = doc.createElement('div');
    let capturedHost!: ShellHost<unknown, unknown, unknown>;
    const chart = choropleth(
      container as unknown as HTMLElement,
      {
        topology: topo,
        values,
        projection: 'albersUsa',
        bins: 7,
        label: 'US County Metrics',
      },
      {
        size: { width: 960, height: 600 },
        features: [{
          id: 'probe',
          setup(h) { capturedHost = h as ShellHost<unknown, unknown, unknown>; },
        }],
      },
    );
    await chart.ready;

    const svg = capturedHost.svg as unknown as FakeEl;
    const paths = collectElements(svg, 'path');
    // 7 bin paths + 1 missing path + 1 shared-border path = 9 <= 16!
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.length).toBeLessThanOrEqual(16);

    // Strict CSP: zero inline `style` attributes anywhere in rendered SVG!
    for (const el of collectElements(svg)) {
      expect(el.hasAttribute('style')).toBe(false);
    }

    // Geometry reported cleanly.
    const geom = capturedHost.geometry!();
    expect(geom).not.toBeNull();
    expect(geom!.plot.width).toBeGreaterThan(900);
    expect(geom!.plot.height).toBeGreaterThan(550);

    // Lazy lookup hit-test accuracy on 60 sampled counties across the grid.
    const lookup = capturedHost.lookup!()!;
    expect(lookup).not.toBeNull();
    const fitted = fitProjection(topo, albersUsa, 960, 600, {
      top: geom!.plot.top,
      left: geom!.plot.left,
      right: 960 - geom!.plot.left - geom!.plot.width,
      bottom: 600 - geom!.plot.top - geom!.plot.height,
    });
    const pt: [number, number] = [0, 0];
    let exactHits = 0;
    for (let sample = 0; sample < 60; sample++) {
      const f = (sample * 53 + 17) % topo.featureCount;
      expect(fitted.project(topo.featureCentroids[f * 2]!, topo.featureCentroids[f * 2 + 1]!, pt)).toBe(true);
      const hit = lookup.hit(pt[0], pt[1]);
      if (hit && hit.index === f && hit.distance === 0) exactHits++;
    }
    expect(exactHits).toBe(60);

    // Direct createGeoLookup also works standalone and stays lazy until first hit().
    const standaloneLookup = createGeoLookup(topo, fitted, geom!.plot);
    expect(fitted.project(topo.featureCentroids[1000 * 2]!, topo.featureCentroids[1000 * 2 + 1]!, pt)).toBe(true);
    expect(standaloneLookup.hit(pt[0], pt[1])).toEqual({ index: 1000, distance: 0 });
    expect(standaloneLookup.hit(-50, -50)).toBeNull();

    // Verify driver hooks directly (azimuth nav, table, focusCoords, keyOf/resolveKey).
    const prep = choroplethDriver.prepare({ topology: topo, values, projection: 'albersUsa', bins: 7 }, sink);
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    const state = prep.state;
    choroplethDriver.measureAndRender(state, { width: 960, height: 600, theme: { values: {}, forcedColors: false }, locale: 'en', dpr: 2 }, svg as unknown as SVGSVGElement, 31);

    // Center county (row=25, col=32): index = 25 * 64 + 32 = 1632.
    const center = 25 * COLS + 32;
    expect(choroplethDriver.navigate(state, center, 'ArrowRight')).toBe(center + 1);
    expect(choroplethDriver.navigate(state, center, 'ArrowLeft')).toBe(center - 1);
    // Higher row = higher latitude (North = smaller SVG y = ArrowUp).
    expect(choroplethDriver.navigate(state, center, 'ArrowUp')).toBe((25 + 1) * COLS + 32);
    expect(choroplethDriver.navigate(state, center, 'ArrowDown')).toBe((25 - 1) * COLS + 32);
    expect(choroplethDriver.navigate(state, center, 'Home')).toBe(0);
    expect(choroplethDriver.navigate(state, center, 'End')).toBe(3199);
    expect(choroplethDriver.navigate(state, 500, 'PageDown')).toBe(820);
    expect(choroplethDriver.navigate(state, 500, 'PageUp')).toBe(180);

    // focusCoords produces finite coordinates inside plot.
    const fc = choroplethDriver.focusCoords!(state, center);
    expect(fc).not.toBeNull();
    expect(Number.isFinite(fc!.x)).toBe(true);
    expect(Number.isFinite(fc!.y)).toBe(true);

    // keyOf / resolveKey round-trip for axylo/sync v2.
    const key = choroplethDriver.keyOf!(state, center);
    expect(key).toBe(topo.featureIds[center]);
    expect(choroplethDriver.resolveKey!(state, key!)).toBe(center);
    expect(choroplethDriver.resolveKey!(state, 'nonexistent')).toBe(-1);

    // Paginated HTML table + CSV formatter compatibility.
    const page0 = choroplethDriver.table(state, 0, 25);
    expect(page0.columns).toEqual(['Region', 'ID', 'Value']);
    expect(page0.total).toBe(3200);
    expect(page0.rows.length).toBe(25);
    expect(page0.rows[0]![1]).toBe(topo.featureIds[0]);
    const pageLast = choroplethDriver.table(state, 999, 25);
    expect(pageLast.page).toBe(127);
    expect(pageLast.rows.length).toBe(25);
    const csvPage = choroplethDriver.table(state, 0, 5, (v) => (Number.isFinite(v) ? String(v) : ''));
    expect(csvPage.rows[0]![2]).toBe(''); // index 0 % 97 === 0 => missing => empty CSV cell

    chart.destroy();
  });
});

describe('@axylo/geo geoBubble & geoFlow drivers', () => {
  const miniTopo: GeoJSONFeatureCollection = {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        id: 'CA',
        properties: { name: 'California' },
        geometry: { type: 'Polygon', coordinates: [[[-124, 32], [-114, 32], [-114, 42], [-124, 42], [-124, 32]]] },
      },
      {
        type: 'Feature',
        id: 'TX',
        properties: { name: 'Texas' },
        geometry: { type: 'Polygon', coordinates: [[[-106, 26], [-94, 26], [-94, 36], [-106, 36], [-106, 26]]] },
      },
      {
        type: 'Feature',
        id: 'NY',
        properties: { name: 'New York' },
        geometry: { type: 'Polygon', coordinates: [[[-80, 40], [-72, 40], [-72, 45], [-80, 45], [-80, 40]]] },
      },
    ],
  };

  it('geoBubble renders 1 base <path>, proportional descending circles, hit-test, azimuth nav, table & sync keys', async () => {
    const doc = new FakeDoc(1);
    const container = doc.createElement('div');
    let host!: ShellHost<unknown, unknown, unknown>;
    const chart = geoBubble(
      container as unknown as HTMLElement,
      {
        topology: miniTopo,
        projection: 'equalEarth',
        radiusRange: [4, 20],
        data: [
          { id: 'NY', value: 25 },
          { id: 'CA', value: 100 },
          { id: 'TX', value: 64 },
        ],
      },
      {
        size: { width: 640, height: 360 },
        features: [{ id: 'probe', setup(h) { host = h as ShellHost<unknown, unknown, unknown>; } }],
      },
    );
    await chart.ready;

    const svg = host.svg as unknown as FakeEl;
    const basePaths = collectElements(svg, 'path');
    expect(basePaths.length).toBe(1);
    const circles = collectElements(svg, 'circle');
    expect(circles.length).toBe(3);

    // Sorted descending by value: CA (r=20), TX (r=16), NY (r=10).
    const radii = circles.map((c) => Number(c.getAttribute('r')));
    expect(radii[0]).toBeCloseTo(20, 1);
    expect(radii[1]).toBeCloseTo(16, 1);
    expect(radii[2]).toBeCloseTo(10, 1);

    // Strict CSP: zero style attributes.
    for (const el of collectElements(svg)) expect(el.hasAttribute('style')).toBe(false);

    // Hit-test each bubble center.
    const lookup = host.lookup!()!;
    for (let i = 0; i < circles.length; i++) {
      const cx = Number(circles[i]!.getAttribute('cx'));
      const cy = Number(circles[i]!.getAttribute('cy'));
      const hit = lookup.hit(cx, cy);
      expect(hit).not.toBeNull();
      expect(hit!.index).toBe(i);
    }

    // Driver hooks: azimuth nav, table, focusCoords, keyOf/resolveKey.
    const prep = geoBubbleDriver.prepare({
      topology: miniTopo,
      data: [{ id: 'NY', value: 25 }, { id: 'CA', value: 100 }, { id: 'TX', value: 64 }],
    }, sink);
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    geoBubbleDriver.measureAndRender(prep.state, { width: 640, height: 360, theme: { values: {}, forcedColors: false }, locale: 'en' }, svg as unknown as SVGSVGElement, 31);

    // Index 0 = CA (west), 1 = TX (middle), 2 = NY (east).
    expect(geoBubbleDriver.keyOf!(prep.state, 0)).toBe('CA');
    expect(geoBubbleDriver.resolveKey!(prep.state, 'NY')).toBe(2);
    expect(geoBubbleDriver.navigate(prep.state, 0, 'ArrowRight')).toBe(1);
    expect(geoBubbleDriver.navigate(prep.state, 1, 'ArrowRight')).toBe(2);
    expect(geoBubbleDriver.navigate(prep.state, 2, 'ArrowLeft')).toBe(1);
    expect(geoBubbleDriver.focusCoords!(prep.state, 0)?.r).toBeGreaterThan(20);
    const tbl = geoBubbleDriver.table(prep.state, 0, 10);
    expect(tbl.columns).toEqual(['Region', 'ID', 'Value']);
    expect(tbl.rows.length).toBe(3);

    chart.destroy();
  });

  it('geoFlow renders 1 base <path>, curved quadratic arcs with proportional width, hit-test, nav, table & sync keys', async () => {
    const doc = new FakeDoc(1);
    const container = doc.createElement('div');
    let host!: ShellHost<unknown, unknown, unknown>;
    const chart = geoFlow(
      container as unknown as HTMLElement,
      {
        topology: miniTopo,
        projection: 'equalEarth',
        widthRange: [1, 9],
        flows: [
          { from: 'CA', to: 'NY', value: 100 },
          { from: 'TX', to: 'NY', value: 50 },
        ],
      },
      {
        size: { width: 640, height: 360 },
        features: [{ id: 'probe', setup(h) { host = h as ShellHost<unknown, unknown, unknown>; } }],
      },
    );
    await chart.ready;

    const svg = host.svg as unknown as FakeEl;
    const allPaths = collectElements(svg, 'path');
    const basePaths = allPaths.filter((p) => p.getAttribute('class') === 'axylo-geo-base');
    const flowPaths = allPaths.filter((p) => p.getAttribute('class') === 'axylo-geo-flow');
    expect(basePaths.length).toBe(1);
    expect(flowPaths.length).toBe(2);
    expect(flowPaths[0]!.getAttribute('d')).toMatch(/^M[\d.-]+,[\d.-]+Q[\d.-]+,[\d.-]+ [\d.-]+,[\d.-]+$/);
    expect(Number(flowPaths[0]!.getAttribute('stroke-width'))).toBeGreaterThan(
      Number(flowPaths[1]!.getAttribute('stroke-width')),
    );

    // Strict CSP: zero style attributes.
    for (const el of collectElements(svg)) expect(el.hasAttribute('style')).toBe(false);

    // Driver hooks + hit-test on arc peak.
    const prep = geoFlowDriver.prepare({
      topology: miniTopo,
      flows: [
        { from: 'CA', to: 'NY', value: 100 },
        { from: 'TX', to: 'NY', value: 50 },
      ],
    }, sink);
    expect(prep.ok).toBe(true);
    if (!prep.ok) return;
    geoFlowDriver.measureAndRender(prep.state, { width: 640, height: 360, theme: { values: {}, forcedColors: false }, locale: 'en' }, svg as unknown as SVGSVGElement, 31);

    const fc0 = geoFlowDriver.focusCoords!(prep.state, 0)!;
    expect(fc0).not.toBeNull();
    const lookup = geoFlowDriver.createLookup!(prep.state);
    const hit0 = lookup.hit(fc0.x, fc0.y);
    expect(hit0).not.toBeNull();
    expect(hit0!.index).toBe(0);

    expect(geoFlowDriver.keyOf!(prep.state, 0)).toBe('CA->NY');
    expect(geoFlowDriver.resolveKey!(prep.state, 'TX->NY')).toBe(1);
    // Endpoint cross-filter resolution works by feature ID too!
    expect(geoFlowDriver.resolveKey!(prep.state, 'TX')).toBe(1);
    expect(geoFlowDriver.navigate(prep.state, 0, 'End')).toBe(1);
    expect(geoFlowDriver.navigate(prep.state, 1, 'Home')).toBe(0);

    const tbl = geoFlowDriver.table(prep.state, 0, 10);
    expect(tbl.columns).toEqual(['Origin', 'Destination', 'ID', 'Value']);
    expect(tbl.rows[0]).toEqual(['California', 'New York', 'CA->NY', '100']);

    chart.destroy();
  });
});

describe('@axylo/geo bundle hygiene & gzip-9 budget', () => {
  const pkgRoot = path.resolve(import.meta.dirname, '..');

  it('bare import of @axylo/geo tree-shakes to 0 B', async () => {
    const res = await build({
      stdin: {
        contents: `import '${path.join(pkgRoot, 'src/index.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      write: false,
      define: { __DEV__: 'false' },
    });
    expect(res.outputFiles[0]!.contents.length).toBe(0);
  });

  it('production choropleth bundle stays <= 14 KiB gz9 (both standalone and with axylo/shell)', async () => {
    const standalone = await build({
      stdin: {
        contents: `export { choropleth, choroplethDriver } from '${path.join(pkgRoot, 'src/choropleth.ts')}';`,
        resolveDir: pkgRoot,
      },
      bundle: true,
      minify: true,
      format: 'esm',
      external: ['axylo/shell'],
      write: false,
      define: { __DEV__: 'false' },
    });
    const standaloneGz = zlib.gzipSync(standalone.outputFiles[0]!.contents, { level: 9 }).length;

    const withShell = await build({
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
    const totalGz = zlib.gzipSync(withShell.outputFiles[0]!.contents, { level: 9 }).length;

    expect(standaloneGz).toBeLessThanOrEqual(14 * 1024);
    expect(totalGz).toBeLessThanOrEqual(14.5 * 1024);
  });

  it('clears cached projected coordinates when plot shrinks too small so focusCoords returns null', () => {
    const doc = new FakeDoc();
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg') as unknown as SVGSVGElement;
    const twoRegionGeoJson = {
      type: 'FeatureCollection' as const,
      features: [
        { type: 'Feature' as const, id: 'A', properties: { name: 'Alpha' }, geometry: { type: 'Polygon' as const, coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]] } },
        { type: 'Feature' as const, id: 'B', properties: { name: 'Beta' }, geometry: { type: 'Polygon' as const, coordinates: [[[10, 0], [20, 0], [20, 10], [10, 10], [10, 0]]] } },
      ],
    };
    const envBig = { width: 400, height: 300, theme: { values: {}, forcedColors: false }, locale: 'en', dpr: 1 };
    const envTiny = { width: 4, height: 4, theme: { values: {}, forcedColors: false }, locale: 'en', dpr: 1 };
    const sink = { report() {} };

    const cs = choroplethDriver.prepare({ topology: twoRegionGeoJson, values: { A: 10, B: 20 } }, sink);
    if (!cs.ok) throw new Error('fail');
    choroplethDriver.measureAndRender(cs.state, envBig, svg, 31);
    expect(choroplethDriver.focusCoords!(cs.state, 0)).not.toBeNull();
    choroplethDriver.measureAndRender(cs.state, envTiny, svg, 31);
    expect(choroplethDriver.focusCoords!(cs.state, 0)).toBeNull();

    const bs = geoBubbleDriver.prepare({ topology: twoRegionGeoJson, data: [{ id: 'A', value: 10 }] }, sink);
    if (!bs.ok) throw new Error('fail');
    geoBubbleDriver.measureAndRender(bs.state, envBig, svg, 31);
    expect(geoBubbleDriver.focusCoords!(bs.state, 0)).not.toBeNull();
    geoBubbleDriver.measureAndRender(bs.state, envTiny, svg, 31);
    expect(geoBubbleDriver.focusCoords!(bs.state, 0)).toBeNull();

    const fs = geoFlowDriver.prepare({ topology: twoRegionGeoJson, flows: [{ from: 'A', to: 'B', value: 10 }] }, sink);
    if (!fs.ok) throw new Error('fail');
    geoFlowDriver.measureAndRender(fs.state, envBig, svg, 31);
    expect(geoFlowDriver.focusCoords!(fs.state, 0)).not.toBeNull();
    geoFlowDriver.measureAndRender(fs.state, envTiny, svg, 31);
    expect(geoFlowDriver.focusCoords!(fs.state, 0)).toBeNull();
  });
});
