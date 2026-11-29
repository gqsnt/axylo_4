import type {
  Diagnostic,
  DiagnosticSink,
  LookupHit,
  LookupIndex,
  NavigationKey,
  PlotRect,
  RenderEnv,
  TablePage,
} from 'axylo/shell';
import type { FittedProjection } from './projections.js';

declare const __DEV__: boolean | undefined;

export interface TopoJSONTransform {
  readonly scale: readonly [number, number];
  readonly translate: readonly [number, number];
}

export interface TopoJSONGeometry {
  readonly type: string;
  readonly id?: string | number;
  readonly properties?: Readonly<Record<string, unknown>> | null;
  readonly arcs?: readonly unknown[];
  readonly coordinates?: readonly number[];
  readonly geometries?: readonly TopoJSONGeometry[];
}

export interface TopoJSONTopology {
  readonly type: 'Topology';
  readonly transform?: TopoJSONTransform;
  readonly arcs: readonly (readonly (readonly number[])[])[];
  readonly objects: Readonly<Record<string, TopoJSONGeometry>>;
}

export interface GeoJSONGeometry {
  readonly type: string;
  readonly coordinates?: unknown;
}

export interface GeoJSONFeature {
  readonly type: 'Feature';
  readonly id?: string | number;
  readonly properties?: Readonly<Record<string, unknown>> | null;
  readonly geometry: GeoJSONGeometry | null;
}

export interface GeoJSONFeatureCollection {
  readonly type: 'FeatureCollection';
  readonly features: readonly GeoJSONFeature[];
}

export interface IngestOptions {
  readonly object?: string;
  readonly idProperty?: string;
  readonly nameProperty?: string;
  readonly simplify?: boolean;
}

/** Flat typed-array representation of vector map topology (<= 12 B/vertex on vertex + weight buffers). */
export interface GeoTopology {
  readonly lon: Float32Array;
  readonly lat: Float32Array;
  readonly arcStarts: Int32Array;
  readonly ringArcs: Int32Array;
  readonly ringStarts: Int32Array;
  readonly featureRingStarts: Int32Array;
  readonly featureIds: readonly string[];
  readonly featureNames: readonly string[];
  readonly featureBbox: Float32Array;
  readonly featureCentroids: Float32Array;
  readonly bbox: readonly [number, number, number, number];
  readonly featureCount: number;
  readonly arcCount: number;
  readonly ringCount: number;
  readonly vertexCount: number;
  readonly arcWeights?: Float32Array;
}

export type TopologyInput = GeoTopology | TopoJSONTopology | GeoJSONFeatureCollection;

export function isGeoTopology(input: unknown): input is GeoTopology {
  return (
    typeof input === 'object' &&
    input !== null &&
    (input as GeoTopology).lon instanceof Float32Array &&
    (input as GeoTopology).arcStarts instanceof Int32Array
  );
}

const ID_KEYS = ['id', 'ID', 'GEOID', 'geoid', 'fips', 'FIPS', 'code', 'iso_a3', 'name', 'NAME'] as const;
const NAME_KEYS = ['name', 'NAME', 'label', 'title', 'NAMELSAD'] as const;

function pickProp(
  props: Readonly<Record<string, unknown>> | null | undefined,
  keys: readonly string[],
  custom?: string,
): string | undefined {
  if (!props) return undefined;
  const tryKey = (k: string): string | undefined => {
    const v = props[k];
    return typeof v === 'string' && v ? v : typeof v === 'number' && Number.isFinite(v) ? String(v) : undefined;
  };
  if (custom) {
    const c = tryKey(custom);
    if (c !== undefined) return c;
  }
  for (let i = 0; i < keys.length; i++) {
    const v = tryKey(keys[i]!);
    if (v !== undefined) return v;
  }
  return undefined;
}

/** Shared signed-arc ring vertex walker used across metrics, path encoding, and ray-casting PIP. */
function walkRing(
  arcStarts: Int32Array,
  ringArcs: Int32Array,
  raStart: number,
  raEnd: number,
  visit: (vi: number) => void,
): void {
  for (let ra = raStart; ra < raEnd; ra++) {
    const raw = ringArcs[ra]!;
    const rev = raw < 0;
    const arc = rev ? ~raw : raw;
    const aStart = arcStarts[arc]!;
    const aEnd = arcStarts[arc + 1]!;
    const step = rev ? -1 : 1;
    const from = rev ? aEnd - 1 : aStart;
    const count = aEnd - aStart;
    for (let k = ra > raStart ? 1 : 0; k < count; k++) {
      visit(from + k * step);
    }
  }
}

