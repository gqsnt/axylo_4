import type { GeoTopology } from './topology.js';

const D2R = Math.PI / 180;
const R2D = 180 / Math.PI;

// Šavrič, Patterson & Jenny (2018) Equal Earth constants.
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = 0.8660254037844386; // sqrt(3) / 2
const INV_M = 1.1547005383792517; // 2 / sqrt(3)

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export interface Projection {
  readonly name: string;
  /** Projects (lon, lat) in degrees into screen-oriented [x, y] (north is -y). Returns false if outside domain. */
  project(lon: number, lat: number, out: [number, number]): boolean;
  /** Optional inverse from screen-oriented [x, y] back to [lon, lat] in degrees. */
  invert?(x: number, y: number, out: [number, number]): boolean;
}

export type ProjectionName = 'equalEarth' | 'albersUsa' | 'mercator' | 'identity';
export type ProjectionInput = Projection | ProjectionName;

export interface FitPadding {
  readonly top?: number;
  readonly right?: number;
  readonly bottom?: number;
  readonly left?: number;
}

export interface FittedProjection {
  readonly projection: Projection;
  readonly scale: number;
  readonly tx: number;
  readonly ty: number;
  readonly bounds: readonly [number, number, number, number];
  project(lon: number, lat: number, out: [number, number]): boolean;
  invert?(x: number, y: number, out: [number, number]): boolean;
}

/** Šavrič et al. (2018) Equal Earth equal-area pseudocylindrical projection (default). */
export const equalEarth: Projection = {
  name: 'equalEarth',
  project(lon, lat, out) {
    if (!Number.isFinite(lon + lat)) return false;
    const th = Math.asin(M * Math.sin(clamp(lat, -90, 90) * D2R));
    const t2 = th * th;
    const t6 = t2 * t2 * t2;
    out[0] = (INV_M * lon * D2R * Math.cos(th)) / (A1 + t2 * (3 * A2 + t6 * (7 * A3 + 9 * A4 * t2)));
    out[1] = -(th * (A1 + t2 * (A2 + t6 * (A3 + A4 * t2))));
    return true;
  },
  invert(x, y, out) {
    if (!Number.isFinite(x + y)) return false;
    const yn = -y;
    let th = yn / A1;
    let df = A1;
    for (let i = 0; i < 8; i++) {
      const t2 = th * th;
      const t6 = t2 * t2 * t2;
      const f = th * (A1 + t2 * (A2 + t6 * (A3 + A4 * t2))) - yn;
      df = A1 + t2 * (3 * A2 + t6 * (7 * A3 + 9 * A4 * t2));
      const d = f / df;
      th -= d;
      if (Math.abs(d) < 1e-11) break;
    }
    const sinPhi = Math.sin(th) / M;
    const cosTh = Math.cos(th);
    if (Math.abs(sinPhi) > 1 + 1e-6 || Math.abs(cosTh) < 1e-12) return false;
    const lam = (x * M * df) / cosTh;
    if (Math.abs(lam) > Math.PI + 1e-5) return false;
    out[0] = lam * R2D;
    out[1] = Math.asin(clamp(sinPhi, -1, 1)) * R2D;
    return true;
  },
};

interface Conic {
  readonly l0: number;
  readonly n: number;
  readonly c: number;
  readonly r0: number;
  readonly s: number;
  readonly tx: number;
  readonly ty: number;
}

function makeConic(l0d: number, p0d: number, p1d: number, p2d: number, s: number, tx: number, ty: number): Conic {
  const p1 = p1d * D2R;
  const s1 = Math.sin(p1);
  const c1 = Math.cos(p1);
  const n = 0.5 * (s1 + Math.sin(p2d * D2R));
  const c = c1 * c1 + 2 * n * s1;
  return { l0: l0d * D2R, n, c, r0: Math.sqrt(c - 2 * n * Math.sin(p0d * D2R)) / n, s, tx, ty };
}

let conicsCache: readonly [Conic, Conic, Conic] | undefined;
const getConics = (): readonly [Conic, Conic, Conic] =>
  (conicsCache ??= [
    makeConic(-96, 38, 29.5, 45.5, 1, 0, 0),
    makeConic(-154, 64, 55, 65, 0.35, -0.28, 0.17),
    makeConic(-157.5, 20.5, 8, 18, 1, -0.13, 0.19),
  ]);

function projConic(k: Conic, lon: number, lat: number, out: [number, number]): boolean {
  const v = k.c - 2 * k.n * Math.sin(lat * D2R);
  if (v < 0) return false;
  const rho = Math.sqrt(v) / k.n;
  const th = k.n * (lon * D2R - k.l0);
  out[0] = rho * Math.sin(th) * k.s + k.tx;
  out[1] = -(k.r0 - rho * Math.cos(th)) * k.s + k.ty;
  return true;
}

function invConic(k: Conic, x: number, y: number, out: [number, number]): boolean {
  const lx = (x - k.tx) / k.s;
  const dy = k.r0 + (y - k.ty) / k.s;
  const sgn = k.n < 0 ? -1 : 1;
  const rho = Math.hypot(lx, dy) * sgn;
  const sinPhi = (k.c - rho * rho * k.n * k.n) / (2 * k.n);
  if (Math.abs(sinPhi) > 1 + 1e-6) return false;
  let lon = (k.l0 + Math.atan2(lx * sgn, dy * sgn) / k.n) * R2D;
  if (lon < -180) lon += 360;
  else if (lon > 180) lon -= 360;
  out[0] = lon;
  out[1] = Math.asin(clamp(sinPhi, -1, 1)) * R2D;
  return true;
}

