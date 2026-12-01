// Deterministic generators for every domain the showcases use. Columns are typed arrays or plain number arrays
// (one per series), never an object per point, so large variants stay cheap. Each generator documents the
// hand-checkable sentinel it guarantees, so oracles in tests derive from the rule rather than from a run.
import { gaussian, isoDay, rng, round } from './rng.ts';

/** Six named grid regions: the keys for the per-region generators below. */
export const REGIONS = [
  { id: 'NW', name: 'Northwest' }, { id: 'NC', name: 'North Central' }, { id: 'NE', name: 'Northeast' },
  { id: 'SW', name: 'Southwest' }, { id: 'SC', name: 'South Central' }, { id: 'SE', name: 'Southeast' },
] as const;
export type RegionId = (typeof REGIONS)[number]['id'];

/** `x` counts hours (or days) since the gallery epoch, so axes read as plain offsets with a formatter. */
export interface TimeSeries { readonly x: Float64Array; readonly series: { readonly name: string; readonly values: Float64Array }[] }

/**
 * Hourly grid load per region (MW) for `hours` hours from the epoch. Sentinel: at hour 0 every region reads its
 * base exactly (the daily wave is sin(0) = 0 and noise is scaled by 0 at t = 0).
 */
export function gridLoad(hours: number, regions: readonly RegionId[] = ['NW', 'NC', 'NE'], seed = 7): TimeSeries {
  const x = new Float64Array(hours);
  for (let i = 0; i < hours; i++) x[i] = i;
  const series = regions.map((id, r) => {
    const n = gaussian(rng(seed + r));
    const base = 400 + r * 120;
    const values = new Float64Array(hours);
    for (let i = 0; i < hours; i++) values[i] = round(base + 90 * Math.sin((2 * Math.PI * i) / 24) + (i === 0 ? 0 : 14 * n()), 1);
    return { name: REGIONS.find(g => g.id === id)!.name, values };
  });
  return { x, series };
}

/** Generation mix per hour (stacked area). Sentinel: solar is exactly 0 for hours 0–5 and 19–23 of each day. */
export function generationMix(hours: number, seed = 11): TimeSeries {
  const next = rng(seed);
  const x = new Float64Array(hours);
  const solar = new Float64Array(hours), wind = new Float64Array(hours), gas = new Float64Array(hours), hydro = new Float64Array(hours);
  for (let i = 0; i < hours; i++) {
    x[i] = i;
    const h = i % 24;
    solar[i] = h >= 6 && h <= 18 ? round(260 * Math.sin((Math.PI * (h - 6)) / 12), 1) : 0;
    wind[i] = round(180 + 60 * Math.sin(i / 9) + 30 * next(), 1);
    gas[i] = round(220 + 40 * next(), 1);
    hydro[i] = 120;
  }
  return { x, series: [{ name: 'Solar', values: solar }, { name: 'Wind', values: wind }, { name: 'Gas', values: gas }, { name: 'Hydro', values: hydro }] };
}

export interface Ohlc { readonly x: Float64Array; readonly open: Float64Array; readonly high: Float64Array; readonly low: Float64Array; readonly close: Float64Array; readonly volume: Float64Array }

/** Daily wholesale price candles ($/MWh). Invariant: low <= min(open, close) <= max(open, close) <= high. */
export function priceCandles(days: number, seed = 23, start = 62): Ohlc {
  const next = rng(seed);
  const x = new Float64Array(days), open = new Float64Array(days), high = new Float64Array(days), low = new Float64Array(days), close = new Float64Array(days), volume = new Float64Array(days);
  let last = start;
  for (let i = 0; i < days; i++) {
    x[i] = i;
    const o = last;
    const c = round(Math.max(20, o + (next() - 0.48) * 8), 2);
    open[i] = o;
    close[i] = c;
    high[i] = round(Math.max(o, c) + next() * 4, 2);
    low[i] = round(Math.min(o, c) - next() * 4, 2);
    volume[i] = Math.round(800 + next() * 900);
    last = c;
  }
  return { x, open, high, low, close, volume };
}