/** Computes Visvalingam–Whyatt effective triangle areas per shared arc (endpoints = Infinity). */
export function computeArcWeights(lon: Float32Array, lat: Float32Array, arcStarts: Int32Array): Float32Array {
  const weights = new Float32Array(lon.length);
  const arcCount = arcStarts.length - 1;
  let cap = 0;
  let prev = new Int32Array(0);
  let next = new Int32Array(0);
  let area = new Float64Array(0);
  let heap = new Int32Array(0);
  let pos = new Int32Array(0);

  for (let a = 0; a < arcCount; a++) {
    const start = arcStarts[a]!;
    const len = arcStarts[a + 1]! - start;
    if (len <= 0) continue;
    weights[start] = weights[start + len - 1] = Infinity;
    if (len <= 2) continue;

    if (len > cap) {
      cap = Math.max(len, cap * 2);
      prev = new Int32Array(cap);
      next = new Int32Array(cap);
      area = new Float64Array(cap);
      heap = new Int32Array(cap);
      pos = new Int32Array(cap);
    }

    const tri = (i: number, j: number, k: number): number => {
      const xi = lon[start + i]!;
      const yi = lat[start + i]!;
      return 0.5 * Math.abs((xi - lon[start + k]!) * (lat[start + j]! - yi) - (xi - lon[start + j]!) * (lat[start + k]! - yi));
    };

    let hSize = 0;
    const swap = (i: number, j: number): void => {
      const vi = heap[i]!;
      const vj = heap[j]!;
      heap[i] = vj;
      heap[j] = vi;
      pos[vj] = i;
      pos[vi] = j;
    };
    const up = (i: number): void => {
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (area[heap[i]!]! < area[heap[p]!]!) {
          swap(i, p);
          i = p;
        } else break;
      }
    };
    const down = (i: number): void => {
      for (;;) {
        const l = (i << 1) + 1;
        if (l >= hSize) break;
        const r = l + 1;
        const sm = r < hSize && area[heap[r]!]! < area[heap[l]!]! ? r : l;
        if (area[heap[sm]!]! < area[heap[i]!]!) {
          swap(i, sm);
          i = sm;
        } else break;
      }
    };

    prev[0] = next[len - 1] = pos[0] = pos[len - 1] = -1;
    next[0] = 1;
    prev[len - 1] = len - 2;
    for (let i = 1; i < len - 1; i++) {
      prev[i] = i - 1;
      next[i] = i + 1;
      area[i] = tri(i - 1, i, i + 1);
      heap[hSize] = i;
      pos[i] = hSize;
      up(hSize++);
    }

    let maxA = 0;
    while (hSize > 0) {
      const v = heap[0]!;
      weights[start + v] = maxA = area[v]! < maxA ? maxA : area[v]!;
      pos[v] = -1;
      if (--hSize > 0) {
        pos[(heap[0] = heap[hSize]!)] = 0;
        down(0);
      }
      const p = prev[v]!;
      const n = next[v]!;
      next[p] = n;
      prev[n] = p;
      if (p > 0 && pos[p]! >= 0) {
        area[p] = tri(prev[p]!, p, n);
        up(pos[p]!);
        down(pos[p]!);
      }
      if (n < len - 1 && pos[n]! >= 0) {
        area[n] = tri(p, n, next[n]!);
        up(pos[n]!);
        down(pos[n]!);
      }
    }
  }
  return weights;
}

function finalizeTopology(
  lon: Float32Array,
  lat: Float32Array,
  arcStarts: Int32Array,
  ringArcs: Int32Array,
  ringStarts: Int32Array,
  featureRingStarts: Int32Array,
  featureIds: readonly string[],
  featureNames: readonly string[],
  points: ReadonlyMap<number, readonly [number, number]>,
  simplify?: boolean,
): GeoTopology {
  const fCount = featureIds.length;
  const featureBbox = new Float32Array(fCount * 4);
  const featureCentroids = new Float32Array(fCount * 2);
  let g0 = Infinity;
  let g1 = Infinity;
  let g2 = -Infinity;
  let g3 = -Infinity;

  for (let f = 0; f < fCount; f++) {
    const r0 = featureRingStarts[f]!;
    const r1 = featureRingStarts[f + 1]!;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let bestA = -1;
    let bestCx = NaN;
    let bestCy = NaN;

    for (let r = r0; r < r1; r++) {
      let a2 = 0;
      let cx = 0;
      let cy = 0;
      let fx = NaN;
      let fy = NaN;
      let px = NaN;
      let py = NaN;
      let has = false;

      walkRing(arcStarts, ringArcs, ringStarts[r]!, ringStarts[r + 1]!, (vi) => {
        const x = lon[vi]!;
        const y = lat[vi]!;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (!has) {
          fx = px = x;
          fy = py = y;
          has = true;
        } else {
          const cr = px * y - x * py;
          a2 += cr;
          cx += (px + x) * cr;
          cy += (py + y) * cr;
          px = x;
          py = y;
        }
      });
      if (has && (px !== fx || py !== fy)) {
        const cr = px * fy - fx * py;
        a2 += cr;
        cx += (px + fx) * cr;
        cy += (py + fy) * cr;
      }
      const absA = Math.abs(a2);
      if (absA > 1e-12 && absA > bestA) {
        bestA = absA;
        bestCx = cx / (3 * a2);
        bestCy = cy / (3 * a2);
      }
    }

    if (!Number.isFinite(minX)) {
      const pt = points.get(f);
      minX = maxX = bestCx = pt ? pt[0] : 0;
      minY = maxY = bestCy = pt ? pt[1] : 0;
    } else if (!Number.isFinite(bestCx + bestCy)) {
      bestCx = (minX + maxX) * 0.5;
      bestCy = (minY + maxY) * 0.5;
    }

    featureBbox[f * 4] = minX;
    featureBbox[f * 4 + 1] = minY;
    featureBbox[f * 4 + 2] = maxX;
    featureBbox[f * 4 + 3] = maxY;
    featureCentroids[f * 2] = bestCx;
    featureCentroids[f * 2 + 1] = bestCy;
    if (minX < g0) g0 = minX;
    if (minY < g1) g1 = minY;
    if (maxX > g2) g2 = maxX;
    if (maxY > g3) g3 = maxY;
  }

  return {
    lon,
    lat,
    arcStarts,
    ringArcs,
    ringStarts,
    featureRingStarts,
    featureIds,
    featureNames,
    featureBbox,
    featureCentroids,
    bbox: Number.isFinite(g0) ? [g0, g1, g2, g3] : [0, 0, 0, 0],
    featureCount: fCount,
    arcCount: arcStarts.length - 1,
    ringCount: ringStarts.length - 1,
    vertexCount: lon.length,
    arcWeights: simplify === false ? undefined : computeArcWeights(lon, lat, arcStarts),
  };
}