const isAK = (lon: number, lat: number): boolean => lat >= 50 && (lon <= -129 || lon >= 170);
const isHI = (lon: number, lat: number): boolean => lat >= 15 && lat <= 29 && lon >= -165 && lon <= -150;
const isUS = (lon: number, lat: number): boolean => lat >= 18 && lat <= 55 && lon >= -135 && lon <= -55;

/** Composite Albers Equal-Area Conic for CONUS + scaled/translated Alaska and Hawaii insets. */
export const albersUsa: Projection = {
  name: 'albersUsa',
  project(lon, lat, out) {
    if (!Number.isFinite(lon + lat)) return false;
    const [us, ak, hi] = getConics();
    if (isAK(lon, lat)) return projConic(ak, lon >= 170 ? lon - 360 : lon, lat, out);
    if (isHI(lon, lat)) return projConic(hi, lon, lat, out);
    if (isUS(lon, lat)) return projConic(us, lon, lat, out);
    return false;
  },
  invert(x, y, out) {
    if (!Number.isFinite(x + y)) return false;
    const [us, ak, hi] = getConics();
    if (x >= -0.21 && x <= -0.05 && y >= 0.13 && y <= 0.25 && invConic(hi, x, y, out) && isHI(out[0], out[1])) return true;
    if (x >= -0.42 && x <= -0.18 && y >= 0.1 && y <= 0.26 && invConic(ak, x, y, out) && isAK(out[0], out[1])) return true;
    return invConic(us, x, y, out) && isUS(out[0], out[1]);
  },
};

/** Web Mercator projection clipped cleanly at ±85.05°. */
export const mercator: Projection = {
  name: 'mercator',
  project(lon, lat, out) {
    if (!Number.isFinite(lon + lat)) return false;
    out[0] = lon * D2R;
    out[1] = -Math.log(Math.tan(Math.PI / 4 + (clamp(lat, -85.05, 85.05) * D2R) / 2));
    return true;
  },
  invert(x, y, out) {
    if (!Number.isFinite(x + y)) return false;
    out[0] = x * R2D;
    out[1] = (2 * Math.atan(Math.exp(-y)) - Math.PI / 2) * R2D;
    return true;
  },
};

/** Identity (planar / pre-projected coordinate) projection. */
export const identity: Projection = {
  name: 'identity',
  project(lon, lat, out) {
    if (!Number.isFinite(lon + lat)) return false;
    out[0] = lon;
    out[1] = lat;
    return true;
  },
  invert(x, y, out) {
    if (!Number.isFinite(x + y)) return false;
    out[0] = x;
    out[1] = y;
    return true;
  },
};

export function resolveProjection(input?: ProjectionInput): Projection {
  if (!input) return equalEarth;
  if (typeof input !== 'string') return input;
  return input === 'albersUsa' ? albersUsa : input === 'mercator' ? mercator : input === 'identity' ? identity : equalEarth;
}

/** Computes an aspect-preserving affine fit (`scale`, `tx`, `ty`) placing `topology` inside `[0, 0, width, height]`. */
export function fitProjection(
  topology: GeoTopology,
  projection: Projection,
  width: number,
  height: number,
  padding: number | FitPadding = 8,
): FittedProjection {
  const pT = typeof padding === 'number' ? padding : (padding.top ?? 8);
  const pR = typeof padding === 'number' ? padding : (padding.right ?? 8);
  const pB = typeof padding === 'number' ? padding : (padding.bottom ?? 8);
  const pL = typeof padding === 'number' ? padding : (padding.left ?? 8);
  const aW = Math.max(1, width - pL - pR);
  const aH = Math.max(1, height - pT - pB);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const pt: [number, number] = [0, 0];

  const vN = topology.vertexCount;
  const n = vN > 0 ? vN : topology.featureCount;
  for (let i = 0; i < n; i++) {
    const lo = vN > 0 ? topology.lon[i]! : topology.featureCentroids[i * 2]!;
    const la = vN > 0 ? topology.lat[i]! : topology.featureCentroids[i * 2 + 1]!;
    if (!projection.project(lo, la, pt)) continue;
    if (pt[0] < minX) minX = pt[0];
    if (pt[0] > maxX) maxX = pt[0];
    if (pt[1] < minY) minY = pt[1];
    if (pt[1] > maxY) maxY = pt[1];
  }

  let scale = 1;
  let tx = pL + aW * 0.5;
  let ty = pT + aH * 0.5;
  if (Number.isFinite(minX + minY)) {
    const sx = maxX - minX;
    const sy = maxY - minY;
    scale = sx > 1e-12 && sy > 1e-12 ? Math.min(aW / sx, aH / sy) : sx > 1e-12 ? aW / sx : sy > 1e-12 ? aH / sy : 1;
    tx = pL + (aW - sx * scale) * 0.5 - minX * scale;
    ty = pT + (aH - sy * scale) * 0.5 - minY * scale;
  } else {
    minX = minY = maxX = maxY = 0;
  }

  const inv = projection.invert;
  return {
    projection,
    scale,
    tx,
    ty,
    bounds: [minX, minY, maxX, maxY],
    project(lon, lat, out) {
      if (!projection.project(lon, lat, out)) return false;
      out[0] = out[0] * scale + tx;
      out[1] = out[1] * scale + ty;
      return true;
    },
    ...(inv ? { invert: (x: number, y: number, out: [number, number]): boolean => inv((x - tx) / scale, (y - ty) / scale, out) } : {}),
  };
}