/** Daily totals with a weekly rhythm, for calendars. Sentinel: day 0 (2026-06-01, a Monday) reads exactly `base`. */
export function dailyActivity(days: number, base = 40, seed = 31): { date: string; value: number }[] {
  const next = rng(seed);
  const out: { date: string; value: number }[] = [];
  for (let i = 0; i < days; i++) out.push({ date: isoDay(i), value: i === 0 ? base : Math.round(base + 25 * Math.sin((2 * Math.PI * i) / 7) + 15 * next()) });
  return out;
}

/** Normal sample of `n` values (histogram / scatter). */
export function normalSample(n: number, mean: number, sd: number, seed = 41): Float64Array {
  const g = gaussian(rng(seed));
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = round(mean + sd * g(), 2);
  return out;
}

export interface HierarchyNode { readonly id: string; readonly label: string; readonly value?: number; readonly children?: HierarchyNode[] }

/** Two-level hierarchy; leaves get deterministic values. Sentinel: the root total is the sum of leaves. */
export function hierarchy(label: string, groups: readonly (readonly [string, readonly string[]])[], seed = 51): HierarchyNode {
  const next = rng(seed);
  return {
    id: 'root', label,
    children: groups.map(([g, leaves]) => ({
      id: slug(g), label: g,
      children: leaves.map(l => ({ id: `${slug(g)}-${slug(l)}`, label: l, value: Math.round(10 + next() * 90) })),
    })),
  };
}

export interface Link { readonly source: string; readonly target: string; readonly value: number }

/** Sankey links from sources through a hub layer to sinks; flow is conserved at every hub. */
export function flows(sources: readonly string[], hubs: readonly string[], sinks: readonly string[], seed = 61): Link[] {
  const next = rng(seed);
  const links: Link[] = [];
  const into = new Map<string, number>();
  for (const s of sources) for (const h of hubs) {
    const v = Math.round(5 + next() * 40);
    links.push({ source: s, target: h, value: v });
    into.set(h, (into.get(h) ?? 0) + v);
  }
  for (const h of hubs) {
    let left = into.get(h) ?? 0;
    sinks.forEach((k, i) => {
      const v = i === sinks.length - 1 ? left : Math.round(left * (0.3 + next() * 0.3));
      left -= v;
      if (v > 0) links.push({ source: h, target: k, value: v });
    });
  }
  return links;
}

/** A square flow matrix with an empty diagonal (chord). */
export function matrix(n: number, seed = 71): number[][] {
  const next = rng(seed);
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 0 : Math.round(5 + next() * 45))));
}

/** A small service graph: a ring plus spokes to a hub, so every node has degree >= 2. */
export function network(names: readonly string[], seed = 81): { nodes: { id: string; label: string }[]; edges: { source: string; target: string; weight: number }[] } {
  const next = rng(seed);
  const nodes = names.map(n => ({ id: slug(n), label: n }));
  const edges: { source: string; target: string; weight: number }[] = [];
  for (let i = 1; i < nodes.length; i++) {
    edges.push({ source: nodes[0]!.id, target: nodes[i]!.id, weight: Math.round(1 + next() * 4) });
    if (i + 1 < nodes.length) edges.push({ source: nodes[i]!.id, target: nodes[i + 1]!.id, weight: Math.round(1 + next() * 3) });
  }
  return { nodes, edges };
}

/** Per-region values in [lo, hi), keyed by region id. */
export function regionValues(lo: number, hi: number, seed = 91): Record<RegionId, number> {
  const next = rng(seed);
  const out = {} as Record<RegionId, number>;
  for (const r of REGIONS) out[r.id] = Math.round(lo + next() * (hi - lo));
  return out;
}

/** `n` deterministic values in [lo, hi). */
export function values(n: number, lo: number, hi: number, seed = 101): number[] {
  const next = rng(seed);
  return Array.from({ length: n }, () => Math.round(lo + next() * (hi - lo)));
}

export const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