function ringsOf<T>(type: string, data: unknown): readonly T[] {
  if (!Array.isArray(data)) return [];
  if (type === 'Polygon') return data as readonly T[];
  if (type === 'MultiPolygon') {
    const out: T[] = [];
    for (let p = 0; p < data.length; p++) {
      const poly = data[p] as readonly T[];
      for (let r = 0; r < poly.length; r++) out.push(poly[r]!);
    }
    return out;
  }
  return [];
}

function ingestTopoJSON(topo: TopoJSONTopology, opt?: IngestOptions): GeoTopology {
  const key = opt?.object ?? Object.keys(topo.objects)[0];
  const root = key ? topo.objects[key] : undefined;
  const arcN = topo.arcs.length;
  let vN = 0;
  for (let a = 0; a < arcN; a++) vN += topo.arcs[a]!.length;

  const lon = new Float32Array(vN);
  const lat = new Float32Array(vN);
  const arcStarts = new Int32Array(arcN + 1);
  const tr = topo.transform;
  const sx = tr?.scale[0] ?? 1;
  const sy = tr?.scale[1] ?? 1;
  const tx = tr?.translate[0] ?? 0;
  const ty = tr?.translate[1] ?? 0;

  let v = 0;
  for (let a = 0; a < arcN; a++) {
    arcStarts[a] = v;
    const arc = topo.arcs[a]!;
    let ax = 0;
    let ay = 0;
    for (let i = 0; i < arc.length; i++) {
      const p = arc[i]!;
      const x = p[0] ?? 0;
      const y = p[1] ?? 0;
      lon[v] = tr ? (ax += x) * sx + tx : x;
      lat[v] = tr ? (ay += y) * sy + ty : y;
      v++;
    }
  }
  arcStarts[arcN] = v;

  const geoms = !root ? [] : root.type === 'GeometryCollection' ? (root.geometries ?? []) : [root];
  const fN = geoms.length;
  const ids: string[] = new Array(fN);
  const names: string[] = new Array(fN);
  const fRingStarts = new Int32Array(fN + 1);
  const rStarts: number[] = [0];
  const rArcs: number[] = [];
  const points = new Map<number, readonly [number, number]>();

  let rN = 0;
  for (let f = 0; f < fN; f++) {
    const g = geoms[f]!;
    const id =
      (opt?.idProperty ? pickProp(g.properties, [], opt.idProperty) : undefined) ??
      (g.id !== undefined && g.id !== null && String(g.id) ? String(g.id) : undefined) ??
      pickProp(g.properties, ID_KEYS) ??
      String(f);
    ids[f] = id;
    names[f] = pickProp(g.properties, NAME_KEYS, opt?.nameProperty) ?? id;
    fRingStarts[f] = rN;

    const rings = ringsOf<readonly number[]>(g.type, g.arcs);
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r]!;
      for (let k = 0; k < ring.length; k++) rArcs.push(ring[k]!);
      rN++;
      rStarts.push(rArcs.length);
    }
    if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      points.set(f, tr ? [g.coordinates[0]! * sx + tx, g.coordinates[1]! * sy + ty] : [g.coordinates[0]!, g.coordinates[1]!]);
    }
  }
  fRingStarts[fN] = rN;

  return finalizeTopology(lon, lat, arcStarts, Int32Array.from(rArcs), Int32Array.from(rStarts), fRingStarts, ids, names, points, opt?.simplify);
}

function ingestGeoJSON(fc: GeoJSONFeatureCollection, opt?: IngestOptions): GeoTopology {
  const feats = fc.features;
  const fN = feats.length;
  const ids: string[] = new Array(fN);
  const names: string[] = new Array(fN);

  let vN = 0;
  let rN = 0;
  for (let f = 0; f < fN; f++) {
    const g = feats[f]?.geometry;
    if (!g) continue;
    const rings = ringsOf<readonly (readonly number[])[]>(g.type, g.coordinates);
    rN += rings.length;
    for (let r = 0; r < rings.length; r++) vN += rings[r]!.length;
  }

  const lon = new Float32Array(vN);
  const lat = new Float32Array(vN);
  const arcStarts = new Int32Array(rN + 1);
  const ringArcs = new Int32Array(rN);
  const ringStarts = new Int32Array(rN + 1);
  const fRingStarts = new Int32Array(fN + 1);
  const points = new Map<number, readonly [number, number]>();

  let v = 0;
  let r = 0;
  for (let f = 0; f < fN; f++) {
    const feat = feats[f]!;
    const id =
      (opt?.idProperty ? pickProp(feat.properties, [], opt.idProperty) : undefined) ??
      (feat.id !== undefined && feat.id !== null && String(feat.id) ? String(feat.id) : undefined) ??
      pickProp(feat.properties, ID_KEYS) ??
      String(f);
    ids[f] = id;
    names[f] = pickProp(feat.properties, NAME_KEYS, opt?.nameProperty) ?? id;
    fRingStarts[f] = r;

    const g = feat.geometry;
    if (!g) continue;
    const rings = ringsOf<readonly (readonly number[])[]>(g.type, g.coordinates);
    for (let k = 0; k < rings.length; k++) {
      const ring = rings[k]!;
      arcStarts[r] = v;
      ringArcs[r] = r;
      ringStarts[r] = r;
      for (let i = 0; i < ring.length; i++) {
        lon[v] = ring[i]![0] ?? 0;
        lat[v] = ring[i]![1] ?? 0;
        v++;
      }
      r++;
    }
    if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
      points.set(f, [(g.coordinates as number[])[0]!, (g.coordinates as number[])[1]!]);
    }
  }
  arcStarts[r] = v;
  ringStarts[r] = r;
  fRingStarts[fN] = r;

  return finalizeTopology(lon, lat, arcStarts, ringArcs, ringStarts, fRingStarts, ids, names, points, opt?.simplify);
}

/** Ingests TopoJSON, GeoJSON FeatureCollection, or passes through an existing GeoTopology. */
export function ingestTopology(input: TopologyInput, options?: IngestOptions): GeoTopology {
  if (isGeoTopology(input)) return input;
  if (input && typeof input === 'object') {
    if (input.type === 'Topology') return ingestTopoJSON(input, options);
    if (input.type === 'FeatureCollection') return ingestGeoJSON(input, options);
  }
  throw new Error('@axylo/geo: invalid topology');
}

/** Projects all topology vertices once into flat Float32Arrays (NaN for clipped vertices). */
export function projectTopologyVertices(
  topology: GeoTopology,
  fitted: FittedProjection,
): { readonly px: Float32Array; readonly py: Float32Array } {
  const n = topology.vertexCount;
  const px = new Float32Array(n);
  const py = new Float32Array(n);
  const pt: [number, number] = [0, 0];
  const proj = fitted.projection;
  const { scale, tx, ty } = fitted;
  const { lon, lat } = topology;
  for (let i = 0; i < n; i++) {
    if (proj.project(lon[i]!, lat[i]!, pt)) {
      px[i] = pt[0] * scale + tx;
      py[i] = pt[1] * scale + ty;
    } else {
      px[i] = py[i] = NaN;
    }
  }
  return { px, py };
}

/** Computes projected `[minX, minY, maxX, maxY]` per feature (`4 * featureCount`). */
export function computeProjectedBboxes(
  topology: GeoTopology,
  px: Float32Array,
  py: Float32Array,
  arcBbox?: Float32Array,
): Float32Array {
  const fN = topology.featureCount;
  const out = new Float32Array(fN * 4);
  const { featureRingStarts, ringStarts, ringArcs, arcStarts } = topology;
  for (let f = 0; f < fN; f++) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (let r = featureRingStarts[f]!, rEnd = featureRingStarts[f + 1]!; r < rEnd; r++) {
      for (let ra = ringStarts[r]!, raEnd = ringStarts[r + 1]!; ra < raEnd; ra++) {
        const raw = ringArcs[ra]!;
        const arc = raw < 0 ? ~raw : raw;
        if (arcBbox) {
          const ab = arc * 4;
          const x0 = arcBbox[ab]!;
          if (x0 !== x0) continue;
          const y0 = arcBbox[ab + 1]!;
          const x1 = arcBbox[ab + 2]!;
          const y1 = arcBbox[ab + 3]!;
          if (x0 < minX) minX = x0;
          if (y0 < minY) minY = y0;
          if (x1 > maxX) maxX = x1;
          if (y1 > maxY) maxY = y1;
        } else {
          for (let vi = arcStarts[arc]!, aEnd = arcStarts[arc + 1]!; vi < aEnd; vi++) {
            const x = px[vi]!;
            const y = py[vi]!;
            if (!Number.isFinite(x + y)) continue;
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
    }
    const b = f * 4;
    if (minX <= maxX) {
      out[b] = minX;
      out[b + 1] = minY;
      out[b + 2] = maxX;
      out[b + 3] = maxY;
    } else {
      out[b] = NaN;
    }
  }
  return out;
}

/** Computes DPR-aware Visvalingam–Whyatt area threshold scaled by `1 / (scale * dpr)^2`. */
export function computeMinArea(fitted: FittedProjection, dpr: number, tolerancePx2: number): number {
  if (!(tolerancePx2 > 0)) return 0;
  const denom = fitted.scale * (dpr > 1 ? dpr : 1);
  if (!(denom > 0)) return 0;
  const unit = (fitted.projection.name === 'identity' ? 1 : 180 / Math.PI) / denom;
  return tolerancePx2 * unit * unit;
}

function fmtTenthInt(n: number): string {
  const d = n % 10;
  return d ? (n > 0 ? `${(n - d) / 10}.${d}` : `-${(-n + d) / 10}.${-d}`) : String(n / 10);
}

export function fmtTenth(v: number): string {
  return fmtTenthInt(Math.round(v * 10));
}

/** Pre-encoded shared-arc projection cache: each unique arc is projected, simplified, and quantized ONCE. */
export interface ProjectedArcCache {
  readonly arcBbox: Float32Array;
  readonly fwd: string[];
  readonly rev: string[];
  readonly skipLen: Uint8Array;
  readonly ptCount: Int32Array;
}

function flushMeshRun(meshParts: string[], ptBuf: string[], start: number, end: number): void {
  if (end - start < 2) return;
  let ms = `M${ptBuf[start]!.slice(1)}`;
  for (let i = start + 1; i < end; i++) ms += ptBuf[i]!;
  meshParts.push(ms);
}

/**
 * Encodes every unique shared arc ONCE into tenth-pixel forward/reverse slices and per-arc bboxes.
 * When `meshParts` is supplied, also appends each unique arc's border stroke segment in the same pass.
 */
export function encodeArcCache(
  topology: GeoTopology,
  px: Float32Array,
  py: Float32Array,
  minArea: number,
  meshParts?: string[],
): ProjectedArcCache {
  const arcN = topology.arcCount;
  const { arcStarts } = topology;
  const weights = minArea > 0 ? topology.arcWeights : undefined;

  const arcBbox = new Float32Array(arcN * 4);
  const fwd: string[] = new Array(arcN);
  const rev: string[] = new Array(arcN);
  const skipLen = new Uint8Array(arcN * 2);
  const ptCount = new Int32Array(arcN);
  const ptBuf: string[] = [];

  for (let a = 0; a < arcN; a++) {
    const aStart = arcStarts[a]!;
    const aEnd = arcStarts[a + 1]!;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let m = 0;
    let startKept = false;
    let endKept = false;
    let prevQx = NaN;
    let prevQy = NaN;
    let runStart = 0;

    for (let vi = aStart; vi < aEnd; vi++) {
      const x = px[vi]!;
      const y = py[vi]!;
      if (!Number.isFinite(x + y)) {
        if (m > runStart) {
          if (meshParts) flushMeshRun(meshParts, ptBuf, runStart, m);
          runStart = m;
          prevQx = NaN;
        }
        continue;
      }
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;

      if (weights && weights[vi]! < minArea) continue;
      const qx = Math.round(x * 10);
      const qy = Math.round(y * 10);
      if (vi === aStart) startKept = true;
      if (vi === aEnd - 1) endKept = true;
      if (qx === prevQx && qy === prevQy) continue;
      prevQx = qx;
      prevQy = qy;
      ptBuf[m++] = `L${fmtTenthInt(qx)},${fmtTenthInt(qy)}`;
    }

    const ab = a * 4;
    if (minX <= maxX) {
      arcBbox[ab] = minX;
      arcBbox[ab + 1] = minY;
      arcBbox[ab + 2] = maxX;
      arcBbox[ab + 3] = maxY;
    } else {
      arcBbox[ab] = NaN;
    }

    ptCount[a] = m;
    if (!m) {
      fwd[a] = rev[a] = '';
      continue;
    }

    let fStr = '';
    for (let i = 0; i < m; i++) fStr += ptBuf[i]!;
    let rStr = '';
    for (let i = m - 1; i >= 0; i--) rStr += ptBuf[i]!;
    fwd[a] = fStr;
    rev[a] = rStr;
    if (startKept) skipLen[a * 2] = ptBuf[0]!.length;
    if (endKept) skipLen[a * 2 + 1] = ptBuf[m - 1]!.length;

    if (meshParts && m - runStart >= 2) {
      if (runStart === 0) meshParts.push(`M${fStr.slice(1)}`);
      else flushMeshRun(meshParts, ptBuf, runStart, m);
    }
  }

  return { arcBbox, fwd, rev, skipLen, ptCount };
}

/** Appends a single feature's rings straight from a pre-encoded `ProjectedArcCache`. */
export function appendCachedFeaturePath(
  parts: string[],
  topology: GeoTopology,
  featureIndex: number,
  cache: ProjectedArcCache,
): void {
  const { ringStarts, ringArcs, featureRingStarts } = topology;
  const { fwd, rev, skipLen, ptCount } = cache;
  for (let r = featureRingStarts[featureIndex]!, rEnd = featureRingStarts[featureIndex + 1]!; r < rEnd; r++) {
    const raStart = ringStarts[r]!;
    const raEnd = ringStarts[r + 1]!;
    let seg = '';
    let n = 0;
    for (let ra = raStart; ra < raEnd; ra++) {
      const raw = ringArcs[ra]!;
      const isRev = raw < 0;
      const arc = isRev ? ~raw : raw;
      const m = ptCount[arc]!;
      if (!m) continue;
      const skip = ra === raStart ? 0 : skipLen[arc * 2 + (isRev ? 1 : 0)]!;
      const add = skip ? m - 1 : m;
      if (add > 0) {
        const str = isRev ? rev[arc]! : fwd[arc]!;
        seg += n ? (skip ? str.slice(skip) : str) : `M${str.slice(skip + 1)}`;
        n += add;
      }
    }
    if (n >= 3) parts.push(`${seg}Z`);
  }
}

/** Appends a single feature's projected rings to `parts` using shared-arc VW simplification. */
export function appendFeaturePath(
  parts: string[],
  topology: GeoTopology,
  featureIndex: number,
  px: Float32Array,
  py: Float32Array,
  minArea: number,
): void {
  const weights = minArea > 0 ? topology.arcWeights : undefined;
  const { featureRingStarts, ringStarts, ringArcs, arcStarts } = topology;
  const rEnd = featureRingStarts[featureIndex + 1]!;
  for (let r = featureRingStarts[featureIndex]!; r < rEnd; r++) {
    let seg = '';
    let n = 0;
    const raStart = ringStarts[r]!;
    const raEnd = ringStarts[r + 1]!;
    for (let ra = raStart; ra < raEnd; ra++) {
      const raw = ringArcs[ra]!;
      const rev = raw < 0;
      const arc = rev ? ~raw : raw;
      const aStart = arcStarts[arc]!;
      const aEnd = arcStarts[arc + 1]!;
      const step = rev ? -1 : 1;
      const from = rev ? aEnd - 1 : aStart;
      const count = aEnd - aStart;
      for (let k = ra > raStart ? 1 : 0; k < count; k++) {
        const vi = from + k * step;
        if (weights && weights[vi]! < minArea) continue;
        const x = px[vi]!;
        const y = py[vi]!;
        if (!Number.isFinite(x + y)) continue;
        seg += `${n++ === 0 ? 'M' : 'L'}${fmtTenth(x)},${fmtTenth(y)}`;
      }
    }
    if (n >= 3) parts.push(`${seg}Z`);
  }
}

/** Encodes every unique shared arc ONCE for border stroking (zero double-drawn shared edges). */
export function encodeMeshPath(topology: GeoTopology, px: Float32Array, py: Float32Array, minArea: number): string {
  const parts: string[] = [];
  const weights = minArea > 0 ? topology.arcWeights : undefined;
  const { arcStarts, arcCount } = topology;
  for (let a = 0; a < arcCount; a++) {
    let seg = '';
    let n = 0;
    const aEnd = arcStarts[a + 1]!;
    for (let vi = arcStarts[a]!; vi < aEnd; vi++) {
      if (weights && weights[vi]! < minArea) continue;
      const x = px[vi]!;
      const y = py[vi]!;
      if (!Number.isFinite(x + y)) {
        if (n >= 2) parts.push(seg);
        seg = '';
        n = 0;
        continue;
      }
      seg += `${n++ === 0 ? 'M' : 'L'}${fmtTenth(x)},${fmtTenth(y)}`;
    }
    if (n >= 2) parts.push(seg);
  }
  return parts.join('');
}

/** Encodes all features into a single compound `<path>` string (for bubble/flow base maps). */
export function encodeBaseMapPath(topology: GeoTopology, px: Float32Array, py: Float32Array, minArea: number): string {
  const cache = encodeArcCache(topology, px, py, minArea);
  const parts: string[] = [];
  for (let f = 0; f < topology.featureCount; f++) appendCachedFeaturePath(parts, topology, f, cache);
  return parts.join('');
}

function pointInFeature(
  topology: GeoTopology,
  f: number,
  px: Float32Array,
  py: Float32Array,
  qx: number,
  qy: number,
): boolean {
  let inside = false;
  const edge = (x1: number, y1: number, x2: number, y2: number): void => {
    if ((y2 > qy) !== (y1 > qy) && qx < ((x1 - x2) * (qy - y2)) / (y1 - y2) + x2) inside = !inside;
  };
  for (let r = topology.featureRingStarts[f]!; r < topology.featureRingStarts[f + 1]!; r++) {
    let fx = NaN;
    let fy = NaN;
    let prevX = NaN;
    let prevY = NaN;
    let has = false;
    walkRing(topology.arcStarts, topology.ringArcs, topology.ringStarts[r]!, topology.ringStarts[r + 1]!, (vi) => {
      const x = px[vi]!;
      const y = py[vi]!;
      if (x !== x || y !== y) return;
      if (!has) {
        fx = prevX = x;
        fy = prevY = y;
        has = true;
      } else {
        edge(prevX, prevY, x, y);
        prevX = x;
        prevY = y;
      }
    });
    if (has && (prevX !== fx || prevY !== fy)) edge(prevX, prevY, fx, fy);
  }
  return inside;
}

export interface GeoLookupPrecomputed {
  readonly px: Float32Array;
  readonly py: Float32Array;
  readonly projBbox?: Float32Array;
}

/**
 * Lazy uniform-grid spatial lookup built ONLY on the first `hit(x, y)` call.
 * Uses flat Int32Array CSR buckets (zero string-keyed Map) + exact ray-casting PIP.
 */
export function createGeoLookup(
  topology: GeoTopology,
  fitted: FittedProjection,
  plot: PlotRect,
  gridSize?: number,
  precomputed?: GeoLookupPrecomputed,
): LookupIndex {
  let built = false;
  let G = 16;
  let invW = 0;
  let invH = 0;
  let px!: Float32Array;
  let py!: Float32Array;
  let projBbox!: Float32Array;
  let offsets!: Int32Array;
  let cells!: Int32Array;
  let ptCx: Float32Array | null = null;
  let ptCy: Float32Array | null = null;
  const clampG = (v: number): number => (v < 0 ? 0 : v >= G ? G - 1 : v);

  const ensureBuilt = (): void => {
    if (built) return;
    built = true;
    const fN = topology.featureCount;
    G = gridSize ?? (fN > 1024 ? 64 : fN > 256 ? 32 : 16);
    if (precomputed) {
      px = precomputed.px;
      py = precomputed.py;
      projBbox = precomputed.projBbox ?? computeProjectedBboxes(topology, px, py);
    } else {
      const proj = projectTopologyVertices(topology, fitted);
      px = proj.px;
      py = proj.py;
      projBbox = computeProjectedBboxes(topology, px, py);
    }

    const counts = new Int32Array(G * G);
    invW = plot.width > 0 ? G / plot.width : 0;
    invH = plot.height > 0 ? G / plot.height : 0;
    const gBox = new Int16Array(fN * 4);
    let hasPts = false;

    for (let f = 0; f < fN; f++) {
      const b = f * 4;
      const minX = projBbox[b]!;
      if (!Number.isFinite(minX)) {
        gBox[b] = 1;
        gBox[b + 2] = 0;
        if (topology.featureRingStarts[f] === topology.featureRingStarts[f + 1]) hasPts = true;
        continue;
      }
      const x0 = clampG(Math.floor((minX - plot.left) * invW));
      const y0 = clampG(Math.floor((projBbox[b + 1]! - plot.top) * invH));
      const x1 = clampG(Math.floor((projBbox[b + 2]! - plot.left) * invW));
      const y1 = clampG(Math.floor((projBbox[b + 3]! - plot.top) * invH));
      gBox[b] = x0;
      gBox[b + 1] = y0;
      gBox[b + 2] = x1;
      gBox[b + 3] = y1;
      for (let gy = y0; gy <= y1; gy++) {
        const row = gy * G;
        for (let gx = x0; gx <= x1; gx++) counts[row + gx] = counts[row + gx]! + 1;
      }
    }

    offsets = new Int32Array(G * G + 1);
    for (let i = 0; i < G * G; i++) offsets[i + 1] = offsets[i]! + counts[i]!;
    cells = new Int32Array(offsets[G * G]!);
    const cur = offsets.slice(0, G * G);

    for (let f = 0; f < fN; f++) {
      const b = f * 4;
      const x0 = gBox[b]!;
      const x1 = gBox[b + 2]!;
      if (x0 > x1) continue;
      for (let gy = gBox[b + 1]!; gy <= gBox[b + 3]!; gy++) {
        const row = gy * G;
        for (let gx = x0; gx <= x1; gx++) {
          const idx = row + gx;
          cells[cur[idx]!] = f;
          cur[idx] = cur[idx]! + 1;
        }
      }
    }

    if (hasPts) {
      ptCx = new Float32Array(fN);
      ptCy = new Float32Array(fN);
      const pt: [number, number] = [0, 0];
      for (let f = 0; f < fN; f++) {
        if (topology.featureRingStarts[f] === topology.featureRingStarts[f + 1] && fitted.project(topology.featureCentroids[f * 2]!, topology.featureCentroids[f * 2 + 1]!, pt)) {
          ptCx[f] = pt[0];
          ptCy[f] = pt[1];
        } else {
          ptCx[f] = ptCy[f] = NaN;
        }
      }
    }
  };

  return {
    hit(x: number, y: number): LookupHit | null {
      if (!Number.isFinite(x + y) || x < plot.left || x > plot.left + plot.width || y < plot.top || y > plot.top + plot.height) {
        return null;
      }
      ensureBuilt();
      const cell = clampG(Math.floor((y - plot.top) * invH)) * G + clampG(Math.floor((x - plot.left) * invW));
      const end = offsets[cell + 1]!;
      for (let i = offsets[cell]!; i < end; i++) {
        const f = cells[i]!;
        const b = f * 4;
        if (x < projBbox[b]! || x > projBbox[b + 2]! || y < projBbox[b + 1]! || y > projBbox[b + 3]!) continue;
        if (pointInFeature(topology, f, px, py, x, y)) return { index: f, distance: 0 };
      }
      if (ptCx && ptCy) {
        let best = -1;
        let bestD2 = 256;
        for (let f = 0; f < topology.featureCount; f++) {
          const cx = ptCx[f]!;
          if (cx !== cx) continue;
          const d2 = (x - cx) * (x - cx) + (y - ptCy[f]!) * (y - ptCy[f]!);
          if (d2 < bestD2) {
            bestD2 = d2;
            best = f;
          }
        }
        if (best >= 0) return { index: best, distance: Math.sqrt(bestD2) };
      }
      return null;
    },
  };
}

/** Azimuth/compass keyboard navigation over projected 2D centroids. */
export function azimuthNavigate(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  count: number,
  current: number,
  key: NavigationKey,
): number {
  if (count <= 0) return -1;
  if (key === 'End') return count - 1;
  if (key === 'Home' || current < 0 || current >= count) return 0;
  const step = Math.max(1, Math.floor(count / 10));
  if (key === 'PageUp') return Math.max(0, current - step);
  if (key === 'PageDown') return Math.min(count - 1, current + step);

  const ux = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0;
  const uy = key === 'ArrowDown' ? 1 : key === 'ArrowUp' ? -1 : 0;
  if (!ux && !uy) return current;

  const cx = xs[current]!;
  const cy = ys[current]!;
  if (!Number.isFinite(cx + cy)) {
    return ux < 0 || uy < 0 ? Math.max(0, current - 1) : Math.min(count - 1, current + 1);
  }

  let bestQ = -1;
  let bestQS = Infinity;
  let bestH = -1;
  let bestHS = Infinity;
  for (let i = 0; i < count; i++) {
    if (i === current) continue;
    const dx = xs[i]! - cx;
    const dy = ys[i]! - cy;
    const proj = dx * ux + dy * uy;
    if (!(proj > 1e-6)) continue;
    const perp = Math.abs(dx * uy - dy * ux);
    const score = dx * dx + dy * dy + 0.5 * perp * perp;
    if (proj >= perp) {
      if (score < bestQS) {
        bestQS = score;
        bestQ = i;
      }
    } else if (score < bestHS) {
      bestHS = score;
      bestH = i;
    }
  }
  return bestQ >= 0 ? bestQ : bestH >= 0 ? bestH : current;
}

/** CSP-safe SVG element helper (presentation attributes only, never inline `style`). */
export function svgEl(parent: Element, tag: string, attrs: Record<string, string | number>): SVGElement {
  const node = parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const k in attrs) node.setAttribute(k, String(attrs[k]));
  parent.appendChild(node);
  return node;
}

export function clearSvg(node: Element): void {
  while (node.lastElementChild) node.lastElementChild.remove();
}

export function geoPlotRect(svg: SVGSVGElement, env: RenderEnv, padding: number): PlotRect | null {
  const top = padding + (env.inset?.top ?? 0);
  const left = padding + (env.inset?.left ?? 0);
  const width = env.width - left - padding - (env.inset?.right ?? 0);
  const height = env.height - top - padding - (env.inset?.bottom ?? 0);
  if (!(width > 1 && height > 1) || !Number.isFinite(env.width + env.height)) {
    clearSvg(svg);
    return null;
  }
  svg.setAttribute('viewBox', `0 0 ${env.width} ${env.height}`);
  return { left, top, width, height };
}

export function pageOf(
  columns: readonly string[],
  total: number,
  page: number,
  pageSize: number,
  row: (index: number) => readonly string[],
): TablePage {
  const size = Number.isFinite(pageSize) ? Math.max(1, Math.floor(pageSize)) : 1;
  const at = Math.max(0, Math.min(Math.floor(page) || 0, Math.max(0, Math.ceil(total / size) - 1)));
  const rows: (readonly string[])[] = [];
  for (let i = at * size; i < Math.min(total, (at + 1) * size); i++) rows.push(row(i));
  return { columns, rows, total, page: at, pageSize: size };
}

export function formatNum(v: number): string {
  if (!Number.isFinite(v)) return 'No data';
  const a = Math.abs(v);
  if (a === 0) return '0';
  return a >= 1e6 || a < 1e-3 ? v.toPrecision(4) : String(Math.round(v * 1000) / 1000);
}

export function reportDiag(sink: DiagnosticSink, diagnostic: Diagnostic, message?: string): void {
  sink.report(typeof __DEV__ !== 'undefined' && __DEV__ && message ? { ...diagnostic, message } : diagnostic);
}
